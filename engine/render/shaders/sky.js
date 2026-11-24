// Sky: a physically based atmosphere (Hillaire 2020: transmittance and multiple-scattering tables, then a ray march per
// direction of the equirect sky texture, lit by the sun and any directional light that scatters in the air), its mips and
// irradiance, and the sky draw (sun disk, other lights' disks, the game's sky hook, clouds).
import { FRAME } from './common.js';

// Shared constants and helpers of the atmosphere: Rayleigh, Mie (haze) and ozone, the planet and its air 60 km thick.
// Ozone (Chappuis band) absorbs orange and green light on the long paths of a low or set sun: it is what keeps the zenith
// blue through twilight. Distances in meters.
const ATMOSPHERE = /* wgsl */ `
const PI = 3.14159265;
const TW = 256.0; const TH = 64.0; const MSN = 32.0;
// every property of the air is the game's (env.atmosphere, docs/scene.md); lights: direction, energy pairs (sun first)
struct Atmo { radius: vec4f, ray: vec4f, mie: vec4f, absorb: vec4f, absorbShape: vec4f, misc: vec4f, light: array<vec4f, 8> };
// radius: x planet, y top of the air, z rayleigh scale height, w mie scale height; ray: rgb rayleigh scattering per m;
// mie: rgb mie scattering per m, w anisotropy g; absorb: rgb absorption per m (ozone on Earth), w mie extinction / scattering;
// absorbShape: x height of the absorbing layer's peak, y its half width; misc: x lights, z ground albedo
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
// transmittance table: (view height, view zenith cosine) packed as in Bruneton and Hillaire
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
// soft edge of the planet's shadow (about the sun's own size): 1 lit, 0 in the Earth's shadow
fn planetVisible(p: vec3f, L: vec3f) -> f32 {
  let r = length(p); let mu = dot(p / r, L);
  let muH = -sqrt(max(1.0 - (A.radius.x / r) * (A.radius.x / r), 0.0));
  return smoothstep(muH - 0.005, muH + 0.005, mu);
}
`;

/** Transmittance table (256x64): optical depth to the top of the air for each height and direction. Made when haze changes. */
export const TRANSMITTANCE_WGSL = ATMOSPHERE + /* wgsl */ `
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

const TRANS_LOOKUP = /* wgsl */ `
fn transmittance(p: vec3f, L: vec3f) -> vec3f {
  let r = length(p);
  return textureSampleLevel(transTex, lutSampler, transUv(r, dot(p / r, L)), 0.0).rgb;
}
`;

/**
 * Multiple scattering table (32x32, Hillaire 2020): for each height and sun zenith cosine, the light scattered more than
 * once, as an isotropic source (second order over 64 directions, summed as a geometric series with the transfer factor).
 * It keeps the sky bright and blue where single scattering alone goes grey: low sun, twilight, haze. Made when haze or the
 * ground albedo change.
 */
export const MULTISCATTER_WGSL = ATMOSPHERE + /* wgsl */ `
@group(0) @binding(1) var transTex: texture_2d<f32>;
@group(0) @binding(2) var lutSampler: sampler;
@group(0) @binding(3) var outTex: texture_storage_2d<rgba16float, write>;
${TRANS_LOOKUP}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(MSN) || id.y >= u32(MSN)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / MSN;
  let muS = uv.x * 2.0 - 1.0;
  let PR = A.radius.x; let AR = A.radius.y;
  let r = PR + 100.0 + uv.y * (AR - PR - 200.0);
  let o = vec3f(0.0, r, 0.0); let L = vec3f(sqrt(max(1.0 - muS * muS, 0.0)), muS, 0.0);
  var lum = vec3f(0.0); var fms = vec3f(0.0);
  let N = 8;
  for (var j = 0; j < N; j++) { for (var i = 0; i < N; i++) {
    // uniform directions over the sphere
    let u = (f32(i) + 0.5) / f32(N); let v = (f32(j) + 0.5) / f32(N);
    let cz = 1.0 - 2.0 * v; let sz = sqrt(max(1.0 - cz * cz, 0.0)); let ph = 2.0 * PI * u;
    let dir = vec3f(sz * cos(ph), cz, sz * sin(ph));
    let tg = raySphere(o, dir, PR); let ta = raySphere(o, dir, AR).y;
    let hitGround = tg.x > 0.0;
    let t = select(ta, tg.x, hitGround);
    let n = 20; let ds = t / f32(n);
    var T = vec3f(1.0); var L1 = vec3f(0.0); var F = vec3f(0.0);
    for (var k = 0; k < n; k++) {
      let p = o + dir * (ds * (f32(k) + 0.5));
      let m = medium(length(p) - PR);
      let scat = m.scatR + m.scatM;
      let Ts = transmittance(p, L) * planetVisible(p, L);
      let S = scat * Ts / (4.0 * PI);
      let dT = exp(-m.ext * ds);
      let w = (vec3f(1.0) - dT) / max(m.ext, vec3f(1e-12));
      L1 += T * S * w; F += T * scat * w;
      T *= dT;
    }
    if (hitGround) {
      let pg = o + dir * t; let ng = normalize(pg);
      L1 += T * transmittance(pg, L) * max(dot(ng, L), 0.0) * A.misc.z / PI;
    }
    lum += L1; fms += F;
  } }
  let inv = 1.0 / f32(N * N);
  lum *= inv; fms *= inv;
  let psi = lum / max(vec3f(1.0) - fms, vec3f(1e-3));
  textureStore(outTex, id.xy, vec4f(psi, 1.0));
}
`;

/**
 * The sky texture (equirect, 256x128): per direction, the light the air scatters toward the camera from the sun and from
 * every directional light marked to scatter (up to 3 more: a moon, a second sun), single scattering with the Earth's
 * shadow plus the multiple scattering table. Below the horizon the horizon's color, darkened (the ground's bounce is
 * added by the shading).
 */
export const SKY_LUT_WGSL = ATMOSPHERE + /* wgsl */ `
@group(0) @binding(1) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var transTex: texture_2d<f32>;
@group(0) @binding(3) var msTex: texture_2d<f32>;
@group(0) @binding(4) var lutSampler: sampler;
${TRANS_LOOKUP}
fn multiScatter(p: vec3f, L: vec3f) -> vec3f {
  let r = length(p); let muS = dot(p / r, L);
  let uv = vec2f(muS * 0.5 + 0.5, clamp((r - A.radius.x - 100.0) / (A.radius.y - A.radius.x - 200.0), 0.0, 1.0));
  return textureSampleLevel(msTex, lutSampler, uv * (MSN - 1.0) / MSN + 0.5 / MSN, 0.0).rgb;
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
    // denser samples near the camera, where the air is thick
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
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(outTex);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(size);
  let phi = (uv.x - 0.5) * 2.0 * PI; let theta = uv.y * PI;
  let d = vec3f(cos(phi) * sin(theta), cos(theta), sin(phi) * sin(theta));
  textureStore(outTex, id.xy, vec4f(atmosphere(d), 1.0));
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

/**
 * The sky draw. `hook` is the game's sky code (renderer.setSky), WGSL that changes `col` (the sky's radiance in direction V):
 * `code` before the clouds (stars, moons, aurora), `clouds` in place of the engine's cloud layer, `after` last (grade or
 * replace the whole sky), `functions` at module scope. Inputs: V (world view direction), px (angular size of a pixel,
 * radians), t (time, s), sky.user[0..15] (the game's params), skyTransmittance(V) (how much light from beyond the air
 * reaches the camera along V), skyDisk(V, D, cosOuter, cosInner), clouds(V, col) (the engine's layer), frame.dirs[i]
 * (directional lights), frame.sunDir and frame.sunColor.
 */
export function skyDrawWGSL(hook = {}) {
  return FRAME + /* wgsl */ `
struct SkyUser { user: array<vec4f, 16>, planet: vec4f, cloud: vec4f, cloudTint: vec4f };
// planet: x planet radius, y top of the air (m); cloud: x height (m), y scale (1/m), z opacity, w sky light share; cloudTint: rgb, w silver lining
@group(1) @binding(0) var<uniform> sky: SkyUser;
@group(1) @binding(1) var transTex: texture_2d<f32>;
/** Transmittance of the air from the camera to space along V (0 below the horizon): stars, moons and planets fade and redden by it. */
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
/** A soft disk of angular radius given by cosines (outer, inner) around direction D, with limb darkening. */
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
  let cam = frame.camPos.xyz + frame.origin.xyz; // clouds sit at a world height over world positions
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
  let lit = (direct * (1.0 - thick * 0.55) + skyRadiance(vec3f(0.0, 1.0, 0.0), 5.0) * sky.cloud.w) * sky.cloudTint.rgb;
  let fade = smoothstep(0.0, 0.12, V.y);
  return mix(base, lit, d * fade * sky.cloud.z);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let w = frame.invViewProj * vec4f(in.ndc, 1e-6, 1.0);
  let V = normalize(w.xyz / w.w - frame.camPos.xyz);
  var col = skyRadiance(V, 0.0);
  let t = frame.camPos.w;
  let px = 2.0 / (frame.proj.y * frame.res.y);
  // sun disk (size, edge and brightness: env.sunDisk), then the disks of other directional lights that have one
  if (V.y > -0.01 && frame.dirInfo.w > 0.0) { col += frame.sunColor.rgb * 3000.0 * frame.dirInfo.w * skyDisk(V, frame.sunDir.xyz, frame.dirInfo.y, frame.dirInfo.z); }
  for (var i = 0u; i < u32(frame.dirInfo.x); i++) {
    let dl = frame.dirs[i];
    if (V.y > -0.01 && dl.disk.z > 0.0) { col += dl.color.rgb * 3000.0 * dl.disk.z * skyDisk(V, dl.dir.xyz, dl.disk.x, dl.disk.y); }
  }
  {
${hook.code || ''}
  }
  ${hook.clouds ? `{\n${hook.clouds}\n  }` : 'col = clouds(V, col);'}
  {
${hook.after || ''}
  }
  if (dot(frame.clip.xyz, frame.clip.xyz) > 0.0 && V.y < 0.0) { col *= 0.6; }
  return vec4f(col, 1.0);
}
`;
}

export { ATMOSPHERE };
