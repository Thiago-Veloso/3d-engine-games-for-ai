// Stress scene world: a 1 km terrain with a lake, tens of thousands of instances (trees, rocks, grass, props) in many
// variants, lamp posts with lights along a road, a wall of plain materials. Counts are fixed (not scaled by quality),
// so every machine and browser measures the same load.
import { tree, rock, grassTuft, crate, barrel, lampPost, tex } from './builders.js';

export const SIZE = 1024;

export function height(kit) {
  const { fbm2, ridged2 } = kit.noise;
  return (x, z) => {
    const hills = fbm2(x * 0.0035, z * 0.0035, { octaves: 5, seed: 11 }) * 38 + ridged2(x * 0.002, z * 0.002, { octaves: 4, seed: 5 }) * 30;
    const lake = Math.max(0, 1 - Math.hypot(x - 150, z + 170) / 140); // a basin ahead and to the right of the start
    const plain = Math.max(0, 1 - Math.hypot(x, z) / 90);               // flatter ground around the start
    return hills * (1 - plain * 0.85) - lake * lake * (3 - 2 * lake) * 40 + 10;
  };
}

export async function addWorld(scene, kit) {
  const h = height(kit);
  const t = kit.terrain({ size: SIZE, resolution: 640, chunks: 16, height: h, heightmapResolution: 512,
    color: (x, z, y, n) => {
      const slope = 1 - n[1];
      return [Math.min(1, Math.max(0, kit.noise.fbm2(x * 0.02, z * 0.02, { seed: 3 }) * 1.5)), Math.min(1, Math.max(0, (slope - 0.18) * 5)), Math.min(1, Math.max(0, (2.5 - y) / 2))];
    } });
  await scene.terrain(t, { name: 'terrain', layers: [tex(kit, 'grass'), tex(kit, 'grass', { color: '#6b5a3a', dry: '#8a7650', dryAmount: 0.8 }), tex(kit, 'rock'), tex(kit, 'plaster', { color: '#c8b48a', grimeAmount: 0.1 })],
    layerScales: [3, 2.5, 6, 3], variation: [0.82, 1.12], antiTiling: 0.35 });
  scene.water({ level: 0, size: SIZE, deep: '#0e2a33', shallow: '#2f6f6a' });

  const dry = (x, z) => h(x, z) > 1.2;
  const area = { x: [-SIZE / 2 + 8, SIZE / 2 - 8], z: [-SIZE / 2 + 8, SIZE / 2 - 8] };
  const counts = {};
  const place = async (name, builder, variants, opts) => {
    const assets = await Promise.all(variants.map((v, i) => scene.build(builder, { variant: i, ...v })));
    const spots = kit.scatter({ heightAt: h, ...opts });
    assets.forEach((a, i) => scene.instances(a, spots.filter((_, k) => k % assets.length === i), { name: name + ' ' + i }));
    counts[name] = spots.length;
  };
  // trees: 4 variants (bark and leaf tints, one autumn), only on dry, moderate slopes
  await place('tree', tree, [
    { seed: 3, height: 9, bark: '#5a4636', leaf: '#4a6b2a', autumn: 0 }, { seed: 8, height: 12, bark: '#4e4034', leaf: '#3f5f26', autumn: 0 },
    { seed: 13, height: 7, bark: '#6a5644', leaf: '#5a7a30', autumn: 0 }, { seed: 21, height: 10, bark: '#5a4a3a', leaf: '#6a6a2a', autumn: 0.6 },
  ], { area, spacing: 7.5, seed: 4, scale: [0.8, 1.25], tilt: 3, sink: 0.1, density: (x, z) => (dry(x, z) && Math.hypot(x, z) > 30 ? 0.55 : 0) });
  await place('rock', rock, [
    { seed: 1, size: 1.2, color: '#77736b', lichen: 0.25 }, { seed: 2, size: 2.2, color: '#6b675e', lichen: 0.4 },
    { seed: 5, size: 0.7, color: '#857f72', lichen: 0.1 }, { seed: 9, size: 3.5, color: '#5f5c56', lichen: 0.3 },
  ], { area, spacing: 9, seed: 7, scale: [0.6, 1.4], tilt: 20, sink: 0.15, density: (x, z) => (Math.hypot(x, z) > 12 ? 0.5 : 0) });
  // grass: one material, many copies; maxDistance keeps far tufts out of the frame
  await place('grass', grassTuft, [{ seed: 1, color: '#4f6b2a' }, { seed: 2, color: '#5a7a30' }],
    { area: { center: [0, 0], radius: 300 }, spacing: 2.2, seed: 9, scale: [0.7, 1.3], density: (x, z) => (dry(x, z) ? 0.9 : 0) });
  await place('prop', crate, [{ size: 1.2, color: '#8a6440' }, { size: 0.8, color: '#6a5040' }, { size: 1.5, color: '#9a7a50' }],
    { area: { center: [0, 0], radius: 400 }, spacing: 14, seed: 12, scale: [0.9, 1.1], density: (x, z) => (dry(x, z) ? 0.4 : 0) });
  await place('barrel', barrel, [{ color: '#a3a7ab', rust: 0.5 }, { color: '#3f6f8f', rust: 0.2 }, { color: '#8f3f2f', rust: 0.3 }],
    { area: { center: [0, 0], radius: 400 }, spacing: 16, seed: 15, scale: [0.9, 1.1], density: (x, z) => (dry(x, z) ? 0.4 : 0) });

  // lamp posts along a road through the start (each brings its own light): 48 lights
  const colors = ['#ffc27a', '#ffd9a0', '#9fc8ff', '#ff9a6a'];
  const lamps = await Promise.all(colors.map((color, i) => scene.build(lampPost, { variant: i, height: 4.5, color })));
  for (let i = 0; i < 48; i++) {
    const z = 140 - i * 6, x = (i % 2 ? 5 : -5) + Math.sin(z * 0.02) * 12;
    scene.add(lamps[i % 4], { position: [x, h(x, z), z], rotation: [0, i % 2 ? 180 : 0, 0] });
  }

  // a wall of plain materials: 64 distinct specs (roughness x metallic x hue)
  for (let i = 0; i < 64; i++) {
    const hue = (i * 47) % 360, rough = 0.1 + (i % 8) * 0.12, metal = Math.floor(i / 8) % 2;
    const ball = await scene.build((p, k) => ({ mesh: k.sphere(0.6, { widthSegments: 32, heightSegments: 20 }), material: { name: 'plain ' + p.i, color: hsl(p.hue), roughness: p.rough, metallic: p.metal } }), { i, hue, rough, metal });
    const x = -24 + (i % 16) * 1.6, z = -18 - Math.floor(i / 16) * 1.6;
    scene.add(ball, { position: [x, h(x, z) + 0.7, z] });
  }
  return { terrain: t, counts };
}

function hsl(hue, sat = 0.55, light = 0.5) {
  const a = sat * Math.min(light, 1 - light);
  const f = (n) => { const k = (n + hue / 30) % 12; return light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  const hex = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
  return '#' + hex(f(0)) + hex(f(8)) + hex(f(4));
}
