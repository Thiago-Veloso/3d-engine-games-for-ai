import { layerPlan, isTerrainLayers, hasSurfaceFeatures } from './shaders/layers.js';

const BLOCK_HALF = /^(bc1|bc4|etc2-rgb8|etc2-rgb8a1|eac-r11)/;
const BLOCK_FULL = /^(bc2|bc3|bc5|bc6h|bc7|astc-4x4|etc2-rgba8|eac-rg11)/;
const PLAIN = { r8: 1, rg8: 2, rgba8: 4, bgra8: 4, r16: 2, rg16: 4, rgba16: 8, r32: 4, rg32: 8, rgba32: 16, rgb10a2: 4, rg11b10: 4, rgb9e5: 4 };
export function bytesPerTexel(format) {
  if (BLOCK_HALF.test(format)) return 0.5;
  if (BLOCK_FULL.test(format)) return 1;
  const m = /^(r|rg|rgba|bgra|rgb10a2|rg11b10|rgb9e5)(8|16|32)?/.exec(format);
  return m ? PLAIN[m[1] + (m[2] || '')] ?? 4 : 4;
}
export function textureBytes(t) {
  const block = BLOCK_HALF.test(t.format) || BLOCK_FULL.test(t.format), bpp = bytesPerTexel(t.format);
  let b = 0, w = t.width, h = t.height;
  for (let i = 0; i < (t.mipLevelCount || 1); i++) {
    const ww = block ? Math.ceil(Math.max(1, w) / 4) * 4 : Math.max(1, w), hh = block ? Math.ceil(Math.max(1, h) / 4) * 4 : Math.max(1, h);
    b += ww * hh * (t.depthOrArrayLayers || 1) * bpp; w >>= 1; h >>= 1;
  }
  return b;
}
const MB = (b) => +(b / 1048576).toFixed(2);
export function materialTextures(mat) {
  const out = [], seen = new Set(), add = (role, t) => { if (t && !seen.has(t) && !t.freed) { seen.add(t); out.push({ role, tex: t }); } };
  const n = mat.textures ? ['albedo', 'normal', 'orm'] : [];
  n.forEach((k, i) => add(k + (mat.textureSet?.layers > 1 ? ` x${mat.textureSet.layers}` : ''), mat.textures[i]));
  for (const [k, t] of Object.entries(mat.images || {})) add(k + 'Map', t);
  (mat.maps || []).forEach((t, i) => add('map ' + i, t));
  (mat.extraTextures || []).forEach(({ role, tex }) => add(role, tex));
  return out;
}
export function textureMemory(materials) {
  const seen = new Set(); let total = 0;
  const list = materials.map((mat) => {
    let own = 0;
    const textures = materialTextures(mat).map(({ role, tex }) => {
      const b = textureBytes(tex), again = seen.has(tex);
      if (!again) { seen.add(tex); own += b; }
      return { role, format: tex.format, size: [tex.width, tex.height, tex.depthOrArrayLayers], MB: MB(b), ...(again ? { counted: 'above' } : {}) };
    });
    total += own;
    return { name: mat.spec?.name || 'unnamed', MB: MB(own), compressed: textures.some((t) => /^(bc|astc|etc2|eac)/.test(t.format)), textures };
  });
  return { MB: MB(total), materials: list };
}
export function estimateTextures(specs, { textureSize = 1024 } = {}) {
  const seen = new Set(); let total = 0;
  const materials = specs.map((spec) => {
    const size = Math.min(spec.textureSize || textureSize, textureSize * 2), comp = !!spec.compress, rows = [];
    const sets = isTerrainLayers(spec.layers) ? spec.layers : (spec.layers?.length || hasSurfaceFeatures(spec)) ? layerPlan(spec).textures : spec.texture ? [spec.texture] : [];
    const add = (role, key, bytes) => { if (seen.has(key)) { rows.push({ role, counted: 'above' }); return 0; } seen.add(key); rows.push({ role, MB: MB(bytes) }); return bytes; };
    let b = 0;
    if (sets.length) b += add(`albedo, normal, orm x${sets.length} at ${size}${comp ? ' compressed' : ''}`, JSON.stringify([sets, size, comp]), 3 * size * size * sets.length * (comp ? 1 : 4) * 4 / 3);
    const detail = spec.detail?.texture && spec.detail.size ? [spec.detail] : [];
    for (const d of detail) b += add(`detail at ${d.size}`, JSON.stringify([d.texture, d.size]), 3 * d.size * d.size * 4 * 4 / 3);
    const refs = [...(spec.maps || []), ...(spec.layers || []).map((l) => l.mask?.map).filter(Boolean), spec.bake?.occlusion, spec.bake?.normal].filter(Boolean);
    for (const r of refs) {
      const m = /:(\d+)x(\d+)$/.exec(r.image || ''), w = m ? +m[1] : size, h = m ? +m[2] : size;
      b += add(r.image ? `image ${w}x${h}` : `map ${r.recipe} at ${size}`, JSON.stringify(r.image || r), w * h * 4 * 4 / 3);
    }
    total += b;
    return { name: spec.name || 'unnamed', MB: MB(b), textures: rows };
  });
  return { MB: MB(total), materials, note: `estimate at textureSize ${textureSize} (medium and high quality); image files count only when made in code` };
}
