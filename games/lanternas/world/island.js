import * as route from './route.js';
import { makeShape, sampler, coast, island } from './shape.js';
import { variants as lanternVariants } from '../assets/lantern.js';
import { body as castawayBody, rig as castawayRig } from '../assets/castaway.js';

const TEX = '/games/lanternas/textures/island.js';
const GEAR = '/games/lanternas/textures/gear.js';
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const flatDist = (x, z, p) => Math.hypot(x - p[0], z - p[2]);

function segDist(x, z, a, b) {
  const ex = b[0] - a[0], ez = b[2] - a[2], t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[2]) * ez) / (ex * ex + ez * ez)));
  return Math.hypot(x - a[0] - ex * t, z - a[2] - ez * t);
}

function shapeData(p, kit) {
  const S = makeShape(kit.noise, route);
  return { heights: S.heights, dist: S.dist, trail: S.trail };
}

async function terrain(scene, kit, height, trailDistance, coastQ) {
  const t = kit.terrain({ size: island.grid, resolution: 144, chunks: 4, height, heightmapResolution: 256, uv2: true });
  const n = kit.noise;
  const splat = kit.pixels(t.mask((x, z, y) => {
    const d = trailDistance(x, z) + n.fbm2(x / 3, z / 3, { octaves: 2, seed: 31 }) * 0.7;
    const plaza = sstep(9.5, 7.5, flatDist(x, z, route.lighthouse.position) + n.fbm2(x / 2, z / 2, { octaves: 2, seed: 33 }) * 1.2);
    const q = coastQ(x, z);
    const sand = Math.max(sstep(0.84, 0.9, q) * sstep(2.6, 1.4, y), sstep(1.4, 0.9, y));
    const trail = Math.max(sstep(2.6, 1.3, d) * (1 - sand), plaza);
    return [trail, sand, 0, 1];
  }, 512));
  const tex = (name, params = {}) => kit.tex(name, params, { module: TEX });
  const grain = { texture: kit.tex('meadowDetail', {}, { module: GEAR }), scale: 0.45, size: 512, albedo: 0.35, normal: 1, roughness: 0.3, distance: [3, 16] };
  await scene.terrain(t, {
    name: 'island ground', texture: tex('meadow'), scale: 3, antiTiling: true, variation: [0.85, 1.12], variationScale: 30,
    detail: { ...grain, antiTiling: true },
    layers: [
      { texture: tex('meadow'), mapping: 'triplanar', scale: 3, heightBlend: 0.15, detail: grain, mask: { facing: [0.96, 0.88] } },
      { texture: tex('sand'), scale: 3, heightBlend: 0.2, mask: { map: splat, mapUv: 'uv2', channel: 'g' } },
      { texture: tex('trail'), scale: 2.5, heightBlend: 0.25, mask: { map: splat, mapUv: 'uv2', channel: 'r', noise: { scale: 1.2, range: [0.15, 0.4] } } },
      { texture: tex('cliff'), mapping: 'triplanar', scale: 6, heightBlend: 0.2, mask: { facing: [0.8, 0.62] } },
      { color: '#8a8580', roughness: 0.35, normalScale: 0.5, mask: { altitude: [0.45, 0.05] } },
    ],
  });
  scene.water({ level: 0, size: 1000, deep: '#173f4a', shallow: '#4a9389' });
}

function scatterPlan(kit, height, trailDistance, coastQ) {
  const n = kit.noise, r = n.rng(41);
  const stops = [route.start.position, ...route.lanterns.map((l) => l.position), route.lighthouse.door];
  const sight = (x, z) => Math.min(...stops.slice(1).map((b, i) => segDist(x, z, stops[i], b)));
  const nearLantern = (x, z) => Math.min(...route.lanterns.map((l) => flatDist(x, z, l.position)));
  const clear = (x, z, trail, lantern) => trailDistance(x, z) > trail && nearLantern(x, z) > lantern
    && flatDist(x, z, route.lighthouse.position) > 13 && flatDist(x, z, route.start.position) > 9 && flatDist(x, z, route.wreck.position) > 7;
  const trees = kit.scatter({ area: { x: [-82, 82], z: [-72, 72] }, spacing: 5.4, seed: 7, heightAt: height,
    density: (x, z) => {
      if (coastQ(x, z) > 0.8 || height(x, z) < 2 || !clear(x, z, 5, 8) || sight(x, z) < 4) return 0;
      return sstep(-0.05, 0.3, n.fbm2(x / 20, z / 20, { octaves: 3, seed: 21 })) * 0.95;
    } });
  const boulders = kit.scatter({ area: { x: [-82, 82], z: [-72, 72] }, spacing: 9, seed: 9, heightAt: height,
    density: (x, z) => {
      const q = coastQ(x, z);
      if (q > 0.98 || !clear(x, z, 3.5, 5) || sight(x, z) < 3) return 0;
      return 0.15 + sstep(0.7, 0.9, q) * 0.7;
    } });
  const edge = [];
  const trail = shapeTrail.points;
  for (let i = 6; i < trail.length - 6; i += 9) {
    const [x, z] = trail[i], [x2, z2] = trail[i + 1], dx = x2 - x, dz = z2 - z, l = Math.hypot(dx, dz) || 1, side = r() < 0.5 ? -1 : 1, off = r.range(2.9, 3.8);
    const px = x - (dz / l) * off * side, pz = z + (dx / l) * off * side;
    if (nearLantern(px, pz) < 4 || flatDist(px, pz, route.lighthouse.position) < 10 || r() < 0.3) continue;
    edge.push([px, pz]);
  }
  return { trees, boulders, edge, rng: r };
}

const shapeTrail = { points: [] };

export async function buildIsland(scene, kit) {
  const data = await scene.data(shapeData, { v: 2 });
  shapeTrail.points = data.trail;
  const height = sampler(data.heights), trailDistance = sampler(data.dist), coastQ = coast(kit.noise);
  await terrain(scene, kit, height, trailDistance, coastQ);

  const plan = scatterPlan(kit, height, trailDistance, coastQ);
  const r = plan.rng;
  const treeKinds = [
    ['pine', 1, 7.5], ['pine', 2, 6.2], ['pine', 3, 8.4], ['round', 4, 5.6], ['round', 5, 6.4],
  ];
  const treeAssets = await Promise.all(treeKinds.map(([kind, seed, h]) => scene.asset('tree', { kind, seed, height: h })));
  const treeLists = treeKinds.map(() => []);
  for (const s of plan.trees) {
    const [x, , z] = s.position, pick = Math.floor(((kit.noise.fbm2(x / 30, z / 30, { octaves: 2, seed: 51 }) * 0.5 + 0.5) * 3 + r() * 2.2)) % treeKinds.length;
    treeLists[pick].push({ position: [x, height(x, z) - 0.15, z], rotation: [r.range(-2, 2), r.range(0, 360), r.range(-2, 2)], scale: r.range(0.85, 1.15) });
  }
  treeAssets.forEach((a, i) => treeLists[i].length && scene.instances(a, treeLists[i], { name: 'trees ' + treeKinds[i][0] + ' ' + i }));

  const rockKinds = [[1, 3.2, 0.55, 1.4, '#8c8276'], [2, 2.2, 0.7, 1.2, '#968a7a'], [3, 4.2, 0.45, 1.6, '#81786d'], [4, 1.4, 0.8, 1.1, '#9a8f80']];
  const rockAssets = await Promise.all(rockKinds.map(([seed, size, flat, stretch, tone]) => scene.asset('rock', { seed, size, flat, stretch, tone })));
  const rockLists = rockKinds.map(() => []);
  plan.boulders.forEach((s, i) => {
    const [x, , z] = s.position;
    rockLists[i % rockKinds.length].push({ position: [x, height(x, z), z], rotation: [0, r.range(0, 360), 0], scale: r.range(0.7, 1.3) });
  });
  const pebbleKinds = [[11, 0.8, 0.6, 1.3, '#91877a'], [12, 0.6, 0.75, 1.1, '#857c70'], [13, 0.95, 0.5, 1.5, '#9b9081']];
  const pebbleAssets = await Promise.all(pebbleKinds.map(([seed, size, flat, stretch, tone]) => scene.asset('rock', { seed, size, flat, stretch, tone, detail: 1 })));
  const pebbleLists = pebbleKinds.map(() => []);
  plan.edge.forEach(([x, z], i) => pebbleLists[i % pebbleKinds.length].push({ position: [x, height(x, z), z], rotation: [0, r.range(0, 360), 0], scale: r.range(0.8, 1.25) }));
  rockAssets.forEach((a, i) => rockLists[i].length && scene.instances(a, rockLists[i], { name: 'boulders ' + i }));
  pebbleAssets.forEach((a, i) => pebbleLists[i].length && scene.instances(a, pebbleLists[i], { name: 'trail stones ' + i }));

  const on = (x, z, lift = 0) => [x, height(x, z) + lift, z];
  const w = route.wreck;
  scene.add(await scene.asset('wreck', { seed: 1 }), { position: on(w.position[0], w.position[2]), rotation: [0, w.yaw, 0], name: 'wreck' });
  const props = [
    ['barrel', { seed: 1, tipped: true }, 15.5, 63, 40],
    ['crate', { seed: 2, broken: true }, 7.2, 68.2, 15],
    ['crate', { seed: 3, size: 0.55 }, 8.2, 67.4, 50],
    ['crate', { seed: 4 }, 4.2, -42.6, 10],
    ['barrel', { seed: 5 }, 5.1, -41.6, 0],
    ['barrel', { seed: 6 }, -56.5, 14.8, 0],
  ];
  for (const [name, params, x, z, yaw] of props) scene.add(await scene.asset(name, params), { position: on(x, z), rotation: [0, yaw, 0], name });

  const [lighthouse, door, hero, ship, ...lamps] = await Promise.all([
    scene.asset('lighthouse', {}), scene.asset('lighthouse-door', {}), scene.data(castawayBody, {}).then((d) => scene.build((p, kit) => castawayRig(d, kit), {})), scene.asset('ship', {}),
    ...lanternVariants.flatMap((v) => [scene.asset('lantern', { ...v, lit: false }), scene.asset('lantern', { ...v, lit: true })]),
  ]);
  const lanterns = lanternVariants.map((v, i) => ({ unlit: lamps[i * 2], lit: lamps[i * 2 + 1] }));
  return { height, trailDistance, models: { lanternUnlit: lanterns[0].unlit, lanternLit: lanterns[0].lit, lanterns, lighthouse, door, hero, ship } };
}
