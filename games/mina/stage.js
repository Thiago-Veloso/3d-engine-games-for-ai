import { placeMineable, hitRock, miningSystem } from './play/mining.js';
import { foliageBend } from './play/foliage.js';
import { placeChoppable, chopTree, choppingSystem, fallBenders } from './play/chopping.js';
import { makeClearing, pathX, pathDistance } from './world/clearing.js';
import { quatTo } from './shapes/plants.js';
import { placeFallenLog, hitFallenLog, fallenLogSystem } from './play/fallen-logs.js';
import { replica } from './stages/replica.js';
import { map } from './stages/map.js';
import { lightClearing } from './lighting/daylight.js';
const GRASS = '#62952f';


export const PINE_GROUP = [
  { seed: 11, height: 7.2, at: [-3.2, -2.5] },
  { seed: 12, height: 5.6, width: 0.95, at: [-0.4, -4.2] },
  { seed: 13, height: 8.4, width: 1.05, at: [2.6, -3.0] },
  { seed: 14, height: 4.6, width: 1.1, at: [-5.4, 0.8] },
  { seed: 15, height: 6.4, width: 0.9, at: [0.6, 0.2] },
  { seed: 16, height: 3.8, width: 1.05, at: [3.6, 1.6] },
  { seed: 17, height: 6.9, width: 1, at: [5.8, -1.2] },
];

export async function setupStage(scene, kit, { pines = true } = {}) {
  scene.controller('none');
  scene.camera({ position: [0, 15, 13.5], target: [0, 2, -1], fov: 40 });
  lightClearing(scene);
  const show = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('stage') : null;
  if (!show && pines) return map(scene, kit);
  if (show === 'composition') return clearing(scene, kit);
  if (show === 'map') return map(scene, kit);
  if (show === 'replica') return replica(scene, kit);
  const ground = await scene.build((p, k) => ({ mesh: k.plane(120, 120, { segX: 4, segZ: 4 }), material: { name: 'stage grass', color: GRASS, roughness: 0.95, specular: 0.3 } }));
  scene.add(ground, { collider: false });
  if (show === 'pines') return placeAll(scene, PINE_GROUP.map(({ at, ...params }) => ({ asset: 'pine', params, at, yaw: params.seed * 47 })));
  if (show === 'lineup') return placeAll(scene, ROCK_LINEUP);
  if (show === 'mine') return mineTest(scene, kit);
  if (show === 'plants') return placeAll(scene, PLANT_LINEUP);
  if (show === 'grass') return grassTest(scene, kit);
  if (show === 'chop') return chopTest(scene, kit);
  if (show === 'log') return logTest(scene, kit);
  if (show === 'cabins') return (await import('./stages/cabins.js')).cabins(scene, kit);
}

async function placeAll(scene, list) {
  for (const { asset, params = {}, at, yaw = 0 } of list) {
    scene.add(await scene.asset(asset, params), { position: [at[0], 0, at[1]], rotation: [0, yaw, 0] });
  }
}

export const ROCK_LINEUP = [
  { asset: 'boulder', params: { seed: 3 }, at: [-10, 0] },
  { asset: 'boulder', params: { seed: 5, size: 1.2 }, at: [-6, 0] },
  { asset: 'slab', params: { seed: 2 }, at: [-3, 0] },
  { asset: 'slab', params: { seed: 4, standing: true }, at: [-0.5, 0] },
  { asset: 'stepping-stone', params: { seed: 1 }, at: [1.6, 0.6] },
  { asset: 'stepping-stone', params: { seed: 2, size: 0.42 }, at: [1.8, -0.6] },
  { asset: 'pebbles', params: { seed: 1 }, at: [3.4, 0] },
  { asset: 'ore-rock', params: { seed: 1 }, at: [5.2, 0] },
  { asset: 'ore-rock', params: { seed: 2, ore: 'copper' }, at: [7.4, 0] },
];

export const ROCK_COMPOSITION = [
  { asset: 'pine', params: { seed: 11, height: 7.2 }, at: [-4.2, -6.2], yaw: 20 },
  { asset: 'pine', params: { seed: 13, height: 8.4, width: 1.05 }, at: [-0.6, -7.8], yaw: 80 },
  { asset: 'pine', params: { seed: 15, height: 6.4, width: 0.9 }, at: [3.2, -6.6], yaw: 140 },
  { asset: 'pine', params: { seed: 17, height: 5.4 }, at: [6.4, -4.6], yaw: 200 },
  { asset: 'boulder', params: { seed: 3, size: 3.0 }, at: [-6.0, -2.6], yaw: 10 },
  { asset: 'boulder', params: { seed: 5, size: 2.2 }, at: [-3.2, -4.4], yaw: 70 },
  { asset: 'boulder', params: { seed: 8, size: 1.6, moss: 0.6 }, at: [-6.6, 1.2], yaw: 130 },
  { asset: 'slab', params: { seed: 2 }, at: [-3.4, 1.6], yaw: 30 },
  { asset: 'slab', params: { seed: 4, standing: true, length: 2.3 }, at: [-1.7, -2.6], yaw: 0 },
  { asset: 'slab', params: { seed: 6, standing: true, length: 1.9 }, at: [1.9, -3.4], yaw: 50 },
  { asset: 'slab', params: { seed: 9, moss: 0.3 }, at: [4.4, -1.8], yaw: 110 },
  ...[5.6, 4.4, 3.2, 2.0, 0.8, -0.4, -1.6, -2.8, -4.0, -5.2].map((z, i) => ({ asset: 'stepping-stone', params: { seed: i + 1, size: i % 2 ? 0.44 : 0.52 }, at: [pathX(z) + (i % 2 ? 0.12 : -0.1), z] })),
  { asset: 'slab', params: { seed: 12, length: 1.4, moss: 0.4 }, at: [pathX(3.6) - 1.45, 3.6], yaw: 70 },
  { asset: 'slab', params: { seed: 14, length: 1.2, moss: 0.3 }, at: [pathX(-3.2) + 1.4, -3.2], yaw: 20 },
  { asset: 'pebbles', params: { seed: 1 }, at: [-1.5, 0.9] },
  { asset: 'pebbles', params: { seed: 2, count: 5 }, at: [1.6, 2.6] },
  { asset: 'pebbles', params: { seed: 3, count: 6 }, at: [-4.3, -0.6] },
  { asset: 'pebbles', params: { seed: 4, count: 4 }, at: [3.2, 0.2] },
  { asset: 'ore-rock', params: { seed: 1 }, at: [3.0, 1.9], yaw: 40 },
  { asset: 'ore-rock', params: { seed: 2, ore: 'copper' }, at: [4.8, 0.6], yaw: 200 },
];

async function mineTest(scene, kit) {
  scene.camera({ position: [0, 4.2, 5.6], target: [0, 0.5, 0], fov: 40 });
  await placeAll(scene, [{ asset: 'pine', params: { seed: 13, height: 7.5 }, at: [-1.5, -5], yaw: 30 }, { asset: 'pebbles', params: { seed: 2 }, at: [0.2, 1.2] }]);
  const rocks = [
    await placeMineable(scene, kit, { position: [-1.3, 0, 0], yaw: 20, params: { seed: 1 } }),
    await placeMineable(scene, kit, { position: [1.3, 0, 0], yaw: 200, params: { seed: 2, ore: 'copper' } }),
  ];
  miningSystem(scene, rocks);
  const every = 0.4, start = 0.5;
  let next = start;
  scene.system((world, dt, time) => {
    if (time < next) return;
    next += every;
    for (const rock of rocks) hitRock(scene, rock, time, [-rock.position[0] * 0.3, 0, 1]);
  });
}

export const PLANT_LINEUP = [
  { asset: 'grass-clump', params: { seed: 1, height: 0.8 }, at: [-4.2, 0] },
  { asset: 'grass-clump', params: { seed: 2, height: 0.5 }, at: [-3.4, 0.3] },
  { asset: 'ground-cover', params: { seed: 1, radius: 0.6 }, at: [-2.2, 0] },
  { asset: 'flowers', params: { seed: 1, kind: 'lavender' }, at: [-1.0, 0] },
  { asset: 'flowers', params: { seed: 2, kind: 'white' }, at: [-0.2, 0] },
  { asset: 'flowers', params: { seed: 3, kind: 'blue' }, at: [0.6, 0] },
  { asset: 'flowers', params: { seed: 4, kind: 'yellow' }, at: [1.4, 0] },
  { asset: 'fern', params: { seed: 1 }, at: [2.5, 0] },
  { asset: 'twig', params: { seed: 1 }, at: [3.7, 0] },
];

async function grassTest(scene, kit) {
  scene.camera({ position: [0, 4.6, 5.4], target: [0, 0.2, 0], fov: 40 });
  const r = kit.noise.rng(5);
  const kinds = await Promise.all([1, 2, 3, 4].map((seed) => scene.asset('grass-clump', { seed, height: 0.75 + seed * 0.05 })));
  const flowers = await Promise.all(['lavender', 'white', 'blue', 'yellow'].map((kind, i) => scene.asset('flowers', { seed: i + 1, kind })));
  const groups = kinds.map(() => []);
  for (let i = 0; i < 150; i++) {
    const x = r.range(-4, 4), z = r.range(-1.6, 1.6);
    groups[i % groups.length].push({ position: [x, 0, z], rotation: [0, r.range(0, 360), 0], scale: r.range(0.8, 1.2) });
  }
  groups.forEach((list, i) => scene.instances(kinds[i], list, { collider: false }));
  flowers.forEach((f, i) => scene.instances(f, Array.from({ length: 6 }, () => ({ position: [r.range(-3.5, 3.5), 0, r.range(-2, 1.5)], rotation: [0, r.range(0, 360), 0] })), { collider: false }));
  const probe = scene.add(await scene.build((p, k) => ({ mesh: k.cylinder(0.25, 1.6, { segments: 12 }).colorize(() => [0.25, 0.22, 0.2, 0]), material: { name: 'probe', color: '#ffffff', roughness: 0.8 } })), { position: [-4.5, 0, 0], static: false, collider: false });
  const path = (time) => { const u = Math.min(1, Math.max(0, (time - 0.3) / 4.2)); return [-4.5 + 9 * u, 0, Math.sin(u * 3.0) * 0.6]; };
  scene.system((world, dt, time) => { scene.world.get(probe, 'transform').position = path(time); });
  foliageBend(scene, [...kinds, ...flowers], [path]);
}

const KEEP_CLEAR = { pine: 1.2, boulder: 1.7, slab: 1.1, 'stepping-stone': 0.45, pebbles: 0.3, 'ore-rock': 0.8, 'fallen-log': 1.6 };

export async function dressPatch(scene, kit, placed, g, { area = [-16, -16, 16, 11], pockets = [[-2.9, 6.6, 1.9], [3.9, 5.2, 1.7]], extras = true } = {}) {
  const flat = new Set();
  const r = kit.noise.rng(21);
  const blockers = placed.map(({ asset, params = {}, at }) => ({ at, radius: (KEEP_CLEAR[asset] ?? 0.5) * ((params.size ?? 2.4) / 2.4) ** (asset === 'boulder' ? 1 : 0) }));
  const free = (x, z, pad = 0) => blockers.every((b) => Math.hypot(b.at[0] - x, b.at[1] - z) > b.radius + pad);
  const near = (x, z) => Math.min(...blockers.filter((b) => b.radius > 0.6).map((b) => Math.hypot(b.at[0] - x, b.at[1] - z) - b.radius));
  const grass = await Promise.all([1, 2, 3, 4].map((seed) => scene.asset('grass-clump', { seed, height: 0.55 + seed * 0.08 })));
  const cover = await Promise.all([1, 2, 3].map((seed) => scene.asset('ground-cover', { seed, radius: 0.7 + seed * 0.12, density: 1.2 })));
  const loose = await Promise.all([4, 5, 6].map((seed) => scene.asset('ground-cover', { seed, radius: 0.6, density: 0.55 })));
  const roots = await Promise.all([7, 8].map((seed) => scene.asset('ground-cover', { seed, radius: 0.85, density: 1.2, dry: 0.2 })));
  const flowerKinds = ['lavender', 'white', 'blue', 'yellow'];
  const flowers = await Promise.all(flowerKinds.flatMap((kind, i) => [1, 2].map((v) => scene.asset('flowers', { seed: i * 2 + v, kind }))));
  const ferns = await Promise.all([1, 2].map((seed) => scene.asset('fern', { seed })));
  [...cover, ...loose, ...roots].forEach((c) => flat.add(c));
  const twigs = await Promise.all([1, 2].map((seed) => scene.asset('twig', { seed })));
  const lists = new Map();
  const put = (asset, x, z, scale = 1, yaw = r.range(0, 360)) => {
    if (!lists.has(asset)) lists.set(asset, []);
    if (flat.has(asset)) {
      const n = g.normal(x, z), q = quatTo(n), a = (yaw * Math.PI) / 360, y = [0, Math.sin(a), 0, Math.cos(a)];
      const rot = [q[3] * y[0] + q[0] * y[3] + q[1] * y[2] - q[2] * y[1], q[3] * y[1] - q[0] * y[2] + q[1] * y[3] + q[2] * y[0], q[3] * y[2] + q[0] * y[1] - q[1] * y[0] + q[2] * y[3], q[3] * y[3] - q[0] * y[0] - q[1] * y[1] - q[2] * y[2]];
      lists.get(asset).push({ position: [x, g.height(x, z) - 0.01, z], rotation: rot, scale });
    } else lists.get(asset).push({ position: [x, g.lowest(x, z, 0.12 * scale) - 0.02, z], rotation: [0, yaw, 0], scale });
  };
  const band = (x, z) => {
    const n = kit.noise.noise3(x * 0.22 + 3, 0, z * 0.5) * 0.5 + 0.5;
    const m = kit.noise.noise3(x * 0.6, 7, z * 0.6) * 0.5 + 0.5;
    return n * 0.75 + m * 0.25;
  };
  const POCKETS = pockets;
  const inPocket = (x, z) => POCKETS.some((p) => Math.hypot(p[0] - x, p[1] - z) < p[2]);
  const onPath = (x, z) => g.pathDistance(x, z) < 2.75 && z < g.laneRange[1] && z > g.laneRange[0] || inPocket(x, z);
  const pines = placed.filter((p) => p.asset === 'pine').map((p) => p.at);
  const dense = (x, z) => {
    const pd = g.pathDistance(x, z);
    if (pd > 2.75 && pd < 3.9 && z < g.laneRange[1] && z > g.laneRange[0]) return true;
    if (near(x, z) < 1.1) return true;
    if (pines.some((p) => Math.hypot(p[0] - x, p[1] - z) < 2.4)) return true;
    return g.height(x, z) > 0.55;
  };
  for (let i = 0; i < 5000; i++) {
    const x = r.range(area[0], area[2]), z = r.range(area[1], area[3]);
    if (!free(x, z, 0.05) || onPath(x, z)) continue;
    const b = band(x, z);
    if (dense(x, z) ? b > 0.5 && r.range(0, 1) < 0.32 : b > 0.7 && r.range(0, 1) < 0.2) put(grass[i % grass.length], x, z, r.range(0.9, 1.3));
  }
  const ri = kit.noise.rng(22);
  const ivy = (keep, asset, x, z, scale) => { const yaw = r.range(0, 360); if (keep) put(asset, x, z, scale, yaw); };
  for (let i = 0; i < 900; i++) {
    const x = r.range(area[0], area[2]), z = r.range(area[1], area[3]);
    if (!free(x, z, -0.6) || onPath(x, z)) continue;
    const close = near(x, z) < 1.1;
    if (dense(x, z) ? r.range(0, 1) < 0.7 : r.range(0, 1) < 0.22) ivy(ri() < (close ? 0.36 : 0.12), close ? cover[i % cover.length] : loose[i % loose.length], x, z, r.range(0.8, 1.3));
  }
  for (let i = 0; i < 3000; i++) {
    const x = r.range(area[0], area[2]), z = r.range(area[1], area[3]);
    const slope = 1 - g.normal(x, z)[1], h = g.height(x, z);
    if (slope > 0.18 && slope < 0.5 && h > 0.45 && free(x, z, -0.3) && r.range(0, 1) < 0.35) ivy(ri() < 0.1, loose[i % loose.length], x, z, r.range(0.5, 0.8) + 0.35);
  }
  for (const b of blockers) {
    const pine = pines.some((p) => p[0] === b.at[0] && p[1] === b.at[1]);
    const ring = b.radius > 0.6 ? 6 : b.radius > 0.4 ? 3 : 0;
    for (let k = 0; k < ring; k++) { const a = (k / ring) * Math.PI * 2 + r.range(-0.4, 0.4), d = b.radius * r.range(0.75, 1.0); const x = b.at[0] + Math.cos(a) * d, z = b.at[1] + Math.sin(a) * d; ivy(k % 2 === 0, pine ? roots[k % roots.length] : cover[k % cover.length], x, z, onPath(x, z) ? r.range(0.3, 0.45) + 0.1 : r.range(0.6, 0.95)); }
    if (b.radius > 0.6 && r.range(0, 1) < 0.5) { const a = r.range(0, Math.PI * 2), d = b.radius + 0.25; const x = b.at[0] + Math.cos(a) * d, z = b.at[1] + Math.sin(a) * d; if (free(x, z) && !onPath(x, z)) put(r.range(0, 1) < 0.5 ? ferns[0] : twigs[0], x, z); }
  }
  for (let i = 0; i < 40; i++) {
    const z = r.range(g.laneRange[0], g.laneRange[1]), x = g.path(z) + r.range(-2.4, 2.4);
    if (free(x, z, 0) && g.dirt(x, z) < 0.6 && !inPocket(x, z)) ivy(ri() < 0.45, loose[i % loose.length], x, z, r.range(0.25, 0.42) + 0.35);
  }
  for (let i = 0; i < 120; i++) {
    const z = r.range(g.laneRange[0], g.laneRange[1]), side = r.range(0, 1) < 0.5 ? -1 : 1;
    const x = g.path(z) + side * r.range(2.6, 3.2);
    if (free(x, z, 0) && g.dirt(x, z) < 0.3 && !inPocket(x, z)) ivy(ri() < 0.55, i % 3 ? cover[i % cover.length] : loose[i % loose.length], x, z, r.range(0.5, 0.8) + 0.1);
  }
  const pebbles = await Promise.all([5, 6, 7].map((seed) => scene.asset('pebbles', { seed, count: 4, spread: 0.3, size: 0.1 })));
  for (let i = 0; i < 14; i++) {
    const z = r.range(g.laneRange[0], g.laneRange[1]), x = g.path(z) + r.range(-1.3, 1.3);
    if (free(x, z, 0.1)) put(pebbles[i % pebbles.length], x, z);
  }
  for (let i = 0; i < 34; i++) {
    const cx = r.range(area[0], area[2]), cz = r.range(area[1], area[3]);
    if (!dense(cx, cz) || onPath(cx, cz)) continue;
    const kind = flowers[i % flowers.length];
    const n = Math.round(r.range(2, 4.4));
    for (let k = 0; k < n * 2; k++) {
      const x = cx + r.range(-0.6, 0.6), z = cz + r.range(-0.45, 0.45);
      if (free(x, z, 0.15) && !onPath(x, z)) put(k % 3 === 2 ? flowers[(i + 1) % flowers.length] : kind, x, z, r.range(1.8, 2.3));
    }
  }
  for (let i = 0; i < 8; i++) {
    const x = r.range(area[0], area[2]), z = r.range(area[1], area[3]);
    if (free(x, z, 0.2) && !onPath(x, z)) put(ferns[i % 2], x, z);
  }
  const dry = await Promise.all([1, 2, 3].map((seed) => scene.asset('twig', { seed: seed + 10, size: 0.7, lying: true })));
  for (let i = 0; i < 30; i++) {
    const x = r.range(area[0], area[2]), z = r.range(area[1], area[3]);
    if (free(x, z, 0.1) && g.dirt(x, z) < 0.2) put(dry[i % dry.length], x, z, r.range(0.8, 1.3));
  }
  for (const [asset, list] of lists) scene.instances(asset, list, { collider: false });
  foliageBend(scene, [...grass, ...flowers, ...cover, ...loose, ...roots, ...ferns], []);
}

async function chopTest(scene, kit) {
  scene.camera({ position: [3.2, 6.2, 10.5], target: [3.0, 1.0, -0.5], fov: 42 });
  const r = kit.noise.rng(9);
  const grass = await Promise.all([1, 2, 3].map((seed) => scene.asset('grass-clump', { seed, height: 0.6 + seed * 0.08 })));
  const cover = await scene.asset('ground-cover', { seed: 2, radius: 1 });
  const groups = grass.map(() => []);
  for (let i = 0; i < 160; i++) {
    const x = r.range(-3, 8), z = r.range(-3, 2.5);
    if (Math.hypot(x, z) < 1.4 || (x > 0 && Math.abs(z + x * 0.15) < 1.2 && r.range(0, 1) < 0.7)) continue;
    groups[i % groups.length].push({ position: [x, 0, z], rotation: [0, r.range(0, 360), 0], scale: r.range(0.9, 1.2) });
  }
  groups.forEach((list, i) => scene.instances(grass[i], list, { collider: false }));
  scene.instances(cover, Array.from({ length: 30 }, () => ({ position: [r.range(-3, 8), 0, r.range(-3, 2.5)], rotation: [0, r.range(0, 360), 0] })), { collider: false });
  const shake = { until: 0, strength: 0 };
  const tree = await placeChoppable(scene, kit, { position: [0, 0, 0], yaw: 30, params: { seed: 13, height: 6.8 }, onLand: (e) => { shake.at = scene.time.now ?? 0; shake.strength = e.strength; } });
  choppingSystem(scene, [tree]);
  foliageBend(scene, grass, [fallBenders(tree)]);
  const every = 0.55, start = 0.4;
  let next = start;
  scene.system((world, dt, time) => {
    if (time >= next && tree.state === 'standing') { next += every; chopTree(scene, tree, time, [-1, 0, 0.15]); }
  });
}

const PLACE_RADIUS = { pine: 0.3, boulder: 0.9, slab: 0.6, 'ore-rock': 0.5, pebbles: 0.3, 'stepping-stone': 0 };

async function clearing(scene, kit) {
  const g = makeClearing(kit.noise);
  const pines = ROCK_COMPOSITION.filter((p) => p.asset === 'pine').map((p) => [p.at[0], p.at[1], 2.6]);
  const ground = await scene.asset('clearing-ground', { shade: pines });
  scene.add(ground);
  const far = await scene.build((p, k) => ({ mesh: k.plane(160, 160, { segX: 4, segZ: 4 }).translate(0, -0.62, 0), material: { name: 'far ground', color: '#3e6424', roughness: 0.95, specular: 0.3 } }));
  scene.add(far, { collider: false });
  scene.physics.groundPlane(false);
  for (const { asset, params = {}, at, yaw = 0 } of ROCK_COMPOSITION) {
    const r = (PLACE_RADIUS[asset] ?? 0.3) * (asset === 'boulder' ? (params.size ?? 2.4) / 2.4 : 1);
    const y = asset === 'stepping-stone' ? g.height(at[0], at[1]) : g.lowest(at[0], at[1], r) - (asset === 'pine' ? 0.05 : 0.08);
    scene.add(await scene.asset(asset, params), { position: [at[0], y, at[1]], rotation: [0, yaw, 0] });
  }
  const rr = kit.noise.rng(77);
  for (let i = 0; i < 70; i++) {
    const ang = rr.range(0, Math.PI * 2), d = rr.range(13.5, 21.5);
    const x = Math.cos(ang) * d, z = Math.sin(ang) * d;
    if (z > 1) continue;
    const params = { seed: 30 + i, height: rr.range(6, 9.5), width: rr.range(0.9, 1.1) };
    scene.add(await scene.asset('pine', params), { position: [x, g.lowest(x, z, 0.3) - 0.05, z], rotation: [0, rr.range(0, 360), 0] });
  }
  const logs = [];
  for (const [at, yaw, seed, length] of FALLEN_LOGS) logs.push(await placeFallenLog(scene, kit, { position: [at[0], g.lowest(at[0], at[1], 1.2) - 0.05, at[1]], yaw, params: { seed, length } }));
  fallenLogSystem(scene, logs);
  return dressPatch(scene, kit, [...ROCK_COMPOSITION, ...FALLEN_LOGS.map(([at]) => ({ asset: 'fallen-log', at }))], g);
}

const FALLEN_LOGS = [[[-4.8, 4.6], 30, 3, 3.8], [[4.6, -4.8], 15, 5, 4.4], [[-8.5, 6.5], 120, 7, 3.4]];

async function logTest(scene, kit) {
  scene.camera({ position: [1.5, 3.6, 5.5], target: [0, 0.4, 0], fov: 40 });
  const log = await placeFallenLog(scene, kit, { position: [0, 0, 0], yaw: 12, params: { seed: 3 } });
  fallenLogSystem(scene, [log]);
  let next = 0.5;
  scene.system((world, dt, time) => { if (time >= next && !log.broken) { next += 0.7; hitFallenLog(scene, log, time, [0.3, 0, 1]); } });
}
