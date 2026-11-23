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
| `add(asset, { position, rotation, scale, static, name, collider })` | Places one copy. `static: false` for things that move (their transform is uploaded every frame). Adds the asset's collider(s) unless `collider: false`. Returns the entity id. |
| `colliders(id, name?)` | The live world colliders of an entity placed with `add` (all, or the ones with that name). Set `.enabled = false` to switch one off (an open door). |
| `interactable({ position \| entity, offset, radius, reach, hint, onInteract, name })` | Something the player can use with E or a click. See Interaction below. |
| `instances(asset, list, { collider })` | Places many copies cheaply. `list` = `[{ position, rotation, scale }]` (what `kit.scatter` returns). Use this for vegetation, rocks, props in numbers. |
| `await terrain(t, material)` | Adds a terrain from `kit.terrain(...)`. Enables walking on it and water depth. |
| `water({ level, size, center, deep, shallow, clarity, waveScale, waveStrength, foam })` | Water plane. Depth color, transparency and foam come from the terrain heightmap. |
| `player({ position: [x, z], yaw, mode })` | Start point. `mode`: `'walk'` (gravity, collisions) or `'fly'`. |
| `camera({ position, target \| yaw, pitch })` | Sets the camera directly. |
| `system(fn, order)` | Per-frame logic `fn(world, dt, time)`. See gameplay below. |
| `sound(name, { position \| entity, offset, volume, ... })` | A sound in the scene: ambient loop, or positional source. See Sound below. |
| `footsteps({ surfaces, terrain, stride, volume })` | Footstep sounds by what the player stands on. See Sound below. |
| `scene.audio` | The audio system: `play(name, opts)` one-shots, `volume`, `muted`, `define`, `preload`. |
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

Animate it: `await scene.transition({ fog: { density: 0.02 }, saturation: 0.4, clouds: 0.9 }, 5)` blends any numeric field or color over seconds. `scene.envKeyframes([{ hour: 6, env: {...} }, { hour: 18, env: {...} }])` blends settings over the game clock (add `day` to keys for changes over several days).

Golden hour is about `time` 16 to 17.5 with `haze` 1.2 to 1.5 and `warmth` 0.4 to 0.6. Very low sun (time above 17.5) puts hills in shadow; check the foreground.

Optional sky and sun (space, caves, indoor or abstract games):

```js
scene.environment({ background: '#05060a', sun: false, sky: { ambient: 0.1, reflections: 0.2 }, fog: { density: 0 } });
```

## Post effects (the game's own look)

Applied after tone mapping, in order. Use a preset or write the body of `effect(color, uv)` in WGSL; change `params` any frame:

```js
const fx = scene.engine.renderer.setEffects([
  { name: 'health', preset: 'tint', params: [1, 0.3, 0.3, 0] },            // a = amount: drive it from health
  { name: 'hurt', preset: 'vignette', params: [0.5, 0, 0, 0] },
  { name: 'scan', code: 'let l = 0.92 + 0.08 * sin(uv.y * P.t.z * 1.5); return vec4f(color.rgb * l, 1.0);' },
]);
fx[0].params[3] = 1 - health / 100;   // live update
fx[2].enabled = false;
```

Presets: `tint`, `desaturate`, `vignette`, `wobble`, `pixelate`, `posterize`, `aberration` (params in `engine/render/shaders/effects.js`). In custom code: `color`, `uv`, `sampleSrc(uv)`, `luma(rgb)`, `P.v[0..3]` (your 16 floats), `P.t` (time, width, height). Each effect is one full-screen pass (about 0.2 ms at 1080p on a laptop); keep the list short.

## Cameras and controllers

One controller drives the camera (and, for characters, the character). Pick a built-in, tune any field, or write your own:

```js
scene.player({ position: [0, 5], walkSpeed: 3, runSpeed: 7, jumpSpeed: 6, gravity: 20, eye: 1.6, keys: { jump: 'KeyJ' } }); // first person (default)
scene.controller('fly');
const hero = scene.add(heroAsset, { position: [0, 0, 0], static: false, collider: false });
scene.controller('third-person', { target: hero, distance: 5, height: 1.6, shoulder: 0.5, pitch: -15, speed: 4.5, run: 9, jump: 5.5, fly: false });
scene.controller('top-down', { focus: [0, 0, 0], distance: 60, pitch: -55, yaw: 0, edgePan: 20, bounds: { x: [-200, 200], z: [-200, 200] } });
scene.controller('orbit', { target: [0, 1, 0], distance: 6, autoRotate: 10 });
scene.controller('path', { keys: [{ time: 0, position, target }, { time: 6, position, target }], onEnd: () => scene.controller('first-person') });
scene.controller('none');                                                                 // the game moves scene.engine.camera itself
scene.controller({ update(dt, input, engine) { /* any camera or movement logic */ } });   // fully custom
```

Every option is a field on the returned controller: change it at runtime (zoom limits, speeds, target swap). Input helpers: `input.down(code)`, `input.consumeMouse()`, `engine.wheel.take()`, `engine.pointer` (buttons, x, y, drag `take()`). Mouse-driven controllers (top-down, orbit) keep the cursor visible.

Picking for mouse-driven games: `scene.pick.ground(clientX, clientY)` → `[x, y, z]` on the terrain, `scene.pick.collider(x, y)` → `{ collider, point, distance }`, `scene.pick.ray(x, y)` → `{ origin, dir }`.

Engine debug keys (F fly, H stats, M mute, [ ] time, 1-4 quality) are for development: `scene.debugKeys(false)` turns them off, `scene.debugKeys({ fly: 'KeyV' })` remaps.

## Local lights and interiors

```js
scene.light({ position: [x, y, z], color: '#ffc27a', intensity: 4, range: 7, flicker: 0.15 });        // point (lamp, fire)
scene.light({ type: 'spot', position, direction: [0, -1, 0], angle: 50, softness: 0.3, intensity: 8, range: 6 });
scene.ambientVolume({ center: [x, y, z], size: [w, h, d], ambient: 0.12 });   // inside a house or cave: less sky light
```

`intensity` is the light at 1 m (the sun is about 6). Up to 64 lights are active at once (nearest to the camera win); they do not cast shadows yet, so keep `range` tight to stop light leaking through walls. Assets can bring their own lights (see assets.md). Turn a light off with `scene.world.get(id, 'light').enabled = false`. Every interior needs an ambient volume, or it is lit like the outdoors. At night (sun below the horizon) the outdoors is dark until the night sky lands (roadmap).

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

## Particles

Stateless GPU particles (no per-particle CPU cost). Start from a preset and override any field:

```js
scene.world.create({ particles: { preset: 'snow', count: 3000 } });                         // around the camera
const smoke = scene.world.create({ particles: { preset: 'smoke', position: [x, y, z] } });  // chimney
scene.world.create({ particles: { preset: 'chips', position: hitPoint } });                 // one-shot burst, removes itself
scene.world.get(smoke, 'particles').enabled = false;                                        // turn off; world.destroy(id) removes
```

Presets: `snow`, `rain`, `dust`, `fireflies`, `leaves` (area: follow the camera), `smoke`, `steam`, `fire` (column at `position`), `chips`, `sparks`, `splash` (burst). Fields: `kind` ('area' | 'column' | 'burst'), `position`, `count`, `size`, `life`, `speed`, `spread`, `color`, `opacity`, `gravity`, `extent` (area size), `wind` (how much wind moves them), `emissive` (0 lit, 1 glows), `growth` (size at end of life), `stretch` (streaks, for rain), `wobble`, `upward` (burst direction), `seed`. Area counts scale down at low quality. Pair fire with a `scene.light` (flicker) for light on the surroundings. Cost: `motor profile` shows it under `particles` when you disable them.

## Changing the world at runtime

```js
const trees = scene.instances(treeAsset, spots);                  // entity id
scene.interactableInstances(trees, { hint: 'Chop (E)', offset: [0, 1.2, 0], radius: 0.5, reach: 2.5,
  onInteract: (index) => { scene.removeInstance(trees, index); /* give wood, play a sound... */ } });
scene.removeInstance(trees, index);       // hides one copy, its colliders and its interactable
scene.restoreInstance(trees, index);      // brings it back (regrowth, respawn)
scene.updateInstance(trees, index, { rotation: [85, 0, 0] });     // move, tilt or scale one copy
```

Each change rebuilds the static batches once (a few ms); fine for player actions, not for every frame.

State changes of one placed object (roof mended, woodpile filling up, stove lit): `await scene.setAsset(entity, 'woodpile', { logs: 8 })` (or pass a built asset). Its model, colliders and lights are replaced. Things that move every frame should be `add(..., { static: false })` models instead.

## Gameplay

Systems run every frame: `scene.system((world, dt, time) => { ... })`. Components are plain objects: `world.create({ transform: { position, rotation, scale }, model: { asset, static: false }, myThing: {...} })`, `world.query('transform', 'myThing')` yields `[id, transform, myThing]`. Moving entities must use `static: false`. Input: `scene.engine.input.down('KeyE')`. The player is `scene.engine.player`, the camera `scene.engine.camera`.

## Walking and interaction

The player (walk mode) stands on the terrain and on the top of `walkable` colliders (assets.md, Colliders), walks up rises of up to 0.35 m (`scene.engine.player.stepHeight`), sticks to stairs going down, falls off edges and is blocked by every other collider. Add placed assets before `scene.player()` or after: the start is re-settled on the highest floor once `setup` returns. `scene.engine.player.ground` is the collider the player stands on (null on terrain); `scene.footsteps` (Sound below) uses its `surface`.

Interaction: each frame, in walk mode, the engine picks the interactable the camera looks at (the view ray passes within `radius` of its point), within `reach` meters of the eye and not hidden behind a box collider. It shows that item's `hint` under the screen center and calls `onInteract(item, engine)` when the player presses E or clicks (while the mouse is captured). The hint is a page overlay, so it does not appear in `motor shot` images; check it with `window.engine.interaction()`.

```js
const cabin = await scene.asset('cabin');
const id = scene.add(cabin, { position: [40, h, -12], rotation: [0, 200, 0] });
const door = await scene.asset('cabin-door');
const doorId = scene.add(door, { position: [...], rotation: [0, 200, 0], static: false });   // moves: static false
const [doorCol] = scene.colliders(id, 'door');
let open = false;
scene.interactable({
  entity: doorId, offset: [0.45, 1.0, 0],   // point in the door's local space (follows its transform; yaw and uniform scale)
  radius: 0.5, reach: 2.2, hint: 'E  Open', name: 'cabin-door',
  onInteract: (it) => {
    open = !open;
    it.hint = open ? 'E  Close' : 'E  Open';
    doorCol.enabled = !open;                  // doorway passable while open
    // animate the door's transform.rotation in a system
  },
});
```

Returned item: change `hint`, `enabled`, `reach`, `radius`, `position` at any time; `remove()` unregisters it. The key is `scene.engine.interaction.key` (default `'KeyE'`; in fly mode E still moves up and nothing is focused).

## Sound

All sounds are procedural recipes (no files): the engine synthesizes them once into buffers, like texture recipes. Sound starts on the player's first click or key press (browsers block it before); until then nothing is created, so headless renders and the CLI are silent and free of warnings. `M` mutes, `?mute=1` starts muted.

```js
scene.sound('wind-trees', { volume: 0.4 });                                   // ambient loop: no position, stereo, everywhere
scene.sound('lake-lapping', { position: [30, 0.2, -8], refDistance: 3, maxDistance: 35 });   // positional loop
const creak = scene.sound('door-creak-open', { entity: doorId, offset: [0.4, 1, 0] });       // follows the door
creak.play();                                                                // in onInteract (restarts if playing)
scene.audio.play('door-creak-close', { entity: doorId, offset: [0.4, 1, 0] });              // fire-and-forget one-shot
scene.footsteps({ surfaces: { wood: 'step-wood' }, terrain: 'step-grass' });  // colliders with surface: 'wood' sound like wood
scene.audio.volume = 0.8;                                                     // master volume 0..1
```

Options of `sound` and `audio.play`: `volume` (0..1), `rate` (playback speed, also pitch), `loop` (default: the recipe's), `playing` (loops default true), `position` or `entity` + `offset` (local space; follows its transform) to make it positional, `refDistance` (full volume within, default 2 m), `maxDistance` (silent beyond, default 40 m; loops farther away stop and resume in step), `rolloff` (1 = inverse distance), `params` (recipe params, e.g. `{ seed: 3, variant: 1 }`). The handle has `play()`, `stop(fade)`, `remove()` and live fields `volume`, `rate`, `position`, `playing`; read `distance` and `level`. Positional sounds fade with distance and pan with the camera's direction (soft stereo, a little quieter behind).

Built-in recipes (params in parentheses; every recipe also takes `seed`, `variant`, `stereo`):

| Recipe | Kind | Sound |
|---|---|---|
| `lake-lapping` | loop 12 s | small waves on a shore, low water bed, bubbles (`activity`, `bed`, `bubbles`) |
| `wind-trees` | loop 16 s | gusting wind with leaf rustle (`gusts`, `leaves`) |
| `birds` | loop 20 s | sparse chirps, trills and two-note whistles (`density`) |
| `door-creak-open` | 1.7 s | latch click, then a wooden hinge creak (`seconds`, `pitch`) |
| `door-creak-close` | 1.35 s | short creak, thump on the frame, latch click (`seconds`, `pitch`) |
| `step-wood` | 0.35 s | heel and toe on hollow boards (`pitch`; `variant` 0..3 for takes) |
| `step-grass` | 0.32 s | soft crunch and rustle (`pitch`, `variant`) |
| `step-dirt`, `step-stone`, `step-snow` | 0.12-0.28 s | footsteps on other surfaces (`pitch`, `variant`) |
| `hit-wood`, `hit-stone`, `hit-metal` | 0.25-0.9 s | impacts: axe on a trunk, pickaxe on rock, sword on armor (`pitch`, `hardness`) |
| `thud` | 0.8 s | heavy fall: a tree hitting the ground, a body, a crate (`pitch`, `weight`) |
| `whoosh` | 0.35 s | swing, throw, dash (`pitch`, `seconds`) |
| `pickup`, `ui-click`, `ui-confirm` | 0.05-0.3 s | item collected, interface click, confirm (`pitch`) |
| `fire-crackle` | loop 8 s | fireplace or campfire (`pops`) |
| `rain` | loop 10 s | rain with droplets (`intensity`) |
| `splash` | 0.9 s | something falling into water (`size`) |

Footsteps: `scene.footsteps({ surfaces: { wood: 'step-wood', stone: 'step-wood' }, terrain: 'step-grass', other: 'step-wood', stride: 1.8, volume: 0.35 })`. A step plays every `stride` meters walked on the ground (1.35x when running) and on landing; the recipe comes from the `surface` (or `name`) of the collider the player stands on (assets.md, Colliders), `terrain` on the ground, `other` on colliders with no match. `sound: (ground, x, z) => name` decides it yourself. Takes rotate through `variant` 0..3 with a slight pitch change. `scene.footsteps(false)` turns them off.

Custom recipe (runs on the main thread; built-ins render in a worker):

```js
scene.audio.define('bell', { level: { peak: 0.7 }, defaults: { pitch: 1 }, render(p, rng, dsp) {
  const out = new Float32Array(dsp.sec(2));                       // dsp: SR, sec, biquad, white, pink, brown, slow, tone, bubble, loopify
  for (let i = 0; i < out.length; i++) out[i] = Math.sin(2 * Math.PI * 660 * p.pitch * i / dsp.SR) * Math.exp(-i / dsp.sec(0.5));
  return out;                                                      // loops: { loop: true } and return dsp.loopify(buf, n, x)
} });
```

`scene.audio.preload('door-creak-close')` renders a one-shot ahead of its first play (built-ins and footsteps used by the scene are preloaded automatically when sound starts). Check audio headless with the debug API (tools.md): `audio()`, `audioInspect()`, `audioMeasure()`.

## Performance budget (medium quality, a laptop GPU)

Target 60 fps: GPU under 12 ms. Rough limits: draw calls under 2500, visible triangles under 5 M, grass instances under 40 k near the player (use `maxDistance` on its material). Measure with `motor stats` (tools.md).
