import { barkTint, ringCap } from '../shapes/wood.js';
import { lin } from '../shapes/stone.js';

export const WOODSTORE_CAPACITY = 40;

const ROOF = lin('#6a4a30');

export function slots({ width = 2.2, depth = 0.9, radius = 0.11 } = {}) {
  const out = [];
  const per = Math.floor((width - 0.1) / (radius * 2.05));
  for (let row = 0; out.length < WOODSTORE_CAPACITY; row++) {
    const count = per - (row % 2);
    const x0 = -((count - 1) * radius * 2.05) / 2;
    for (let i = 0; i < count && out.length < WOODSTORE_CAPACITY; i++) out.push([x0 + i * radius * 2.05, 0.12 + radius + row * radius * 1.78]);
  }
  return out;
}

export function build({ seed = 1, stored = 0, width = 2.2, depth = 0.9, height = 1.8 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const post = (x, z, h) => kit.box(0.12, h, 0.12, {}).translate(x, h / 2 - 0.1, z);
  const frame = kit.Mesh.merge(
    post(-width / 2, -depth / 2, height + 0.15), post(width / 2, -depth / 2, height + 0.15), post(-width / 2, depth / 2, height - 0.15), post(width / 2, depth / 2, height - 0.15),
    kit.box(width + 0.14, 0.1, 0.11).translate(0, 0.12, -depth / 2), kit.box(width + 0.14, 0.1, 0.11).translate(0, 0.12, depth / 2),
    ...[-0.62, 0, 0.62].map((x) => kit.box(0.1, 0.08, depth + 0.14).translate(x * width / 1.8, 0.06, 0)),
    kit.box(width + 0.2, 0.1, 0.1).translate(0, height + 0.12, -depth / 2), kit.box(width + 0.2, 0.1, 0.1).translate(0, height - 0.18, depth / 2),
    ...[-1, 1].map((s) => kit.box(0.07, 0.08, depth * 1.18).rotate(18.4, 0, 0).translate(s * (width / 2 - 0.1), height + 0.07, 0)),
  );
  const wood = barkTint(frame.computeNormals({ flat: true }), kit, seed, height, true);
  const boards = [];
  const nb = 7, bw = (width + 0.5) / nb;
  for (let i = 0; i < nb; i++) {
    const v = r.range(0.8, 1.08), l = depth + r.range(0.45, 0.6);
    boards.push(kit.box(bw * 0.96, 0.045, l).rotate(r.range(-1.5, 1.5), r.range(-1.2, 1.2), r.range(-2, 2)).translate(-width / 2 - 0.25 + bw * (i + 0.5), 0, r.range(-0.03, 0.03) + 0.04)
      .colorize(() => [ROOF[0] * v, ROOF[1] * v, ROOF[2] * v, 0]));
  }
  const roof = kit.Mesh.merge(...boards).rotate(18.4, 0, 0).translate(0, height + 0.14, 0).computeNormals({ flat: true });
  const radius = 0.11, len = depth * 1.05;
  const filled = slots({ width, depth, radius }).slice(0, Math.max(0, Math.min(WOODSTORE_CAPACITY, Math.round(stored))));
  const logs = [], ends = [];
  filled.forEach(([x, y], i) => {
    const lr = kit.noise.rng(seed * 100 + i);
    const rr = radius * lr.range(0.85, 1.05), l = len * lr.range(0.9, 1.02), sides = 6, spin = lr.range(0, 60);
    const place = (m) => m.translate(0, -l / 2, 0).rotate(0, spin, 0).rotate(90, 0, 0).translate(x + lr.range(-0.01, 0.01), y, lr.range(-0.03, 0.03));
    logs.push(place(barkTint(kit.cylinder(rr, l, { segments: sides, caps: false }).computeNormals({ flat: true }), kit, seed + i, l, true)));
    ends.push(place(kit.Mesh.merge(ringCap(kit, rr, l, { rings: 2, sides, seed: i }).mesh, ringCap(kit, rr, 0, { rings: 2, sides, seed: i + 50, up: -1 }).mesh).computeNormals({ flat: true })));
  });
  const parts = [
    { name: 'rack', mesh: kit.Mesh.merge(wood, roof).named('rack'), material: { name: 'rack wood', color: '#ffffff', roughness: 0.9 } },
  ];
  if (logs.length) {
    parts.push({ name: 'logs', mesh: kit.Mesh.merge(...logs).named('logs'), material: { name: 'stored log bark', color: '#ffffff', roughness: 0.9 } });
    parts.push({ name: 'ends', mesh: kit.Mesh.merge(...ends).named('ends'), material: { name: 'cut wood', color: '#ffffff', roughness: 0.8 } });
  }
  return { parts, collider: { type: 'box', size: [width + 0.25, height, depth + 0.25] } };
}
