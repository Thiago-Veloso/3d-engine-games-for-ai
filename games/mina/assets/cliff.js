import { cutBlock, meshStone, paintStone, mossCover, STONE_MATERIAL, LEAF_MATERIAL } from '../shapes/stone.js';

export async function build({ seed = 1, width = 9, height = 4.2, depth = 4, opening = [1.6, 2.3] } = {}, kit) {
  const r = kit.noise.rng(seed);
  const { sdf } = kit;
  const blocks = [];
  const n = 6;
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1) - 0.5;
    const w = width / n * r.range(1.4, 1.9), h = height * r.range(0.75, 1.05) * (1 - Math.abs(u) * 0.35), d = depth * r.range(0.8, 1.1);
    blocks.push(cutBlock(kit, r, { w, h, d, cuts: 6, depth: [0.75, 0.93], up: [-0.1, 0.9], chamfer: 0.1 })
      .rotate(r.range(-4, 4), r.range(-12, 12), r.range(-5, 5))
      .move(u * width * 0.95, h / 2 - 0.3, r.range(-0.4, 0.4) - depth * 0.1));
  }
  const cap = cutBlock(kit, r, { w: width * 0.55, h: height * 0.4, d: depth * 0.8, cuts: 6, chamfer: 0.1 }).move(r.range(-0.4, 0.4), height * 0.95, -depth * 0.25);
  if (!opening) {
    const wall = sdf.union(...blocks, cap).intersect(sdf.plane([0, -1, 0], 0.3));
    const m = paintStone(kit, await meshStone(kit, wall, 0.1), seed, { tint: 0.3 });
    const lv = mossCover(kit, m, seed + 3, { patches: 4, radius: width * 0.18, leaf: 0.24, density: 1, strandLength: height * 0.45, minY: height * 0.45 });
    const ps = [{ name: 'stone', mesh: m.named('stone'), material: STONE_MATERIAL }];
    if (lv) ps.push({ name: 'moss', mesh: lv.named('moss'), material: LEAF_MATERIAL });
    return { parts: ps, collider: { type: 'box', size: [width * 1.05, height, depth * 0.9], center: [0, 0, -depth * 0.1] } };
  }
  const [ow, oh] = opening;
  const hole = sdf.box(ow, oh * 2, depth * 1.2).move(0, 0, depth * 0.45);
  const lintel = cutBlock(kit, r, { w: ow + 1.3, h: 0.55, d: 0.75, cuts: 4, depth: [0.85, 0.95], chamfer: 0.06 }).move(0, oh + 0.25, depth * 0.42);
  const jambs = [-1, 1].map((s) => cutBlock(kit, r, { w: 0.55, h: oh + 0.3, d: 0.7, cuts: 4, depth: [0.85, 0.95], chamfer: 0.06 }).move(s * (ow / 2 + 0.25), (oh + 0.3) / 2 - 0.3, depth * 0.42));
  const mass = sdf.union(...blocks, cap).subtract(hole).union(lintel, ...jambs).intersect(sdf.plane([0, -1, 0], 0.3));
  const mesh = paintStone(kit, await meshStone(kit, mass, 0.09), seed, { tint: 0.3 });
  const dark = kit.box(ow * 1.02, oh + 0.1, 0.05).translate(0, (oh + 0.1) / 2 - 0.3, depth * 0.3).colorize(() => [0.008, 0.008, 0.01, 0]);
  const leaves = mossCover(kit, mesh, seed + 3, { patches: 5, radius: width * 0.16, leaf: 0.24, density: 1, strandLength: height * 0.45, minY: height * 0.5 });
  const parts = [
    { name: 'stone', mesh: mesh.named('stone'), material: STONE_MATERIAL },
    { name: 'opening', mesh: dark.named('opening'), material: { name: 'mine dark', color: '#ffffff', roughness: 1, specular: 0 } },
  ];
  if (leaves) parts.push({ name: 'moss', mesh: leaves.named('moss'), material: LEAF_MATERIAL });
  return {
    parts,
    collider: [
      { type: 'box', size: [(width - ow) / 2 + 0.6, height, depth], center: [-(width + ow) / 4 - 0.3, 0, -depth * 0.05] },
      { type: 'box', size: [(width - ow) / 2 + 0.6, height, depth], center: [(width + ow) / 4 + 0.3, 0, -depth * 0.05] },
      { type: 'box', size: [ow + 0.4, height, depth * 0.6], center: [0, 0, -depth * 0.35], name: 'mine door' },
    ],
  };
}
