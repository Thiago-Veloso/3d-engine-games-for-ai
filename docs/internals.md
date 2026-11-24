# Engine internals (for the engine developer)

## Frame

`engine/engine.js` owns the loop: `world.update(dt)` (systems, including the animation system at order -10), the active controller (the game's object) or `player.update` (built-in walker / fly), `envAnim.update` (environment transitions and keyframes), `audio.update` (voice gains and pans), `renderer.render(world, camera, env)`, HUD. Colliders are world records (`{ type, x, z, hx, hz | radius, yaw, bottom, top, walkable, enabled, name, surface, owner }`) in `engine.colliders`, a `Colliders` set (`scene/colliders.js`) with an 8 m XZ grid: `near(x, z, r)` and `alongRay(o, d, max)` return candidates, records bigger than 256 cells are always candidates, `update(rec)` re-indexes a moved one. Each record may have an `owner` entity: `world.onDestroy` hooks remove an entity's colliders and its asset's lights, and `setAsset` replaces them. `scene/player.js` resolves floors (terrain + walkable tops reachable within `stepHeight`) and pushes out of walls on XZ; `scene/controllers.js` has the input helpers (`Wheel`, `Pointer`) and screen picking; `animation/animation.js` is `scene.animate`. `engine/debug/api.js` is `window.engine`, the stable contract the CLI and agents use: extend it, never break it.

The renderer is split by concern; each module adds its methods to `Renderer.prototype` (`renderer.js` lists them), so `renderer.x` works for all and a change usually touches one file:

| File | Holds |
|---|---|
| `render/renderer.js` | the `Renderer` (constructor, `QUALITY`, `setQuality`), `render()` (the frame in order), timestamps (`submit`, `tsw`), dynamic resolution |
| `render/resources.js` | bind group layouts, built-in shader modules, default textures and samplers, `createMesh`, `createMaterial`, `writeMaterial`, render targets (`ensureTargets`), frame bind groups |
| `render/pipelines.js` | shader module variants and every pipeline, cached by key; `prewarm` |
| `render/batching.js` | static batches, in-place copy updates, static-to-dynamic promotion, instance upload, `matrixOf` |
| `render/visibility.js` | one visible list per view per frame (`collectVisible`, `cull`), terrain occlusion |
| `render/passes.js` | frame setup (sky, camera, lights, cascades, frame uniforms), shadow, reflection and main passes (`drawList` encodes a visible list), water, particles |
| `render/post.js` | bloom, tone map, the game's post effects |

`render()` per frame:
1. Batching. Rebuild static batches when `world.renderVersion` changed (bumped only by adding or removing `world.renderComponents`, `model` and `instances`, or the transform of an entity that has one; setting `world.version` also forces it): every `model` (static) and `instances` entity is grouped by (mesh, material) and by 24 m world cells; all matrices go into one storage buffer. `renderer.updateStatic(t)` rewrites one copy in place (`staticSlots` maps a transform to its buffer slots; cell bounds grow, and a copy that drifts more than 4 cells regroups) and only the dirty slot range is uploaded. `watchStatic` checks up to 256 static model transforms per frame and promotes one that changed to dynamic, with a warning. Dynamic models (`static: false`) are appended every frame.
2. Frame setup (`setupFrame`): sky (`render/sky.js`: when the sun moves, compute passes render the atmosphere into a 256x128 equirect with mips and a 32x16 irradiance map), camera matrices and frustum, lights, shadow cascades (`computeCascades`: 2-4 stable, texel-snapped ortho cascades in a depth array; far ones refresh every few frames), the reflection view.
3. Visibility (`collectVisible`): one list per view, built before any pass is encoded: `renderer.visible = { main, reflection, shadows: [per cascade due this frame] }`, each item `{ group, material, mesh (chosen LOD), first, count }`. `info().visible` reports their sizes.
4. Shadow passes, then the planar reflection (when there is water and quality allows: the scene with `view * reflectY(level)`, clip plane, mirrored winding).
5. Main pass: MSAA HDR (rgba16f), reversed-Z infinite projection (depth clear 0, compare `greater`), opaque groups in sorted order, water (premultiplied blend), sky last (`depth == 0`), particles.
6. Post: bloom (6-level down/up chain), tone map (ACES, grading, vignette, dithering), then the game's effects, to the canvas.

GPU timestamps (`stats.gpuMs`, `stats.passes`) are written only while measuring: `renderer.timing` (`?timing=1`, the CLI, the benchmark), `renderer.profiling`, or `env.dynamicResolution` (it adapts to the GPU time). Every frame of timestamps costs a query resolve and a `mapAsync` readback, which Safari pays dearly for. Targets (MSAA color, depth, reflection) keep one cached view each; the shadow array has one layer per cascade in use.

Culling and detail (`visibility.js`): cell bounding spheres against frustum planes (main, reflection, each cascade); `maxDistance` per material; terrain occlusion per cell in the main view (`hiddenByTerrain`, heightmap ray march to the cell's top corners); tiny-object culling by projected size (`QUALITY.tinyPx`); automatic LOD chosen per cell from `mesh.lods` (built in `tools/mesh/lod.js` at asset load) with distance in mesh radii times `QUALITY.lodScale`, biased coarser for shadows and reflections. Shadow cascades refresh at `QUALITY.shadowInterval` frames. `renderer.skip` (a Set) turns parts off for profiling: passes (`shadows`, `reflection`, `water`, `sky`, `particles`, `bloom`), material classes named by their fields (`alphaTest`, `maxDistance`, `terrain`, `opaque`; `foliage` and `grass` still work as aliases) and engine savings (`lod`, `occlusion`, `tiny`).

## Validation, issues and debug views

`core/validate.js`: schemas of the authoring options (material, environment, add, instances, light; keep them in step with the docs), `checkKeys` (unknown keys warned once with the closest name), and the issue log `issues` (`warn`, `reportError`) that `info().errors` / `info().warnings` and the CLI read. WebGPU uncaptured errors, device loss and shader compilation errors (`renderer.compile(code, label)`, with the offending line) go to `reportError`; the CLI exits 1 on any. Create every shader module through `compile`.

Debug views (`renderer.debug`, `setDebugView`): shader variants of the mesh and terrain modules (`debug` option in `shaderModule`, code in `shaders/mesh.js` `debugFirst` / `debugSurface` / `cascadeTint`), compiled only while a view is on; `lod` picks a variant per `mesh.lodLevel`; `overdraw` is an additive pipeline without depth test; `wire` draws a line-list overlay from edge lists read back once per mesh from its index buffer (index buffers have COPY_SRC). Raw views skip water, sky, particles, bloom and effects, and the tone map passes them through (`P.b.w`).

## Audio

`engine/audio/audio.js` (`engine.audio`): voices are plain records; the AudioContext is created on the first gesture. Chain per voice: AudioBufferSource -> Gain (volume x `attenuation(distance)`) -> StereoPanner (`spatial()`: pan from camera yaw) -> master Gain -> limiter -> destination (+ analyser). No PannerNode/listener: distance and pan are computed in JS so live play, `audioMeasure` and the reported `level` agree. Positional loops beyond `maxDistance` stop and restart at their virtual playhead. `synth.js` holds the pure DSP toolkit and `renderRecipe` (32 kHz Float32Arrays); the engine ships no recipes. Recipes defined with `module` + `export` render in `synth-worker.js` (it imports the game's module by URL); others render on the main thread.

## Shaders

`render/shaders/common.js`: `Frame` uniform (keep `FRAME_FLOATS` and `frameData()` in sync), sky lookups, fog, shadows, PBR (`shade()`). `mesh.js`: standard material (tangent-space normals from vertex tangents when the mesh has them, else a per-pixel cotangent frame), terrain (4 layers, vertex color weights), shadow pass. Mesh and terrain modules are built per variant (`Renderer.shaderModule(kind, mat, { clip, alpha })`): the reflection clip plane and the alpha test are compiled in only where needed, so opaque surfaces in the main pass have no `discard`, which would turn off hidden-surface removal on Apple GPUs (Safari and Chrome on Macs). Keep it that way: never add a runtime-branch `discard` to a shared shader. `particles.js` (`particlesWGSL(hooks)`: the built-in shader or one per emitter `shader`; emitter uniform 128 bytes with 8 `params`), `sky.js`, `water.js`, `post.js` (tone map: ACES, then grading that is neutral by default). Bind groups: 0 frame (+ instances storage), 1 material. Pipelines are cached by key in `Renderer.*Pipeline()`.

Layouts (`render/layouts.js`, one table each, used by both the buffers and the WGSL): vertex = base 48 bytes (position 3f, normal 3f, uv 2f, color 4f: rgb tint, a = wind weight) plus the mesh's optional attributes in fixed order and fixed shader locations (tangent 4f at 4, uv2 2f at 5, joints 4f at 6, weights 4f at 7). `mesh.layout` ('' or e.g. 'tangent,uv2') keys the shader variants and pipelines; materials record the layouts they are drawn with (`mat.layouts`) so `prewarm` compiles them all. Material uniform = `MATERIAL_FIELDS` (color, pbr, extra, emissive, layers, user[4]: 16 floats), packed by `packMaterial` and declared by `materialWGSL()`; bind group 1 also has 4 extra texture slots (`userTex0..3`, bindings 5-8, `material.maps`). Add a field or a slot there, never by hand in a shader. Normals go to world space with the cofactor of the instance matrix (inverse-transpose up to scale, sign-corrected for mirroring); triplanar runs in the object frame scaled per axis.

## What belongs in the engine

General tools with an AAA ceiling only (ENGINE.md, section 1): rendering, geometry and texture toolkits, animation, audio DSP and mixing, input, picking, the built-in dev navigation, measurement and test tools. Nothing chewed or game-specific: no UI widgets, gameplay kits, presets, prefab controllers or behaviors, game sounds, texture recipes or object generators. Those are written by each game in `games/<g>/` (gameplay.md).

## Adding a feature

1. Smallest change that a game needs now. Data first (component or env field), then the system or render pass.
2. Keep authoring APIs declarative and documented in `docs/` in the same change.
3. New per-frame logic: a system (`world.addSystem`). New render effect: a pass in `render()` and a quality flag in `QUALITY`.
4. Verify on `games/sandbox` and on a heavier test scene when the change is about scale, with `shot` and `profile` before and after; report the GPU ms difference.

Planned next: see the build plan in `ENGINE.md` (section 3).
