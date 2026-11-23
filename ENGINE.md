# Engine owner: handoff and plan

Read this if you are the session that owns the engine (not a game Director). Written 2026-11-23 before a context hand-off. The person is Thiago (product manager, not a programmer): talk in Brazilian Portuguese, short, no em-dashes; he decides, you propose. Rules he set: one heavy job at a time on his MacBook Air M1 8 GB; validate the plan with him before implementing; flag destructive actions.

## What the product is (refined with Thiago, latest first)

0. **The criterion (Thiago, final wording):** the engine is **capability with an AAA ceiling**. General = what every 3D game has and needs, plus the heavy technology needed to reach AAA quality: tools to generate very high quality 3D models, quality textures, AAA-level animation, shadows, lighting tech, and so on. A game may choose to be simple; the engine must never be the limit. Specific = everything that is a choice, content or rule of one game: the cabin, the camera type, the dynamics, the interactions, the lighting setup. The agents invent and build those; the engine never models, configures or decides them. The AI that uses the engine is as capable as we are: give it the general, let it do the specific.

1. **The user of the engine is an AI.** Coding agents (Claude Code, Codex, any) write the games. They can write any code, so the engine must not chew things for them: no ready-made UI widgets, gameplay kits, presets or prefab behaviors. The engine gives what is **general, essential and hard or expensive to redo per game**; everything specific to a game is the agents' work in the game folder.
2. **What the engine must give the AI:** strong rendering and geometry tech (a real Nanite-like system, LOD, culling), a **3D environment to model** (tools to build, see and refine models), texture creation and inspection, a way to create logic and reuse code inside a game (this can be a convention), and tools to **develop and test** (render, inspect, measure, playtest, benchmark in any browser).
3. **Any kind of 3D game, no limits.** Nothing fixed to one genre; every default overridable; escape hatches everywhere (custom shaders, custom post effects, raw access to world, renderer, camera, input).
4. **Reuse inside one game**, not across games: agents build reusable pieces (models, components, rules) in the game so later work gets simpler. Convention, documented.
5. **Quality and performance together:** beautiful and fast through smart techniques that cut invisible work; never make it uglier to make it lighter; visual trade-offs are opt-in. Must run well in **every browser** (Chrome, Edge, Safari, Firefox).
6. **Light to develop:** zero dependencies, no build step, Director context protected, one job at a time.

## Current decision: engine first

Game development is paused (lakeside and homestead Directors told to stop and save memory). Finish the engine, then resume games. Thiago also said: do not implement yet; keep refining the understanding in conversation first.

## Engine audit with this lens (proposed, not yet approved)

Keep (general tools): renderer (PBR, lights, shadows, sky, water, bloom, MSAA), local lights and ambient volumes, particle system (GPU, stateless kinds), custom material shaders, custom post effects, optional sky/sun, automatic LOD, terrain occlusion, tiny-object culling, cascade caching, draw merging, pipeline prewarm, persistent texture cache, mesh kit (primitives and ops), texture canvas and noise, audio engine and synth DSP, animation tool (`engine/animation/animation.js`, uncommitted), camera, input, screen picking, CLI (shot, view, profile, play, eval, doctor), in-game benchmark (`?bench=1`, `?bench=diag`), context hook.

Remove (chewed, the AI writes these per game): game UI widgets (`engine/ui/ui.js`), gameplay kit (`engine/gameplay/gameplay.js`), particle presets, effect presets, common sound recipes (`engine/audio/recipes-common.js`), prebuilt controllers (third person, top-down, orbit, path; keep a dev fly camera), trigger regions (in the uncommitted animation file), probably the interaction helper and audio footsteps. Move game content out of the engine later (texture recipes like grass/rock/bark in `tools/texture/recipes.js`, the tree/grass/bush generators, lakeside's sound recipes in `engine/audio/synth.js`): lakeside and homestead use them, so move them into those games when games resume.

Build (order to confirm with Thiago): 1) real Nanite-like geometry (clusters, continuous LOD, GPU culling); 2) 3D modeling environment for the AI (SDF modeling with smooth blends and meshing, CSG, mesh inspection: normals, manifold, UVs; iterative view of a model); 3) faster texture generation (GPU) and texture inspection; 4) physics (collision queries, raycasts, rigid bodies, character controller); 5) skeletal animation (skinning, clips, blending, IK); 6) reuse convention for game code (components, systems, modules) in docs.

## Open questions for Thiago (asked, not answered yet)

1. Are dev tools (fly camera, profile, playtests) engine features, since they serve the AI's work?
2. What does "3D environment to model" mean to him: a loop where the AI shapes a model and sees each step, like an artist in Blender?
3. Is the line "hard and the same in most games = engine; easy or game-specific = the AI" the right criterion?

## State to know

- Uncommitted engine changes: `engine/animation/animation.js` (animation tool + Triggers), `engine/engine.js` (wires animator/triggers, `scene.animate`, `scene.trigger`), `engine/debug/bench.js` (diagnosis mode `?bench=diag`), `cli/lib/server.mjs` (public allowlist allows `games/<g>/(assets|textures|systems|behaviors)`; shared `library/` was removed). The rest of `git status` belongs to the lakeside Director's task 002.
- Safari problem: lakeside ran at about 4 fps in Safari (GPU 230 ms/frame) versus 60 fps in Chrome on the same Mac; turning single features off did not change it, so the cause is configuration-level. The diagnosis (`http://localhost:8124/?game=lakeside&bench=diag` opened in Safari) has not been run in Safari yet; results land in `out/bench/`.
- Servers: `node cli/motor.mjs serve --port 8123 --public lakeside` behind ngrok (public link for a friend: only the lakeside game is served); `serve --port 8124` full dev server (sandbox, benchmark POSTs).
- Sessions: lakeside Director (task 002, B6 was running), homestead Director (plans only). Both paused.
- Performance baseline (lakeside, medium, 1280x800, Chrome headless on M1): about 9.4 ms GPU, 760 draws, 2.2 M triangles.

## How agents are written (Thiago, 2026-11-23)

Agents must understand their role, purpose and values and think for themselves; do not write step-by-step procedures or checklists for them (that becomes chaos and limits them). Each role file should say who the agent is, what it is for, what good looks like and how to judge its own work. `agents/knowledge/art-direction.md` and `agents/roles/art-director.md` were rewritten this way; the other role files and `agents/protocol.md` still have step lists and should be rewritten the same way (next step, with Thiago's yes).

Quality is the most important value: style fidelity (cartoon = charm and fun, realistic = believability and nuance), attention to the details the player feels, and "reuse code and rules, never let the eye find sameness" (the test game's barrel looked bad because one texture was reused on many things).

Test games were discarded (lakeside, homestead, their tasks and memory); the ngrok link and the public server are down. Only `games/sandbox` (engine test scene) remains; use the engine itself to test quality while building it.

Domain directors (Thiago's idea, to design in the agent-layer rewrite): below the main Director, owners of quality per domain that communicate with each other for the best result: art director (exists), audio director, game design director, narrative/story director, level design director, possibly more. Constraint to respect: tools like Claude Code allow only two layers (the main session starts agents; agents cannot start agents), so domain directors work as specialists the main Director consults and who approve work in their domain, sharing decisions through the game's files (bible, decisions.md), not by starting their own agents.
