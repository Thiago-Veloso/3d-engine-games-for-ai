import { linearColor } from '../core/math.js';

export const VERTEX_BASE = [
  { name: 'pos', location: 0, format: 'float32x3', floats: 3, wgsl: 'vec3f' },
  { name: 'nrm', location: 1, format: 'float32x3', floats: 3, wgsl: 'vec3f' },
  { name: 'uv', location: 2, format: 'float32x2', floats: 2, wgsl: 'vec2f' },
  { name: 'col', location: 3, format: 'float32x4', floats: 4, wgsl: 'vec4f' },
];
export const VERTEX_EXTRA = {
  tangent: { location: 4, format: 'float32x4', floats: 4, wgsl: 'vec4f' },
  uv2: { location: 5, format: 'float32x2', floats: 2, wgsl: 'vec2f' },
  joints: { location: 6, format: 'float32x4', floats: 4, wgsl: 'vec4f' },
  weights: { location: 7, format: 'float32x4', floats: 4, wgsl: 'vec4f' },
};

const vertexLayouts = new Map();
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
const SLOT_BUFFER = { arrayStride: 4, stepMode: 'instance', attributes: [{ shaderLocation: 15, offset: 0, format: 'uint32' }] };
const drawLayouts = new Map();
export function drawLayout(attrs = []) {
  const key = attrs.join(',');
  if (!drawLayouts.has(key)) drawLayouts.set(key, [...vertexLayout(attrs), SLOT_BUFFER]);
  return drawLayouts.get(key);
}
export const slotInput = (code) => code.replace('@builtin(instance_index) ii: u32', '@location(15) ii: u32');
export function vertexInputs(attrs = []) {
  return [...VERTEX_BASE.map((a) => `@location(${a.location}) ${a.name}: ${a.wgsl}`),
    ...attrs.map((n) => `@location(${VERTEX_EXTRA[n].location}) ${n}: ${VERTEX_EXTRA[n].wgsl}`)].join(', ');
}

export const MATERIAL_FIELDS = [
  { name: 'color', vec4s: 1, pack: (s) => [...linearColor(s.color || '#ffffff'), s.alphaTest || 0] },
  { name: 'pbr', vec4s: 1, pack: (s) => [s.roughness ?? 1, s.metallic || 0, s.normalScale ?? 1, 1 / (s.scale || 1)] },
  { name: 'extra', vec4s: 1, pack: (s) => [s.triplanar ? 1 : 0, s.wind || 0, s.translucency || 0, s.maxDistance || 0] },
  { name: 'emissive', vec4s: 1, pack: (s, m) => [...(s.emissive ? linearColor(s.emissive).map((x) => x * (s.emissiveStrength ?? 1)) : [0, 0, 0]), m.hasTexture && m.baseTexture !== false ? 1 : 0] },
  { name: 'layers', vec4s: 1, pack: (s) => (s.layerScales || [1, 1, 1, 1]).map((x) => 1 / x) },
  { name: 'terrain', vec4s: 1, pack: (s) => {
    const v = s.variation || [1, 1];
    return [v[0], v[1], 1 / (s.variationScale || 50), typeof s.antiTiling === 'number' ? s.antiTiling : 0];
  } },
  { name: 'flags', vec4s: 1, pack: (s, m) => [
    m.images?.emissive ? 1 : 0,
    s.normalMap && (s.normalMap.image || typeof s.normalMap === 'string') && s.normalMap.y !== 'down' ? -1 : 1,
    /^(bc5|eac-rg)/.test(m.images?.normal?.motor?.format || m.normalFormat || '') ? 1 : 0, m.hasTexture ? 1 : 0] },
  { name: 'glass', vec4s: 1, pack: (s) => [s.opacity ?? 1, s.transmission || 0, s.ior ?? 1.5, s.thickness ?? 0.02] },
  { name: 'shading', vec4s: 1, pack: (s) => [s.specular ?? 0.5, s.sheenRoughness ?? 0.5, s.decals === false ? 0 : 1, s.ground ? 1 : 0] },
  { name: 'sheen', vec4s: 1, pack: (s) => s.sheen ? [...linearColor(s.sheenColor || '#ffffff').map((x) => x * s.sheen), 0] : [0, 0, 0, 0] },
  { name: 'transmit', vec4s: 1, pack: (s) => [...linearColor(s.translucencyColor || '#ffffff'), 0] },
  { name: 'user', vec4s: 4, pack: (s) => [...(s.params || []), ...new Array(16).fill(0)].slice(0, 16) },
];
export const MATERIAL_BYTES = MATERIAL_FIELDS.reduce((n, f) => n + f.vec4s * 16, 0);
export const MAX_PARAMS = 16;
export function packMaterial(spec, mat) {
  const out = new Float32Array(MATERIAL_BYTES / 4);
  let o = 0;
  for (const f of MATERIAL_FIELDS) { const v = f.pack(spec, mat); for (let i = 0; i < f.vec4s * 4; i++) out[o + i] = v[i] ?? 0; o += f.vec4s * 4; }
  return out;
}
export const MATERIAL_MAPS = 4;
export const EMISSIVE_BINDING = 5 + MATERIAL_MAPS;
export const LAYER_BINDING = EMISSIVE_BINDING + 1;
export function materialWGSL() {
  const fields = MATERIAL_FIELDS.map((f) => `  ${f.name}: ${f.vec4s > 1 ? `array<vec4f, ${f.vec4s}>` : 'vec4f'},`).join('\n');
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
