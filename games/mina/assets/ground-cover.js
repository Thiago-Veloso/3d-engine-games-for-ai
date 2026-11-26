import { lin, mix, plantMaterial } from '../shapes/plants.js';

const DARK = lin('#4e8a2e');
const MID = lin('#74ad3c');
const LIGHT = lin('#9ad04a');
const DRY = ['#8a5a30', '#a8763e', '#6e4a2a'].map(lin);

export function build({ seed = 1, radius = 0.8, leaf = 0.42, density = 1.1, dry = 0.05 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const ox = r.range(-50, 50), oz = r.range(-50, 50);
  const want = Math.round(density * Math.PI * radius * radius / (leaf * leaf) * 0.75);
  const spots = [];
  const leaves = [];
  const cell = leaf * 0.55;
  for (let tries = 0; tries < want * 12 && leaves.length < want; tries++) {
    const a = r.range(0, Math.PI * 2), d = radius * Math.sqrt(r.range(0, 1));
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const edge = radius * (0.55 + 0.45 * (kit.noise.noise3(x * 1.8 + ox, 0, z * 1.8 + oz) * 0.5 + 0.5));
    if (d > edge) continue;
    if (spots.some((q) => Math.abs(q[0] - x) < cell && Math.abs(q[1] - z) < cell)) continue;
    spots.push([x, z]);
    const inner = 1 - d / edge;
    const fallen = r.range(0, 1) < dry;
    const size = leaf * r.range(0.8, 1.2) * (fallen ? 0.8 : 1);
    const lift = fallen ? 0.008 : 0.012 + inner * 0.025 * r.range(0.3, 1);
    const pick = r.range(0, 1) + inner * 0.25;
    const c = fallen ? mix(DRY[Math.floor(r.range(0, 3))], DRY[Math.floor(r.range(0, 3))], r.range(0, 0.5))
      : pick < 0.4 ? mix(DARK, MID, r.range(0, 0.4)) : pick < 0.85 ? mix(MID, LIGHT, r.range(0, 0.4)) : mix(LIGHT, MID, r.range(0, 0.2));
    leaves.push(kit.plane(size, size)
      .rotate(r.range(-5, 5), r.range(0, 90), r.range(-5, 5))
      .translate(x, lift, z)
      .colorize(() => [c[0], c[1], c[2], 0]));
  }
  const mesh = kit.Mesh.merge(...leaves).wind(() => 0.15);
  return { parts: [{ name: 'leaves', mesh: mesh.named('leaves'), material: plantMaterial('ground ivy', { doubleSided: true, translucency: 0.3, wind: 0.3, castShadow: false }) }] };
}
