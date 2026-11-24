// Firewood: one split log modeled with signed distances (a bark cylinder with noise relief, sawn ends as their own region,
// a split face), then stacked in a rack-less pile of copies turned and scaled from the seed. Params: seed, logs, length.
import { tex } from '../textures/tex.js';
import { uvFrom } from '../components/wood.js';

export async function build({ seed = 1, logs = 18, length = 0.45 } = {}, kit) {
  const { sdf } = kit, r = kit.noise.rng(seed);
  const R = 0.085;
  const shape = sdf.cylinder(R, length + 0.04).rotate(0, 0, 90)
    .displace({ amount: 0.006, frequency: 18, octaves: 2, seed })
    .intersect(sdf.plane([1, 0.04, 0], length / 2).region('cut'), sdf.plane([-1, -0.03, 0], length / 2).region('cut'))
    .intersect(sdf.plane([0, 0.25, 1], R * 0.35).region('split'));                 // split along the grain: a flat face
  const regs = await kit.sdf.regions(shape, { voxel: 0.008 });
  const bark = await kit.unwrap(regs.default, { layout: 'tile' });
  // end grain: the rings are centered on the log's axis (uv from y, z around a tile corner)
  const cut = uvFrom(regs.cut, (q) => [q[2] / 0.5 + 1, q[1] / 0.5 + 1]);
  const split = await kit.unwrap(regs.split, { layout: 'tile' });
  const B = new kit.Mesh(), C = new kit.Mesh(), S = new kit.Mesh();
  const rows = [[6, 0], [5, 1], [4, 2], [3, 3]];
  let n = 0;
  for (const [count, row] of rows) for (let i = 0; i < count && n < logs; i++, n++) {
    const x = (i - (count - 1) / 2) * (2 * R + 0.012) + r.range(-0.01, 0.01), y = R + row * R * 1.72, z = r.range(-0.04, 0.04);
    const t = { position: [x, y, z], rotation: [r.range(0, 360), 90 + r.range(-4, 4), 0], scale: r.range(0.9, 1.08) };
    B.merge(bark.clone().transform(t)); C.merge(cut.clone().transform(t)); S.merge(split.clone().transform(t));
  }
  const w = 6 * (2 * R + 0.012);
  return {
    parts: [
      { mesh: B, material: { name: 'firewood bark', texture: tex(kit, 'bark', { color: '#5c5248', light: '#8e8676', ridges: 9, moss: 0.2 }, 7), scale: 0.5 } },
      { mesh: C, material: { name: 'firewood ends', texture: tex(kit, 'endGrain', { color: '#c8a070', rings: 18 }, 3), scale: 1 } },
      { mesh: S, material: { name: 'firewood split', texture: tex(kit, 'planks', { color: '#b58c5c', plankCount: 1, weathered: 0.15, gap: 0, knots: 0.2 }, 11), scale: 0.6 } },
    ],
    collider: { type: 'box', size: [w, R * 2 + 3 * R * 1.72, length] },
  };
}
