import { warn, checkKeys } from '../../core/validate.js';

export const MAX_LAYERS = 8;
export const LAYER_VEC4S = 8;
export const BASE_VEC4S = 8;
export const LAYER_FLOATS = (MAX_LAYERS * LAYER_VEC4S + BASE_VEC4S) * 4;
const BASE = MAX_LAYERS * LAYER_VEC4S;
export const LAYER_SCHEMA = { texture: true, scale: true, mapping: true, color: true, roughness: true, metallic: true, normalScale: true, normal: true,
  heightBlend: true, amount: true, mask: true, name: true, antiTiling: true, detail: true, blend: true };
export const BLEND_MODES = ['replace', 'multiply', 'screen', 'overlay', 'add'];
const NORMAL_BLENDS = ['replace', 'cover', 'over', 'add', 'keep'];
export const MASK_SCHEMA = { vertex: true, map: true, channel: true, mapUv: true, mapScale: true, facing: true, dir: true, altitude: true, noise: true, space: true,
  invert: true, wgsl: true };
const NOISE_SCHEMA = { scale: true, octaves: true, range: true, seed: true };
export const HEX_SCHEMA = { rotation: true, sharpness: true, contrast: true, preserve: true, size: true };
export const DETAIL_SCHEMA = { texture: true, scale: true, albedo: true, normal: true, roughness: true, distance: true, size: true, antiTiling: true };
export const OWN_DETAIL = 1000;
export const PARALLAX_SCHEMA = { depth: true, steps: true, distance: true, shadow: true, shadowSteps: true };
export const BAKE_SCHEMA = { normal: true, occlusion: true, uv: true, strength: true, ao: true, space: true, stats: true };
const MAPPINGS = ['uv', 'uv2', 'triplanar', 'world'];
const CH = { r: 'x', g: 'y', b: 'z', a: 'w' };

export const isTerrainLayers = (layers) => Array.isArray(layers) && layers.length > 0 && layers.every((l) => l && (l.recipe || l.image));
export const hasSurfaceFeatures = (spec) => !!(hexOf(spec.antiTiling) || spec.detail || spec.parallax || spec.bake || spec.mapping === 'world' || spec.mapping === 'uv2' || spec.magnify === 'cubic' || spec.vertexColor === 'data'
  || (Array.isArray(spec.variation) && spec.variation[0] !== spec.variation[1]));

const srgbToLin = (x) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
const lin = (hex) => { const v = parseInt(String(hex || '#ffffff').replace('#', ''), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => srgbToLin(c / 255)); };
const hexOf = (v) => (v === true || (typeof v === 'number' && v > 0) ? {} : v && typeof v === 'object' ? v : null);
const hexPack = (h) => [Math.min(180, Math.max(0, h.rotation ?? 180)) / 180, h.sharpness ?? 7, h.contrast ?? 0.6, h.preserve ?? 1];
const detailPack = (d) => [1 / (d.scale || 0.25), d.albedo ?? 0.5, d.normal ?? 1, d.roughness ?? 0.5];
const fadePack = (d, size) => { const r = d?.distance || [2, 10]; return [r[0], r[1], size || 1, 0]; };

export function layerPlan(spec, { ownDetail = true } = {}) {
  const list = (spec.layers || []).slice(0, MAX_LAYERS);
  const where0 = `material "${spec.name || 'unnamed'}"`;
  if ((spec.layers || []).length > MAX_LAYERS) warn(`${where0} has ${spec.layers.length} layers: only the first ${MAX_LAYERS} are drawn`);
  const textures = spec.texture ? [spec.texture] : [], maskMaps = [], userMaps = Math.min(4, (spec.maps || []).length);
  const canon = (ref) => { const { as, ...rest } = ref; return JSON.stringify([rest, as || (ref.srgb ? 'color' : (ref.image || ref.orm) ? 'data' : ({ normal: 'normal', orm: 'data' })[ref.map] || 'data')]); };
  const slot = (ref, where) => {
    const k = canon(ref), user = (spec.maps || []).slice(0, userMaps).findIndex((r) => canon(r) === k);
    if (user >= 0) return user;
    const same = maskMaps.findIndex((r) => canon(r) === k);
    if (same >= 0) return userMaps + same;
    if (userMaps + maskMaps.length >= 4) { warn(`${where}: no texture slot left (4 slots: material.maps, mask maps and baked maps)`); return -1; }
    maskMaps.push(ref); return userMaps + maskMaps.length - 1;
  };
  const details = [], ownDetails = [];
  let ownSize = 0;
  const detailOf = (d) => {
    if (!(d.size > 0) || !ownDetail) return detailTex(d.texture);
    ownSize = Math.max(ownSize, d.size);
    const k = JSON.stringify(d.texture), i = ownDetails.findIndex((t) => JSON.stringify(t) === k);
    return OWN_DETAIL + (i >= 0 ? i : ownDetails.push(d.texture) - 1);
  };
  const detailTex = (ref) => { const k = JSON.stringify(ref), i = textures.findIndex((t) => JSON.stringify(t) === k); if (i >= 0) return i; details.push(ref); return -2 - (details.length - 1); };
  const baseMapping = spec.mapping === 'world' || spec.mapping === 'uv2' ? spec.mapping : spec.triplanar ? 'triplanar' : 'uv';
  const layers = list.map((l, i) => {
    const where = `${where0} layer ${i}`;
    checkKeys(l, LAYER_SCHEMA, where);
    const m = l.mask || {};
    checkKeys(m, MASK_SCHEMA, where + ' mask');
    if (m.noise) checkKeys(m.noise, NOISE_SCHEMA, where + ' mask noise');
    const mapping = l.mapping || (baseMapping === 'world' ? 'world' : spec.triplanar ? 'triplanar' : 'uv');
    if (!MAPPINGS.includes(mapping)) warn(`${where}: mapping "${mapping}" is not one of ${MAPPINGS.join(', ')}`);
    const map = m.map ? slot(m.map, where + ' mask map') : -1;
    const tex = l.texture ? textures.push(l.texture) - 1 : -1;
    const bl = typeof l.blend === 'string' ? { albedo: l.blend, roughness: l.blend } : l.blend && typeof l.blend === 'object' ? l.blend : {};
    if (l.blend && typeof l.blend === 'object') checkKeys(l.blend, { albedo: true, roughness: true, normal: true }, where + ' blend');
    const mode = (k, def) => { const v = bl[k] || def; if (!BLEND_MODES.includes(v)) { warn(`${where}: blend ${k} "${v}" is not one of ${BLEND_MODES.join(', ')}`); return def; } return v; };
    let nb = bl.normal || (l.normal === 'over' ? 'over' : 'replace');
    if (!NORMAL_BLENDS.includes(nb)) { warn(`${where}: blend normal "${nb}" is not one of replace, over, add, keep`); nb = 'replace'; }
    nb = nb === 'cover' ? 'replace' : nb === 'add' ? 'over' : nb;
    const blend = { a: mode('albedo', tex >= 0 ? 'replace' : 'multiply'), r: mode('roughness', tex >= 0 ? 'replace' : 'multiply'), n: nb };
    let hex = !!hexOf(l.antiTiling) && tex >= 0;
    if (hex && mapping === 'triplanar') { warn(`${where}: antiTiling works on planar mappings (uv, uv2, world), not triplanar`); hex = false; }
    if (hexOf(l.antiTiling) && typeof l.antiTiling === 'object') checkKeys(l.antiTiling, HEX_SCHEMA, where + ' antiTiling');
    let detail = -1;
    if (l.detail) {
      checkKeys(l.detail, DETAIL_SCHEMA, where + ' detail');
      if (tex < 0 || !l.detail.texture) warn(`${where}: a detail map needs a textured layer and detail.texture`); else detail = detailOf(l.detail);
    }
    const detailHex = l.detail && hexOf(l.detail.antiTiling) && mapping !== 'triplanar' ? hexPack(hexOf(l.detail.antiTiling)) : null;
    return { tex, mapping, over: nb === 'over', blend, detailHex, vertex: m.vertex && CH[m.vertex] ? CH[m.vertex] : '', map, channel: CH[m.channel || 'r'] || 'x',
      mapUv: m.mapUv || 'uv', facing: !!m.facing, altitude: !!m.altitude, noise: m.noise ? { octaves: Math.max(1, Math.min(8, m.noise.octaves || 4)), seed: (m.noise.seed || i * 17 + 3) >>> 0 } : null,
      object: m.space === 'object', invert: !!m.invert, wgsl: m.wgsl || '', height: (l.heightBlend || 0) > 0, hex, detail };
  });
  let surf = null;
  if (hasSurfaceFeatures(spec)) {
    const hexOpt = hexOf(spec.antiTiling);
    if (hexOpt && typeof spec.antiTiling === 'object') checkKeys(spec.antiTiling, HEX_SCHEMA, where0 + ' antiTiling');
    if (hexOpt && baseMapping === 'triplanar') warn(`${where0}: antiTiling works on planar mappings (uv, world), not triplanar`);
    if (spec.detail) checkKeys(spec.detail, DETAIL_SCHEMA, where0 + ' detail');
    if (spec.parallax) checkKeys(spec.parallax, PARALLAX_SCHEMA, where0 + ' parallax');
    if (spec.parallax && baseMapping === 'triplanar') warn(`${where0}: parallax works on planar mappings (uv, world), not triplanar`);
    if (spec.parallax && !spec.texture) warn(`${where0}: parallax needs a base texture (its height channel)`);
    let bake = null;
    if (spec.bake) {
      checkKeys(spec.bake, BAKE_SCHEMA, where0 + ' bake');
      bake = { uv: spec.bake.uv === 'uv' ? 'uv' : 'uv2', object: spec.bake.space === 'object' && !!spec.bake.normal,
        n: spec.bake.normal ? slot({ ...spec.bake.normal, as: 'normal' }, where0 + ' bake normal') : -1,
        o: spec.bake.occlusion ? slot({ ...spec.bake.occlusion, as: 'data' }, where0 + ' bake occlusion') : -1 };
    }
    surf = { mapping: baseMapping, hex: !!hexOpt && baseMapping !== 'triplanar' && !!spec.texture,
      detail: spec.detail?.texture ? detailOf(spec.detail) : -1, detailHex: spec.detail && hexOf(spec.detail.antiTiling) && baseMapping !== 'triplanar' ? hexPack(hexOf(spec.detail.antiTiling)) : null,
      pom: !!spec.parallax && baseMapping !== 'triplanar' && !!spec.texture, pomShadow: !!spec.parallax && (spec.parallax.shadow ?? 0.6) > 0,
      bake, variation: Array.isArray(spec.variation) && spec.variation[0] !== spec.variation[1] };
  }
  const fix = (d) => (d <= -2 ? textures.length + (-2 - d) : d);
  for (const l of layers) l.detail = fix(l.detail);
  if (surf) surf.detail = fix(surf.detail);
  textures.push(...details);
  const vertexMask = layers.some((l) => l.vertex) || spec.vertexColor === 'data';
  const key = JSON.stringify(layers.map((l) => [l.tex, l.mapping, l.over, l.vertex, l.map, l.channel, l.mapUv, l.facing, l.altitude, l.noise, l.object, l.invert, l.wgsl, l.height, l.hex, l.detail, l.blend, l.detailHex]))
    + (spec.texture ? '|base' : '') + (surf ? '|surf' + JSON.stringify(surf) : '');
  return { layers, textures, maskMaps, vertexMask, key: key + (ownDetails.length ? '|own' + ownDetails.length : '') + (vertexMask ? '|vdata' : ''), base: !!spec.texture, surf, ownDetails, ownSize };
}

export function packLayers(spec) {
  const out = new Float32Array(LAYER_FLOATS);
  (spec.layers || []).slice(0, MAX_LAYERS).forEach((l, i) => {
    const m = l.mask || {}, o = i * LAYER_VEC4S * 4, d = m.dir || [0, 1, 0], dl = Math.hypot(...d) || 1;
    const fa = m.facing || [0, 0], al = m.altitude || [0, 0], nz = m.noise || {}, nr = nz.range || [0.4, 0.6], hx = hexOf(l.antiTiling) || {};
    out.set([...lin(l.color), 1 / (l.scale || spec.scale || 1)], o);
    out.set([l.roughness ?? 1, l.metallic || 0, l.normalScale ?? 1, l.heightBlend || 0], o + 4);
    out.set([fa[0], fa[1], al[0], al[1]], o + 8);
    out.set([d[0] / dl, d[1] / dl, d[2] / dl, l.amount ?? 1], o + 12);
    out.set([1 / (nz.scale || 1), nr[0], nr[1], 1 / (m.mapScale || 1)], o + 16);
    out.set(hexPack(hx), o + 20);
    out.set(detailPack(l.detail || {}), o + 24);
    out.set(fadePack(l.detail, hx.size), o + 28);
  });
  const b = BASE * 4, hx = hexOf(spec.antiTiling) || {}, px = spec.parallax || {}, st = px.steps || [8, 32], pd = px.distance || [8, 24], v = Array.isArray(spec.variation) ? spec.variation : [1, 1];
  out.set(hexPack(hx), b);
  out.set(detailPack(spec.detail || {}), b + 4);
  out.set(fadePack(spec.detail, hx.size), b + 8);
  out.set([px.depth ?? 0.03, st[0], st[1], pd[1]], b + 12);
  out.set([px.shadow ?? 0.6, px.shadowSteps ?? 8, pd[0], 0], b + 16);
  out.set([v[0], v[1], 1 / (spec.variationScale || 50), 0], b + 20);
  out.set([spec.bake?.strength ?? 1, spec.bake?.ao ?? 1, 0, 0], b + 24);
  out.set([spec.magnify === 'linear' ? 0 : 1, 0, 0, 0], b + 28);
  return out;
}

const LAYER_LIB = `
struct LayerSample { a: vec4f, o: vec4f, n: vec3f };
fn lhash(p: vec3i, s: u32) -> f32 {
  let h = bitcast<vec3u>(p) * vec3u(374761393u, 668265263u, 2147483647u);
  var x = h.x + h.y + h.z + s * 144665u;
  x = (x ^ (x >> 13u)) * 1274126177u; x = x ^ (x >> 16u);
  return f32(x >> 8u) / 16777216.0;
}
fn lnoise(p: vec3f, s: u32) -> f32 {
  let i = vec3i(floor(p)); let f = p - floor(p); let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = mix(mix(lhash(i, s), lhash(i + vec3i(1, 0, 0), s), u.x), mix(lhash(i + vec3i(0, 1, 0), s), lhash(i + vec3i(1, 1, 0), s), u.x), u.y);
  let b = mix(mix(lhash(i + vec3i(0, 0, 1), s), lhash(i + vec3i(1, 0, 1), s), u.x), mix(lhash(i + vec3i(0, 1, 1), s), lhash(i + vec3i(1, 1, 1), s), u.x), u.y);
  return mix(a, b, u.z);
}
fn lfbm(p: vec3f, octaves: i32, s: u32) -> f32 {
  var sum = 0.0; var amp = 0.5; var q = p; var norm = 0.0;
  for (var i = 0; i < octaves; i++) { sum += amp * lnoise(q, s + u32(i) * 31u); norm += amp; amp *= 0.5; q = q * 2.03 + vec3f(17.1, 3.7, 9.3); }
  return sum / norm;
}
fn lgam(x: vec3f) -> vec3f { return pow(max(x, vec3f(0.0)), vec3f(1.0 / 2.2)); }
fn lgin(x: vec3f) -> vec3f { return pow(max(x, vec3f(0.0)), vec3f(2.2)); }
fn lover3(a: vec3f, l: vec3f) -> vec3f { return select(1.0 - 2.0 * (1.0 - a) * (1.0 - l), 2.0 * a * l, a < vec3f(0.5)); }
fn lover1(a: f32, l: f32) -> f32 { return select(1.0 - 2.0 * (1.0 - a) * (1.0 - l), 2.0 * a * l, a < 0.5); }
fn lstep(a: f32, b: f32, x: f32) -> f32 { if (a == b) { return select(0.0, 1.0, x >= a); } let t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
struct Cub { a: vec2f, b: vec2f, c: vec2f, d: vec2f, w: vec4f };
fn cubTaps(uv: vec2f, sz: vec2f) -> Cub {
  let t = uv * sz - 0.5; let i = floor(t); let f = t - i; let f2 = f * f; let f3 = f2 * f;
  let w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0; let w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  let w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0; let w3 = f3 / 6.0;
  let s0 = w0 + w1; let s1 = w2 + w3;
  let o0 = (i - 0.5 + w1 / s0) / sz; let o1 = (i + 1.5 + w3 / s1) / sz;
  var c: Cub; c.a = o0; c.b = vec2f(o1.x, o0.y); c.c = vec2f(o0.x, o1.y); c.d = o1;
  c.w = vec4f(s0.x * s0.y, s1.x * s0.y, s0.x * s1.y, s1.x * s1.y);
  return c;
}
fn texCub(t: texture_2d_array<f32>, c: Cub, i: i32, dx: vec2f, dy: vec2f) -> vec4f {
  return textureSampleGrad(t, matSampler, c.a, i, dx, dy) * c.w.x + textureSampleGrad(t, matSampler, c.b, i, dx, dy) * c.w.y
    + textureSampleGrad(t, matSampler, c.c, i, dx, dy) * c.w.z + textureSampleGrad(t, matSampler, c.d, i, dx, dy) * c.w.w;
}
fn magnifyK(sz: vec2f, dx: vec2f, dy: vec2f) -> f32 {
  let fp = sqrt(max(dot(dx * sz, dx * sz), dot(dy * sz, dy * sz)));
  return select(0.0, 1.0 - smoothstep(0.55, 0.85, fp), lyr[${BASE + 7}].x > 0.5);
}
fn layerPlanar(i: i32, uv: vec2f, dx0: vec2f, dy0: vec2f, F: mat3x3f, strength: f32) -> LayerSample {
  let dx = dx0 * viewMipScale(); let dy = dy0 * viewMipScale();
  var r: LayerSample;
  let sz = vec2f(textureDimensions(albedoTex).xy);
  let k = magnifyK(sz, dx, dy);
  var a = vec4f(0.0); var o = vec4f(0.0); var nn = vec4f(0.0);
  if (k < 0.999) {
    a = textureSampleGrad(albedoTex, matSampler, uv, i, dx, dy); o = textureSampleGrad(ormTex, matSampler, uv, i, dx, dy); nn = textureSampleGrad(normalTex, matSampler, uv, i, dx, dy);
  }
  if (k > 0.001) {
    let c = cubTaps(uv, sz);
    a = mix(a, texCub(albedoTex, c, i, dx, dy), k); o = mix(o, texCub(ormTex, c, i, dx, dy), k); nn = mix(nn, texCub(normalTex, c, i, dx, dy), k);
  }
  r.a = a; r.o = o;
  let tn = unpackN(nn, strength);
  r.n = normalize(F[0] * tn.x + F[1] * tn.y + F[2] * tn.z);
  return r;
}
fn layerTri(i: i32, p: vec3f, ln: vec3f, N: vec3f, dpx0: vec3f, dpy0: vec3f, strength: f32) -> LayerSample {
  let dpx = dpx0 * viewMipScale(); let dpy = dpy0 * viewMipScale();
  var w = pow(abs(ln), vec3f(4.0)); w /= (w.x + w.y + w.z);
  w = select(vec3f(0.0), w, w > vec3f(0.01)); w /= (w.x + w.y + w.z);
  var r: LayerSample;
  r.a = vec4f(0.0); r.o = vec4f(0.0);
  var nrm = vec3f(0.0);
  if (w.x > 0.0) {
    r.a += textureSampleGrad(albedoTex, matSampler, p.zy, i, dpx.zy, dpy.zy) * w.x; r.o += textureSampleGrad(ormTex, matSampler, p.zy, i, dpx.zy, dpy.zy) * w.x;
    let nx = unpackN(textureSampleGrad(normalTex, matSampler, p.zy, i, dpx.zy, dpy.zy), strength); nrm += vec3f(nx.xy + N.zy, abs(nx.z) * N.x).zyx * w.x;
  }
  if (w.y > 0.0) {
    r.a += textureSampleGrad(albedoTex, matSampler, p.xz, i, dpx.xz, dpy.xz) * w.y; r.o += textureSampleGrad(ormTex, matSampler, p.xz, i, dpx.xz, dpy.xz) * w.y;
    let ny = unpackN(textureSampleGrad(normalTex, matSampler, p.xz, i, dpx.xz, dpy.xz), strength); nrm += vec3f(ny.xy + N.xz, abs(ny.z) * N.y).xzy * w.y;
  }
  if (w.z > 0.0) {
    r.a += textureSampleGrad(albedoTex, matSampler, p.xy, i, dpx.xy, dpy.xy) * w.z; r.o += textureSampleGrad(ormTex, matSampler, p.xy, i, dpx.xy, dpy.xy) * w.z;
    let nz = unpackN(textureSampleGrad(normalTex, matSampler, p.xy, i, dpx.xy, dpy.xy), strength); nrm += vec3f(nz.xy + N.xy, abs(nz.z) * N.z) * w.z;
  }
  r.n = normalize(nrm);
  return r;
}
fn cotFrame(N: vec3f, dp1: vec3f, dp2: vec3f, du1: vec2f, du2: vec2f) -> mat3x3f {
  let dp2perp = cross(dp2, N); let dp1perp = cross(N, dp1);
  let T = dp2perp * du1.x + dp1perp * du2.x; let B = dp2perp * du1.y + dp1perp * du2.y;
  let det = dot(dp1, dp2perp);
  let inv = select(-1.0, 1.0, det >= 0.0) * inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
  return mat3x3f(T * inv, B * inv, N);
}
fn overFrame(F: mat3x3f, N2: vec3f) -> mat3x3f { return mat3x3f(F[0] - N2 * dot(N2, F[0]), F[1] - N2 * dot(N2, F[1]), N2); }
`;

const SURFACE_LIB = `
fn rot2(v: vec2f, a: f32) -> vec2f { let c = cos(a); let s = sin(a); return vec2f(c * v.x - s * v.y, s * v.x + c * v.y); }
fn gradFrame(N: vec3f, dp1: vec3f, dp2: vec3f, du1: vec2f, du2: vec2f) -> mat2x3f {
  let dp2perp = cross(dp2, N); let dp1perp = cross(N, dp1);
  let det = dot(dp1, dp2perp);
  let id = select(1.0 / det, 0.0, abs(det) < 1e-14);
  return mat2x3f((dp2perp * du1.x + dp1perp * du2.x) * id, (dp2perp * du1.y + dp1perp * du2.y) * id);
}
fn hexHash(v: vec2f) -> vec3f {
  let p = bitcast<vec2u>(vec2i(v)) * vec2u(1597334673u, 3812015801u);
  var h = (p.x ^ p.y) * 1597334673u; h = h ^ (h >> 16u);
  let a = h * 747796405u; let b = a * 2891336453u; let c = b * 1181783497u;
  return vec3f(f32(h >> 8u), f32(a >> 8u), f32(c >> 8u)) / 16777216.0;
}
struct HexTap { uv: vec2f, ang: f32 };
fn hexTap(v: vec2f, st: vec2f, k: f32, rot: f32) -> HexTap {
  let cen = vec2f(v.x, 0.5 * v.x + 0.8660254 * v.y) / k;
  let r = hexHash(v);
  var t: HexTap;
  t.ang = (r.x - 0.5) * 6.2831853 * rot;
  t.uv = rot2(st - cen, t.ang) + cen + r.yz * 8.0;
  return t;
}
fn hexPlanar(i: i32, st: vec2f, dx0: vec2f, dy0: vec2f, F: mat3x3f, strength: f32, P: vec4f, size: f32) -> LayerSample {
  let dx = dx0 * viewMipScale(); let dy = dy0 * viewMipScale();
  let k = 3.4641016 / max(size, 0.05);
  let s = st * k;
  let sk = vec2f(s.x, -0.57735027 * s.x + 1.15470054 * s.y);
  let b = floor(sk); let f = sk - b;
  let z = 1.0 - f.x - f.y;
  let up = select(0.0, 1.0, z < 0.0); let s2 = 2.0 * up - 1.0;
  let bw = vec3f(-z * s2, up - f.y * s2, up - f.x * s2);
  let t1 = hexTap(b + vec2f(up, up), st, k, P.x); let t2 = hexTap(b + vec2f(up, 1.0 - up), st, k, P.x); let t3 = hexTap(b + vec2f(1.0 - up, up), st, k, P.x);
  let o1 = textureSampleGrad(ormTex, matSampler, t1.uv, i, rot2(dx, t1.ang), rot2(dy, t1.ang));
  let o2 = textureSampleGrad(ormTex, matSampler, t2.uv, i, rot2(dx, t2.ang), rot2(dy, t2.ang));
  let o3 = textureSampleGrad(ormTex, matSampler, t3.uv, i, rot2(dx, t3.ang), rot2(dy, t3.ang));
  var W = pow(max(bw, vec3f(0.0)), vec3f(P.y)) * mix(vec3f(1.0), vec3f(o1.w, o2.w, o3.w) + 0.02, P.z);
  W /= max(W.x + W.y + W.z, 1e-6);
  let a1 = textureSampleGrad(albedoTex, matSampler, t1.uv, i, rot2(dx, t1.ang), rot2(dy, t1.ang));
  let a2 = textureSampleGrad(albedoTex, matSampler, t2.uv, i, rot2(dx, t2.ang), rot2(dy, t2.ang));
  let a3 = textureSampleGrad(albedoTex, matSampler, t3.uv, i, rot2(dx, t3.ang), rot2(dy, t3.ang));
  let n1 = unpackN(textureSampleGrad(normalTex, matSampler, t1.uv, i, rot2(dx, t1.ang), rot2(dy, t1.ang)), strength);
  let n2 = unpackN(textureSampleGrad(normalTex, matSampler, t2.uv, i, rot2(dx, t2.ang), rot2(dy, t2.ang)), strength);
  let n3 = unpackN(textureSampleGrad(normalTex, matSampler, t3.uv, i, rot2(dx, t3.ang), rot2(dy, t3.ang)), strength);
  let pv = mix(1.0, inverseSqrt(max(dot(W, W), 1e-4)), P.w);
  let ma = textureSampleLevel(albedoTex, matSampler, vec2f(0.5), i, 16.0); let mo = textureSampleLevel(ormTex, matSampler, vec2f(0.5), i, 16.0);
  var r: LayerSample;
  let ab = a1 * W.x + a2 * W.y + a3 * W.z; let ob = o1 * W.x + o2 * W.y + o3 * W.z;
  r.a = vec4f(clamp(ma.rgb + (ab.rgb - ma.rgb) * pv, vec3f(0.0), vec3f(1.0)), ab.a);
  r.o = clamp(mo + (ob - mo) * pv, vec4f(0.0), vec4f(1.0));
  let nxy = (rot2(n1.xy, -t1.ang) * W.x + rot2(n2.xy, -t2.ang) * W.y + rot2(n3.xy, -t3.ang) * W.z) * pv;
  let tn = normalize(vec3f(nxy, n1.z * W.x + n2.z * W.y + n3.z * W.z));
  r.n = normalize(F[0] * tn.x + F[1] * tn.y + F[2] * tn.z);
  return r;
}
fn detailMix(r0: LayerSample, d: LayerSample, mean: vec4f, meanO: vec4f, N: vec3f, D: vec4f, fade: f32) -> LayerSample {
  var r = r0;
  let L = vec3f(0.2126, 0.7152, 0.0722);
  let la = clamp(dot(d.a.rgb, L) / max(dot(mean.rgb, L), 0.02), 0.0, 4.0);
  r.a = vec4f(r.a.rgb * mix(1.0, la, D.y * fade), r.a.a);
  r.o.y = r.o.y * mix(1.0, clamp(d.o.y / max(meanO.y, 0.02), 0.0, 4.0), D.w * fade);
  r.n = normalize(r.n + (d.n - N) * D.z * fade);
  return r;
}
fn detailPlanar(r: LayerSample, i: i32, uv: vec2f, dx: vec2f, dy: vec2f, F: mat3x3f, D: vec4f, fade: f32) -> LayerSample {
  if (fade <= 0.0) { return r; }
  let d = layerPlanar(i, uv, dx, dy, mat3x3f(F[0], F[1], r.n), 1.0);
  return detailMix(r, d, textureSampleLevel(albedoTex, matSampler, vec2f(0.5), i, 16.0), textureSampleLevel(ormTex, matSampler, vec2f(0.5), i, 16.0), r.n, D, fade);
}
fn detailPlanarH(r: LayerSample, i: i32, uv: vec2f, dx: vec2f, dy: vec2f, F: mat3x3f, D: vec4f, fade: f32, H: vec4f) -> LayerSample {
  if (fade <= 0.0) { return r; }
  let d = hexPlanar(i, uv, dx, dy, mat3x3f(F[0], F[1], r.n), 1.0, H, 1.0);
  return detailMix(r, d, textureSampleLevel(albedoTex, matSampler, vec2f(0.5), i, 16.0), textureSampleLevel(ormTex, matSampler, vec2f(0.5), i, 16.0), r.n, D, fade);
}
fn detailTri(r: LayerSample, i: i32, p: vec3f, ln: vec3f, dpx: vec3f, dpy: vec3f, D: vec4f, fade: f32) -> LayerSample {
  if (fade <= 0.0) { return r; }
  let d = layerTri(i, p, ln, r.n, dpx, dpy, 1.0);
  return detailMix(r, d, textureSampleLevel(albedoTex, matSampler, vec2f(0.5), i, 16.0), textureSampleLevel(ormTex, matSampler, vec2f(0.5), i, 16.0), r.n, D, fade);
}
`;

const P_ = (k) => `lyr[${BASE + k}]`;
export const DETAIL_BINDING = 11;
function ownDetailLib() {
  const pick = (name) => { const L = LAYER_LIB.includes(`fn ${name}(`) ? LAYER_LIB : SURFACE_LIB, a = L.indexOf(`fn ${name}(`); let depth = 0, i = L.indexOf('{', a); for (; i < L.length; i++) { if (L[i] === '{') depth++; else if (L[i] === '}' && --depth === 0) break; } return L.slice(a, i + 1); };
  const own = (code) => code.replace(/albedoTex/g, 'detailA').replace(/normalTex/g, 'detailN').replace(/ormTex/g, 'detailO');
  const mean = (t) => `textureSampleLevel(${t}, matSampler, vec2f(0.5), i, 16.0)`;
  return `
@group(1) @binding(${DETAIL_BINDING}) var detailA: texture_2d_array<f32>;
@group(1) @binding(${DETAIL_BINDING + 1}) var detailN: texture_2d_array<f32>;
@group(1) @binding(${DETAIL_BINDING + 2}) var detailO: texture_2d_array<f32>;
${own(pick('layerPlanar')).replace('fn layerPlanar(', 'fn layerPlanarD(')}
${own(pick('layerTri')).replace('fn layerTri(', 'fn layerTriD(')}
${own(pick('hexPlanar')).replace('fn hexPlanar(', 'fn hexPlanarD(')}
${own(pick('detailPlanarH')).replace('fn detailPlanarH(', 'fn detailPlanarHD(').replace('hexPlanar(', 'hexPlanarD(')}
fn detailPlanarD(r: LayerSample, i: i32, uv: vec2f, dx: vec2f, dy: vec2f, F: mat3x3f, D: vec4f, fade: f32) -> LayerSample {
  if (fade <= 0.0) { return r; }
  let d = layerPlanarD(i, uv, dx, dy, mat3x3f(F[0], F[1], r.n), 1.0);
  return detailMix(r, d, ${mean('detailA')}, ${mean('detailO')}, r.n, D, fade);
}
fn detailTriD(r: LayerSample, i: i32, p: vec3f, ln: vec3f, dpx: vec3f, dpy: vec3f, D: vec4f, fade: f32) -> LayerSample {
  if (fade <= 0.0) { return r; }
  let d = layerTriD(i, p, ln, r.n, dpx, dpy, 1.0);
  return detailMix(r, d, ${mean('detailA')}, ${mean('detailO')}, r.n, D, fade);
}
`;
}
const detailCall = (kind, d, rest, hex) => {
  const h = hex && kind === 'Planar', k = kind + (h ? 'H' : ''), args = [...rest.slice(1), ...(h ? [`vec4f(${hex.map((x) => Number(x).toFixed(4)).join(', ')})`] : [])];
  return d >= OWN_DETAIL ? `detail${k}D(${rest[0]}, ${d - OWN_DETAIL}, ${args.join(', ')})` : `detail${k}(${rest[0]}, ${d}, ${args.join(', ')})`;
};

function surfWGSL(plan, o) {
  const S = plan.surf, hasT = (o.attrs || []).includes('tangent'), hasUv2 = (o.attrs || []).includes('uv2');
  const planar = S.mapping !== 'triplanar';
  const coord = S.mapping === 'world' ? 'worldTile(in.wpos.xz, mat.pbr.w)' : S.mapping === 'uv2' && hasUv2 ? 'in.uv2 * mat.pbr.w' : 'in.uv * mat.pbr.w';
  const bakeUv = S.bake ? (S.bake.uv === 'uv2' ? (hasUv2 ? 'in.uv2' : 'in.uv') : 'in.uv') : '';
  const lines = [];
  lines.push(`var r: SurfBase; r.s.a = vec4f(1.0); r.s.o = vec4f(1.0, 1.0, 0.0, 0.5); r.s.n = geoN0; r.geo = geoN0; r.dp = vec3f(0.0); r.duv = vec2f(0.0); r.shadow = 0.0; r.ao = 1.0;`);
  lines.push(`let dP1 = dpdx(in.wpos); let dP2 = dpdy(in.wpos);`);
  lines.push(`let ready = mat.flags.w > 0.5; let tex = ready && mat.emissive.w > 0.5;`);
  lines.push(`let camD = distance(frame.camPos.xyz, in.wpos);`);
  if (S.bake) {
    lines.push(`let bUv = ${bakeUv}; let dB1 = dpdx(bUv); let dB2 = dpdy(bUv);`);
    if (S.bake.n >= 0 && S.bake.object) lines.push(`{
      let c = textureSampleGrad(userTex${S.bake.n}, matSampler, bUv, dB1 * viewMipScale(), dB2 * viewMipScale()).xyz * 2.0 - 1.0;
      let side = select(-1.0, 1.0, dot(in.nrm, geoN0) >= 0.0);
      let on = normalize(mat3x3f(in.on0, in.on1, in.on2) * c) * side;
      r.geo = normalize(mix(geoN0, on, ${P_(6)}.x)); r.s.n = r.geo;
    }`);
    else if (S.bake.n >= 0) lines.push(`{
      let c = textureSampleGrad(userTex${S.bake.n}, matSampler, bUv, dB1 * viewMipScale(), dB2 * viewMipScale()).xyz * 2.0 - 1.0;
      let Fb = cotFrame(geoN0, dP1, dP2, dB1, dB2);
      let tn = vec3f(c.xy * ${P_(6)}.x, max(c.z, 0.05));
      r.geo = normalize(Fb[0] * tn.x + Fb[1] * tn.y + Fb[2] * tn.z); r.s.n = r.geo;
    }`);
  }
  if (planar) {
    lines.push(`let c0 = ${coord}; let dC1 = dpdx(c0); let dC2 = dpdy(c0);`);
    lines.push(`let uvG = gradFrame(geoN0, dP1, dP2, dpdx(in.uv), dpdy(in.uv));`);
    lines.push(S.mapping === 'uv' && hasT ? `let F = mat3x3f(in.tan.xyz, cross(in.nrm * sign(dot(in.nrm, geoN0)), in.tan.xyz) * in.tan.w, r.geo);`
      : `let F = cotFrame(r.geo, dP1, dP2, dC1, dC2);`);
    lines.push(`var c = c0;`);
    if (S.pom) {
      lines.push(`{
      let V = normalize(frame.camPos.xyz - in.wpos);
      let NoV = dot(V, geoN0);
      let fade = (1.0 - smoothstep(${P_(4)}.z, ${P_(3)}.w, camD)) * smoothstep(0.04, 0.25, NoV);
      let G = gradFrame(geoN0, dP1, dP2, dC1, dC2);
      if (tex && fade > 0.001) {
        let depth = ${P_(3)}.x * fade;
        let Vp = V - geoN0 * NoV;
        let shift = -vec2f(dot(G[0], Vp), dot(G[1], Vp)) / max(NoV, 0.2) * depth;
        let n = i32(clamp(mix(${P_(3)}.z, ${P_(3)}.y, NoV) * sqrt(fade) + 1.0, 4.0, 64.0));
        let stepH = 1.0 / f32(n);
        var rayH = 1.0; var prevC = c; var prevD = 0.0;
        var h = textureSampleGrad(ormTex, matSampler, c, 0, dC1 * viewMipScale(), dC2 * viewMipScale()).w;
        for (var i = 0; i < n && h < rayH; i++) { prevC = c; prevD = rayH - h; rayH -= stepH; c += shift * stepH; h = textureSampleGrad(ormTex, matSampler, c, 0, dC1 * viewMipScale(), dC2 * viewMipScale()).w; }
        let after = max(h - rayH, 0.0);
        let t = after / max(after + prevD, 1e-5);
        c = mix(c, prevC, t); rayH = rayH + stepH * t;
        r.dp = -Vp / max(NoV, 0.2) * (1.0 - rayH) * depth;
        r.duv = vec2f(dot(uvG[0], r.dp), dot(uvG[1], r.dp));${S.pomShadow ? `
        let L = frame.sunDir.xyz; let NoL = dot(L, geoN0);
        if (${P_(4)}.x > 0.0 && NoL > 0.0 && rayH < 0.999) {
          let Lp = L - geoN0 * NoL;
          let sl = vec2f(dot(G[0], Lp), dot(G[1], Lp)) / max(NoL, 0.2) * depth;
          let k = i32(clamp(${P_(4)}.y, 2.0, 32.0)); var occ = 0.0;
          for (var j = 1; j <= k; j++) {
            let fj = f32(j) / f32(k); let hr = rayH + (1.0 - rayH) * fj;
            let hs = textureSampleGrad(ormTex, matSampler, c + sl * (1.0 - rayH) * fj, 0, dC1 * viewMipScale(), dC2 * viewMipScale()).w;
            occ = max(occ, (hs - hr) * (1.0 - fj));
          }
          r.shadow = clamp(occ * 12.0, 0.0, 1.0) * ${P_(4)}.x * fade;
        }` : ''}
      }
    }`);
    }
    lines.push(`if (tex) { r.s = ${S.hex ? `hexPlanar(0, c, dC1, dC2, F, mat.pbr.z, ${P_(0)}, ${P_(2)}.z)` : `layerPlanar(0, c, dC1, dC2, F, mat.pbr.z)`}; }`);
    if (S.detail >= 0) {
      const dc = S.mapping === 'world' ? `worldTile(in.wpos.xz + r.dp.xz, ${P_(1)}.x)` : `(in.uv + r.duv) * ${P_(1)}.x`;
      const k = `${P_(1)}.x / mat.pbr.w`, onUv = S.mapping === 'uv2';
      if (onUv) lines.push(`let dU1 = dpdx(in.uv); let dU2 = dpdy(in.uv); let Fd = cotFrame(r.geo, dP1, dP2, dU1, dU2);`);
      lines.push(`if (ready) { r.s = ${detailCall('Planar', S.detail, ['r.s', dc, onUv ? `dU1 * ${P_(1)}.x` : `dC1 * ${k}`, onUv ? `dU2 * ${P_(1)}.x` : `dC2 * ${k}`, onUv ? 'Fd' : 'F', P_(1), `1.0 - smoothstep(${P_(2)}.x, ${P_(2)}.y, camD)`], S.detailHex)}; }`);
    }
  } else {
    lines.push(`let dL1 = dpdx(in.lpos); let dL2 = dpdy(in.lpos); let ln = normalize(in.lnrm);`);
    lines.push(`if (tex) { let t = layerTri(0, in.lpos * mat.pbr.w, ln, r.geo, dL1 * mat.pbr.w, dL2 * mat.pbr.w, mat.pbr.z); r.s = t; r.s.n = normalize(mix(r.geo, t.n, 0.85)); }`);
    if (S.detail >= 0) lines.push(`if (ready) { r.s = ${detailCall('Tri', S.detail, ['r.s', `in.lpos * ${P_(1)}.x`, 'ln', `dL1 * ${P_(1)}.x`, `dL2 * ${P_(1)}.x`, P_(1), `1.0 - smoothstep(${P_(2)}.x, ${P_(2)}.y, camD)`])}; }`);
  }
  if (S.bake && S.bake.o >= 0) lines.push(`r.ao = mix(1.0, textureSampleGrad(userTex${S.bake.o}, matSampler, bUv, dB1 * viewMipScale(), dB2 * viewMipScale()).x, ${P_(6)}.y);`);
  if (S.variation) lines.push(`r.s.a = vec4f(r.s.a.rgb * mix(mat.terrain.x, mat.terrain.y, fbmN((in.wpos.xz + r.dp.xz + frame.origin.xz) * mat.terrain.z, 4)), r.s.a.a);`);
  return `
struct SurfBase { s: LayerSample, geo: vec3f, dp: vec3f, duv: vec2f, shadow: f32, ao: f32 };
fn surfBase(in: VOut, geoN0: vec3f) -> SurfBase {
  ${lines.join('\n  ')}
  return r;
}
`;
}

const blendA = (m) => ({ replace: 'la', multiply: 'b.albedo * la', screen: 'lgin(1.0 - (1.0 - lgam(b.albedo)) * (1.0 - lgam(la)))',
  overlay: 'lgin(lover3(lgam(b.albedo), lgam(la)))', add: 'lgin(min(lgam(b.albedo) + lgam(la), vec3f(1.0)))' })[m];
const blendR = (m) => ({ replace: 'lo.y', multiply: 'b.orm.y * lo.y', screen: '1.0 - (1.0 - b.orm.y) * (1.0 - lo.y)', overlay: 'lover1(b.orm.y, lo.y)', add: 'clamp(b.orm.y + lo.y, 0.0, 1.0)' })[m];
export function layersWGSL(plan, binding, o = {}) {
  const hasT = (o.attrs || []).includes('tangent'), hasUv2 = (o.attrs || []).includes('uv2');
  const L = plan.layers, uses = (m) => L.some((l) => l.mapping === m || (m === 'uv2' && l.mapUv === 'uv2') || (m === 'world' && l.mapUv === 'world'));
  const uv2 = hasUv2 ? 'in.uv2' : 'vec2f(0.0)', duv2 = hasUv2 ? 'din.uv2' : 'vec2f(0.0)';
  const surfLib = plan.surf || L.some((l) => l.hex || l.detail >= 0);
  const pre = [
    uses('uv') || L.some((l) => l.mapUv === 'uv') ? `let dU1 = dpdx(din.uv); let dU2 = dpdy(din.uv);` : '',
    uses('uv2') ? `let dV1 = dpdx(${duv2}); let dV2 = dpdy(${duv2});` : '',
    uses('world') ? `let dW1 = dpdx(din.wpos.xz); let dW2 = dpdy(din.wpos.xz);` : '',
    uses('triplanar') ? `let dL1 = dpdx(din.lpos); let dL2 = dpdy(din.lpos);` : '',
    L.some((l) => l.tex >= 0 && l.mapping !== 'triplanar') ? `let dP1 = dpdx(din.wpos); let dP2 = dpdy(din.wpos);` : '',
    L.some((l) => l.tex >= 0 && l.mapping === 'uv') ? (hasT ? `let Fuv = mat3x3f(in.tan.xyz, cross(in.nrm * sign(dot(in.nrm, geoN)), in.tan.xyz) * in.tan.w, in.nrm * sign(dot(in.nrm, geoN)));`
      : '') : '',
    L.some((l) => l.detail >= 0) ? `let camD = distance(frame.camPos.xyz, din.wpos);` : '',
  ].filter(Boolean).join('\n  ');
  const body = L.map((l, i) => {
    const P = (k) => `lyr[${i * LAYER_VEC4S + k}]`, pos = l.object ? 'in.lpos' : '(in.wpos + frame.origin.xyz)';
    const terms = [
      l.vertex ? `m *= in.col.${l.vertex};` : '',
      l.map >= 0 ? (() => { const c = { uv2: [uv2, 'dV1', 'dV2'], world: ['in.wpos.xz', 'dW1', 'dW2'] }[l.mapUv] || ['in.uv', 'dU1', 'dU2'], k = `${P(4)}.w`;
        const at = l.mapUv === 'world' ? `worldTile(in.wpos.xz, ${k})` : `${c[0]} * ${k}`;
        return `if (m > 0.002) { m *= textureSampleGrad(userTex${l.map}, matSampler, ${at}, ${c[1]} * ${k} * viewMipScale(), ${c[2]} * ${k} * viewMipScale()).${l.channel}; }`; })() : '',
      l.facing ? `m *= lstep(${P(2)}.x, ${P(2)}.y, dot(b.N, ${P(3)}.xyz));` : '',
      l.altitude ? `m *= lstep(${P(2)}.z, ${P(2)}.w, ${pos}.y);` : '',
      l.noise ? (l.invert ? `m *= lstep(${P(4)}.y, ${P(4)}.z, lfbm(${pos} * ${P(4)}.x, ${l.noise.octaves}, ${l.noise.seed}u));`
        : `if (m > 0.002) { m *= lstep(${P(4)}.y, ${P(4)}.z, lfbm(${pos} * ${P(4)}.x, ${l.noise.octaves}, ${l.noise.seed}u)); }`) : '',
      l.invert ? `m = 1.0 - m;` : '',
    ].filter(Boolean).join(' ');
    const F = { uv: hasT ? 'Fuv' : 'cotFrame(geoN, dP1, dP2, dU1, dU2)', uv2: 'cotFrame(geoN, dP1, dP2, dV1, dV2)', world: 'cotFrame(geoN, dP1, dP2, dW1, dW2)' }[l.mapping];
    const coord = { uv: 'in.uv', uv2: uv2, world: 'in.wpos.xz' }[l.mapping], d = { uv: ['dU1', 'dU2'], uv2: ['dV1', 'dV2'], world: ['dW1', 'dW2'] }[l.mapping];
    const Fl = l.over ? `overFrame(${F}, b.N)` : F;
    const at = (k) => (l.mapping === 'world' ? `worldTile(in.wpos.xz, ${k})` : `${coord} * ${k}`);
    let sample = l.tex < 0 ? '' : l.mapping === 'triplanar'
      ? `var t = layerTri(${l.tex}, in.lpos * ${P(0)}.w, normalize(in.lnrm), ${l.over ? 'b.N' : 'geoN'}, dL1 * ${P(0)}.w, dL2 * ${P(0)}.w, ${P(1)}.z);`
      : l.hex ? `var t = hexPlanar(${l.tex}, ${at(`${P(0)}.w`)}, ${d[0]} * ${P(0)}.w, ${d[1]} * ${P(0)}.w, ${Fl}, ${P(1)}.z, ${P(5)}, ${P(7)}.z);`
        : `var t = layerPlanar(${l.tex}, ${at(`${P(0)}.w`)}, ${d[0]} * ${P(0)}.w, ${d[1]} * ${P(0)}.w, ${Fl}, ${P(1)}.z);`;
    if (l.tex >= 0 && l.detail >= 0) {
      const fade = `1.0 - smoothstep(${P(7)}.x, ${P(7)}.y, camD)`;
      sample += l.mapping === 'triplanar'
        ? ` t = ${detailCall('Tri', l.detail, ['t', `in.lpos * ${P(6)}.x`, 'normalize(in.lnrm)', `dL1 * ${P(6)}.x`, `dL2 * ${P(6)}.x`, P(6), fade])};`
        : ` t = ${detailCall('Planar', l.detail, ['t', at(`${P(6)}.x`), `${d[0]} * ${P(6)}.x`, `${d[1]} * ${P(6)}.x`, Fl, P(6), fade], l.detailHex)};`;
    }
    const surf = l.tex < 0
      ? `let la = ${P(0)}.rgb; let lo = vec4f(b.orm.x, ${P(1)}.x, clamp(b.orm.z + ${P(1)}.y, 0.0, 1.0), 0.5); let ln = normalize(mix(geoN, b.N, ${P(1)}.z));`
      : `${sample} let la = t.a.rgb * ${P(0)}.rgb; let lo = vec4f(t.o.x, t.o.y * ${P(1)}.x, clamp(t.o.z + ${P(1)}.y, 0.0, 1.0), t.o.w); let ln = t.n;`;
    return `  {
    var m = ${P(3)}.w;
    ${terms}
    ${l.wgsl ? `{ ${l.wgsl} }` : ''}
    m = clamp(m, 0.0, 1.0);
    if (m > 0.002) {
      ${surf}
      var w = m;
      ${l.height ? `{
        let d = ${P(1)}.w; let ha = b.orm.w + (1.0 - m); let hl = lo.w + m; let top = max(ha, hl) - d;
        let wa = max(ha - top, 0.0); let wl = max(hl - top, 0.0); w = wl / max(wa + wl, 1e-5);
      }` : ''}
      b.albedo = mix(b.albedo, ${blendA(l.blend.a)}, w); b.orm = mix(b.orm, vec4f(lo.x, ${blendR(l.blend.r)}, lo.z, lo.w), w);${l.blend.n === 'keep' ? '' : ' b.N = normalize(mix(b.N, ln, w));'}
      ${o.debug === 'layers' ? `weights[${i}] = w;` : ''}
    }
  }`;
  }).join('\n');
  return `
@group(1) @binding(${binding}) var<uniform> lyr: array<vec4f, ${MAX_LAYERS * LAYER_VEC4S + BASE_VEC4S}>;
${LAYER_LIB}${surfLib ? SURFACE_LIB : ''}${plan.ownDetails?.length ? ownDetailLib() : ''}${plan.surf ? surfWGSL(plan, o) : ''}
struct Layered { albedo: vec3f, orm: vec4f, N: vec3f };
${o.debug === 'layers' ? `var<private> weights: array<f32, ${MAX_LAYERS}>;` : ''}
fn applyLayers(b0: Layered, in: VOut, din: VOut, geoN: vec3f) -> Layered {
  var b = b0;
  ${pre}
${body}
  return b;
}
${o.debug === 'layers' ? `
fn layersTint() -> vec3f {
  let C = array<vec3f, 8>(vec3f(0.9, 0.15, 0.1), vec3f(0.15, 0.8, 0.2), vec3f(0.15, 0.35, 0.95), vec3f(0.95, 0.85, 0.1),
    vec3f(0.85, 0.2, 0.8), vec3f(0.1, 0.85, 0.85), vec3f(0.95, 0.5, 0.1), vec3f(1.0, 1.0, 1.0));
  var c = vec3f(0.35);
  for (var i = 0; i < ${L.length}; i++) { c = mix(c, C[i], weights[i]); }
  return c;
}
` : ''}
`;
}
