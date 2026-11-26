import { cutBlock, meshStone, paintStone, mossCover, STONE_MATERIAL, LEAF_MATERIAL } from '../shapes/stone.js';

export async function build({ seed = 1, size = 2.4, moss = 1, chunks } = {}, kit) {
  const r = kit.noise.rng(seed);
  const n = chunks ?? Math.round(r.range(1.6, 4.4));
  const pieces = [];
  for (let i = 0; i < n; i++) {
    const s = i === 0 ? size : size * r.range(0.45, 0.75);
    const w = s * r.range(0.9, 1.4), h = s * r.range(0.65, 1.0), d = s * r.range(0.7, 1.1);
    const a = r.range(0, Math.PI * 2), reach = i === 0 ? 0 : size * r.range(0.45, 0.7);
    const lean = i === 0 ? 4 : 14;
    pieces.push(cutBlock(kit, r, { w, h, d, cuts: 6, depth: [0.72, 0.92], up: [-0.1, 0.9], chamfer: s * 0.035 })
      .rotate(r.range(-lean, lean), r.range(0, 360), r.range(-lean, lean))
      .move(Math.cos(a) * reach, h / 2 - h * r.range(0.08, 0.18), Math.sin(a) * reach));
  }
  const shape = kit.sdf.union(...pieces).intersect(kit.sdf.plane([0, -1, 0], 0.25));
  const mesh = paintStone(kit, await meshStone(kit, shape, size / 64), seed, { tint: r.range(0, 0.6) });
  const leaves = moss > 0 ? mossCover(kit, mesh, seed + 7, { patches: Math.round(1 + moss * r.range(1, 3)), radius: size * 0.33, leaf: 0.24, density: moss, strandLength: size * 0.6 }) : null;
  const parts = [{ name: 'stone', mesh: mesh.named('stone'), material: STONE_MATERIAL }];
  if (leaves) parts.push({ name: 'moss', mesh: leaves.named('moss'), material: LEAF_MATERIAL });
  return { parts, collider: { type: 'hull', mesh } };
}
