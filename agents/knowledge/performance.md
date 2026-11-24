# Performance: fast because nothing is wasted

For every agent. Performance is part of done, never a later phase, and it never costs beauty: a game here is fast because it does no work the player cannot see, not because what they see got worse. Cutting a visible feature is the last resort and needs the Director's yes.

## Measure, do not guess

Compare qualities where people stand: `shot --sweep --qualities low,high` shows the same eye-height viewpoints at each quality side by side. Keep a live session open while you work (`node cli/motor.mjs session start`): every command reuses one warm page and reloads only what changed, and a person playing with `telemetry=1` sends their frame times and hitches with causes (`session telemetry`). `node cli/motor.mjs profile --game <g> --q medium` gives the frame cost, the cost of each feature, the materials with most triangles, the load time and the budget check (`docs/tools.md`). Measure before and after your change and report what moved. A change that adds more than 1 ms of GPU says why it is worth it.

## Budgets (defaults; the bible may set tighter ones)

| Target | Medium quality, laptop GPU (M1 class) |
|---|---|
| Frame | 60 fps: GPU under 12 ms, CPU under 4 ms |
| Visible triangles | under 5 M |
| Draw calls | under 2500 |
| Load (first visit / cached) | under 20 s / under 5 s |
| One asset build | under 200 ms if placed many times |

## Where the cost comes from

- **Pixels**: shaded pixels times overdraw times shader work. Overlapping alpha-tested cards (foliage) are the usual suspect.
- **Extra passes**: shadows render the scene again per cascade, water reflection once more; shadowed local lights draw their atlas tiles again whenever something moves in their range, and TAA, AO or SSR add a prepass (`docs/rendering.md` has each feature's cost). What does not show in them stays out of them (`castShadow: false`, `reflect: false`).
- **Draw calls**: one per mesh, material and 24 m cell. Fewer distinct materials and meshes, more instancing.
- **Triangles** matter less than pixels until the millions; far and repeated things stay simple.
- **CPU**: allocations every frame, work on what did not change, searching everything to find what is near.
- **Load**: GPU texture recipes cost milliseconds each and equal ones are shared; a JS recipe costs about a hundred times more on the first visit (then cached), and so do the levels of detail of dense meshes (built in workers, cached). Every sound recipe is rendered once. Layered materials cost per pixel by how many layers have weight there.

## How to think about cuts

The best cut is invisible work: distance (`maxDistance` fades, simpler far variants, detail concentrated near paths and focal points), occlusion, things too small to see, work repeated when nothing changed. Next comes sharing: instancing (`scene.instances`) with a few variants, shared material specs, static parts merged per material. Simplifying what is barely seen comes after that, and lowering quality settings last. Variety and speed are not enemies: variants made from params and seeds cost little when they share materials and instancing.

## What the engine already does

Culling per cell, terrain occlusion, tiny-object culling, automatic LOD for meshes over 300 triangles (QEM levels switched when their measured error is under a pixel; off per material with `lod: false`), cached shadow cascades, a persistent texture cache, optional dynamic resolution (`environment({ dynamicResolution: true, targetFps: 60 })`). Work with it: it is why fewer, larger, instanced things win. The next engine techniques are in `ENGINE.md` and `docs/roadmap.md`.

## Judging levels of detail

The engine switches levels by how large their error is on screen, so how you look decides what you see. Look from the real distance at the game's own field of view (50 to 65 degrees vertical), never through a long lens or a narrow field of view: those make the object large on screen and keep its finest level, and the flaw the player will meet stays hidden. To see detail far away, keep the field of view and use the inspection zoom (`motor view --zoom 4`, or hold Z in `view.html`), which magnifies without changing the level drawn, or crop the image afterwards. Also look at each level forced on its own (`--lod all`) under a low grazing light, and read the level drawn in each picture's label. A level that shows facets, wedges or a changed sheen at the distance it is drawn is a bug to report, not a cost to accept; a smooth curved asset that keeps its finest level too far is better served by an object-space normal map (`docs/modeling.md`, Baking).

## Every browser

Chrome, Edge, Safari and Firefox must all run the game well. Safari pays more per draw call and per shader compile: keep draws low and never create materials or pipelines mid-game. Alpha-tested cutouts (leaves, grass, cards) were by far Safari's biggest cost (about 104 ms of a 128 ms frame on the stress scene, against about 4 ms in Chrome): the engine now draws them with a depth prepass and depth-equal shading, but their covered area and overdraw are still what to keep small (fewer, well-filled cards; maxDistance on small ones). Check with `?bench=1` in each browser (`docs/tools.md`).

## Who watches

Every author measures its own change and reports the numbers. QA is the budget gate at milestones: over budget without a reason fails. The optimizer is called only then, or when the Director sees the numbers drift. The Director keeps the game's Budget in the bible, starting from the defaults above.
