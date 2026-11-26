import { lin, mix, paintStone, scatterOnSurface, STONE_MATERIAL } from '../shapes/stone.js';

const COPPER = lin('#d9803a');
const COPPER_DARK = lin('#8e4a22');

export async function build({ seed = 1, size = 1.0, ore = 'none' } = {}, kit) {
  const r = kit.noise.rng(seed);
  const w = size * r.range(1.3, 1.55), h = size * r.range(1.0, 1.2), d = size * r.range(1.15, 1.35);
  const cuts = [];
  for (let i = 0; i < 14; i++) {
    const a = r.range(0, Math.PI * 2), y = r.range(-0.2, 1.1), l = Math.hypot(1, y);
    const n = [Math.cos(a) / l, y / l, Math.sin(a) / l];
    const s = Math.hypot(n[0] * w, n[1] * h, n[2] * d) / 2;
    cuts.push(kit.sdf.plane(n, s * r.range(0.68, 0.8)));
  }
  const lump = kit.sdf.ellipsoid(w / 2, h / 2, d / 2).intersect(...cuts, size * 0.035)
    .rotate(r.range(-5, 5), r.range(0, 360), r.range(-5, 5))
    .move(0, h / 2 - h * 0.12, 0)
    .intersect(kit.sdf.plane([0, -1, 0], 0.15));
  const mesh = paintStone(kit, await kit.sdf.mesh(lump, { voxel: size / 48 }), seed, { tint: 0.35 });
  const parts = [{ name: 'stone', mesh: mesh.named('stone'), material: STONE_MATERIAL }];
  if (ore === 'copper') {
    const spots = scatterOnSurface(kit, mesh, seed + 3, Math.round(r.range(6, 10)), (n, A) => n[1] > -0.3 && A[1] > 0.12);
    const flecks = spots.map((s, i) => {
      const k = size * r.range(0.06, 0.1);
      const c = mix(COPPER_DARK, COPPER, r.range(0.4, 1));
      return kit.icosphere(1, 0).scale(k * r.range(1, 1.6), k * 0.8, k)
        .rotate(r.range(0, 360), r.range(0, 360), r.range(0, 360))
        .translate(s.p[0] - s.n[0] * k * 0.35, s.p[1] - s.n[1] * k * 0.35, s.p[2] - s.n[2] * k * 0.35)
        .computeNormals({ flat: true })
        .colorize(() => [c[0], c[1], c[2], 0]);
    });
    parts.push({ name: 'copper', mesh: kit.Mesh.merge(...flecks).named('copper'), material: { name: 'copper ore', color: '#ffffff', roughness: 0.42, metallic: 0.75 } });
  }
  return { parts, collider: { type: 'cylinder', radius: Math.max(w, d) * 0.4, height: h * 0.85 } };
}
