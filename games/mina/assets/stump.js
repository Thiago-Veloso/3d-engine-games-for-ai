import { ringCap, barkTint } from '../shapes/wood.js';

export const SEAT = { top: 0.28, sink: 0.03, radius: 0.2 };

export function build({ seed = 1, radius = 0.2, height = 0.36 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const sides = 8;
  const tilt = [r.range(-0.03, 0.03), r.range(-0.03, 0.03)];
  const top = ringCap(kit, radius, 0, { rings: 4, sides, seed });
  top.mesh.deform(([x, y, z]) => [x, height + x * tilt[0] + z * tilt[1], z]);
  const side = kit.cylinder(radius * 1.05, height, { radiusTop: radius, segments: sides, caps: false });
  const flare = kit.cylinder(radius * 1.7, 0.16, { radiusTop: radius * 1.05, segments: sides, caps: false }).translate(0, -0.06, 0);
  const roots = [];
  const n = Math.round(r.range(3, 5));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r.range(-0.3, 0.3);
    const len = radius * r.range(1.4, 1.9);
    roots.push(kit.sweep([[Math.cos(a) * radius * 0.7, 0.11, Math.sin(a) * radius * 0.7], [Math.cos(a) * len, -0.02, Math.sin(a) * len]], { profile: 1, radius: (u) => radius * 0.3 * (1 - u * 0.7), segments: 5, caps: true }));
  }
  const base = kit.Mesh.merge(flare, ...roots);
  const bark = barkTint(kit.Mesh.merge(side, flare, ...roots).computeNormals({ flat: true }), kit, seed, height);
  return {
    parts: [
      { name: 'bark', mesh: bark.named('bark'), material: { name: 'stump bark', color: '#ffffff', roughness: 0.92 } },
      { name: 'rings', mesh: top.mesh.computeNormals({ flat: true }).named('rings'), material: { name: 'cut wood', color: '#ffffff', roughness: 0.8 } },
    ],
    collider: [
      { type: 'cylinder', radius: radius * 1.1, height, name: 'seat' },
      { type: 'hull', mesh: base, name: 'base', walkable: false },
    ],
  };
}
