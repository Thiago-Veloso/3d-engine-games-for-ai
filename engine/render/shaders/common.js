import { RT_SURF_ACCESS } from './rt-surface-access.js';
export const FRAME_FLOATS = 448;
export const MAX_VOLUMES = 16;
export const MAX_GI_VOLUMES = 8;
export const GI_IRR = 8, GI_DIST = 16;

export const GI_ACCESS = `@group(0) @binding(27) var giTex: texture_2d<f32>;
fn giTexel(c: vec2i) -> vec4f { return textureLoad(giTex, c, 0); }
fn giFetch(uv: vec2f) -> vec4f { return textureSampleLevel(giTex, skySampler, uv, 0.0); }`;
export const RT_REFL_ACCESS = `@group(0) @binding(28) var rtReflTex: texture_2d<f32>;
fn rtReflection(c: vec2i) -> vec4f { return textureLoad(rtReflTex, c, 0); }`;
export const RT_REFL_STUB = `fn rtReflection(c: vec2i) -> vec4f { return vec4f(0.0); }`;
export const RT_GI_ACCESS = `@group(0) @binding(29) var rtGITex: texture_2d<f32>;
fn rtIrradiance(c: vec2i) -> vec4f { return textureLoad(rtGITex, c, 0); }`;
export const RT_GI_STUB = `fn rtIrradiance(c: vec2i) -> vec4f { return vec4f(0.0); }`;
export const RT_LOCAL_ACCESS = `@group(0) @binding(30) var rtLocalTex: texture_2d<f32>;
fn rtLocalShadows(c: vec2i) -> vec4f { return textureLoad(rtLocalTex, c, 0); }`;
export const RT_LOCAL_STUB = `fn rtLocalShadows(c: vec2i) -> vec4f { return vec4f(1.0); }`;
export const GI_STUB = `fn giTexel(c: vec2i) -> vec4f { return vec4f(0.0); }
fn giFetch(uv: vec2f) -> vec4f { return vec4f(0.0); }`;

const GI_WGSL = `
${RT_SURF_ACCESS}
${RT_REFL_ACCESS}
${RT_GI_ACCESS}
${RT_LOCAL_ACCESS}
const GI_BASE = ${MAX_VOLUMES}u;
const GI_NONE = 0xffffffffu;
${GI_ACCESS}
struct GISample { e: vec3f, r: vec3f, w: f32 };
struct GIVol { origin: vec3f, first: u32, spacing: vec3f, intensity: f32, counts: vec3u, blend: f32, nb: f32, vb: f32, ready: f32, total: u32, scroll: vec3u, follow: f32 };
fn giCount() -> u32 { return u32(volumes[GI_BASE].center.x); }
fn giVol(k: u32) -> GIVol {
  let a = volumes[GI_BASE + 1u + 2u * k]; let b = volumes[GI_BASE + 2u + 2u * k];
  var v: GIVol;
  v.origin = a.center.xyz; v.first = u32(a.center.w); v.spacing = a.half.xyz; v.intensity = a.half.w;
  v.counts = vec3u(b.center.xyz); v.blend = b.center.w; v.nb = b.half.x; v.vb = b.half.y; v.ready = b.half.z;
  v.total = v.counts.x * v.counts.y * v.counts.z;
  v.follow = select(0.0, 1.0, b.half.w < -0.5);
  let sc = u32(max(-b.half.w - 1.0, 0.0));
  v.scroll = vec3u(sc % v.counts.x, (sc / v.counts.x) % v.counts.y, sc / (v.counts.x * v.counts.y));
  return v;
}
fn giVolOf(i: u32) -> u32 {
  for (var k = 0u; k < giCount(); k++) { let v = giVol(k); if (i >= v.first && i < v.first + v.total) { return k; } }
  return GI_NONE;
}
fn giCell(v: GIVol, i: u32) -> vec3u { let l = i - v.first; let s = vec3u(l % v.counts.x, (l / v.counts.x) % v.counts.y, l / (v.counts.x * v.counts.y)); return (s + v.counts - v.scroll) % v.counts; }
fn giIndex(v: GIVol, cell: vec3u) -> u32 { let s = (cell + v.scroll) % v.counts; return v.first + s.x + v.counts.x * (s.y + v.counts.y * s.z); }
fn giOctEnc(n: vec3f) -> vec2f {
  var p = n.xy / max(abs(n.x) + abs(n.y) + abs(n.z), 1e-6);
  if (n.z < 0.0) { p = (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)); }
  return p;
}
fn giOctDec(e: vec2f) -> vec3f {
  var n = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
  let t = max(-n.z, 0.0);
  n.x += select(t, -t, n.x >= 0.0); n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}
fn giTileAt(i: u32, oct: vec2f, sh: u32, inner: f32, y0: f32, inv: vec2f) -> vec2f {
  let tile = inner + 2.0;
  let corner = vec2f(f32(i & ((1u << sh) - 1u)) * tile + 1.0, y0 + f32(i >> sh) * tile + 1.0);
  return (corner + (oct * 0.5 + 0.5) * inner) * inv;
}
fn giTileUV(i: u32, d: vec3f, sh: u32, inner: f32, y0: f32) -> vec2f { return giTileAt(i, giOctEnc(d), sh, inner, y0, 1.0 / volumes[GI_BASE].center.zw); }
fn giIrrUV(i: u32, d: vec3f) -> vec2f { return giTileUV(i, d, u32(volumes[GI_BASE].half.x), ${GI_IRR}.0, 0.0); }
fn giDistUV(i: u32, d: vec3f) -> vec2f { let h = volumes[GI_BASE]; return giTileUV(i, d, u32(h.half.y), ${GI_DIST}.0, h.half.z); }
fn giProbe(i: u32) -> vec4f {
  let h = volumes[GI_BASE]; let w = u32(h.center.z);
  return giTexel(vec2i(i32(i & (w - 1u)), i32(h.half.w) + i32(i >> countTrailingZeros(w))));
}
fn giProbeBase(v: GIVol, i: u32) -> vec3f { return v.origin + vec3f(giCell(v, i)) * v.spacing; }
fn giProbePos(v: GIVol, i: u32) -> vec3f { return giProbeBase(v, i) + giProbe(i).xyz; }

fn giSample(p: vec3f, n: vec3f, V: vec3f, R: vec3f, spec: bool) -> GISample {
  var o: GISample; o.e = vec3f(0.0); o.r = vec3f(0.0); o.w = 0.0;
  let nv = giCount();
  let h = volumes[GI_BASE];
  let inv = 1.0 / h.center.zw; let shI = u32(h.half.x); let shD = u32(h.half.y); let dy = h.half.z;
  let dw = u32(h.center.z); let dsh = countTrailingZeros(dw); let dy0 = i32(h.half.w);
  let oN = giOctEnc(n); let oR = giOctEnc(R);
  var tw = 0.0;
  for (var k = 0u; k < nv; k++) {
    let v = giVol(k);
    if (v.ready < 0.5) { continue; }
    var room = 1.0;
    if (v.follow > 0.5) { room = 1.0 - tw; if (room < 1e-3) { continue; } }
    let lo = v.origin - v.spacing * 0.5; let hi = v.origin + (vec3f(v.counts) - 0.5) * v.spacing;
    let od = length(max(max(lo - p, p - hi), vec3f(0.0)));
    if (od > 0.0 && od >= v.blend) { continue; }
    let pb = p + n * v.nb + V * v.vb;
    let g = clamp((pb - v.origin) / v.spacing, vec3f(0.0), vec3f(v.counts - 1u));
    let base = min(vec3u(floor(g)), v.counts - 2u);
    let a = g - vec3f(base);
    var e = vec3f(0.0); var r = vec3f(0.0); var ws = 0.0; var conf = 0.0;
    for (var c = 0u; c < 8u; c++) {
      let off = vec3u(c & 1u, (c >> 1u) & 1u, c >> 2u);
      let cell = base + off;
      let i = giIndex(v, cell);
      let pd = giTexel(vec2i(i32(i & (dw - 1u)), dy0 + i32(i >> dsh)));
      if (pd.w > 0.5) { continue; }
      let pp = v.origin + vec3f(cell) * v.spacing + pd.xyz;
      let t3 = select(1.0 - a, a, off == vec3u(1u));
      let tri = t3.x * t3.y * t3.z;
      let toP = normalize(pp - p);
      var w = (dot(toP, n) + 1.0) * 0.5;
      w = w * w + 0.2;
      let bp = pb - pp;
      let dist = length(bp);
      let m = giFetch(giTileAt(i, giOctEnc(bp / max(dist, 1e-5)), shD, ${GI_DIST}.0, dy, inv)).xy;
      var cheb = 1.0;
      if (dist > m.x) { let va = abs(m.x * m.x - m.y); let dd = dist - m.x; cheb = va / (va + dd * dd); cheb = cheb * cheb * cheb; }
      conf += tri * cheb;
      w *= max(0.05, cheb);
      w = max(w, 1e-6);
      if (w < 0.2) { w *= w * w * 25.0; }
      w *= tri;
      e += w * sqrt(max(giFetch(giTileAt(i, oN, shI, ${GI_IRR}.0, 0.0, inv)).rgb, vec3f(0.0)));
      if (spec) { r += w * sqrt(max(giFetch(giTileAt(i, oR, shI, ${GI_IRR}.0, 0.0, inv)).rgb, vec3f(0.0))); }
      ws += w;
    }
    if (ws <= 0.0) { continue; }
    var f = 1.0;
    if (od > 0.0) { f = (1.0 - smoothstep(0.0, v.blend, od)) * smoothstep(0.05, 0.4, conf); }
    let me = e / ws; let mr = r / ws;
    f *= room;
    o.e += me * me * v.intensity * f; o.r += mr * mr * v.intensity * f; tw += f;
  }
  if (tw > 1.0) { o.e /= tw; o.r /= tw; tw = 1.0; }
  o.w = tw;
  return o;
}
`;

export const FRAME = `
const PI = 3.14159265;
struct Frame {
  viewProj: mat4x4f,
  view: mat4x4f,
  invViewProj: mat4x4f,
  cascade: array<mat4x4f, 4>,
  camPos: vec4f,
  sunDir: vec4f,
  sunColor: vec4f,
  fog: vec4f,
  splits: vec4f,
  shadow: vec4f,
  clip: vec4f,
  res: vec4f,
  wind: vec4f,
  sky: vec4f,
  cascadeTexel: vec4f,
  counts: vec4f,
  prevViewProj: mat4x4f,
  viewProjNJ: mat4x4f,
  proj: vec4f,
  features: vec4f,
  prev: vec4f,
  cluster: vec4f,
  clusterZ: vec4f,
  ssr: vec4f,
  ao: vec4f,
  misc: vec4f,
  origin: vec4f,
  grassTint: vec4f,
  grassTint2: vec4f,
  decal: vec4f,
  dirInfo: vec4f,
  dirs: array<DirLight, 3>,
  dirCascade: array<mat4x4f, 8>,
  fogColor: vec4f,
  shadowSoft: vec4f,
  exposure: vec4f,
  cloud: vec4f,
  cloudMix: vec4f,
  localSoft: vec4f,
  localSoft2: vec4f,
};
struct DirLight { dir: vec4f, color: vec4f, disk: vec4f, shadow: vec4f };
struct Light { posRange: vec4f, colorInt: vec4f, dirCos: vec4f, params: vec4f };
struct LShadow { m: mat4x4f, rect: vec4f, info: vec4f };
struct Probe { boxMin: vec4f, boxMax: vec4f, pos: vec4f, extra: vec4f };
struct Volume { center: vec4f, half: vec4f };
@group(0) @binding(0) var<uniform> frame: Frame;
fn viewMipBias() -> f32 { return frame.misc.w; }
fn viewMipScale() -> f32 { return exp2(frame.misc.w); }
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
@group(0) @binding(14) var linDepth: texture_2d<f32>;
@group(0) @binding(15) var sceneColor: texture_2d<f32>;
@group(0) @binding(16) var<storage, read> probes: array<Probe>;
@group(0) @binding(17) var probeTex: texture_cube_array<f32>;
var<private> fragXY: vec2f;
var<private> screenFx: f32 = 1.0;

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
${GI_WGSL}
fn renderOrigin() -> vec3f { return frame.origin.xyz; }
fn worldTile(p: vec2f, scale: f32) -> vec2f { return p * scale + fract(frame.origin.xz * scale); }

fn dirToEquirect(d: vec3f) -> vec2f {
  return vec2f(atan2(d.z, d.x) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
}
fn skyRadiance(d: vec3f, lod: f32) -> vec3f { return textureSampleLevel(skyTex, skySampler, dirToEquirect(d), lod).rgb * frame.exposure.z; }
fn exposed(c: vec3f) -> vec3f { return min(c * frame.exposure.x, vec3f(6e4)); }
fn unexposed(c: vec3f) -> vec3f { return c * frame.exposure.y; }
fn skyIrradiance(n: vec3f) -> vec3f { return textureSampleLevel(irrTex, skySampler, dirToEquirect(n), 0.0).rgb * frame.sky.z; }

fn applyFog(col: vec3f, wpos: vec3f) -> vec3f { return exposed(fogBetween(col, frame.camPos.xyz, wpos)); }
fn fogBetween(col: vec3f, cam: vec3f, wpos: vec3f) -> vec3f {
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

fn sampleShadow(wpos: vec3f, n: vec3f) -> f32 { return sampleCascades(wpos, n, -1, frame.sunDir.xyz); }

fn contactShadow(wpos: vec3f, n: vec3f, L: vec3f) -> f32 { return contactShadowLen(wpos, n, L, frame.prev.z); }

fn contactShadowLen(wpos: vec3f, n: vec3f, L: vec3f, len: f32) -> f32 {
  if (len <= 0.0 || screenFx < 0.5 || dot(n, L) <= 0.0) { return 1.0; }
  let d0 = viewDepth(wpos);
  let px = fragXY;
  let noise = fract(52.9829189 * fract(dot(floor(px) + f32(u32(frame.features.w) % 8u) * 5.588238, vec2f(0.06711056, 0.00583715))));
  let start = wpos + n * (0.002 + d0 * 0.0015);
  let steps = 14;
  var occ = 0.0;
  for (var i = 0; i < steps; i++) {
    let t = (f32(i) + noise) / f32(steps);
    let p = start + L * len * t * t;
    let c = frame.viewProj * vec4f(p, 1.0);
    if (c.w <= 0.0) { break; }
    let uv = vec2f(c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5);
    if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0))) { break; }
    let q = vec2i(uv * frame.res.xy);
    if (all(q == vec2i(px))) { continue; }
    let sd = textureLoad(linDepth, q, 0).r;
    let pd = viewDepth(p);
    let gap = pd - sd;
    let bias = 0.002 + pd * 0.002;
    let pixel = select(pd, 1.0, frame.origin.w > 0.5) * 2.0 / (frame.proj.y * frame.res.y);
    let reach = min(frame.prev.w + pixel * 2.0, bias + len * t * t);
    if (gap > bias && gap < reach) { occ = max(occ, (1.0 - t * t) * (1.0 - smoothstep(0.5, 1.0, (gap - bias) / max(reach - bias, 1e-5)))); }
  }
  return 1.0 - occ;
}

fn shadowNoise() -> f32 {
  let k = select(0.0, f32(u32(frame.features.w) % 16u), any(frame.proj.zw != vec2f(0.0)));
  return fract(52.9829189 * fract(dot(floor(fragXY) + k * 5.588238, vec2f(0.06711056, 0.00583715))));
}
const GOLDEN = mat2x2f(-0.73736888, 0.67549029, -0.67549029, -0.73736888);
fn cascadeShadow(wpos: vec3f, n: vec3f, c: i32, layer: i32, m: mat4x4f, L: vec3f, rot: f32) -> f32 {
  let texel = frame.shadow.x;
  let tw = frame.cascadeTexel[c];
  let width = tw / texel;
  let range = width + frame.counts.w;
  let NoL = clamp(abs(dot(n, L)), 0.0, 1.0);
  let p = m * vec4f(wpos + n * tw * (frame.shadow.z + 1.5 * (1.0 - NoL)), 1.0);
  let uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  let z = p.z - frame.shadow.y * tw / range;
  let S = frame.shadowSoft;
  let taps = max(S.x, 1.0);
  let a = (m * vec4f(n, 0.0)).xyz;
  let az = select(-1.0, 1.0, a.z >= 0.0) * max(abs(a.z), 1e-6);
  let k = 0.25 * width * width / (range * range);
  let g = clamp(-k * vec2f(a.x, a.y) / az * vec2f(2.0, -2.0), vec2f(-0.05), vec2f(0.05));
  var radius = S.w * texel;
  let taa = any(frame.proj.zw != vec2f(0.0));
  if (S.y > 0.5 && S.z > 0.0) {
    let search = clamp(S.z * 3.0 / width, radius, texel * 16.0);
    let size = 1.0 / texel;
    var sum = 0.0; var found = 0.0;
    var dir = vec2f(cos(rot + 1.3), sin(rot + 1.3));
    let st = search / texel;
    let maxB = select(S.y, max(ceil(S.y * 0.67), min(4.0, S.y)), taa);
    let nb = clamp(ceil(st * st * select(0.75, 0.5, taa)), min(4.0, maxB), maxB);
    for (var i = 0.0; i < nb; i += 1.0) {
      let o = dir * sqrt((i + 0.5) / nb) * search;
      dir = GOLDEN * dir;
      let d = textureLoad(shadowMap, vec2i(clamp(uv + o, vec2f(0.0), vec2f(1.0 - texel)) * size), layer, 0);
      if (d < z + min(dot(g, o), 0.0)) { sum += d; found += 1.0; }
    }
    if (found < 0.5) { return 1.0; }
    let pen = (z - sum / found) * range * S.z / width;
    radius = clamp(pen, radius, texel * 24.0);
    if (found > nb - 0.5 && nb > 7.5 && radius <= search * 0.75) { return 0.0; }
  }
  var lit = 0.0;
  var dir = vec2f(cos(rot), sin(rot));
  let rt = radius / texel;
  let maxT = select(taps, max(ceil(taps * 0.5), min(4.0, taps)), taa);
  let nt = clamp(ceil(rt * rt * select(2.0, 1.0, taa)), min(4.0, maxT), maxT);
  for (var i = 0.0; i < nt; i += 1.0) {
    let o = dir * sqrt((i + 0.5) / nt) * radius;
    dir = GOLDEN * dir;
    lit += textureSampleCompareLevel(shadowMap, shadowSampler, uv + o, layer, z + min(dot(g, o), 0.0));
  }
  return lit / nt;
}

fn sampleCascades(wpos: vec3f, n: vec3f, slot: i32, L: vec3f) -> f32 {
  let count = i32(frame.shadow.w);
  if (count == 0) { return 1.0; }
  let depth = viewDepth(wpos);
  var c = 0;
  for (var i = 0; i < 4; i++) { if (i < count && depth > frame.splits[i]) { c = i + 1; } }
  if (c >= count) { return 1.0; }
  let rot = shadowNoise() * 6.2831853;
  let base = select(0, (slot + 1) * count, slot >= 0);
  var m = frame.cascade[c];
  if (slot >= 0) { m = frame.dirCascade[slot * 4 + c]; }
  var s = cascadeShadow(wpos, n, c, base + c, m, L, rot);
  let far = frame.splits[c];
  let near = select(0.0, frame.splits[max(c - 1, 0)], c > 0);
  let blend = smoothstep(far - (far - near) * 0.12, far, depth);
  if (blend > 0.0 && c + 1 < count) {
    var m2 = frame.cascade[c + 1];
    if (slot >= 0) { m2 = frame.dirCascade[slot * 4 + c + 1]; }
    s = mix(s, cascadeShadow(wpos, n, c + 1, base + c + 1, m2, L, rot), blend);
  }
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

fn clusterOf(wpos: vec3f) -> u32 {
  let gx = u32(frame.cluster.x); let gy = u32(frame.cluster.y);
  let tx = min(u32(max(fragXY.x * frame.res.z, 0.0) * frame.cluster.x), gx - 1u);
  let ty = min(u32(max(fragXY.y * frame.res.w, 0.0) * frame.cluster.y), gy - 1u);
  let d = max(viewDepth(wpos), 1e-3);
  let sz = u32(clamp(floor(log(d / frame.clusterZ.x) * frame.clusterZ.z), 0.0, frame.cluster.z - 1.0));
  return (sz * gy + ty) * gx + tx;
}

fn lshadowTile(lt: Light, toP: vec3f) -> u32 {
  var e = u32(lt.params.y - 0.5);
  if (lt.params.z < 0.5) {
    let a = abs(toP);
    if (a.x >= a.y && a.x >= a.z) { e += select(1u, 0u, toP.x > 0.0); }
    else if (a.y >= a.z) { e += select(3u, 2u, toP.y > 0.0); }
    else { e += select(5u, 4u, toP.z > 0.0); }
  }
  return e;
}

fn lshadowUV(sh: LShadow, q: vec3f) -> vec2f { return clamp(vec2f(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5), sh.rect.xy, sh.rect.zw); }

fn lshadowRef(sh: LShadow, far: f32, z: f32) -> f32 {
  let n = sh.info.z;
  let zb = max(z * (1.0 - sh.info.x * sh.info.y), n);
  return far * (zb - n) / ((far - n) * zb);
}

fn lshadowTap(lt: Light, p: vec3f) -> f32 {
  let sh = lshadows[lshadowTile(lt, p - lt.posRange.xyz)];
  return lshadowTapIn(sh, lt.posRange.w, p);
}

fn lshadowTapIn(sh: LShadow, far: f32, p: vec3f) -> f32 {
  let c = sh.m * vec4f(p, 1.0);
  let q = c.xyz / c.w;
  if (q.z >= 1.0 || q.z <= 0.0) { return 1.0; }
  return textureSampleCompareLevel(lshadowMap, shadowSampler, lshadowUV(sh, q), lshadowRef(sh, far, c.w));
}

struct LDisk { lp: vec3f, p: vec3f, T: vec3f, B: vec3f, c0: vec4f, cT: vec4f, cB: vec4f, rect: vec4f, nd: f32, tn: f32, bn: f32, cube: bool };
struct LTap { uv: vec2f, z: f32 };

fn ldiskTap(lt: Light, k: LDisk, o: vec2f) -> LTap {
  let den = k.nd + k.tn * o.x + k.bn * o.y;
  let s = select(1.0, clamp(k.nd / den, 0.5, 2.0), abs(den) > 1e-5 && k.nd * den > 0.0);
  let c = k.c0 + k.cT * o.x + k.cB * o.y;
  var t: LTap;
  t.uv = vec2f(c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5);
  t.z = c.w * s;
  if (k.cube && (c.w <= 1e-4 || any(t.uv < k.rect.xy) || any(t.uv > k.rect.zw))) {
    let x = k.lp + (k.p + k.T * o.x + k.B * o.y - k.lp) * s;
    let sh = lshadows[lshadowTile(lt, x - k.lp)];
    let c2 = sh.m * vec4f(x, 1.0);
    t.z = c2.w;
    t.uv = clamp(vec2f(c2.x / c2.w * 0.5 + 0.5, 0.5 - c2.y / c2.w * 0.5), sh.rect.xy, sh.rect.zw);
  } else { t.uv = clamp(t.uv, k.rect.xy, k.rect.zw); }
  return t;
}

fn localShadowSimple(lt: Light, wpos: vec3f, n: vec3f) -> f32 {
  let toP = wpos - lt.posRange.xyz;
  let sh = lshadows[lshadowTile(lt, toP)];
  return lshadowTap(lt, wpos + n * length(toP) * sh.info.x * 1.5);
}

fn localShadow(lt: Light, wpos: vec3f, n: vec3f) -> f32 {
  let lp = lt.posRange.xyz;
  let toW = wpos - lp;
  let dist = length(toW);
  let sh0 = lshadows[lshadowTile(lt, toW)];
  let far = lt.posRange.w;
  let near = sh0.info.z;
  let NoL = clamp(abs(dot(n, toW)) / max(dist, 1e-6), 0.0, 1.0);
  var k: LDisk;
  k.lp = lp; k.cube = lt.params.z < 0.5; k.rect = sh0.rect;
  k.p = wpos + n * dist * sh0.info.x * (0.75 + 1.5 * (1.0 - NoL));
  let toP = k.p - lp;
  let D = toP / max(length(toP), 1e-6);
  let up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(D.y) > 0.9);
  k.T = normalize(cross(up, D));
  k.B = cross(D, k.T);
  k.c0 = sh0.m * vec4f(k.p, 1.0);
  k.cT = sh0.m * vec4f(k.T, 0.0);
  k.cB = sh0.m * vec4f(k.B, 0.0);
  k.nd = dot(toP, n); k.tn = dot(k.T, n); k.bn = dot(k.B, n);
  let texelW = sh0.info.x * max(k.c0.w, 1e-3);
  let bias = 1.0 - sh0.info.x * sh0.info.y;
  let A = 1.0 / frame.misc.x;
  let S = frame.localSoft;
  let R = lt.params.w;
  let rot = shadowNoise() * 6.2831853;
  var radius = S.z * texelW;
  let maxR = max(S.w * texelW, radius);
  var shadow = 1.0;
  var done = false;
  if (R > 0.0 && S.y > 0.5) {
    let search = clamp(R * frame.localSoft2.x, radius, maxR);
    var dir = vec2f(cos(rot + 1.3), sin(rot + 1.3));
    let st = search / texelW;
    let nb = clamp(ceil(st * st * 0.75), min(4.0, S.y), S.y);
    var sum = 0.0; var found = 0.0;
    let first = min(4.0, nb);
    var ring = vec2f(cos(rot + 0.5), sin(rot + 0.5)) * search * 0.7;
    for (var i = -first - 1.0; i < nb; i += 1.0) {
      var o = vec2f(0.0);
      if (i >= -first && i < 0.0) { o = ring; ring = vec2f(-ring.y, ring.x); }
      if (i >= 0.0) {
        if (found < 0.5 || found > first + 0.5) { break; }
        o = dir * sqrt((i + 0.5) / nb) * search; dir = GOLDEN * dir;
      }
      let t = ldiskTap(lt, k, o);
      let zb = max(t.z * bias, near);
      if (t.z >= far || t.z <= near) { continue; }
      let d = textureLoad(lshadowMap, vec2i(t.uv * A), 0);
      if (d < far * (zb - near) / ((far - near) * zb)) { sum += far * near / (far - d * (far - near)) / t.z; found += 1.0; }
    }
    if (found < 0.5) { done = true; }
    else {
      let kz = clamp(sum / found, 1e-3, 1.0);
      radius = clamp(R * (1.0 - kz) / kz, radius, maxR);
    }
  }
  if (!done) {
    var lit = 0.0;
    var dir = vec2f(cos(rot), sin(rot));
    let rt = radius / texelW;
    let taa = any(frame.proj.zw != vec2f(0.0));
    let maxT = select(S.x, max(ceil(S.x * 0.5), min(4.0, S.x)), taa);
    let nt = clamp(ceil(rt * rt * select(2.0, 1.0, taa)), min(4.0, maxT), maxT);
    for (var i = 0.0; i < nt; i += 1.0) {
      let o = dir * sqrt((i + 0.5) / nt) * radius;
      dir = GOLDEN * dir;
      let t = ldiskTap(lt, k, o);
      if (t.z >= far || t.z <= near) { lit += 1.0; continue; }
      let zb = max(t.z * bias, near);
      lit += textureSampleCompareLevel(lshadowMap, shadowSampler, t.uv, far * (zb - near) / ((far - near) * zb));
    }
    shadow = lit / nt;
  }
  let cl = sh0.info.w;
  if (cl > 0.0 && frame.localSoft2.y > 0.5 && shadow > 0.5) {
    shadow *= mix(1.0, contactShadowLen(wpos, n, -toW / max(dist, 1e-6), min(cl, dist * 0.9)), smoothstep(0.5, 1.0, shadow));
  }
  return shadow;
}

fn screenAO(albedo: vec3f) -> f32 {
  let v = textureSampleLevel(aoTex, skySampler, fragXY * frame.res.zw, 0.0).r;
  let ao = mix(1.0, v, frame.ao.x);
  let a = 2.0404 * albedo - 0.3324; let b = -4.7951 * albedo + 0.6417; let c = 2.7552 * albedo + 0.6903;
  let mb = max(vec3f(ao), ((ao * a + b) * ao + c) * ao);
  return dot(mb, vec3f(0.2126, 0.7152, 0.0722));
}

fn probeEnv(wpos: vec3f, R: vec3f, lod: f32) -> vec4f {
  var acc = vec3f(0.0); var wt = 0.0;
  for (var i = 0u; i < u32(frame.counts.z); i++) {
    let pb = probes[i];
    let mn = pb.boxMin.xyz; let mx = pb.boxMax.xyz;
    let out = length(max(max(mn - wpos, wpos - mx), vec3f(0.0)));
    if (out >= pb.boxMax.w) { continue; }
    let w = 1.0 - smoothstep(0.0, max(pb.boxMax.w, 1e-3), out);
    let rd = select(R, vec3f(1e-5), abs(R) < vec3f(1e-5));
    let far = (select(mn, mx, rd > vec3f(0.0)) - wpos) / rd;
    let t = min(far.x, min(far.y, far.z));
    let dir = wpos + R * t - pb.pos.xyz;
    acc += textureSampleLevel(probeTex, skySampler, dir, i32(pb.pos.w + 0.5), lod).rgb * pb.boxMin.w * w;
    wt += w;
  }
  return vec4f(acc / max(wt, 1e-4), min(wt, 1.0));
}

fn traceSSR(wpos: vec3f, R: vec3f, V: vec3f, rough: f32) -> vec4f {
  let vs = (frame.view * vec4f(wpos, 1.0)).xyz;
  let rv = (frame.view * vec4f(R, 0.0)).xyz;
  var len = frame.ssr.y;
  if (rv.z > 0.0) { len = min(len, (-vs.z - 0.12) / rv.z); }
  if (len <= 0.05) { return vec4f(0.0); }
  let endW = wpos + R * len;
  let cs = frame.viewProjNJ * vec4f(wpos, 1.0); let ce = frame.viewProjNJ * vec4f(endW, 1.0);
  let s0 = cs.xy / cs.w * vec2f(0.5, -0.5) + 0.5; let s1 = ce.xy / ce.w * vec2f(0.5, -0.5) + 0.5;
  let k0 = 1.0 / cs.w; let k1 = 1.0 / ce.w;
  let steps = i32(frame.ssr.w);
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
  conf *= smoothstep(-0.1, 0.25, -dot(R, V)) + 0.0;
  let lodC = rough * frame.misc.y * 1.2;
  let col = unexposed(min(textureSampleLevel(sceneColor, skySampler, puv, lodC).rgb, vec3f(1e4)));
  if (any(col != col) || conf != conf) { return vec4f(0.0); }
  return vec4f(col * frame.ssr.x, clamp(conf, 0.0, 1.0));
}

struct Surface { albedo: vec3f, N: vec3f, rough: f32, metal: f32, ao: f32, translucency: f32, emissive: vec3f,
  specular: f32, sheen: vec3f, sheenRough: f32, transmit: vec3f, sheet: vec3f, selfShadow: f32 };

fn surfaceDefaults() -> Surface { var s: Surface; s.specular = 0.5; s.transmit = vec3f(1.0); s.sheenRough = 0.5; s.ao = 1.0; return s; }

fn sheenLobe(NoH: f32, NoL: f32, NoV: f32, r: f32) -> f32 {
  let inv = 1.0 / max(r, 0.07);
  let sin2 = max(1.0 - NoH * NoH, 0.0);
  let D = (2.0 + inv) * pow(sin2, inv * 0.5) / (2.0 * PI);
  return D / (4.0 * (NoL + NoV - NoL * NoV) + 1e-4);
}

fn sheetSide(N: vec3f, V: vec3f) -> f32 { return clamp(dot(N, V) * 6.0, -1.0, 1.0); }

fn shade(s: Surface, wpos: vec3f, geoN: vec3f) -> vec3f {
  let V = normalize(frame.camPos.xyz - wpos);
  let L = frame.sunDir.xyz;
  let thin = s.translucency > 0.0;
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
  var sunShadow = 1.0;
  let sunFacing = (NoL > 0.0 || thin) && dot(frame.sunColor.rgb, vec3f(1.0)) > 0.0;
  if (frame.ao.z > 0.5 && screenFx > 0.5) { sunShadow = textureLoad(aoTex, vec2i(fragXY), 0).g; }
  else if (sunFacing) {
    sunShadow = sampleShadow(wpos, geoN);
    if (sunShadow > 0.5) { sunShadow *= mix(1.0, contactShadow(wpos, geoN, frame.sunDir.xyz), smoothstep(0.5, 1.0, sunShadow)); }
  }
  var clearSun = cloudMean();
  if (sunShadow > 0.0 && sunFacing) { clearSun = cloudSun(wpos); }
  let shadow = mix(sunShadow, 1.0, s.translucency * 0.2) * (1.0 - s.selfShadow) * clearSun;
  let rtSun = select(vec4f(0.0), rtSurfFx(vec2i(fragXY), 1), screenFx > 0.5);
  let sunRGB = select(frame.sunColor.rgb, frame.sunColor.rgb * rtSun.rgb, rtSun.a > 0.5);
  let rtBack = select(vec4f(0.0), rtSurfFx(vec2i(fragXY), 2), thin && screenFx > 0.5);
  let F = F_Schlick(F0, max(dot(V, H), 0.0));
  let spec = D_GGX(max(dot(N, H), 0.0), a) * V_Smith(NoV, NoL, a) * F;
  let sunSide = smoothstep(-0.2, 0.2, dot(Fv, L));
  let NoLd = select(NoL, max(dot(s.N, L) * side, 0.0) * sunSide * (1.0 - s.translucency * 0.5), thin);
  var col = (diffuseCol / PI * (1.0 - F) * NoLd + spec * NoL) * sunRGB * shadow;
  let tCol = diffuseCol * s.transmit * s.translucency;
  if (thin) {
    let through = mix(max(-dot(s.N, L) * side, 0.0), max(-dot(Fv, L), 0.0), 0.7);
    let forward = pow(max(dot(-V, L), 0.0), 6.0);
    col += tCol * through * (0.65 + 0.7 * forward) * sunRGB * shadow / PI;
  }
  if (s.sheen.x + s.sheen.y + s.sheen.z > 0.0) {
    col += s.sheen * sheenLobe(max(dot(N, H), 0.0), NoL, NoV, s.sheenRough) * sunRGB * NoL * shadow;
  }
  for (var di = 0u; di < u32(frame.dirInfo.x); di++) {
    let dl = frame.dirs[di];
    let Ld = dl.dir.xyz;
    if (dot(dl.color.rgb, vec3f(1.0)) <= 0.0) { continue; }
    let NoLdl = max(dot(N, Ld), 0.0);
    if (NoLdl <= 0.0 && !thin) { continue; }
    var shD = 1.0;
    if (dl.shadow.x > 0.5) { shD = mix(sampleCascades(wpos, geoN, i32(dl.shadow.x - 0.5), Ld), 1.0, s.translucency * 0.2); }
    shD *= (1.0 - s.selfShadow) * cloudSunAt(wpos, Ld);
    let Hd = normalize(V + Ld);
    let Fd = F_Schlick(F0, max(dot(V, Hd), 0.0));
    let specD = D_GGX(max(dot(N, Hd), 0.0), a) * V_Smith(NoV, NoLdl, a) * Fd;
    let NoLdd = select(NoLdl, max(dot(s.N, Ld) * side, 0.0) * smoothstep(-0.2, 0.2, dot(Fv, Ld)) * (1.0 - s.translucency * 0.5), thin);
    col += (diffuseCol / PI * (1.0 - Fd) * NoLdd + specD * NoLdl) * dl.color.rgb * shD;
    if (thin) {
      let throughD = mix(max(-dot(s.N, Ld) * side, 0.0), max(-dot(Fv, Ld), 0.0), 0.7);
      col += tCol * throughD * (0.65 + 0.7 * pow(max(dot(-V, Ld), 0.0), 6.0)) * dl.color.rgb * shD / PI;
    }
  }
  let amb = ambientFactor(wpos);
  var skyAO = s.ao * amb;
  var localAO = s.ao;
  if (frame.features.x > 0.5 && screenFx > 0.5) { let sao = screenAO(diffuseCol); skyAO *= sao; localAO *= sao; }
  let Na = select(N, s.N, thin);
  let R = reflect(-V, N);
  var gi: GISample; gi.w = 0.0;
  let giG = frame.cloudMix.w > 0.5 && screenFx > 0.5;
  if (giG) { let gt = rtIrradiance(vec2i(fragXY)); gi.e = gt.rgb; gi.w = gt.a; } else if (giCount() > 0u) { gi = giSample(wpos, Na, V, R, s.rough < 0.75); }
  let ks = 1.0 - gi.w;
  var rtG = vec4f(0.0);
  if (frame.localSoft2.z > 0.5 && screenFx > 0.5) { rtG = rtIrradiance(vec2i(fragXY)); if (any((bitcast<vec4u>(rtG) & vec4u(0x7f800000u)) == vec4u(0x7f800000u))) { rtG = vec4f(0.0); } }
  let kr = 1.0 - rtG.a;
  let thinF = select(1.0, 1.0 - s.translucency * 0.5, thin);
  col += diffuseCol * skyIrradiance(Na) / PI * skyAO * ks * kr * thinF;
  if (thin) { if (rtBack.a > 0.5) { col += tCol * rtBack.rgb / PI * s.ao * 0.65; } else { col += tCol * skyIrradiance(-N) / PI * skyAO * 0.65 * ks; } }
  var dirDown = frame.sunColor.rgb * max(L.y, 0.0) * cloudMean();
  for (var di = 0u; di < u32(frame.dirInfo.x); di++) { dirDown += frame.dirs[di].color.rgb * max(frame.dirs[di].dir.y, 0.0); }
  let groundRad = frame.sunDir.w * (dirDown * 0.8 + skyIrradiance(vec3f(0.0, 1.0, 0.0))) / PI;
  col += diffuseCol * groundRad * (0.5 - 0.5 * Na.y) * skyAO * ks * kr;
  if (gi.w > 0.0) {
    col += diffuseCol * gi.e / PI * localAO * kr * thinF;
    if (thin && rtBack.a < 0.5) { col += tCol * gi.e / PI * localAO * 0.65; }
  }
  if (rtG.a > 0.0) { col += diffuseCol * rtG.rgb / PI * s.ao * rtG.a * thinF; }
  if (volumes[GI_BASE].center.y > 0.5 && volumes[GI_BASE].center.y < 1.5) { return mix((skyIrradiance(Na) / PI + groundRad * (0.5 - 0.5 * Na.y)) * amb * ks + gi.e / PI, rtG.rgb / PI, rtG.a); }
  let lod = s.rough * 6.0;
  var env = skyRadiance(normalize(vec3f(R.x, max(R.y, 0.0), R.z)), lod) * frame.sky.w * amb;
  env *= mix(0.35, 1.0, smoothstep(-0.3, 0.15, R.y));
  var pr = vec4f(0.0);
  if (frame.counts.z > 0.5) { pr = probeEnv(wpos, R, lod); }
  if (gi.w > 0.0 && pr.a < 0.999) {
    var gr = gi.e;
    if (s.rough < 0.75) { var gs = gi.r; if (giG) { gs = rtIrradiance(vec2i(fragXY) + vec2i(i32(frame.res.x), 0)).rgb; } gr = mix(gs, gi.e, smoothstep(0.45, 0.75, s.rough)); }
    env = env * ks + gr / PI * frame.sky.w;
  }
  var localW = 0.0;
  if (frame.counts.z > 0.5) { env = mix(env, pr.rgb * frame.sky.w, pr.a); localW = pr.a; }
  var rtR = vec4f(0.0);
  if (frame.ao.w > 0.0 && screenFx > 0.5 && s.rough < frame.ao.w) { rtR = rtReflection(vec2i(fragXY)); }
  if (rtR.a > 0.0) { let fade = rtR.a * (1.0 - smoothstep(frame.ao.w * 0.8, frame.ao.w, s.rough)); env = mix(env, rtR.rgb, fade); localW = mix(localW, 1.0, fade); }
  else if (frame.features.y > 0.5 && screenFx > 0.5 && s.rough < 0.6) { let r = traceSSR(wpos, R, V, s.rough); env = mix(env, r.rgb, r.a); localW = mix(localW, 1.0, r.a); }
  let lw = max(localW, gi.w);
  let occ = mix(skyAO, localAO, lw);
  let specOcc = clamp(pow(NoV + occ, exp2(-16.0 * a - 1.0)) - 1.0 + occ, 0.0, 1.0);
  col += env * envBRDF(F0, s.rough, NoV) * specOcc * mix(mix(0.6, 1.0, shadow / max(clearSun, 1e-4)), 1.0, max(max(lw, 1.0 - clearSun), 1.0 - smoothstep(0.0, 0.3, NoL)));
  let clustered = frame.features.z > 0.5;
  var lightN = min(u32(frame.counts.x), 64u);
  var cbase = 0u;
  if (clustered) { cbase = clusterOf(wpos) * (u32(frame.cluster.w) + 1u); lightN = clusterLights[cbase]; }
  let rtPick = bitcast<u32>(frame.localSoft2.w);
  var rtVis = vec4f(1.0);
  let rtLocalOn = rtPick != 0xffffffffu && screenFx > 0.5;
  if (rtLocalOn) { rtVis = rtLocalShadows(vec2i(fragXY)); }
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
    let NoLl = max(dot(N, Ll), 0.0);
    if (att <= 0.0 || (NoLl <= 0.0 && !thin)) { continue; }
    var rtj = 4u;
    if (rtLocalOn) { for (var j = 0u; j < 4u; j++) { if (((rtPick >> (8u * j)) & 255u) == i) { rtj = j; } } }
    if (rtj < 4u) { att *= rtVis[rtj]; } else if (lt.params.y > 0.5) { att *= localShadow(lt, wpos, geoN); }
    let radiance = lt.colorInt.rgb * lt.colorInt.w * att;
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

fn screenDither(p: vec2f) -> f32 {
  let t = select(0.0, fract(frame.features.w * 0.618034), frame.proj.z != 0.0 || frame.proj.w != 0.0);
  return fract(fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))) + t);
}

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
fn cloudMean() -> f32 { return select(1.0, frame.cloudMix.x, frame.cloudMix.z > 0.5); }
fn cloudSunAt(p: vec3f, L: vec3f) -> f32 {
  if (frame.cloudMix.z < 0.5) { return 1.0; }
  if (frame.cloud.w <= 0.0 || L.y <= 0.0) { return frame.cloudMix.x; }
  let w = p + frame.origin.xyz;
  let t = (frame.cloud.x - w.y) / L.y;
  if (t <= 0.0) { return 1.0; }
  let drift = vec2f(frame.wind.x, frame.wind.y) * frame.camPos.w * frame.sky.y;
  let q = (w.xz + L.xz * t + drift) * frame.cloud.y;
  let cov = frame.sky.x;
  let d = smoothstep(1.0 - cov - 0.05, 1.0 - cov + 0.35, fbmN(q + fbmN(q * 0.5, 2) * 0.6, 4));
  let tr = 1.0 - frame.cloudMix.y * d * (1.0 - exp(-frame.cloud.z / max(L.y, 0.05)));
  return mix(frame.cloudMix.x, tr, frame.cloud.w);
}
fn cloudSun(p: vec3f) -> f32 { return cloudSunAt(p, frame.sunDir.xyz); }
`;
