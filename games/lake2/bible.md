# Lake2: bible

The v1 test game of Motor 3D: the same kind of place as the old `lakeside` scene (deleted in 70ce8b0; last at 9d2a924), built with what the engine has now, so the person can compare. Made by one agent playing the Director, asset artist, lighting artist, gameplay programmer and art director in turn (MVP pace).

## Vision (owner: Director, with the person)
A quiet mountain lake at golden hour; walk down a worn path to a fisherman's cabin on the shore, open its red door and step into a room lit by a lantern and a stove.

## Pillars (owner: Director, with the person)
Calm, believable, lived-in.

## Platform (owner: Director, with the person)
Browser (Chrome, Edge, Safari, Firefox), keyboard and mouse, gamepad (the built-in walker plus the game's actions: interact west, fish right trigger, rod north, dive east, rise south), touch tap to interact. Text: the interaction prompt and a small HUD (goal, cast and tension bar, catch card, short notes), English.

## Game design (owner: game design director; written by the Director here)
First-person walk at a calm pace (2 m/s, Shift 4.5 m/s), footsteps at a real stride. `interact` (E / pad west / tap) swings the door you look at, takes the rod, climbs out of the water, lays out the catch; the walker can also push the door open.
Goal (the session's shape): take the fisherman's rod by the cabin door, catch three fish and an Arctic char, lay the catch on the cabin table. Fishing: hold `fish` (click / right trigger / R) to charge a cast (a ring marks the landing), wait for nibbles and the bite (seen on the float and heard), strike in its window, then hold to reel against the line's tension, easing off when the fish runs. Species by depth: roach, perch, pike near the shore, brown trout further out, the rare char only in deep water. `rod` (Q / pad north) puts the rod away.
Water: wading slows you; chest deep you swim (breaststroke rhythm, `C` / pad east dives, Space rises, idle floats up, E climbs out at the pier); under the surface the view turns to green-teal murk with light shafts and the sound muffles. No stamina, no breath limit.
Tuning: `systems/door.js`, `systems/footsteps.js`, `systems/controls.js` (WALK), `systems/water.js` (SWIM), `systems/fishing.js` (FISH), `components/fish.js` (SPECIES), `systems/goal.js` (GOAL).

## Narrative (owner: Director)
None told. The place implies someone who fishes here and just stepped out: a fire in the stove, a lantern lit, firewood split.

## Art direction (owner: art director)
Realistic with a soft touch. Late golden hour (time 16.6, haze 1.35, warmth 0.45), warm sun, cool shadows. Palette: deep greens and teal water (dominant), weathered brown-grey wood and warm sand (secondary), one accent: the red door (also a red wool blanket inside). Detail where the eye goes: the cabin and its porch, the pier, the shore. Interior: warm, dark corners kept, no crushed black. Tuning: `lighting/lighting.js`.

## Audio direction (owner: audio; written by the Director)
Wind in the trees everywhere, distant birds, small waves at the pier and shore, a crackling stove inside; footsteps as heel and toe at a real stride on grass, forest floor, the dirt path, wet sand, wood and in water; the door creaks and thuds. Water: a splash going in, swim strokes, an underwater room tone with the whole mix muffled, breath bubbles, coming up for air. Fishing: the cast's whip and spool, the float's plop, nibble plips and the bite's plunk, the reel's ratchet, the line's strain rising with tension, a hooked fish thrashing, the landed fish dripping, a soft plucked note for each step of the goal (no fanfare). Recipes: `sounds/sounds.js`, `sounds/water.js`, `sounds/fishing.js`; mix: `sounds/ambience.js` (MIX).

## Level design (owner: level design director; written by the Director)
The old lakeside landform (lake basin 76 m wide, hills, far ridges), with a flat pad for the cabin on the east shore facing the water (`level/terrain.js`: CABIN, START, PATH). The start is a meadow south-west of the cabin: the lake on the left, the cabin on the right third, a path between. The pier leaves the shore below the porch.

## Building blocks (every author appends its own)
- `textures/surfaces.js`: every GPU texture recipe (grass, forestFloor, rock, sand, bark, leaves, needles, blade, planks, siding, shingles, stones, moss, endGrain, wool, iron); `textures/tex.js` tex(kit, name, params, seed).
- `components/wood.js`: grain(kit, rng, mesh) uvs a piece as one board of a planks tile; board(...) makes one; uvFrom(mesh, fn).
- `assets/tree.js` (seed, type broadleaf|conifer, height, autumn, tint); `assets/grass.js` (kind grass|reeds, blades, height, width, colors); `assets/rock.js` (seed, size, moss: a moss layer by facing); `assets/stump.js` (SDF, moss layer); `assets/woodpile.js` (SDF log, regions, copies; logs, length).
- `assets/cabin.js` (seed, weathered; exports DIM): csg openings, unwrap, siding, lining, roof, porch, colliders; `assets/door.js` (width, height, color); `assets/pier.js` (length, width, deckY); `assets/barrel.js`; `assets/stove.js` (lit: own shadowed light); `assets/lantern.js` (intensity, range, shadow, hanging, chain); `assets/furniture.js` (kind table|stool|bench|bed|shelf|rug).
- `level/terrain.js` makeHeight(kit), pathDistance; `level/world.js` addWorld(scene, kit), toWorld(cabin-local point).
- `systems/door.js` addDoor(scene, { entity, hinge, openAngle, reach, prompt }); `systems/footsteps.js`; `systems/prompt.js` makePrompt(scene); `systems/controls.js`.
- `sounds/ambience.js` addAmbience(scene, { pier, stove, shore }) -> { setUnder(0..1) }; `sounds/water.js` (splash, stroke, underwater, bubbles, emerge); `sounds/fishing.js` (cast, plop, nibble, bite, click, strain, thrash, landed, pickup, pluck).
- `systems/ground.js` makeGround(kit) -> (x, z, feetY, ground) -> { surface, depth }; `systems/footsteps.js` addFootsteps(scene, { surfaceAt, rng }), strideAt(speed).
- `systems/water.js` addWater(scene, { level, prompt, fx, look, mix }) -> { mode, under, amount, camDepth, ... }: wading, the swim controller, diving, climbing out; `shaders/underwater.js` addUnderwater(scene, { level }) -> { set(amount, depth) }, CAUSTICS(level) (terrain surface hook); `vfx/water.js` makeWaterFx(scene) -> { splash, breath, under }; `vfx/ripples.js` makeRipples(scene, { level }) -> { at, pulse, idle, show }.
- `systems/fishing.js` addFishing(scene, { kit, level, prompt, hud, water, rodSpot, onCatch }); `components/fish.js` SPECIES, rollFish(rng, depth, luck), weightOf; `systems/goal.js` addGoal(scene, { hud, prompt, table }); `ui/hud.js` makeHud() -> { goal, power, tension, card, note }; `systems/prompt.js` now want(label, action, priority) per frame.
- `assets/rod.js` (seed, length; bend via material params); `assets/bobber.js` (size); `assets/fish.js` (species, length, seed).

## Budget (owner: Director)
Defaults (agents/knowledge/performance.md): GPU under 12 ms at medium on an M1, under 2500 draws, under 5 M triangles.

## Out of scope (owner: Director)
Characters, animals (fish only as catches), boats, day cycle, menus, saving.
