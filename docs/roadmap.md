# Roadmap: every kind of 3D game

> The current plan and decisions live in `ENGINE.md` (it overrides this page where they differ: some features listed here as done are planned for removal).

The engine grows when a game needs something. This page shows what each kind of game needs, what exists, and the order we build the rest. Status: ✅ exists, 🟡 partial, ⬜ missing.

## Capabilities

| Area | Capability | Status | Needed by |
|---|---|---|---|
| Rendering | PBR, sun, sky, shadows, fog, water, bloom | ✅ | all |
| Rendering | Local lights (point, spot), ambient volumes for interiors | ✅ (no local shadows yet) | interiors, night, torches, any indoor game |
| Rendering | Night sky (moon, stars), day-night cycle over time | 🟡 (clock exists, nights fully dark) | survival, open world |
| Rendering | Particles (fire, smoke, dust, rain, sparks, splashes) | ✅ | almost all |
| Rendering | Ambient occlusion / interior ambient | ⬜ | interiors, cities |
| Rendering | LOD and impostors for far objects | 🟡 (automatic LOD ✅, impostors ⬜) | open world, forests |
| World | Terrain, scatter, vegetation, water | ✅ | outdoor games |
| World | Removing / changing instances at runtime (cut a tree, pick a rock) | ✅ | survival, sandbox, RPG |
| World | Level loading and switching, multiple scenes | ⬜ | most games |
| Player | First person walk and fly | ✅ | FPS, exploration |
| Player | Walking on objects (decks, stairs, floors) | ✅ | all walkable games |
| Cameras | Third person follow/orbit, top-down/RTS, orbit, cinematic paths, custom; screen picking | ✅ (side view: write a custom controller) | action, platformer, strategy, racing |
| Characters | Procedural humanoid/creature builder (rigid parts) | ⬜ | any game with people or animals |
| Animation | Transform animation, keyframes, easing (doors, objects) | 🟡 (by systems) | all |
| Animation | Skeletal animation (skinning, clips, blending, IK) | ⬜ | characters |
| Physics | Raycasts, triggers, rigid bodies, character controller | 🟡 (player colliders only) | action, puzzle, vehicles |
| Physics | Vehicles | ⬜ | racing |
| Interaction | Look-at interaction, prompts, use key | ✅ | most games |
| Gameplay | Inventory, items, crafting data model | ✅ | survival, RPG |
| Gameplay | Needs/stats (health, hunger, stamina), timers, events | ✅ | survival, RPG, action |
| Gameplay | Save and load | ✅ | all longer games |
| AI | NPC behaviors (state machines), pathfinding on terrain | ⬜ | RPG, action, strategy |
| Audio | Positional sound, ambience, one-shots, footsteps by surface, procedural sound recipes | ✅ (scene.md, Sound) | all |
| Audio | Music, sound files, reverb zones, occlusion by walls | ⬜ | all |
| UI | HUD, prompts, dialogue and story text, menus, inventory screen | ✅ | all |
| Input | Action mapping, gamepad, touch | 🟡 (keyboard and mouse) | all |
| Tools | `motor play`: scripted playtest (inputs over time, assertions, screenshots) | ✅ | gameplay, reviewer |
| Tools | Persistent texture cache, progressive textures | ✅ |
| Tools | `motor profile`: cost per feature, top materials, budget | ✅ |
| Rendering | Automatic LOD, terrain occlusion, tiny-object culling, cascade caching, optional dynamic resolution | ✅ | everyone |

## Fixed assumptions to remove (generality)

| Today | Becomes |
|---|---|
| The player is always a first-person walker (✅ done) | Pluggable controllers: first person, third person follow/orbit, top-down/strategy, fly, fixed or scripted camera, none, or the game's own |
| Player speeds, gravity, jump, eye height fixed (✅ done) | All configurable per game |
| Debug keys (F, H, [, ], 1-4) always on (✅ can be off or remapped) | Off unless enabled; games map their own actions (keyboard, mouse, gamepad) |
| Sky and sun always on (✅ done) | Optional: no sky, a color or gradient background, no sun (space, caves, indoor games) |
| Fixed post chain (✅ done) | Game-defined post effects (WGSL) on top: health as screen tint, underwater, stylized looks |
| Fixed material shader (✅ done) | Custom material shaders per game: vertex, surface and color hooks |

## Order

Built one at a time (the machine runs one heavy job at a time). Each item is done by the engine owner (the original engine session or an engine-developer agent), committed, documented in `docs/`, then announced in `agents/engine-requests.md`.

1. Texture cache and progressive textures (load time).
2. Local lights and interior ambient (the cabin interior needs it).
3. Runtime instance edits: remove or replace one instance (cut a tree).
4. UI layer: HUD widgets, prompts, dialogue/story text, simple menus.
5. Gameplay kit: items, inventory, stats with timers, events, save/load.
6. Particles.
7. Night sky and full day-night cycle.
8. `motor play` scripted playtests.
9. Cameras: third person and top-down.
10. Characters: rigid-part humanoids and creatures, then skeletal animation.
11. Physics: raycasts and triggers, then rigid bodies, then vehicles.
12. AI: state machines and grid pathfinding.
13. LOD/impostors, AO.
