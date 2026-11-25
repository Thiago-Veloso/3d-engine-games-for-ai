import { FRAME } from './common.js';
import { SUN_SHARE } from '../sky.js';

const ATMOSPHERE = `
const PI = 3.14159265;
const TW = 256.0; const TH = 64.0; const MSN = 32.0;
struct Atmo { radius: vec4f, ray: vec4f, mie: vec4f, absorb: vec4f, absorbShape: vec4f, misc: vec4f, light: array<vec4f, 8>, user: array<vec4f, 16>, cloud: vec4f, cloudTint: vec4f };
@group(0) @binding(0) var<uniform> A: Atmo;
fn raySphere(o: vec3f, d: vec3f, r: f32) -> vec2f {
  let b = dot(o, d); let c = dot(o, o) - r * r; let h = b * b - c;
  if (h < 0.0) { return vec2f(-1.0); }
  let s = sqrt(h); return vec2f(-b - s, -b + s);
}
struct Medium { scatR: vec3f, scatM: vec3f, ext: vec3f };
fn medium(h: f32) -> Medium {
  let dR = exp(-max(h, 0.0) / A.radius.z); let dM = exp(-max(h, 0.0) / A.radius.w);
  let dO = max(0.0, 1.0 - abs(h - A.absorbShape.x) / max(A.absorbShape.y, 1.0));
  var m: Medium;
  m.scatR = A.ray.rgb * dR; m.scatM = A.mie.rgb * dM;
  m.ext = m.scatR + m.scatM * A.absorb.w + A.absorb.rgb * dO;
  return m;
}
fn transUv(r: f32, mu: f32) -> vec2f {
  let PR = A.radius.x; let AR = A.radius.y; let H = sqrt(AR * AR - PR * PR);
  let rho = sqrt(max(r * r - PR * PR, 0.0));
  let disc = r * r * (mu * mu - 1.0) + AR * AR;
  let d = max(0.0, -r * mu + sqrt(max(disc, 0.0)));
  let dMin = AR - r; let dMax = rho + H;
  return vec2f((d - dMin) / max(dMax - dMin, 1.0), rho / H);
}
fn phaseR(mu: f32) -> f32 { return 3.0 / (16.0 * PI) * (1.0 + mu * mu); }
fn phaseM(mu: f32) -> f32 { let g = A.mie.w; return 3.0 / (8.0 * PI) * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5)); }
fn planetVisible(p: vec3f, L: vec3f) -> f32 {
  let r = length(p); let mu = dot(p / r, L);
  let muH = -sqrt(max(1.0 - (A.radius.x / r) * (A.radius.x / r), 0.0));
  return smoothstep(muH - 0.005, muH + 0.005, mu);
}
`;

export const TRANSMITTANCE_WGSL = ATMOSPHERE + `
@group(0) @binding(1) var outTex: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(TW) || id.y >= u32(TH)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(TW, TH);
  let PR = A.radius.x; let AR = A.radius.y; let H = sqrt(AR * AR - PR * PR); let rho = H * uv.y; let r = sqrt(rho * rho + PR * PR);
  let dMin = AR - r; let dMax = rho + H; let d = dMin + uv.x * (dMax - dMin);
  var mu = 1.0; if (d > 0.0) { mu = clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0); }
  let o = vec3f(0.0, r, 0.0); let dir = vec3f(sqrt(max(1.0 - mu * mu, 0.0)), mu, 0.0);
  let t = raySphere(o, dir, AR).y;
  let n = 40; let ds = t / f32(n);
  var od = vec3f(0.0);
  for (var i = 0; i < n; i++) { let p = o + dir * (ds * (f32(i) + 0.5)); od += medium(length(p) - PR).ext * ds; }
  textureStore(outTex, id.xy, vec4f(exp(-od), 1.0));
}
`;

const TRANS_LOOKUP = `
fn transmittance(p: vec3f, L: vec3f) -> vec3f {
  let r = length(p);
  return textureSampleLevel(transTex, lutSampler, transUv(r, dot(p / r, L)), 0.0).rgb;
}
`;

export const MULTISCATTER_WGSL = ATMOSPHERE + `
@group(0) @binding(1) var transTex: texture_2d<f32>;
@group(0) @binding(2) var lutSampler: sampler;
@group(0) @binding(3) var outTex: texture_storage_2d<rgba16float, write>;
${TRANS_LOOKUP}
const MS_AZ = 8u; const MS_EL = 16u; const MS_STEPS = 24;
var<workgroup> partL: array<vec3f, 64>;
var<workgroup> partF: array<vec3f, 64>;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let uv = (vec2f(wg.xy) + 0.5) / MSN;
  let muS = uv.x * 2.0 - 1.0;
  let PR = A.radius.x; let AR = A.radius.y;
  let r = PR + 100.0 + uv.y * (AR - PR - 200.0);
  let o = vec3f(0.0, r, 0.0); let L = vec3f(sqrt(max(1.0 - muS * muS, 0.0)), muS, 0.0);
  var lum = vec3f(0.0); var fms = vec3f(0.0);
  for (var k = li; k < MS_AZ * MS_EL; k += 64u) {
    let ia = k % MS_AZ; let ie = k / MS_AZ;
    let a = (f32(ia) + 0.5) / f32(MS_AZ);
    let e = (f32(ie) + 0.5) / f32(MS_EL) * 2.0 - 1.0;
    let cz = sign(e) * e * e; let sz = sqrt(max(1.0 - cz * cz, 0.0));
    let wDir = (2.0 * abs(e) * (2.0 / f32(MS_EL))) * (2.0 * PI * a / f32(MS_AZ));
    for (var side = -1.0; side <= 1.0; side += 2.0) {
      let ph = side * PI * a * a;
      let dir = vec3f(sz * cos(ph), cz, sz * sin(ph));
      let tg = raySphere(o, dir, PR); let ta = raySphere(o, dir, AR).y;
      let hitGround = tg.x > 0.0;
      let t = select(ta, tg.x, hitGround);
      let ds = t / f32(MS_STEPS);
      var T = vec3f(1.0); var L1 = vec3f(0.0); var F = vec3f(0.0);
      for (var j = 0; j < MS_STEPS; j++) {
        let p = o + dir * (ds * (f32(j) + 0.5));
        let m = medium(length(p) - PR);
        let scat = m.scatR + m.scatM;
        let Ts = transmittance(p, L) * planetVisible(p, L);
        let dT = exp(-m.ext * ds);
        let w = (vec3f(1.0) - dT) / max(m.ext, vec3f(1e-12));
        L1 += T * scat * Ts * w / (4.0 * PI); F += T * scat * w;
        T *= dT;
      }
      if (hitGround) {
        let pg = o + dir * t; let ng = normalize(pg);
        L1 += T * transmittance(pg, L) * max(dot(ng, L), 0.0) * A.misc.z / PI;
      }
      lum += L1 * wDir; fms += F * wDir;
    }
  }
  partL[li] = lum; partF[li] = fms;
  workgroupBarrier();
  for (var s = 32u; s > 0u; s >>= 1u) {
    if (li < s) { partL[li] += partL[li + s]; partF[li] += partF[li + s]; }
    workgroupBarrier();
  }
  if (li == 0u) {
    let l2 = partL[0] / (4.0 * PI); let f2 = partF[0] / (4.0 * PI);
    let psi = l2 / max(vec3f(1.0) - f2, vec3f(1e-3));
    textureStore(outTex, wg.xy, vec4f(log2(max(psi, vec3f(1e-30))), 1.0));
  }
}
`;

export const skyLutWGSL = (glow = '', glowFunctions = '') => ATMOSPHERE + `
@group(0) @binding(1) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var transTex: texture_2d<f32>;
@group(0) @binding(3) var msTex: texture_2d<f32>;
@group(0) @binding(4) var lutSampler: sampler;
${TRANS_LOOKUP}
fn multiScatter(p: vec3f, L: vec3f) -> vec3f {
  let r = length(p); let muS = dot(p / r, L);
  let uv = vec2f(muS * 0.5 + 0.5, clamp((r - A.radius.x - 100.0) / (A.radius.y - A.radius.x - 200.0), 0.0, 1.0));
  return exp2(textureSampleLevel(msTex, lutSampler, uv * (MSN - 1.0) / MSN + 0.5 / MSN, 0.0).rgb);
}
fn atmosphere(dir0: vec3f) -> vec3f {
  var dir = dir0;
  let below = dir.y < 0.0;
  if (below) { dir = normalize(vec3f(dir.x, 0.0, dir.z)); }
  let PR = A.radius.x;
  let o = vec3f(0.0, PR + 10.0, 0.0);
  let tmax = raySphere(o, dir, A.radius.y).y;
  let n = 40;
  var T = vec3f(1.0); var col = vec3f(0.0);
  var tPrev = 0.0;
  let count = i32(A.misc.x);
  for (var i = 0; i < n; i++) {
    let a = (f32(i) + 1.0) / f32(n); let tNext = tmax * a * a;
    let ds = tNext - tPrev; let p = o + dir * (tPrev + ds * 0.5); tPrev = tNext;
    let m = medium(length(p) - PR);
    var S = vec3f(0.0);
    for (var k = 0; k < count; k++) {
      let L = A.light[k * 2].xyz; let E = A.light[k * 2 + 1].rgb;
      let mu = dot(dir, L);
      let Ts = transmittance(p, L) * planetVisible(p, L);
      S += E * ((m.scatR * phaseR(mu) + m.scatM * phaseM(mu)) * Ts + (m.scatR + m.scatM) * multiScatter(p, L));
    }
    let dT = exp(-m.ext * ds);
    col += T * S * (vec3f(1.0) - dT) / max(m.ext, vec3f(1e-12));
    T *= dT;
  }
  if (below) { col *= mix(0.55, 0.15, clamp(-dir0.y * 4.0, 0.0, 1.0)); }
  return col;
}
fn viewTransmittance(dir: vec3f) -> vec3f {
  let o = vec3f(0.0, A.radius.x + 10.0, 0.0);
  return select(transmittance(o, dir), vec3f(0.0), dir.y < -0.0018);
}
${glowFunctions}
fn userGlow(dir: vec3f) -> vec3f {
  var col = vec3f(0.0);
  let user = A.user;
  {
${glow}
  }
  return col;
}
@group(0) @binding(5) var<storage, read> cloudIn: array<vec4f, 2>;
@group(0) @binding(6) var<storage, read_write> cloudOut: array<vec4f, 2>;
const SUN_SHARE = ${SUN_SHARE};
fn clearSky(d: vec3f) -> vec3f { return atmosphere(d) + max(userGlow(d), vec3f(0.0)) * A.misc.y; }
fn cloudDiffuse(tau: f32) -> f32 { return 1.0 / (1.0 + 0.1125 * tau); }
fn cloudFade(mu: f32) -> f32 { return mix(smoothstep(0.0, 0.12, mu), 1.0, A.cloud.x * A.cloud.x); }
fn withClouds(d: vec3f, clear: vec3f) -> vec3f {
  let m = A.cloud.x;
  if (A.cloud.w < 0.5 || m <= 0.0) { return clear; }
  let T = cloudDiffuse(A.cloud.y);
  let beam = exp(-A.cloud.y / max(A.light[0].y, 0.05));
  let Ed = max(T * cloudIn[0].rgb - beam * cloudIn[1].rgb, vec3f(0.0)) / (1.0 - (1.0 - T) * A.misc.z);
  var deck = Ed * A.cloudTint.rgb * (3.0 / (7.0 * PI)) * (1.0 + 2.0 * max(d.y, 0.0));
  if (d.y < 0.0) { deck *= mix(0.55, 0.15, clamp(-d.y * 4.0, 0.0, 1.0)); }
  let dim = clear * (1.0 - m * (1.0 - T));
  let air = mix(dim, vec3f(dot(dim, vec3f(0.2126, 0.7152, 0.0722))), m);
  return mix(air, deck, m * cloudFade(d.y));
}
var<workgroup> cloudAcc: array<vec3f, 64>;
@compute @workgroup_size(64) fn cloudLight(@builtin(local_invocation_index) li: u32) {
  var e = vec3f(0.0);
  for (var k = li; k < 256u; k += 64u) {
    let mu = (f32(k / 16u) + 0.5) / 16.0; let phi = (f32(k % 16u) + 0.5) / 16.0 * 2.0 * PI;
    let s = sqrt(max(1.0 - mu * mu, 0.0));
    e += clearSky(vec3f(s * cos(phi), mu, s * sin(phi))) * mu * (2.0 * PI / 256.0);
  }
  cloudAcc[li] = e;
  workgroupBarrier();
  for (var s = 32u; s > 0u; s >>= 1u) {
    if (li < s) { cloudAcc[li] += cloudAcc[li + s]; }
    workgroupBarrier();
  }
  if (li == 0u) {
    let o = vec3f(0.0, A.radius.x + 10.0, 0.0);
    var dir = vec3f(0.0); var sun = vec3f(0.0);
    for (var k = 0; k < i32(A.misc.x); k++) {
      let L = A.light[k * 2].xyz;
      let E = A.light[k * 2 + 1].rgb * SUN_SHARE * transmittance(o, L) * planetVisible(o, L) * max(L.y, 0.0);
      dir += E; if (k == 0) { sun = E; }
    }
    cloudOut[0] = vec4f(cloudAcc[0] + dir, 1.0); cloudOut[1] = vec4f(sun, 1.0);
  }
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(outTex);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  let phi = (uv.x - 0.5) * 2.0 * PI; let theta = uv.y * PI;
  let d = vec3f(cos(phi) * sin(theta), cos(theta), sin(phi) * sin(theta));
  textureStore(outTex, id.xy, vec4f(min(withClouds(d, clearSky(d)), vec3f(6e4)), 1.0));
}
`;

export const SKY_MIP_WGSL = `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var dst: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(dst);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let s = textureDimensions(src);
  var c = vec4f(0.0);
  for (var y = -1; y <= 2; y++) { for (var x = -1; x <= 2; x++) {
    let p = vec2i(i32(id.x) * 2 + x, clamp(i32(id.y) * 2 + y, 0, i32(s.y) - 1));
    let px = vec2i((p.x + i32(s.x)) % i32(s.x), p.y);
    let w = select(1.0, 2.0, x >= 0 && x <= 1 && y >= 0 && y <= 1);
    c += textureLoad(src, px, 0) * w;
  } }
  textureStore(dst, id.xy, c / 20.0);
}
`;

export const IRRADIANCE_WGSL = `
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

export function skyDrawWGSL(hook = {}) {
  return FRAME + `
struct SkyUser { user: array<vec4f, 16>, planet: vec4f, cloud: vec4f, cloudTint: vec4f, cloudLight: vec4f };
var<private> skyDisks: vec3f;
@group(1) @binding(0) var<uniform> sky: SkyUser;
@group(1) @binding(1) var transTex: texture_2d<f32>;
fn skyTransmittance(V: vec3f) -> vec3f {
  let SKY_PR = sky.planet.x; let SKY_AR = sky.planet.y;
  let r = SKY_PR + 10.0 + max(frame.camPos.y + frame.origin.y, 0.0);
  let H = sqrt(SKY_AR * SKY_AR - SKY_PR * SKY_PR);
  let rho = sqrt(max(r * r - SKY_PR * SKY_PR, 0.0));
  let mu = V.y;
  let disc = r * r * (mu * mu - 1.0) + SKY_AR * SKY_AR;
  let d = max(0.0, -r * mu + sqrt(max(disc, 0.0)));
  let uv = vec2f((d - (SKY_AR - r)) / max(rho + H - (SKY_AR - r), 1.0), rho / H);
  let ground = mu < -sqrt(max(1.0 - (SKY_PR / r) * (SKY_PR / r), 0.0));
  return select(textureSampleLevel(transTex, skySampler, uv, 0.0).rgb, vec3f(0.0), ground);
}
fn skyDisk(V: vec3f, D: vec3f, cosOuter: f32, cosInner: f32) -> f32 {
  let mu = dot(V, D);
  let rim = smoothstep(cosOuter, cosInner, mu);
  return rim * (0.6 + 0.4 * smoothstep(cosOuter, 1.0, mu));
}
${hook.functions || ''}
struct VOut { @builtin(position) pos: vec4f, @location(0) ndc: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  var o: VOut; o.pos = vec4f(p, 0.0, 1.0); o.ndc = p; return o;
}
override CLOUD_OCT: i32 = 6;
fn clouds(V: vec3f, base: vec3f) -> vec3f {
  if (V.y <= 0.0 || frame.sky.x <= 0.0 || sky.cloud.z <= 0.0) { return base; }
  let cam = frame.camPos.xyz + frame.origin.xyz;
  let t = (sky.cloud.x - cam.y) / V.y;
  if (t <= 0.0) { return base; }
  let p = cam.xz + V.xz * t;
  let drift = vec2f(frame.wind.x, frame.wind.y) * frame.camPos.w * frame.sky.y;
  let q = (p + drift) * sky.cloud.y;
  let n = fbmN(q + fbmN(q * 0.5, 2) * 0.6, CLOUD_OCT);
  let cov = frame.sky.x;
  let d = smoothstep(1.0 - cov - 0.05, 1.0 - cov + 0.35, n);
  let thick = smoothstep(1.0 - cov, 1.0, fbmN(q * 1.7 + 3.0, 4));
  var direct = frame.sunColor.rgb * (0.11 + pow(max(dot(V, frame.sunDir.xyz), 0.0), 6.0) * sky.cloudTint.w);
  for (var i = 0u; i < u32(frame.dirInfo.x); i++) {
    let dl = frame.dirs[i];
    direct += dl.color.rgb * (0.11 + pow(max(dot(V, dl.dir.xyz), 0.0), 6.0) * sky.cloudTint.w);
  }
  let deck = clamp(sky.cloudLight.x / max(sky.cloud.z, 1e-3), 0.0, 1.0);
  let heap = direct * (1.0 - thick * 0.55) + skyRadiance(vec3f(0.0, 1.0, 0.0), 5.0) * sky.cloud.w;
  let layer = skyRadiance(V, 0.0) * mix(1.35, 0.65, thick) + direct * pow(max(dot(V, frame.sunDir.xyz), 0.0), 6.0) * sky.cloudTint.w * exp(-sky.cloudLight.y * d * 0.25);
  let lit = mix(heap * sky.cloudTint.rgb, layer, deck);
  let fade = mix(smoothstep(0.0, 0.12, V.y), 1.0, sky.cloudLight.x * sky.cloudLight.x);
  let a = d * fade * sky.cloud.z;
  let through = 1.0 - sky.cloud.z * fade * d * (1.0 - exp(-sky.cloudLight.y / max(V.y, 0.05)));
  return mix(base - skyDisks * (1.0 - through), lit, a);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let w = frame.invViewProj * vec4f(in.ndc, 1e-6, 1.0);
  let V = normalize(w.xyz / w.w - frame.camPos.xyz);
  var col = skyRadiance(V, 0.0);
  let t = frame.camPos.w;
  let px = 2.0 / (frame.proj.y * frame.res.y);
  skyDisks = vec3f(0.0);
  if (V.y > -0.01 && frame.dirInfo.w > 0.0) { skyDisks += frame.sunColor.rgb * 3000.0 * frame.dirInfo.w * skyDisk(V, frame.sunDir.xyz, frame.dirInfo.y, frame.dirInfo.z); }
  for (var i = 0u; i < u32(frame.dirInfo.x); i++) {
    let dl = frame.dirs[i];
    if (V.y > -0.01 && dl.disk.z > 0.0) { skyDisks += dl.color.rgb * 3000.0 * dl.disk.z * skyDisk(V, dl.dir.xyz, dl.disk.x, dl.disk.y); }
  }
  col += skyDisks;
  {
${hook.code || ''}
  }
  ${hook.clouds ? `{\n${hook.clouds}\n  }` : 'col = clouds(V, col);'}
  {
${hook.after || ''}
  }
  if (dot(frame.clip.xyz, frame.clip.xyz) > 0.0 && V.y < 0.0) { col *= 0.6; }
  if (frame.fog.w > 1.0 - 1.0 / 255.0 && frame.fog.x > 0.0) {
    let b = max(frame.fog.y, 1e-5);
    let tau = select(1e30, frame.fog.x * exp(-(frame.camPos.y - frame.fog.z) * b) / (b * V.y), V.y > 1e-4);
    let mu = max(dot(V, frame.sunDir.xyz), 0.0);
    let fogCol = mix(skyRadiance(normalize(vec3f(V.x, max(V.y, 0.02), V.z)), 4.0) + frame.sunColor.rgb * 0.04 * pow(mu, 10.0), frame.fogColor.rgb, frame.fogColor.w);
    col = mix(col, fogCol, min(1.0 - exp(-tau), frame.fog.w));
  }
  return vec4f(exposed(col), 1.0);
}
`;
}

export { ATMOSPHERE };
