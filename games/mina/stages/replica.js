import { makeClearing, REPLICA } from '../world/clearing.js';
import { dressPatch } from '../stage.js';
import { placeFallenLog, fallenLogSystem } from '../play/fallen-logs.js';

const SLAB_Z = [5.2, 4.3, 3.3, 2.4, 1.4, 0.5, -0.5, -1.5, -2.6, -3.6, -4.7];

export async function replica(scene, kit) {
  scene.camera({ position: [0.6, 9.2, 12.2], target: [0, 0.6, -2.2], fov: 48 });
  const g = makeClearing(kit.noise, REPLICA);
  const rr = kit.noise.rng(404);
  const pines = [];
  for (let i = 0; i < 600 && pines.length < 40; i++) {
    const x = rr.range(-13, 13), z = rr.range(-13, 7);
    const sideL = x < -4.2 - 0.25 * (z + 2), sideR = x > 4.4 + 0.1 * z, back = z < -8.4 && Math.abs(x - 0.8) > 2.6;
    if (!(sideL || sideR || back)) continue;
    if (z > 1.5 && Math.abs(x) < 11) continue;
    if (z > -2 && pines.filter((p) => p.at[1] > -2).length >= 8) continue;
    if (pines.some((p) => Math.hypot(p.at[0] - x, p.at[1] - z) < 1.75)) continue;
    pines.push({ asset: 'pine', params: { seed: 60 + i, height: z > -2 ? rr.range(3.8, 5) : rr.range(4.5, 6.4), width: rr.range(0.9, 1.05) }, at: [x, z], yaw: rr.range(0, 360) });
  }
  for (const at of [[0.4, -9.4], [2.4, -10.2], [-1.4, -10.4]]) pines.push({ asset: 'pine', params: { seed: 90 + pines.length, height: rr.range(4.5, 6) }, at, yaw: rr.range(0, 360) });
  const placed = [
    ...pines,
    ...SLAB_Z.map((z, i) => ({ asset: 'stepping-stone', params: { seed: 30 + i, size: i % 3 === 0 ? 0.72 : 0.58 }, at: [REPLICA.path(z) + (i % 2 ? 0.28 : -0.22), z] })),
    { asset: 'stepping-stone', params: { seed: 50, size: 0.5 }, at: [REPLICA.path(2.9) + 0.75, 2.9] },
    { asset: 'stepping-stone', params: { seed: 51, size: 0.55 }, at: [REPLICA.path(-1) - 0.8, -1] },
    { asset: 'boulder', params: { seed: 9, size: 1.5, chunks: 3, moss: 1 }, at: [1.9, 0.3], yaw: 20 },
    { asset: 'boulder', params: { seed: 11, size: 0.9, chunks: 1, moss: 0.8 }, at: [1.0, 1.5], yaw: 70 },
    { asset: 'slab', params: { seed: 21, standing: true, length: 1.1, moss: 0.7 }, at: [2.9, -0.6], yaw: 30 },
    { asset: 'pebbles', params: { seed: 8, count: 7 }, at: [0.4, 0.6] },
    { asset: 'pebbles', params: { seed: 9, count: 5 }, at: [2.6, 1.6] },
    { asset: 'slab', params: { seed: 23, length: 1.0, moss: 0.3 }, at: [4.0, 5.5], yaw: 40 },
  ];
  const shade = pines.map((p) => [p.at[0], p.at[1], 2.4]);
  scene.add(await scene.asset('clearing-ground', { shade, layout: 'replica' }));
  const far = await scene.build((p, k) => ({ mesh: k.plane(140, 140, { segX: 4, segZ: 4 }).translate(0, -0.62, 0), material: { name: 'far ground', color: '#3e6424', roughness: 0.95, specular: 0.3 } }));
  scene.add(far, { collider: false });
  scene.physics.groundPlane(false);
  const radius = { pine: 0.3, boulder: 0.8, slab: 0.5, pebbles: 0.3 };
  for (const { asset, params = {}, at, yaw = 0 } of placed) {
    const y = asset === 'stepping-stone' ? g.lowest(at[0], at[1], 0.3) + 0.02 : g.lowest(at[0], at[1], (radius[asset] ?? 0.3) * (params.size ?? 1)) - 0.06;
    scene.add(await scene.asset(asset, params), { position: [at[0], y, at[1]], rotation: [0, yaw, 0] });
  }
  const logAt = [0.9, 3.9];
  const log = await placeFallenLog(scene, kit, { position: [logAt[0], g.lowest(logAt[0], logAt[1], 1.0) - 0.06, logAt[1]], yaw: -48, params: { seed: 12, length: 3.6, radius: 0.38 } });
  fallenLogSystem(scene, [log]);
  return dressPatch(scene, kit, [...placed, { asset: 'fallen-log', at: logAt }], g, { area: [-10, -10, 10, 8], pockets: [] });
}
