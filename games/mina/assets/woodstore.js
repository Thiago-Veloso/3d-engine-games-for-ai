import { barkTint, ringCap } from '../shapes/wood.js';
import { lin } from '../shapes/stone.js';

export const WOODSTORE_CAPACITY = 40;

const ROOF = lin('#6a4a30');

export function slots({ width = 1.8, depth = 0.7, radius = 0.1 } = {}) {
  const out = [];
  const per = Math.floor((width - 0.1) / (radius * 2.05));
  for (let row = 0; out.length < WOODSTORE_CAPACITY; row++) {
    const count = per - (row % 2);
    const x0 = -((count - 1) * radius * 2.05) / 2;
    for (let i = 0; i < count && out.length < WOODSTORE_CAPACITY; i++) out.push([x0 + i * radius * 2.05, 0.12 + radius + row * radius * 1.78]);
  }
  return out;
}

export function build({ seed = 1, stored = 0, width = 1.8, depth = 0.7, height = 1.5 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const post = (x, z, h) => kit.box(0.09, h, 0.09).translate(x, h / 2, z);
  const frame = kit.Mesh.merge(
    post(-width / 2, -depth / 2, height + 0.15), post(width / 2, -depth / 2, height + 0.15), post(-width / 2, depth / 2, height - 0.15), post(width / 2, depth / 2, height - 0.15),
    kit.box(width + 0.1, 0.08, 0.1).translate(0, 0.1, -depth / 2), kit.box(width + 0.1, 0.08, 0.1).translate(0, 0.1, depth / 2),
    ...[-0.6, 0, 0.6].map((x) => kit.box(0.08, 0.06, depth + 0.1).translate(x * width / 1.8, 0.06, 0)),
  );
  const wood = barkTint(frame.computeNormals({ flat: true }), kit, seed, height, true);
  const roof = kit.box(width + 0.45, 0.06, depth + 0.5).rotate(-12, 0, 0).translate(0, height + 0.05, 0.05)
    .colorize((p) => { const v = kit.noise.noise3(p[0] * 4, 0, p[2] * 4) * 0.5 + 0.5; return [ROOF[0] * (0.85 + v * 0.2), ROOF[1] * (0.85 + v * 0.2), ROOF[2] * (0.85 + v * 0.2), 0]; });
  const radius = 0.1, len = depth * 1.05;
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
  return { parts, collider: { type: 'box', size: [width + 0.2, height, depth + 0.2] } };
}
