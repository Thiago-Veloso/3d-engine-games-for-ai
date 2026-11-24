// Layered materials: several surfaces on one mesh, each placed by a mask (vertex color, a mask texture, facing, altitude,
// noise, or WGSL), blended by height with correctly combined normals. The material's own surface is the bottom layer;
// `material.layers` are coats on top, in order (docs/assets.md, Layered materials). The structure of the stack (which
// mask terms, mappings and normal modes exist) is compiled into the material's shader; every number lives in a uniform
// (LAYER_BINDING), so games change coverage, colors or wetness at runtime with renderer.writeMaterial(material).
import { warn, checkKeys } from '../../core/validate.js';

export const MAX_LAYERS = 8;
export const LAYER_VEC4S = 5;                        // per layer, in the layer uniform
export const LAYER_FLOATS = MAX_LAYERS * LAYER_VEC4S * 4;
export const LAYER_SCHEMA = { texture: true, scale: true, mapping: true, color: true, roughness: true, metallic: true, normalScale: true, normal: true,
  heightBlend: true, amount: true, mask: true, name: true };
export const MASK_SCHEMA = { vertex: true, map: true, channel: true, mapUv: true, mapScale: true, facing: true, dir: true, altitude: true, noise: true, space: true,
  invert: true, wgsl: true };
const NOISE_SCHEMA = { scale: true, octaves: true, range: true, seed: true };
const MAPPINGS = ['uv', 'uv2', 'triplanar', 'world'];
const CH = { r: 'x', g: 'y', b: 'z', a: 'w' };

/** Terrain's own form: `layers` as a list of texture refs (the terrain shader, 4 layers weighted by vertex color). */
export const isTerrainLayers = (layers) => Array.isArray(layers) && layers.length > 0 && layers.every((l) => l && (l.recipe || l.image));

const srgbToLin = (x) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
const lin = (hex) => { const v = parseInt(String(hex || '#ffffff').replace('#', ''), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => srgbToLin(c / 255)); };

/**
 * The stack's structure from a material spec: the texture refs of its array (base first when it has one, then each
 * textured layer), the mask maps (bound after the material's own `maps`), and a key that names the compiled variant.
 */
export function layerPlan(spec) {
  const list = (spec.layers || []).slice(0, MAX_LAYERS);
  if ((spec.layers || []).length > MAX_LAYERS) warn(`material "${spec.name || 'unnamed'}" has ${spec.layers.length} layers: only the first ${MAX_LAYERS} are drawn`);
  const textures = spec.texture ? [spec.texture] : [], maskMaps = [], userMaps = Math.min(4, (spec.maps || []).length);
  const layers = list.map((l, i) => {
    const where = `material "${spec.name || 'unnamed'}" layer ${i}`;
    checkKeys(l, LAYER_SCHEMA, where);
    const m = l.mask || {};
    checkKeys(m, MASK_SCHEMA, where + ' mask');
    if (m.noise) checkKeys(m.noise, NOISE_SCHEMA, where + ' mask noise');
    const mapping = l.mapping || (spec.triplanar ? 'triplanar' : 'uv');
    if (!MAPPINGS.includes(mapping)) warn(`${where}: mapping "${mapping}" is not one of ${MAPPINGS.join(', ')}`);
    let map = -1;
    if (m.map) {
      if (userMaps + maskMaps.length >= 4) warn(`${where}: no texture slot left for its mask map (4 slots: material.maps plus mask maps)`);
      else { map = userMaps + maskMaps.length; maskMaps.push(m.map); }
    }
    const tex = l.texture ? textures.push(l.texture) - 1 : -1;
    return { tex, mapping, over: l.normal === 'over', vertex: m.vertex && CH[m.vertex] ? CH[m.vertex] : '', map, channel: CH[m.channel || 'r'] || 'x',
      mapUv: m.mapUv || 'uv', facing: !!m.facing, altitude: !!m.altitude, noise: m.noise ? { octaves: Math.max(1, Math.min(8, m.noise.octaves || 4)), seed: (m.noise.seed || i * 17 + 3) >>> 0 } : null,
      object: m.space === 'object', invert: !!m.invert, wgsl: m.wgsl || '', height: (l.heightBlend || 0) > 0 };
  });
  const vertexMask = layers.some((l) => l.vertex);
  const key = JSON.stringify(layers.map((l) => [l.tex, l.mapping, l.over, l.vertex, l.map, l.channel, l.mapUv, l.facing, l.altitude, l.noise, l.object, l.invert, l.wgsl, l.height])) + (spec.texture ? '|base' : '');
  return { layers, textures, maskMaps, vertexMask, key, base: !!spec.texture };
}

/** The layer uniform: per layer 5 vec4 (see LAYER_WGSL's comments for the order). */
export function packLayers(spec) {
  const out = new Float32Array(LAYER_FLOATS);
  (spec.layers || []).slice(0, MAX_LAYERS).forEach((l, i) => {
    const m = l.mask || {}, o = i * LAYER_VEC4S * 4, d = m.dir || [0, 1, 0], dl = Math.hypot(...d) || 1;
    const fa = m.facing || [0, 0], al = m.altitude || [0, 0], nz = m.noise || {}, nr = nz.range || [0.4, 0.6];
    out.set([...lin(l.color), 1 / (l.scale || spec.scale || 1)], o);
    out.set([l.roughness ?? 1, l.metallic || 0, l.normalScale ?? 1, l.heightBlend || 0], o + 4);
    out.set([fa[0], fa[1], al[0], al[1]], o + 8);
    out.set([d[0] / dl, d[1] / dl, d[2] / dl, l.amount ?? 1], o + 12);
    out.set([1 / (nz.scale || 1), nr[0], nr[1], 1 / (m.mapScale || 1)], o + 16);
  });
  return out;
}

// helpers shared by every layered variant: value noise for masks, sampling a layer of the texture array by mapping with
// explicit gradients (layers with no weight are skipped, so sampling sits in non-uniform control flow)
const LAYER_LIB = /* wgsl */ `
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
fn lstep(a: f32, b: f32, x: f32) -> f32 { if (a == b) { return select(0.0, 1.0, x >= a); } let t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
// planar mapping (uv, uv2, world xz): F = (T, B, N) frame for the tangent-space normal
fn layerPlanar(i: i32, uv: vec2f, dx: vec2f, dy: vec2f, F: mat3x3f, strength: f32) -> LayerSample {
  var r: LayerSample;
  r.a = textureSampleGrad(albedoTex, matSampler, uv, i, dx, dy);
  r.o = textureSampleGrad(ormTex, matSampler, uv, i, dx, dy);
  let tn = unpackN(textureSampleGrad(normalTex, matSampler, uv, i, dx, dy), strength);
  r.n = normalize(F[0] * tn.x + F[1] * tn.y + F[2] * tn.z);
  return r;
}
// triplanar in the object frame (like the base's), whiteout-blended around N
fn layerTri(i: i32, p: vec3f, ln: vec3f, N: vec3f, dpx: vec3f, dpy: vec3f, strength: f32) -> LayerSample {
  var w = pow(abs(ln), vec3f(4.0)); w /= (w.x + w.y + w.z);
  var r: LayerSample;
  r.a = textureSampleGrad(albedoTex, matSampler, p.zy, i, dpx.zy, dpy.zy) * w.x + textureSampleGrad(albedoTex, matSampler, p.xz, i, dpx.xz, dpy.xz) * w.y + textureSampleGrad(albedoTex, matSampler, p.xy, i, dpx.xy, dpy.xy) * w.z;
  r.o = textureSampleGrad(ormTex, matSampler, p.zy, i, dpx.zy, dpy.zy) * w.x + textureSampleGrad(ormTex, matSampler, p.xz, i, dpx.xz, dpy.xz) * w.y + textureSampleGrad(ormTex, matSampler, p.xy, i, dpx.xy, dpy.xy) * w.z;
  let nx = unpackN(textureSampleGrad(normalTex, matSampler, p.zy, i, dpx.zy, dpy.zy), strength);
  let ny = unpackN(textureSampleGrad(normalTex, matSampler, p.xz, i, dpx.xz, dpy.xz), strength);
  let nz = unpackN(textureSampleGrad(normalTex, matSampler, p.xy, i, dpx.xy, dpy.xy), strength);
  let ax = vec3f(nx.xy + N.zy, abs(nx.z) * N.x); let ay = vec3f(ny.xy + N.xz, abs(ny.z) * N.y); let az = vec3f(nz.xy + N.xy, abs(nz.z) * N.z);
  r.n = normalize(ax.zyx * w.x + ay.xzy * w.y + az.xyz * w.z);
  return r;
}
// cotangent frame of a planar mapping from screen derivatives (perturb() in mesh.js, as a matrix)
fn cotFrame(N: vec3f, dp1: vec3f, dp2: vec3f, du1: vec2f, du2: vec2f) -> mat3x3f {
  let dp2perp = cross(dp2, N); let dp1perp = cross(N, dp1);
  let T = dp2perp * du1.x + dp1perp * du2.x; let B = dp2perp * du1.y + dp1perp * du2.y;
  let det = dot(dp1, dp2perp);
  let inv = select(-1.0, 1.0, det >= 0.0) * inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
  return mat3x3f(T * inv, B * inv, N);
}
// the same frame laid over the surface below: tangents projected onto the plane of N2 (a coat that follows the bumps)
fn overFrame(F: mat3x3f, N2: vec3f) -> mat3x3f { return mat3x3f(F[0] - N2 * dot(N2, F[0]), F[1] - N2 * dot(N2, F[1]), N2); }
`;

/**
 * WGSL of a material's stack: `applyLayers(b, in, geoN)` returns the surface after every layer. `b` (Layered) carries
 * albedo (linear, tinted), orm (ao, roughness, metallic, height) and the shading normal; `weights` records each layer's
 * final weight for the `layers` debug view.
 */
export function layersWGSL(plan, binding, o = {}) {
  const hasT = (o.attrs || []).includes('tangent'), hasUv2 = (o.attrs || []).includes('uv2');
  const L = plan.layers, uses = (m) => L.some((l) => l.mapping === m || (m === 'uv2' && l.mapUv === 'uv2') || (m === 'world' && l.mapUv === 'world'));
  const uv2 = hasUv2 ? 'in.uv2' : 'vec2f(0.0)';
  // derivatives and frames in uniform control flow, once
  const pre = [
    uses('uv') || L.some((l) => l.mapUv === 'uv') ? `let dU1 = dpdx(in.uv); let dU2 = dpdy(in.uv);` : '',
    uses('uv2') ? `let dV1 = dpdx(${uv2}); let dV2 = dpdy(${uv2});` : '',
    uses('world') ? `let dW1 = dpdx(in.wpos.xz); let dW2 = dpdy(in.wpos.xz);` : '',
    uses('triplanar') ? `let dL1 = dpdx(in.lpos); let dL2 = dpdy(in.lpos);` : '',
    L.some((l) => l.tex >= 0 && l.mapping !== 'triplanar') ? `let dP1 = dpdx(in.wpos); let dP2 = dpdy(in.wpos);` : '',
    L.some((l) => l.tex >= 0 && l.mapping === 'uv') ? (hasT ? `let Fuv = mat3x3f(in.tan.xyz, cross(in.nrm * sign(dot(in.nrm, geoN)), in.tan.xyz) * in.tan.w, in.nrm * sign(dot(in.nrm, geoN)));`
      : '') : '',
  ].filter(Boolean).join('\n  ');
  const body = L.map((l, i) => {
    const P = (k) => `lyr[${i * LAYER_VEC4S + k}]`, pos = l.object ? 'in.lpos' : '(in.wpos + frame.origin.xyz)'; // world masks see world positions
    const terms = [
      l.vertex ? `m *= in.col.${l.vertex};` : '',
      // mask maps with explicit gradients, so pixels the cheaper terms already ruled out skip the read
      l.map >= 0 ? (() => { const c = { uv2: [uv2, 'dV1', 'dV2'], world: ['in.wpos.xz', 'dW1', 'dW2'] }[l.mapUv] || ['in.uv', 'dU1', 'dU2'], k = `${P(4)}.w`;
        const at = l.mapUv === 'world' ? `worldTile(in.wpos.xz, ${k})` : `${c[0]} * ${k}`;
        return `if (m > 0.002) { m *= textureSampleGrad(userTex${l.map}, matSampler, ${at}, ${c[1]} * ${k}, ${c[2]} * ${k}).${l.channel}; }`; })() : '',
      l.facing ? `m *= lstep(${P(2)}.x, ${P(2)}.y, dot(b.N, ${P(3)}.xyz));` : '',
      l.altitude ? `m *= lstep(${P(2)}.z, ${P(2)}.w, ${pos}.y);` : '',
      // the noise last and only where the cheap terms left something (most pixels of a masked layer skip it)
      l.noise ? (l.invert ? `m *= lstep(${P(4)}.y, ${P(4)}.z, lfbm(${pos} * ${P(4)}.x, ${l.noise.octaves}, ${l.noise.seed}u));`
        : `if (m > 0.002) { m *= lstep(${P(4)}.y, ${P(4)}.z, lfbm(${pos} * ${P(4)}.x, ${l.noise.octaves}, ${l.noise.seed}u)); }`) : '',
      l.invert ? `m = 1.0 - m;` : '',
    ].filter(Boolean).join(' ');
    // frames built only where the layer is sampled (uv with tangents: built once above)
    const F = { uv: hasT ? 'Fuv' : 'cotFrame(geoN, dP1, dP2, dU1, dU2)', uv2: 'cotFrame(geoN, dP1, dP2, dV1, dV2)', world: 'cotFrame(geoN, dP1, dP2, dW1, dW2)' }[l.mapping];
    const coord = { uv: 'in.uv', uv2: uv2, world: 'in.wpos.xz' }[l.mapping], d = { uv: ['dU1', 'dU2'], uv2: ['dV1', 'dV2'], world: ['dW1', 'dW2'] }[l.mapping];
    const sample = l.tex < 0 ? '' : l.mapping === 'triplanar'
      ? `let t = layerTri(${l.tex}, in.lpos * ${P(0)}.w, normalize(in.lnrm), ${l.over ? 'b.N' : 'geoN'}, dL1 * ${P(0)}.w, dL2 * ${P(0)}.w, ${P(1)}.z);`
      : `let t = layerPlanar(${l.tex}, ${l.mapping === 'world' ? `worldTile(in.wpos.xz, ${P(0)}.w)` : `${coord} * ${P(0)}.w`}, ${d[0]} * ${P(0)}.w, ${d[1]} * ${P(0)}.w, ${l.over ? `overFrame(${F}, b.N)` : F}, ${P(1)}.z);`;
    const surf = l.tex < 0
      // no texture: the surface below, changed (wet: darker, smoother, flatter; dust: lighter, rougher)
      ? `let la = b.albedo * ${P(0)}.rgb; let lo = vec4f(b.orm.x, b.orm.y * ${P(1)}.x, clamp(b.orm.z + ${P(1)}.y, 0.0, 1.0), 0.5); let ln = normalize(mix(geoN, b.N, ${P(1)}.z));`
      : `${sample} let la = t.a.rgb * ${P(0)}.rgb; let lo = vec4f(t.o.x, t.o.y * ${P(1)}.x, clamp(t.o.z + ${P(1)}.y, 0.0, 1.0), t.o.w); let ln = t.n;`;
    return `  { // layer ${i}
    var m = ${P(3)}.w;
    ${terms}
    ${l.wgsl ? `{ ${l.wgsl} }` : ''}
    m = clamp(m, 0.0, 1.0);
    if (m > 0.002) {
      ${surf}
      var w = m;
      ${l.height ? `{ // height blend: the layer fills the low parts of the surface below first (heights biased by the mask)
        let d = ${P(1)}.w; let ha = b.orm.w + (1.0 - m); let hl = lo.w + m; let top = max(ha, hl) - d;
        let wa = max(ha - top, 0.0); let wl = max(hl - top, 0.0); w = wl / max(wa + wl, 1e-5);
      }` : ''}
      b.albedo = mix(b.albedo, la, w); b.orm = mix(b.orm, lo, w); b.N = normalize(mix(b.N, ln, w));
      ${o.debug === 'layers' ? `weights[${i}] = w;` : ''}
    }
  }`;
  }).join('\n');
  return `
@group(1) @binding(${binding}) var<uniform> lyr: array<vec4f, ${MAX_LAYERS * LAYER_VEC4S}>;
${LAYER_LIB}
struct Layered { albedo: vec3f, orm: vec4f, N: vec3f };
${o.debug === 'layers' ? `var<private> weights: array<f32, ${MAX_LAYERS}>;` : ''}
fn applyLayers(b0: Layered, in: VOut, geoN: vec3f) -> Layered {
  var b = b0;
  ${pre}
${body}
  return b;
}
${o.debug === 'layers' ? `// layers debug view: each layer's weight as a color over the base (gray): red, green, blue, yellow, magenta, cyan, orange, white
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
