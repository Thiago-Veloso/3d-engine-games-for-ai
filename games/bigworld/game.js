// Bigworld: the engine's large-world test scene (not a game), engine-owned like the sandbox and stress. A 16 km land
// streamed in 256 m cells around the camera at three levels of detail (terrain tiles built in workers, trees and rocks
// with colliders near), with the floating origin following the camera, so walking, flying, picking, physics, audio and
// particles can be checked kilometers from the center. Each near cell's rocks have their own stone (a material and a
// texture set made for that cell), so per-cell materials come and go with the cells. playtests/stream.js flies and walks
// it and measures hitches and memory.
import { makeHeight, HALF } from './land.js';

const solid = (kit, color, rough = 0.85, noise = 0.12) => kit.tex('solid', { color, rough, noise });

export async function setup(scene, kit) {
  scene.environment({ time: 15.5, clouds: 0.35, haze: 1.3, fog: { density: 0.00035, heightFalloff: 0.0025, height: 0 }, drawDistance: 6000 });
  const height = makeHeight(kit.noise);
  const terrainMat = { name: 'land', layers: [solid(kit, '#55703a'), solid(kit, '#7a6648'), solid(kit, '#77736d', 0.75, 0.25), solid(kit, '#e8ecef', 0.5, 0.05)], layerScales: [4, 3, 6, 5], variation: [0.85, 1.1], variationScale: 140 };
  const tree = await scene.build((p, k) => {
    const trunk = k.cylinder(0.22, 4, { segments: 7 }).translate(0, 2, 0);
    const crown = k.cone(2.2, 5.5, { segments: 9 }).translate(0, 6, 0).merge(k.cone(1.6, 4, { segments: 9 }).translate(0, 8.2, 0));
    return { parts: [{ mesh: trunk, material: { name: 'bark', color: '#5b4632', roughness: 0.9 } }, { mesh: crown, material: { name: 'needles', color: '#2f5a2c', roughness: 0.8 } }],
      collider: { type: 'cylinder', radius: 0.3, height: 6 } };
  });
  const rock = await scene.build((p, k) => ({ mesh: k.icosphere(1.2, 2).scale(1.4, 0.8, 1.1), material: { name: 'stone', color: '#7d7a74', roughness: 0.8 }, collider: { type: 'box', size: [2.6, 1.2, 2.2] } }));
  const rockData = kit.icosphere(1.2, 2).scale(1.4, 0.8, 1.1).toData();
  // a cell's own stone: tint and grain from the cell's seed (a material and a small texture set per near cell, freed with it)
  const cellRock = (ctx, seed) => {
    const t = ((seed >>> 0) % 997) / 997, c = (a, b) => Math.round(a + (b - a) * t).toString(16).padStart(2, '0');
    const material = { name: 'stone ' + ctx.cell.key, color: '#' + c(0x74, 0x8c) + c(0x72, 0x7e) + c(0x6e, 0x6a), roughness: 0.8, lod: false, textureSize: 128,
      texture: kit.tex('solid', { color: '#ffffff', rough: 0.85, noise: 0.3 }, { seed: (seed >>> 0) % 100000 }) };
    return ctx.mesh({ parts: [{ data: rockData, material }], collider: { type: 'box', size: [2.6, 1.2, 2.2] }, name: 'rock ' + ctx.cell.key });
  };
  const stream = scene.stream({
    name: 'land', cellSize: 256, levels: [384, 1280, 3072], hysteresis: 128, builds: 4,
    bounds: { min: [-HALF, -HALF], max: [HALF, HALF] }, heightAt: height,
    build: { module: new URL('./cells.js', import.meta.url).href, export: 'buildCell' },
    load(cell, data, ctx) {
      ctx.terrain(data.tile, terrainMat);
      if (data.trees.length) ctx.instances(tree, data.trees, { collider: cell.level === 0, cell: cell.level ? 128 : 64, name: 'trees' });
      if (data.rocks.length) ctx.instances(cellRock(ctx, data.seed), data.rocks, { cell: 64, name: 'rocks' });
    },
  });
  scene.engine.bigworld = { stream, height, tree, rock }; // for the playtests
  scene.camera({ position: [0, height(0, 0) + 1.7, 0] });
  await stream.whenReady(); // the ground under the start exists before the walker stands on it
  scene.player({ position: [0, 0], yaw: 0 });
}
