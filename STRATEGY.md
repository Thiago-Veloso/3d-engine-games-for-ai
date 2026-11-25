# Motor 3D: philosophy, strategy and the road ahead

Written 2026-11-25 by the engine owner for whoever continues the engine (a new session, or this one after compaction). Read this first, then `PLAN.md` section 0 (live state) and section 7 (performance program), then `ENGINE.md` sections 0-2 when you need history. This document holds what does not change often: why the engine exists, how it is built, how the person wants us to work, and the strategy for the next phase. `PLAN.md` holds what changes every day.

## 1. What Motor 3D is

A zero-dependency WebGPU game engine for the browser whose user is an AI. AI agents (Claude Code, Codex, any coding agent) make complete games with it, entirely in code, and judge their work by looking at images and reading data. The person who owns a game talks to a Director agent; the Director starts specialists; the engine is what all of them build with.

The person is Thiago (product manager, not a programmer). He speaks Portuguese with us; everything agents read is in English.

## 2. The philosophy (the person's words, condensed; never drift from it)

1. **The engine gives tools, never content.** General, essential, hard-to-build capability with an AAA ceiling. No assets, presets, blueprints, widgets, ready behaviors, ready sounds, ready skies. Not even a flashlight: a game may want any color, shape or aesthetic. Every tool is open: parameters, hooks (WGSL or JS), escape hatches. Defaults exist only so something shows when a game sets nothing, and are fully replaceable. An alien green dusk must be as easy as an Earth one.
2. **Any genre.** Fighting, racing, strategy with many units, horror, platformer, narrative, open world, multiplayer. Nothing is fixed to the current test or to one game.
3. **Never derive engine work from one game without generalizing it.** When a game or a test reveals a gap, build the general tool (a hook, a light type, a parameter), never the content that game needed.
4. **Target: AAA, GTA 6 level** in texturing, modeling, animation, lighting, audio, configuration and logic tools. Do not economize on capability.
5. **Quality first, in the details.** Little, done so well it never has to be redone. Things sized to the body, solid where they look solid, meeting the world as they would, every object its own material.
6. **Performance through smart techniques, never by looking worse.** Visual tradeoffs are opt-in. Device-specific optimizations by capability detection, never by brand, never changing the image.
7. **A framework for everyone.** Other people build games on hardware from thin laptops to large GPUs. The engine never blocks or hides a feature because a machine looks weak; every costly feature is a setting the game offers its players (ray tracing on/off, shadows, textures, resolution), and the game's agents pick defaults from measured performance. The engine supplies data (capabilities, measured cost), never the decision. The M1 MacBook Air here is a low-end reference, not the limit.
8. **Every browser:** Chrome, Safari, Firefox; desktop first.
9. **Zero dependencies,** at runtime and in the CLI (bundler, minifier, compression, assemblers are our own, on Node built-ins).
10. **No automated tests and no code comments** in engine or games. Verification is critical review by eye with the engine's own tools; knowledge lives in `docs/` and in clear names.

## 3. How we work (development strategy)

### Roles
- **Engine owner** (you, in an engine session): lead and delegate; never write engine code yourself. Brief `engine-developer` subagents (and lighting-artist, asset-artist and others for lab tests), review what comes back, merge, keep `PLAN.md` current, report to the person.
- **Director** (in a game session, `AGENTS.md`): leads a game with domain directors and specialists. Not used now: there is no game; the final test game was cancelled by the person (2026-11-25: "just finish the engine").

### Rules the person set, all still in force
- **MVP pace (the person, 2026-11-25, overrides heavier review wording below).** Implement fast, verify only what proves it works: one clear result in mind (this scene gained FPS; the sun looks as intended), checked once, then done. No exhaustive reviews, many-angle sweeps or long measurement runs, no automated tests, no comments. Briefs ask for the minimum check and a short report.
- **Small parts.** Every ask becomes a sequence of small deliveries, each finished, reviewed and shown (one image or one number) before the next. Agents message the engine owner after each part (`SendMessage` to "main") with two lines and an image path; the engine owner forwards images to the person (`SendUserFile`).
- **Critical review always.** Look from many places, over time (hours, motion), at every quality, against reality and against the path-traced reference. List every flaw. Speed shortens a review, never skips it. Judge distance at a normal game field of view, never by zooming the camera (zoom changes the LOD chosen); use the inspection zoom (`Z`, `--zoom`) that keeps LOD and mips.
- **Isolated quality tests drive engine work** (`PLAN.md` section 3): a specialist builds one thing in `lab/<test>/` (committed) with only the engine's tools; a different agent judges it harshly; whatever fell short because of the engine becomes engine parts; redo until excellent. Done: chair modeling (3.1), texturing (3.2), lighting (3.3, partly). Left: 3.3 redo until excellent, 3.4-3.9.
- **Briefs describe tools, parameters and hooks, never a look.** State the part, what done looks like, the rules (no tests, no comments, zero deps, Chrome lock), and ask for a report under 120 words.
- **Machine:** at most two agents in parallel, only when `sysctl -n vm.loadavg` 1-minute load is under 15; agents wait for load only above 30. One headless Chrome at a time across all agents: `mkdir /tmp/motor-chrome.lock` before any command that starts Chrome (retry every 20 s), `rmdir` after. Two agents touching the same files work in separate worktrees (`isolation: worktree`); the engine owner merges their branches into main (if main has uncommitted overlapping edits, ask the agent in main to merge at its next commit). Worktrees are cleaned up when their work is merged; anything a test produces that later tests need is committed (lab files), images go to the main checkout's `out/`.
- **Live viewing for the person:** after each visible part, refresh a snapshot server so he can look: `git archive HEAD | tar -x -C <scratchpad>/stable`, `node cli/motor.mjs serve --port 8131` from there, and reopen the browser pane. Debug keys: 1-5 quality, V view modes (lit, wire, wire by LOD, wireframe), Z inspection zoom, F fly, H HUD, [ ] time, R ray tracing on/off (being added).
- **Context:** delegate everything, never read engine source, read only `PLAN.md` section 0 and what a decision needs, look at one image per part. Do not track context usage or stop work because of it (the person, 2026-11-25: the session has plenty of room; the old context hook was removed). Keep `PLAN.md` section 0 current as you go; the person decides when to compact.
- **Commits:** explicit paths (never `git add -A`), messages ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Talking to the person:** Portuguese, short, results first, numbers when useful, honest about flaws; never claim what was not verified.

## 4. What exists (as of 2026-11-25)

v1 (A-K in `ENGINE.md` section 10) plus the post-v1 plan (`PLAN.md` section 4), all in main:
- **Rendering:** PBR forward with clustered lights and shadows, TAA and TAAU (temporal upscale), render resolution decoupled from window and density, quality levels low/medium/high/ultra/max (keys 1-5), GTAO (visibility bitmask), SSR, probes, glass, volumetric fog and light, soft sun shadows (PCSS) and local-light contact-hardening shadows, contact shadows, auto exposure, parametric atmosphere with physical twilight and sky hooks, DDGI irradiance volumes (indirect light), GPU particles, decals, GPU grass, foliage translucency, impostors, view modes, cameras and render targets (split screen, mirrors, monitors, isometric).
- **Ray tracing (software, WebGPU compute):** BVH (SAH in workers) and GPU top level, alpha-tested and skinned geometry, ray-traced sun shadows and AO with a shared denoiser (`rendering.rayTracing`, `?rt=1`), path-traced reference (`?debug=pathtrace`, `--pathtrace`).
- **Geometry and modeling:** QEM LOD with shading-aware error, meshlets with GPU culling, SDF modeling, CSG, eased extrude, auto-UV atlas, bake (normal/AO/height), trim sheets, inspection.
- **Textures and materials:** GPU texture recipes (solid/3D too), layered materials with blend modes, detail maps with own resolution, anti-tiling, parallax, per-asset compression and memory figures.
- **Performance:** async pipeline compilation, GPU per-instance culling with indirect draws, two-phase Hi-Z occlusion (with a depth prepass), shadow skip when nothing moved, water reflection culled and skipped when no water shows, frame pacing, per-pass GPU timing.
- **Physics:** shapes, joints, character controller, CCD for fast bodies, fast hull collision, islands and sleeping, catch-up cap with interpolation.
- **Animation, input, audio, streaming:** skeletal animation with IK; action input with gamepad and touch; audio synthesis, processing, mixing and spatial; world streaming with floating origin (16 km test world).
- **Gameplay tools:** navigation (navmesh, paths, crowds, carving), time control and deterministic snapshots, scene and level lifecycle.
- **Tools for the AI:** `motor` CLI (`shot`, `view`, `inspect`, `texture`, `audio`, `audit`, `session`, `profile`, `build`, `diff`, `eval`), `shot --sweep`, `--labels`, `engine.pickPixel`, light numbers per shot, telemetry from a person's live session, viewer with lighting, figure, comparison of several assets, zoom and LOD forcing.
- **Build:** `motor build` (bundle, strip dev tools, bake what is cheaper to ship than to compute, packs, async shaders, report); loads faster, plays the same.

Known open items are listed in `PLAN.md` (4.1g light failures, 4.5b audio, navigation and ray tracing leftovers, and so on).

## 5. Strategy for the next phase: performance

The person (2026-11-25): capability is broadly complete; make the engine very fast, every millisecond matters in a big game. The full program is `PLAN.md` section 7. The approach:

### 5.1 Measure first, the same way every time
Before any change, a baseline: fixed scenes and camera paths (sandbox start and gallery, stress start, stress forest at eye height, stress across the lake, bigworld 13 km flight, the lab chair room at night), at 1440x900 CSS with devicePixelRatio 2 and at 1280x720, on AC power, machine quiet, three runs, median; quality medium, high, ultra, max, each with ray tracing off and on. Record frame p50/p95/p99, GPU ms per pass, CPU ms per system, draws, triangles, drawn pixels, memory, and load time (dev and build). Commit as `perf/baseline-<date>.json` with the commit hash. After every part, rerun the same scenes and commit a new JSON with the delta. Battery and other apps double the numbers: note the conditions.

### 5.2 Where the time goes today (from measurements so far)
- Frames are GPU-bound; CPU frame time is about 2.6 ms (CPU culling 1.4-1.7, pass encoding 0.7, systems 0.2, physics 0.02).
- Heaviest GPU costs seen: main shading pass (lights, sun shadow, fog over every pixel), soft shadow filtering, terrain shading, cutout foliage, water reflection, DDGI (+2.5 ms medium), ray tracing in dense forests.
- The build loads faster but runs the same.

### 5.3 The work, in order (details in `PLAN.md` 7.2-7.4)
1. **CPU:** GPU culling everywhere (shadows, meshlets, MSAA-only frames), render bundles, typed-array hot loops; WebAssembly with our own small WAT assembler, SIMD and shared memory for measured hot paths (BVH build and refit, physics, crowd animation and IK, navmesh, mesh/LOD/bake workers, audio DSP); a minifier that renames.
2. **GPU:** visibility buffer (shade each pixel once), subgroup operations, `shader-f16`, occlusion culling in shadow maps, cluster LOD for meshlets, compressed output from GPU recipes, merged post passes for tile GPUs.
3. **Our own versions of what browsers do not expose:**
   - mesh shaders: a compute-driven meshlet pipeline that culls per meshlet (frustum, normal cone, Hi-Z) and compacts visible triangles into index buffers drawn indirectly;
   - hardware ray tracing: faster software tracing (8-wide quantized BVH, stackless or short-stack traversal, ray binning, subgroup traversal, f16 nodes, refit and rebuild spread across frames);
   - async compute: one WebGPU queue, but independent compute (culling, GI, BVH refit, volumetric, AO) scheduled between raster passes so the GPU overlaps them, plus temporal amortization;
   - variable rate shading: software coarse shading on the visibility buffer, tiles classified by contrast, motion and depth, shaded at half or quarter rate and reconstructed, opt-in with quality levels.
4. Each part: built by an engine-developer in a small step, image-identical where it claims to be, measured against the baseline, committed, reported with the delta.

### 5.4 After performance
Redo lab 3.3 until excellent; lab tests 3.4-3.9 (usable chair, rock/tree/ground, character, sounds, water, night) with the engine parts each reveals; the leftovers in `PLAN.md` 4.1-4.9; networking last.

## 6. How to resume

1. Read this file, then `PLAN.md` section 0 (live state, in-flight agents, unmerged branches), then section 7.
2. `git status`, `git log --oneline -10`, `git worktree list`: merge or finish anything left.
3. Start the next part with a short brief to an engine-developer; keep two agents at most; report to the person in Portuguese with an image or numbers per part.
