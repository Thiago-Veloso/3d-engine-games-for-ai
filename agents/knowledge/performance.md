# Performance: fast because nothing is wasted

For every agent. Performance is part of done, never a later phase, and it never costs beauty: a game here is fast because it does no work the player cannot see, not because what they see got worse. Cutting a visible feature is the last resort and needs the Director's yes.

## Measure, do not guess

Compare qualities where people stand: `shot --sweep --qualities low,high` shows the same eye-height viewpoints at each quality side by side. Keep a live session open while you work (`node cli/motor.mjs session start`): every command reuses one warm page and reloads only what changed, and a person playing with `telemetry=1` sends their frame times and hitches with causes (`session telemetry`). `node cli/motor.mjs profile --game <g> --q medium` gives the frame cost, the cost of each feature, the materials with most triangles, the load time and the budget check (`docs/tools.md`). Measure before and after your change and report what moved. Smoothness is the tail, not the median: report p95 and p99 frame times (`frameTimes()`, `profile` `frameMs`) and look for hitches; a game's own systems allocating every frame (new arrays, objects, closures in update loops) feed the garbage collector, which pauses the frame, so hot loops reuse their memory. Physics cost follows awake contact points, not bodies (`window.engine.physics()` splits each step into broad, narrow, solve and islands ms): about 2.8 ms per step for a pile of 300 tossed bodies on an M1, under 0.1 ms when they sleep; after a slow frame it catches up only within `physics.budgetMs` (8 ms or half the frame interval) and drops the rest, so physics never turns one slow frame into several. A change that adds more than 1 ms of GPU says why it is worth it. Navigation: a crowd of 200 agents costs about 1 ms per frame (p99 1 to 3 ms, more while many plan at once: `crowds()` timing); navmesh tiles bake in workers, and a moving obstacle costs a few ms of worker time each time it rebuilds a tile, so move obstacles by a threshold, not every frame.

## Budgets (defaults; the bible may set tighter ones)

| Target | Medium quality, laptop GPU (M1 class) |
|---|---|
| Frame | 60 fps: GPU under 12 ms, CPU under 4 ms |
| Visible triangles | under 5 M |
| Draw calls | under 2500 |
| Load (first visit / cached) | under 20 s / under 5 s, measured on the game build (`motor build --game <g> --compare`, docs/build.md) |
| Download (game build, first view) | under 30 MB transferred; the build report lists what is largest |
| One asset build | under 200 ms if placed many times |

## Where the cost comes from

- **Pixels**: shaded pixels times overdraw times shader work. Overlapping alpha-tested cards (foliage) are the usual suspect.
- **Views** (`scene.view`: monitors, mirrors, minimaps, split screen) each render the scene again at their own size: a 640x360 monitor at low quality about 2.9 ms each time it renders on an M1. Render them as rarely (`every`), as small and as plainly (`quality`, `rendering`, `shadows: 'main'`) as their place on screen allows, and disable them when nothing shows them.
- **Snapshots** cost about 1 to 2 ms to take and 2 to 4 ms to restore for a few hundred entities and bodies: a rewind ring every 6 ticks is cheap, a snapshot every tick is not. The deterministic contact order of a fixed tick adds about 0.3 ms per physics step in a large pile.
- **Volumetric fog** costs about 1 ms at medium and 2 ms at high on an M1 at 720p, plus the prepass if nothing else needs it: worth it where the air carries the mood, off where it would not show.
- **Extra passes**: shadows render the scene again per cascade, water reflection once more; shadowed local lights draw their atlas tiles again whenever something moves in their range, and TAA, AO or SSR add a prepass (`docs/rendering.md` has each feature's cost). What does not show in them stays out of them (`castShadow: false`, `reflect: false`).
- **Draw calls**: one per mesh, material and 24 m cell, except static (mesh, material) pairs placed 16 times or more, which take one indirect draw per level of detail wherever their copies are (GPU culling, `docs/rendering.md`). Fewer distinct materials and meshes, more instancing.
- **Triangles** matter less than pixels until the millions; far and repeated things stay simple.
- **CPU**: allocations every frame, work on what did not change, searching everything to find what is near.
- **Load**: GPU texture recipes cost milliseconds each and equal ones are shared; a JS recipe costs about a hundred times more on the first visit (then cached), and so do the levels of detail of dense meshes (built in workers, cached). Every sound recipe is rendered once. Layered materials cost per pixel by how many layers have weight there.

## How to think about cuts

The best cut is invisible work: distance (`maxDistance` fades, simpler far variants, detail concentrated near paths and focal points), occlusion, things too small to see, work repeated when nothing changed. Next comes sharing: instancing (`scene.instances`) with a few variants, shared material specs, static parts merged per material. Simplifying what is barely seen comes after that, and lowering quality settings last. Variety and speed are not enemies: variants made from params and seeds cost little when they share materials and instancing.

## What the engine already does

Culling per copy on the GPU for static things placed 16 times or more (per 24 m cell for the rest), occlusion of those copies behind what is drawn when the game uses TAA, AO or SSR, terrain occlusion, tiny-object culling, automatic LOD for meshes over 300 triangles (QEM levels switched when their measured error is under a pixel; off per material with `lod: false`), cached shadow cascades, a persistent texture cache, render resolution and dynamic resolution (`scene.rendering({ resolution })`, below), pipelines compiled before they are needed (no shader hitch in play). Work with it: it is why fewer, larger, instanced things win. The next engine techniques are in `ENGINE.md` and `docs/roadmap.md`.

## Pixels: the first lever

The display a player has decides more of the cost than anything you model. A full 1440x900 window on a Retina MacBook is 2880x1800, 5.2 M pixels; the small pane an agent looks through is a fraction of that. Always measure at the size players will use: `profile --window 1440x900 --dpr 2` (and `--q` of each level you ship). What the engine offers (`docs/rendering.md`, Resolution and upscaling), with costs on an M1 at that window:

- **Quality levels** draw a density per CSS pixel (low 0.75, medium 1, high 1.5, ultra 2, max the display), so medium on Retina draws 1.3 M pixels and is upscaled by the browser for free. `max` (key 5) is the reference of the best image the engine makes, not a player default (sandbox 44 ms at ultra, 81 at max).
- **`resolution: { scale | pixels }`** sets the pixels directly; give players a percentage or a fixed pixel count in the game's settings. Pixel-bound scenes scale almost linearly (stress at high: 49 ms full display, 18 at half, 8 at quarter); scenes bound by geometry, shadows or the CPU barely move, so look at `profile` first.
- **`upscale: 'sharp'`** is a crisper spatial upscale than the browser's, but writing the full-size canvas costs 1 to 2.5 ms: worth it only with GPU headroom.
- **`upscale: 'temporal'`** (TAAU, turns TAA on) renders at 0.6 to 0.75 and rebuilds display-resolution detail over frames: sandbox at high 46.8 ms native TAA, 39.6 at 0.75, 32.8 at 0.6; stress 60, 46, 40 (measured on battery; on mains about half). A still image at 0.6 is within 3.7/255 of native (the sharp spatial upscale: 7.2). It is the best default for games that use TAA and want Retina sharpness; particles and glass are a little softer.
- **`resolution: { frameMs }`** moves the scale between `min` and `max` to hold a frame time, from GPU timestamps in Chrome and Edge and from the frame interval elsewhere; with `temporal` the image keeps its history through changes. Use it for heavy scenes that must hold 60 fps on weak machines.
- **Soft shadows** spend taps by penumbra area (narrow contact shadows and far cascades take few), so `shadows.samples` is a ceiling: lowering it saves only where penumbrae are wide.

## Judging levels of detail

The engine switches levels by how large their error is on screen, so how you look decides what you see. Look from the real distance at the game's own field of view (50 to 65 degrees vertical), never through a long lens or a narrow field of view: those make the object large on screen and keep its finest level, and the flaw the player will meet stays hidden. To see detail far away, keep the field of view and use the inspection zoom (`motor view --zoom 4`, or hold Z in `view.html`), which magnifies without changing the level drawn, or crop the image afterwards. Also look at each level forced on its own (`--lod all`) under a low grazing light, and read the level drawn in each picture's label. A level that shows facets, wedges or a changed sheen at the distance it is drawn is a bug to report, not a cost to accept; a smooth curved asset that keeps its finest level too far is better served by an object-space normal map (`docs/modeling.md`, Baking).

## Every browser

Chrome, Edge, Safari and Firefox must all run the game well. Safari pays more per draw call and per shader compile: keep draws low; materials created mid-game compile in the background (their objects appear a few frames later), so create them during loading where you can. Alpha-tested cutouts (leaves, grass, cards) were by far Safari's biggest cost (about 104 ms of a 128 ms frame on the stress scene, against about 4 ms in Chrome): the engine now draws them with a depth prepass and depth-equal shading, but their covered area and overdraw are still what to keep small (fewer, well-filled cards; maxDistance on small ones). Check with `?bench=1` in each browser (`docs/tools.md`).

## Who watches

Every author measures its own change and reports the numbers. QA is the budget gate at milestones: over budget without a reason fails. The optimizer is called only then, or when the Director sees the numbers drift. The Director keeps the game's Budget in the bible, starting from the defaults above.
