# Engine requests

The board where Directors ask the engine for what their games need. Directors and specialists append requests; the engine owner works through them one at a time and writes back here when each is done. Check `docs/roadmap.md` first: the capability may already be planned.

Format: `- [ ] <date> <game> <what is needed, in one line> (why: <what it unblocks>)`. When done: `- [x] ... → done in <commit or doc page>: <how to use it, one line>`.

## Open

- [ ] 2026-11-23 homestead Procedural sounds after the audio system lands: axe hit on wood, tree creak and fall, pickup, logs stacked, fire crackle loop, wind on open grassland, footsteps on grass/dirt/wood (why: the gathering loop; homestead task 005 B3). Game-specific ones can live in the game if the engine gives a recipe API.
- [ ] 2026-11-23 homestead `motor play` scripted playtest (inputs over time, assertions, screenshots) (why: reviewers and the gameplay programmer verify a 30-minute loop and both endings without a person; homestead tasks 005 to 007).


## In progress


## Done

- [x] 2026-11-23 homestead Smooth environment changes → `scene.transition(env, seconds)`, `scene.envKeyframes([{ day?, hour, env }])` (docs/scene.md, Environment).
- [x] 2026-11-23 homestead Object state changes → `scene.setAsset(entity, nameOrAsset, params)` (docs/scene.md).

- [x] 2026-11-23 lakeside Audio → `scene.sound(name, { position | entity })` ambient or positional loops, `scene.audio.play` one-shots, `scene.footsteps` by collider `surface`, procedural recipes (water, wind, birds, door creaks, steps) and `scene.audio.define` for game-specific sounds (docs/scene.md, Sound).

- [x] 2026-11-23 homestead Particles → `particles` component with presets snow, rain, dust, fireflies, leaves, smoke, steam, fire, chips, sparks, splash (docs/scene.md, Particles).

- [x] 2026-11-23 survival Game UI and gameplay kit → `scene.ui` (bars, toasts, objective, dialogue, menu, inventory panel, fade), `scene.inventory`, `scene.stats`, `scene.clock`, `scene.objectives`, `scene.save`, `scene.events` (docs/gameplay.md).

- [x] 2026-11-23 survival Remove or change one instance at runtime → `scene.removeInstance`, `restoreInstance`, `updateInstance`, `interactableInstances` (docs/scene.md, Changing the world at runtime).

- [x] 2026-11-23 lakeside Local lights and darker interiors → `scene.light`, `scene.ambientVolume`, asset `lights` (docs/scene.md, docs/assets.md). No shadows from local lights yet.
- [x] 2026-11-23 all Faster loading → persistent texture cache (second visit about 15x faster) and preview textures first. Automatic.
- [x] 2026-11-23 lakeside Walkable surfaces and interaction → lakeside B2 (docs/scene.md).
- [x] 2026-11-23 all Performance tool → `node cli/motor.mjs profile` (cost of each feature, top materials, budget check).
