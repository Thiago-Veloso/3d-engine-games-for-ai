# Performance: always on

Every agent keeps the game fast while making it. Performance is part of "done", not a later phase. Measure, do not guess: `node cli/motor.mjs profile --game <g>` shows the total frame cost, how many milliseconds each feature takes (shadows, reflection, water, foliage, grass, bloom), the materials with the most triangles, the load time, and whether the budget holds.

## Budgets (default; the bible may set tighter ones)

| Target | Medium quality, laptop GPU (M1 class) |
|---|---|
| Frame | 60 fps: GPU under 12 ms, CPU under 4 ms |
| Visible triangles | under 5 M |
| Draw calls | under 2500 |
| Load (first visit / cached) | under 20 s / under 5 s |
| One asset build | under 200 ms if placed many times |

Report the numbers that changed with every deliverable (`Numbers:` in the report). A change that adds more than 1 ms GPU must say why it is worth it.

## How the frame cost is made here
- **Fragment cost** dominates: pixels × overdraw × shader work. Alpha-tested foliage is the usual culprit (many overlapping cards, each pixel shaded several times). Fewer, larger cards beat many small ones.
- **Shadows** render the scene again once per cascade. Things that do not need to cast (grass, small pebbles, decals) set `castShadow: false`.
- **Reflections** render the scene again for water at a lower resolution. Small props can set `reflect: false`.
- **Draw calls** come from (mesh, material, 24 m cell) groups. Fewer materials and fewer distinct meshes mean fewer draws.
- **Triangles** matter less than pixels on modern GPUs, until millions: keep far and repeated things simple.

## Techniques to reach for (in this order)
1. **Do less work for things far away**: `maxDistance` fade on small things; simpler variants for far scatter; denser detail only near paths and focal points.
2. **Instancing** for anything repeated (`scene.instances`), with 3 to 5 variants instead of hundreds of unique meshes.
3. **Share materials**: identical specs are shared automatically; reuse specs across assets.
4. **Merge static small parts** of one asset into as few parts as materials allow.
5. **Cut overdraw**: fewer leaf cards, tighter alpha shapes, `alphaTest` near 0.5, no huge transparent surfaces.
6. **Shadow casters**: only what reads in the shadow.
7. **Texture sizes**: `textureSize` 512 for small or far things; procedural textures cost load time (cached after the first visit).
8. **CPU side**: no per-frame allocations in systems (reuse arrays and objects), work only on what changed, spatial grids for "what is near me" queries, events instead of polling, `dt`-based logic.
9. **Load time**: fewer distinct texture recipes and params; reuse the same `kit.tex(...)` specs.

Engine-level techniques (engine-developer, see `docs/roadmap.md`): frustum and distance culling per cell (exists), cascade shadow caching, LOD and impostors for far trees, occlusion culling, GPU-driven culling, texture compression (BC7), clustered lights, half-resolution effects, temporal upsampling.

## Who watches what
- **Every specialist**: measures before and after its change (`profile`), reports the numbers, keeps within budget.
- **Reviewer**: fails a deliverable that breaks the budget without a reason.
- **Optimizer** (role): called by the Director when the profile shows a problem or before a milestone; finds the biggest cost and removes it without visible loss.
- **Director**: checks the profile summary at every checkpoint and keeps budgets in the bible.
