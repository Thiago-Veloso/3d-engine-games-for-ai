# Motor 3D: engine reference

A zero-dependency WebGPU game engine for the browser, built to be operated by LLM agents. Everything is code or plain text: geometry, textures, materials, scenes and gameplay are JavaScript modules that always give the same result for the same parameters.

Read only the page you need:

| Page | Read it when you |
|---|---|
| [scene.md](scene.md) | arrange a game: `game.js`, environment, terrain, water, placing assets, player |
| [assets.md](assets.md) | build an asset: meshes, materials, procedural textures |
| [modeling.md](modeling.md) | model in code beyond primitives: shapes from signed distances with smooth blends, booleans on meshes, automatic uvs, mesh inspection, and the loop to see each step |
| [import.md](import.md) | bring files in: glTF/GLB models, image textures (PNG, JPEG, WebP), KTX2 compressed textures, sound files |
| [rendering.md](rendering.md) | anti-aliasing (TAA or MSAA), ambient occlusion, many lights with shadows, glass and liquids, reflections (probes, SSR), normal map tangents, meshlets with GPU culling: what each costs and its quality levels |
| [physics.md](physics.md) | make things collide, fall, roll, swing or be pushed; move characters on floors and stairs; ask the world (rays, sweeps, overlaps, triggers) |
| [animation.md](animation.md) | move things over time: tweens and keyframes on any property (`scene.animate`); skeletal animation of characters and creatures (clips, blending, layers, root motion, IK) |
| [navigation.md](navigation.md) | move agents through the world: navmeshes baked from the collision world (agent sizes, areas and costs, off-mesh links), path queries, crowds with avoidance, rebuilds as the world changes |
| [streaming.md](streaming.md) | make a world bigger than memory: cells streamed around the camera with levels of detail, built in workers within a budget per frame; regions; terrain tiles; the floating origin that keeps kilometers away exact |
| [input.md](input.md) | read the player: actions and bindings (keyboard, mouse, gamepad, touch), menus over play (contexts), rebinding with save and load, button prompts for the device in use, rumble, gestures, testing input headless |
| [gameplay.md](gameplay.md) | write the game's own code: systems, input, UI, saving, and how to reuse code inside a game |
| [tools.md](tools.md) | run, look at or measure anything: CLI, screenshots, contact sheets, debug API |
| [build.md](build.md) | ship the game: `motor build` makes what players receive (bundled code without dev tools, content built ahead as packs, a static site) and reports its size and load time |
| [internals.md](internals.md) | change the engine itself: renderer, shaders, systems, adding features |
| [roadmap.md](roadmap.md) | need something the engine may not have yet: what exists, what is planned, in which order |

## Folders

```
engine/     runtime the player downloads (renderer, scene, player, debug API). No game content.
tools/      authoring kits: mesh/ (geometry), texture/ (procedural textures), noise.js. Pure JS, no DOM.
games/<g>/  one game: game.js (composes), its modules (systems/, components/, ui/, assets/, textures/, level/, lighting/, animation/, shaders/, vfx/, sounds/, narrative/, media/: gameplay.md), bible.md, memory/, tasks/
agents/     the agent layer: roles, protocol, knowledge, templates
cli/        motor command line (serve, doctor, shot, view, inspect, stats, profile, play, eval, task, context-hook)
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

Exists: navigation (navmeshes, paths, crowds: navigation.md), PBR materials (metal/roughness, normal maps, triplanar, alpha-tested foliage with thin-sheet translucency, wind, GPU grass, projected decals, octahedral impostors), custom material shaders and post effects, physical sky with sun and clouds (optional), cascaded soft shadows with caching, local point and spot lights, ambient volumes, ground bounce light, height fog with aerial perspective, planar water reflections with depth-based color and shore foam, GPU particles, bloom, ACES tone mapping with grading, MSAA or TAA, GTAO ambient occlusion, screen-space reflections and parallax reflection probes, clustered lights (hundreds per view) with shadowed spot and point lights, sorted glass and liquids with refraction, MikkTSpace tangents, instancing with cell culling, automatic LOD (QEM simplification keeping seams, switched by measured error in pixels), meshlets with GPU culling (opt-in), terrain occlusion, tiny-object culling, distance fade, quality levels, animation of any property (tweens, keyframes), skeletal animation (GPU skinning, imported and code clips, cross-fades, blends, layers with masks, additive, root motion, two-bone and look-at IK, ground adaptation, animation LOD), procedural textures made on the GPU from the game's own WGSL recipes in milliseconds (JS recipes in workers as the fallback, same bytes for the same recipe), layered materials (coats placed by vertex color, mask textures, facing, altitude, noise or WGSL, blended by height with correct normals), texture inspection (channel, mip, texel density and tiling views; `motor texture` sheets with numbers), procedural audio (DSP toolkit, positional mixer), modeling in code (signed distance shapes with smooth and chamfered booleans, domain operations, noise displacement, colors and regions, meshed by dual contouring with sharp features and adaptive density; booleans on triangle meshes; automatic uvs with charts, conformal flattening and atlas packing; mesh inspection; all heavy steps in workers and cached), import of glTF/GLB models (meshes, materials, node tree, skins and animations), image textures in every material slot, KTX2 compressed textures (BC, ASTC, ETC2) and sound files, collision and physics (one 3D collision world: box, cylinder, sphere, capsule, convex hull, triangle mesh, heightfield and plane shapes in a dynamic AABB tree; ray, shape-cast and overlap queries with layers and masks; rigid bodies with a stable substepped solver, friction, restitution, sleeping; hinge, point, fixed and distance joints; triggers; a capsule character controller with steps, slopes, snapping and pushing; fixed timestep with interpolation), world streaming (cells around the camera at levels of detail, built in workers, placed within a per-frame budget, regions batched apart, terrain tiles) and a floating origin (exact rendering hundreds of kilometers out), input (the game's actions bound to keyboard, mouse, gamepad and touch controls, contexts on a stack, runtime rebinding with save and load, prompts for the last-used device, gestures, rumble, headless injection), the built-in first-person walk (on that controller, keyboard and gamepad) and fly camera, screen picking, procedural mesh and texture toolkits, ECS world with systems, CLI to render, measure and profile.

Not yet (roadmap.md): morph targets, cloth and hair, ragdolls, vehicles, continuous collision for very fast bodies, occlusion culling, dynamic GI, shading models for skin, cloth and hair, night sky, level switching, music system, reverb zones, networking.
