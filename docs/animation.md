# Animation: `scene.animate`

A general tool that animates any property of any component over time: a number, an array of numbers (`[x, y, z]`) or a `'#rrggbb'` color. One engine system updates every running animation. Doors, lifts, drawers, bobbing pickups, light pulses and cutscene moves are built by the game on top of it.

```js
const door = scene.add(doorAsset, { position: [4, 0, 2], static: false });          // moving transforms need static: false
const open = scene.animate(door, { 'transform.rotation': [0, 95, 0] }, { duration: 0.8, ease: 'out' });
await open;                                                                           // the handle is then-able
open.reverse();                                                                       // plays back to where it started

scene.animate(lampId, { 'light.intensity': [[0, 0], [0.1, 5, 'out'], [1, 3]] });    // keyframes: [time s, value, ease?]
scene.animate(id, { 'light.color': '#ff6a2a' }, { duration: 2 });                   // colors blend in sRGB
scene.animate(id, { 'transform.position': [0, 1.2, 0] }, { duration: 1.2, ease: 'inOut', loop: true, yoyo: true });
scene.animate(id, { 'myComponent.openness': 1 }, { delay: 0.5, events: [[0.4, (engine) => scene.audio.play('latch')]] });
```

**Paths** are `'<component>.<field>'` with any depth (`'particles.opacity'`, `'water.waveStrength'`, `'myComponent.state.level'`). The entity must already have the component; a missing one throws.

**Targets:** a plain value animates from the current value (or `opts.from[path]`) to it over `duration`. An array of `[time, value, ease?]` pairs is keyframes in seconds; a first key after 0 starts from the current value.

**Options:** `duration` (s, default 1), `delay` (s), `ease` (name or `t => t`; also per key), `loop` (`true` or a count), `yoyo` (ping-pong), `speed` (multiplier, live), `from` (`{ path: value }`), `onUpdate(progress, handle)`, `onDone(engine, handle)`, `events: [[time, fn(engine, handle)], ...]`.

**Eases:** `linear`, `smooth` (default), `in`, `out`, `inOut`, `inCubic`, `outCubic`, `back`, `elastic`, `bounce`, `step`.

**Handle:** `then` / `promise`, `pause()`, `resume()`, `stop(finish)` (`true` jumps to the end), `reverse()`, `seek(time)`, live `speed`, `done`. `scene.engine.animator.stopAll(entity, path?)` stops an entity's animations. Destroying the entity ends its animations.

Notes: the animation system runs before the game's systems (order -10), so a system can read the animated values in the same frame. Animating the transform of a static model (`static: true`, the default) makes it dynamic first, so it follows; placing anything that moves with `static: false` from the start avoids one batch rebuild. For per-frame logic that is not a tween (physics, steering, procedural motion), write a system (`scene.system`). Skeletal animation is not built yet (ENGINE.md, build plan).
