# Motor 3D: plan after v1

Written 2026-11-24 by the engine owner from the person's decisions. This is the working plan for the engine after the v1 checklist in `ENGINE.md` section 10. Read it with `ENGINE.md` sections 0-2. Keep it current: mark each part when done, add what each part reveals, never delete a decision without the person.

## 1. Target and philosophy (the person's words, condensed)

- **Target:** an engine at the level of a modern AAA open world (the person said GTA 6) in texturing, modeling, animation, lighting, audio, game configuration and logic tools. Do not economize on capability.
- **The user is an AI.** The engine gives general, essential, hard-to-build tools; game agents make every piece of content. No assets, presets, blueprints, widgets or behaviors in the engine. Not even a flashlight: a game may want any color, shape or aesthetic. Every tool is open, parameterized and has hooks; defaults exist only so something shows when a game sets nothing, and are fully replaceable. An alien green dusk must be as easy as an Earth one.
- **Do not derive engine work from one game's needs** without generalizing it. There is no test game now; the engine is verified with isolated quality tests (section 3).
- **Quality first, and in the details.** Little, done so well it never has to be redone. Small parts, each finished, reviewed and shown before the next.
- **Performance through smart techniques**, never by looking worse; visual tradeoffs are opt-in. Device-specific optimizations are chosen by capability detection (features, limits, measured behavior), never by brand, and never change the image.
- **Every browser**: Chrome, Safari, Firefox; desktop first.
- **A framework for everyone, on every machine.** Other people will build games with it on hardware from a thin laptop to a desktop with a large discrete GPU. The engine never blocks or hides a feature because a machine looks weak: every feature is available everywhere the browser can run it, with per-feature settings and quality levels. Each game offers its players graphics settings (ray tracing on or off, shadow and texture quality, upscaling, and so on) and its agents choose sensible defaults from the performance they measure; the engine helps them with data (detected capabilities, measured cost per feature), never with a decision. The M1 here is one low-end reference to measure on, not the limit of what the engine offers. Automatic optimizations by capability detection are fine only when they never change the image.

## 2. Working rules

- **No automated tests and no code comments**, in engine and games. Verification is critical review by eye with the engine's tools (screenshots from many angles and hours, filmstrips, profiles, inspection). Knowledge lives in `docs/` and in clear names.
- **Small parts.** Each part below is one delivery: built, looked at critically, committed, shown to the person with one image or number, then the next. A part that grows is split.
- **Critical review always.** Speed shortens a review, never skips it. The reviewer looks from everywhere, over time, against reality, and lists every flaw.
- **Machine load (the development machine is a MacBook Air M1, 8 GB, often in calls; this rule is about not freezing it, not about what the engine targets).** Before starting an agent, check `sysctl -n vm.loadavg` and `memory_pressure`. Run a second agent only when the 1-minute load is under 15 and free memory is above 30%, and only if the two touch different files (use worktrees). Agents do not wait for load before a render unless the 1-minute load is above 30. Only one headless Chrome at a time across all agents; close it after each look. Never leave dev servers running; start one only when the person wants to see something.
- **Agents' briefs** state tools, parameters and hooks, never a look. Each brief names its part, what done looks like, and asks for a report under 150 words with one image path.

## 3. Isolated quality tests (the loop that drives engine work)

Each test is made by the matching specialist agent using only the engine's tools and docs, in `lab/<test>/` (committed, so later tests build on earlier ones: the texturing test textures the chair of the modeling test; images go to `out/lab/<test>/`), then judged by a different agent (art-director or a reviewer) against real references, with no mercy. What fell short because of the engine becomes an engine part, built, and the test is redone until it is excellent. Each test is one small part.

1. **Model a chair** (asset-artist): real proportions for a 1.8 m body, real joinery, bevels, wear; separate parts where they are separate in reality. Judge silhouette, proportions, topology, how it sits on the floor.
2. **Texture the chair**: one material per real material (wood, metal, fabric), each with its own texture, correct PBR values, wear that follows use. Judge under several lights.
3. **Light the chair** in an interior and outdoors at several hours: does light fall on it the way it would on a real chair.
4. **Make it usable**: a body can sit on it, it can be pushed, it falls over and rests correctly (physics and animation tools).
5. **A rock, a tree, a patch of ground with grass**: organic modeling, bark, foliage, ground blending.
6. **A character**: modeling, skinning, a walk and an idle, IK on stairs.
7. **Sounds**: footsteps on three surfaces, a door, wind in trees, an impact; mixed in a small space.
8. **Water**: a pond with shore, from above and below.
9. **A night scene**: a dark sky made by a game through the sky hooks, a lamp, exposure.

## 4. Engine parts, in order

Status: [ ] todo, [~] doing, [x] done.

### 4.1 Cleanup
- [x] Remove automated tests (playtests, golden mode, `motor play`).
- [x] Remove the lake2 test game.
- [x] Remove every code comment; move the knowledge into `docs/`; rules updated (905c9e8..6c79599). Found: the full sandbox `shot` times out (before and after); `motor --help` exits 1.

### 4.1b Modeling and baking fixes found by test 3.1 (the chair)
- [x] Extrude with eased edges: profile extrusion with per-edge rounding and 2D corner rounding, for boards, rails and any machined or worked part. (`kit.extrude(poly, depth, { bevel, bevelShape, corners, maxEdge, levels, crease })`, true polygon inset; `games/sandbox/assets/eased-boards.js`)
- [x] `kit.triangulate` leaves holes when several points are collinear. (`tools/mesh/outline.js`: collinear runs and repeated points reinserted as fans, best-ear first, either winding; `kit.outline` 2D helpers)
- [x] `deform`, `bend`, `taper`, `twist` leave stale normals: recompute or transform them. (normals by the cofactor of the finite-difference Jacobian, tangents by the Jacobian; `games/sandbox/assets/deformed-bars.js`)
- [x] Automatic LOD gives no levels for a detailed multi-part model like the chair (12.5k): QEM must produce a proper chain. (error-cut levels, bounded attribute cost, seams relaxed with small pieces dropped for far levels: chair 10.8k, 6.9k, 750, 460, 290, 140; `lab/chair/lod-ladder.js`)
- [x] Atlas unwrap fills only 45% of the texture: better chart packing. (raster first-fit by chart shape: chair 52% to 61%, stump 37% to 51%, box 52% to 74%; the rest is padding around thin bevel charts: chart segmentation that merges bevels with faces would gain more)
- [x] Bake: ambient occlusion noisy at 16 samples and slow at 64 (189 s); add denoising and speed (GPU bake), and fix the 3% of texels whose rays miss the high-poly (cage or ray distance). (bands of rows baked in every worker at once, per-texel hashed rays so the split never changes the result, edge-aware texture-space denoise on the source's hit points: 16 rays denoised error 6.5 vs 8.8 raw, 64 raw 4.6; misses recovered by a growing cage then nearest point: 685 of 23k to 0; chair 512 bake 3 s in the browser. GPU bake not done: it would leave Node and determinism; revisit with 4.8 ray tracing)
- [x] Viewer for lab assets: load assets from `lab/`, set camera views and lens from the CLI, show a reference human figure of a given height. (`motor view --asset lab/<t>/<m> --views ... --lens ... --figure ...`; `lab/chair/views.json`)
- [x] Part names and hard-edge (smoothing group) normals in the kit. (`mesh.named`, `parts()`, `part()`, names kept by merge and reported per part by `inspect`; `computeNormals({ crease, groups })`; `games/sandbox/assets/smoothing.js`)
- [x] `inspect` reports long bevel strips as slivers: judge slivers by angle and size, not ratio alone. (sliver = a corner over 175 degrees or narrower than `minFeature`; narrow strips counted as `thin`, drawn cyan in `view --inspect`; it found near-duplicate points from fillets on almost straight corners, now skipped)
- [x] `lab/chair/chair.js` rebuilt on the kit (`extrude` with bevels, `outline`, `deform`, named parts); `lib.js`, `figure.js`, `look.mjs` removed (the viewer and `lab/chair/views.json` replace them). Same chair, 9.6k triangles, closed, no issues outside the SDF seat (37 slivers from SDF meshing: open). Found on the way: fans over collinear runs folded under later deforms; `triangulate` now flips edges toward Delaunay.
- [x] Trim sheets: tools to author a shared texture of strips (edges, planks, bevels) and map many assets' faces to it, the way large games save texture memory. (`trimSheet`/`trimWGSL` shared by recipe and asset, `trim()` in the WGSL toolkit, `kit.trim.map` with per-chart strip rules, fit or scale; `games/sandbox/assets/trim-bench.js`)

### 4.1c Texturing fixes found by test 3.2 (the chair's surfaces)
- [x] Viewer lighting: set sun, sky, weather, time and local lights for an asset from the CLI (replace `lab/chair/lights.mjs`). (`view --env --lights`, named `--lighting @file` with `--lit`, per-view `lighting`/`env`/`lights`, `--rendering`; each picture starts from the viewer's environment; contact sheets settle TAA; `lab/chair/lighting.json`, `surface-views.json`, `macro-views.json`)
- [x] Texture compression per asset or material (not only a scene-wide switch before load), and a per-asset texture memory figure in `inspect`, `view` and the debug API. (material `compress`, asset `compress`; `inspect` estimates `textures`, `view` reports what is on the GPU, `--compress`; `engine.assets()` `textureMB`, `engine.assetTextures()`. The chair game version: 32.7 MB, its occlusion map loaded twice (item 5); hero compressed 78 MB, 2048 because of the detail map (item 4))
- [x] Layers that can lighten, not only multiply: blend modes (multiply, screen, overlay, replace, add) for albedo, roughness and normal. (layer `blend`: one mode or `{ albedo, roughness, normal }`; albedo blends on the authored sRGB values so overlay with mid gray is neutral; normal `replace`, `over`, `keep`; defaults keep the old behaviour; `games/sandbox/assets/blend-modes.js`)
- [x] Detail maps with their own resolution, independent of the base texture. (`detail.size`: own texture arrays bound at material bindings 11-13 when the device has the slots, shared by the material's sized details; `games/sandbox/assets/detail-size.js`; memory listed as `detail albedo/normal/orm`)
- [x] One texture bound once when it serves several roles (occlusion and a mask). (map slots compared by source and decode mode, `as` aside, and against `maps`: the chair's occlusion map now one slot and one texture)
- [x] Texture recipes that can read 3D position (and object space), so grain and patterns continue around corners: triplanar and volumetric recipes. (solid GPU recipes: `solid: true`, `pos`/`nrm`/`inside` in scope, baked on the GPU over a mesh's atlas (`kit.tex(..., { solid: 'uv2' })`, material `mapping: 'uv2'`), positions rasterized in uv space and dilated into the gutters, normals from the height's slope in meters (`relief`); 3D toolkit `noise3`, `fbm3`, `ridged3`, `worley3`, `warp3`, `triw`; `games/sandbox/assets/solid-block.js`. Found: magnified thin lines show texel steps up close (item 10))
- [x] Sky ambient light not refreshing when the environment changes from night to day. (the sky and its ambient refresh correctly: night then day gives the same pixels as day alone; the cause was `setEnv`/`scene.environment` merging shallowly, so a night's `sky.ambient` and `exposure` stayed. Now nested settings merge, `null` removes one, `{ replace: true }` sets the whole environment; the viewer uses it)
- [x] Atlas unwrap crashes at low resolution. (the packer's grid had too few cells for hundreds of padded charts and placed nothing; now it tries single-texel cells and smaller padding, keeps the best, and fails with a clear message only when nothing fits: chair at 256 filled 0.61 instead of 0.03, at 128 0.35 instead of a crash)
- [x] `occlusion` debug view ignores baked occlusion. (the view reads the final AO, baked included; what hid it was the chair's 256 atlas filled to 3% (item 8), so its bake was a few texels per chart. Found and fixed: a textured layer replaced the baked AO; baked occlusion now multiplies after the layers)
- [x] Close-up quality: pores and fine detail that hold under 20 cm (detail at a smaller scale, better filtering), so a hero asset is excellent close. (cubic B-spline magnification on magnified pixels, `magnify`; detail `antiTiling` so a fine detail repeated close never shows its grid; with `detail.size` (item 4) a detail of pores can be fine and crisp at any base size. Not done: a second detail level and specular anti-aliasing of normal maps at distance)
- [x] The chair redone on the new tools (`lab/chair/textured.js`, `wood.js`): one solid oak recipe (`oakSolid`, pith and grain axis per part in vertex colors read as data) baked over the atlas, so grain runs around every corner, pegs show walnut end grain, the seat's rings follow the carving; game version one material 2048 compressed with a sized, anti-tiled fibre detail; hero two 2048 atlases. The test-3.2 version is kept as `textured-v1.js` / `wood-v1.js`, and the trim versions as modes `trim` and `trim-hero`. Engine additions on the way: material `vertexColor: 'data'`, `col` in solid recipes, detail `antiTiling` options.
- [x] Viewer comparison: `view --asset a,b` and `view.html?asset=a,b` put several assets side by side at the same scale and light, labeled, with per-asset params and memory (serves 4.3's object comparison).

### 4.1d Follow-ups from the chair fixes
- [x] The normal-error bound in mesh simplification (default 3 degrees) multiplied triangle counts on organic SDF shapes (stump 1.9k to 16.8k, mushroom 4k to 10k, chair seat 1.3k to 3.6k). Keep the smooth shading at a sane cost: spend triangles only where large triangles would visibly break shading (shallow curvature under grazing light), let baked normal maps carry the rest, and make the bound a per-asset choice with the cost reported. (The wedges came back with distance because the automatic levels were cut and switched by position error only. Now: object-space baked normals (`kit.bake(..., { space: 'object' })`, material `bake.space`) carry the dense source's shading to every level, whose levels are then cut by geometry alone; without such a map, levels are cut with a visibility-weighted shading bound and switched by shading error too (`lod.shading`, `shadingPixels`); relaxed levels keep triangles in one uv chart; the mesher bound applies only where a wedge would be wider than `normalsSize` voxels (4). Chair seat 3.6k to 1.3k with the map, chair levels 9.8k, 7k, 778, 428, 274, 138, seat sheen intact on every level; stump 5.6k, mushroom 9.7k. `view --lod all`, `--zoom`, Z in the viewer, LOD labels; how to judge levels in tools.md and performance.md)
- [x] `view.html` opened by hand starts in walk mode at (0, 1.6, 5) facing away, with nothing in view (draws 0); it should frame the asset like `motor view` does. (it framed only once the asset finished building, seconds later; now fly mode and a framing camera at once, a building status, then the asset framed unless the person already moved)
- [ ] Jagged shadow edges on grazing light at small objects (shadow-map resolution near the camera).
- [x] Shadows detached from the chair in sun: peter-panning, thin legs lost, no contact at the feet. Bias by texel size and slope, tighter near cascade (and fitted to the asset in the viewer), thin casters kept, screen-space contact shadows (4.4). (cause: a constant receiver bias of about 17 cm in light depth and a caster slope bias clamped only at metres; now one texel of bias in meters plus a slope-scaled normal offset, no caster bias, cascades split 92% log so the first covers about 5 m at 4 mm a texel instead of 17 m at 14 mm, `contactShadows` rendering feature, on in the viewer. Not done: a cascade fitted to a chosen object; a small dark fringe beside a leg foot from the contact march)
- [ ] Without an object-space normal map, smooth or relief-rich assets keep their finest level far (stump: 5.5k until about 70 px tall), the honest cost of shading carried by geometry. An automatic object-space normal map baked from level 0 for meshes with an atlas would let every asset cut levels by geometry.
- [ ] Relaxed levels extend a chart's uvs over corners that leave it: small patches of the wrong texture on leg ends at the coarsest levels.
- [ ] The inspection zoom does not bias texture mips: textures look slightly sharper zoomed than in play.

### 4.1e Left open after 4.1d
- [x] Simplest LOD levels show small wrong-texture patches on leg ends. (relaxed levels chose each triangle's uv chart by the charts its corners touched and charts were split by `uv2` only: a face whose corners sat on a collapsed bevel took the bevel's chart and stretched it, or the atlas's neighbours, over the whole face; now charts are continuous in every uv set, each triangle takes the chart under most of its area, outside corners continue from the chart's nearest point: chair at 778 tris 12% to 1% of area on wrong texels, 428: 13% to 1.6%, 274: 15% to 3.6%; `out/lab/chair/4.1e/legend-*.png`)
- [x] Inspection zoom does not adjust texture mip selection. (`frame.misc.w` = log2(zoom) on the main pass; `viewMipBias()`/`viewMipScale()` bias every material sample: textureSample becomes textureSampleBias, gradients are scaled; `out/lab/chair/4.1e/zoom-*.png`)
- [x] Contact shadows leave a small dark fringe at a foot. (rays passing just behind the foot were counted as blocked within a 6 cm thickness, the pixel's own depth was tested at antialiased silhouettes, and the march projected without the TAA jitter the depth was drawn with: own pixel skipped, jittered projection, an occluder counts only within the distance the ray has travelled and within 2 cm plus two pixels; `out/lab/chair/4.1e/contact-*.png`. Found: the same view rendered twice can show different sun shadows (cascade refresh timing), see 4.1e item 4)

### 4.1f Shadow quality (the person: better shadows are important)
- [~] Soft, clean sun shadows: quality filtering (rotated disk, TAA-friendly), contact-hardening penumbra (PCSS) from a light size the game sets, texel density near the camera, no shimmer; quality levels with measured cost.
- [ ] Virtual shadow maps (the approach of modern AAA engines): one very high virtual resolution split into pages, only the pages the screen needs rendered and cached, so shadows stay sharp from a pebble at the feet to a mountain far away without cascade seams; evaluate feasibility and cost in WebGPU.
- [ ] Local light shadows at the same quality (spot and point: filtering, penumbra, contact).
- [ ] Shadows from translucent and colored surfaces (glass, leaves letting light through), and soft shadows from area lights.
- [ ] Ray-traced shadows as the top tier (4.8), with this raster path as the fallback.

- [x] Sun shadows soft and clean (asked after the three): contact-hardening PCSS on Vogel disks with per-pixel (TAA: per-frame) rotation and per-tap receiver-plane bias, `rendering.shadows { samples, blockers, softness, minRadius, split, distance }` with quality defaults, cascades 97% log (first about 2.5 mm a texel at medium), blended at their ends, cached cascades redrawn when the view leaves a 10% margin (the same view rendered twice showed different shadows), contact shadows only where the shadow map is lit (no hard dotted edge in a penumbra); `shadowFilter` in `profile`: 0.4 ms medium, 0.6 ms high (sandbox); `out/lab/chair/4.1e/shadows-*.png`.
- [x] View modes on a key (V): lit, wire, wire by LOD, wireframe. (`debugKeys.view`, also in `view.html`; `?debug=wire|wirelod|wireframe`, `shot`/`view --debug`; the HUD shows mode, triangles and the LOD of the largest asset in view; wire edges brighten what is under them, no bloom; screenshots wait for edge buffers; `out/lab/chair/4.1e/view-modes.png`)

### 4.2 Sky (first part done in c45d9ac)
- [x] Parametric atmosphere (planet radius, height, Rayleigh, Mie, absorption), physical twilight, sun disk settings, extra directional lights (3, 2 with shadows), shadow caching for a moving sun, sky hooks (`renderer.setSky`).
- [ ] Bug found by the sweep: the sandbox renders all black at 18.5 h (likely the same twilight bug), and the view from (-28, 72) is black at low quality only.
- [ ] Bug: the sky goes black about 8 degrees below the horizon even with +16 stops (multiple scattering or LUT range below the horizon).
- [ ] Auto exposure as an opt-in tool: GPU luminance histogram, min/max EV, separate up/down speeds, metering weights, compensation curve; the game's manual exposure still possible. Check lamps at night read correctly with it (bloom and emissive energy).
- [ ] A sandbox example of a game-made night sky through the hooks (stars and moon written in the sandbox, not the engine).

### 4.3 Observation for the AI (agents debug, measure and judge with data)
- [ ] `motor audit`: JSON offenders with coordinates and names: floating or sunk objects (gap to floor/terrain), interpenetrating meshes, colliders that do not match the visible shape, sizes wrong for a body of the game's stated height (doors, steps, ceilings, seats, tables), physically implausible albedo/roughness/metalness, different assets sharing one material or texture, broken geometry (degenerate, inverted, open where it should be closed, ropes and thin parts that kink).
- [ ] Live session: `motor session start` keeps one server and one Chrome page; `shot`, `eval`, `stats`, `profile` attach and reload only changed modules. Also receives live telemetry when the person plays in their own browser.
- [ ] Pick by pixel: `engine.pickPixel(x, y)` returns entity, asset, part, material, LOD; `shot --labels` writes names over objects.
- [ ] Sweep: `shot --sweep` over cameras x hours x qualities, with automatic eye-height viewpoints across the walkable area; one labeled contact sheet.
- [ ] Flicker and pop detector over N frames: heat map and numbers (z-fighting, shadow acne, LOD pops, TAA shimmer, streaming pops).
- [ ] Profile along a path: p95/p99 frame time, each hitch with place and cause (pipeline compile, texture build, streaming, GC, upload); `--compare before.json` prints only differences.
- [ ] Light numbers on every shot: luminance histogram, % clipped and % crushed, exposure per screen region, color cast, NaN or black pixels, a plain flag.
- [ ] Schemas with types, ranges and units as the single source: errors name the game file and line; `motor api <topic>`; CLI help generated from it.
- [ ] Object comparison sheets: the pieces of a scene side by side at the same scale and light, to see sameness or misfit.

### 4.4 Performance and stutter
- [ ] Asynchronous pipeline compilation (`createRenderPipelineAsync`), prewarm every variant behind loading, fallback until ready: no compile mid-frame.
- [x] Render resolution decoupled from window size and pixel density (done: `rendering.resolution` scale, pixels or frameMs with min/max; quality default density per CSS pixel capped by the display; `upscale: 'browser'` default, `'sharp'` Catmull-Rom with anti-ringing and sharpness, about 1-2 ms at 2880x1800 on M1; drawn pixels in HUD, `rendering().resolution`, `profile`; `res=`/`upscale=` URL parameters; `--window --dpr` on page commands. Found: per-pass GPU times in `rawPassTimes` are cumulative from the frame start on M1, only `gpuMs` and skip A/B are reliable): today the quality presets multiply the window by up to 2x on Retina screens (ultra: maxDpr 2), so a full Chrome or Safari window draws 2 to 3 times the pixels of the small Claude browser pane, which is why the same scene holds 60 fps there and stutters in a full window. Give games a render-resolution setting (fixed pixel count, percentage, or target frame time), from low up to the display's full limit (window size times devicePixelRatio, the most a browser exposes; on the person's MacBook Air that is 2880x1800 at the default scaling, for a 2560x1600 panel) with high-quality upscaling to the screen, and report the drawn pixel count in the HUD and `profile`.
- [ ] Unexplained regression after 250916a, measured once at 1440x900 CSS, dpr 2: sandbox high 10.9 to 18.3 ms GPU, stress medium 11.8 to 16.9 (main and shadow passes slower, measured with the sharp upscale then default); rerun and find the cause before anything else in 4.4.
- [ ] Stress at high is not pixel-bound (about 40 ms even at 0.6 resolution): the biggest named costs are terrain (about 5 ms), the soft shadow filter (about 4.6 ms) and cutout materials (about 3 ms); attack these.
- [ ] `profile` rawPassTimes on the M1 are cumulative from the frame start, not per pass: fix the per-pass timing so agents can trust it.
- [ ] A fifth quality level, `max` (debug key 5 next to 1-4): full display resolution (window times devicePixelRatio, no cap) and every feature at its top setting, as the reference for what the engine can show; games remain free to define their own settings.
- [ ] Temporal upscaling (render at 0.6-0.75, reconstruct with TAA history and motion vectors), opt-in per game, with dynamic resolution from a CPU-side frame estimate where GPU timers are missing.
- [ ] Hi-Z occlusion culling, two-phase, on the GPU, for instances and meshlets.
- [ ] GPU-driven drawing for static opaque and cutout geometry and shadow cascades: per-instance frustum and occlusion culling in compute, indirect draws per (mesh, material); render bundles for static lists that remain. Per-object frustum culling replaces the coarse per-cell culling everywhere.
- [ ] Shadow caching by static and dynamic casters; culling in shadow passes; screen-space contact shadows.
- [ ] Planar water reflection without a second full scene render (SSR with fallbacks, or a reduced reflection pass with coarse LODs and impostors), and later ray-traced reflections (4.8).
- [ ] Capability-based tuning: `shader-f16` where present, `storeOp: 'discard'` for targets not read later, merged passes for tile-based GPUs; never by brand, never a visual change.
- [ ] Know when to use each tool: performance budgets per kind of asset and scene (triangles, draws, texture MB, material count, lights, shadow casters) written as craft knowledge in `agents/knowledge/performance.md`, with the cost of every engine feature measured on a low-end and a high-end reference; `inspect`, `view` and `audit` report each asset's cost against its budget, so agents choose quality per millisecond with data.
- [ ] Main thread free: rendering from a worker with OffscreenCanvas where supported; physics, animation, culling and streaming in workers over SharedArrayBuffer (cross-origin isolation headers in `serve` and the build); garbage-free hot loops.
- [ ] Hot CPU paths (physics narrow phase, skinning on CPU, BVH builds, mesh processing) moved to WebAssembly with SIMD where it pays, written without dependencies (hand-written WAT or our own small compiler path), measured against JS first.
- [ ] Native runtime study: the same engine running outside the browser on native WebGPU (Dawn or wgpu through a JS runtime with WebGPU), to measure what the browser costs (draw-call overhead, validation, JS) and decide whether a desktop target is worth offering later.
- [ ] Frame pacing: ring buffers, no per-frame allocation of buffers or bind groups, uploads and builds spread under a per-frame budget, garbage-free frame loop.

### 4.5 Audio toolkit (the person finds the current procedural audio poor)
- [x] Better synthesis tools: modal synthesis for impacts, granular synthesis for textures (wind, water, rain, fire), FM and wavetable, band-limited oscillators, quality filters and envelopes, noise shaping; all parameters and hooks, no ready sounds. (rate 32 to 48 kHz; `filters.js`, `generators.js`, `envelopes.js`, `modal.js` (physical mode sets, loss-factor damping, radiation, contact, scrape, bounces), `granular.js`, loudness-normalized recipes; lab: `lab/audio/chair-fall.js`, `footsteps.js`, `wind-trees.js`, `rain-roof.js`. Found: impacts normalized to peak come out quiet because of their crest; level by LUFS and let the mix's compressor gather them. Not done: fire, water surface)
- [x] Processing: convolution reverb with game-made or recorded impulse responses, EQ, compression, saturation, delay; per voice and per bus. (effects as data, same offline and live: `effects.js`, `dynamics.js` in an AudioWorklet, `live.js`; impulse responses `ir.js`: box rooms by image sources plus Eyring tails per band, diffuse tails, echo taps)
- [x] Mixing: buses and submixes, sends, ducking and sidechain, snapshots, loudness metering for agents (LUFS, peaks) in data. (`scene.audio.bus/snapshot/apply/meter`, safety limiter at -1 dBTP, `renderMix` offline; `lab/audio/room.js`)
- [~] Spatial audio: HRTF, distance models, occlusion and obstruction by ray, reverb zones, Doppler. (built and heard offline: `spatial.js` two-ear model, distance laws, air absorption, Doppler by propagation delay, ray occlusion, listener zones; `lab/audio/spatial.js`. Left: the live graph of 4.5 (buses, worklet, two-ear voices, occlusion, zones) has not yet run in a browser: check it in Chrome, Safari and Firefox with `audio()` and `audioMeter`, and compare a live capture with the offline render)
- [ ] Music tools: sample-accurate scheduling on the beat and bar, stems and transitions driven by game state.
- [ ] Recorded audio: streaming of long files, loop points, variation (pitch, timing, layering) for recorded samples a game brings.
- [x] Audio observation for agents: spectrum and loudness per bus in data, offline render of a sound to WAV for review. (`motor audio`: WAV, spectrogram sheet and numbers in Node; `audioAnalyze`, `audioMeter`; judging guide in tools.md and `agents/knowledge/audio.md`)

### 4.6 General tools for any genre
- [ ] Navigation: navmesh baked in workers from the collision world and terrain, path queries, local avoidance, crowds; streaming-aware.
- [ ] Cameras and render targets: orthographic/isometric, several views and viewports (split screen), cameras rendering into textures (mirrors, monitors, minimaps, portraits).
- [ ] Time control and state: global and per-system time scale (hitstop, slow motion, pause), fixed deterministic game tick, save and restore of world, physics and animation state (save games, replays, rewind, rollback base).
- [ ] Scene lifecycle: load and unload scenes, free GPU and physics resources, background loading with progress, state kept across scenes.
- [ ] Continuous collision for fast bodies (no vehicles: games build those from physics).
- [ ] Volumetric fog and light as a tool: density fields and hooks, lit by any light the game makes (flashlight beams, god rays), every look the game's.
- [ ] Large animated crowds: GPU pose evaluation or vertex animation textures; world-to-screen helper; selection outlines via stencil or ID buffer.
- [ ] Networking (last, largest): WebSocket and WebRTC data channels, clock sync, snapshot interpolation, delta compression, client prediction and reconciliation.

### 4.7 Remaining items carried from v1 (`ENGINE.md` section 10)
Safari and Firefox measurement of every step; TAA sharpening; motion vectors for transparents, particles and in-place moves; colored shadows through glass; order-independent transparency; probes relit over time and probe irradiance; parallax on layers and triplanar; impostor fade band; persistent trampling; instance buffer compaction; merged stand-ins for far streamed cells; dual-quaternion skinning; morph targets; cloth and hair; ragdolls; Basis/Zstd/Draco/meshopt decoders; sculpt brushes and baking to atlas; recipes reading other textures.

### 4.9 Game build (what ships to players)

Today the player's browser loads the engine's source modules as they are, plus the game's code, and then generates the game's content on the player's machine at first visit (procedural textures, meshes, LODs, impostors, bakes), cached in IndexedDB. Like a commercial engine, the player should receive only a build of the game: everything that can be computed ahead is computed ahead, and nothing of the development tooling ships.

- [ ] `motor build --game <g>`: an output folder ready for static hosting with only what this game uses. Zero dependencies: the bundler, minifier and compression are written in the CLI with Node's built-ins.
- [ ] Code: bundle the engine and the game into a few files, keep only the engine modules the game reaches (tree shaking), minify, strip the debug API, HUD, dev cameras, inspection and CLI-only paths, and anything that only serves agents.
- [ ] Content baked at build time: every generated texture (compressed to BC/ASTC/ETC2 with an uncompressed fallback, mips included), every built mesh with its LODs, meshlets, colliders, impostors, baked maps and future ray tracing structures, written as binary packs; the game's build functions do not run on the player's machine unless the game marks them as runtime (seeded variety the player triggers).
- [ ] Shaders: the set of pipeline variants the game uses, recorded at build time and created asynchronously behind loading, so no compile happens in play.
- [ ] Loading: packs streamed by priority (what the first view needs first), progress the game can show, HTTP caching with content hashes, Brotli/gzip.
- [ ] Report: size per part (engine code, game code, textures, meshes, audio), first-view load time, and what a game could cut.
- [ ] Docs and agents: how a game ships; the Director knows the build is how the person sees the final game.

### 4.8 Ray tracing (opt-in, general, software on WebGPU compute)

WebGPU has no hardware ray tracing API, so ray tracing runs in compute shaders over a BVH in storage buffers. It must stay optional, scale by quality, and never be required for a game to look right. Each item is a small part. Measure rays per second and memory on the M1 as the low-end reference and estimate how it scales to larger GPUs; a feature that is too heavy for the M1 still ships, as a setting games offer their players.

- [ ] **Feasibility spike:** BVH build for static meshes (SAH in a worker, compact node layout), top-level structure over instances rebuilt or refit on the GPU each frame, a compute traversal kernel (stack-based or stackless), and a debug view that traces primary rays and shows depth and normals. Report Mrays/s at 1280x720 on the M1 in Chrome and Safari, memory per million triangles, build and refit times, and how each feature would scale to faster GPUs, so games know what each setting costs.
- [ ] **Geometry coverage:** alpha-tested foliage (opacity test in traversal), skinned meshes (refit of their bottom-level structures), streamed cells (add and remove), LOD choice for ray geometry, terrain as a heightfield or mesh in the BVH.
- [ ] **Ray-traced shadows:** sun and local lights, soft shadows from area and disk sources, at reduced rays per pixel with temporal accumulation and a denoiser; fallback to shadow maps.
- [ ] **Ray-traced reflections:** glossy and mirror, including water surfaces, replacing SSR and planar reflections where enabled; hit shading through the material system with a simplified path; roughness-aware denoising.
- [ ] **Ray-traced ambient occlusion** as an alternative to GTAO.
- [ ] **Dynamic diffuse global illumination:** ray-traced irradiance probes (DDGI-style) with visibility, updated over frames; light bouncing off walls, colored bleeding, interiors lit by windows; works with time of day.
- [ ] **Denoising:** spatiotemporal (SVGF-like) with history rejection, shared by shadows, reflections and AO.
- [ ] **Path-traced reference view** for agents: a progressive path tracer of the same scene and materials, so an agent can compare the real-time image against ground truth and judge lighting and materials (offline, not for play).
- [ ] **Controls for games:** per-feature on/off, rays per pixel, distance, which objects are in the ray world, quality levels; the same hooks as raster where they apply.
- [ ] **Docs and agent knowledge:** `docs/rendering.md` ray tracing section, costs per feature, when to use; the lighting-artist and technical-artist know it.

## 5. Order of work

1. 4.1 comments (running).
2. Test 3.1 (model a chair) done; 4.1b fixes it revealed; then test 3.2 (texture the chair) and the parts it reveals.
3. 4.2 remaining sky parts.
4. 4.3 observation parts 1 to 4 (audit, session, pick, sweep), then 4.4 performance parts 1 to 4, then 4.9 game build. These can run as two agents in worktrees when the machine has room (section 2).
5. Tests 3.3 to 3.9, each followed by the engine parts it reveals.
6. 4.5 audio, then 4.8 ray tracing (spike first), then 4.6, then the rest of 4.3 and 4.4, then 4.7.

Each item above is one delivery to the person.
