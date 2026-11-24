import { build as chair } from './chair.js';
import { buildLods } from '../../tools/mesh/lod.js';

export async function build(params = {}, kit) {
  const res = await chair(params, kit), d = kit.Mesh.merge(...res.parts.map((p) => p.mesh.clone())).toData();
  const levels = [{ data: d, error: 0 }, ...buildLods(d, {})];
  const parts = levels.map((l, i) => ({ mesh: kit.Mesh.fromData(l.data).translate(i * 0.6, 0, 0), material: { name: `level ${i}: ${l.data.triangles} tris, error ${(l.error * 1000).toFixed(1)} mm${l.data.relaxed ? ', seams relaxed' : ''}`, color: '#b4a690', roughness: 0.62, lod: false } }));
  return { parts };
}
