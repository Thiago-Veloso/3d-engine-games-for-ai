# Lanternas: bible

Every agent follows this file. Each section names its owner, who keeps it true; others propose changes through the Director. Building blocks is shared: each author appends its own lines.

## Vision (owner: Director, with the person)
Shipwrecked on a small island as the sun goes down, the player runs between pools of warm lantern light up to a dark lighthouse, chased by shadows that grow bolder as night falls, and lights the beam that calls a ship home. The image: a tiny figure with a hand lantern on a dusky path, a lit lantern behind, the dark lighthouse above, shadow eyes glowing at the edge of the light.

## Pillars (owner: Director, with the person)
Light is safety. Race the sun. Warm against cold.

## Platform (owner: Director, with the person)
English on screen. Desktop Chrome first (WebGPU browsers). Keyboard and mouse required; gamepad nice to have (same actions). No touch. Session 3 to 5 minutes.

## Game design (owner: game design director)
**Experience:** a short, tense run from light to light against the sunset, ending in a big warm payoff.

**Arc.** Beginning: the player wakes on the beach next to a wrecked rowboat at sunset; the lighthouse stands dark on the highest point; one short line on screen: "Light the path to the lighthouse before night." Middle: five lanterns on posts along one route up the island, each a checkpoint and a safe pool of light. End: with all five lit the lighthouse door opens; the player climbs, lights the beam, it sweeps the island dissolving every shadow, a ship's horn sounds, a distant ship turns toward the island; end screen with the time taken.

**Core loop.** Read the route, run to the next lantern, press Interact to light it (warm light on, sparks), catch breath inside its light, run on. The sun sets in real time: about 4 minutes from late afternoon to full night.

**Shadows.** Dark blobby shapes with glowing eyes emerge from dark places (away from lit lanterns) and drift toward the player. The darker it gets, the more spawn and the faster they drift. Inside the radius of a lit lantern they cannot enter: one that touches the light dissolves. The player's hand lantern gives a small glow but no protection.

**Hits and checkpoint.** A shadow touching the player pushes them back and dims the hand lantern one step; 3 hits and the player collapses and respawns at the last lit lantern (time keeps running, shadows near it are cleared). The hand lantern refills inside a lit lantern's light.

**Win and lose.** Win: the beam is lit before full night. Lose: full night falls before the lighthouse is lit; shadows close in, darkness, a Retry prompt restarts the whole run.

**Player and camera.** A simple stylized figure (capsule body and head, with a hand lantern) on the engine's character controller. Third-person orbit camera: mouse orbits (pointer lock), camera pulled in front of walls, slight lag.

**Controls (actions, input.md).** move: WASD / left stick. look: mouse / right stick. run: Shift / left stick press. interact: E / gamepad south (A). retry: Enter or E on the end screens / gamepad south.

**Interface flow.** Opening line (fades after a few seconds) → HUD during play: lanterns lit "n / 5" and a small sun arc dipping toward the horizon; an "E Light" prompt near an unlit lantern or the lighthouse door → win screen with time / lose screen with Retry.

**Tuning intent.** Session ~4 min of sun; the route walkable in ~3 min, so there is about one minute of slack for hits and detours. Lantern safe radius large enough to stand in comfortably (~5 m). Shadows threatening but slow at first, a real chase in the last minute. Values live in `games/lanternas/play/tuning.js` (created by B1).

## Narrative (owner: Director)
Almost none: one opening line, the end message, the ship's horn. No dialogue.

## Art direction (owner: art director)
Placeholder for builders to refine: warm stylized low-poly, chunky readable shapes, soft gradients. Golden hour sliding to deep blue night; lanterns and the lighthouse beam are the warm amber accents against cool blues and violets. Shadows are flat near-black blobs with two bright eyes, readable against the dusk.

As built in B2 (asset artist): low-poly faceted forms with flat shading (rocks from displaced icospheres, pines as stacked seven-sided cones, round trees as clustered icospheres) carrying soft procedural surfaces from `textures/island.js` (meadow, sand, trail, cliff, bark, needles, canopy, boards, paintedBoards, masonry, ironwork, glass). Warm olive meadow, pale warm sand, red-brown trail; the lighthouse is whitewashed masonry with two brick-red bands, a grey stone plinth and dark painted iron; the wreck is a faded teal rowboat with weathered trim. Lantern glass is dark smoky when unlit and warm emissive amber when lit.

## Audio direction (owner: audio)
**Identity:** few, soft, warm sounds over a breathing natural bed; nothing harsh, nothing that repeats. Warm against cold carries into sound: lanterns and the beam are warm (soft whooshes, fire crackle, a low F major bloom), the shadows are cold breath and a low hum. No music bed: the island's air is the score, and the only melodic moments are the beam, the ship's horn and the win.

**What is heard where.** Bed: surf (stereo, louder on the beach, softer on the clifftop) and wind (rises with height); as night falls the dusk breeze crossfades into a darker, lower night wind with a faint moan, and the whole bed loses its highs (amb bus lowpass 14 kHz at dusk to about 2.6 kHz at night). Footsteps follow the ground under the hero: sand below the tide line, dirt on the trail and the lighthouse plaza, grass elsewhere, faster cadence when running. A lit lantern whooshes alight and keeps a small warm crackle heard within a few meters. Shadows: one breathy hum follows the nearest one and grows with closeness and with their number; each dissolve is a short falling exhale. A hit is a soft thump, a cold rush and a small clink of the hand lantern. Finale: the beam ignites with a deep swell and a warm chord, the ship answers with a distant two-note horn (F2 and C3) from the sea, and the win is a soft harp rising over a pad in F. Losing is a low minor pad sinking and closing as the dark rushes in.

**Mix.** Buses `amb`, `steps`, `world`, `sfx`, `stinger` under the master's safety limiter. Targets (recipe normalization, LUFS): bed about -27 integrated, footsteps -24 transient (heard as a pulse under the bed), lantern crackle -30, shadow hum -23 before distance, events -19 to -25 transient, beam, horn and stingers -18 to -21. Recipes in `sounds/recipes.js`, levels and distances in `sounds/mix.js` (`mix`).

## Level design (owner: level design director)
Placeholder for builders to refine: one small island, roughly 120 to 160 m across. Start on a beach with the wreck. One readable route climbing to the lighthouse on the highest point, with the five lanterns spread so each next one is visible or hinted from the last. Rocks, a few trees and props shape the path and make dark pockets where shadows emerge.

As built in B2: an island about 165 x 145 m whose south face is one broad slope from the beach (south, +z) up to a flat clifftop plateau (28 m) in the north, where the lighthouse stands; cliffs drop into the sea on the north and the high sides. The route is five switchback legs across the slope, a lantern at each turn, so the next lantern always sits in view across and above the last; a dirt trail is carved as a gentle bench between them (trail about 510 m, straight lines about 490 m: about 2.5 minutes at the 3.4 m/s walk). Tree clusters and boulders sit between the legs and toward the island's edges as dark pockets; small stones line the trail. Positions live in `world/route.js`; terrain shape in `world/shape.js`.

## Building blocks (every author appends its own)
- `world/shape.js`: island heightfield from `route.js` (`makeShape(noise, route)` gives heights and trail distance grids, `sampler(grid)`, `coast(noise)`, `island` constants).
- `world/island.js`: `buildIsland(scene, kit)` builds terrain (meadow re-projected triplanar on slopes, fine grain detail up close), water, trees, rocks, wreck and props; returns `{ height, trailDistance, models: { lanternUnlit, lanternLit, lanterns, lighthouse, door, hero, ship } }` for `startRun`; `lanterns` is five `{ unlit, lit }` pairs, one per route lantern index.
- `assets/lantern.js` `{ seed, lit }`: post-top lantern, lamp center at `lampHeight` 2.15 m above its base. `assets/lighthouse.js` `{ lit }`: tower, gallery floor at 13.2 m, lamp center at 14.6 m, door recess on +z; exports `gallery`, `plinth`, `radiusAt(y)`. `assets/lighthouse-door.js`: door leaf hinged at x = 0, opening toward +x.
- `assets/lantern.js` `variants`: five `{ variant, seed }` param sets (square braced, hex on lashed pole, round cage on cairn, tall with trail sign, squat gabled on strapped post), each with seeded wear and lean; lamp center stays at `lampHeight`.
- `assets/castaway.js` `{ seed, bake }`: the player, an adult castaway about 1.78 m in a mustard oilskin coat (yoke, placket, flap pockets, belt, front and back vents, drape folds), sou'wester, knit scarf, canvas trousers and leather boots, holding a hurricane lantern by its bail in the left hand (+x). Sculpted with signed distances, auto uvs, normals and AO baked from detailed shapes (`bake: false` skips baking for fast looks). Skinned with painted weights to 17 joints (`joints`: hips, spine, neck, head, thigh/shin/foot and arm/forearm/hand .L/.R, plus `lantern`, a child of hand.L at the bail grip, free to swing); `lanternHand` is the flame center. Recipes in `textures/castaway.js` (`oilskin`, `knit`, `twill`, `bootLeather`, `skin`, `hair`).
- `assets/ship.js` `{ seed }`: a small steam-sail coaster about 26 m long, bow to +Z, braced square sails, jib and gaff sail, funnel (`funnelTop` for smoke), warm lit portholes, windows and masthead light.
- `textures/gear.js`: cloth and character recipes (`oilskin`, `wool`, `canvas`, `leather`, `skin`, `sailcloth`) and `meadowDetail`, the ground grain detail.
- `assets/rock.js` `{ seed, size, flat, stretch, detail, tone }`, `assets/tree.js` `{ seed, kind: 'pine' | 'round', height }`, `assets/wreck.js`, `assets/barrel.js` `{ seed, tipped }`, `assets/crate.js` `{ seed, size, broken }`.
- `textures/island.js`: the game's GPU surface recipes (list in Art direction).
- `world/route.js` (gameplay): plain data every system reads positions from: `start { position, yaw }` (yaw is the camera yaw in degrees, 0 looks toward -Z), `wreck`, `lanterns` (five `{ position, yaw }` in route order, position is the post base), `lighthouse { position, door, top }` (tower base center, the point in front of the door, the gallery floor where the player lands), `ship { position, yaw }`.
- `play/run.js` (gameplay): `startRun(scene, kit, { models })` builds the whole loop (clock, lanterns, shadows, hits, collapse and respawn, lighthouse finale, win and lose, retry) and returns the run state, also at `scene.store.lanternas` (`hour`, `progress`, `darkness`, `phase`, `onHorn` hook for the ship's horn). `models` replaces any placeholder by key: `hero`, `lanternUnlit`, `lanternLit`, `lighthouse`, `door` (hinge at its local x = 0, 1.2 m wide), `shadow`, `ship`, `beam` (points along +Z from the lamp).
- `play/tuning.js` (gameplay): every tuning value: clock (17:00 to 19:00 over 240 s), hero speeds and hits, camera, hand lantern, lantern light and safe radius, shadow spawn and speed curves, lighthouse beam, interface text.
- `play/lanterns.js` (gameplay): `createLanterns(scene, { points, variants })` places one `{ unlit, lit }` pair per route index (dynamic, so lighting swaps no static batch); lights stay enabled at intensity 0 when off, because switching a light on or off restarts bounce light (a 0.3 to 1 s frame). Do the same for any light the game turns on during play.
- `play/hero-motion.js` (gameplay): `animateHero(scene, hero)` procedural walk, run, idle breath, hit stagger and collapse through `onPose`, by joint name only (any body on the castaway joint names works), cadence from `mix.steps` strides so steps match the footstep sounds; tuning in `tuning.js` `heroMotion`.
- `play/safe-marks.js` (gameplay): `markSafeZones(scene, kit, run)` a warm projected ring (decal, recipe `textures/marks.js` `safeRing`) at each lit lantern's safe radius, fading out between `lantern.safeMark.fade` hours as the light pool takes over; decals need Chrome or Edge.
- `play/controls.js` (gameplay): actions `move`, `look`, `lookPad`, `run`, `interact`, and the `end` context with `retry`.
- `play/hero.js` (gameplay): third-person figure on a capsule character controller with its orbit camera (pulled in front of walls by a sphere cast) and hand lantern light.
- `play/lanterns.js`, `play/shadows.js`, `play/lighthouse.js` (gameplay): the lantern posts (light, sparks, safe pools), the shadow pool (spawn away from light, chase, dissolve, hit), the tower with door, beam and ship.
- `play/placeholders.js` (gameplay): simple stand-in models for every `models` key, built only when the game passes none.
- `ui/hud.js` (gameplay): plain DOM HUD: lantern count, hand lantern pips, sun arc, opening line, interact prompt over the target, hit vignette, fade, end screens.
- `light/mood.js` (lighting): `setupMood(scene, startHour)` sets the base environment, the grading keyframes over the run's hour (`keys`), its own sun path (`sky.sunElevation`, `sky.sunAzimuth`: golden at 17:00, sunset about 17:45, -15 degrees at 19:00), a moon and the star sky; `lightRun(scene, run)` adds a downward pool spot under each lantern, scales lantern lights, lantern glass, hand flame, shadow eyes and sparks by `lantern.duskBoost` over the hour, and turns on the beam mist when the beam is lit. `beamModel(scene)` is the beam shaft passed as `models.beam`.
- `light/night-sky.js` (lighting): `nightSky(scene, { stars })` star field in the sky hook, in light units, so it shows only once the sky is dark.
- `light/beam.js` (lighting): `beamShaft` asset (soft cone that fades along its length and toward its edges), `beamMist(scene, medium)` volumetric mist with an emissive beam cone, `aim(lamp, dir, { angle, reach, color, glow })` each frame.
- `sounds/recipes.js` (audio): every sound recipe of the game: `stepSand`, `stepGrass`, `stepDirt` (8 takes each), `waves`, `wind`, `windNight`, `crackle` (seeded per lantern), `hum`, `ignite`, `dissolve`, `hit`, `beam`, `horn`, `win`, `lose`.
- `sounds/mix.js` (audio): `startAudio(scene, run, island)` defines the recipes and buses, plays the bed, footsteps by surface, lantern, shadow, hit and finale sounds by watching the run state, and sets `run.onHorn`; all levels and distances in its exported `mix`.

## Budget (owner: Director)
60 fps on an M1 with engine defaults (agents/knowledge/performance.md). Use the engine's auto settings (`scene.performance`) if trivial.

## Out of scope (owner: Director)
Audio in the first task, saving, menus and settings screens, touch, story beyond the opening and closing lines, combat, more than one island, skeletal animation of the player or shadows.
