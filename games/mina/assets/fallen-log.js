import { ringCap, barkTint } from '../shapes/wood.js';
import { mossCover, LEAF_MATERIAL } from '../shapes/stone.js';

export function fallenLogPieces({ seed = 1, length = 4, radius = 0.34 } = {}, rng) {
  const r = rng(seed * 19 + 4);
  const n = Math.round(r.range(3, 4.4));
  const cuts = [0];
  for (let i = 1; i < n; i++) cuts.push((i / n + r.range(-0.06, 0.06)) * length);
  cuts.push(length);
  return cuts.slice(0, -1).map((a, i) => ({ start: a - length / 2, length: cuts[i + 1] - a, radius }));
}

export function build({ seed = 1, length = 4, radius = 0.34, moss = 1 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const sides = 8;
  const sag = r.range(-0.05, 0.05), taper = r.range(0.8, 0.92);
  const body = kit.cylinder(radius, length, { radiusTop: radius * taper, segments: sides, heightSegments: 6, caps: false })
    .deform(([x, y, z]) => { const t = y / length; return [x * (1 + 0.06 * Math.sin(t * 9 + seed)), y, z + Math.sin(Math.PI * t) * sag * length]; });
  const capA = ringCap(kit, radius * 0.98, 0, { rings: 4, sides, seed, up: -1 }).mesh;
  const capB = ringCap(kit, radius * taper * 0.98, length, { rings: 4, sides, seed: seed + 3 }).mesh;
  const stubs = [];
  for (let i = 0; i < 3; i++) {
    const y = length * r.range(0.2, 0.85), a = r.range(-1.2, 1.2);
    const p0 = [Math.cos(a) * radius * 0.8, y, Math.sin(a) * radius * 0.8], p1 = [Math.cos(a) * (radius + 0.28), y + r.range(0.05, 0.2), Math.sin(a) * (radius + 0.28)];
    stubs.push(kit.sweep([p0, p1], { profile: 1, radius: (u) => radius * 0.22 * (1 - u * 0.5), segments: 5, caps: true }));
  }
  const lie = (m) => m.translate(0, -length / 2, 0).rotate(0, 0, 90).translate(0, radius * 0.9, 0);
  const bark = lie(barkTint(kit.Mesh.merge(body, ...stubs).computeNormals({ flat: true }), kit, seed, length, true));
  const ends = lie(kit.Mesh.merge(capA, capB).computeNormals({ flat: true }));
  const parts = [
    { name: 'bark', mesh: bark.named('bark'), material: { name: 'fallen log bark', color: '#ffffff', roughness: 0.9 } },
    { name: 'ends', mesh: ends.named('ends'), material: { name: 'cut wood', color: '#ffffff', roughness: 0.8 } },
  ];
  if (moss > 0) {
    const leaves = mossCover(kit, bark, seed + 5, { patches: Math.round(2 + moss * 2), radius: length * 0.18, leaf: 0.2, density: moss, strandLength: radius * 1.2, minY: radius * 0.6 });
    if (leaves) parts.push({ name: 'moss', mesh: leaves.named('moss'), material: LEAF_MATERIAL });
  }
  return { parts, collider: { type: 'box', size: [length, radius * 1.8, radius * 1.8] } };
}
