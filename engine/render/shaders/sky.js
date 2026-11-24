// Sky: atmosphere scattering into an equirect texture, its irradiance, its mips, and the sky draw (with sun and clouds).
import { FRAME } from './common.js';

const ATMOSPHERE = /* wgsl */ `
const PI = 3.14159265;
const PR = 6360e3;
const AR = 6420e3;
const BR = vec3f(5.8e-6, 13.5e-6, 33.1e-6);
const BM = 21e-6;
const HR = 8000.0;
const HM = 1200.0;
struct SkyParams { sunDir: vec4f, misc: vec4f }; // misc.x: intensity, misc.y: mie (haze) multiplier, misc.z: ground albedo
fn raySphere(o: vec3f, d: vec3f, r: f32) -> vec2f {
  let b = dot(o, d); let c = dot(o, o) - r * r; let h = b * b - c;
  if (h < 0.0) { return vec2f(-1.0); }
  let s = sqrt(h); return vec2f(-b - s, -b + s);
}
fn atmosphere(dir0: vec3f, sun: vec3f, intensity: f32, mieMul: f32) -> vec3f {
  var dir = dir0;
  let below = dir.y < 0.0;
  if (below) { dir = normalize(vec3f(dir.x, 0.0, dir.z)); }
  let o = vec3f(0.0, PR + 10.0, 0.0);
  let tmax = raySphere(o, dir, AR).y;
  let n = 24;
  let ds = tmax / f32(n);
  var sumR = vec3f(0.0); var sumM = vec3f(0.0);
  var odR = 0.0; var odM = 0.0;
  let mu = dot(dir, sun);
  let phR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  let g = 0.76;
  let phM = 3.0 / (8.0 * PI) * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  for (var i = 0; i < n; i++) {
    let p = o + dir * (ds * (f32(i) + 0.5));
    let h = length(p) - PR;
    let hr = exp(-h / HR) * ds; let hm = exp(-h / HM) * ds;
    odR += hr; odM += hm;
    if (raySphere(p, sun, PR).x > 0.0) { continue; }
    let tl = raySphere(p, sun, AR).y;
    let nl = 8; let dsl = tl / f32(nl);
    var lR = 0.0; var lM = 0.0;
    for (var j = 0; j < nl; j++) {
      let q = p + sun * (dsl * (f32(j) + 0.5));
      let hq = length(q) - PR;
      lR += exp(-hq / HR) * dsl; lM += exp(-hq / HM) * dsl;
    }
    let tau = BR * (odR + lR) + BM * mieMul * 1.1 * (odM + lM);
    let att = exp(-tau);
    sumR += att * hr; sumM += att * hm;
  }
  var col = (sumR * BR * phR + sumM * BM * mieMul * phM) * intensity;
  if (below) { col *= mix(0.55, 0.15, clamp(-dir0.y * 4.0, 0.0, 1.0)); }
  return col;
}
`;

export const SKY_LUT_WGSL = ATMOSPHERE + /* wgsl */ `
@group(0) @binding(0) var<uniform> P: SkyParams;
@group(0) @binding(1) var outTex: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(outTex);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  let phi = (uv.x - 0.5) * 2.0 * PI; let theta = uv.y * PI;
  let d = vec3f(cos(phi) * sin(theta), cos(theta), sin(phi) * sin(theta));
  textureStore(outTex, id.xy, vec4f(atmosphere(d, P.sunDir.xyz, P.misc.x, P.misc.y), 1.0));
}
`;

export const SKY_MIP_WGSL = /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(dst);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let s = textureDimensions(src);
  var c = vec4f(0.0);
  // 4x4 tent-ish gather so rough reflections look soft
  for (var y = -1; y <= 2; y++) { for (var x = -1; x <= 2; x++) {
    let p = vec2i(i32(id.x) * 2 + x, clamp(i32(id.y) * 2 + y, 0, i32(s.y) - 1));
    let px = vec2i((p.x + i32(s.x)) % i32(s.x), p.y);
    let w = select(1.0, 2.0, x >= 0 && x <= 1 && y >= 0 && y <= 1);
    c += textureLoad(src, px, 0) * w;
  } }
  textureStore(dst, id.xy, c / 24.0);
}
`;

export const IRRADIANCE_WGSL = /* wgsl */ `
const PI = 3.14159265;
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;
fn dirOf(uv: vec2f) -> vec3f { let phi = (uv.x - 0.5) * 2.0 * PI; let th = uv.y * PI; return vec3f(cos(phi) * sin(th), cos(th), sin(phi) * sin(th)); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(dst);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let N = dirOf((vec2f(id.xy) + 0.5) / vec2f(size));
  let s = textureDimensions(src);
  var sum = vec3f(0.0);
  for (var y = 0u; y < s.y; y++) { for (var x = 0u; x < s.x; x++) {
    let uv = (vec2f(f32(x), f32(y)) + 0.5) / vec2f(s);
    let L = dirOf(uv);
    let c = max(dot(N, L), 0.0);
    let dOmega = (2.0 * PI / f32(s.x)) * (PI / f32(s.y)) * sin(uv.y * PI);
    sum += textureLoad(src, vec2u(x, y), 0).rgb * c * dOmega;
  } }
  textureStore(dst, id.xy, vec4f(sum, 1.0));
}
`;

export const SKY_DRAW_WGSL = FRAME + /* wgsl */ `
struct VOut { @builtin(position) pos: vec4f, @location(0) ndc: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  var o: VOut; o.pos = vec4f(p, 0.0, 1.0); o.ndc = p; return o;
}
override CLOUD_OCT: i32 = 6;
fn clouds(V: vec3f, base: vec3f) -> vec3f {
  if (V.y <= 0.0 || frame.sky.x <= 0.0) { return base; }
  let cam = frame.camPos.xyz + frame.origin.xyz; // clouds sit at a world height over world positions
  let t = (1800.0 - cam.y) / V.y;
  let p = cam.xz + V.xz * t;
  let drift = vec2f(frame.wind.x, frame.wind.y) * frame.camPos.w * frame.sky.y;
  let q = p * 0.00035 + drift * 0.00035;
  let n = fbmN(q + fbmN(q * 0.5, 2) * 0.6, CLOUD_OCT);
  let cov = frame.sky.x;
  let d = smoothstep(1.0 - cov - 0.05, 1.0 - cov + 0.35, n);
  let thick = smoothstep(1.0 - cov, 1.0, fbmN(q * 1.7 + 3.0, 4));
  let sun = frame.sunDir.xyz;
  let silver = pow(max(dot(V, sun), 0.0), 6.0);
  let lit = frame.sunColor.rgb * (0.11 + silver * 0.25) * (1.0 - thick * 0.55) + skyRadiance(vec3f(0.0, 1.0, 0.0), 5.0) * 0.9;
  let fade = smoothstep(0.0, 0.12, V.y);
  return mix(base, lit, d * fade * 0.95);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let w = frame.invViewProj * vec4f(in.ndc, 1e-6, 1.0);
  let V = normalize(w.xyz / w.w - frame.camPos.xyz);
  var col = skyRadiance(V, 0.0);
  // sun disk with limb darkening
  let mu = dot(V, frame.sunDir.xyz);
  let disk = smoothstep(0.99995, 0.99998, mu);
  if (V.y > -0.01) { col += frame.sunColor.rgb * 3000.0 * disk * (0.6 + 0.4 * smoothstep(0.99995, 1.0, mu)); }
  col = clouds(V, col);
  if (dot(frame.clip.xyz, frame.clip.xyz) > 0.0 && V.y < 0.0) { col *= 0.6; }
  return vec4f(col, 1.0);
}
`;

export { ATMOSPHERE };
