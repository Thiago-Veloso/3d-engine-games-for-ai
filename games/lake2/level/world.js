// Lake2 world: terrain (meadow, worn path, forest floor, rock, sand, a wet band at the waterline), the lake, the forest,
// rocks, grass and reeds, and the cabin with its pier and props. addWorld(scene, kit) -> { height, terrain, cabin, toWorld }.
import { WATER, LAKE, CABIN, START, makeHeight, pathDistance } from './terrain.js';
import { tex } from '../textures/tex.js';
import { DIM } from '../assets/cabin.js';
import { CAUSTICS } from '../shaders/underwater.js';

/** Cabin-local point -> world (the cabin's yaw turns local +Z toward the lake). */
export function toWorld([x, y, z], c = CABIN) {
  const a = (c.yaw * Math.PI) / 180, s = Math.sin(a), k = Math.cos(a);
  return [c.x + x * k + z * s, c.pad + y, c.z - x * s + z * k];
}

export async function addWorld(scene, kit) {
  const height = makeHeight(kit), { fbm2 } = kit.noise, { smoothstep } = kit.math;
  const t = kit.terrain({
    size: 520, resolution: 320, chunks: 10, height, heightmapResolution: 512,
    color: (x, z, y, n) => {          // weights of earth, rock, sand (grass fills the rest)
      const rock = smoothstep(0.86, 0.7, n[1]);
      const sand = smoothstep(1.2, 0.35, y) * (1 - rock);
      const forest = smoothstep(0.42, 0.62, fbm2(x * 0.015, z * 0.015, { seed: 31 }) * 0.5 + 0.5);
      const ragged = fbm2(x * 0.6, z * 0.6, { seed: 41 }) * 0.35;
      const path = smoothstep(1.5, 0.5, pathDistance(x, z) + ragged);
      const yard = smoothstep(6.5, 4.5, Math.hypot(x - CABIN.x, z - CABIN.z) + ragged * 3) * 0.85;   // trodden around the cabin
      const earth = Math.max(path, yard, forest * 0.75 * smoothstep(0.2, 0.7, fbm2(x * 0.08, z * 0.08, { seed: 23 }) * 0.5 + 0.5 + forest * 0.4));
      return [earth * (1 - rock) * (1 - sand), rock, Math.max(sand, path * 0.4 * (1 - rock))];   // the path: packed earth with sand in it
    },
  });
  await scene.terrain(t, {
    name: 'terrain',
    layers: [tex(kit, 'grass', { color: '#4f6c2a', dryAmount: 0.4 }), tex(kit, 'forestFloor'), tex(kit, 'rock'), tex(kit, 'sand')],
    layerScales: [3, 2.5, 6, 2.5], roughness: 1, variation: [0.8, 1.12], variationScale: 40, antiTiling: 0.35,
    // the wet band along the waterline: darker and glossier, fading up the shore
    shader: { surface: 'let wet = (1.0 - smoothstep(0.04, 0.45, wpos.y)) * smoothstep(-0.8, -0.15, wpos.y); s.albedo = s.albedo * mix(1.0, 0.55, wet); s.rough = mix(s.rough, 0.22, wet);' + CAUSTICS(WATER) },   // and the sun's caustics on the lake bed
  });
  scene.water({ level: WATER, size: 1200, center: [0, -40], deep: '#0a2630', shallow: '#3a7468', clarity: 1.4, waveStrength: 0.28, foam: 0.25 });

  const slope = (x, z) => t.normalAt(x, z)[1];
  const nearCabin = (x, z) => Math.hypot(x - CABIN.x, z - CABIN.z);
  const pier = pierSpot(height);

  // ---- trees: three broadleaf and three conifer variants, in forest bands around the lake, clear of the meadow, path and cabin ----
  const trees = await Promise.all([
    scene.asset('tree', { seed: 1, type: 'broadleaf', height: 10 }), scene.asset('tree', { seed: 2, type: 'broadleaf', height: 12, tint: 0.5 }),
    scene.asset('tree', { seed: 3, type: 'broadleaf', height: 8, autumn: 0.3, tint: -0.4 }),
    scene.asset('tree', { seed: 4, type: 'conifer', height: 14 }), scene.asset('tree', { seed: 5, type: 'conifer', height: 18 }), scene.asset('tree', { seed: 6, type: 'conifer', height: 11 }),
  ]);
  const treeSpots = kit.scatter({
    area: { x: [-190, 190], z: [-220, 140] }, spacing: 7, seed: 7, heightAt: height, scale: [0.8, 1.25], tilt: 3, sink: 0.2,
    density: (x, z) => {
      if (height(x, z) < 1.1 || slope(x, z) < 0.8) return 0;
      const forest = fbm2(x * 0.015, z * 0.015, { seed: 31 }) * 0.5 + 0.5;
      const clear = smoothstep(14, 30, Math.hypot(x - 10, z - 8)) * smoothstep(9, 14, nearCabin(x, z)) * smoothstep(3, 6, pathDistance(x, z));
      return smoothstep(0.35, 0.6, forest) * clear;
    },
  });
  // conifers on the higher ground, broadleaf lower and nearer the water
  const conifer = (s) => height(s.position[0], s.position[2]) > 3.2 || fbm2(s.position[0] * 0.03, s.position[2] * 0.03, { seed: 51 }) > 0.15;
  const groups = [[], [], [], [], [], []];
  treeSpots.forEach((s, i) => groups[(conifer(s) ? 3 : 0) + (i % 3)].push(s));
  trees.forEach((tr, i) => scene.instances(tr, groups[i], { name: 'trees ' + i }));
  // a few framing trees by the cabin and the start (hand placed: the composition)
  const framers = [[CABIN.x + 9, CABIN.z - 7, 4, 1.1], [CABIN.x + 6.5, CABIN.z + 9, 1, 1.0], [CABIN.x + 13, CABIN.z + 3, 5, 0.95], [2, 32, 3, 1.05], [-14, 6, 0, 0.9]];
  for (const [x, z, k, sc] of framers) scene.instances(trees[k], [{ position: [x, height(x, z) - 0.2, z], rotation: [0, x * 37 % 360, 0], scale: sc }], { name: 'framer' });

  // ---- rocks: mossy boulders, more along the shore ----
  const rocks = await Promise.all([1, 2, 3, 4].map((seed) => scene.asset('rock', { seed, size: 0.5 + seed * 0.28, moss: seed === 2 ? 0.15 : 0.45 })));
  const rockSpots = kit.scatter({
    area: { x: [-120, 120], z: [-140, 60] }, spacing: 6, seed: 9, heightAt: height, scale: [0.4, 1.4], tilt: 15,
    density: (x, z) => {
      if (nearCabin(x, z) < 7 || pathDistance(x, z) < 1.5 || Math.hypot(x - pier.x, z - pier.z) < 5) return 0;
      const y = height(x, z); return (y > -0.6 && y < 1.4 ? 0.55 : 0.06) * (slope(x, z) > 0.7 ? 1 : 0.3);
    },
  });
  rocks.forEach((r, i) => scene.instances(r, rockSpots.filter((_, k) => k % rocks.length === i), { name: 'rocks ' + i }));

  // ---- grass near the player's area (scaled by quality: decoration only), reeds in the shallows ----
  const grass = await Promise.all([1, 2].map((seed) => scene.asset('grass', { seed, color: seed === 1 ? '#4f6c28' : '#5e7230' })));
  const grassSpots = kit.scatter({
    area: { center: [16, -2], radius: 80 }, spacing: 0.6, seed: 4, heightAt: height, scale: [0.7, 1.4],
    density: (x, z) => {
      const y = height(x, z); if (y < 0.9 || nearCabin(x, z) < 4.2) return 0;
      const path = smoothstep(0.8, 1.7, pathDistance(x, z));
      const yard = smoothstep(4.2, 7, nearCabin(x, z)) * 0.6 + 0.4;
      return (0.55 + 0.45 * (fbm2(x * 0.08, z * 0.08, { seed: 2 }) * 0.5 + 0.5)) * path * yard * Math.min(1, scene.density);
    },
  });
  grass.forEach((g, i) => scene.instances(g, grassSpots.filter((_, k) => k % grass.length === i), { collider: false, name: 'grass ' + i }));
  const reeds = await scene.asset('grass', { seed: 7, kind: 'reeds', blades: 16, height: 1.25, width: 0.016, spread: 0.3, color: '#5a6a34', tip: '#9a8a52' });
  const reedSpots = kit.scatter({
    area: { x: [-45, 50], z: [-85, 12] }, spacing: 1.0, seed: 13, heightAt: height, scale: [0.7, 1.2],
    density: (x, z) => {
      const y = height(x, z); if (y > 0.25 || y < -0.45 || Math.hypot(x - pier.x, z - pier.z) < 3) return 0;
      return smoothstep(0.1, 0.45, fbm2(x * 0.07, z * 0.07, { seed: 61 }) * 0.5 + 0.5) * Math.min(1, scene.density);
    },
  });
  scene.instances(reeds, reedSpots, { collider: false, name: 'reeds' });

  // ---- the cabin, its door, furniture and props ----
  const cabinAsset = await scene.asset('cabin', { seed: 1, weathered: 0.55 });
  const yaw = CABIN.yaw;
  const cabin = scene.add(cabinAsset, { position: toWorld([0, 0, 0]), rotation: [0, yaw, 0], name: 'cabin' });
  const place = async (name, params, local, rot = 0, opts = {}) => scene.add(await scene.asset(name, params), { position: toWorld(local), rotation: [0, yaw + rot, 0], name: opts.name || name, ...opts });
  const { FY, D, W, T } = DIM, D2 = D / 2, W2 = W / 2;
  // interior
  await place('stove', { seed: 1 }, [-1.75, FY, -1.25]);
  await place('woodpile', { seed: 3, logs: 7, length: 0.4 }, [-2.12, FY, -0.35], 90, { name: 'kindling' });
  await place('furniture', { kind: 'table', seed: 2 }, [0.6, FY, -1.5]);
  await place('furniture', { kind: 'stool', seed: 3 }, [0.25, FY, -0.85], 20);
  await place('furniture', { kind: 'stool', seed: 4 }, [1.15, FY, -0.95], 70);
  await place('furniture', { kind: 'bed', seed: 5, color: '#7a2f2a' }, [2.0, FY, -0.55], 90);
  await place('furniture', { kind: 'shelf', seed: 6 }, [-W2 + T + 0.13, FY + 1.35, 0.85], 90);
  await place('furniture', { kind: 'rug', seed: 7, color: '#3c4a5a' }, [-0.2, FY + 0.001, 0.35], 4);
  await place('lantern', { seed: 1, intensity: 3.2, range: 7, shadow: true, hanging: true, chain: 0.42 }, [1.25, DIM.EY - 0.09 - 0.39 - 0.42, -0.75], 0, { name: 'hanging lantern' });
  // bounce light: a soft warm fill near the ceiling, no shadow (what the lantern's light does after hitting the boards)
  scene.light({ position: toWorld([0, DIM.EY - 0.3, -0.2]), color: '#ffc890', intensity: 0.55, range: 4.6, name: 'cabin fill' });
  // porch and yard
  await place('furniture', { kind: 'bench', seed: 8 }, [1.35, FY, D2 + 0.3]);
  await place('lantern', { seed: 2, intensity: 2.2, range: 6, shadow: false, hanging: true }, [0.6, 1.93, D2 + DIM.PD - 0.08], 0, { name: 'porch lantern' });
  await place('barrel', { seed: 1, height: 0.9 }, [W2 + 0.45, 0, D2 - 0.45]);
  await place('woodpile', { seed: 1, logs: 18 }, [-W2 - 0.4, 0, -0.6], 90);
  await place('stump', { seed: 2, radius: 0.3, height: 0.5, moss: 0.3 }, [-W2 - 1.6, 0, 1.4]);
  await place('woodpile', { seed: 5, logs: 4, length: 0.4 }, [-W2 - 2.3, 0, 1.9], 35, { name: 'split logs' });
  const doorAsset = await scene.asset('door', { seed: 3, width: DIM.door.w - 0.02, height: DIM.door.h - 0.02 });
  const hingeLocal = [DIM.door.x - DIM.door.w / 2 + 0.01, FY + 0.01, D2 - T - 0.03];
  const door = scene.add(doorAsset, { position: toWorld(hingeLocal), rotation: [0, yaw, 0], name: 'door', static: false, body: { type: 'dynamic', angularDamping: 0.9, linearDamping: 0.5 } });
  // a stump in the forest edge across the meadow, and the pier
  scene.add(await scene.asset('stump', { seed: 4, radius: 0.42, height: 0.35, moss: 0.9 }), { position: [-3, height(-3, 19) - 0.05, 19], rotation: [0, 40, 0] });
  const pierId = scene.add(await scene.asset('pier', { seed: 2, length: 10, deckY: pier.deckY }), { position: [pier.x, WATER, pier.z], rotation: [0, pier.yaw, 0], name: 'pier' });

  // interior: less sky light (axis aligned: the cabin is turned about 90 degrees). No reflection probe: the rough boards do not
  // need one, and its horizon showed as a hard line across the lining at the probe's height.
  const inside = toWorld([0, FY + 1.2, 0]);
  scene.ambientVolume({ center: inside, size: [D - 0.3, 3.2, W - 0.3], ambient: 0.2, softness: 0.4, name: 'cabin interior' });

  return { height, terrain: t, cabin, door, hinge: toWorld([hingeLocal[0], FY + 1.0, hingeLocal[2]]), pier, pierId, toWorld, start: START };
}

/** Where the pier starts: along the cabin's front direction from the porch steps, the first ground under 0.3 m. */
function pierSpot(height) {
  const a = (CABIN.yaw * Math.PI) / 180, dir = [Math.sin(a), Math.cos(a)];
  const steps = toWorld([DIM.door.x + 0.2, 0, DIM.D / 2 + DIM.PD + 0.6]);
  let x = steps[0], z = steps[2];
  for (let i = 0; i < 200 && height(x, z) > 0.3; i++) { x += dir[0] * 0.1; z += dir[1] * 0.1; }
  const g = height(x, z);
  return { x, z, yaw: CABIN.yaw, deckY: Math.max(0.5, g + 0.25) };
}
