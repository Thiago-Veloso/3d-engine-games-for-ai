# Tools: run, look, measure

All commands: `node cli/motor.mjs <command>` (Node 22+, Chrome installed). Rendering commands start their own server and a headless Chrome with WebGPU, so they work without a window. Add `--browser safari` to any page command (`doctor`, `shot`, `view`, `stats`, `profile`, `play`, `eval`) to run it in Safari through macOS's `safaridriver` instead (a visible Safari window opens; one Safari run at a time). It needs a one-time setup by a person on the Mac: `safaridriver --enable` in Terminal (admin password) and "Allow remote automation" in Safari Settings > Developer; until then the command fails with that instruction and Chrome keeps working. Images go to `out/` unless `--out` is given (inside a task, write to the task's `deliverables/`).

| Command | Use |
|---|---|
| `serve --port 8080` | For a human to play: open `http://localhost:8080/?game=<g>`. |
| `doctor` | Checks that headless Chrome (or `--browser safari`) can render with WebGPU; also says whether GPU timestamps exist there and which compressed texture formats it has (`compressedTextures`: bc, astc, etc2). Run it first if anything fails. |
| `shot --game <g> [--cam x,y,z] [--look x,y,z] [--time h] [--q low\|medium\|high\|ultra] [--size WxH] [--env '{json}'] [--before '<js>'] [--out f.png]` | Screenshot of the game. `--before` runs JS first (`engine`, `scene` in scope) to set up a state, a UI, an effect. Without `--cam` it uses the player start. Prints performance as JSON. |
| `shot ... --debug normals\|uv\|wire\|overdraw\|lod\|cascades\|lights\|atlas\|ao\|velocity\|gbuffer\|scenecolor\|albedo\|roughness\|metallic\|occlusion\|height\|mip\|texel\|tiling\|layers` | Debug view (see Debug views below). Works with `--paused` and `diff`. |
| `shot ... --frames 8 --step 0.125 [--cols 4]` | Filmstrip: the game stepped by `--step` seconds between frames (systems, animation, the frame loop), all in one image with the time on each frame. Use it to check motion (walk cycles, blends, IK) in one look. |
| `shot ... --paused` | Deterministic picture: the page runs with no frame loop and the picture is taken at game time 0, so the same scene gives the same pixels (goldens for `diff`). |
| `diff <a.png> <b.png> [--out d.png] [--max 0.05] [--tolerance 4]` | Compares two pictures: `score` (mean difference in % of the full range), `psnr` (`identical` when equal), `changed` (% of pixels differing by more than `tolerance` out of 255), `maxDiff`, and a diff image (the second picture dimmed, changes in red). Exit code 1 when `score > max`. |
| `diff <golden.png> --game <g> [shot options] [--render now.png]` | Renders a `--paused` shot of the game with the same options and compares it with the golden. Use it to prove a change does not alter the output (refactors, optimizations): keep goldens in `out/` or a task's `deliverables/`. |
| `view --game <g> --asset <name> [--params '{json}'] [--out f.png]` | Contact sheet of one asset: 4 views in one image, with triangle count and size. `<name>` may be an imported model (`--asset media/hero.glb`, params as in import.md); the summary then lists its nodes, skins and animations. |
| `view ... --turntable 8` | The asset from 8 (any N) sides around it, closer, instead of the 4 fixed views. |
| `view ... --inspect` | Adds the wire, normals and uv checker views, the mesh problems drawn on the model (open edges red, non-manifold edges magenta, degenerate triangles yellow, faces against their normals orange), a uv stretch heat map (blue 1x, green 1.6x, red 2.5x and more) and each part's uv layout, and prints each part's inspection report and the whole asset's topology (modeling.md, Inspection). About 5 s. `--uv` adds only the uv layouts. |
| `inspect --game <g> --asset <name> [--params '{json}'] [--uv2] [--resolution 1024]` | In Node, no browser: builds the asset with the same kit and prints each part's report (triangles, bounds, closed or open edges, non-manifold edges, degenerate faces, normals, uv stretch, overlap, charts, texel density) and `issues` in plain words, plus the whole asset's topology. A second or two: the fastest check while modeling. Imported models: use `view --inspect`. |
| `texture --game <g> --recipe <name> [--file surfaces \| --module /path.js] [--params '{json}'] [--seed 1] [--size 1024]` | One texture recipe as a sheet: albedo (alpha over a checker), normal, ao, roughness, metallic, height, the albedo tiled 3x3 and its mips, with the numbers beside them; prints `kind` (gpu or cpu), `ms`, and `stats`: per channel min / mean / max (0..1; albedo also its mean linear luminance), `seam` (the wrap edge against the strongest edge inside: 1 or less tiles; 2 to 3 can be a feature lying on the edge, like a plank border; far more is a visible seam) and `repetition` (0 none, 1 a texture made of exact copies: high values read as a pattern when tiled). `--lit` adds a lit preview (floor, sphere, box) at `--scale` meters per tile; `--compare <file>` measures the byte difference against the same recipe in another module (a GPU port against its JS original). A few seconds. |
| `stats --game <g> [--cam ...] [--seconds 3]` | fps, GPU ms, draws, triangles, instances. |
| `profile --game <g> [--cam ...] [--q medium] [--out f.json]` | total GPU ms, `cost` = how many ms each feature takes (passes: shadows, reflection, water, sky, particles, bloom; rendering features when they run: taa, ao, ssr, lightShadows, transparent, probes, grass, decals (rendering.md); material classes: `alphaTest` = cutout materials such as leaves, `maxDistance` = faded detail such as grass, terrain; each turned off alone and compared with the baseline before and after), `savedByEngine` = ms saved by automatic LOD, terrain occlusion, tiny-object culling, light clusters and meshlets (when a material uses them), the 12 materials with most triangles per pass, load time, and a budget check (`ok` or what is over). Use it before and after every change. In a browser without GPU timestamps (Safari, Firefox) `timing` is `frame`: costs are ms of median frame time and `gpuMs` is null (`frameMs` is always reported). |
| `play --game <g> --script f.json [--out dir]` | Scripted playtest, deterministic and faster than real time (see below). Prints passed/failed checks and saves shots. |
| `eval --game <g> "<js>"` | Runs JS in the page; `window.engine` is the debug API. Returns JSON. |
| `task new --game <g> "<title>"` | Creates `games/<g>/tasks/NNN-slug/` from the template. |
| `context-hook` | Claude Code hook that reports context usage (configured in `.claude/settings.json`). |

Every page command exits with code 1 when the engine reported errors (WebGPU validation, shader compilation: they are also in `window.engine.info().errors`) or the console had errors, and prints engine warnings (unknown option keys and similar; they do not fail the command). Treat a non-zero exit as a failed check.

Every page command takes `--query 'k=v&k2=v2'`: extra URL parameters for the game, which reads them with `location.search` (the sandbox's `crowd=200` adds 200 walkers).

URL parameters of `index.html`: `game`, `q`, `debug=normals|uv|wire|overdraw|lod|cascades|lights|atlas|ao|velocity|gbuffer|scenecolor|albedo|roughness|metallic|occlusion|height|mip|texel|tiling|layers`, `aa=msaa|taa|none`, `ao=0|1`, `ssr=0|1` (override the game's `scene.rendering`, rendering.md), `time`, `cam=x,y,z[,yaw,pitch]`, `look=x,y,z`, `fly=1`, `hud=0`, `size=WxH`, `paused=1`, `mute=1`, `bench=1 | <seconds> | diag`, `timing=1` (GPU timestamps every frame: off by default because the readback is costly in Safari; the CLI turns it on, so do `profile` and the benchmark), `meshlets=0` (meshlet materials drawn the usual way; A/B), `alphaPrepass=0` (alpha-tested materials in one pass with alpha-to-coverage instead of the depth prepass; for A/B comparisons between browsers), `capture=1` (keeps console output in `window.__motorLogs`; the CLI uses it for Safari).

In the game: click for mouse look, WASD, Shift to run, Space to jump, F toggles fly (Q/E down/up), `[` `]` change the time of day, 1-4 quality, H hides the stats, M mutes. Sound starts with the first click or key press.

## Engine test scenes

Three scenes in `games/` belong to the engine, not to a game (Directors ignore them): `bigworld` (a 16 km land streamed in cells with the floating origin; `playtests/stream.js` flies, walks and measures hitches and memory: docs/streaming.md), `sandbox` (small; every feature once: materials, foliage, lights, particles, custom shaders, walking, audio) and `stress` (scale: a 1 km terrain with a lake, about 42 k instance copies in many variants, about 100 materials, 54 local lights, particles, water and 200 moving models; counts fixed at every quality). Use `stress` to measure anything about scale and to compare browsers (`?game=stress&bench=1`); its content stays fixed so numbers remain comparable over time. Both have a `playtests/smoke.json`; the sandbox also has `playtests/import.json` (models, images, KTX2, sound files; the files come from `node cli/make-test-media.mjs`) and `playtests/physics.json` (collision and physics: stacks, a pyramid, ramp friction, a hinged door pushed open by a walker, stairs climbed by a walker on a character controller driven by root motion, a trigger, a kinematic platform, a pendulum, layers, a mesh bowl, hulls, queries, the built-in walker on stairs and against a pyramid; run it with `--query paused=1`), and `playtests/skeletal.json` (skeletal animation: root motion, foot planting, layers, additive, look-at, two-bone IK, ground adaptation, attachments, a code-built creature, blends, cross-fades, node animation, animation LOD, palette; the walker comes from `node cli/make-test-media.mjs --only walker`). The sandbox's `playtests/modeling.json` checks the modeling tools (closed SDF meshes with sharp corners, regions without cracks, determinism, a closed wall with a door and a window from mesh booleans, an SDF boolean of curved meshes, atlas unwrap without overlap or stretch, tile unwrap on a curved mesh, inspection finding a hole) and the showcase behind the start, east (`games/sandbox/modeling-test.js`). The sandbox's `playtests/materials.js` checks GPU texture recipes (made on the GPU, the JS fallback in the worker, GPU ports equal to their JS originals byte for byte within one step, seeds, tiling stats) and layered materials in its showcase behind the start, west (`games/sandbox/material-test.js`: snow on top and not on the side, a layer turned off at runtime, moss where vertex color paints it, puddles in a hollow), read from the debug views. The sandbox's `playtests/rendering.json` checks the rendering features in its gallery behind the start (TAA, AO and SSR active, clustered lights, light shadow tiles, the probe, sorted glass, motion vectors, AO and a spot's shadow measured in the picture). The sandbox's `playtests/input.json` checks input (`games/sandbox/input-test.js`: the walker on a virtual gamepad, analog speed and dead zone, a game action from a key, a pad button and a double tap, prompts that follow the device, rumble, a pinch and the wheel on one zoom axis, a swipe, a virtual stick, a blocking menu context, `listen` and rebinding with save, reset and load). The stress scene also has `playtests/physics.json` (300 bodies dropped on its 1 km terrain among 11 k colliders: none under the terrain, step cost, ray cost, the walker on the terrain; `--query paused=1`).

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
| `albedo`, `roughness`, `metallic`, `occlusion`, `height` | the surface's channels as the shading gets them, after layers, tints and multipliers (albedo as color, the others as gray 0..1; occlusion is the material's own AO) | albedo too dark or too bright for its material (most real albedos are 0.04 to 0.9), roughness with no variation, metal where there should be none |
| `mip` | which mip level the GPU reads, over the albedo: blue under 0 (texels larger than pixels: blurry up close), green 0, yellow 1, orange 2, red 3, magenta 4 and more; dark gray untextured | close surfaces in blue (raise `textureSize` or tile smaller), shimmer where levels jump |
| `texel` | texels per meter on the surface: dark blue 64, blue 128, cyan 256, green 512, yellow 1024, orange 2048, red 4096 and more | neighbouring objects with very different density (one blurry beside one crisp), density wasted where nobody looks |
| `tiling` | each repeat of the texture tinted its own color with its borders drawn in yellow | how often a texture repeats in view; repeats the eye will find |
| `layers` | each layer's weight of a layered material as a color over gray (first red, then green, blue, yellow, magenta, cyan, orange, white) | masks in the wrong place, hard transitions, layers that never show |

`normals`, `uv`, `lod`, `overdraw` and the texture views (`albedo` to `layers`) are shown without tone mapping, water, sky, particles, bloom or game effects. Debug variants compile on first use (a short hitch). Compare views side by side by running `shot --debug` once per view.

## Debug API (`window.engine`)

`ready`, `error`, `info()` (includes `errors` and `warnings`: the engine's issue log, last 20 of each; `debugView`; and `gpuTiming`: whether `gpuMs` is being measured, `staticRebuilds`: how many times the static batches were rebuilt, `visible`: items in this frame's visible lists for `main`, `reflection` and `shadows`, and `meshlets`: `{ active, batches, copies, clusters, triangles }` when meshlets are drawn on the GPU), `timing(on)` (GPU timestamps on/off; returns whether the browser has them), `rendering()` (rendering features chosen and active, lights, shadowed lights and atlas tiles, probes; also in `info().rendering`), `setRendering(opts)` (as `scene.rendering`), `await frameTimes(frames)` (`{ median, p95 }` of the real frame interval, any browser), `await idle(frames)` (waits for textures and for assets still building, lazy ones included, and renders `frames` frames; while paused it renders without advancing time, so lazy resources load), `getCamera()`, `setCamera({ position, target } | { position, yaw, pitch })`, `setEnv(partial)`, `setQuality(name)`, `debugView(name)`, `issues()` (every error and warning so far), `await clearCaches()` (empties the persistent IndexedDB caches of textures, levels of detail and modeling jobs; reload afterwards; `?cache=0` bypasses them for one page), `pause(bool)`, `screenshot()` (renders the current state as a PNG data URL; game time does not move), `await contactSheet(views, opts)` (each view `{ position, target | yaw, pitch, label, before, after }`: `before`/`after` run around that picture, e.g. a debug view or an overlay), `list()` (entities), `assets()` (built assets with triangles and build time; `levels` per part: `lods` triangles per level, `meshlets` clusters per level, `lodMs`), `images()` (image textures loaded from files: url, source, size, GPU format, mip levels, bytes, load ms, `fallbackFor`), `await models()` (imported glTF/GLB summaries or their errors), `skeletons()` (skinned characters: joints, palette range, update rate, what plays per layer, goals, bounds), `joint(id, name)` (a joint's world position), `await filmstrip({ frames, step, cols, width, height })` (frames over game time as one PNG data URL; `info().skeletal` has the last frame's characters, updates and ms), `heightAt(x, z)`, `textures()` (procedural texture layers made so far: recipe, module, kind `gpu` or `cpu`, size, seed, GPU ms; totals per kind), `await texture(ref, { size, sheet })` (a recipe's set read back from the GPU: kind, ms, `stats` as `motor texture` prints them; `sheet: true` adds the sheet PNG), `await textureDiff(refA, refB, { size })` (byte difference per output: mean, max, changed pixels). `info().imagesPending` counts image files still loading; `idle()` waits for them.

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

## Playtests (`motor play`)

A script is a JSON array (or a `.js` module exporting one) of steps run in order with the real frame loop:

| Step | Does |
|---|---|
| `{ "do": "hold", "code": "KeyW" \| ["KeyW","ShiftLeft"], "seconds": 2 }` | Holds keys while time passes |
| `{ "do": "tap", "code": "KeyE" }` | Presses and releases (fires the game's key handlers) |
| `{ "do": "look", "dx": 200, "dy": 0 }` | Mouse look |
| `{ "do": "click", "x": 0.5, "y": 0.5, "button": 0 }` | Click at a screen fraction |
| `{ "do": "wheel", "y": 1 }` | Mouse wheel notches (+ pushed away) |
| `{ "do": "press", "action": "jump", "value": 1, "seconds": 0.1 }` | Holds one of the game's input actions (a number or `[x, y]`), then releases it |
| `{ "do": "pad", "axes": { "leftY": 1 }, "buttons": { "south": 1 }, "index": 0, "type": "xbox", "seconds": 1 }` | A virtual gamepad held in that state, then back at rest (`"release": false` keeps it); axes +y up |
| `{ "do": "touch", "x": 0.5, "y": 0.5 }` or `{ "do": "touch", "path": [[0.8, 0.5], [0.2, 0.5]], "seconds": 0.15 }` or `{ "do": "touch", "fingers": [[[0.45, 0.5], [0.3, 0.5]], [[0.55, 0.5], [0.7, 0.5]]] }` | Fingers along paths of canvas points over `seconds`: a tap, a swipe, a pinch (input.md) |
| `{ "do": "wait", "seconds": 1 }` | Lets time pass (`wait`, `hold` and `until` let the page's tasks run between frames, so worker results such as streamed cells arrive as in real time) |
| `{ "do": "run", "js": "..." }` | Any JS (`engine`, `scene`, `world`, `ctx` to keep values, `step(seconds)`, `log(...)`, `ctx.shot(name, dataUrl?)` to save an image made in the page) |
| `{ "do": "assert", "label": "...", "js": "expression" }` | Check: passes only when the expression is exactly `true`; any other value fails and is printed as the details, so write `cond ? true : details` or `cond \|\| details` |
| `{ "do": "until", "js": "expression", "timeout": 30, "every": 0.2 }` | Advances time until true (fails on timeout) |
| `{ "do": "shot", "name": "after-walk" }` | Screenshot into the out folder |

Keep playtests next to the game (`games/<g>/playtests/*.json`). A whole game loop can be checked in seconds. Example: `games/sandbox/playtests/smoke.json`.

## How to verify your work

1. Assets: `inspect` for the numbers (closed, no degenerate faces, uv stretch near 1), then `view` (`--inspect` while modeling, `--turntable 8` for every side) and look at the image yourself. Check silhouette, proportions, scale against the 1.8 m player, texture scale, seams, floating or sunken parts, the underside.
2. Scenes: at least 3 `shot`s: the player start, one far establishing view, one close-up at eye level (y about 1.7 above the ground, use `eval "window.engine.heightAt(x,z)"`). Plus one at a different `--time` when light matters.
3. Performance: `profile` at `--q medium`, before and after your change. Report GPU ms (and the pass that changed), draws, triangles and load time. See `agents/knowledge/performance.md`.
4. Determinism: building twice with the same params must give the same triangle count.
5. Mechanics: a `play` script that drives the mechanic and asserts its result; keep it in `games/<g>/playtests/`.
6. Errors: every command prints console errors; there must be none.

Images cost context. Look at the ones that decide something, and pass paths (not images) to whoever reviews next.
