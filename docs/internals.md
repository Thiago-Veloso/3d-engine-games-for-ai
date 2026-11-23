# Engine internals (for the engine developer)

## Frame

`engine/engine.js` owns the loop: `world.update(dt)` (systems), `player.update`, `interaction.update` (focus and hint), `audio.update` (footsteps, voice gains and pans), `renderer.render(world, camera, env)`, HUD. Colliders are flat world records in `engine.colliders` (`{ type, x, z, hx, hz | radius, yaw, bottom, top, walkable, enabled, name }`); `scene/player.js` resolves floors (terrain + walkable tops reachable within `stepHeight`) and pushes out of walls on XZ; `scene/interaction.js` does the view-ray focus with a box-collider occlusion test. `engine/debug/api.js` is `window.engine`, the stable contract the CLI and agents use: extend it, never break it.

`engine/render/renderer.js` per frame:
1. Rebuild static batches when `world.version` changed: every `model` (static) and `instances` entity is grouped by (mesh, material) and by 24 m world cells; all matrices go into one storage buffer. Dynamic models (`static: false`) are appended every frame.
2. Sky (`render/sky.js`): when the sun moves, compute passes render the atmosphere into a 256x128 equirect (with mips) and a 32x16 irradiance map.
3. Shadow cascades (`computeCascades`): 2-4 stable, texel-snapped ortho cascades in a depth array.
4. Planar reflection (when there is water and quality allows): the scene with `view * reflectY(level)`, clip plane, mirrored winding.
5. Main pass: MSAA HDR (rgba16f), reversed-Z infinite projection (depth clear 0, compare `greater`), opaque groups in sorted order, water (premultiplied blend), sky last (`depth == 0`).
6. Bloom (6-level down/up chain), then tone map (ACES, grading, vignette, dithering) to the canvas.

Culling and detail: cell bounding spheres against frustum planes (main, reflection, each cascade); `maxDistance` per material; terrain occlusion per cell in the main view (`hiddenByTerrain`, heightmap ray march to the cell's top corners); tiny-object culling by projected size (`QUALITY.tinyPx`); automatic LOD chosen per cell from `mesh.lods` (built in `tools/mesh/lod.js` at asset load) with distance in mesh radii times `QUALITY.lodScale`, biased coarser for shadows and reflections. Shadow cascades refresh at `QUALITY.shadowInterval` frames. `renderer.skip` (a Set) turns features off for profiling.

## Audio

`engine/audio/audio.js` (`engine.audio`): voices are plain records; the AudioContext is created on the first gesture. Chain per voice: AudioBufferSource -> Gain (volume x `attenuation(distance)`) -> StereoPanner (`spatial()`: pan from camera yaw) -> master Gain -> limiter -> destination (+ analyser). No PannerNode/listener: distance and pan are computed in JS so live play, `audioMeasure` and the reported `level` agree. Positional loops beyond `maxDistance` stop and restart at their virtual playhead. `synth.js` holds the pure DSP and recipes (32 kHz Float32Arrays); built-ins render in `synth-worker.js`, one-shots render on the main thread if not preloaded.

## Shaders

`render/shaders/common.js`: `Frame` uniform (keep `FRAME_FLOATS` and `frameData()` in sync), sky lookups, fog, shadows, PBR (`shade()`). `mesh.js`: standard material, terrain (4 layers, vertex color weights), shadow pass. `sky.js`, `water.js`, `post.js`. Bind groups: 0 frame (+ instances storage), 1 material. Pipelines are cached by key in `Renderer.*Pipeline()`.

Vertex format (48 bytes): position 3f, normal 3f, uv 2f, color 4f (rgb tint, a = wind weight).

## Adding a feature

1. Smallest change that a game needs now. Data first (component or env field), then the system or render pass.
2. Keep authoring APIs declarative and documented in `docs/` in the same change.
3. New per-frame logic: a system (`world.addSystem`). New render effect: a pass in `render()` and a quality flag in `QUALITY`.
4. Verify on `games/sandbox` and on a heavier test scene when the change is about scale, with `shot` and `profile` before and after; report the GPU ms difference.

Planned next (build when a game asks): skeletal animation (skin + clips + blend tree as a system and a vertex path), physics (rigid bodies, ceilings and sloped colliders; the character controller has floors, steps and walls), music and sound files, reverb zones, in-game UI layer, LOD meshes, SSAO, glTF import for externally made assets.
