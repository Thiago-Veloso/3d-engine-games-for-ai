import { lin, mix, cutBlock, meshStone, paintStone, scatterOnSurface, STONE_MATERIAL } from '../shapes/stone.js';

const COPPER = lin('#e08a3c');
const COPPER_DARK = lin('#9a4c20');

export async function build({ seed = 1, size = 0.8, ore = 'none' } = {}, kit) {
  const r = kit.noise.rng(seed);
  const n = r.range(0, 1) < 0.5 ? 2 : 3;
  const pieces = [];
  let top = 0;
  for (let i = 0; i < n; i++) {
    const s = i === 0 ? size : size * r.range(0.55, 0.75);
    const w = s * r.range(0.85, 1.1), h = s * r.range(0.85, 1.05), d = s * r.range(0.8, 1.0);
    const a = (i / n) * Math.PI * 2 + r.range(-0.5, 0.5), reach = i === 0 ? 0 : size * r.range(0.38, 0.5);
    const y = h / 2 - h * 0.1;
    top = Math.max(top, y + h / 2);
    pieces.push(cutBlock(kit, r, { w, h, d, cuts: 9, depth: [0.66, 0.8], up: [-0.3, 1.1], chamfer: s * 0.05 })
      .rotate(r.range(-12, 12), r.range(0, 360), r.range(-12, 12))
      .move(Math.cos(a) * reach, y, Math.sin(a) * reach));
  }
  const shape = kit.sdf.union(...pieces).intersect(kit.sdf.plane([0, -1, 0], 0.15));
  const mesh = paintStone(kit, await meshStone(kit, shape, size / 48), seed, { tint: 0.5 });
  const parts = [{ name: 'stone', mesh: mesh.named('stone'), material: STONE_MATERIAL }];
  if (ore === 'copper') {
    const spots = scatterOnSurface(kit, mesh, seed + 3, Math.round(r.range(7, 11)), (nn, A) => nn[1] > -0.2 && A[1] > 0.1);
    const crystals = spots.map((s) => {
      const k = size * r.range(0.06, 0.09);
      const c = mix(COPPER_DARK, COPPER, r.range(0.45, 1));
      const nn = s.n, sink = k * 0.6;
      return kit.icosphere(1, 0).scale(k * r.range(0.8, 1.2), k * r.range(1.2, 1.7), k * r.range(0.8, 1.1))
        .rotate(r.range(-20, 20), r.range(0, 360), r.range(-20, 20))
        .transform({ rotation: alignY(nn) })
        .translate(s.p[0] - nn[0] * sink, s.p[1] - nn[1] * sink, s.p[2] - nn[2] * sink)
        .computeNormals({ flat: true })
        .colorize(() => [c[0], c[1], c[2], 0]);
    });
    parts.push({ name: 'copper', mesh: kit.Mesh.merge(...crystals).named('copper'), material: { name: 'copper ore', color: '#ffffff', roughness: 0.4, metallic: 0.7 } });
  }
  return { parts, collider: { type: 'hull', mesh } };
}

function alignY(n) {
  const axis = [n[2], 0, -n[0]], l = Math.hypot(axis[0], axis[2]);
  if (l < 1e-6) return n[1] > 0 ? [0, 0, 0, 1] : [1, 0, 0, 0];
  const a = Math.acos(Math.max(-1, Math.min(1, n[1]))), s = Math.sin(a / 2);
  return [axis[0] / l * s, 0, axis[2] / l * s, Math.cos(a / 2)];
}
