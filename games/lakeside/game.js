// Lakeside: a clearing by a lake at golden hour. This file only arranges the scene; every object is an asset in assets/.
const WATER = 0;
const LAKE = { x: 0, z: -40, r: 38 };

/** Ground height: gentle hills, a lake basin and a ridge of mountains far away. */
function makeHeight(kit) {
  const { fbm2, ridged2 } = kit.noise;
  return (x, z) => {
    const hills = fbm2(x * 0.012, z * 0.012, { octaves: 5, seed: 3 }) * 6 + fbm2(x * 0.05, z * 0.05, { octaves: 3, seed: 8 }) * 0.8;
    const dl = Math.hypot((x - LAKE.x) * 1.0, (z - LAKE.z) * 1.25) + fbm2(x * 0.03, z * 0.03, { seed: 5 }) * 10;
    const basin = kit.math.smoothstep(LAKE.r + 22, LAKE.r - 8, dl);
    const far = kit.math.smoothstep(120, 210, Math.hypot(x, z + 40));
    const mountains = ridged2(x * 0.006, z * 0.006, { octaves: 6, seed: 11 }) * 70 * far;
    return 2.5 + hills * (1 - basin * 0.85) - basin * 6.5 + mountains;
  };
}

export async function setup(scene, kit) {
  scene.environment({
    time: 16.3, north: -25, clouds: 0.38, haze: 1.3,
    fog: { density: 0.006, heightFalloff: 0.045, height: 0 },
    wind: { direction: 40, strength: 0.25, gust: 0.5 },
    exposure: 1.25, bloom: 0.07, warmth: 0.5,
  });

  // terrain: vertex color r = dirt, g = rock, b = sand (grass fills the rest)
  const height = makeHeight(kit);
  const { fbm2 } = kit.noise;
  const t = kit.terrain({
    size: 520, resolution: 320, chunks: 10, height, heightmapResolution: 512,
    color: (x, z, y, n) => {
      const sand = kit.math.smoothstep(1.3, 0.2, y) * (y > -3 ? 1 : 0.6);
      const rock = kit.math.smoothstep(0.86, 0.7, n[1]);
      const dirt = kit.math.smoothstep(0.25, 0.6, fbm2(x * 0.04, z * 0.04, { seed: 21 }) * 0.5 + 0.5) * 0.7 * (1 - sand);
      return [dirt * (1 - rock), rock, sand * (1 - rock)];
    },
  });
  await scene.terrain(t, {
    name: 'terrain',
    layers: [kit.tex('grass', { color: '#55702c', dryAmount: 0.4 }), kit.tex('dirt'), kit.tex('rock'), kit.tex('sand', { color: '#b8a07c' })],
    layerScales: [3, 2.5, 6, 3], roughness: 1, normalScale: 1,
  });
  scene.water({ level: WATER, size: 1200, center: [0, -40], deep: '#0b2730', shallow: '#3f7a6e', clarity: 1.4, waveStrength: 0.3, foam: 0.3 });

  const onLand = (x, z, min = 0.8) => height(x, z) > min;
  const slope = (x, z) => t.normalAt(x, z)[1];

  // trees: a few variants of each kind, placed by density bands around the lake
  const variants = await Promise.all([
    scene.asset('tree', { seed: 1, type: 'broadleaf', height: 9 }), scene.asset('tree', { seed: 2, type: 'broadleaf', height: 11 }),
    scene.asset('tree', { seed: 3, type: 'broadleaf', height: 7.5, autumn: 0.25 }),
    scene.asset('tree', { seed: 4, type: 'conifer', height: 13 }), scene.asset('tree', { seed: 5, type: 'conifer', height: 16 }),
  ]);
  const treeSpots = kit.scatter({
    area: { x: [-190, 190], z: [-220, 140] }, spacing: 7, seed: 7, heightAt: height, scale: [0.8, 1.25], tilt: 3, sink: 0.2,
    density: (x, z) => {
      if (!onLand(x, z, 1.2) || slope(x, z) < 0.8) return 0;
      const forest = fbm2(x * 0.015, z * 0.015, { seed: 31 }) * 0.5 + 0.5;
      const clearing = kit.math.smoothstep(14, 30, Math.hypot(x - 8, z - 12)); // keep the start area open
      return kit.math.smoothstep(0.35, 0.6, forest) * clearing; // never scale big things by quality: the world must be the same on every machine
    },
  });
  variants.forEach((v, i) => scene.instances(v, treeSpots.filter((_, k) => k % variants.length === i)));

  // rocks along the shore and scattered in the grass
  const rocks = await Promise.all([1, 2, 3, 4].map((seed) => scene.asset('rock', { seed, size: 0.6 + seed * 0.25 })));
  const rockSpots = kit.scatter({
    area: { x: [-120, 120], z: [-140, 60] }, spacing: 6, seed: 9, heightAt: height, scale: [0.4, 1.4], tilt: 15,
    density: (x, z) => { const y = height(x, z); return (y > -0.6 && y < 1.6 ? 0.55 : 0.06) * (slope(x, z) > 0.7 ? 1 : 0.3); },
  });
  rocks.forEach((r, i) => scene.instances(r, rockSpots.filter((_, k) => k % rocks.length === i)));

  // grass near the player area
  const grass = await Promise.all([1, 2].map((seed) => scene.asset('grass', { seed })));
  const grassSpots = kit.scatter({
    area: { center: [5, 0], radius: 85 }, spacing: 0.6, seed: 4, heightAt: height, scale: [0.7, 1.4],
    density: (x, z) => { const y = height(x, z); if (y < 0.9) return 0; return (0.55 + 0.45 * (fbm2(x * 0.08, z * 0.08, { seed: 2 }) * 0.5 + 0.5)) * Math.min(1, scene.density); },
  });
  grass.forEach((g, i) => scene.instances(g, grassSpots.filter((_, k) => k % grass.length === i), { collider: false }));

  scene.player({ position: [6, 14], yaw: 5 });
}
