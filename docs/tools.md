# Tools: run, look, measure

All commands: `node cli/motor.mjs <command>` (Node 22+, Chrome installed). Rendering commands start their own server and a headless Chrome with WebGPU, so they work without a window. Add `--browser safari` to any page command (`doctor`, `shot`, `view`, `stats`, `profile`, `eval`) to run it in Safari through macOS's `safaridriver` instead (a visible Safari window opens; one Safari run at a time). It needs a one-time setup by a person on the Mac: `safaridriver --enable` in Terminal (admin password) and "Allow remote automation" in Safari Settings > Developer; until then the command fails with that instruction and Chrome keeps working. Images go to `out/` unless `--out` is given (inside a task, write to the task's `deliverables/`).

| Command | Use |
|---|---|
| `serve --port 8080` | For a human to play: open `http://localhost:8080/?game=<g>`. |
| `doctor` | Checks that headless Chrome (or `--browser safari`) can render with WebGPU; also says whether GPU timestamps exist there and which compressed texture formats it has (`compressedTextures`: bc, astc, etc2). Run it first if anything fails. |
| `shot --game <g> [--cam x,y,z] [--look x,y,z] [--time h] [--q low\|medium\|high\|ultra] [--size WxH] [--env '{json}'] [--before '<js>'] [--out f.png]` | Screenshot of the game. `--before` runs JS first (`engine`, `scene` in scope) to set up a state, a UI, an effect. Without `--cam` it uses the player start. Prints performance as JSON. |
| `shot ... --debug normals\|uv\|wire\|overdraw\|lod\|cascades\|lights\|atlas\|ao\|velocity\|gbuffer\|scenecolor\|albedo\|roughness\|metallic\|occlusion\|height\|mip\|texel\|tiling\|layers` | Debug view (see Debug views below). Works with `--paused`. |
| `shot ... --frames 8 --step 0.125 [--cols 4]` | Filmstrip: the game stepped by `--step` seconds between frames (systems, animation, the frame loop), all in one image with the time on each frame. Use it to check motion (walk cycles, blends, IK) in one look. |
| `shot ... --paused` | Deterministic picture: the page runs with no frame loop and the picture is taken at game time 0, so the same scene gives the same pixels: two pictures of the same view, before and after a change, can be put side by side or through `diff`. |
| `diff <a.png> <b.png> [--out d.png] [--tolerance 4]` | Shows where two pictures differ, for a reviewer's eyes: a diff image (the second picture dimmed, changes in red) and numbers that say how much (`score`, mean difference in % of the full range; `psnr`, `identical` when equal; `changed`, % of pixels differing by more than `tolerance` out of 255; `maxDiff`). Look at the diff image: it shows a change too small to notice side by side, and where it is. |
| `view --game <g> --asset <name> [--params '{json}'] [--out f.png]` | Contact sheet of one asset: 4 views in one image, with triangle count and size. `<name>` may be an imported model (`--asset media/hero.glb`, params as in import.md); the summary then lists its nodes, skins and animations. |
| `view ... --views front,side,3q,eye [--lens 50 \| --fov 27]` | Chosen views instead of the 4 fixed ones: named views (`front`, `back`, `left`, `right`/`side`, `top`, `under`, `3q`, `3q-back`, `3q-low`, `eye`: from a standing person's eyes) frame the asset (and the figure) for the lens; or a JSON list (`--views '[...]'` or `--views @views.json`) of names or `{ preset, label, position, target, lens \| fov, figure, debug }`. `--lens` is in mm, full-frame equivalent (135 is nearly orthographic: proportions; 35 is a person's view); `--fov` is the vertical angle in degrees. `--cols`, `--cell 760x520` size the sheet; `--debug normals` applies a debug view to every picture. |
| `view ... --figure 1.8` | A neutral reference human figure of that height (meters) in every view, standing beside the asset; `--figure '{"height":1.8,"pose":"sit","seat":0.45,"at":[x,y,z],"yaw":0}'` seats it (on a seat surface at `seat` meters) or places it. Per view in a JSON list: `"figure": {...}` or `false`. Judge every asset's scale with it. |
| `view ... --env '{json}' --lights '[json]'` | The asset under a given light: `--env` is an environment (`time`, `sun`, `clouds`, `haze`, `sunIntensity`, `exposure`, `warmth`, `sky`, `fog`, `atmosphere`, `directional`...: scene.md, Environment) merged over the viewer's, `--lights` local lights (`scene.light` options, positions in the asset's space: a lamp beside it, a window). `--lighting` names lightings, inline or from a file: `--lighting @lab/chair/lighting.json` with `{ "sun": { "label", "env", "lights", "rendering" }, "lamp": {...} }`; every view is then drawn under each lighting in turn (`--lit sun,lamp` picks some), so one sheet compares a surface under several lights; a view in a JSON list may name its own (`"lighting": "lamp"`) or carry its own `env` and `lights`. Each picture starts from the viewer's environment, so nothing leaks from one lighting to the next. `--rendering '{"antialias":"taa","ao":{...}}'` sets rendering features (rendering.md) for the sheet. `lab/chair/lighting.json`, `surface-views.json` and `macro-views.json` are an example. |
| `view ... --compress` | Compresses every recipe set made for the sheet (the scene-wide `textures.compress`, set before the asset is built), to compare. The summary always has `textures`: the asset's texture memory per material and per texture (format, size, MB). |
| `view --asset lab/chair/chair` | `<name>` may be a module path from the repository root (a lab test, any folder): no `--game` needed (`--game` still sets where relative files resolve, default `sandbox`); `inspect` takes the same paths. In game code, `scene.asset('/path/x.js')` loads any served module the same way. |
| `view ... --turntable 8` | The asset from 8 (any N) sides around it, closer, instead of the 4 fixed views. |
| `view ... --inspect` | Adds the wire, normals and uv checker views, the mesh problems drawn on the model (open edges red, non-manifold edges magenta, degenerate triangles yellow, faces against their normals orange, slivers cyan), a uv stretch heat map (blue 1x, green 1.6x, red 2.5x and more) and each part's uv layout, and prints each part's inspection report and the whole asset's topology (modeling.md, Inspection). About 5 s. `--uv` adds only the uv layouts. |
| `inspect --game <g> --asset <name> [--params '{json}'] [--uv2] [--resolution 1024]` | In Node, no browser: builds the asset with the same kit and prints each part's report (triangles, bounds, closed or open edges, non-manifold edges, degenerate faces, normals, uv stretch, overlap, charts, texel density) and `issues` in plain words, plus the whole asset's topology, and `textures`: an estimate of its texture memory per material (`--texture-size 2048` for ultra). A second or two: the fastest check while modeling. Imported models: use `view --inspect`. |
| `texture --game <g> --recipe <name> [--file surfaces \| --module /path.js] [--params '{json}'] [--seed 1] [--size 1024]` | One texture recipe as a sheet: albedo (alpha over a checker), normal, ao, roughness, metallic, height, the albedo tiled 3x3 and its mips, with the numbers beside them; prints `kind` (gpu or cpu), `ms`, and `stats`: per channel min / mean / max (0..1; albedo also its mean linear luminance), `seam` (the wrap edge against the strongest edge inside: 1 or less tiles; 2 to 3 can be a feature lying on the edge, like a plank border; far more is a visible seam) and `repetition` (0 none, 1 a texture made of exact copies: high values read as a pattern when tiled). `--lit` adds a lit preview (floor, sphere, box) at `--scale` meters per tile; `--compare <file>` measures the byte difference against the same recipe in another module (a GPU port against its JS original). A few seconds. |
| `stats --game <g> [--cam ...] [--seconds 3]` | fps, GPU ms, draws, triangles, instances. |
| `profile --game <g> [--cam ...] [--q medium] [--out f.json]` | total GPU ms, `cost` = how many ms each feature takes (passes: shadows, reflection, water, sky, particles, bloom; rendering features when they run: taa, ao, ssr, lightShadows, transparent, probes, grass, decals (rendering.md); material classes: `alphaTest` = cutout materials such as leaves, `maxDistance` = faded detail such as grass, terrain; each turned off alone and compared with the baseline before and after), `savedByEngine` = ms saved by automatic LOD, terrain occlusion, tiny-object culling, light clusters and meshlets (when a material uses them), the 12 materials with most triangles per pass, load time, and a budget check (`ok` or what is over). Use it before and after every change. In a browser without GPU timestamps (Safari, Firefox) `timing` is `frame`: costs are ms of median frame time and `gpuMs` is null (`frameMs` is always reported). |
| `eval --game <g> "<js>"` | Runs JS in the page; `window.engine` is the debug API. Returns JSON. |
| `task new --game <g> "<title>"` | Creates `games/<g>/tasks/NNN-slug/` from the template. |
| `context-hook` | Claude Code hook that reports context usage (configured in `.claude/settings.json`). |

Every page command exits with code 1 when the engine reported errors (WebGPU validation, shader compilation: they are also in `window.engine.info().errors`) or the console had errors, and prints engine warnings (unknown option keys and similar; they do not fail the command). Treat a non-zero exit as broken work.

Every page command takes `--query 'k=v&k2=v2'`: extra URL parameters for the game, which reads them with `location.search` (the sandbox's `crowd=200` adds 200 walkers).

URL parameters of `index.html`: `game`, `q`, `debug=normals|uv|wire|overdraw|lod|cascades|lights|atlas|ao|velocity|gbuffer|scenecolor|albedo|roughness|metallic|occlusion|height|mip|texel|tiling|layers`, `aa=msaa|taa|none`, `ao=0|1`, `ssr=0|1` (override the game's `scene.rendering`, rendering.md), `time`, `cam=x,y,z[,yaw,pitch]`, `look=x,y,z`, `fly=1`, `hud=0`, `size=WxH`, `paused=1`, `mute=1`, `bench=1 | <seconds> | diag`, `timing=1` (GPU timestamps every frame: off by default because the readback is costly in Safari; the CLI turns it on, so do `profile` and the benchmark), `meshlets=0` (meshlet materials drawn the usual way; A/B), `alphaPrepass=0` (alpha-tested materials in one pass with alpha-to-coverage instead of the depth prepass; for A/B comparisons between browsers), `capture=1` (keeps console output in `window.__motorLogs`; the CLI uses it for Safari).

In the game: click for mouse look, WASD, Shift to run, Space to jump, F toggles fly (Q/E down/up), `[` `]` change the time of day, 1-4 quality, H hides the stats, M mutes. Sound starts with the first click or key press.

## Engine test scenes

Three scenes in `games/` belong to the engine, not to a game (Directors ignore them): `bigworld` (a 16 km land streamed in cells with the floating origin, to fly over and walk while watching hitches and memory: docs/streaming.md), `sandbox` (small; every feature once: materials, foliage, lights, particles, custom shaders, walking, audio) and `stress` (scale: a 1 km terrain with a lake, about 42 k instance copies in many variants, about 100 materials, 54 local lights, particles, water and 200 moving models; counts fixed at every quality). Use `stress` to measure anything about scale and to compare browsers (`?game=stress&bench=1`); its content stays fixed so numbers remain comparable over time. The sandbox shows each engine area in its own corner, a place to look at and play with when a change touches that area. Everything specific in it (recipes, sounds, the tree) is written there, like a game would:

| File | Where | What it checks |
|---|---|---|
| `import-test.js` | | a GLB with every glTF feature the loader reads, a .gltf with external images, image panels (PNG with normal and composed orm, JPEG, WebP, KTX2 BC1 / ASTC / RGBA8 / zlib), a WAV on J; files from `node cli/make-test-media.mjs` |
| `physics-test.js` | x 22..39, z -8..12 | stacks, a ramp and ball, friction, a hinged door a walker pushes, stairs with a trigger, a root-motion walker on a character controller with ground IK, a kinematic platform, joints, layers, hulls in a mesh bowl; `?bodies=N`; `--query paused=1` keeps it still |
| `skeletal-test.js` | x -23..-11, z 8..18 | an imported walker with root motion, layers, additive breathing and look-at; idle/walk blend; two-bone IK, ground adaptation and an attachment; a code-built quadruped (`kit.skeleton`, `kit.autoWeights`, step events); `?crowd=N` adds walkers at z 26+; the walker comes from `node cli/make-test-media.mjs --only walker` |
| `geometry-test.js` | x -45..45, z 43..333 | QEM levels of detail: a ladder of levels (camera [-2, 6, 50] looking at [-2, 0.8, 64]), a line of rocks 6 to 200 m away (camera [-28, 2.2, 52] looking at [-28, 1, 120], `?debug=lod`), skinned walkers at distance, meshlet rocks at x 24..30; `?field=N`, `?mlfield=N`, `?lodMethod=cluster` |
| `modeling-test.js` | x 20..36, z 22..38 | signed distance assets (stump, mushrooms), mesh booleans (an arched wall), automatic uvs; `MODELING_VIEW` |
| `material-test.js` | x -38..-18, z 22..39 | a ground with six layers, moss by vertex color, thin snow, a wall with splashes, damp and a WGSL grime mask, swatches of every GPU recipe; `MATERIALS_VIEW`, `SWATCHES_VIEW` |
| `surface-test.js` | x 50..90 | terrain layers per pixel with a splat mask, anti-tiling (`TILING_VIEW`), parallax and self-shadow (`POM_VIEW`), detail maps (`DETAIL_VIEW`), baking (`BAKE_VIEW`); `?surfaces=0` |
| `render-test.js` | behind the start | SSR and a probe on a polished floor, AO, glass and liquid, clustered lights (`?lights=N`, 96) and three shadowed lights, a spinning object for TAA; open with `?aa=taa&ao=1&ssr=1` |
| `vegetation-test.js` | far east | GPU grass (kinds, a density-hook path, blade-hook dry patches, benders), decals, a backlit broadleaf tree, impostor trees; `?vegetation=0`, `?grass=0`, `?impostors=0` |
| `input-test.js` | | the sandbox's own actions and contexts, a blocking menu, a virtual stick, state in component `inputTest` |
| `layout-test.js`, `shader-test.js` | | tangents, uv2 with `userTex0` and `mat.user[2]`, joints and weights; the vertex, surface and color hooks |
| `light-test.js`, `walk-test.js`, `particle-test.js`, `foliage-test.js`, `audio-test.js` | | local lights and volumes with keyframes; walkable deck and steps; every particle kind and hooks; a swept tree with leaf cards; a wind loop, a positional water loop and a knock on K |

`bigworld`: 256 m cells at three levels of detail built in workers (`cells.js`), heights and colors as pure functions of x, z (`land.js`), per-cell stone materials that come and go with the cells. `stress`: `?lights=N&shadows=N` add lights and light shadows.

## Benchmark in any browser

Open `http://localhost:8080/?game=<g>&bench=1` (from `motor serve`, not the public mode) in Safari, Firefox, Chrome or Edge. The game flies a fixed path for 12 s, then measures the cost of each feature and shows the result: fps, frame time average/p95/p99, hitches (frames over 33 ms), GPU time when the browser reports it, draws. The result is also saved on the dev machine in `out/bench/<date>-<browser>-<game>-<quality>.json`, so the engine owner can compare browsers. `bench=20` runs 20 s. `bench=diag` changes engine configuration instead of game features (GPU timers on, MSAA off, half resolution, no bloom, empty scene, no shadows, no reflection) and reports the median frame time of each, to find browser-specific costs (saved as `<quality>-diag`).

## Debug views

`?debug=<view>` (or `shot --debug <view>`, or `window.engine.debugView('<view>')`, `''` to turn off) replaces or marks the shading, so problems that are hard to see in the lit picture become obvious:

| View | Shows | Look for |
|---|---|---|
| `normals` | world normal after normal mapping, as color (x red, y green, z blue) | flipped or seamed normals, faceting where it should be smooth |
| `uv` | texture coordinates times the material scale: fraction in red and green, a 4x4 checker in blue | stretching, seams, wrong texture scale |
| `wire` | edges as cyan lines over the lit scene | triangle density, LOD simplification, wasted detail |
| `overdraw` | every rasterized fragment adds light, no depth test (meshes only) | stacked alpha cards, hidden geometry drawn many times |
| `lod` | level of detail drawn: green 0 (full), yellow 1, orange 2, red 3, magenta 4, purple 5, blue 6, cyan 7, white 8 | switches too near or too far |
| `cascades` | lit scene tinted by shadow cascade: red, green, blue, yellow; untinted beyond the shadow distance | where shadow resolution drops |
| `lights` | lit scene tinted by how many local lights reach each pixel's cluster: blue none, green few, yellow, red 16 or more | light overlap, ranges too wide |
| `atlas` | the local light shadow atlas (depth) | tile sizes, which lights got shadows |
| `ao` | the ambient occlusion buffer (needs AO on) | halos, noise, over-darkening |
| `velocity` | motion vectors (needs TAA): gray still, color moving | objects that smear or ghost |
| `gbuffer` | prepass normals (needs TAA, AO or SSR) | prepass and main pass disagreeing |
| `scenecolor` | the copy of the frame used for refraction and SSR | what glass and reflections see |
| `albedo`, `roughness`, `metallic`, `occlusion`, `height` | the surface's channels as the shading gets them, after layers, tints and multipliers (albedo as color, the others as gray 0..1; occlusion is the material's own AO: its textures' and layers' AO times the baked occlusion, not the screen-space AO, which is `ao`) | albedo too dark or too bright for its material (most real albedos are 0.04 to 0.9), roughness with no variation, metal where there should be none |
| `mip` | which mip level the GPU reads, over the albedo: blue under 0 (texels larger than pixels: blurry up close), green 0, yellow 1, orange 2, red 3, magenta 4 and more; dark gray untextured | close surfaces in blue (raise `textureSize` or tile smaller), shimmer where levels jump |
| `texel` | texels per meter on the surface: dark blue 64, blue 128, cyan 256, green 512, yellow 1024, orange 2048, red 4096 and more | neighbouring objects with very different density (one blurry beside one crisp), density wasted where nobody looks |
| `tiling` | each repeat of the texture tinted its own color with its borders drawn in yellow | how often a texture repeats in view; repeats the eye will find |
| `layers` | each layer's weight of a layered material as a color over gray (first red, then green, blue, yellow, magenta, cyan, orange, white) | masks in the wrong place, hard transitions, layers that never show |

`normals`, `uv`, `lod`, `overdraw` and the texture views (`albedo` to `layers`) are shown without tone mapping, water, sky, particles, bloom or game effects. Debug variants compile on first use (a short hitch). Compare views side by side by running `shot --debug` once per view.

## Debug API (`window.engine`)

`ready`, `error`, `info()` (includes `errors` and `warnings`: the engine's issue log, last 20 of each; `debugView`; and `gpuTiming`: whether `gpuMs` is being measured, `staticRebuilds`: how many times the static batches were rebuilt, `visible`: items in this frame's visible lists for `main`, `reflection` and `shadows`, and `meshlets`: `{ active, batches, copies, clusters, triangles }` when meshlets are drawn on the GPU), `timing(on)` (GPU timestamps on/off; returns whether the browser has them), `rendering()` (rendering features chosen and active, lights, shadowed lights and atlas tiles, probes; also in `info().rendering`), `setRendering(opts)` (as `scene.rendering`), `await frameTimes(frames)` (`{ median, p95 }` of the real frame interval, any browser), `await idle(frames)` (waits for textures and for assets still building, lazy ones included, and renders `frames` frames; while paused it renders without advancing time, so lazy resources load), `getCamera()`, `setCamera({ position, target } | { position, yaw, pitch })`, `setEnv(partial, { replace })` (as `scene.environment`: nested settings merge, `null` removes one, `replace: true` sets the whole environment), `setQuality(name)`, `debugView(name)`, `issues()` (every error and warning so far), `await clearCaches()` (empties the persistent IndexedDB caches of textures, levels of detail and modeling jobs; reload afterwards; `?cache=0` bypasses them for one page), `pause(bool)`, `screenshot()` (renders the current state as a PNG data URL; game time does not move), `await contactSheet(views, opts)` (each view `{ position, target | yaw, pitch, label, before, after }`: `before`/`after` run around that picture, e.g. a debug view or an overlay), `list()` (entities), `assets()` (built assets with triangles, build time and `textureMB`; `levels` per part: `lods` triangles per level, `meshlets` clusters per level, `lodMs`), `assetTextures(name | entity | asset)` (an asset's texture memory: per material, each texture's role, format, size and MB), `images()` (image textures loaded from files: url, source, size, GPU format, mip levels, bytes, load ms, `fallbackFor`), `await models()` (imported glTF/GLB summaries or their errors), `skeletons()` (skinned characters: joints, palette range, update rate, what plays per layer, goals, bounds), `joint(id, name)` (a joint's world position), `await filmstrip({ frames, step, cols, width, height })` (frames over game time as one PNG data URL; `info().skeletal` has the last frame's characters, updates and ms), `heightAt(x, z)`, `textures()` (procedural texture layers made so far: recipe, module, kind `gpu` or `cpu`, size, seed, GPU ms; totals per kind), `await texture(ref, { size, sheet })` (a recipe's set read back from the GPU: kind, ms, `stats` as `motor texture` prints them; `sheet: true` adds the sheet PNG), `await textureDiff(refA, refB, { size })` (byte difference per output: mean, max, changed pixels). `info().imagesPending` counts image files still loading; `idle()` waits for them.

Walking (scripted, headless):

| Call | Returns |
|---|---|
| `placePlayer(x, z, { yaw, pitch, maxY })` | Walk mode, standing on the highest floor at x,z (below `maxY`). |
| `simulate({ seconds, keys, yaw, pitch, dt, every })` | Runs input, the world systems and the built-in player for `seconds` with `keys` held (e.g. `['KeyW', 'ShiftLeft']`), synchronously and without rendering, so the result is deterministic. `every`: trace interval in seconds. Returns the player state (+ `trace`). |
| `memory()` | MB of GPU meshes (count), materials alive, material textures (`textures`, `textureMB` with mips: recipe sets and images; `sharedSets`), cached `pipelines` (and shader modules), instance buffer, static slots and holes, regions, JS heap (Chrome); also in `info().memory` |
| `streaming()` | Each streamer: cells by state, loads, unloads, build and load ms, settled; also `info().streaming` (and `info().origin`) |
| `input()` | The input layer: `lastDevice`, the context `stack`, every context's actions (`type`, `value`, `vector`, `down`, `device`, `bindings`), pads, touches, held keys (input.md). |
| `player()` | `{ mode, position, feet, grounded, on, vel, yaw, pitch }`; `on` is the collider name, `'box'`, `'terrain'` or null in the air. |
| `floorAt(x, z, maxY)` | Highest floor height there. |
| `colliders()` | Every box and cylinder collider record of placed assets (type, name, walkable, enabled, extents). |

Physics (physics.md):

| Call | Returns |
|---|---|
| `physics()` | World summary: steps, ms per step, bodies (awake, sleeping), contacts, pairs, colliders, joints, layers, characters. |
| `bodies()` | Every body: name, entity, type, awake, position, rotation (quaternion), velocity, angular velocity, mass, collider types. |
| `raycast(origin, dir, maxDist)` | Nearest hit: name, type, point, normal, distance, entity, body, terrain. |
| `physicsDebug(on)` | Collider wireframes over the game and in every screenshot (also `?physics=debug`, `shot --query physics=debug`). |

Audio (no sound device or gesture needed for the checks):

| Call | Returns |
|---|---|
| `audio()` | `{ available, unlocked, state ('locked' before the first gesture), volume, muted, outputDb (live master level), voices: [{ name, loop, playing, positional, active, distance, pan, level }], samples, events, recipes }`. `events` are the recent plays `{ t, sound, kind, played, at }`, logged even while locked, so sound triggers can be tested headless. |
| `audioInspect(name, params, step)` | Levels of a recipe: `{ seconds, peak, rmsDb, zeroCrossHz, loopSeam, envelopeDb[] }` (RMS per `step` s, default 0.1). |
| `await audioMeasure({ sound, params, source: [x,y,z], listener: { position, yaw }, maxDistance })` | Offline render through the live chain: `{ distance, gain, pan, leftDb, rightDb, balance }`. |
| `audioUnlock()` | Starts audio as a click would. Without a real gesture Chrome may refuse; dispatch a CDP `Input.dispatchMouseEvent` click instead. |

Pause first (`pause(true)`) so the live loop does not move the player between calls. Example walk test:

```sh
node cli/motor.mjs eval --game sandbox "(() => { const E = window.engine; E.pause(true);
  E.placePlayer(14, 19.5, { yaw: 0 }); return E.simulate({ seconds: 1.6, keys: ['KeyW'], every: 0.4 }); })()"
```

`games/sandbox/walk-test.js` is a small rig (deck, steps, wall, an animated marker) for checking walking; `games/sandbox/audio-test.js` defines its own recipes (`games/sandbox/sounds.js`): a wind loop rendered in the worker, a positional water loop (blue ball) and a knock one-shot on K.

## How to verify your work

This repository has no automated tests, for the engine or for games: work is verified by critical review by eye, never by test suites. You are the first reviewer of your own work and the harshest one, and these tools are your eyes. An asset is judged from every side (`view --turntable`, `--inspect` while modeling, `inspect` for the mesh numbers: closed, no degenerate faces, uv stretch near 1), against the 1.8 m player, its underside and its seams included. A scene is judged from where the player will be and from where nobody planned to stand: the start, a far establishing view, close-ups at eye level (about 1.7 m above `heightAt(x, z)`), turned around, at every `--time` and quality the work touches. Motion is judged over time (`shot --frames` filmstrips) and by playing it: `serve` for a human, `eval` with `placePlayer` and `simulate` for a scripted walk, `--before` to set a state. A change that should not alter the picture is shown with two `--paused` shots of the same view and `diff` between them. Performance is part of done: `profile` at `--q medium` before and after, with GPU ms, the pass that changed, draws, triangles and load time (`agents/knowledge/performance.md`). Same params give the same result. Every command prints console errors; there must be none.

Images cost context. Look at the ones that decide something, and pass paths (not images) to whoever reviews next.
