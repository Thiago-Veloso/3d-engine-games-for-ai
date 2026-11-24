# Engine owner: handoff and plan

Read this first if you are the session that owns the engine (not a game Director). Last updated 2026-11-23 (engine slimmed to general tools). Also read `docs/README.md` (principle and layout), `docs/roadmap.md` and `agents/knowledge/performance.md`.

**The person:** Thiago, product manager (not a programmer). Talk in Brazilian Portuguese, short and objective, no em-dashes. He decides; you propose. His rules: validate the plan with him before implementing; flag destructive actions; one heavy job at a time (MacBook Air M1, 8 GB); quality first; performance through smart techniques, never by making things uglier.

**Current mode:** game development is stopped and the test games are deleted. We are finishing the engine. Thiago asked to keep refining the understanding in conversation before implementing: confirm each step with him before building.

## 1. What the product is

- **The user of the engine is an AI.** Coding agents (Claude Code, Codex, any) make the games. They can write any code, as well as we can. The engine must not chew things for them.
- **Capability with an AAA ceiling.** The engine gives what every 3D game needs plus the heavy technology to reach AAA quality: very high quality 3D models, quality textures, AAA animation, shadows, lighting, and the tools to make, see and test them. A game may choose to be simple; the engine must never be the limit.
- **Specific belongs to each game.** Content, choices and rules of one game (a cabin, the camera type, the dynamics, the interactions, the lighting setup) are invented and built by the agents in the game folder. The engine never models, configures or decides them. No ready-made UI widgets, gameplay kits, presets or prefab behaviors in the engine.
- **Any kind of 3D game, no limits.** Every default overridable, escape hatches everywhere (custom shaders, custom post effects, raw access to world, renderer, camera, input).
- **Reuse inside one game, not across games:** agents build reusable code, components and rules within a game so later work gets simpler. A documented convention is enough.
- **Quality and performance together, in every browser** (Chrome, Edge, Safari, Firefox).
- **Light to develop:** zero dependencies, no build step.

## 2. How agents are written

- Agents understand their **role, purpose and values** and judge for themselves. No step-by-step procedures or checklists (they become chaos and limit the agent). A role file says who the agent is, what it is for, what good looks like and how to judge its own work.
- **Quality is the top value:** fidelity to the game's style (cartoon = charm, color, fun; realistic = believability, nuance, relief), attention to the details the player feels, and "reuse code and rules, never let the eye find sameness" (in the deleted test game a barrel looked bad because one texture was reused on many things).
- **Domain directors** (idea to design): under the main Director, quality owners per domain who talk to each other: art (exists), audio, game design, narrative, level design, maybe more. Tools like Claude Code allow only two layers (agents cannot start agents), so domain directors are specialists the main Director consults; they approve work in their domain and share decisions through the game's files (bible, decisions.md).
- **Rewritten in this style on 2026-11-23, then reorganized by the review in section 8 (applied the same day).** Shared values and rules live once in `agents/protocol.md` (understand before building, quality, gates, conflicts and round limit, what each role may write, return blocked, brief, review brief and report shapes); craft lives in `agents/knowledge/` (art direction, game design and feel, performance). `AGENTS.md` is the Director: production, scope and shipping, the team tables with each role's usual gate, lean mode for small games; engine changes from games go through `agents/engine-requests.md`. Thiago's rule that the Director and the domain directors first understand what the person imagines and validate cheaply before large work stays, in the protocol. **Roles:** domain owners `art-director`, `game-design-director` (also scaffolds new games), `level-design-director` (builds the layout, never approves its own), `audio` (direction, sounds and music), `narrative-director` (optional; writes the text); specialists `asset-artist` (objects and surfaces; characters with the animator until skeletal animation exists), `technical-artist` (custom shaders, VFX and particles, post effects), `lighting-artist`, `animator`, `ui-designer` (HUD, menus, input, text layout), `gameplay-programmer`, `engine-developer`, `researcher` (read only), `qa` (milestone check, budget gate, read only), `optimizer` (on demand). One adapter per role in `.claude/agents/`; researcher and qa have no Edit/Write tools; models are inherited.

## 3. Engine audit (removal approved by Thiago and done on 2026-11-23)

**Kept (general tools):** renderer (PBR, shadows, sky, water, bloom, MSAA), local lights and ambient volumes, particle system (GPU, stateless kinds, every look from explicit fields), custom material shaders, custom post effects (the game's WGSL; no presets), optional sky and sun, automatic LOD, terrain occlusion, tiny-object culling, cascade caching, draw merging, pipeline prewarm, persistent texture cache, mesh kit (primitives, ops, terrain, scatter), texture canvas and noise (engine recipes: only `solid` for the viewer floor and `waterNormal` for water), audio engine and synth DSP (no built-in sounds; `define` with `module` + `export` renders a game recipe in the worker), animation tool (`scene.animate`, docs/animation.md), environment transitions and keyframes (driven by `env.time` / `env.day`), camera, input helpers (`Wheel`, `Pointer`), screen picking (`screenRay`, `pickGround`, `pickCollider`), the built-in first-person walker and fly camera (default and dev navigation) plus `scene.controller('none' | customObject)`, CLI (`shot`, `view`, `profile`, `play`, `eval`, `doctor`, `task`, `context-hook`), in-game benchmark (`?bench=1`, `?bench=diag`), debug API (`window.engine`).

**Removed (chewed; the AI writes these per game):** `engine/ui/ui.js` (UI widgets, `scene.ui`), `engine/gameplay/gameplay.js` (inventory, stats, clock, objectives, save, events and their scene API), particle presets (`engine/render/particle-presets.js`), effect presets (`EFFECTS`; the custom effect hook stays), `engine/audio/recipes-common.js` and every game sound in `synth.js` RECIPES, audio footsteps (`scene.footsteps`), prebuilt controllers (third-person, top-down, orbit, path), trigger regions (`Triggers`, `scene.trigger`), the interaction helper (`engine/scene/interaction.js`, `scene.interactable`, `interactableInstances`, debug `interaction()` / `interact()`: judged game behavior, since focus rules, hint overlay and the E key are game choices; `scene.pick.collider` covers ray queries), the game texture recipes in `tools/texture/recipes.js` and `tools/mesh/vegetation.js` (tree, grass, bush). `docs/gameplay.md` now covers writing game code and the reuse convention. The sandbox writes its own texture recipes (`games/sandbox/textures/surfaces.js`), sounds (`games/sandbox/sounds.js`) and tree (`games/sandbox/foliage-test.js`).

**Build (order to confirm with Thiago):**
1. Real Nanite-like geometry: meshlet clusters, continuous LOD per cluster, GPU-driven culling.
2. A 3D modeling environment for the AI: SDF modeling with smooth blends meshed to triangles, CSG, sculpt-like deformation, automatic UVs, mesh inspection (normals, manifold, UV stretch), and a fast loop to shape a model and see each step.
3. Materials and textures at AAA level: GPU texture generation at high resolution, layered materials (skin, cloth, metal, glass, water), texture inspection.
4. Animation at AAA level: skeletal skinning, clips, blending, IK, cloth and hair physics, facial.
5. Lighting and shadows at AAA level: dynamic global illumination, soft shadows from every light, reflections, volumetric clouds and fog.
6. Physics: collision queries, raycasts, rigid bodies, character controller, vehicles, ragdolls.
7. Effects and audio: advanced particles, destruction, spatial audio with reverb.
8. World scale: streaming of large terrains, mass vegetation.
9. Tools for the AI to see, measure and test all of the above. (The reuse convention for game code is documented: `docs/gameplay.md`, `docs/README.md`.)

## 4. Open questions for Thiago

1. Are dev tools (fly camera, profile, playtests, benchmark) engine features, since they serve the AI's work? (Likely yes; confirm.)
2. What does "3D environment to model" mean to him: a loop where the AI shapes a model and sees each step, like an artist in Blender?
3. Is the build list in section 3 complete and in the right order?

## 5. Known problems

- **Safari is very slow:** the (now deleted) lake scene ran at about 4 fps in Safari (GPU about 230 ms per frame) against 60 fps in Chrome on the same Mac. Turning single features off changed nothing, so the cause is configuration-level (suspects: MSAA with rgba16float, timestamp queries, render target formats, many passes). Next step: build a heavier test scene in `games/sandbox` (or a new engine test scene), then have Thiago open `http://localhost:8124/?game=<scene>&bench=diag` in Safari; results land in `out/bench/`. Must be fixed: the engine has to run well in every browser.
- First visit generates textures on the CPU (slow, cached afterwards); GPU texture generation (build item 3) fixes it.

## 6. State

- Git: everything is committed. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Engine slimmed to general tools (2026-11-23, see section 3):** the animation tool (`engine/animation/animation.js`, `scene.animate`) and the benchmark diagnosis (`?bench=diag`) were committed with it; the public server mode now serves any game code module (`games/<g>/**/*.js` except tasks, memory and playtests) and media. Debug API change: `interaction()`, `interact()` and `simulate({ interact })` were removed with the interaction helper.
- Agents: the agent layer was rewritten in the role-and-purpose style and reorganized by the section 8 review (section 2).
- Games: only `games/sandbox` (engine test scene: materials, the game's own texture recipes and tree, lights, animation, particles from explicit fields, custom shaders, walk rig, audio from its own recipes; `playtests/smoke.json` passes). Sandbox at medium: about 6.4 ms GPU, 62 draws, 99 k triangles. Test games (lakeside, homestead) were deleted with their tasks and memory.
- Servers: the public ngrok link and the public server are down. A full dev server may still be running on port 8124 (`node cli/motor.mjs serve --port 8124`); restart it if needed.
- Sessions: all Director sessions were deleted. No agents are running.
- Performance reference (old lake scene, medium, 1280x800, Chrome headless, M1): about 9.4 ms GPU, 760 draws, 2.2 M triangles after the optimizations (was about 15 ms, 2,277 draws, 5.1 M triangles).

## 7. How to resume

1. Read this file, then `docs/README.md` and `docs/roadmap.md`.
2. Tell Thiago in a few lines where things stand and ask the open questions in section 4 that are still open.
3. With his yes, build in the agreed order, one item at a time, measuring with `profile` and the benchmark, and keeping this file current.

## 8. Agent layer review (independent audit, 2026-11-23; approved by Thiago and applied the same day, final roles in section 2)

Top problems: (1) review does not scale: several director gates plus reviewer per deliverable, 6 to 8 agents for one asset; fix: one gate per brief (main domain owner), reviewer only at milestones, direction tests go straight to the person. (2) "nothing reaches the person without approval" contradicts cheap direction tests; exempt them. (3) no conflict rule between directors and no round limit; owner decides in its domain, Director arbitrates across domains by the pillars and records it, after 2 redos reframe or ask the person. (4) inconsistent director role: level design builds and approves its own work; builders never approve their own work. (5) file ownership contradictions (bible sections without owner, game.js contested, tuning in two places); list writable files per role, Director owns Budget and Out of scope, layout in its own module, tuning lives in code. (6) reusable code discovery depends on the Director; authors append to the bible's building blocks and give each module a one-line header. (7) missing owners: UI/HUD, VFX/particles, music, real QA (regression, cross-browser playtest, input, accessibility), shipping, in-game language. (8) performance has four guardians; everyone measures, QA fails on budget, optimizer only on demand. (9) values repeated across many files; one home per value. (10) report and brief vocabulary inconsistent; unify, add a review brief shape. (11) adapters give Edit/Write to read-only roles; restrict tools, set model per role. (12) two paths to change the engine; games request via engine-requests, the engine session reviews. (13) no lean mode for small games. (14) template game.js uses scene.player; mark as dev placeholder.

Recommended roles: keep art-director, game-design-director, gameplay-programmer, lighting-artist, animator, engine-developer, researcher; keep narrative-director (optional), level-design-director (no self-approval), optimizer (on demand); merge audio-director + sound-designer into audio (also music), modeler + texture-artist into asset-artist; reviewer becomes qa; add technical-artist (custom shaders, materials, VFX, post) and ui-designer (HUD, menus, input); characters by asset-artist + animator until skeletal animation exists; production and scope stay with the Director.

Applied with two choices: the domain directors keep Edit/Write in their adapters, since each writes its own bible section and decisions (only researcher and qa are read only); models stay inherited, since no role clearly needs a different one. Shipping belongs to the Director; the in-game language, target platforms and inputs live in the bible's new Platform section.

## 9. Engine review (independent audit, 2026-11-23; not applied yet, waiting for Thiago)

1. Safari: per-frame constant overhead, not scene work. Suspects: timestamp queries on about 22 passes plus a mapAsync readback every frame; 4x MSAA on rgba16float with depth32float and alpha-to-coverage; memory pressure (uncompressed textures, 8 workers); fixed post chain. Confirm with `?bench=diag` in Safari; add `--browser safari` to the CLI via macOS safaridriver (zero dependency) so agents can test Safari themselves.
2. Any entity change bumps `world.version` and rebuilds all static batches and the whole instance buffer (lights, particle bursts, sounds too); a shooter spawning bullets pays it every frame. Fix: renderable-only change tracking, incremental instance updates, auto-promote moving entities to dynamic (animating a static model silently does nothing today).
3. Bugs: normals use the model matrix instead of inverse-transpose (wrong lighting with non-uniform scale; triplanar assumes uniform scale); colliders global list leaks on setAsset/destroy and is scanned fully in XZ only; every mesh shader has `discard` from the clip test, disabling Apple hidden-surface removal: only the reflection pipeline should have it.
4. Renderer is an 863-line monolith with a fixed 48-byte vertex (no tangents, UV2, skin weights) and fixed material layout; split passes, one visible list per frame, extensible vertex and material layouts before skinning, layered materials or meshlets.
5. Missing from the plan: asset import (glTF/GLB, image textures, audio files via decodeAudioData, BC/ASTC compressed textures).
6. Gaps ranked: skeletal animation; 3D collision world (spatial index, ray/shape casts, capsule controller, rigid bodies); core AAA rendering (TAA, AO, clustered lights with local shadows, sorted transparency, reflection probes/SSR, MikkTSpace tangents); better LOD (QEM with seams); Nanite "lite" late (meshlets + GPU culling with indirect draws; WebGPU lacks mesh shaders and 64-bit atomics); input (gamepad, touch, action mapping); world streaming and origin rebasing.
7. AI usability: strict validation of unknown keys (typos ignored today); shader/WebGPU errors surfaced in `info()` and CLI exit codes; debug views (`?debug=normals|uv|wire|overdraw|lod|cascades`); golden-image diff command; `simulate` driving the game's own controller; `screenshot()` not advancing time; generated API reference.
8. Leftovers: terrain shader bakes a look (macro brightness, anti-tiling; false "layer 2 triplanar" comment); tone-map defaults are a grade (warmth 0.3, vignette 0.25, saturation 1.05) not neutral; particles have no shader hook; `renderer.skip` uses game names; dead code (float32-filterable, QUALITY.bloom, unused textureFromMips param, 4 shadow layers always).

Recommended build order (replaces section 3's order if Thiago agrees): 1) Safari diagnosis + safaridriver automation; 2) foundations: change tracking and incremental instances, renderer split, extensible layouts, normal-matrix and collider fixes, debug views, image diff, API validation; 3) asset import; 4) skeletal animation; 5) collision and physics; 6) rendering quality (TAA, AO, clustered lights + local shadows, transparency, probes); 7) geometry (QEM LOD, then meshlets + GPU culling); 8) AI modeling environment and GPU textures with layered materials; 9) world streaming, dynamic GI, volumetrics.
