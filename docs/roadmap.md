# Roadmap: every kind of 3D game

> The current plan and its order live in `PLAN.md` (`ENGINE.md` section 10 holds the finished v1 plan); they override this page. Everything that exists, with entry points and costs: `capabilities.md`. Since 2026-11-23 the engine gives only general tools: game pieces (UI, inventory, stats, interaction, prefab cameras, presets, game sounds, texture recipes, vegetation generators) were removed and are written by each game (gameplay.md).

The engine grows when a game needs something. This page shows what each kind of game needs, what exists, and the order we build the rest. Status: ✅ exists, 🟡 partial, ⬜ missing.

## Capabilities

| Area | Capability | Status | Needed by |
|---|---|---|---|
| Rendering | PBR, sun, sky, shadows, fog, water, bloom | ✅ | all |
| Rendering | Local lights (point, spot): hundreds, clustered, with shadows from an atlas; ambient volumes for interiors | ✅ (rendering.md) | interiors, night, torches, any indoor game |
| Rendering | Anti-aliasing: MSAA or TAA (motion vectors for moving and skinned things) | ✅ (rendering.md) | all |
| Rendering | Glass, liquids, see-through surfaces (sorted, refraction, Fresnel) | ✅ (rendering.md) | interiors, props, water features |
| Rendering | Reflections: baked probes (parallax), screen-space reflections, ray-traced mirror and glossy reflections | ✅ (rendering.md) | interiors, wet or polished surfaces |
| Rendering | Bounce light: irradiance volumes (DDGI: ray-traced probes with visibility, relocation, dynamic or baked), at every quality; camera cascades on by default (interiors lit only through their openings with no setup) | ✅ (rendering.md, Irradiance volumes; per-pixel ray-traced bounce light `rayTracing.gi`) | interiors, any lit space, time of day indoors |
| Rendering | Night sky (moon, stars) | ✅ tools: the game draws stars and moon with the sky hook and `glow`, a `directional` moon lights and shadows (scene.md, Sky tools; `games/sandbox/night-sky.js`) | survival, open world |
| Rendering | Ray tracing (software, WebGPU compute): sun shadows, AO, reflections, bounce light, each replacing its raster equivalent; path-traced reference | ✅ (rendering.md; local light shadows, streamed cells ⬜) | any game that offers it as a setting |
| Rendering | GPU particles (area, column, burst; every look from explicit fields) | ✅ | almost all |
| Rendering | Ambient occlusion (GTAO) / interior ambient | ✅ (rendering.md) | interiors, cities |
| Rendering | LOD and impostors for far objects | ✅ (automatic QEM LOD by projected error, octahedral impostors per asset: rendering.md) | open world, forests |
| Rendering | Meshlets with GPU culling ("Nanite lite") | 🟡 (opt-in per material: frustum, normal-cone and per-copy LOD on the GPU, one indirect draw per batch ✅; occlusion culling, shadow passes, continuous cluster LOD ⬜) | dense meshes in numbers |
| World | Terrain, scatter, water (vegetation built by each game) | ✅ | outdoor games |
| World | Removing / changing instances at runtime | ✅ | survival, sandbox, RPG |
| World | Streaming of cells (levels, hysteresis, worker builds, per-frame budgets), regions, terrain tiles, floating origin | ✅ (streaming.md; batched far impostors, region compaction ⬜) | open worlds, flight, driving, large maps |
| World | Level loading and switching (background preload with progress, unload frees what a level made), time control (scale, groups, hitstop, slow motion, pause, fixed deterministic tick), snapshots and save files | ✅ (gameplay.md, Levels; Time and state) | most games |
| Rendering | Orthographic cameras, viewports and split screen, cameras into textures (monitors, mirrors, minimaps), volumetric fog and light | ✅ (scene.md, Cameras, views and render targets; rendering.md, Volumetric fog and light) | isometric and strategy games, couch co-op, interiors, horror, any game with air |
| Player | Built-in first person walk and fly (also the dev navigation) | ✅ | FPS, exploration |
| Player | Walking on objects (decks, stairs, floors, slopes; a capsule character controller) | ✅ | all walkable games |
| Cameras | The game's own controller object, input helpers, screen picking | ✅ (third person, top-down, orbit, paths are game code) | action, platformer, strategy, racing |
| Characters | Characters and creatures from code: skeleton, automatic weights, code clips (the look is each game's) | ✅ (animation.md) | any game with people or animals |
| Animation | Any property: tweens, keyframes, easing, loops, events (`scene.animate`) | ✅ (animation.md) | all |
| Animation | Skeletal animation (GPU skinning, clips, cross-fades, blends, layers, root motion, IK, animation LOD) | ✅ (animation.md; morph targets, cloth, ragdolls ⬜) | characters |
| Animation | Animation craft tools: `motor anim` review sheets (onion skin, arcs, contacts, slide, pops, frame-rate check), `motor animcheck` automatic verifier (ground, skating, interpenetration, tools, joint limits, pops, posture, visibility, rates, reference comparison), foot-lock, spring bones, pose library and mirroring, 2D blend spaces and state machines, inertialization, gait generator for N legs | ✅ (animation.md; motion matching, full-body IK ⬜) | characters, creatures |
| Physics | Collision world, queries (ray, shape cast, overlap), layers, triggers, rigid bodies, joints, character controller | ✅ (physics.md; continuous collision ✅; ragdolls ⬜) | action, puzzle, platformer, any game with things that fall or are pushed |
| Physics | Vehicles | ⬜ | racing |
| AI | Navigation: navmeshes baked from the collision world in workers (agent sizes, areas and costs, off-mesh links), paths, crowds with avoidance, streaming and carving (navigation.md); NPC behaviors are game code | ✅ navigation | RPG, action, strategy |
| Audio | Positional mixer, loops and one-shots, DSP toolkit for the game's recipes, worker rendering | ✅ (scene.md, Sound) | all |
| Audio | Sound files (decodeAudioData) | ✅ (import.md) | all |
| Audio | Synthesis toolkit (modal, granular, band-limited oscillators, filters, shaped noise), effects (EQ, compression, limiter, saturation, delay, convolution with game-made rooms), buses, sends, ducking, snapshots, meters, two-ear spatial audio, Doppler, occlusion by rays, reverb zones, offline render and analysis (`motor audio`) | ✅ (scene.md, Sound; tools.md, Judging sound) | all |
| Audio | Music system (sample-accurate beat clock, sections of stems, transitions on beat, bar or end with stingers, states and params), recorded audio (streaming, loop points, variation by pitch, timing, takes and layers) | ✅ (scene.md, Music; Variation, loop points and streaming) | all |
| Assets | Import: glTF/GLB models, image textures, KTX2 compressed textures (BC, ASTC, ETC2) | ✅ (import.md; Basis/Draco/meshopt need decoders, not shipped) | any game with outside assets |
| Assets | Modeling in code: signed distance shapes with smooth booleans meshed with sharp features, mesh booleans, automatic uvs, inspection, see-each-step views | ✅ (modeling.md; sculpting brushes, texture baking to the atlas ⬜) | every game: all its objects are modeled by agents |
| Input | Action mapping in contexts, keyboard, mouse (pointer lock, raw), gamepad (dead zones, rumble), touch gestures, rebinding with save and load, device prompts, headless injection | ✅ (input.md) | all |
| Assets | Textures and materials: GPU texture recipes (WGSL, milliseconds per set, JS recipes as fallback with the same bytes), layered materials (masks by vertex color, texture, facing, altitude, noise, WGSL; height blending; up to 8 layers), texture inspection (channel, mip, texel, tiling, layers views; `motor texture`) | ✅ (assets.md; surface features: anti-tiling, detail maps, parallax occlusion, baked maps from dense meshes or SDF (modeling.md), per-pixel terrain layers, GPU block compression ✅; image textures as layers, skin/cloth/hair shading models ⬜) | every game: every surface |
| Tools | Persistent caches (JS texture recipes, levels of detail, modeling jobs) keyed by the code and everything it imports, with size caps; `?cache=0`, `engine.clearCaches()`; progressive textures | ✅ (tools.md) | all |
| Tools | `motor profile`: cost per feature, top materials, budget | ✅ | all |
| Rendering | Automatic LOD (QEM with seams, switched by measured error), terrain occlusion, tiny-object culling, cascade caching, optional dynamic resolution | ✅ | everyone |

## Fixed assumptions to remove (generality)

| Today | Becomes |
|---|---|
| The player is always a first-person walker (✅ done) | Pluggable controllers: the built-in first person or fly, none, or the game's own object |
| Player speeds, gravity, jump, eye height fixed (✅ done) | All configurable per game |
| Debug keys (F, H, [, ], 1-5) always on (✅ can be off or remapped) | Off unless enabled; games map their own actions (keyboard, mouse, gamepad) |
| Sky and sun always on (✅ done) | Optional: no sky, a color or gradient background, no sun (space, caves, indoor games) |
| Fixed post chain (✅ done) | Game-defined post effects (WGSL) on top: health as screen tint, underwater, stylized looks |
| Fixed material shader (✅ done) | Custom material shaders per game: vertex, surface and color hooks |

## Order

The build order is in `PLAN.md` (sections 4 and 7; `ENGINE.md` section 10 for v1 and what each step left under its **Remains**). Each item is done by the engine owner (or an engine-developer agent), committed, documented in `docs/`, and measured with `profile` and the benchmark.
