# Game code: systems, state, UI and reuse

The engine gives general tools; each game writes its own rules, controls, interface and content in `games/<g>/`. There are no ready-made widgets, inventories, stat bars, prefab controllers or game sounds in the engine: the agent writes exactly what this game needs, in this game's style.

## The pieces you build with

- **Systems:** `scene.system((world, dt, time) => { ... }, order)` runs every frame. Components are plain objects: `world.create({ transform: { position, rotation, scale }, model: { asset, static: false }, health: { value: 100 } })`; `world.query('transform', 'health')` yields `[id, transform, health]`; `world.get(id, name)`, `world.add`, `world.remove`, `world.destroy`.
- **Input:** the game's own actions bound to keys, mouse, gamepad and touch, in contexts (play, menu, driving), rebindable and saved by the game, with prompts for the device in use: `scene.input` (input.md). Raw devices stay open (`input.down('KeyE')`, `input.mouse`, `input.pads`, `input.touches`, `consumeMouse()`, any `addEventListener`); `scene.engine.wheel.take()` and `scene.engine.pointer` for mouse-driven games; `scene.pick.ray/ground/collider(clientX, clientY)` for screen picking.
- **Camera and character:** the built-in first-person walker and fly camera, or your own controller object (scene.md, Cameras and controllers).
- **Motion:** `scene.animate` for tweens and keyframes (animation.md); systems for everything procedural.
- **Queries on the world:** `scene.physics.raycast`, `castShape`, `overlap` (everything solid: colliders, terrain, bodies, characters; layers and masks), triggers with `onEnter` / `onExit`, `scene.engine.colliders` (the box and cylinder records of placed assets in an XZ grid: `near(x, z, radius)`, `alongRay`), `scene.engine.player.floorAt(x, z)`, `scene.engine.heightAt(x, z)`, `scene.pick.*`. Physics: physics.md.
- **Physics and characters:** rigid bodies, joints, character controllers for the player and NPCs (physics.md).
- **Look and feel:** custom material shaders and post effects (assets.md, scene.md), environment transitions, particles from explicit fields, sound recipes written with the DSP (scene.md, Sound).
- **Interface:** plain DOM over the canvas (`document.body.append(el)`), styled however the game wants. Images and fonts go in `games/<g>/media/`. The engine's own debug overlay is separate (`scene.debugHud(false)` hides it; `scene.debugKeys(false)` turns off the dev keys).
- **Time and saving:** `scene.time` (scale, groups, hitstop, slow motion, pause, a fixed deterministic tick) and `scene.snapshot()` / `scene.restore()` (Time and state below); where saves are kept (`localStorage`, IndexedDB, a server) and what a save slot is are the game's.

Example: a door the player opens with the game's `interact` action (defined once in the game's controls module, bound to E and a gamepad button), written by the game (not an engine feature).

```js
// games/<g>/systems/doors.js
export function addDoor(scene, { entity, collider, pivotYaw = 0, openYaw = 95, reach = 2.2 }) {
  const door = { open: false, busy: false };
  scene.input.onAction('interact', async () => {   // input.actions({ interact: { bindings: ['KeyE', 'pad.west'] } }) in the controls module
    if (door.busy) return;
    const p = scene.world.get(entity, 'transform').position, c = scene.engine.camera.position;
    if (Math.hypot(p[0] - c[0], p[2] - c[2]) > reach) return;
    door.busy = true; door.open = !door.open; collider.enabled = !door.open;
    await scene.animate(entity, { 'transform.rotation': [0, pivotYaw + (door.open ? openYaw : 0), 0] }, { duration: 0.8, ease: 'out' });
    door.busy = false;
  });
  return door;
}
```

## Time and state

`scene.time` is the game's clock: one global scale, named groups each with their own scale, timed effects, pause, and a fixed deterministic tick. Every system receives the `dt` of its group, so slowing physics alone, freezing enemies but not the camera, or stopping everything but the menu is one line.

```js
const T = scene.time;
T.scale = 0.5;                                     // everything at half speed
T.paused = true;                                   // game time stops (systems get dt 0); rendering, input and the dev fly camera go on
T.hitstop(0.08);                                   // impact freeze: 80 ms at scale 0 (real seconds), { scale: 0.05, fade: 0.03, groups: ['enemies'] }
const slow = T.slow(0.2, { fadeIn: 0.3 });         // slow motion until slow.stop(0.3); { seconds } for a timed one
T.group('physics', 0.5); T.group('ui', { unscaled: true });   // a group's own scale; unscaled groups ignore pause, scale and effects
scene.system(updateEnemies, 0, { group: 'enemies' }); // dt scaled for 'enemies'
scene.system(updateMenu, 0, 'real');               // 'real': real time, never scaled
T.fixed(60);                                       // a fixed tick: 60 per second, at most maxTicks (8) per frame
scene.system((world, h, tick) => { /* rules, input to state */ }, 0, { fixed: true }); // runs once per tick with h = 1/60, before that tick's physics step
T.step(10);                                        // run 10 ticks now (rollback resimulation, replays, tests)
```

Groups the engine uses: `game` (the default for `scene.system`, and a factor on every other scaled group), `animation` (`scene.animate`, skeletal animation), `physics` (the physics world when there is no fixed tick), `tick` (the fixed tick: with it, physics steps once per tick in lockstep), `navigation` (crowds), `controller` (the built-in walker and the game's controller object), `environment` (transitions and keyframes), `render` (shader time: wind, particles, material hooks, so particles and swaying grass freeze in a pause), `real` (streaming, navmesh building). `T.now` is game seconds, `T.real` real seconds, `T.tick` the tick count, `T.alpha` how far between two ticks the frame is (physics poses are interpolated with it). Sounds are not slowed by the clock: set voices' `rate` from the game's own scale if the game wants that. `engine.time()` in the debug API shows the clock, groups and effects.

With a fixed tick the simulation is deterministic: the same snapshot, the same tick systems and the same inputs give bit-identical physics on any frame rate (contacts are solved in a fixed order, `physics.ordered`, which the tick turns on: about 0.3 ms more per step in a pile of 300 bodies). Keep a game's randomness in its state (a seed advanced per use, saved with `scene.state.register`), never `Math.random()`, and drive rules from ticks, not frames.

**Snapshots** (`scene.snapshot(opts)`, `scene.restore(snap)`) capture and bring back the world in one call: every entity's components (plain data copied; assets, bodies and skeleton animators kept by reference), entities created since (destroyed) and destroyed since (re-created with their components and their bodies), every physics body's pose, velocity, forces and sleep, joints' accumulated impulses, characters, the contact cache and the broad phase, tweens and skeletal animation states, the clock, the environment, the camera and the walker, and whatever the game registers:

```js
scene.state.register('score', { save: () => ({ points, seed }), load: (s) => { points = s.points; seed = s.seed; } });
const snap = scene.snapshot();                       // { entities: false, physics: false, animation: false, camera: false, filter: (id) => bool } to leave parts out
scene.restore(snap);                                 // returns { recreated, destroyed, missingBodies }
localStorage.setItem('save1', scene.state.serialize(snap));                        // JSON: assets by their cache key, bodies by entity, colliders by id
scene.restore(scene.state.deserialize(localStorage.getItem('save1')));            // after setup, in the same game
```

A rewind is a ring of snapshots taken every few ticks and restored backwards; a replay is a snapshot plus the inputs of each tick; rollback netcode restores the last confirmed snapshot and calls `T.step` with the corrected inputs. Measured on the sandbox (Chrome, M1): 320 entities and 45 bodies snapshot in 0.6 to 1.3 ms, restore in 1.6 to 2.4 ms, 190 to 205 KB of JSON; with 345 bodies in an active pile 1.6 ms and 3.4 ms, 580 KB; replaying 600 to 1200 ticks from a snapshot, from memory or from its JSON, gives identical physics every tick (`engine.replayCheck({ ticks })`), balls spawned and destroyed on the way included. Serialized snapshots leave out tweens and skeletal states (functions and clips: start them again after loading) and what is not plain data (listed in `skipped`). What snapshots do not hold: streamed cells (they follow the camera), instance edits (`updateInstance`), static colliders of re-created entities, audio voices, GPU particles' history (they are a function of time, which is restored). `games/sandbox/time-test.js` (`?timetest=1`): balls dropped on a fixed tick; T slow motion, Y hitstop, P pause, hold R to rewind five seconds.

## Levels: loading, unloading, switching

A level is a module in the game (`games/<g>/levels/<name>.js`) with `preload(scene, kit, params)` (build its assets: runs while the current level keeps playing, places nothing), `setup(scene, kit, params, preloaded)` (place, fast) and an optional `teardown(scene, params, preloaded)`. Everything a level makes through the `scene` it is given belongs to it: entities (with their colliders, bodies, lights, skeletons), `instances`, systems and fixed-tick systems, sounds, views, grass, decals, probes, navmeshes and their crowds, streams, a terrain, colliders and bodies made with `scene.physics`, state providers, and the assets it loaded. Unloading frees all of it: entities destroyed, handles removed, and every asset no other level holds and nothing still places released (meshes, materials, textures and custom shader pipelines, once no frame draws them).

```js
const forest = await scene.load('levels/forest', { params: { seed: 2 } });      // preload, setup, active
const town = scene.level('levels/town', { activate: false, onProgress: (p) => bar.style.width = p * 100 + '%' });  // loads in the background
await town.ready;                                     // assets built, textures made, pipelines compiled: activation will not hitch
await scene.switchLevel(forest, town);                // unload one, set up the other, in one step (or forest.unload(); town.activate())
scene.persist(playerId);                              // an entity a level made that must outlive it
scene.store.inventory = items;                        // plain data kept across levels (anything outside levels is kept anyway)
scene.levels;                                         // the live levels: state, progress, entities, assets
```

`level.progress` (0..1) counts the level's loading jobs (its module, `asset`/`build`/`data`, preload, the textures of its materials, their pipelines); `onProgress(p, level)` hears every change. What the game's `game.js` makes outside any level (the player, the HUD, global systems) is never unloaded; a level's `scene.environment` changes stay until the next level sets its own (`scene.environment(env, { replace: true })`). Measured on the sandbox (Chrome, M1): two small levels (3 assets, 3 textured materials, 10 to 17 entities, 6 to 8 bodies each) preload in 70 to 160 ms, set up in under 1 ms, unload in under 0.5 ms; after six load-unload cycles meshes, materials, texture memory, bodies, colliders and systems are back to the exact baseline. `games/sandbox/level-test.js` (`?levels=1`, L switches with a progress bar), `games/sandbox/levels/`; `engine.levels()` in the debug API.

## Reuse inside a game

Build each game so later work gets simpler: reuse code and rules, never the look.

- Put reusable game code in modules inside the game, one folder per concern (each role writes its own, `agents/roles/`): `systems/` (per-frame logic and rules), `components/` (data shapes and helpers for them), `ui/` (the interface), `assets/` (object builders with params), `textures/` (texture recipes), `level/` (terrain, placement, scatter, paths, landmarks, the player's start), `lighting/` (environment, lights, ambient volumes), `animation/` (motion and its tuning), `shaders/` (custom material shaders and post effects), `vfx/` (particle and effect settings, one module per effect), `sounds/` (sound and music recipes), `narrative/` (the game's text, read by the code), `media/` (images and fonts). All under `games/<g>/`; `game.js` only composes them.
- Write a module once, with params, the second time something needs it: one door system for every door, one builder for every fence, one sound recipe with a `variant` for every footstep.
- Vary what the player sees and hears: different seeds, params, sizes, materials and placements per use. Shared code must not mean shared appearance; the eye must not find sameness.
- Rules live in one place (a constant table or a small rules module), so tuning a value changes it everywhere.
- Reuse is within one game. Do not import another game's files; copy and adapt if a new game wants something similar.

## Performance notes

Touch the DOM only when a value changes (keep element references, update them from your own events). Keep per-frame systems cheap; heavy work (pathfinding, generation) is spread over frames or done at load.
