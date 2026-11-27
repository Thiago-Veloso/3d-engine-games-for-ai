import { cutBlock, meshStone, paintStone, mossCover, lin, mix, STONE_MATERIAL, LEAF_MATERIAL } from '../shapes/stone.js';
import { barkTint } from '../shapes/wood.js';

const IRON = lin('#2c2a28');
const RAIL = lin('#5a5550');
const SLEEPER = lin('#5a3c26');

export async function build({ seed = 1, width = 9, height = 4.2, depth = 4, opening = [1.9, 2.6] } = {}, kit) {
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
  return mineMouth(kit, r, { seed, width, height, depth, opening });
}

async function mineMouth(kit, r, { seed, width, height, depth, opening: [ow, oh] }) {
  const { sdf } = kit;
  const blocks = [];
  const n = 6;
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1) - 0.5;
    const w = width / n * r.range(1.4, 1.9), h = height * r.range(0.8, 1.05) * (1 - Math.abs(u) * 0.3), d = depth * r.range(0.95, 1.05);
    blocks.push(cutBlock(kit, r, { w, h, d, cuts: 6, depth: [0.8, 0.95], up: [-0.1, 0.9], chamfer: 0.1 })
      .rotate(r.range(-3, 3), r.range(-8, 8), r.range(-4, 4))
      .move(u * width * 0.95, h / 2 - 0.3, -d / 2 + r.range(0, 0.35) + Math.abs(u) * 0.6));
  }
  const cap = cutBlock(kit, r, { w: width * 0.6, h: height * 0.4, d: depth * 0.7, cuts: 6, chamfer: 0.1 }).move(r.range(-0.4, 0.4), height * 0.95, -depth * 0.45);
  const seg = 1.6, segs = 4;
  const tunnel = [];
  for (let k = 0; k < segs; k++) {
    const w = ow * r.range(1.02, 1.16), h = oh * r.range(1.0, 1.08);
    tunnel.push(sdf.box(w, h, seg + 0.5).rotate(r.range(-2, 2), r.range(-5, 5), r.range(-3, 3)).move(r.range(-0.08, 0.08), h / 2 - 0.06, 0.9 - seg / 2 - k * seg));
  }
  const mouth = sdf.box(ow * 1.25, oh * 1.08, 1.0).rotate(0, 0, r.range(-3, 3)).move(0, oh * 0.54 - 0.06, 0.4);
  const end = -(segs - 0.5) * seg + 0.6;
  const mass = sdf.union(...blocks, cap).subtract(sdf.union(...tunnel, mouth)).intersect(sdf.plane([0, -1, 0], 0.3));
  const deep = (p) => {
    if (Math.abs(p[0]) > ow * 0.8 || p[1] > oh + 0.35) return 1;
    return Math.max(0.05, Math.min(1, Math.exp((p[2] + 0.9) / 1.6)));
  };
  const darken = (m) => {
    const P = m.p, C = m.c;
    if (!C) return m;
    for (let i = 0; i < P.length / 3; i++) {
      const k = deep([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
      C[i * 4] *= k; C[i * 4 + 1] *= k; C[i * 4 + 2] *= k;
    }
    return m;
  };
  const stone = darken(paintStone(kit, await meshStone(kit, mass, 0.09), seed, { tint: 0.3 }));
  const leaves = mossCover(kit, stone, seed + 3, { patches: 6, radius: width * 0.16, leaf: 0.24, density: 1, strandLength: height * 0.45, minY: height * 0.45 });
  const wood = [], iron = [];
  const post = (x, z, h, t = 0.24) => kit.box(t, h, t).translate(x, h / 2 - 0.05, z);
  const px = ow / 2 - 0.14;
  wood.push(post(-px, 0.05, oh - 0.2, 0.26), post(px, 0.05, oh - 0.2, 0.26));
  wood.push(kit.box(ow + 0.8, 0.3, 0.32).rotate(0, 0, r.range(-1.5, 1.5)).translate(0, oh - 0.1, 0.06));
  for (const s of [-1, 1]) wood.push(kit.box(0.12, 0.55, 0.12).rotate(0, 0, s * 40).translate(s * (px - 0.2), oh - 0.42, 0.08));
  for (let k = 1; k <= 3; k++) {
    const z = -k * seg + 0.2, h = oh - 0.22;
    wood.push(post(-px + 0.04, z, h, 0.2), post(px - 0.04, z, h, 0.2), kit.box(ow - 0.05, 0.22, 0.22).translate(0, h - 0.06, z));
  }
  const timber = darken(barkTint(kit.Mesh.merge(...wood).computeNormals({ flat: true }), kit, seed, oh, true));
  const sleepers = [];
  for (let z = 1.3; z > end + 0.2; z -= 0.55) sleepers.push(kit.box(1.25, 0.09, 0.2).rotate(0, r.range(-4, 4), 0).translate(r.range(-0.03, 0.03), 0.03, z).colorize(() => { const c = mix(SLEEPER, lin('#7a5434'), r.range(0, 1)); return [c[0], c[1], c[2], 0]; }));
  const rails = [-0.42, 0.42].map((x) => kit.box(0.07, 0.08, 1.3 - end).translate(x, 0.115, (1.3 + end) / 2).colorize(() => [...RAIL, 0]));
  const hx = 0.45, hz = -seg + 0.2, top = oh - 0.4, w = 0.22, h = 0.3, hy = top - 0.5;
  iron.push(
    kit.box(0.015, 0.24, 0.015).translate(hx, top - 0.12, hz),
    kit.box(w + 0.03, 0.035, w + 0.03).translate(hx, hy, hz),
    kit.box(w + 0.01, 0.03, w + 0.01).translate(hx, hy + h, hz),
    kit.cylinder(w * 0.72, 0.1, { radiusTop: 0.025, segments: 4 }).rotate(0, 45, 0).translate(hx, hy + h + 0.015, hz),
    ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => kit.box(0.02, h, 0.02).translate(hx + a * w / 2, hy + h / 2, hz + b * w / 2)),
  );
  const ironMesh = kit.Mesh.merge(...iron).colorize(() => [...IRON, 0]);
  const gravel = [];
  for (let z = 0.4; z > end - 0.2; z -= 0.5) for (let x = -ow / 2 - 0.1; x < ow / 2 + 0.1; x += 0.5) gravel.push(kit.box(0.52, 0.04, 0.52).rotate(0, r.range(-20, 20), 0).translate(x + 0.25 + r.range(-0.05, 0.05), 0.03 + r.range(0, 0.015), z - 0.25).colorize(() => { const c = mix(lin('#3c3a34'), lin('#56503f'), r.range(0, 1)); return [c[0], c[1], c[2], 0]; }));
  const track = darken(kit.Mesh.merge(...gravel, ...sleepers, ...rails).computeNormals({ flat: true }));
  const back = kit.box(ow * 1.4, oh * 1.2, 0.1).translate(0, oh * 0.55, end - 0.3).colorize(() => [0.004, 0.004, 0.005, 0]);
  const glass = kit.box(w - 0.02, h - 0.03, w - 0.02).translate(hx, hy + h / 2, hz);
  const parts = [
    { name: 'stone', mesh: stone.named('stone'), material: STONE_MATERIAL },
    { name: 'timber', mesh: timber.named('timber'), material: { name: 'mine timber', color: '#ffffff', roughness: 0.9 } },
    { name: 'track', mesh: track.named('track'), material: { name: 'mine track', color: '#ffffff', roughness: 0.75 } },
    { name: 'lantern', mesh: ironMesh.computeNormals({ flat: true }).named('lantern'), material: { name: 'lantern iron', color: '#ffffff', roughness: 0.6, metallic: 0.6 } },
    { name: 'glow', mesh: glass.named('glow'), material: { name: 'lantern glow', color: '#ffd890', emissive: '#ffb860', emissiveStrength: 7, roughness: 0.3 } },
    { name: 'dark', mesh: back.named('dark'), material: { name: 'mine dark', color: '#ffffff', roughness: 1, specular: 0 } },
  ];
  if (leaves) parts.push({ name: 'moss', mesh: leaves.named('moss'), material: LEAF_MATERIAL });
  const side = (width - ow) / 2 + 0.4;
  return {
    parts,
    lights: [
      { position: [hx, hy + h / 2, hz + 0.3], color: '#ffb46a', intensity: 14, range: 6, flicker: 0.12 },
      { position: [0.1, oh - 0.5, 0.9], color: '#ffad5c', intensity: 16, range: 6.5, flicker: 0.06 },
    ],
    collider: [
      { type: 'box', size: [side, height, depth], center: [-(ow / 2 + side / 2 - 0.1), 0, -depth / 2 + 0.2] },
      { type: 'box', size: [side, height, depth], center: [ow / 2 + side / 2 - 0.1, 0, -depth / 2 + 0.2] },
      { type: 'box', size: [ow + 0.4, height, depth - 0.6], center: [0, 0, -depth / 2 - 0.4] },
      { type: 'box', size: [ow + 0.4, height, 0.3], center: [0, 0, -0.45], name: 'mine door' },
    ],
  };
}
