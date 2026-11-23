# Motor 3D: engine reference

A zero-dependency WebGPU game engine for the browser, built to be operated by LLM agents. Everything is code or plain text: geometry, textures, materials, scenes and gameplay are JavaScript modules that always give the same result for the same parameters.

Read only the page you need:

| Page | Read it when you |
|---|---|
| [scene.md](scene.md) | arrange a game: `game.js`, environment, terrain, water, placing assets, player |
| [assets.md](assets.md) | build an asset: meshes, materials, procedural textures, vegetation |
| [gameplay.md](gameplay.md) | build the game loop: UI (bars, dialogue, menus, inventory), items, stats, day clock, objectives, save/load |
| [tools.md](tools.md) | run, look at or measure anything: CLI, screenshots, contact sheets, debug API |
| [internals.md](internals.md) | change the engine itself: renderer, shaders, systems, adding features |
| [roadmap.md](roadmap.md) | need something the engine may not have yet: what exists, what is planned, in which order |

## Folders

```
engine/     runtime the player downloads (renderer, scene, player, debug API). No game content.
tools/      authoring kits: mesh/ (geometry), texture/ (procedural textures), noise.js. Pure JS, no DOM.
games/<g>/  one game: game.js, assets/, textures/ (custom recipes), bible.md, memory/, tasks/
agents/     the agent layer: roles, protocol, knowledge, templates
cli/        motor command line (serve, shot, view, stats, eval, task, context-hook)
docs/       this reference
index.html  runs a game: /?game=<name>
view.html   shows one asset: /view.html?game=<g>&asset=<name>&params={json}
```

## Principle: a general engine, not this game's engine

The engine must not assume any kind of game. Tomorrow someone makes a fighting game, a third-person flying game, a management game seen from above with NPCs and AI, or a game with no UI where health is the color of the screen. So:

- Every engine feature is an optional building block with sensible defaults. Nothing turns on unless the game asks for it, or it can be turned off.
- Every default (camera, controls, keys, physics values, sky, lighting, look, UI, timing) can be changed or replaced by the game without editing the engine.
- Escape hatches everywhere: a custom controller, a custom post effect, custom UI elements, custom systems, raw access to the world and the renderer.
- Game-specific content (items, story, rules, assets) never goes into `engine/` or `tools/`.

When adding to the engine, ask: "would a fighting game, a flight game and a management game all be able to use this, or switch it off?"

## Conventions

- Units are meters. Y is up. Yaw 0 looks towards -Z ("north"); positive yaw turns left. Rotations in authoring APIs are degrees `[x, y, z]`.
- Colors are `'#rrggbb'` in sRGB; the engine converts to linear.
- Determinism: an asset is `build(params, kit)`. Same params, same result. Randomness only through `kit.noise.rng(seed)`.
- One asset per file in `games/<g>/assets/<name>.js`. One concern per file.
- No external dependencies, no build step. ES modules loaded straight by the browser. Node 22+ for the CLI.

## What exists and what does not (yet)

Exists: PBR materials (metal/roughness, normal maps, triplanar, alpha-tested foliage with translucency, wind), physical sky with sun and clouds, cascaded soft shadows, ground bounce light, height fog with aerial perspective, planar water reflections with depth-based color and shore foam, bloom, ACES tone mapping with grading, MSAA, instancing with cell culling, distance fade, quality levels, first-person walk/fly controller with cylinder/box colliders, procedural mesh and texture kits, ECS world with systems.

Not yet: skeletal animation, physics simulation, audio, in-game UI, save games, networking, glTF import, LOD meshes, SSAO/SSR. These are engine-developer work (see internals.md) and should be built when a game needs them.
