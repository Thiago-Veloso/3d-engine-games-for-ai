// Shared WGSL: frame uniforms, sky lookup, atmosphere, fog, shadows, PBR.
export const FRAME_FLOATS = 424; // keep in sync with struct Frame (1696 bytes)
export const MAX_VOLUMES = 16;

export const FRAME = /* wgsl */ `
const PI = 3.14159265;
struct Frame {
  viewProj: mat4x4f,
  view: mat4x4f,
  invViewProj: mat4x4f,
  cascade: array<mat4x4f, 4>,
  camPos: vec4f,     // w: time (s)
  sunDir: vec4f,     // xyz: towards the sun, w: ground albedo (bounce light)
  sunColor: vec4f,   // rgb: sun illuminance, w: unused
  fog: vec4f,        // x density, y height falloff, z base height, w max opacity
  splits: vec4f,     // cascade far distances (view depth)
  shadow: vec4f,     // x texel size, y depth bias, z normal bias, w cascade count
  clip: vec4f,       // clip plane (xyz normal, w d); disabled when xyz = 0
  res: vec4f,        // width, height, 1/width, 1/height
  wind: vec4f,       // x,y direction (xz), z strength, w gust
  sky: vec4f,        // x cloud coverage, y cloud speed, z ambient intensity, w reflection intensity
  cascadeTexel: vec4f, // world size of one shadow texel per cascade
  counts: vec4f,     // x local lights, y ambient volumes, z reflection probes
  prevViewProj: mat4x4f, // last frame's view-projection without jitter (motion vectors, reprojection)
  viewProjNJ: mat4x4f,   // this frame's view-projection without jitter
  proj: vec4f,       // x P00, y P11, z, w: jitter in NDC
  features: vec4f,   // x ambient occlusion, y screen-space reflections, z clustered lights (this view), w frame index
  prev: vec4f,       // x last frame's time, y first dynamic instance (prevInstances start)
  cluster: vec4f,    // grid x, y, z, lights per cluster
  clusterZ: vec4f,   // x near, y far, z slices per log unit
  ssr: vec4f,        // x intensity, y max distance (m), z thickness (m), w steps
  ao: vec4f,         // x intensity
  misc: vec4f,       // x 1 / light shadow atlas size, y scene color mip levels, z scene color available
  origin: vec4f,     // xyz: the render origin (floating origin): world position = a shader position + origin
  grassTint: vec4f,  // grass tint map (shaders/decals.js): xy render-space xz of its corner, z size (m), w strength
  grassTint2: vec4f, // x distance where the tint starts, y where it is full, z on, w shade under the blades
  decal: vec4f,      // x decals uploaded, y decals per cluster, z on in this view
  dirInfo: vec4f,    // x directional lights besides the sun (dirs), y/z sun disk cos outer/inner radius, w sun disk brightness (0: none)
  dirs: array<DirLight, 3>, // directional lights besides the sun (env.directional): a moon, a second sun
  dirCascade: array<mat4x4f, 8>, // shadow cascades of up to two shadowed directional lights (4 each)
  fogColor: vec4f,   // rgb: the fog's own color (env.fog.color), w: how much it replaces the sky's color (0: the sky's)
};
struct DirLight { dir: vec4f, color: vec4f, disk: vec4f, shadow: vec4f }; // dir.xyz toward the light; color rgb (light on the ground); disk: cos outer, cos inner, brightness; shadow.x: first cascade slot + 1 (0: none)
struct Light { posRange: vec4f, colorInt: vec4f, dirCos: vec4f, params: vec4f }; // params: x cos inner, y shadow entry + 1 (0: none), z spot
struct LShadow { m: mat4x4f, rect: vec4f, info: vec4f }; // atlas matrix, tile uv rect (inset), x world texel per meter, y depth bias
struct Probe { boxMin: vec4f, boxMax: vec4f, pos: vec4f, extra: vec4f }; // boxMin.w intensity, boxMax.w fade distance outside the box (m), pos.w layer
struct Volume { center: vec4f, half: vec4f }; // center.w ambient factor inside, half.w edge softness (m)
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var shadowMap: texture_depth_2d_array;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
@group(0) @binding(3) var skyTex: texture_2d<f32>;
@group(0) @binding(4) var irrTex: texture_2d<f32>;
@group(0) @binding(5) var skySampler: sampler;
@group(0) @binding(6) var<storage, read> instances: array<mat4x4f>;
@group(0) @binding(7) var<storage, read> lights: array<Light>;
@group(0) @binding(8) var<storage, read> volumes: array<Volume>;
@group(0) @binding(10) var lshadowMap: texture_depth_2d;
@group(0) @binding(11) var<storage, read> lshadows: array<LShadow>;
@group(0) @binding(12) var<storage, read> clusterLights: array<u32>;
@group(0) @binding(13) var aoTex: texture_2d<f32>;
@group(0) @binding(14) var linDepth: texture_2d<f32>; // prepass linear view depth (65000 where nothing is)
@group(0) @binding(15) var sceneColor: texture_2d<f32>;
@group(0) @binding(16) var<storage, read> probes: array<Probe>;
@group(0) @binding(17) var probeTex: texture_cube_array<f32>;
// pixel position of the fragment being shaded (set by the mesh shaders' fs): clusters, AO and SSR look up by it
var<private> fragXY: vec2f;
// 0 in passes whose pixels are not in the screen buffers (transparent surfaces): no AO, no screen-space lookups
var<private> screenFx: f32 = 1.0;

/** Ambient multiplier from ambient volumes (interiors get less sky light). */
fn ambientFactor(p: vec3f) -> f32 {
  var f = 1.0;
  for (var i = 0u; i < u32(frame.counts.y); i++) {
    let v = volumes[i];
    let q = abs(p - v.center.xyz) - v.half.xyz;
    let outside = length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
    f = min(f, mix(v.center.w, 1.0, smoothstep(-v.half.w, 0.0, outside)));
  }
  return f;
}

/** The render origin: positions in shaders are relative to it (world = p + renderOrigin()). Zero unless the world rebased. */
fn renderOrigin() -> vec3f { return frame.origin.xyz; }
/** World-aligned tiling coordinates of a relative position at scale tiles per meter, exact far from the world's center. */
fn worldTile(p: vec2f, scale: f32) -> vec2f { return p * scale + fract(frame.origin.xz * scale); }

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
  let fogCol = mix(skyRadiance(normalize(vec3f(V.x, max(V.y, 0.02), V.z)), 4.0) + frame.sunColor.rgb * 0.04 * pow(mu, 10.0), frame.fogColor.rgb, frame.fogColor.w);
  return mix(col, fogCol, f);
}

fn viewDepth(wpos: vec3f) -> f32 { return -(frame.view * vec4f(wpos, 1.0)).z; }

fn sampleShadow(wpos: vec3f, n: vec3f) -> f32 { return sampleCascades(wpos, n, -1); }

/** Cascaded shadow of the sun (light -1) or of a shadowed directional light (its cascade slot 0 or 1): 3x3 PCF, faded at the end. */
fn sampleCascades(wpos: vec3f, n: vec3f, slot: i32) -> f32 {
  let count = i32(frame.shadow.w);
  if (count == 0) { return 1.0; }
  let depth = viewDepth(wpos);
  var c = 0;
  for (var i = 0; i < 4; i++) { if (i < count && depth > frame.splits[i]) { c = i + 1; } }
  if (c >= count) { return 1.0; }
  let texel = frame.shadow.x;
  var m = frame.cascade[c];
  var layer = c;
  if (slot >= 0) { m = frame.dirCascade[slot * 4 + c]; layer = (slot + 1) * count + c; }
  let p = m * vec4f(wpos + n * frame.cascadeTexel[c] * frame.shadow.z, 1.0);
  let uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  let z = p.z - frame.shadow.y;
  var sum = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    sum += textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(f32(x), f32(y)) * texel * 1.2, layer, z);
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

/** Cluster of the pixel being shaded (main view): screen tile and exponential depth slice. */
fn clusterOf(wpos: vec3f) -> u32 {
  let gx = u32(frame.cluster.x); let gy = u32(frame.cluster.y);
  let tx = min(u32(max(fragXY.x * frame.res.z, 0.0) * frame.cluster.x), gx - 1u);
  let ty = min(u32(max(fragXY.y * frame.res.w, 0.0) * frame.cluster.y), gy - 1u);
  let d = max(viewDepth(wpos), 1e-3);
  let sz = u32(clamp(floor(log(d / frame.clusterZ.x) * frame.clusterZ.z), 0.0, frame.cluster.z - 1.0));
  return (sz * gy + ty) * gx + tx;
}

/** Shadow of a local light from the atlas: a spot's tile, or the cube face of a point light (3x3 filter inside the tile). */
fn localShadow(lt: Light, wpos: vec3f, n: vec3f) -> f32 {
  var e = u32(lt.params.y - 0.5);
  let toP = wpos - lt.posRange.xyz;
  if (lt.params.z < 0.5) {
    let a = abs(toP);
    if (a.x >= a.y && a.x >= a.z) { e += select(1u, 0u, toP.x > 0.0); }
    else if (a.y >= a.z) { e += select(3u, 2u, toP.y > 0.0); }
    else { e += select(5u, 4u, toP.z > 0.0); }
  }
  let sh = lshadows[e];
  let dist = length(toP);
  let p = sh.m * vec4f(wpos + n * dist * sh.info.x * 1.5, 1.0);
  let q = p.xyz / p.w;
  if (q.z >= 1.0 || q.z <= 0.0) { return 1.0; }
  let uv = vec2f(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5);
  let ts = frame.misc.x;
  var sum = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    sum += textureSampleCompareLevel(lshadowMap, shadowSampler, clamp(uv + vec2f(f32(x), f32(y)) * ts, sh.rect.xy, sh.rect.zw), q.z - sh.info.y);
  } }
  return sum / 9.0;
}

/** Screen-space ambient occlusion at this pixel (half resolution, denoised), with GTAO's multi-bounce color correction. */
fn screenAO(albedo: vec3f) -> f32 {
  let v = textureSampleLevel(aoTex, skySampler, fragXY * frame.res.zw, 0.0).r;
  let ao = mix(1.0, v, frame.ao.x);
  // Jimenez et al.: light bounced between nearby bright surfaces lifts occlusion
  let a = 2.0404 * albedo - 0.3324; let b = -4.7951 * albedo + 0.6417; let c = 2.7552 * albedo + 0.6903;
  let mb = max(vec3f(ao), ((ao * a + b) * ao + c) * ao);
  return dot(mb, vec3f(0.2126, 0.7152, 0.0722));
}

/** Baked reflection probes around a point: parallax-corrected lookups (the box is the room), blended at their edges. */
fn probeEnv(wpos: vec3f, R: vec3f, lod: f32) -> vec4f {
  var acc = vec3f(0.0); var wt = 0.0;
  for (var i = 0u; i < u32(frame.counts.z); i++) {
    let pb = probes[i];
    let mn = pb.boxMin.xyz; let mx = pb.boxMax.xyz;
    // full weight inside the box (its walls and floor included), fading over the blend distance outside it
    let out = length(max(max(mn - wpos, wpos - mx), vec3f(0.0)));
    if (out >= pb.boxMax.w) { continue; }
    let w = 1.0 - smoothstep(0.0, max(pb.boxMax.w, 1e-3), out);
    // ray from the point to the box wall it hits, looked up from the probe's center
    let rd = select(R, vec3f(1e-5), abs(R) < vec3f(1e-5));
    let far = (select(mn, mx, rd > vec3f(0.0)) - wpos) / rd;
    let t = min(far.x, min(far.y, far.z));
    let dir = wpos + R * t - pb.pos.xyz;
    acc += textureSampleLevel(probeTex, skySampler, dir, i32(pb.pos.w + 0.5), lod).rgb * pb.boxMin.w * w;
    wt += w;
  }
  return vec4f(acc / max(wt, 1e-4), min(wt, 1.0));
}

/**
 * Screen-space reflection: marches the reflected ray through this frame's depth (prepass) in screen space, with a jittered
 * start (TAA or the blur average it), then reads last frame's color at the hit (reprojected; blurrier mips for rough
 * surfaces). Returns the reflected radiance and its confidence (0 where the screen has no answer: edges, misses, rays
 * toward the camera).
 */
fn traceSSR(wpos: vec3f, R: vec3f, V: vec3f, rough: f32) -> vec4f {
  let vs = (frame.view * vec4f(wpos, 1.0)).xyz;
  let rv = (frame.view * vec4f(R, 0.0)).xyz;
  var len = frame.ssr.y;
  if (rv.z > 0.0) { len = min(len, (-vs.z - 0.12) / rv.z); } // stop before the camera plane
  if (len <= 0.05) { return vec4f(0.0); }
  let endW = wpos + R * len;
  let cs = frame.viewProjNJ * vec4f(wpos, 1.0); let ce = frame.viewProjNJ * vec4f(endW, 1.0);
  let s0 = cs.xy / cs.w * vec2f(0.5, -0.5) + 0.5; let s1 = ce.xy / ce.w * vec2f(0.5, -0.5) + 0.5;
  let k0 = 1.0 / cs.w; let k1 = 1.0 / ce.w;
  let steps = i32(frame.ssr.w);
  // start offset: random per pixel and frame with TAA (it averages the steps away), else mid-step (no noise)
  let jit = select(0.5, fract(sin(dot(fragXY + vec2f(frame.features.w * 7.13, frame.features.w * 3.71), vec2f(12.9898, 78.233))) * 43758.5453), frame.proj.z != 0.0 || frame.proj.w != 0.0);
  let res = frame.res.xy;
  var tPrev = 0.0; var hit = -1.0; var front = true;
  for (var i = 1; i <= steps; i++) {
    let t = (f32(i) - jit) / f32(steps);
    let uv = mix(s0, s1, t);
    if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { break; }
    let rayZ = 1.0 / mix(k0, k1, t);
    let diff = rayZ - textureLoad(linDepth, vec2i(uv * res), 0).r;
    if (diff > 0.0 && front) {
      // the ray went behind a surface between the last step and this one: find the crossing, and keep it only if the
      // surface there is not much thinner than the ray's depth (else the ray passed behind it: march on)
      var a = tPrev; var b = t;
      for (var j = 0; j < 6; j++) {
        let m = (a + b) * 0.5; let u2 = mix(s0, s1, m);
        if (1.0 / mix(k0, k1, m) > textureLoad(linDepth, vec2i(u2 * res), 0).r) { b = m; } else { a = m; }
      }
      let zb = 1.0 / mix(k0, k1, b);
      if (zb - textureLoad(linDepth, vec2i(mix(s0, s1, b) * res), 0).r < frame.ssr.z * (1.0 + zb * 0.03)) { hit = b; break; }
    }
    front = diff <= 0.0;
    tPrev = t;
  }
  if (hit < 0.0) { return vec4f(0.0); }
  let P = mix(wpos * k0, endW * k1, hit) / mix(k0, k1, hit);
  let pc = frame.prevViewProj * vec4f(P, 1.0);
  let puv = pc.xy / pc.w * vec2f(0.5, -0.5) + 0.5;
  if (pc.w <= 0.0 || any(puv < vec2f(0.0)) || any(puv > vec2f(1.0))) { return vec4f(0.0); }
  let edge = min(min(puv.x, 1.0 - puv.x), min(puv.y, 1.0 - puv.y));
  var conf = smoothstep(0.0, 0.08, edge) * (1.0 - smoothstep(0.6, 1.0, hit)) * (1.0 - smoothstep(0.3, 0.6, rough));
  conf *= smoothstep(-0.1, 0.25, -dot(R, V)) + 0.0; // rays toward the camera see the backs of things the screen lacks
  let lodC = rough * frame.misc.y * 1.2;
  let col = min(textureSampleLevel(sceneColor, skySampler, puv, lodC).rgb, vec3f(1e4));
  if (any(col != col) || conf != conf) { return vec4f(0.0); }
  return vec4f(col * frame.ssr.x, clamp(conf, 0.0, 1.0));
}

// specular: dielectric reflectance at normal incidence is 0.08 * specular (0.5: 4%, most materials); sheen: color of a soft
// retroreflective fuzz (cloth, velvety leaves, grass blades; zero: none) and its roughness; transmit: tint of the light that
// passes through thin translucent surfaces (multiplies albedo * translucency); sheet: the face normal of a thin translucent
// surface (zero: use N), which decides the lit side when the shading normals are authored for volume (crowns, clumps);
// selfShadow: sun shadow cast by the surface's own relief (parallax occlusion mapping); 0 (the zero default) is none
struct Surface { albedo: vec3f, N: vec3f, rough: f32, metal: f32, ao: f32, translucency: f32, emissive: vec3f,
  specular: f32, sheen: vec3f, sheenRough: f32, transmit: vec3f, sheet: vec3f, selfShadow: f32 };

/** Default values of the surface fields added after the first ones (shaders that build a Surface call it first). */
fn surfaceDefaults() -> Surface { var s: Surface; s.specular = 0.5; s.transmit = vec3f(1.0); s.sheenRough = 0.5; s.ao = 1.0; return s; }

/** Charlie sheen (Estevez and Kulla) with Neubelt's visibility: the soft rim of fuzzy surfaces. */
fn sheenLobe(NoH: f32, NoL: f32, NoV: f32, r: f32) -> f32 {
  let inv = 1.0 / max(r, 0.07);
  let sin2 = max(1.0 - NoH * NoH, 0.0);
  let D = (2.0 + inv) * pow(sin2, inv * 0.5) / (2.0 * PI);
  return D / (4.0 * (NoL + NoV - NoL * NoV) + 1e-4);
}

/**
 * Thin translucent sheets (leaves, blades, paper): which side of the sheet the viewer sees. The shading normal turned
 * toward the viewer (smoothly where the sheet is seen edge-on), so light on the viewer's side reflects and light on the
 * other side passes through, whatever way the authored normals point (volume normals of a crown point out on both faces).
 */
fn sheetSide(N: vec3f, V: vec3f) -> f32 { return clamp(dot(N, V) * 6.0, -1.0, 1.0); }

/** Full lighting: sun (with shadows) + sky ambient + sky reflections. */
fn shade(s: Surface, wpos: vec3f, geoN: vec3f) -> vec3f {
  let V = normalize(frame.camPos.xyz - wpos);
  let L = frame.sunDir.xyz;
  let thin = s.translucency > 0.0;
  // translucent sheets (leaves, blades, cards): the authored normal may point out of a crown or straight up a grass clump,
  // so which side of the sheet is lit comes from the sheet itself (s.sheet: its face normal, when the shader has it).
  // Specular uses the side the viewer sees: grazing Fresnel on normals facing away is what turned backlit foliage white.
  let side = select(1.0, sheetSide(s.N, V), thin);
  var Fv = s.N * select(1.0, -1.0, side < 0.0);
  if (dot(s.sheet, s.sheet) > 0.25) { Fv = s.sheet * select(1.0, -1.0, dot(s.sheet, V) < 0.0); }
  let N = select(s.N, normalize(Fv * 0.75 + s.N * side * 0.25 + V * 1e-3), thin);
  let H = normalize(V + L);
  let NoV = max(dot(N, V), 1e-3);
  let NoL = max(dot(N, L), 0.0);
  let a = max(s.rough * s.rough, 0.002);
  let F0 = mix(vec3f(0.08 * s.specular), s.albedo, s.metal);
  let diffuseCol = s.albedo * (1.0 - s.metal);
  // thin foliage lets some light through, so its shadows are a little softer; relief shadows its own pixels (parallax)
  let shadow = mix(sampleShadow(wpos, geoN), 1.0, s.translucency * 0.2) * (1.0 - s.selfShadow);
  let F = F_Schlick(F0, max(dot(V, H), 0.0));
  let spec = D_GGX(max(dot(N, H), 0.0), a) * V_Smith(NoV, NoL, a) * F;
  // reflected sun: on a thin sheet only where the sun is on the side the viewer sees (smooth across edge-on views), with
  // what passes through taken out
  let sunSide = smoothstep(-0.2, 0.2, dot(Fv, L));
  let NoLd = select(NoL, max(dot(s.N, L) * side, 0.0) * sunSide * (1.0 - s.translucency * 0.5), thin);
  var col = (diffuseCol / PI * (1.0 - F) * NoLd + spec * NoL) * frame.sunColor.rgb * shadow;
  // light through thin surfaces: the sun on the far side of the sheet shines through it, tinted by the albedo and
  // transmit, scaled by translucency (at most what the sheet reflects lit from the front: a thin leaf transmits about as
  // much as it reflects), a little stronger looking toward the sun (forward scattering), dimmed by the shadow map like
  // the rest. It is colored by the leaf, so it glows green-yellow, never white.
  let tCol = diffuseCol * s.transmit * s.translucency;
  if (thin) {
    let through = mix(max(-dot(s.N, L) * side, 0.0), max(-dot(Fv, L), 0.0), 0.7);
    let forward = pow(max(dot(-V, L), 0.0), 6.0);
    col += tCol * through * (0.65 + 0.7 * forward) * frame.sunColor.rgb * shadow / PI;
  }
  if (s.sheen.x + s.sheen.y + s.sheen.z > 0.0) {
    col += s.sheen * sheenLobe(max(dot(N, H), 0.0), NoL, NoV, s.sheenRough) * frame.sunColor.rgb * NoL * shadow;
  }
  // other directional lights (env.directional: a moon, a second sun), lit like the sun, each with its own shadow cascades
  for (var di = 0u; di < u32(frame.dirInfo.x); di++) {
    let dl = frame.dirs[di];
    let Ld = dl.dir.xyz;
    if (dot(dl.color.rgb, vec3f(1.0)) <= 0.0) { continue; }
    var shD = 1.0;
    if (dl.shadow.x > 0.5) { shD = mix(sampleCascades(wpos, geoN, i32(dl.shadow.x - 0.5)), 1.0, s.translucency * 0.2); }
    shD *= 1.0 - s.selfShadow;
    let Hd = normalize(V + Ld);
    let NoLdl = max(dot(N, Ld), 0.0);
    let Fd = F_Schlick(F0, max(dot(V, Hd), 0.0));
    let specD = D_GGX(max(dot(N, Hd), 0.0), a) * V_Smith(NoV, NoLdl, a) * Fd;
    let NoLdd = select(NoLdl, max(dot(s.N, Ld) * side, 0.0) * smoothstep(-0.2, 0.2, dot(Fv, Ld)) * (1.0 - s.translucency * 0.5), thin);
    col += (diffuseCol / PI * (1.0 - Fd) * NoLdd + specD * NoLdl) * dl.color.rgb * shD;
    if (thin) {
      let throughD = mix(max(-dot(s.N, Ld) * side, 0.0), max(-dot(Fv, Ld), 0.0), 0.7);
      col += tCol * throughD * (0.65 + 0.7 * pow(max(dot(-V, Ld), 0.0), 6.0)) * dl.color.rgb * shD / PI;
    }
  }
  // sky light
  let amb = ambientFactor(wpos);
  var skyAO = s.ao * amb;
  var localAO = s.ao; // occlusion of local radiance (probes, SSR): the material's and the screen's, not the ambient volume's
  if (frame.features.x > 0.5 && screenFx > 0.5) { let sao = screenAO(diffuseCol); skyAO *= sao; localAO *= sao; }
  // thin sheets take sky light by their authored normals (soft crowns), and the sky behind them through them
  let Na = select(N, s.N, thin);
  col += diffuseCol * skyIrradiance(Na) / PI * skyAO * select(1.0, 1.0 - s.translucency * 0.5, thin);
  if (thin) { col += tCol * skyIrradiance(-N) / PI * skyAO * 0.65; }
  // light bounced off the ground: uniform ground radiance seen by the lower hemisphere
  var dirDown = frame.sunColor.rgb * max(L.y, 0.0);
  for (var di = 0u; di < u32(frame.dirInfo.x); di++) { dirDown += frame.dirs[di].color.rgb * max(frame.dirs[di].dir.y, 0.0); }
  let groundRad = frame.sunDir.w * (dirDown * 0.8 + skyIrradiance(vec3f(0.0, 1.0, 0.0))) / PI;
  col += diffuseCol * groundRad * (0.5 - 0.5 * Na.y) * skyAO;
  let R = reflect(-V, N);
  let lod = s.rough * 6.0;
  var env = skyRadiance(normalize(vec3f(R.x, max(R.y, 0.0), R.z)), lod) * frame.sky.w * amb;
  env *= mix(0.35, 1.0, smoothstep(-0.3, 0.15, R.y)); // the ground occludes low reflections
  // local radiance replaces the sky's where it exists: baked probes, then screen-space reflections; it already holds the
  // room's own darkness, so the ambient volume and the sun's shadow do not dim it again (localW: how much of env is local)
  var localW = 0.0;
  if (frame.counts.z > 0.5) { let pr = probeEnv(wpos, R, lod); env = mix(env, pr.rgb * frame.sky.w, pr.a); localW = pr.a; }
  if (frame.features.y > 0.5 && screenFx > 0.5 && s.rough < 0.6) { let r = traceSSR(wpos, R, V, s.rough); env = mix(env, r.rgb, r.a); localW = mix(localW, 1.0, r.a); }
  let occ = mix(skyAO, localAO, localW);
  let specOcc = clamp(pow(NoV + occ, exp2(-16.0 * a - 1.0)) - 1.0 + occ, 0.0, 1.0);
  col += env * envBRDF(F0, s.rough, NoV) * specOcc * mix(mix(0.6, 1.0, shadow), 1.0, localW);
  // local lights (point and spot): in the main view only those of the pixel's cluster (same order, same sum), elsewhere the
  // nearest 64; smooth inverse-square falloff to zero at range; spot and point shadows from the atlas when they have one
  let clustered = frame.features.z > 0.5;
  var lightN = min(u32(frame.counts.x), 64u);
  var cbase = 0u;
  if (clustered) { cbase = clusterOf(wpos) * (u32(frame.cluster.w) + 1u); lightN = clusterLights[cbase]; }
  for (var k = 0u; k < lightN; k++) {
    var i = k;
    if (clustered) { i = clusterLights[cbase + 1u + k]; }
    let lt = lights[i];
    let toL = lt.posRange.xyz - wpos;
    let d2 = dot(toL, toL);
    let r = lt.posRange.w;
    if (d2 > r * r) { continue; }
    let Ll = toL * inverseSqrt(max(d2, 1e-6));
    let fall = clamp(1.0 - pow(d2 / (r * r), 2.0), 0.0, 1.0);
    var att = fall * fall / (d2 + 0.3);
    if (lt.params.z > 0.5) { att *= smoothstep(lt.dirCos.w, lt.params.x, dot(-Ll, lt.dirCos.xyz)); }
    if (lt.params.y > 0.5) { att *= localShadow(lt, wpos, geoN); }
    let radiance = lt.colorInt.rgb * lt.colorInt.w * att;
    let NoLl = max(dot(N, Ll), 0.0);
    let Hl = normalize(V + Ll);
    let Fl = F_Schlick(F0, max(dot(V, Hl), 0.0));
    let specL = D_GGX(max(dot(N, Hl), 0.0), a) * V_Smith(NoV, NoLl, a) * Fl;
    if (thin) {
      col += (diffuseCol / PI * (1.0 - Fl) * (1.0 - s.translucency * 0.5) * max(dot(s.N, Ll) * side, 0.0) + specL * NoLl) * radiance;
      col += tCol * max(-dot(s.N, Ll) * side, 0.0) * (0.65 + 0.7 * pow(max(dot(-V, Ll), 0.0), 6.0)) * radiance / PI;
    } else { col += (diffuseCol / PI * (1.0 - Fl) + specL) * radiance * NoLl; }
  }
  col += s.emissive;
  return col;
}

/** Screen-door threshold of a pixel (interleaved gradient noise; moves every frame under TAA, which averages it into a blend). */
fn screenDither(p: vec2f) -> f32 {
  let t = select(0.0, fract(frame.features.w * 0.618034), frame.proj.z != 0.0 || frame.proj.w != 0.0);
  return fract(fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))) + t);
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
