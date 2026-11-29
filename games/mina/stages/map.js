import { makeClearing, MAP } from '../world/clearing.js';
import { dressPatch } from '../stage.js';
import { placeFallenLog, fallenLogSystem } from '../play/fallen-logs.js';
import { placeMineable, miningSystem } from '../play/mining.js';
import { placeChoppable, choppingSystem } from '../play/chopping.js';
import { placeCabin } from '../world/cabin-site.js';
import { SEAT } from '../assets/stump.js';

const STEPS = [5.6, 4.4, 3.2, 2.0, 0.8, -0.4, -1.6, -2.8, -4.0, -5.2];

export const MAP_PIECES = {
  mineable: [[[3.4, -1.0], 'none', 1], [[-3.6, -3.6], 'copper', 2], [[5.0, -4.6], 'copper', 4], [[-3.0, 2.6], 'none', 3]],
  logs: [[[4.6, 4.2], 25, 3, 3.6], [[-6.4, 0.2], 75, 5, 4.0], [[6.4, -7.2], 140, 7, 3.4]],
  choppable: [[-1.6, 6.4, 6.5], [6.0, 8.0, 7], [-1.0, 0.4, 6], [8.2, -11.2, 7.5], [8.6, -7.4, 6.8], [7.4, -1.6, 6.2], [-3.6, -6.2, 6.6], [10.6, 2.0, 7]],
  posts: [[-0.6, 4.4, 0], [MAP.path(-6.4) + 1.4, -6.4, 200], [3.6, -8.0, 160], [-2.0, -8.0, 20]],
  yard: { fire: [0.9, -10.0], fireKeep: 0.7, seats: [[-0.8, -8.8, 30, 'log'], [2.7, -9.3, 110, 'stump'], [0.3, -11.9, 80, 'stump']], woodstore: [4.3, -13.6, 0] },
  cabinStage: 0,
  mouthRocks: [[-2.2, -14.2, 1.3, 61], [2.5, -14.0, 1.1, 62]],
};

export async function map(scene, kit) {
  const g = makeClearing(kit.noise, MAP);
  const rr = kit.noise.rng(505);
  const placed = [];
  const { cabin, mine, yard } = MAP;
  const inCabin = (x, z, pad = 0) => Math.abs(x - cabin.at[0]) < cabin.size[0] / 2 + pad && Math.abs(z - cabin.at[1]) < cabin.size[1] / 2 + pad || Math.hypot(x - yard.at[0], z - yard.at[1]) < yard.r + pad;
  const R = MAP.ring;
  const ringValue = (x, z) => Math.pow(Math.abs((x - R.at[0]) / R.r[0]), R.power) + Math.pow(Math.abs((z - R.at[1]) / R.r[1]), R.power);
  const ringPoint = (t) => { const c = Math.cos(t), s = Math.sin(t); return [R.at[0] + R.r[0] * Math.sign(c) * Math.pow(Math.abs(c), 2 / R.power), R.at[1] + R.r[1] * Math.sign(s) * Math.pow(Math.abs(s), 2 / R.power)]; };
  const exitT = Math.PI / 2;
  const walls = [];
  const steps = 26;
  for (let k = 0; k < steps; k++) {
    const t = (k / steps) * Math.PI * 2 + 0.06;
    const [x, z] = ringPoint(t);
    const dt = Math.atan2(Math.sin(t - exitT), Math.cos(t - exitT));
    if (Math.abs(dt) < 0.12) continue;
    if (Math.abs(x - mine.at[0]) < 5.2 && z < -12) continue;
    const yaw = (Math.atan2(R.at[0] - x, R.at[1] - z) * 180) / Math.PI;
    walls.push({ asset: 'cliff', params: { seed: 20 + (k % 5), width: 6.2, height: [3.0, 3.6, 4.1, 3.3, 3.9][k % 5], depth: 3.2, opening: false }, at: [x, z], yaw });
  }
  const exitAt = ringPoint(exitT);
  for (let i = 0; i < 1400 && placed.filter((p) => p.asset === 'pine').length < 150; i++) {
    const x = rr.range(-35, 35), z = rr.range(-35, 35);
    const v = ringValue(x, z);
    if (v < 1.5 || Math.hypot(x, z) > 33) continue;
    if (g.pathDistance(x, z) < 2.8 && z > exitAt[1] - 1) continue;
    if (Math.abs(x - mine.at[0]) < 6 && z > -24 && z < -12) continue;
    if (placed.some((p) => Math.hypot(p.at[0] - x, p.at[1] - z) < 2.0)) continue;
    placed.push({ asset: 'pine', params: { seed: 200 + i, height: rr.range(5.5, 9), width: rr.range(0.9, 1.1) }, at: [x, z], yaw: rr.range(0, 360) });
  }
  placed.push(...walls);
  const trail = [];
  for (let z = 6.9, gap = 1.25, size = 0.48, i = 0; z < 26; i++) {
    const fade = Math.min(1, Math.max(0, (z - 8) / 16));
    if (!(fade > 0.55 && i % 3 === 1)) trail.push({ asset: 'stepping-stone', params: { seed: 340 + i, size }, at: [MAP.path(z) + (i % 2 ? 0.2 : -0.16) * (1 - fade * 0.5), z] });
    z += gap; gap *= 1.09; size = Math.max(0.24, size * 0.93);
  }
  placed.push(...trail);

  placed.push(...STEPS.map((z, i) => ({ asset: 'stepping-stone', params: { seed: 300 + i, size: i % 3 === 0 ? 0.6 : 0.5 }, at: [MAP.path(z) + (i % 2 ? 0.2 : -0.18), z] })));
  const rimRocks = [
    ['boulder', { seed: 41, size: 3.2 }, [-6.2, -16.2], 20], ['boulder', { seed: 43, size: 2.4 }, [6.4, -14.8], 80],
    ['slab', { seed: 46, standing: true, length: 1.6 }, [6.0, -12.6], 60], ['boulder', { seed: 44, size: 2.2 }, [-9.2, -13.6], 50],
    ['boulder', { seed: 47, size: 2.4 }, [-10.4, -5.4], 40], ['boulder', { seed: 48, size: 2.0 }, [9.0, -2.5], 10],
    ['slab', { seed: 49, length: 2.2 }, [-9.5, 0.5], 70], ['slab', { seed: 50, standing: true, length: 2.0 }, [10.2, 4.5], 20],
    ['slab', { seed: 53, length: 1.6, moss: 0.4 }, [MAP.path(-4.4) + 1.9, -4.4], 15], ['slab', { seed: 54, length: 1.4, moss: 0.3 }, [MAP.path(0.4) - 2.0, 0.4], 70],
    ['boulder', { seed: 58, size: 1.5 }, [-8.7, -2.2], 30], ['slab', { seed: 59, length: 1.2, moss: 0.6 }, [-8.0, 5.4], 40],
    ['fern', { seed: 1 }, [-7.7, -1.0]], ['fern', { seed: 2 }, [-8.3, 2.6]], ['fern', { seed: 1 }, [-7.2, 4.6]], ['fern', { seed: 2 }, [-7.9, -3.6]],
    ['flowers', { seed: 9, kind: 'white' }, [-7.4, 3.4]], ['flowers', { seed: 10, kind: 'lavender' }, [-8.4, 0.9]],
    ['pebbles', { seed: 55 }, [3.6, -12.8]], ['pebbles', { seed: 56 }, [MAP.path(-1) - 1.3, -1]], ['pebbles', { seed: 57 }, [2.5, 4.8]],
  ];
  placed.push(...rimRocks.map(([asset, params, at, yaw = 0]) => ({ asset, params, at, yaw })));
  const shade = placed.filter((p) => p.asset === 'pine').map((p) => [p.at[0], p.at[1], 2.6]);
  scene.add(await scene.asset('clearing-ground', { shade, layout: 'map' }));
  const far = await scene.build((p, k) => ({ mesh: k.plane(180, 180, { segX: 4, segZ: 4 }).translate(0, -0.62, 0), material: { name: 'far ground', color: '#3e6424', roughness: 0.95, specular: 0.3 } }));
  scene.add(far, { collider: false });
  scene.physics.groundPlane(false);
  const radius = { pine: 0.3, boulder: 0.8, slab: 0.5, pebbles: 0.3, cliff: 2.2 };
  for (const { asset, params = {}, at, yaw = 0 } of placed) {
    const y = asset === 'stepping-stone' ? g.lowest(at[0], at[1], 0.3) + 0.02 : g.lowest(at[0], at[1], (radius[asset] ?? 0.3) * ((params.size ?? 2.4) / 2.4)) - 0.06;
    scene.add(await scene.asset(asset, params), { position: [at[0], y, at[1]], rotation: [0, yaw, 0] });
  }
  const mouthY = g.height(mine.at[0], mine.face + 0.6) - 0.04;
  scene.add(await scene.asset('cliff', { seed: 3, depth: 7.5, width: 9.5, height: 4.6 }), { position: [mine.at[0], mouthY, mine.face + 0.3] });
  scene.ambientVolume({ center: [mine.at[0], mouthY + 1.4, mine.face - 3.4], size: [2.6, 3, 6], ambient: 0.05 });
  for (const [x, z, size, seed] of MAP_PIECES.mouthRocks) scene.add(await scene.asset('boulder', { seed, size, moss: 0.8 }), { position: [x, g.lowest(x, z, 0.5) - 0.08, z], rotation: [0, seed * 33, 0] });
  await placeCabin(scene, { position: [cabin.at[0], g.lowest(cabin.at[0], cabin.at[1], 2) - 0.02, cabin.at[1]], stage: Number((typeof location !== 'undefined' && new URLSearchParams(location.search).get('cabin')) ?? MAP_PIECES.cabinStage) || 0, groundAt: (x, z) => g.height(x, z) });
  const Y = MAP_PIECES.yard;
  scene.add(await scene.asset('fire-pit', { seed: 2, radius: 0.5 }), { position: [Y.fire[0], g.height(Y.fire[0], Y.fire[1]) - 0.02, Y.fire[1]] });
  scene.physics.layer('bounds');
  scene.physics.collider({ type: 'cylinder', radius: Y.fireKeep, height: 2, name: 'walk bound', walkable: false, layer: 'bounds', mask: ['character'] }, { position: [Y.fire[0], g.height(Y.fire[0], Y.fire[1]) + 0.4, Y.fire[1]] });
  for (const [x, z, yaw, kind] of Y.seats) scene.add(await scene.asset(kind === 'log' ? 'log' : 'stump', kind === 'log' ? { seed: 77, radius: (SEAT.top + SEAT.sink) / 2, length: 1.5, warm: true } : { seed: Math.round(x * 13), radius: SEAT.radius, height: SEAT.top + SEAT.sink }), { position: [x, g.lowest(x, z, 0.3) - SEAT.sink, z], rotation: [0, yaw, 0] });
  scene.add(await scene.asset('woodstore', { stored: 14 }), { position: [Y.woodstore[0], g.lowest(Y.woodstore[0], Y.woodstore[1], 0.9) - 0.03, Y.woodstore[1]], rotation: [0, Y.woodstore[2], 0] });
  for (const [x, z, yaw] of MAP_PIECES.posts) scene.add(await scene.asset('lantern-post', { seed: Math.round(x * 10) }), { position: [x, g.lowest(x, z, 0.1) - 0.02, z], rotation: [0, yaw, 0] });
  const exitAtW = exitAt;
  scene.addCollider({ type: 'box', size: [7, 3, 0.6], name: 'exit limit' }, { position: [MAP.path(exitAtW[1] + 2.2), g.height(MAP.path(exitAtW[1] + 2.2), exitAtW[1] + 2.2) - 0.5, exitAtW[1] + 2.2] });
  const rocks = [];
  for (const [at, ore, seed] of MAP_PIECES.mineable) rocks.push(await placeMineable(scene, kit, { position: [at[0], g.lowest(at[0], at[1], 0.5) - 0.05, at[1]], yaw: seed * 70, params: { seed, ore } }));
  miningSystem(scene, rocks);
  const logs = [];
  for (const [at, yaw, seed, length] of MAP_PIECES.logs) { const s = g.along(at[0], at[1], yaw, length); logs.push(await placeFallenLog(scene, kit, { position: [at[0], s.y - 0.06, at[1]], yaw, tilt: s.tilt, params: { seed, length } })); }
  fallenLogSystem(scene, logs);
  const trees = [];
  for (const [x, z, height] of MAP_PIECES.choppable) trees.push(await placeChoppable(scene, kit, { position: [x, g.lowest(x, z, 0.3) - 0.05, z], yaw: x * 40, params: { seed: Math.round(400 + x * 7), height } }));
  choppingSystem(scene, trees);
  MAP_PIECES.live = { rocks, logs, trees };
  const all = [
    ...placed.map((p) => (p.asset === 'cliff' ? { asset: 'boulder', params: { size: 7 }, at: p.at } : p)),
    { asset: 'boulder', params: { size: 4 }, at: [mine.at[0], mine.face - 1] },
    { asset: 'boulder', params: { size: 4 }, at: [mine.at[0], mine.face - 4] },
    ...MAP_PIECES.posts.map(([x, z]) => ({ asset: 'pebbles', at: [x, z] })),
    ...MAP_PIECES.mineable.map(([at]) => ({ asset: 'ore-rock', at })),
    ...MAP_PIECES.logs.map(([at]) => ({ asset: 'fallen-log', at })),
    ...MAP_PIECES.choppable.map(([x, z]) => ({ asset: 'pine', at: [x, z] })),
  ];
  return dressPatch(scene, kit, all, g, { area: [-24, -24, 24, 22], pockets: [[yard.at[0], yard.at[1], yard.r + 1.2], [cabin.at[0], cabin.at[1], 3.6]] });
}
