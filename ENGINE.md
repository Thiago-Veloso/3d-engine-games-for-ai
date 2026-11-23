# Engine owner: handoff and plan

Read this first if you are the session that owns the engine (not a game Director). Last updated 2026-11-23 at a context hand-off. Also read `docs/README.md` (principle and layout), `docs/roadmap.md` and `agents/knowledge/performance.md`.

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
- Done in this style: `agents/knowledge/art-direction.md`, `agents/roles/art-director.md`. Still step-by-step and to rewrite: every other file in `agents/roles/`, `agents/protocol.md`, `AGENTS.md` (Director guide), `agents/knowledge/performance.md`.

## 3. Engine audit (proposed to Thiago, removal not yet approved)

**Keep (general tools):** renderer (PBR, shadows, sky, water, bloom, MSAA), local lights and ambient volumes, particle system (GPU, stateless kinds), custom material shaders, custom post effects, optional sky and sun, automatic LOD, terrain occlusion, tiny-object culling, cascade caching, draw merging, pipeline prewarm, persistent texture cache, mesh kit (primitives and ops), texture canvas and noise, audio engine and synth DSP, animation tool (uncommitted, see section 6), camera, input, screen picking, CLI (`shot`, `view`, `profile`, `play`, `eval`, `doctor`, `task`, `context-hook`), in-game benchmark (`?bench=1`, `?bench=diag`), context hook.

**Remove (chewed; the AI writes these per game):** `engine/ui/ui.js` (UI widgets), `engine/gameplay/gameplay.js` (inventory, stats, clock, objectives, save), particle presets (`engine/render/particle-presets.js`), effect presets (in `engine/render/shaders/effects.js`), `engine/audio/recipes-common.js` and the lakeside sounds in `engine/audio/synth.js` RECIPES (keep the DSP), prebuilt controllers in `engine/scene/controllers.js` (keep camera, input helpers and picking; maybe a dev fly camera), trigger regions (`Triggers` in the uncommitted animation file), the interaction helper (`engine/scene/interaction.js`) and audio footsteps (probably), and game content in tools (`tools/texture/recipes.js` grass/rock/bark/etc. and the tree/grass/bush generators in `tools/mesh/vegetation.js`). No game uses them anymore, so removal is safe once Thiago agrees; update docs and the sandbox scene at the same time.

**Build (order to confirm with Thiago):**
1. Real Nanite-like geometry: meshlet clusters, continuous LOD per cluster, GPU-driven culling.
2. A 3D modeling environment for the AI: SDF modeling with smooth blends meshed to triangles, CSG, sculpt-like deformation, automatic UVs, mesh inspection (normals, manifold, UV stretch), and a fast loop to shape a model and see each step.
3. Materials and textures at AAA level: GPU texture generation at high resolution, layered materials (skin, cloth, metal, glass, water), texture inspection.
4. Animation at AAA level: skeletal skinning, clips, blending, IK, cloth and hair physics, facial.
5. Lighting and shadows at AAA level: dynamic global illumination, soft shadows from every light, reflections, volumetric clouds and fog.
6. Physics: collision queries, raycasts, rigid bodies, character controller, vehicles, ragdolls.
7. Effects and audio: advanced particles, destruction, spatial audio with reverb.
8. World scale: streaming of large terrains, mass vegetation.
9. Tools for the AI to see, measure and test all of the above; reuse convention for game code in docs.

## 4. Open questions for Thiago

1. Are dev tools (fly camera, profile, playtests, benchmark) engine features, since they serve the AI's work? (Likely yes; confirm.)
2. What does "3D environment to model" mean to him: a loop where the AI shapes a model and sees each step, like an artist in Blender?
3. Is the build list in section 3 complete and in the right order?

## 5. Known problems

- **Safari is very slow:** the (now deleted) lake scene ran at about 4 fps in Safari (GPU about 230 ms per frame) against 60 fps in Chrome on the same Mac. Turning single features off changed nothing, so the cause is configuration-level (suspects: MSAA with rgba16float, timestamp queries, render target formats, many passes). Next step: build a heavier test scene in `games/sandbox` (or a new engine test scene), then have Thiago open `http://localhost:8124/?game=<scene>&bench=diag` in Safari; results land in `out/bench/`. Must be fixed: the engine has to run well in every browser.
- First visit generates textures on the CPU (slow, cached afterwards); GPU texture generation (build item 3) fixes it.

## 6. State

- Git: everything is committed except the uncommitted engine work below. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Uncommitted (review, then commit or drop):** `engine/animation/animation.js` (animation tool: animate any property with easing, keyframes, loop, ping-pong, events; plus `Triggers`, which is on the remove list), `engine/engine.js` (wires `scene.animate` and `scene.trigger`), `engine/debug/bench.js` (diagnosis mode `?bench=diag`), `cli/lib/server.mjs` (public mode allows `games/<g>/(assets|textures|systems|behaviors)`), `agents/knowledge/engine-lessons.md` (lessons added by a deleted session).
- Games: only `games/sandbox` (engine test scene: materials, lights, particles, custom shaders, walk test). Test games (lakeside, homestead) were deleted with their tasks and memory.
- Servers: the public ngrok link and the public server are down. A full dev server may still be running on port 8124 (`node cli/motor.mjs serve --port 8124`); restart it if needed.
- Sessions: all Director sessions were deleted. No agents are running.
- Performance reference (old lake scene, medium, 1280x800, Chrome headless, M1): about 9.4 ms GPU, 760 draws, 2.2 M triangles after the optimizations (was about 15 ms, 2,277 draws, 5.1 M triangles).

## 7. How to resume

1. Read this file, then `docs/README.md` and `docs/roadmap.md`.
2. Tell Thiago in a few lines where things stand and ask the open questions in section 4 that are still open.
3. With his yes: decide the uncommitted work, remove the chewed parts, rewrite the agent files in the role-and-purpose style, then build in the agreed order, one item at a time, measuring with `profile` and the benchmark, and keeping this file current.
