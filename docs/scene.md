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

Options are checked: an unknown key in `environment`, `transition`, `envKeyframes`, `add`, `instances` (and its first copies), `light` or a material spec is ignored with a warning that names the closest known key (`unknown key "colour" in material "walls" (did you mean "color"?)`). Warnings show in the console, in `window.engine.info().warnings` and in every CLI command's output.

| Call | What it does |
|---|---|
| `environment(env)` | Merges sky, sun, fog, wind and grading settings (see below). |
| `await asset(name, params)` | Loads and builds `assets/<name>.js`, or imports a model when the name is a `.glb` / `.gltf` path (`'media/hero.glb'`, import.md). Cached by name + params. |
| `await build(fn, params)` | Builds an inline asset from `fn(params, kit)`. `fn.runtime = true` keeps it building on the player's machine in a game build ([build.md](build.md)). |
| `await data(fn, params)` | Plain data (numbers, arrays, objects, typed arrays) from `fn(params, kit)`, computed once per function and params. A game build records it and ships the result, so heavy work in `game.js` (a heightfield from noise, a scatter) does not run on the player's machine ([build.md](build.md)). |
| `releaseAsset(asset)` | Frees an asset the game no longer places (a state swapped out with `setAsset`, a variant made for one moment): its meshes, and its materials, textures and custom shader pipelines when no other asset uses an equal spec, once nothing draws them. It leaves the asset cache (asking again builds it again). Never release an asset something still places. |
| `add(asset, { position, rotation, scale, static, name, collider, body })` | Places one copy. `scale` is a number or `[x, y, z]` (non-uniform scale lights and triplanar-textures correctly). `static: false` for things that move (their transform is uploaded every frame). Adds the asset's collider(s) unless `collider: false`. `body: 'dynamic'` (or `'kinematic'`, or `{ type, mass, ... }`) makes it a rigid body from its colliders (physics.md). Returns the entity id. `scene.world.destroy(id)` removes it with its colliders, body and the lights its asset declared. |
| `colliders(id, name?)` | The live world colliders of an entity placed with `add` (all, or the ones with that name). Set `.enabled = false` to switch one off (an open door). |
| `addCollider(c, transform, owner?)` / `removeCollider(recs)` | A collider not tied to an asset (an invisible wall, a ramp hull, a mesh floor); with `owner` (an entity id) it goes away when that entity is destroyed. Returns the live colliders. After moving a box or cylinder record (`x`, `z`, extents), call `scene.engine.colliders.update(rec)`. Triggers and everything else about collision: physics.md. |
| `instances(asset, list, { collider, region, cell })` | Places many copies cheaply. `list` = `[{ position, rotation, scale }]` (what `kit.scatter` returns). Use this for vegetation, rocks, props in numbers. `region` and `cell`: streaming.md. |
| `stream(opts)` | Streams a large world in cells around the camera (streaming.md). `add` and `instances` take `region` to batch a group apart; `origin()` reads or sets the floating origin. |
| `await terrain(t, material)` | Adds a terrain from `kit.terrain(...)`: its chunks, an exact collision heightfield (replacing the default ground plane at y = 0), water depth. |
| `grass(opts)` | GPU grass around the camera on terrain and `ground: true` materials: kinds, clumps, density and blade WGSL hooks, masks, wind, benders, far tint (rendering.md, Grass). Returns a handle (`set`, `remove`, `enabled`, `benders`, `stats`). |
| `decal(opts)` | A projected decal box on any opaque surface: the game's texture recipe, albedo, normal, roughness (rendering.md, Decals). Returns `{ set, remove }`. |
| `impostor(asset, opts)` | Far static copies of the asset drawn as an octahedral impostor baked from it, crossfaded (rendering.md, Impostors). |
| `water({ level, size, center, deep, shallow, clarity, waveScale, waveStrength, foam })` | Water plane. Depth color, transparency and foam come from the terrain heightmap. |
| `player({ position: [x, z], yaw, mode })` | Start point. `mode`: `'walk'` (a capsule character controller: gravity, steps, slopes, collisions) or `'fly'`. |
| `scene.physics` | The collision and physics world: queries (ray, shape cast, overlap), rigid bodies, joints, triggers, layers, character controllers. See physics.md. |
| `camera({ position, target \| yaw, pitch, roll, fov, near, far, projection, orthoSize, viewport, clip })` | Sets the camera directly (angles in degrees). See Cameras, views and render targets. |
| `volumetric(opts)` | Volumetric fog and light: a froxel medium lit by the sun, sky and every local light with shadows, density and color from the game's WGSL hook. See rendering.md, Volumetric fog and light. |
| `view(opts)` | Another camera that renders the scene into a texture (monitors, mirrors, portraits, minimaps) or into part of the screen (split screen, a minimap overlay), each with its own quality. See Cameras, views and render targets. |
| `system(fn, order, { group \| fixed })` | Per-frame logic `fn(world, dt, time)` with the `dt` of its time group, or a fixed tick `fn(world, h, tick)`. Returns a function that removes it. See gameplay.md. |
| `time` | The clock: `scale`, `paused`, `group(name, scale)`, `hitstop`, `slow`, `fixed(rate)`, `step`, `now`, `tick`. See gameplay.md, Time and state. |
| `load(src, opts)`, `level(src, opts)`, `switchLevel(from, to)`, `unload(level)`, `levels`, `persist(id)`, `store` | Levels: modules loaded in the background with progress, unloaded with everything they made. See gameplay.md, Levels. |
| `snapshot(opts)`, `restore(snap)`, `state` | Save and bring back the world, physics, animation, clock and the game's registered state; `state.serialize` / `deserialize` for save files. See gameplay.md, Time and state. |
| `animate(entity, props, opts)` | Tweens and keyframes on any component property. See animation.md. |
| `controller(name \| object)` | Who drives the camera: `'first-person'`, `'fly'`, `'none'` or the game's own object. See Cameras below. |
| `sound(name, { position \| entity, offset, volume, ... })` | A sound in the scene: ambient loop, or positional source. See Sound below. |
| `scene.audio` | The audio system: `define(name, recipe)`, `await load(name, path, opts)` (a sound file, import.md), `play(name, opts)` one-shots, `volume`, `muted`, `preload`. |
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
  fog: { density: 0.004, heightFalloff: 0.05, height: 0, max: 0.92 },   // max: the most the fog covers; above 254/255 it can hide fully, then it also covers the sky and what it hides is not drawn (rendering.md, Fog culling)
  wind: { direction: 60, strength: 0.25, gust: 0.4 },
  sky: { ambient: 1.5, reflections: 1 },
  groundAlbedo: 0.22,      // bounce light from the ground
  sunIntensity: 1,
  exposure: 1.2, bloom: 0.06, bloomThreshold: 1.2, bloomRadius: 0.6,   // exposure: a fixed exposure (unset: auto exposure, below); bloomRadius: how much each wider bloom level adds (1 flat and wide, lower a tighter glare)
  nightVision: 1,          // the eye at night, in the tone map (below); 0 off
  saturation: 1, contrast: 1, warmth: 0, vignette: 0,   // grading: neutral by default; the look is the game's choice; contrast is a power about mid grey (0.18), so it never clips the darks
  toe: 0.45,               // the tone map's slope just above black: ACES alone crushes everything under about 0.004 to black; this keeps moonlit ground and shadow detail (0 is plain ACES)
  drawDistance: 3000,
});
```

Each call changes only what it names: nested settings merge (`scene.environment({ sky: { reflections: 0.5 } })` keeps `sky.ambient`), and `null` removes a setting so it returns to its default (`{ sky: null, exposure: null }`). `scene.environment(env, { replace: true })` sets the whole environment: every setting not in `env` returns to its default (going from a night setup back to a saved day one leaves nothing of the night behind).

Animate it: `await scene.transition({ fog: { density: 0.02 }, saturation: 0.4, clouds: 0.9 }, 5)` blends any numeric field or color over seconds. `scene.envKeyframes([{ hour: 6, env: {...} }, { hour: 18, env: {...} }])` blends settings over `env.time` (the hour; add `day` to keys and set `env.day` for changes over several days). A game's own clock moves the day by setting `env.time` (and `env.day`).

### Sky tools (the game decides the look)

The engine gives a physically based atmosphere and tools; every value below is the game's, and the defaults are only Earth's clear air so a game that sets nothing still sees a sky.

```js
scene.environment({
  atmosphere: { planetRadius: 6360e3, height: 100e3,              // m: the planet and the thickness of its air
    rayleigh: [5.8e-6, 13.5e-6, 33.1e-6], rayleighHeight: 8000,      // small-particle scattering per m (rgb: the sky's color) and scale height
    mie: 21e-6, mieHeight: 1200, mieAnisotropy: 0.76, mieExtinction: 1.1, // haze (number or rgb; `haze` multiplies it), forward scattering, extinction / scattering
    absorption: [2.0e-6, 1.881e-6, 0.085e-6], absorptionHeight: 25000, absorptionWidth: 15000 }, // an absorbing layer (Earth: ozone, the blue of twilight)
  sky: { intensity: 1, ambient: 1.5, reflections: 1 },             // intensity scales the whole atmosphere
  sunDisk: { size: 1.15, edge: 0.37, intensity: 1 },               // degrees across, soft fraction of the radius, brightness; false: no disk
  directional: [{ elevation: 30, azimuth: 120, color: '#c8d4ff', intensity: 0.02, // more directional lights (up to 3): moons, a second sun
    atmosphere: true, shadow: true, disk: { size: 0.5, edge: 0.1, intensity: 1 } }], // scatter in the air, cascaded shadows (2 lights at most), their own disk
  cloud: { height: 1800, scale: 0.00035, opacity: 0.95, skyLight: 0.36, color: '#ffffff', silver: 0.25, thickness: 16, pattern: 1 }, // the layer's light and the sun's shadow under it: rendering.md, Sky light under clouds
  fog: { color: '#20303a' },                                       // the fog's own color instead of the sky's
});
scene.engine.renderer.setSky({ functions: '...', code: 'col += ...;', clouds: '...', after: '...', params: [/* up to 64 floats */] });
```

The atmosphere is computed from these (transmittance and multiple-scattering tables, Hillaire 2020; ray marched per direction into the sky texture), so the sun's color, the sky's colors below the horizon (blue hour, the Earth's shadow, the Belt of Venus) and the ambient light follow from the air the game sets: another planet's air gives another dusk. The sun follows `time` all the way below the horizon (no clamp); at fixed exposure twilight goes dark as fast as it does outside: the light under a clear sky falls about six times every 2 degrees of sun below the horizon, like Earth's, and keeps its colors down to astronomical night (sun at -18), since every light is stored pre-exposed (Exposure below). Raise `exposure` with the dusk (or use auto exposure) and the blue hour, the last glow toward the set sun and the ground under it read at any depth; past about -18 the air gives nearly nothing and the night's light is the game's (stars, moon, airglow through the sky hook and a `directional` moon). A `directional` light's `intensity` is its light above the air (the sun is about 6.6); with `atmosphere: true` it scatters in the sky (a moonlit sky) and reddens near the horizon. Shadow cascades keep the direction they were rendered with and refresh on their usual interval, so a light that moves slowly (a running day cycle) costs no more than a still one; only a turn of more than half a degree re-renders a cascade at once, and the sky is re-rendered only when a light turned about 0.03 degrees.

**Sky hook** (`renderer.setSky`, null removes it): WGSL run in the sky draw (main view, water reflection, probes), in the same light units as everything else (the engine applies the exposure after it): `code` changes `col` in view direction `V` before the clouds (stars, moons, aurora), `clouds` replaces the engine's cloud layer, `after` runs last (grade or replace the whole sky), `functions` at module scope. In scope: `V`, `px` (angular size of a pixel), `t` (seconds), `sky.user[0..15]` (the params as vec4s; change `hook.params` any frame), `skyTransmittance(V)` (light from beyond the air reaching the camera), `skyDisk(V, D, cosOuter, cosInner)`, `clouds(V, col)`, `skyRadiance(V, lod)`, `frame.sunDir`, `frame.sunColor`, `frame.dirs[i]` (`dir`, `color`), `frame.exposure.x` (the exposure in use, for a disk the game wants to look adapted to, as an eye sees the moon's seas). Stars and moons are the game's content, drawn here.

Two more fields let the game's sky light the world. `glow` is WGSL run when the sky texture is rendered (256x128, the same texture the ambient light, reflections, fog and water read): it adds `col` (light units) for direction `dir`, with `user[0..15]` from `glowParams` (64 floats, its own, since changing them re-renders the texture), `glowFunctions` at module scope and `viewTransmittance(dir)` (the air between the camera and space) in scope; airglow, a Milky Way, the average of the stars, an aurora's light all belong here, and the ground under a moonless sky is then lit by them. `update({ env, sunDir, time, hook })` is called before every frame is set up, paused renders and sweeps included: write `params` and `glowParams` there, or move a `directional` moon in `env`. `games/sandbox/night-sky.js` is a complete night made this way: stars by magnitude with twinkle and extinction, turning with the hour about the celestial pole; a moon with phase (Lommel-Seeliger shading lit from the real sun), seas, earthshine, its own light as a shadowed `directional` with `atmosphere: true` (so the moonlit sky turns blue around it) at the physical brightness for its phase; airglow and a Milky Way with a dust lane in `glow`. With `autoExposure: true` (its default compensation curve) it reads as night at any hour.

**Exposure.** A scene that sets neither `exposure` nor `autoExposure` gets auto exposure with its defaults (below): any hour, indoors or out, a lamp on or off, reads without tuning. `exposure` is a fixed exposure that multiplies the scene's light before the tone map (1.2 is a sunlit day) and turns auto exposure off unless `autoExposure` is also set. The renderer stores every light pre-exposed (multiplied by the exposure as it is rendered, the way large engines do), so the 16-bit color buffers hold any scene at its exposure: noon at 1.2 and a moonlit night at 10^5 both keep their precision, and a value 16 stops darker than daylight is not lost before the exposure lifts it. `bloomThreshold` is in the exposed image's units (what is brighter than about white after the exposure blooms). A game's WGSL keeps working in light units: material `color` hooks, the sky hook and custom shading run before the exposure; only code that samples the HDR buffers themselves (the scene color, a reflection) reads exposed values (`unexposed(c)` converts back, `exposed(c)` forward; `frame.exposure.x` is the exposure in use).

**Auto exposure** (the default when the scene sets no `exposure`; `autoExposure: false` or `{ enabled: false }` gives the fixed `exposure`, 1.2 unless set):

```js
scene.environment({ autoExposure: {
  min: -30, max: 16,          // bounds of the metered EV (log2 of the scene's luminance in the engine's light units: sunlit noon about 0, a clear night under -25)
  key: 1.3,                   // exposure = key / metered luminance, before compensation (1.3 gives about 1.2 at a sunlit noon)
  compensation: [[-6, 0], [-12, -1.5], [-16, -3.5], [-20, -3], [-26, -4.5], [-32, -6]],  // stops added, as a number or a curve over the metered EV; the default keeps dark scenes dark (a lamp-lit street about -3.5, moonlight -3, starlight -4.5); 0 normalizes every scene like a camera
  speedUp: 3, speedDown: 1,   // adaptation rates per second (log space) when the scene gets brighter / darker; a paused render adapts at once
  low: 0.85, high: 0.99,      // the part of the histogram averaged: the brightest pixels meter, so a lamp's pool or a lit window decides, not the black around it
  metering: { center: [0.5, 0.5], radius: 0.35, weight: 0 },  // center weighting: 0 the whole frame alike, 1 a Gaussian spot (radius in screen heights)
  highlights: 4, highlightPercentile: 0.999,  // the brightest 0.1% may sit at most 4 stops over white: a lit grove seen across a dark field holds the exposure back, as glare holds back the eye's adaptation
  meter: (h) => h.average,    // optional: the game's own meter from the histogram { bins, minLog, maxLog, binSize, average }; returns an EV
} });
```

Each frame a compute pass builds a 128-bin histogram of log luminance (-40 to +16 EV, 320 samples across, weighted by the metering spot) from the image before the tone map, and reads it back a few frames later (no stall); the exposure eases toward the target. `autoExposure: true` uses the defaults (also with a fixed `exposure` set, which is then only the starting value), `false` or `{ enabled: false }` turns it off, `null` returns to the default (auto unless `exposure` is set). The first frame starts from `exposure` (1.2 unless set). `renderer.resetExposure()` makes the next measurement apply at once (a cut, a teleport). Lights keep their physical ratios at any exposure: a lamp of `intensity` 0.05 (about a street lamp: the sun is about 6.6) lights its pool at night and is lost in daylight, the way it is outside, and bright emissives bloom from the exposed image. Lights tuned for daylight visibility (intensity 4 or more) are blinding once a night exposure lifts the scene 15 stops; give lamps and emissives their real brightness and let the exposure do the rest. `engine.exposure()` reports the meter.

**Light units and night vision.** The engine's light unit is about 15000 cd/m2 of radiance (and 15000 lux of illuminance: the sun's 6.6 is about 100 000 lux), so absolute brightness has a meaning after exposure. The tone map uses it for `nightVision` (a number for the strength, or `{ strength: 1, halfLuminance: 0.45, tint: [0.89, 1, 1.31], purkinje: 0.3 }`): each pixel below about 3 cd/m2 loses its color toward a cool grey as rods take over from cones, half way at `halfLuminance` cd/m2 (moonlight is fully colorless, a lamp's pool keeps its warmth, daylight is untouched), `purkinje` lets blue-green read brighter than red the way rods see it. It depends only on the scene's real brightness, not on the exposure, so a dim interior desaturates the same under manual or auto exposure.

Golden hour is about `time` 16 to 17.5 with `haze` 1.2 to 1.5 and `warmth` 0.4 to 0.6. Very low sun (time above 17.5) puts hills in shadow; check the foreground.

Optional sky and sun (space, caves, indoor or abstract games):

```js
scene.environment({ background: '#05060a', sun: false, sky: { ambient: 0.1, reflections: 0.2 }, fog: { density: 0 } });
```

## Post effects (the game's own look)

Applied after tone mapping, in order. Each effect is the body of `effect(color, uv)` in WGSL, written by the game; change `params` any frame:

```js
const fx = scene.engine.renderer.setEffects([
  { name: 'hurt', code: 'let d = distance(uv, vec2f(0.5)); let k = smoothstep(0.3, 0.85, d) * P.v[0].a; return vec4f(mix(color.rgb, P.v[0].rgb, k), 1.0);', params: [0.5, 0, 0, 0] },
  { name: 'scan', code: 'let l = 0.92 + 0.08 * sin(uv.y * P.t.z * 1.5); return vec4f(color.rgb * l, 1.0);' },
]);
fx[0].params[3] = 1 - health / 100;   // live update
fx[1].enabled = false;
```

Inside the code: `color` (the sample at `uv`), `uv`, `sampleSrc(uv)`, `luma(rgb)`, `P.v[0..3]` (your 16 floats), `P.t` (time, width, height). Each effect is one full-screen pass (about 0.2 ms at 1080p on a laptop); keep the list short.

## Cameras and controllers

One controller drives the camera (and, for characters, the character). The engine has the built-in first-person walker (a capsule character controller: gravity, steps, slopes, physics.md) and a free fly camera, used by default and for development; anything else (third person, top-down, orbit, rails, vehicles, cinematics) is the game's own object:

```js
scene.player({ position: [0, 5], walkSpeed: 3, runSpeed: 7, jumpSpeed: 6, gravity: 20, eye: 1.6, keys: { jump: 'KeyJ' } }); // first person (default)
scene.controller('fly');                                                                  // free camera
scene.controller('none');                                                                 // the game moves scene.engine.camera itself
scene.controller({ pointerLock: false, update(dt, input, engine) {                        // the game's own controller
  const [dx, dy] = engine.pointer.take();                                                 // e.g. an orbit camera
  this.yaw = (this.yaw || 0) - dx * 0.005;
  engine.camera.position = [Math.sin(this.yaw) * 8, 4, Math.cos(this.yaw) * 8];
  engine.camera.lookAt([0, 1, 0]);
} });
scene.controller('first-person');                                                         // back to the walker
```

The object's `update(dt, input, engine)` runs every frame while `scene.engine.player.enabled` is true. `pointerLock: false` keeps the cursor visible (mouse-driven games). `input` is the action layer (input.md): read the game's own actions (`input.vector('move')`, `input.pressed('jump')`) so keys, gamepads and touch all drive it; raw helpers stay: `input.down(code)`, `input.consumeMouse()`, `engine.wheel.take()`, `engine.pointer` (buttons, x, y, drag `take()`). The built-in walker also takes any gamepad (left stick walks, analog; right stick looks, `player.padLookSpeed`; south jumps; left stick press runs; shoulders rise and sink in fly mode), through its own input context `engine.player`. Useful engine pieces for your own controller: `engine.camera` (`position`, `yaw`, `pitch`, `fov`, `zoom`, `lookAt`, `forward()`, `viewFov()`; `zoom` above 1 narrows the picture by that factor while levels of detail, tiny-object culling and shadow detail stay chosen for `fov`: an inspection zoom for tools, a scope or binoculars that should not change what the world draws), a character controller of its own (`scene.physics.character()`: walls, steps, slopes, ground; physics.md), `scene.physics.raycast` / `castShape` (a third-person camera pulled in front of walls), `engine.heightAt(x, z)`, `engine.player.floorAt(x, z, maxY)`, `scene.animate` for camera moves.

### Cameras, views and render targets

The camera is a tool with parameters; what it looks at and how it moves are the game's.

```js
scene.camera({ projection: 'orthographic', orthoSize: 30, position: [36, 34, 36], target: [0, 0, 0], near: 1 });  // isometric: orthoSize is the height of the view in meters
scene.camera({ projection: 'perspective', fov: 50, roll: 4 });                    // back to perspective; roll in degrees
scene.camera({ viewport: [0, 0, 0.5, 1] });                                       // the main view in the left half of the canvas (x, y, w, h as fractions, y from the top)
scene.camera({ clip: [0, 0, 1, -4] });                                            // only what lies where n.p + d >= 0 is drawn (an oblique near plane: mirrors, portals, cut-aways)
```

`engine.camera` has `projection` ('perspective' or 'orthographic'), `orthoSize`, `fov` (radians on the object), `near`, `far` (0: the environment's `drawDistance`), `roll` (radians), `viewport`, `clip`, `zoom`, plus `ray(nx, ny, aspect)` (a world ray through a point in normalized device coordinates, origin per pixel in orthographic), `project(point, aspect)` (`[ndcX, ndcY, depth]`), `matrix(aspect)` and `rect(width, height)` (its viewport in pixels). Screen picking (`scene.pick.*`) and the debug API's `project` follow the projection and the viewport. In orthographic the camera's `near` may be 0 or negative; place the camera back from the scene (its position still drives specular highlights, fog and distance fades) and keep `near` close to where the scene starts, since the sun's cascades are spread linearly from `near` to `near + shadows.distance`. Levels of detail and tiny-object culling in orthographic follow the pixels per meter on screen, not the distance. In orthographic, SSR, occlusion culling against the depth pyramid, terrain occlusion and meshlet culling are off (the copies are drawn the usual way) and AO keeps no history; the rest (TAA, AO, contact shadows, clustered lights, water, particles) works as in perspective.

**Views** render the scene from another camera, each with its own targets, history (TAA), quality, features and exposure:

```js
const cctv = scene.view({
  name: 'cctv', size: [640, 360],            // a texture of this size (target: 'texture')
  camera: { position: [-4, 5.5, 2], target: [0, 1, -5], fov: 55 },     // a Camera, or its options (degrees)
  every: 2,                                  // render every 2nd frame (a far monitor can be every 4th)
  quality: 'low',                            // a quality name, or overrides: { shadowSize: 1024, cascades: 2, lodScale: 0.6, ... }
  rendering: { antialias: 'msaa' },          // its own scene.rendering() choices (default: MSAA, no AO, no SSR)
  shadows: 'main',                           // 'main' (default for textures): the main view's sun cascades, nothing redrawn; 'own': its own cascades around its camera
  exposure: 'main',                          // 'main' (default), 'own' (its own manual or auto exposure from the environment), or a number
  grading: { vignette: 0.35, saturation: 0.7 }, // tone-map settings over the environment's (default for textures: no vignette)
  effects: [],                               // its own post effects (renderer.setEffects format)
  output: 'color',                           // 'color': tone mapped, sRGB, with mips; 'hdr': scene light before the tone map (rgba16f, light units)
  update(view, camera) { },                  // called right before it renders, after the frame's controller moved the main camera; return false to skip this frame
});
material: { emissive: '#ffffff', emissiveStrength: 0.45, emissiveMap: cctv }   // a monitor; also albedoMap or maps: [view] (userTex0..3 in hooks)
cctv.set({ camera: { yaw: 30 }, every: 4, size: [320, 180] });  // change anything; a new size rebinds the materials that use it
cctv.render(); cctv.remove(); cctv.texture; cctv.stats;        // render on the next frame even if not due; free its targets; the GPUTexture; draws, triangles, size, cpuMs
const map = scene.view({ name: 'minimap', target: 'screen', order: 10, camera: { projection: 'orthographic', orthoSize: 44, viewport: [0.755, 0.035, 0.22, 0.3] },
  update(v, cam) { v.camera.position = [cam.position[0], cam.position[1] + 120, cam.position[2]]; v.camera.pitch = -89.9 * Math.PI / 180; v.camera.yaw = cam.yaw; } });
```

Texture views render before the main view each frame (so the main view shows this frame's image), screen views after it, over the main image, in `order`. A screen view takes the main view's `rendering` choices unless it sets its own and has its own sun cascades by default, so a split screen is two full views (`scene.camera({ viewport: [0, 0, 0.5, 1] })` plus a screen view at `[0.5, 0, 0.5, 1]`); `view.ray(clientX, clientY)` picks through it. Everything else is shared, computed once per frame for the main camera: the scene, its batches and animation, local lights' shadow tiles (a view sees the shadows of the lights the main view chose), grass (generated around the main camera), probes and impostors. Lights are uploaded nearest to each view's camera.

Mirrors and portals are a view and a material, both the game's: the view's `update` places its camera (for a plane mirror, the main camera reflected across the mirror plane, with `clip` set to that plane so nothing behind the mirror draws), `output: 'hdr'` keeps the reflection in light units, and the mirror's surface hook samples it at its own screen position: `s.emissive = textureSampleLevel(userTex0, matSampler, vec2f(1.0 - fragXY.x * frame.res.z, fragXY.y * frame.res.w), 0.0).rgb * 0.92; s.albedo = vec3f(0.0); s.specular = 0.0;` (the reflected camera is a rotation, so the image is mirrored in x). `games/sandbox/view-test.js` (`?views=1`: a monitor, a mirror, a minimap; `?split=1`: split screen; `?camera=ortho`: the main camera isometric) has each. Costs: rendering.md, Views.

Picking: `scene.pick.ground(clientX, clientY)` → `[x, y, z]` on the terrain, `scene.pick.collider(x, y)` → `{ collider, point, distance, normal, body, entity }` (any collider or body, the terrain excluded), `scene.pick.ray(x, y)` → `{ origin, dir }`.

Engine debug keys (F fly, H stats, M mute, [ ] time, 1-5 quality, V view mode, R ray tracing, C record video: tools.md, Recording motion) are for development: `scene.debugKeys(false)` turns them off, `scene.debugKeys({ view: 'KeyB' })` remaps and `scene.debugKeys({ rayTracing: null })` turns one off. A debug key never fires while a key the game binds through its input actions (gameplay.md) is the same key, in any active context; a game that listens to keys itself (`addEventListener('keydown')`) turns off or remaps the debug keys it uses. R toggles ray-traced sun shadows, AO, reflections and bounce light (rendering.md, Ray-traced sun shadows, ambient occlusion, reflections and bounce light): off, on as `?rt=1` (or with the game's own `rayTracing` settings if it had them), off again; the stats overlay shows the state. V cycles the view modes the way an editor's view-mode menu does: lit, `wire` (lit with the triangle edges tinted over it), `wirelod` (the edges tinted by level of detail), `wireframe` (edges only), and back to lit; the stats overlay (H) shows the mode, the triangles drawn and the level of detail of the largest asset in view. The asset viewer (`view.html`) takes the same key and shows the mode at the bottom left; agents get the same modes as `?debug=` values and `shot` / `view --debug` (tools.md, Debug views).

### World to screen: `scene.toScreen`

Where a world point or an entity falls on the screen, for the game's own DOM: name plates, health bars, damage numbers, objective markers, speech bubbles, tutorial arrows. The inverse of `scene.pick.ray`.

```js
const s = scene.toScreen(enemyId, { offset: [0, 2.1, 0] });          // an entity's position plus a world offset
if (s.onScreen) { tag.style.transform = `translate(${s.x}px, ${s.y}px)`; tag.style.fontSize = Math.min(18, s.pixelsPerMeter * 0.25) + 'px'; }
const m = scene.toScreen([120, 4, -30], { margin: 40 });              // an objective marker that sticks to the screen edge
arrow.style.left = m.edge.x + 'px'; arrow.style.top = m.edge.y + 'px'; arrow.style.rotate = m.edge.angle + 'rad'; arrow.hidden = !m.edge.clamped;
```

`scene.toScreen(pointOrEntity, opts)`: opts `offset` ([x, y, z], added in world space, or in the entity's own space with `local: true`), `camera` (default the main camera; a `scene.view` camera works too), `margin` (CSS px: adds `edge`). Returns null for an entity without a transform, else `{ x, y }` (CSS px from the canvas's top-left, inside the camera's viewport), `clientX, clientY` (page coordinates for `position: fixed`), `depth` (m along the view direction), `distance` (m), `behind` (behind the camera: x and y then point toward it, far outside the screen), `onScreen`, `pixelsPerMeter` (how many CSS px one meter covers at that depth: scale labels with distance), and with `margin` `edge: { x, y, clamped, angle }` (the point pulled onto a rectangle `margin` px inside the screen when it is off screen or behind; `angle` in radians from the screen center, 0 to the right, clockwise). Call it in a system that runs after the camera moves (order above 50, or in the controller) so tags do not lag a frame behind. Hiding a tag behind walls is the game's choice: `scene.physics.raycast` from the camera to the point.

## Local lights and interiors

```js
scene.light({ position: [x, y, z], color: '#ffc27a', intensity: 4, range: 7, flicker: 0.15 });        // point (lamp, fire)
scene.light({ type: 'spot', position, direction: [0, -1, 0], angle: 50, softness: 0.3, intensity: 8, range: 6, shadow: true });
scene.ambientVolume({ center: [x, y, z], size: [w, h, d], ambient: 0.12 });   // inside a house or cave: less sky light
scene.irradianceVolume({ min: [x0, y0, z0], max: [x1, y1, z1], spacing: 0.5 }); // bounce light inside (rendering.md, Irradiance volumes)
```

`intensity` is the light at 1 m (the sun is about 6). Hundreds of lights can be active (clustered: each pixel adds only the lights that reach it; the nearest win over the quality's limit). `shadow: true` gives a light shadows from the shared atlas (spot: one tile, point: six; the most important lights in view get them, within the quality's budget; `radius` is the size of the light in meters, 0.05 by default, 0 hard, and makes its shadows sharp at contact and softer away from it; `contactShadow: true | meters` adds screen-space contact shadows toward it; `shadowBias` (texels, default 1) adjusts acne or peter-panning; rendering.md, Soft shadows of local lights); unshadowed lights pass through walls, so keep their `range` tight. Details, budgets and costs: rendering.md. Assets can bring their own lights (see assets.md). Turn a light off with `scene.world.get(id, 'light').enabled = false`. Interiors get sky and bounce light only through their openings from the camera irradiance cascades (on by default) or ray-traced bounce light (`rayTracing.gi`); with both off, an interior needs an ambient volume or it is lit like the outdoors. At night the outdoors is as dark as the game's sky and directional lights make it (Sky tools above).

## Terrain

```js
const height = (x, z) => /* meters */;
const t = kit.terrain({ size: 520, resolution: 320, chunks: 10, height, heightmapResolution: 512,
  color: (x, z, y, normal) => [dirt, rock, sand] });   // layer weights 0..1, grass (layer 0) fills the rest
const tex = (name) => kit.tex(name, {}, { module: '/games/<g>/textures/ground.js' });   // the game's recipes (assets.md)
await scene.terrain(t, { name: 'terrain', layers: [tex('grass'), tex('dirt'), tex('rock'), tex('sand')], layerScales: [3, 2.5, 6, 3],
  variation: [0.82, 1.12], variationScale: 50, antiTiling: 0.35 });   // optional, off by default
```

**Per-pixel terrain (the layered material system):** give `scene.terrain` a layered material (assets.md, Layered
materials and Surface features) instead of the list of four textures: a base and up to eight layers, each placed by masks
(vertex color, a mask map, facing for slopes, altitude, noise, WGSL) and blended per pixel by the heights in the textures
(`heightBlend`), so sand fills the gaps between pebbles and grass gives way to a path in tufts, with anti-tiling, detail
maps and parallax where wanted. `scene.terrain` then samples on world x and z (`mapping: 'world'`) and keeps every chunk
at full detail (`lod: false`). For masks painted over the whole terrain, build it with `uv2: true` (a second uv set
spanning the terrain 0..1) and sample `t.mask(fn, resolution)`: `fn(x, z, y, normal)` returns `[r, g, b, a]` (0..1) per
texel, `kit.pixels` turns that into an image, and a layer reads one channel with `mask: { map, mapUv: 'uv2', channel }`
(layers naming the same map share one slot, so one map serves four layers).

```js
const t = kit.terrain({ size: 520, resolution: 320, chunks: 10, height, uv2: true });
const splat = kit.pixels(t.mask((x, z, y, n) => [path(x, z), gravel(x, z), forest(x, z), 1], 1024));   // 0.5 m per texel
await scene.terrain(t, { name: 'terrain', texture: tex('grass'), scale: 2.5, antiTiling: true, variation: [0.85, 1.1], variationScale: 30,
  detail: { texture: tex('grit'), scale: 0.3, distance: [3, 12] },
  layers: [
    { texture: tex('dirt'), heightBlend: 0.3, mask: { map: splat, mapUv: 'uv2', channel: 'r', noise: { scale: 0.9, range: [0.25, 0.45] } } },
    { texture: tex('gravel'), heightBlend: 0.12, antiTiling: true, mask: { map: splat, mapUv: 'uv2', channel: 'g' } },
    { texture: tex('rock'), mapping: 'triplanar', heightBlend: 0.25, mask: { facing: [0.86, 0.7] } },    // slopes
    { texture: tex('sand'), heightBlend: 0.2, mask: { altitude: [0.55, 0.2] } },                         // low ground
    { color: '#8a8a8a', roughness: 0.25, normalScale: 0.4, mask: { altitude: [0.12, -0.05] } },          // wet at the waterline
  ] });
```

Cost: like any layered material, per pixel by how many layers have weight there (assets.md). `games/sandbox/surface-test.js`
has a patch with a base and eight layers (TERRAIN_VIEW).

Terrain material options beyond the layers (the old form): `variation: [darkest, brightest]` multiplies the albedo by a large-scale noise (`variationScale` meters per noise unit, default 50) to break uniform fields; `antiTiling` (0..1) mixes in a second sample at about 4x the tile size up close (fades out from 30 to 80 m) to hide repetition. Both are off by default and cost about 0.3 ms together on a full-screen terrain (M1, 720p).

`t.heightAt(x, z)` and `t.normalAt(x, z)` are available for placement; `t.mask(fn, resolution)` samples a function over the terrain into pixels (above). Keep resolution near 1.5 m per quad; chunks of about 50 m.

## Scatter

```js
const spots = kit.scatter({ area: { x: [-100, 100], z: [-100, 100] } /* or { center: [x, z], radius } */,
  spacing: 6, seed: 3, heightAt: t.heightAt, scale: [0.8, 1.2], tilt: 3, sink: 0.1,
  density: (x, z) => 0..1 });   // probability of keeping each Poisson point
scene.instances(asset, spots);
```

Use a few variants of an asset (different seeds) and split the spots between them, so repetition is not visible. Keep big scatter independent of quality; only grass-like decoration uses `scene.density`.

## Particles

Stateless GPU particles (no per-particle CPU cost). Every look comes from explicit fields set by the game:

```js
scene.world.create({ particles: { kind: 'area', count: 3000, size: 0.035, speed: 0.9, extent: 28, color: '#ffffff', wind: 0.6, wobble: 0.6 } });   // snow around the camera
const smoke = scene.world.create({ particles: { kind: 'column', position: [x, y, z], count: 70, size: 0.35, life: 9, speed: 0.6, spread: 0.6, color: '#8a8a88', opacity: 0.35, growth: 4 } });
scene.world.create({ particles: { kind: 'burst', position: hitPoint, count: 24, size: 0.035, life: 0.9, speed: 3.5, gravity: 9.8, color: '#c8a070', upward: 1.5 } });   // one-shot, removes itself
scene.world.get(smoke, 'particles').enabled = false;                                        // turn off; world.destroy(id) removes
```

Shader hooks change how particles move and look, in WGSL, like material hooks; each is a statement list that edits variables:

```js
scene.world.create({ particles: { kind: 'column', position: [x, y, z], count: 90, size: 0.12, life: 2.5, speed: 0.9, color: '#ffd27a', emissive: 1, growth: 2,
  params: [0.25, 0.5, 1.0, 0.6],                                               // 8 floats: E.user[0], E.user[1]
  shader: {
    vertex: 'p.x += sin(t * 3.0 + rnd.x * 6.28) * E.user[0].w * age;',          // edit p (world center), size, alpha, vel; also i, t, age (0..1), rnd (vec3f)
    color: 'col = mix(col, E.user[0].rgb * 4.0, smoothstep(0.2, 0.9, age)); a *= 1.0 - age * 0.5;',  // edit col and a; also uv, wpos, age, rnd, t
    functions: '',                                                              // helpers
  } } });
```

Each distinct shader compiles once, on the emitter's first frame. `games/sandbox/particle-test.js` has one. The hooks also read the emitter as `E`: `E.a` position xyz and kind (w: 0 area, 1 column, 2 burst), `E.b` size, life (s), speed (m/s), spread (m), `E.c` color (linear rgb) and opacity, `E.d` start time (burst), count, gravity, area extent (m), `E.e` wind, emissive, seed, growth, `E.f` stretch, wobble, upward, unused, `E.user[0..1]` the params. The vertex hook sees world positions; area particles have `age` 0.

Fields: `kind` ('area': around the camera | 'column': rising from `position` | 'burst': one shot from `position`), `position`, `count`, `size`, `life`, `speed`, `spread`, `color`, `opacity`, `gravity`, `extent` (area size), `wind` (how much wind moves them), `emissive` (0 lit, 1 glows), `growth` (size at end of life), `stretch` (streaks, for rain), `wobble`, `upward` (burst direction), `seed`, `enabled`, `params`, `shader`. Area counts scale down at low quality. Pair a glowing column with a `scene.light` (flicker) for light on the surroundings. Cost: `motor profile` shows it under `particles`. Keep the game's particle settings in one module so every fire or splash shares tuning.

## Changing the world at runtime

```js
const rocks = scene.instances(rockAsset, spots);                  // entity id
scene.removeInstance(rocks, index);       // hides one copy and switches off its colliders
scene.restoreInstance(rocks, index);      // brings it back
scene.updateInstance(rocks, index, { rotation: [85, 0, 0] });     // move, tilt or scale one copy (its colliders follow)
```

These write the one copy in place (no rebuild), cheap enough for many changes per frame. Adding or removing models and instance sets rebuilds the static batches once (a few ms); lights, particles, sounds and the game's own components never do (`window.engine.info().staticRebuilds` counts rebuilds). A static model whose transform changes anyway is promoted to `static: false` with a console warning, and `scene.animate` on its transform promotes it without one; still, place things that move with `static: false` from the start.

State changes of one placed object: `await scene.setAsset(entity, 'woodpile', { logs: 8 })` (or pass a built asset). Its model, colliders and lights are replaced; a physics body is rebuilt from the new asset with its options and velocities (joints on it are removed, with a warning). The old asset stays in memory (and in the cache) until `scene.releaseAsset(old)`: release it when no entity uses it any more, so a game that swaps through many variants does not grow GPU memory. Things that move every frame should be `add(..., { static: false })` models instead (animation.md).

## Gameplay

Rules, controls, interface and saving are game code (gameplay.md). Systems run every frame: `scene.system((world, dt, time) => { ... })`. Moving entities should use `static: false` (a static model that moves is promoted, with a warning). The player is `scene.engine.player`, the camera `scene.engine.camera`, input `scene.engine.input`.

## Walking

The built-in player (walk mode) is a capsule character controller in the physics world (physics.md): it stands on the terrain, the ground plane and the top of anything solid with a walkable slope (up to `maxSlope`, 50 degrees), walks up rises of up to 0.35 m (`scene.engine.player.stepHeight`), sticks to stairs and slopes going down, slides off what is too steep, falls off edges, is blocked by every collider and pushes bodies. Add placed assets before `scene.player()` or after: the start is re-settled on the highest floor once `setup` returns. `scene.engine.player.ground` is the collider the player stands on (null on terrain), with its `name` and `surface` tag, so the game can choose footstep sounds, dust or slip; `scene.engine.player.ctrl` is its controller.

## Sound

Sounds are procedural recipes written by the game with the engine's DSP, or sound files (`await scene.audio.load('rain', 'media/rain.ogg', { loop: true })`, import.md): the engine renders each recipe once into a buffer, like texture recipes, and plays it through its mixer. There are no built-in game sounds. Sound starts on the player's first click or key press (browsers block it before); until then nothing is created, so headless renders and the CLI are silent and free of warnings. `M` mutes, `?mute=1` starts muted.

```js
// games/<g>/sounds/impacts.js
export const knock = { level: { peak: 0.8 }, defaults: { pitch: 1 }, render(p, rng, dsp) {
  const exc = new Float32Array(dsp.sec(0.35)), w = dsp.white(rng);
  for (let i = 0; i < dsp.sec(0.004); i++) exc[i] = w();
  return dsp.resonate(exc, [[165 * p.pitch, 20, 1], [380 * p.pitch, 18, 0.8], [810 * p.pitch, 14, 0.5]]);
} };
export const wind = { loop: true, level: { rms: 0.1 }, defaults: { seconds: 12 }, render(p, rng, dsp) {
  const n = dsp.sec(p.seconds), x = dsp.sec(1), out = new Float32Array(n + x), src = dsp.pink(rng), bp = dsp.biquad('bandpass', 300, 0.8);
  for (let i = 0; i < out.length; i++) out[i] = bp(src());
  return dsp.loopify(out, n, x);                                   // loops must be seamless
} };

// game.js
import { knock, wind } from './sounds/impacts.js';
const url = new URL('./sounds/impacts.js', import.meta.url).href;
scene.audio.define('knock', knock);                                          // renders on the main thread
scene.audio.define('wind', { ...wind, module: url, export: 'wind' });         // module + export: renders in a worker (long loops)
scene.sound('wind', { volume: 0.4 });                                         // ambient loop: no position, stereo, everywhere
scene.sound('wind', { position: [30, 0.2, -8], refDistance: 3, maxDistance: 35, params: { seed: 2 } });   // positional loop
const k = scene.sound('knock', { entity: doorId, offset: [0.4, 1, 0] });     // follows the door
k.play();                                                                     // restarts if playing
scene.audio.play('knock', { position: [x, y, z], params: { variant: 2 } });  // fire-and-forget one-shot
scene.audio.volume = 0.8;                                                     // master volume 0..1
```

Recipe: `{ loop, level, defaults (params), render(params, rng, dsp) => Float32Array | [left, right] }` at `dsp.SR` (48 kHz). `level` is the normalization target: `{ lufs: -18, ceiling: -1, measure, limit }` (loudness: for a one-shot the loudest 100 ms (`measure: 'transient'`, close to how the ear integrates impacts; `'momentary'` uses 400 ms), for a loop the integrated loudness; a one-shot whose peak would pass `ceiling` dBTP is brought up through a fast lookahead limiter by at most `limit` dB (default 6, 0 for loops), so sharp impacts reach the same perceived level as sustained sounds; the render reports `level: { lufs, measure, target, limitedDb }`; the way to keep a game's sounds at consistent levels), `{ peak }` or `{ rms }`. Every recipe also takes `seed`, `variant` (another take of the same sound) and `stereo`; a render that returns two channels is true stereo. Render and judge any recipe with `motor audio` (tools.md, Judging sound).

The `dsp` toolkit (all pure functions; every rate in Hz, every time in seconds, `sr` defaults to `dsp.SR`):

| Group | Tools |
|---|---|
| Filters | `biquad(type, freq, q, gainDb)`: lowpass, highpass, bandpass, notch, allpass, peaking, lowshelf, highshelf (RBJ, the same formulas as Web Audio); returns `f(x)` with `.set(freq, q, gain)`, `.process(buffer)`, `.reset()`. `svf(mode, freq, q)`: state-variable filter that stays clean under fast modulation (sweeps every sample); `.out` holds lp, bp, hp, notch, peak at once. `onePole(mode, freq)`, `dcBlock(freq)`, `smoother(seconds)` (parameter smoothing), `filterBank([[type, f, q, gain], ...])`, `biquadCoefficients`. |
| Oscillators | `osc('sine' \| 'saw' \| 'square' \| 'triangle', { freq, phase, width })`: band-limited (polyBLEP), call `o(freq, width)` per sample. `wavetable(harmonics)` (amplitudes or `[amp, phase]` per harmonic, or `h => amp`): band-limited per octave, `wavetable(...)({ freq })` gives a voice. `operator({ freq })`: a sine that takes phase modulation, `op(freq, pm)`, for FM chains. |
| Noise and events | `white`, `pink`, `brown`, `velvet(rng, density)` (sparse impulses, smooth decorrelated texture), `dust(rng, rate)` (random clicks), `slow(rng, hz)`, `events(rng, { seconds, rate, rateAt(t), regular, cluster, clusterSize, clusterSpread })`: event times (Poisson to regular, clustered: rain, crackle, footsteps; a `rateAt` that starts at zero and swells is followed exactly, so no background rate is needed). `shapedNoise(rng, seconds, shape(f), { channels, coherence })`: noise with any spectrum, made in the frequency domain, periodic so it loops with no seam; `spectralSlope(dbPerOctave, { lowCut, highCut })` is a shape. |
| Envelopes | `envelope([[t, v, curve], ...])` (curve 0 linear, positive fast-then-slow; `.render()`), `adsr({ attack, decay, sustain, release, hold })`, `decay(t60)`, `follower(attack, release)`. |
| Modal synthesis (impacts) | `modal(modes, { excitation, hits: [{ t, v, excitation }], seconds, phase })`: a bank of resonators, each mode `{ f, t60, gain, phase }`, driven by contact forces; the excitation's length shapes the brightness the way a real contact does. Mode sets: `modes.bar(f1, n)` (free beam: rails, planks, bars), `modes.plate(f1, { aspect, n })`, `modes.membrane(f1, n)`, `modes.harmonic(f1, n, { stretch })`, `modes.cloud(rng, { from, to, count, tilt })` (dense irregular modes of an assembly); `modes.strike(list, position)`, `modes.vary(list, rng, { freq, gain, decay, phase })` (takes that differ), `modes.radiate(list, corner, order)` (small objects radiate lows weakly), `modes.damp(list, t60 \| f => t60)`. Damping laws: `lossFactor(eta)` (t60 = 2.2 / (eta f): the material's loss factor) and `rayleigh([f1, t1], [f2, t2])`. Excitation: `contact(seconds, { shape })` (a contact pulse, area 1), `scrape(rng, { seconds, speed \| t => speed, roughness, grain, stick })` (a surface profile read at the sliding speed, with stick-slip), `bounces({ velocity, restitution, count, at })` (impact times and speeds of a bouncing body). |
| Granular | `grains(out \| [l, r], rng, { at, seconds, density \| times, rateAt, length, source: buffer \| (n, rng, i, t) => Float32Array, position, pitch, gain, gainAt(t), window: hann \| tukey \| perc \| gauss \| none, sharp, pan, filter })`: grains read from a buffer or made per grain; ranges `[min, max]` pick per grain. |
| Buffers | `mixInto(out, src, at, gain)`, `loopify(buf, n, crossfade)`, `normalize`, `peakOf`, `rmsOf`, `fft(re, im, inverse)`, `convolve(x, h)`, `sec`; older helpers `tone`, `bubble`, `resonate`. |

How to use these well is craft, in `agents/knowledge/audio.md`.

### Processing, rooms and mixing

Effects are plain data, the same in a recipe, on a voice, on a bus and in an offline mix, so what an agent renders with `motor audio` is what plays (the live side builds Web Audio nodes with the same coefficients and runs dynamics in an AudioWorklet with the same code):

| Effect | Fields |
|---|---|
| `{ type: 'eq', bands: [[type, freq, q, gainDb], ...] }` | Any biquad types, in series (exact coefficients live, through IIR filter nodes). |
| `{ type: 'compressor', threshold, ratio, knee, attack, release, makeup, lookahead, detector: 'peak' \| 'rms', rms }` | Feed-forward compressor in dB, soft knee. |
| `{ type: 'limiter', ceiling: -1, release, lookahead }` | Lookahead peak limiter that never exceeds `ceiling` dBFS. |
| `{ type: 'saturate', curve: 'tanh' \| 'soft' \| 'tape' \| 'hard' \| 'fold' \| f, drive (dB), bias, mix, oversample }` | Waveshaping, 4x oversampled, DC removed. |
| `{ type: 'delay', time, feedback, tone, mix }` | Echo with a lowpass in the feedback. |
| `{ type: 'reverb', ir, wet, dry, predelay }` | Convolution with an impulse response: channels (`dsp.ir.room(...)`, a decoded recording), `{ channels, sampleRate }`, or a spec made at the device rate live: `{ room: {...} }`, `{ tail: {...} }`, `{ taps: [...] }`. |
| `{ type: 'gain', db }` | |

In a recipe: `dsp.chain(channels, [effects])` (or `dsp.fx.eq(...)` one at a time); `dsp.pad(channels, seconds)` adds room for a tail first. Impulse responses are the game's own, made with `dsp.ir`: `room({ size: [w, h, d], absorption: number | { 125: a, ..., 8000: a }, rt60, source, listener, order, seed, scatter })` (image-source early reflections of a box room, both ears, plus a late tail per octave band whose decay follows the absorption, from Eyring's formula; `eyring(size, absorption)` gives the reverb times), `tail({ rt60: number | { band: seconds }, seconds, from, fadeIn, density, channels, seed })` (any diffuse space: a hall, a cave, an alien one), `taps([{ delay, gain, pan, lowpass }])` (discrete echoes: a canyon, a courtyard). A recorded impulse response loads like any sound file.

Buses: `scene.audio.bus(name, { parent: 'master', volume, mute, effects: [...], sends: { busName: gain }, lowpass, highpass, duck: { by: busName, threshold, ratio, attack, release } })`. The bus `master` always exists (its `volume` multiplies `scene.audio.volume`) and ends in a safety limiter at -1 dBTP. Voices go to a bus with `scene.sound(name, { bus: 'sfx', sends: { room: 0.4 }, effects: [...] })` (also `audio.play`); sends are post-fader. A return bus is a bus whose effect is a reverb with `dry: 0`, fed by sends. `duck` lowers the bus while the `by` bus is loud (sidechain compression: music under dialog, ambience under impacts); while the `by` bus is silent nothing is ducked. Snapshots move a mix: `scene.audio.snapshot('underwater', { sfx: { lowpass: 600, volume: 0.6 }, music: { params: { '0.wet': 0.8 } }, room: { sends: {...} } })` then `scene.audio.apply('underwater', { fade: 1.5 })`; `params` keys are `effectIndex.param` (reverb `wet`, `dry`; delay `time`, `feedback`, `mix`; gain `gain`). `scene.audio.meter(bus)` (debug `audioMeter`) measures a bus live: peak, RMS, momentary LUFS, octave bands, gain reduction.

Offline, the same mix renders in Node (events with `position`, a point or `t => point`, are placed for two ears like live voices, with `doppler`, `occlusion` (0..1 or `t => amount`) and the rest; `renderMix({ listener: { position, yaw, pitch } | t => listener })`; `dsp`-free helper `spatialize(mono, { listener, position, ... })` in `engine/audio/spatial.js`): a `motor audio` module exporting `async (dsp, { renderMix }) => renderMix({ buses: { name: spec }, events: [{ at, sound: recipe, params, bus, sends, volume, pan, effects } | { at, channels, sampleRate, ... }], seconds })` returns the master's channels and every bus's (`buses`), so a whole scene can be heard and measured before it is in a game (`lab/audio/room.js`).

Options of `sound` and `audio.play`: `volume` (0..1), `rate` (playback speed, also pitch), `loop` (default: the recipe's), `playing` (loops default true), `position` or `entity` + `offset` (local space; follows its transform) to make it positional, `refDistance` (full volume within, default 2 m), `maxDistance` (silent beyond, default 40 m; loops farther away stop and resume in step), `rolloff` (1 = inverse distance), `params` (recipe params). The handle has `play()`, `stop(fade)`, `remove()` and live fields `volume`, `rate`, `position`, `playing`; read `distance` and `level`. Positional sounds are placed for two ears (`spatial: 'hrtf'`, the default; `scene.audio.spatialMode` changes it for all): interaural time difference (Woodworth, up to 0.66 ms), head shadow per ear (Brown and Duda's spherical head), a pinna notch that rises with elevation, a darker sound behind, a little bass very close, air absorption that darkens far sounds (about 14 kHz at 10 m, 4 kHz at 100 m), all from the camera's position, yaw and pitch. `spatial: 'pan'` is the cheap soft-stereo pan. More options: `model` ('inverse', 'linear', 'exponential' distance law with `refDistance`, `maxDistance`, `rolloff`), `air` (absorption scale, 0 or false off), `doppler` (1 = real: the sound travels at 343 m/s, so it arrives late and its pitch shifts with relative speed), `width` (0..1 scales the two-ear cues), `occlusion` (`{ rays: 5, radius: 0.4, every: 0.1, lowpass: 700, gain: 0.3, filter }`: rays from the listener to points around the source through the physics world; the share that hit something muffles and lowers it; `filter` is a raycast filter (layers, masks); `scene.audio.occlusion = {...}` sets it for every positional sound). Zones change the mix by where the listener is (their current values per bus are in `audio().buses[].live` and `scene.audio.busValues(bus)`; read those, not an `AudioParam`'s `value`, which browsers stop updating while a bus is silent): `scene.audio.zone('cave', { box: [[x0, y0, z0], [x1, y1, z1]] | sphere: [[x, y, z], r], blend: 3, buses: { sfx: { sends: { caveVerb: 0.6 }, lowpass, highpass, volume } } })` blends those bus values in over `blend` meters (reverb zones; `zone(name, null)` removes one).

`scene.audio.preload('knock')` renders a one-shot ahead of its first play (sounds placed with `scene.sound` are rendered when sound starts). Footsteps, impacts and ambience are game code: for footsteps, a system that measures the distance walked by `scene.engine.player` and plays the recipe for `player.ground?.surface`. Check audio headless with the debug API (tools.md): `audio()`, `audioInspect()`, `audioMeasure()`.

### Variation, loop points and streaming

A sound a game plays often must not repeat itself. Any recipe or file takes `variation`, also as a `play` option (`variation: false` turns it off): `{ pitch: 0.6 | [min, max] (semitones, also changes speed, like a real recording played faster), volume: 2 | [min, max] (dB), delay: 0.03 | [min, max] (seconds before it starts: flams, loose timing), variants: 6 (a recipe's `variant` param picked per play; each take renders once and is cached) }`. A group recipe `{ pick: ['step-a', 'step-b', 'step-c'], variation, layers }` plays one of its sounds per play and never the same one twice in a row. `layers: [name | { sound, volume, delay, chance, pitch... }]` plays more sounds with it (a gunshot's body, tail and mechanics; a footstep's heel and cloth), each with its own variation. Randomness comes from the audio system's seed: `scene.audio.seed(n)` (same seed, same sequence).

Loop points: `{ loopStart, loopEnd }` (seconds) on a file (`scene.audio.load(name, path, { loop: true, loopStart, loopEnd })`), a recipe, or a voice: the sound plays from the start once (an intro, a machine spinning up) and then repeats exactly between the points, sample accurately. A WAV file's own loop points (the `smpl` chunk written by sample editors) are read automatically.

Long recordings (music, ambience beds, dialog) stream instead of decoding whole: `scene.audio.stream('storm', 'media/storm.m4a', { loop: true })` (or `load(..., { stream: true })`) plays through a media element while it downloads, through the same voice graph (buses, sends, effects, position, occlusion). A stream starts within a few milliseconds of when it is asked (not sample accurate), `rate` changes its pitch, and its loop points are approximate (checked every frame); use a decoded file where timing must be exact (music stems, rhythmic loops).

Timing: `play(name, { when })` starts at an exact `AudioContext` time (`scene.audio.ctx.currentTime` scale), sample accurately; `delay` starts that many seconds later.

### Music

`scene.audio.music(spec)` is a beat clock that plays sections made of stems and moves between them on musical boundaries, driven by game state. It plays nothing of its own: the stems are the game's recipes or decoded files.

```js
const music = scene.audio.music({
  tempo: 96, beatsPerBar: 4, bus: 'music',
  sections: {
    intro:   { stems: { pads: 'm-intro' }, bars: 4, loop: false, next: 'explore' },
    explore: { stems: { pads: 'm-pads', bass: 'm-bass', drums: 'm-drums' }, bars: 8 },
    combat:  { stems: { drums: 'm-war-drums', brass: 'm-brass' }, bars: 4, tempo: 120 },
  },
  states: {
    calm:   { section: 'explore', stems: { drums: 0, bass: (p) => 0.4 + 0.6 * p.danger } },
    battle: { section: 'combat', transition: { at: 'bar', stinger: 'm-hit', fade: 0.5 } },
  },
});
await music.prepare();                     // renders or decodes every stem
music.play('intro');
music.set('calm');                         // stems by state, faded; switches section when the state names another
music.param('danger', 0.7);                // functions of params follow every frame
music.on('bar', ({ bar, time }) => scene.audio.play('m-bell', { when: time }));   // sample-accurate, scheduled ahead
```

All stems of a section start at the same audio sample and loop at the section's length (`bars` at its `tempo` and `beatsPerBar`, or the longest stem), so they stay locked together; make stems exactly that long. `play(section, { at: 'now' | 'beat' | 'bar' | 'end' | n bars | { beats }, fade, fadeIn, fadeOut, stinger, offset: 'keep' | seconds })` switches on the next boundary (`end`: when the current section's loop ends; `offset: 'keep'` carries the position inside the bar into the new section, for alternate arrangements of the same music); `loop: false` with `next` chains sections (intro, then loop; loop, then ending). `set(state, { at, fade })` applies a state's stem levels (numbers or `params => level`) and its section. `next(unit)` gives the audio time of the next boundary, `position()` the bar and beat now, `on('beat' | 'bar' | 'section' | 'state', fn)` calls back ahead of time (`lookahead`, default 0.12 s) with `{ beat, bar, beatInBar, time, in }`, so callbacks schedule sounds exactly on the beat with `when: time`. `stop({ at, fade })`. The bus is `bus`, else `music` when that bus exists, else `master`. `audio().music` reports section, state, bar, beat, each stem's level. Music is live only; offline mixes place stems as events (`renderMix`).

## Performance budget (medium quality, a laptop GPU)

Target 60 fps: GPU under 12 ms. Rough limits: draw calls under 2500, visible triangles under 5 M, grass instances under 40 k near the player (use `maxDistance` on its material). Measure with `motor stats` (tools.md).
