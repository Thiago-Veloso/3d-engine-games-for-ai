// Vertex and material layouts, one table each, shared by the renderer (buffers, bind groups) and the shaders (WGSL
// structs), so adding an attribute, a material field or a texture slot is one line here and they cannot drift apart.
import { linearColor } from '../core/math.js';

// ---------------- vertex ----------------
// Base vertex (every mesh): position, normal, uv, color (48 bytes). Optional attributes follow in this order when a mesh
// has them (tools/mesh/mesh.js EXTRA); each keeps its shader location whatever else is present.
export const VERTEX_BASE = [
  { name: 'pos', location: 0, format: 'float32x3', floats: 3, wgsl: 'vec3f' },
  { name: 'nrm', location: 1, format: 'float32x3', floats: 3, wgsl: 'vec3f' },
  { name: 'uv', location: 2, format: 'float32x2', floats: 2, wgsl: 'vec2f' },
  { name: 'col', location: 3, format: 'float32x4', floats: 4, wgsl: 'vec4f' },
];
export const VERTEX_EXTRA = {
  tangent: { location: 4, format: 'float32x4', floats: 4, wgsl: 'vec4f' }, // xyz tangent, w handedness (normal maps along uv)
  uv2: { location: 5, format: 'float32x2', floats: 2, wgsl: 'vec2f' },     // second uv set (lightmaps, decals, masks)
  joints: { location: 6, format: 'float32x4', floats: 4, wgsl: 'vec4f' },  // 4 bone indices (skinning, planned)
  weights: { location: 7, format: 'float32x4', floats: 4, wgsl: 'vec4f' }, // 4 bone weights (skinning, planned)
};

const vertexLayouts = new Map();
/** GPU vertex buffer layout for a mesh with these optional attributes (array of names in VERTEX_EXTRA order). */
export function vertexLayout(attrs = []) {
  const key = attrs.join(',');
  if (!vertexLayouts.has(key)) {
    const attributes = [];
    let off = 0;
    for (const a of VERTEX_BASE) { attributes.push({ shaderLocation: a.location, offset: off, format: a.format }); off += a.floats * 4; }
    for (const name of attrs) {
      const a = VERTEX_EXTRA[name];
      if (!a) throw new Error(`unknown vertex attribute "${name}"`);
      attributes.push({ shaderLocation: a.location, offset: off, format: a.format }); off += a.floats * 4;
    }
    vertexLayouts.set(key, [{ arrayStride: off, attributes }]);
  }
  return vertexLayouts.get(key);
}
/** WGSL fields of the vertex input struct for these attributes (base fields keep their names: pos, nrm, uv, col). */
export function vertexInputs(attrs = []) {
  return [...VERTEX_BASE.map((a) => `@location(${a.location}) ${a.name}: ${a.wgsl}`),
    ...attrs.map((n) => `@location(${VERTEX_EXTRA[n].location}) ${n}: ${VERTEX_EXTRA[n].wgsl}`)].join(', ');
}

// ---------------- material ----------------
// Uniform fields in order; each packs to 4 floats per vec4. `user` is free for custom shaders (material.params).
export const MATERIAL_FIELDS = [
  { name: 'color', vec4s: 1, doc: 'rgb tint (linear), a: alpha test threshold', pack: (s) => [...linearColor(s.color || '#ffffff'), s.alphaTest || 0] },
  { name: 'pbr', vec4s: 1, doc: 'x roughness multiplier, y metallic, z normal strength, w uv scale (tiles per meter)', pack: (s) => [s.roughness ?? 1, s.metallic || 0, s.normalScale ?? 1, 1 / (s.scale || 1)] },
  { name: 'extra', vec4s: 1, doc: 'x triplanar, y wind, z translucency, w max draw distance (0 = unlimited)', pack: (s) => [s.triplanar ? 1 : 0, s.wind || 0, s.translucency || 0, s.maxDistance || 0] },
  { name: 'emissive', vec4s: 1, doc: 'rgb emissive, w: has texture', pack: (s, m) => [...(s.emissive ? linearColor(s.emissive).map((x) => x * (s.emissiveStrength ?? 1)) : [0, 0, 0]), m.hasTexture && m.baseTexture !== false ? 1 : 0] },
  { name: 'layers', vec4s: 1, doc: 'terrain: tiles per meter of each layer', pack: (s) => (s.layerScales || [1, 1, 1, 1]).map((x) => 1 / x) },
  { name: 'terrain', vec4s: 1, doc: 'terrain: x, y brightness variation range (equal = off), z its frequency (1/m), w anti-tiling mix', pack: (s) => {
    const v = s.variation || [1, 1];
    return [v[0], v[1], 1 / (s.variationScale || 50), typeof s.antiTiling === 'number' ? s.antiTiling : 0];
  } },
  { name: 'flags', vec4s: 1, doc: 'x: has an emissive map (emissiveMap), y: normal map green sign (-1: image normal maps with green up), z: two-channel normal map (rebuild z), w: the texture arrays are loaded (surface features)', pack: (s, m) => [
    m.images?.emissive ? 1 : 0,
    s.normalMap && (s.normalMap.image || typeof s.normalMap === 'string') && s.normalMap.y !== 'down' ? -1 : 1, // engine convention: green along +v
    /^(bc5|eac-rg)/.test(m.images?.normal?.motor?.format || m.normalFormat || '') ? 1 : 0, m.hasTexture ? 1 : 0] },
  { name: 'glass', vec4s: 1, doc: 'transparency: x opacity, y transmission, z index of refraction, w thickness (m)', pack: (s) => [s.opacity ?? 1, s.transmission || 0, s.ior ?? 1.5, s.thickness ?? 0.02] },
  { name: 'shading', vec4s: 1, doc: 'x specular (0.5: 4% reflectance), y sheen roughness, z decals received (1) or not (0), w ground (grass grows on it and its far tint reaches it)', pack: (s) => [s.specular ?? 0.5, s.sheenRoughness ?? 0.5, s.decals === false ? 0 : 1, s.ground ? 1 : 0] },
  { name: 'sheen', vec4s: 1, doc: 'rgb sheen color times its amount (cloth, fuzzy leaves, grass blades)', pack: (s) => s.sheen ? [...linearColor(s.sheenColor || '#ffffff').map((x) => x * s.sheen), 0] : [0, 0, 0, 0] },
  { name: 'transmit', vec4s: 1, doc: 'rgb tint of the light through translucent surfaces (translucencyColor)', pack: (s) => [...linearColor(s.translucencyColor || '#ffffff'), 0] },
  { name: 'user', vec4s: 4, doc: '16 floats for custom material shaders (material.params): mat.user[0..3]', pack: (s) => [...(s.params || []), ...new Array(16).fill(0)].slice(0, 16) },
];
export const MATERIAL_BYTES = MATERIAL_FIELDS.reduce((n, f) => n + f.vec4s * 16, 0);
export const MAX_PARAMS = 16;
/** Material spec (+ GPU material state) -> the uniform's floats. */
export function packMaterial(spec, mat) {
  const out = new Float32Array(MATERIAL_BYTES / 4);
  let o = 0;
  for (const f of MATERIAL_FIELDS) { const v = f.pack(spec, mat); for (let i = 0; i < f.vec4s * 4; i++) out[o + i] = v[i] ?? 0; o += f.vec4s * 4; }
  return out;
}
/** Extra texture slots for custom shaders (material.maps), sampled in WGSL as userTex0..3 with matSampler. */
export const MATERIAL_MAPS = 4;
/** Binding of the emissive texture (material.emissiveMap; white when absent), after the user slots. */
export const EMISSIVE_BINDING = 5 + MATERIAL_MAPS;
/** Binding of the layer uniform (layered materials, shaders/layers.js; a shared empty buffer for the others). */
export const LAYER_BINDING = EMISSIVE_BINDING + 1;
/** WGSL of the material bind group (group 1). */
export function materialWGSL() {
  const fields = MATERIAL_FIELDS.map((f) => `  ${f.name}: ${f.vec4s > 1 ? `array<vec4f, ${f.vec4s}>` : 'vec4f'}, // ${f.doc}`).join('\n');
  const maps = Array.from({ length: MATERIAL_MAPS }, (_, i) => `@group(1) @binding(${5 + i}) var userTex${i}: texture_2d<f32>;`).join('\n');
  return `
struct Material {
${fields}
};
@group(1) @binding(0) var<uniform> mat: Material;
@group(1) @binding(1) var albedoTex: texture_2d_array<f32>;
@group(1) @binding(2) var normalTex: texture_2d_array<f32>;
@group(1) @binding(3) var ormTex: texture_2d_array<f32>;
@group(1) @binding(4) var matSampler: sampler;
${maps}
@group(1) @binding(${EMISSIVE_BINDING}) var emissiveTex: texture_2d_array<f32>;
`;
}
