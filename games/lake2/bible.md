# Lake2: bible

The v1 test game of Motor 3D: the same kind of place as the old `lakeside` scene (deleted in 70ce8b0; last at 9d2a924), built with what the engine has now, so the person can compare. Made by one agent playing the Director, asset artist, lighting artist, gameplay programmer and art director in turn (MVP pace).

## Vision (owner: Director, with the person)
A quiet mountain lake at golden hour; walk down a worn path to a fisherman's cabin on the shore, open its red door and step into a room lit by a lantern and a stove.

## Pillars (owner: Director, with the person)
Calm, believable, lived-in.

## Platform (owner: Director, with the person)
Browser (Chrome, Edge, Safari, Firefox), keyboard and mouse, gamepad (the built-in walker plus `interact` on the west button), touch tap to interact. No text beyond the interaction prompt (English).

## Game design (owner: game design director; written by the Director here)
First-person walk (the engine's walker: WASD, mouse, Shift, Space). One interaction: `interact` (E / pad west / tap) swings the door you look at open or shut; the walker can also push it open. No goals, no UI beyond the prompt. Tuning: `systems/door.js` (TUNE), `systems/footsteps.js` (TUNE), `systems/controls.js`.

## Narrative (owner: Director)
None told. The place implies someone who fishes here and just stepped out: a fire in the stove, a lantern lit, firewood split.

## Art direction (owner: art director)
Realistic with a soft touch. Late golden hour (time 16.6, haze 1.35, warmth 0.45), warm sun, cool shadows. Palette: deep greens and teal water (dominant), weathered brown-grey wood and warm sand (secondary), one accent: the red door (also a red wool blanket inside). Detail where the eye goes: the cabin and its porch, the pier, the shore. Interior: warm, dark corners kept, no crushed black. Tuning: `lighting/lighting.js`.

## Audio direction (owner: audio; written by the Director)
Wind in the trees everywhere, distant birds, small waves at the pier and shore, a crackling stove inside; footsteps on grass, gravel and wood; the door creaks and thuds. Recipes: `sounds/sounds.js`; mix: `sounds/ambience.js` (MIX).

## Level design (owner: level design director; written by the Director)
The old lakeside landform (lake basin 76 m wide, hills, far ridges), with a flat pad for the cabin on the east shore facing the water (`level/terrain.js`: CABIN, START, PATH). The start is a meadow south-west of the cabin: the lake on the left, the cabin on the right third, a path between. The pier leaves the shore below the porch.

## Building blocks (every author appends its own)
- `textures/surfaces.js`: every GPU texture recipe (grass, forestFloor, rock, sand, bark, leaves, needles, blade, planks, siding, shingles, stones, moss, endGrain, wool, iron); `textures/tex.js` tex(kit, name, params, seed).
- `components/wood.js`: grain(kit, rng, mesh) uvs a piece as one board of a planks tile; board(...) makes one; uvFrom(mesh, fn).
- `assets/tree.js` (seed, type broadleaf|conifer, height, autumn, tint); `assets/grass.js` (kind grass|reeds, blades, height, width, colors); `assets/rock.js` (seed, size, moss: a moss layer by facing); `assets/stump.js` (SDF, moss layer); `assets/woodpile.js` (SDF log, regions, copies; logs, length).
- `assets/cabin.js` (seed, weathered; exports DIM): csg openings, unwrap, siding, lining, roof, porch, colliders; `assets/door.js` (width, height, color); `assets/pier.js` (length, width, deckY); `assets/barrel.js`; `assets/stove.js` (lit: own shadowed light); `assets/lantern.js` (intensity, range, shadow, hanging, chain); `assets/furniture.js` (kind table|stool|bench|bed|shelf|rug).
- `level/terrain.js` makeHeight(kit), pathDistance; `level/world.js` addWorld(scene, kit), toWorld(cabin-local point).
- `systems/door.js` addDoor(scene, { entity, hinge, openAngle, reach, prompt }); `systems/footsteps.js`; `systems/prompt.js` makePrompt(scene); `systems/controls.js`.
- `sounds/ambience.js` addAmbience(scene, { pier, stove, shore }).

## Budget (owner: Director)
Defaults (agents/knowledge/performance.md): GPU under 12 ms at medium on an M1, under 2500 draws, under 5 M triangles.

## Out of scope (owner: Director)
Characters, animals, fishing, swimming (the lake bed is walkable), boats, day cycle, menus, saving.
