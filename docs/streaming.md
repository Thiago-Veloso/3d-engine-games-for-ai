# Large worlds: streaming, regions, floating origin

A world bigger than what fits in memory at once (kilometers of land, a city, a planet surface, a long road) is **streamed**: the ground is a grid of cells, and the cells near the camera are built and placed while the ones left behind are removed. The game says what a cell holds; the engine decides when, builds off the main thread, places within a time budget per frame and frees everything a cell made when it goes. Far from the world's center, a **floating origin** keeps rendering exact.

## Streaming cells

```js
// game.js
import { makeHeight } from './level/land.js';
const height = makeHeight(kit.noise);
const stream = scene.stream({
  cellSize: 256,                          // m
  levels: [384, 1280, 3072],              // level 0 within 384 m (full detail), 1 within 1280, 2 within 3072; or radius: 800 for one level
  hysteresis: 128,                        // a cell unloads (or changes level) only this far past its radius: no flicker at the border
  bounds: { min: [-8192, -8192], max: [8192, 8192] },
  heightAt: height,                       // the game's height function: the walker's fallback, picking, checks
  build: { module: new URL('./level/cells.js', import.meta.url).href, export: 'buildCell' },   // in a worker
  load(cell, data, ctx) {                 // on the main thread, within the budget: place what was built
    ctx.terrain(data.tile, groundMaterial);
    ctx.instances(trees, data.trees, { collider: cell.level === 0, cell: cell.level ? 128 : 64 });
  },
  unload(cell, ctx) {},                   // optional: the engine already removes what ctx made
  builds: 4, budget: 2,                   // worker builds at once; main-thread ms per frame for placing and unloading
});
await stream.whenReady();                 // in setup: the ground under the start exists before the player stands on it
scene.player({ position: [0, 0] });
```

```js
// level/cells.js: pure, runs in a worker; receives the cell, the params and the kit (mesh toolkit, noise, math)
export function buildCell(cell, params, kit) {
  const height = makeHeight(kit.noise);
  const tile = kit.terrain({ size: cell.size, resolution: [128, 32, 8][cell.level], chunks: 1, center: cell.center, height, color, heightmapResolution: 33, skirt: cell.level ? 6 : 2 });
  const trees = cell.level < 2 ? kit.scatter({ area: { x: [cell.x0, cell.x0 + cell.size], z: [cell.z0, cell.z0 + cell.size] }, spacing: cell.level ? 18 : 9, seed: cell.ix * 7919 + cell.iz, heightAt: height }) : [];
  return { tile, trees };
}
```

A **cell** is `{ key, ix, iz, level, size, x0, z0, center }`. Cells within the radius load nearest first, and those ahead of the camera before those behind (`lookAhead`, 0..1). With `levels`, a cell changes level as the camera approaches or leaves; the new version is built and placed before the old one goes, so the ground never opens. Seeds from the cell's coordinates keep every visit identical.

**build** runs the game's function off the main thread when it is `{ module, export, params }` (the function gets `(cell, params, kit)`; kit meshes come back as mesh data, functions are dropped), or on the main thread when it is a function. Without one, `load` gets `data = null`.

**load(cell, data, ctx)** places the cell with `ctx`, the scene's own calls tagged with the cell: `ctx.terrain(tile, material)` (the tile's chunks, an exact heightfield collider and its heightmap for terrain occlusion), `ctx.add`, `ctx.instances`, `ctx.mesh(parts)` (an asset made only for this cell: its GPU meshes are freed with it, and so are its materials and their textures when no other live asset uses an equal spec: per-cell material params cost memory only while the cell is loaded), `ctx.asset(name, params)` (a shared asset: stays), `ctx.light`, `ctx.ambientVolume`, `ctx.create(components)`, `ctx.addCollider`, `ctx.sound`, `ctx.onUnload(fn)`, and `await ctx.frame()` to split a heavy load over frames. Everything it made goes when the cell unloads: entities, colliders, bodies, heightfields, lights, sounds, occluder tiles and, once the cell's batches are rebuilt without them, GPU meshes, materials, texture sets and custom shader pipelines no other asset uses (`window.engine.memory()`: `materials`, `textures`, `textureMB`, `pipelines`).

After a teleport or any jump of the focus, hold the player (and dynamic bodies you care about) until `await stream.whenReady()`: where no cell is loaded there is no ground, only a safety floor 50 m under the lowest tile seen. `whenReady()` resolves at once on a stopped or disabled streamer. A worker build should return arrays it does not keep (a view that owns its whole buffer is transferred; a view into a larger buffer is copied).

The streamer: `stream.whenReady()`, `stream.settled`, `stream.stats`, `stream.summary()`, `stream.stop()`, `stream.enabled`. Debug API: `window.engine.streaming()`, `info().streaming`, `memory()` (GPU meshes, instance buffer, static slots and holes, regions, JS heap).

**Terrain tiles:** `kit.terrain({ ..., center: [x, z], skirt })` builds one tile of a larger land: vertices relative to the center (exact far away), heights and uvs from world coordinates, so neighbours meet; `skirt` hangs a strip from the edges that hides cracks between tiles at different resolutions. The terrain material samples by world position, so its look is continuous across tiles. Bodies and characters only collide where tiles are loaded: keep the level-0 radius well ahead of anything that moves fast on the ground.

**Cost:** each cell is batched as its own region (below); placing a level-0 cell with 650 trees and their colliders takes about 4 ms on an M1, a terrain-only cell well under 1 ms. Building happens in workers (a 128 x 128 tile with scatter: about 50 to 250 ms there, never on the main thread). Draw calls grow with loaded cells: use a larger `cell` on far, sparse instances, and drop detail by level.

## Regions: batching that scales

Static copies are batched by (mesh, material) into culling groups. Copies placed with `region: key` (`scene.add(asset, { region })`, `scene.instances(asset, list, { region })`) are batched apart, per region, so adding or removing a region rebuilds only that region's batches (a few ms at most, spread over frames by `renderer.regionBudgetMs`, default 3), never the whole world. Streamed cells use one region each; a game can use regions for anything it adds or removes as a group at runtime (a building that appears, a level section). `instances(..., { cell })` sets the size of its culling groups (default 24 m): larger groups mean fewer draws for far or sparse copies, coarser culling.

## Floating origin

JavaScript numbers are doubles, so positions, physics, picking and audio are exact anywhere. The GPU works in float32, which rounds positions to 1 mm at 8 km and 16 mm at 200 km: geometry wobbles and shadows shimmer far from the center. The renderer therefore works relative to a **render origin** that follows the camera: when the camera is more than 1024 m from it (any axis), it moves to the camera rounded to 256 m, and every position sent to the GPU (models, lights, particles, probes, water, fog height, shadow cascades) is relative to it, computed in doubles first. Nothing in the game changes: transforms, `scene.physics`, `scene.pick`, sounds and the debug API stay in world coordinates.

`scene.origin()` returns `{ origin, auto }`; `scene.origin({ auto: { threshold, snap } | false, origin: [x, y, z] })` changes it. A move costs a rewrite of the static copies' positions (about 0.5 ms for 25 k copies) and redraws the shadow cascades once.

Shaders see positions relative to the origin; `frame.origin.xyz` (and `renderOrigin()`) gives it, so world = position + origin. Material and particle hooks get world positions (`wpos`, `p`) as before, added for them, which rounds far away like any float32; the engine's own world-aligned tiling (terrain layers, layer world mapping, water waves) folds the origin into one texture period so it stays exact. Particles' `area` field and wind stay put when the origin moves.

## The test scene

`games/bigworld` (engine-owned, like the sandbox and stress): a 16 km land in 256 m cells at three levels, built in workers, with trees and rocks (each near cell's rocks with their own material and texture set). `playtests/stream.js` flies 7 km out and 6 km back at 120 m/s and measures each frame (CPU and GPU one after the other), streaming and batching time and memory (materials and texture MB back where they were before the flight), swaps an entity through six custom-shader assets and releases them, then walks, drops a ball, picks the ground and plays a sound 7 km out, and renders an object 20 km and 200 km away with and without the floating origin.
