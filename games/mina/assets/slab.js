import { cutBlock, paintStone, mossCover, STONE_MATERIAL, LEAF_MATERIAL } from '../shapes/stone.js';

export async function build({ seed = 1, length = 2.2, standing = false, moss = 0.6 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const L = length * r.range(0.85, 1.15);
  const w = standing ? L * r.range(0.55, 0.75) : L * r.range(0.55, 0.8);
  const t = standing ? L * r.range(0.3, 0.4) : L * r.range(0.16, 0.24);
  const block = cutBlock(kit, r, { w: standing ? w : L, h: standing ? L : t, d: standing ? t : w, cuts: 6, depth: [0.78, 0.95], up: standing ? [-0.1, 1.2] : [-0.2, 0.4], round: t * 0.12, blend: t * 0.12 });
  const shape = standing
    ? block.rotate(r.range(-8, 8), r.range(0, 360), r.range(-9, 9)).move(0, L / 2 - L * r.range(0.18, 0.28), 0)
    : block.rotate(r.range(-14, 14), r.range(0, 360), r.range(-16, 16)).move(0, t * r.range(0.05, 0.25), 0);
  const cut = shape.intersect(kit.sdf.plane([0, -1, 0], 0.3));
  const mesh = paintStone(kit, await kit.sdf.mesh(cut, { voxel: Math.min(t, L) / 18 }), seed, { tint: r.range(0, 0.6) });
  const size = Math.max(L, w);
  const leaves = moss > 0 ? mossCover(kit, mesh, seed + 11, { patches: Math.round(1 + moss * r.range(0.5, 2.5)), radius: size * 0.28, leaf: 0.24, density: 55 * moss, spill: standing ? L * 0.4 : t * 1.5 }) : null;
  const parts = [{ name: 'stone', mesh: mesh.named('stone'), material: STONE_MATERIAL }];
  if (leaves) parts.push({ name: 'moss', mesh: leaves.named('moss'), material: LEAF_MATERIAL });
  return { parts, collider: { type: 'hull', mesh } };
}
