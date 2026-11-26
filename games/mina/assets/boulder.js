import { cutBlock, paintStone, mossCover, STONE_MATERIAL, LEAF_MATERIAL } from '../shapes/stone.js';

export async function build({ seed = 1, size = 2.4, moss = 1 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const w = size * r.range(1.05, 1.5), h = size * r.range(0.75, 1.05), d = size * r.range(0.85, 1.2);
  const sink = h * r.range(0.1, 0.18);
  const shape = cutBlock(kit, r, { w, h, d, cuts: 7, depth: [0.7, 0.9], up: [-0.05, 0.9], round: size * 0.03, blend: size * 0.035 })
    .rotate(r.range(-6, 6), r.range(0, 360), r.range(-6, 6))
    .move(0, h / 2 - sink, 0)
    .intersect(kit.sdf.plane([0, -1, 0], 0.25));
  const mesh = paintStone(kit, await kit.sdf.mesh(shape, { voxel: size / 60 }), seed, { tint: r.range(0, 0.6) });
  const leaves = moss > 0 ? mossCover(kit, mesh, seed + 7, { patches: Math.round(1 + moss * r.range(1.5, 3.5)), radius: size * 0.36, leaf: 0.26, density: 60 * moss, spill: size * 0.5 }) : null;
  const parts = [{ name: 'stone', mesh: mesh.named('stone'), material: STONE_MATERIAL }];
  if (leaves) parts.push({ name: 'moss', mesh: leaves.named('moss'), material: LEAF_MATERIAL });
  return { parts, collider: { type: 'hull', mesh } };
}
