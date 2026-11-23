# Scenes: game.js

A game is `games/<name>/game.js` exporting `setup(scene, kit)`. It only arranges things; objects are assets in `assets/`. Open it at `/?game=<name>`.

```js
export async function setup(scene, kit) {
  scene.environment({ time: 16.5, clouds: 0.4 });
  const rock = await scene.asset('rock', { seed: 2, size: 1.2 });   // games/<name>/assets/rock.js
  scene.add(rock, { position: [4, 0, -6], rotation: [0, 30, 0], scale: 1.2 });
  scene.player({ position: [0, 8], yaw: 0 });
}
```

## scene API

| Call | What it does |
|---|---|
| `environment(env)` | Merges sky, sun, fog, wind and grading settings (see below). |
| `await asset(name, params)` | Loads and builds `assets/<name>.js`. Cached by name + params. |
| `await build(fn, params)` | Builds an inline asset from `fn(params, kit)`. |
| `add(asset, { position, rotation, scale, static, name, collider })` | Places one copy. `static: false` for things that move (their transform is uploaded every frame). Adds the asset's collider unless `collider: false`. |
| `instances(asset, list, { collider })` | Places many copies cheaply. `list` = `[{ position, rotation, scale }]` (what `kit.scatter` returns). Use this for vegetation, rocks, props in numbers. |
| `await terrain(t, material)` | Adds a terrain from `kit.terrain(...)`. Enables walking on it and water depth. |
| `water({ level, size, center, deep, shallow, clarity, waveScale, waveStrength, foam })` | Water plane. Depth color, transparency and foam come from the terrain heightmap. |
| `player({ position: [x, z], yaw, mode })` | Start point. `mode`: `'walk'` (gravity, collisions) or `'fly'`. |
| `camera({ position, target \| yaw, pitch })` | Sets the camera directly. |
| `system(fn, order)` | Per-frame logic `fn(world, dt, time)`. See gameplay below. |
| `scene.density` | Quality multiplier (0.35 low … 1.5 ultra). Use it only for small decorative scatter (grass, pebbles, flowers). Never for trees, rocks or anything the player can bump into: the world must be the same on every machine. |
| `scene.world` | The ECS world (advanced). |

## Environment

```js
scene.environment({
  time: 16.5,              // hours; sun position follows the day (or sun: { elevation, azimuth } in degrees)
  north: 0,                // rotates the sun path (degrees)
  maxElevation: 62,        // sun height at noon
  haze: 1,                 // Mie scattering: 1 clear, 2 hazy
  clouds: 0.45, cloudSpeed: 4,
  fog: { density: 0.004, heightFalloff: 0.05, height: 0, max: 0.92 },
  wind: { direction: 60, strength: 0.25, gust: 0.4 },
  sky: { ambient: 1.5, reflections: 1 },
  groundAlbedo: 0.22,      // bounce light from the ground
  sunIntensity: 1,
  exposure: 1.2, bloom: 0.06, bloomThreshold: 1.2, saturation: 1.05, contrast: 1.04, warmth: 0.3, vignette: 0.25,
  drawDistance: 3000,
});
```

Golden hour is about `time` 16 to 17.5 with `haze` 1.2 to 1.5 and `warmth` 0.4 to 0.6. Very low sun (time above 17.5) puts hills in shadow; check the foreground.

## Terrain

```js
const height = (x, z) => /* meters */;
const t = kit.terrain({ size: 520, resolution: 320, chunks: 10, height, heightmapResolution: 512,
  color: (x, z, y, normal) => [dirt, rock, sand] });   // layer weights 0..1, grass (layer 0) fills the rest
await scene.terrain(t, { name: 'terrain', layers: [kit.tex('grass'), kit.tex('dirt'), kit.tex('rock'), kit.tex('sand')], layerScales: [3, 2.5, 6, 3] });
```

`t.heightAt(x, z)` and `t.normalAt(x, z)` are available for placement. Keep resolution near 1.5 m per quad; chunks of about 50 m.

## Scatter

```js
const spots = kit.scatter({ area: { x: [-100, 100], z: [-100, 100] } /* or { center: [x, z], radius } */,
  spacing: 6, seed: 3, heightAt: t.heightAt, scale: [0.8, 1.2], tilt: 3, sink: 0.1,
  density: (x, z) => 0..1 });   // probability of keeping each Poisson point
scene.instances(asset, spots);
```

Use a few variants of an asset (different seeds) and split the spots between them, so repetition is not visible. Keep big scatter independent of quality; only grass-like decoration uses `scene.density`.

## Gameplay

Systems run every frame: `scene.system((world, dt, time) => { ... })`. Components are plain objects: `world.create({ transform: { position, rotation, scale }, model: { asset, static: false }, myThing: {...} })`, `world.query('transform', 'myThing')` yields `[id, transform, myThing]`. Moving entities must use `static: false`. Input: `scene.engine.input.down('KeyE')`. The player is `scene.engine.player`, the camera `scene.engine.camera`.

## Performance budget (medium quality, a laptop GPU)

Target 60 fps: GPU under 12 ms. Rough limits: draw calls under 2500, visible triangles under 5 M, grass instances under 40 k near the player (use `maxDistance` on its material). Measure with `motor stats` (tools.md).
