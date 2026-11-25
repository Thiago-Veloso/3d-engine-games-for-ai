# Motor 3D: engine reference

Everything the engine offers a game, in one catalog with when to use each piece, its entry point, default and cost: [capabilities.md](capabilities.md). Start there when planning; come here for the page with the details.

A zero-dependency WebGPU game engine for the browser, built to be operated by LLM agents. Everything is code or plain text: geometry, textures, materials, scenes and gameplay are JavaScript modules that always give the same result for the same parameters.

Read only the page you need:

| Page | Read it when you |
|---|---|
| [scene.md](scene.md) | arrange a game: `game.js`, environment (sky, exposure, fog), post effects, cameras, views and controllers, lights, terrain, water, particles, placing assets, sound |
| [assets.md](assets.md) | build an asset: meshes, materials, procedural textures |
| [modeling.md](modeling.md) | model in code beyond primitives: shapes from signed distances with smooth blends, booleans on meshes, automatic uvs, mesh inspection, and the loop to see each step |
| [import.md](import.md) | bring files in: glTF/GLB models, image textures (PNG, JPEG, WebP), KTX2 compressed textures, sound files |
| [rendering.md](rendering.md) | quality levels, render resolution and upscaling, anti-aliasing, sun and local light shadows, contact shadows, ambient occlusion, bounce light (irradiance volumes), reflections (probes, SSR), glass and liquids, grass, decals, impostors, volumetric fog, fog culling, GPU and occlusion culling, meshlets, ray tracing (sun shadows, AO, reflections, bounce light) and the path-traced reference: what each costs |
| [physics.md](physics.md) | make things collide, fall, roll, swing or be pushed; move characters on floors and stairs; ask the world (rays, sweeps, overlaps, triggers) |
| [animation.md](animation.md) | move things over time: tweens and keyframes on any property (`scene.animate`); skeletal animation of characters and creatures (clips, blending, layers, root motion, IK) |
| [navigation.md](navigation.md) | move agents through the world: navmeshes baked from the collision world (agent sizes, areas and costs, off-mesh links), path queries, crowds with avoidance, rebuilds as the world changes |
| [streaming.md](streaming.md) | make a world bigger than memory: cells streamed around the camera with levels of detail, built in workers within a budget per frame; regions; terrain tiles; the floating origin that keeps kilometers away exact |
| [input.md](input.md) | read the player: actions and bindings (keyboard, mouse, gamepad, touch), menus over play (contexts), rebinding with save and load, button prompts for the device in use, rumble, gestures, testing input headless |
| [gameplay.md](gameplay.md) | write the game's own code: systems, time control, snapshots and saving, levels, UI, and how to reuse code inside a game |
| [tools.md](tools.md) | run, look at or measure anything: CLI, screenshots, contact sheets, recording motion, audit, profile and baseline, debug views, debug API |
| [build.md](build.md) | ship the game: `motor build` makes what players receive (bundled code without dev tools, content built ahead as packs, a static site) and reports its size and load time |
| [internals.md](internals.md) | change the engine itself: renderer, shaders, systems, adding features |
| [capabilities.md](capabilities.md) | plan a game or a feature: everything that exists, when to use it, entry point, default, cost |
| [roadmap.md](roadmap.md) | need something the engine may not have yet: what exists and what is missing, by kind of game |

## Folders

```
engine/     runtime the player downloads (renderer, scene, player, debug API). No game content.
tools/      authoring kits: mesh/ (geometry), texture/ (procedural textures), noise.js. Pure JS, no DOM.
games/<g>/  one game: game.js (composes), its modules (systems/, components/, ui/, assets/, textures/, level/, lighting/, animation/, shaders/, vfx/, sounds/, narrative/, media/: gameplay.md), bible.md, memory/, tasks/
agents/     the agent layer: roles, protocol, knowledge, templates
cli/        motor command line (serve, build, doctor, shot, view, record, texture, inspect, diff, audit, audio, stats, profile, baseline, session, eval, task)
docs/       this reference
index.html  runs a game: /?game=<name>
view.html   shows one asset: /view.html?game=<g>&asset=<name>&params={json}
```

## Principle: a general engine, not this game's engine

The engine must not assume any kind of game. Tomorrow someone makes a fighting game, a third-person flying game, a management game seen from above with NPCs and AI, or a game with no UI where health is the color of the screen. So:

- Every engine feature is an optional building block with sensible defaults. Nothing turns on unless the game asks for it, or it can be turned off.
- Every default (camera, controls, keys, physics values, sky, lighting, look, UI, timing) can be changed or replaced by the game without editing the engine.
- Escape hatches everywhere: a custom controller, custom post effects and material shaders, custom systems, raw access to the world, the renderer, the camera and input.
- No chewed pieces: no UI widgets, gameplay kits, presets, prefab controllers or behaviors, game sounds, texture recipes or object generators. The agents write those per game, in the game's style.
- Game-specific content (items, story, rules, assets) never goes into `engine/` or `tools/`.

When adding to the engine, ask: "would a fighting game, a flight game and a management game all be able to use this, or switch it off?"

## Conventions

- Units are meters. Y is up. Yaw 0 looks towards -Z ("north"); positive yaw turns left. Rotations in authoring APIs are degrees `[x, y, z]`.
- Colors are `'#rrggbb'` in sRGB; the engine converts to linear.
- Determinism: an asset is `build(params, kit)`. Same params, same result. Randomness only through `kit.noise.rng(seed)`.
- One asset per file in `games/<g>/assets/<name>.js`. One concern per file.
- No external dependencies, no build step while developing: ES modules loaded straight by the browser. Node 22+ for the CLI. Shipping is one command (`motor build`, build.md), written with Node's built-ins.

## Reuse convention for game code

Inside one game, write reusable code and rules once and vary the look: modules in `games/<g>/systems/`, `components/`, `ui/`, `textures/`, `assets/`, composed by `game.js`; builders and recipes take params and seeds so every use can look different. Reuse is within a game, not across games. Details in gameplay.md.

## What exists and what does not (yet)

What exists: [capabilities.md](capabilities.md), area by area.

Not yet (roadmap.md): morph targets, cloth and hair, ragdolls, vehicles, animated crowds of thousands on the GPU, shading models for skin, cloth and hair, a music system and streaming of long recordings, ray-traced shadows of local lights, occlusion culling in shadow maps and for meshlets, networking.
