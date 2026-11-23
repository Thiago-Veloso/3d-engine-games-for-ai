// Shared WGSL: frame uniforms, sky lookup, atmosphere, fog, shadows, PBR.
export const FRAME_FLOATS = 156; // keep in sync with struct Frame (624 bytes)

export const FRAME = /* wgsl */ `
const PI = 3.14159265;
struct Frame {
  viewProj: mat4x4f,
  view: mat4x4f,
  invViewProj: mat4x4f,
  cascade: array<mat4x4f, 4>,
  camPos: vec4f,     // w: time (s)
  sunDir: vec4f,     // xyz: towards the sun, w: ground albedo (bounce light)
  sunColor: vec4f,   // rgb: sun illuminance, w: exposure
  fog: vec4f,        // x density, y height falloff, z base height, w max opacity
  splits: vec4f,     // cascade far distances (view depth)
  shadow: vec4f,     // x texel size, y depth bias, z normal bias, w cascade count
  clip: vec4f,       // clip plane (xyz normal, w d); disabled when xyz = 0
  res: vec4f,        // width, height, 1/width, 1/height
  wind: vec4f,       // x,y direction (xz), z strength, w gust
  sky: vec4f,        // x cloud coverage, y cloud speed, z ambient intensity, w reflection intensity
  cascadeTexel: vec4f, // world size of one shadow texel per cascade
};
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var shadowMap: texture_depth_2d_array;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
@group(0) @binding(3) var skyTex: texture_2d<f32>;
@group(0) @binding(4) var irrTex: texture_2d<f32>;
@group(0) @binding(5) var skySampler: sampler;
@group(0) @binding(6) var<storage, read> instances: array<mat4x4f>;

fn dirToEquirect(d: vec3f) -> vec2f {
  return vec2f(atan2(d.z, d.x) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
}
fn skyRadiance(d: vec3f, lod: f32) -> vec3f { return textureSampleLevel(skyTex, skySampler, dirToEquirect(d), lod).rgb; }
fn skyIrradiance(n: vec3f) -> vec3f { return textureSampleLevel(irrTex, skySampler, dirToEquirect(n), 0.0).rgb * frame.sky.z; }

fn applyFog(col: vec3f, wpos: vec3f) -> vec3f {
  let cam = frame.camPos.xyz;
  let d = wpos - cam;
  let dist = length(d);
  let V = d / max(dist, 1e-4);
  let b = max(frame.fog.y, 1e-5);
  let h0 = cam.y - frame.fog.z;
  var amount: f32;
  let vy = V.y * dist * b;
  if (abs(vy) > 1e-4) { amount = frame.fog.x * exp(-h0 * b) * (1.0 - exp(-vy)) / vy * dist; }
  else { amount = frame.fog.x * exp(-h0 * b) * dist; }
  let f = min(1.0 - exp(-amount), frame.fog.w);
  let mu = max(dot(V, frame.sunDir.xyz), 0.0);
  let fogCol = skyRadiance(normalize(vec3f(V.x, max(V.y, 0.02), V.z)), 4.0) + frame.sunColor.rgb * 0.04 * pow(mu, 10.0);
  return mix(col, fogCol, f);
}

fn viewDepth(wpos: vec3f) -> f32 { return -(frame.view * vec4f(wpos, 1.0)).z; }

fn sampleShadow(wpos: vec3f, n: vec3f) -> f32 {
  let count = i32(frame.shadow.w);
  if (count == 0) { return 1.0; }
  let depth = viewDepth(wpos);
  var c = 0;
  for (var i = 0; i < 4; i++) { if (i < count && depth > frame.splits[i]) { c = i + 1; } }
  if (c >= count) { return 1.0; }
  let texel = frame.shadow.x;
  let p = frame.cascade[c] * vec4f(wpos + n * frame.cascadeTexel[c] * frame.shadow.z, 1.0);
  let uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  let z = p.z - frame.shadow.y;
  var sum = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    sum += textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(f32(x), f32(y)) * texel * 1.2, c, z);
  } }
  var s = sum / 9.0;
  // fade out at the end of the last cascade
  let last = frame.splits[count - 1];
  s = mix(s, 1.0, smoothstep(last * 0.85, last, depth) * select(0.0, 1.0, c == count - 1));
  return s;
}

fn D_GGX(NoH: f32, a: f32) -> f32 { let a2 = a * a; let d = NoH * NoH * (a2 - 1.0) + 1.0; return a2 / (PI * d * d + 1e-7); }
fn V_Smith(NoV: f32, NoL: f32, a: f32) -> f32 {
  let a2 = a * a;
  let gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  let gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / (gv + gl + 1e-5);
}
fn F_Schlick(F0: vec3f, VoH: f32) -> vec3f { return F0 + (1.0 - F0) * pow(1.0 - VoH, 5.0); }
fn envBRDF(F0: vec3f, rough: f32, NoV: f32) -> vec3f {
  let c0 = vec4f(-1.0, -0.0275, -0.572, 0.022);
  let c1 = vec4f(1.0, 0.0425, 1.04, -0.04);
  let r = rough * c0 + c1;
  let a004 = min(r.x * r.x, exp2(-9.28 * NoV)) * r.x + r.y;
  let AB = vec2f(-1.04, 1.04) * a004 + r.zw;
  return F0 * AB.x + AB.y;
}

struct Surface { albedo: vec3f, N: vec3f, rough: f32, metal: f32, ao: f32, translucency: f32, emissive: vec3f };

/** Full lighting: sun (with shadows) + sky ambient + sky reflections. */
fn shade(s: Surface, wpos: vec3f, geoN: vec3f) -> vec3f {
  let V = normalize(frame.camPos.xyz - wpos);
  let L = frame.sunDir.xyz;
  let N = s.N;
  let H = normalize(V + L);
  let NoV = max(dot(N, V), 1e-3);
  let NoL = max(dot(N, L), 0.0);
  let a = max(s.rough * s.rough, 0.002);
  let F0 = mix(vec3f(0.04), s.albedo, s.metal);
  let diffuseCol = s.albedo * (1.0 - s.metal);
  // thin foliage lets some light through, so its shadows are softer
  let shadow = mix(sampleShadow(wpos, geoN), 1.0, s.translucency * 0.35);
  let F = F_Schlick(F0, max(dot(V, H), 0.0));
  let spec = D_GGX(max(dot(N, H), 0.0), a) * V_Smith(NoV, NoL, a) * F;
  var col = (diffuseCol / PI * (1.0 - F) + spec) * frame.sunColor.rgb * NoL * shadow;
  // light passing through thin surfaces (leaves, grass)
  if (s.translucency > 0.0) {
    let back = max(dot(-N, L), 0.0) * 0.6 + pow(max(dot(-V, L), 0.0), 4.0) * 0.8;
    col += diffuseCol * s.translucency * back * frame.sunColor.rgb * shadow / PI;
  }
  // sky light
  let skyAO = s.ao;
  col += diffuseCol * skyIrradiance(N) / PI * skyAO;
  // light bounced off the ground: uniform ground radiance seen by the lower hemisphere
  let groundRad = frame.sunDir.w * (frame.sunColor.rgb * max(L.y, 0.0) * 0.8 + skyIrradiance(vec3f(0.0, 1.0, 0.0))) / PI;
  col += diffuseCol * groundRad * (0.5 - 0.5 * N.y) * skyAO;
  let R = reflect(-V, N);
  let lod = s.rough * 6.0;
  var env = skyRadiance(normalize(vec3f(R.x, max(R.y, 0.0), R.z)), lod) * frame.sky.w;
  env *= mix(0.35, 1.0, smoothstep(-0.3, 0.15, R.y)); // the ground occludes low reflections
  let specOcc = clamp(pow(NoV + skyAO, exp2(-16.0 * a - 1.0)) - 1.0 + skyAO, 0.0, 1.0);
  col += env * envBRDF(F0, s.rough, NoV) * specOcc * mix(0.6, 1.0, shadow);
  col += s.emissive;
  return col;
}

// small hash noise for shaders
fn hash21(p: vec2f) -> f32 { var q = fract(p * vec2f(123.34, 456.21)); q += dot(q, q + 45.32); return fract(q.x * q.y); }
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2f(1, 0)), u.x), mix(hash21(i + vec2f(0, 1)), hash21(i + vec2f(1, 1)), u.x), u.y);
}
fn fbmN(p0: vec2f, oct: i32) -> f32 {
  var p = p0; var s = 0.0; var a = 0.5;
  for (var i = 0; i < oct; i++) { s += a * vnoise(p); p = p * 2.03 + vec2f(17.1, 9.2); a *= 0.5; }
  return s;
}
`;
