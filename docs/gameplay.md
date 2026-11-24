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
- **Saving:** whatever fits the game (`localStorage`, IndexedDB), written by the game.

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

## Reuse inside a game

Build each game so later work gets simpler: reuse code and rules, never the look.

- Put reusable game code in modules inside the game, one folder per concern (each role writes its own, `agents/roles/`): `systems/` (per-frame logic and rules), `components/` (data shapes and helpers for them), `playtests/` (scripted checks), `ui/` (the interface), `assets/` (object builders with params), `textures/` (texture recipes), `level/` (terrain, placement, scatter, paths, landmarks, the player's start), `lighting/` (environment, lights, ambient volumes), `animation/` (motion and its tuning), `shaders/` (custom material shaders and post effects), `vfx/` (particle and effect settings, one module per effect), `sounds/` (sound and music recipes), `narrative/` (the game's text, read by the code), `media/` (images and fonts). All under `games/<g>/`; `game.js` only composes them.
- Write a module once, with params, the second time something needs it: one door system for every door, one builder for every fence, one sound recipe with a `variant` for every footstep.
- Vary what the player sees and hears: different seeds, params, sizes, materials and placements per use. Shared code must not mean shared appearance; the eye must not find sameness.
- Rules live in one place (a constant table or a small rules module), so tuning a value changes it everywhere.
- Reuse is within one game. Do not import another game's files; copy and adapt if a new game wants something similar.

## Performance notes

Touch the DOM only when a value changes (keep element references, update them from your own events). Keep per-frame systems cheap; heavy work (pathfinding, generation) is spread over frames or done at load.
