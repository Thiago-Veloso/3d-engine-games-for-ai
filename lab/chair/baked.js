import { build as chair } from './chair.js';
import { buildLods } from '../../tools/mesh/lod.js';

export async function build({ size = 512, aoSamples = 16, level = 1, denoise } = {}, kit) {
  const res = await chair({}, kit), high = kit.Mesh.merge(...res.parts.map((p) => p.mesh.clone()));
  const lv = buildLods(high.toData(), {})[level];
  const low = await kit.unwrap(kit.Mesh.fromData(lv.data), { layout: 'atlas', target: 'uv2', resolution: size });
  const t0 = performance.now(), baked = await kit.bake(low, high, { size, aoSamples, ...(denoise !== undefined ? { denoise } : {}) });
  const s = baked.stats, label = `low ${low.triangleCount} tris baked from ${high.triangleCount}: ${size}px, ${aoSamples} AO rays${s.denoised ? ' + denoise' : ''}, ${s.tiles} tiles, ${Math.round(performance.now() - t0)} ms, missed ${s.missed}, recovered ${s.recovered}`;
  return { parts: [
    { name: 'high', mesh: high.translate(-0.3, 0, 0), material: { name: 'chair high', color: '#b4a690', roughness: 0.62, lod: false } },
    { name: 'low baked', mesh: low.translate(0.3, 0, 0), material: { name: label, color: '#b4a690', roughness: 0.62, lod: false, bake: baked } },
  ] };
}
