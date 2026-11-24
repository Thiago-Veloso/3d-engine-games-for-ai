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
**Photorealism, as far as the engine goes.** Lake2 is where we learn the engine's real ceiling: every surface and plant is judged against photographs of a real mountain lake, not against other games. The person's verdict on v1: textures carry most of a model's quality and ours read as procedural (round blobs and dark sticks on the path), shapes read as primitives, trees as lollipops, grass sparse and tufty, windows frosted. Craft for how: `agents/knowledge/texturing.md`.

Light and palette stay: late golden hour (time 16.6, haze 1.35, warmth 0.45), warm sun, cool shadows. Deep greens and teal water dominant; weathered silver-brown wood and grey granite secondary; one accent, the red door (and the red wool blanket inside). Colors are real material colors, muted: no saturated greens, no pure black or white. Interior warm, dark corners kept, no crushed black. Tuning: `lighting/lighting.js`.

What realism means here:
- **Study before making.** Every surface and plant starts from real references (photos, scans, botany or geology notes), written down as what it is made of, at what sizes in cm, how it ages and where things collect. A surface made from imagination is redone.
- **No primitive shapes.** Nothing may read as a box, sphere, cylinder or icosphere: rocks are fractured with planes and edges, logs and posts are irregular, boards are not perfect slabs, crowns are branch structures. Primitives are only a starting point for real forms.
- **Three frequencies at real scale.** Macro (meters: patches, wear, damp, color drift across the world, never repeating in view), meso (cm: stones, plates, boards, clumps) and micro (mm: grain, fibres, roughness). Detail sizes follow power laws (many small, few large), cluster and settle where physics puts them; nothing is uniformly scattered.
- **Height first, then everything from height and history.** Albedo, roughness and AO follow the height and the story (wet low, worn high, dust in cavities); normals stay restrained; roughness varies as much as color.
- **Texel density.** Ground and anything within reach: at least 512 px/m, aiming at 1024 px/m within 5 m (detail layers when the engine has them); hero props (door, table, porch) 1024 px/m; far things 256. Even density between neighbours (`--debug texel`).
- **No visible tiling, no linear smears** between materials: transitions by height (sand into the gaps between pebbles, grass encroaching a path in tufts).

Targets per surface (real sizes; values are linear albedo):
- **Meadow ground** (under the grass): dense thatch of dead blades, yellow-brown and grey-green, with clover and moss in the gaps; soil shows only in small dark gaps. Patches of drier or lusher growth every 5 to 20 m. Albedo 0.08 to 0.2. Never a smooth green field.
- **Path**: compacted soil, a trodden band 0.5 to 0.9 m inside a ragged 1.2 m worn margin where grass thins in tufts. Center lower, smoother, darker and slightly less rough; embedded gravel 2 to 40 mm with a power-law size spread, half-buried, gathered in the low ruts and edges; a few roots crossing near trees (3 to 8 cm); leaf and needle litter at the edges, not the center; small rills where it slopes. No uniform dots, no evenly strewn sticks. Albedo 0.1 to 0.2 dry.
- **Forest floor**: a mat of litter, not sticks: under conifers brown-grey needles (1 to 5 cm) in layers with cones (5 to 10 cm) and twigs of three sizes; under broadleaf fallen leaves (5 to 12 cm) curling and overlapping; moss cushions and roots near trunks; darker and moister than the meadow.
- **Shore**: a mountain lake has a gravel and pebble shore, not a pale beach. Wave-sorted: fine gravel to pebbles (1 to 10 cm) toward the water, dark mud and sand between; a drift line of dead reeds and twigs at the high-water mark; a wet band 0.3 to 1 m wide, albedo at 0.5 to 0.7 of dry and roughness down to 0.15 to 0.3, saturated near the water; algae tint on submerged stones.
- **Rock**: granite boulders and outcrops shaped by fracture planes, flat facets and rounded erosion, set deep in the ground. Speckled crystal grain (light feldspar, dark biotite, 1 to 5 mm); cracks follow the planes; crustose lichen as discrete rosettes 1 to 10 cm, pale grey-green and ochre; moss only on tops, north faces and cracks, blended by height; dark water streaks down vertical faces; damp darker foot. Roughness 0.6 to 0.9. Albedo 0.2 to 0.4.
- **Bark**: species-true and at world scale along the trunk (no stretching): pine with scaly plates 5 to 15 cm, orange-brown in the fissures, grey on the plates; broadleaf with vertical furrows 1 to 3 cm deep and ridges 2 to 5 cm wide; smoother bark on branches; moss and lichen on the damp, north and lower side. Albedo 0.1 to 0.2.
- **Trees**: real crown structure: trunk, scaffold branches, branches, twigs, foliage grouped at twig ends, with sky holes, an irregular silhouette, an empty shadowed interior and light tops over dark undersides. Leaf cards carry twigs with leaves at real size (leaves 5 to 12 cm, cards 0.4 to 0.8 m), hue varying per cluster, yellow-green and glowing when backlit, a soft sheen (roughness about 0.45). Conifers: dense drooping sprays, layered whorls, dead lower branches. No balls of clusters.
- **Grass**: a meadow has thousands of shoots per m²; ours reads dense through a thatch ground plus dense clumps near the player that thin with distance. Two to four species (fine grasses, broader blades, seed heads, a few flowers), clumped by cells, lengths 20 to 60 cm, blades 3 to 6 mm wide, curved and leaning together in a clump, dark at the base, light and dry at the tips, translucent against the sun. No isolated dark tufts on a smooth green.
- **Wood**: the cabin's cedar weathered to silver-grey where sun and rain reach, brown under the eaves and porch roof; boards 10 to 25 cm of varied width, raised grain and checks along it, end grain darker and cracked, rust streaks under nails, worn edges and a darker band where hands and feet touch. Roughness 0.75 to 0.9. Lap siding must read as overlapping boards with a shadow line, never as a grid.
- **Glass**: old thin panes (3 mm), clear, near-zero roughness, slightly wavy so reflections bend, a film of dust and grime in the corners and at the bottom of each pane. From outside the reflection of the sky and trees dominates; never milky or frosted.
- **Water**: clear near the shore (the stones on the bottom visible to 1 to 2 m), dark teal in the deep, reflection dominant at grazing angles; ripples in drifting wind patches, calm sheets between; almost no foam on a calm lake.

How it is judged: side by side with the reference photo for that surface, at 1 m, 5 m and 30 m, in the scene's light, with `motor texture` (seam, repetition, channel ranges) and the debug views `albedo`, `roughness`, `texel`, `tiling`, `layers`. Where the engine cannot yet reach the target (terrain blending, anti-tiling, detail maps, parallax, dense grass), build the best the tools allow and report the gap; the gaps are listed in the art director's decision of 2026-11-24.

References:
- Mikkelsen, Practical Real-Time Hex-Tiling (JCGT 2022): https://jcgt.org/published/0011/03/05/
- Heitz and Neyret, High-Performance By-Example Noise using a Histogram-Preserving Blending Operator (HPG 2018); Unity's stochastic texturing: https://blog.unity.com/technology/procedural-stochastic-texturing-in-unity
- Quilez, texture repetition: https://iquilezles.org/articles/texturerepetition/
- Height-based layer blending (Unreal landscape materials): https://dev.epicgames.com/documentation/unreal-engine/landscape-materials-in-unreal-engine
- Tatarchuk, Parallax Occlusion Mapping (SIGGRAPH 2006): https://advances.realtimerendering.com/s2006/Tatarchuk-POM.pdf
- Engman, forest ground breakdown (height first, layer order, scale): https://80.lv/articles/forest-ground-substance-breakdown/
- Megascans surface scans: 2 x 2 m at 4096 px/m, the scale real ground detail lives at: Megascans surface listings on https://www.fab.com
- Wohllaib, Procedural Grass in Ghost of Tsushima (GDC 2021; clumping, density, LOD): https://gdcvault.com/play/1027214/
- Sanders, Between Tech and Art: The Vegetation of Horizon Zero Dawn (GDC 2018): https://www.gdcvault.com/play/1025530
- SpeedTree modeling approach (branch hierarchy, fronds, leaf clusters): https://docs.unity.com/en-us/speedtree-modeler/10/modeling-approach
- Barré-Brisebois and Bouchard, Approximating Translucency (GDC 2011); Habel et al., Physically Based Real-Time Translucency for Leaves (EGSR 2007)
- Lagarde, Water drop series on wet surfaces (seblagarde.wordpress.com); Jensen et al., Rendering of Wet Materials (EGWR 1999): https://graphics.stanford.edu/~henrik/papers/egwr99
- Texel density in first-person games (1024 to 2048 px/m near the camera): https://www.vertexschool.com/texel-density-guide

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
- `lighting/lighting.js` await addLighting(scene) -> { state, clock, setHour(h), setPace(min), hold(fields), release(), refresh() }: the day cycle (LIGHT: clock, sky paths, keyed look per hour, exposure and eye adaptation, night lamp boost, interior grade); `lighting/sky.js` bodyAt, dirOf, sceneEV, skyLight (sun and moon paths, what the engine's sky is asked to show); `lighting/night.js` addNight(scene) -> { update } (star dome, moon, sky grade).

## Budget (owner: Director)
Defaults (agents/knowledge/performance.md): GPU under 12 ms at medium on an M1, under 2500 draws, under 5 M triangles.

## Out of scope (owner: Director)
Characters, animals (fish only as catches), boats, day cycle, menus, saving.
