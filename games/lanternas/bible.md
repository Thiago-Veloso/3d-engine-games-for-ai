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
Not in this first task. Later: surf, wind, a lantern whoosh, shadow whispers, the ship's horn.

## Level design (owner: level design director)
Placeholder for builders to refine: one small island, roughly 120 to 160 m across. Start on a beach with the wreck. One readable route climbing to the lighthouse on the highest point, with the five lanterns spread so each next one is visible or hinted from the last. Rocks, a few trees and props shape the path and make dark pockets where shadows emerge.

As built in B2: an island about 165 x 145 m whose south face is one broad slope from the beach (south, +z) up to a flat clifftop plateau (28 m) in the north, where the lighthouse stands; cliffs drop into the sea on the north and the high sides. The route is five switchback legs across the slope, a lantern at each turn, so the next lantern always sits in view across and above the last; a dirt trail is carved as a gentle bench between them (trail about 510 m, straight lines about 490 m: about 2.5 minutes at the 3.4 m/s walk). Tree clusters and boulders sit between the legs and toward the island's edges as dark pockets; small stones line the trail. Positions live in `world/route.js`; terrain shape in `world/shape.js`.

## Building blocks (every author appends its own)
- `world/shape.js`: island heightfield from `route.js` (`makeShape(noise, route)` gives heights and trail distance grids, `sampler(grid)`, `coast(noise)`, `island` constants).
- `world/island.js`: `buildIsland(scene, kit)` builds terrain, water, trees, rocks, wreck and props; returns `{ height, trailDistance, models: { lanternUnlit, lanternLit, lighthouse, door } }` for `startRun`.
- `assets/lantern.js` `{ seed, lit }`: post-top lantern, lamp center at `lampHeight` 2.15 m above its base. `assets/lighthouse.js` `{ lit }`: tower, gallery floor at 13.2 m, lamp center at 14.6 m, door recess on +z; exports `gallery`, `plinth`, `radiusAt(y)`. `assets/lighthouse-door.js`: door leaf hinged at x = 0, opening toward +x.
- `assets/rock.js` `{ seed, size, flat, stretch, detail, tone }`, `assets/tree.js` `{ seed, kind: 'pine' | 'round', height }`, `assets/wreck.js`, `assets/barrel.js` `{ seed, tipped }`, `assets/crate.js` `{ seed, size, broken }`.
- `textures/island.js`: the game's GPU surface recipes (list in Art direction).
- `world/route.js` (gameplay): plain data every system reads positions from: `start { position, yaw }` (yaw is the camera yaw in degrees, 0 looks toward -Z), `wreck`, `lanterns` (five `{ position, yaw }` in route order, position is the post base), `lighthouse { position, door, top }` (tower base center, the point in front of the door, the gallery floor where the player lands), `ship { position, yaw }`.
- `play/run.js` (gameplay): `startRun(scene, kit, { models })` builds the whole loop (clock, lanterns, shadows, hits, collapse and respawn, lighthouse finale, win and lose, retry) and returns the run state, also at `scene.store.lanternas` (`hour`, `progress`, `darkness`, `phase`, `onHorn` hook for the ship's horn). `models` replaces any placeholder by key: `hero`, `lanternUnlit`, `lanternLit`, `lighthouse`, `door` (hinge at its local x = 0, 1.2 m wide), `shadow`, `ship`, `beam` (points along +Z from the lamp).
- `play/tuning.js` (gameplay): every tuning value: clock (17:00 to 19:00 over 240 s), hero speeds and hits, camera, hand lantern, lantern light and safe radius, shadow spawn and speed curves, lighthouse beam, interface text.
- `play/controls.js` (gameplay): actions `move`, `look`, `lookPad`, `run`, `interact`, and the `end` context with `retry`.
- `play/hero.js` (gameplay): third-person figure on a capsule character controller with its orbit camera (pulled in front of walls by a sphere cast) and hand lantern light.
- `play/lanterns.js`, `play/shadows.js`, `play/lighthouse.js` (gameplay): the lantern posts (light, sparks, safe pools), the shadow pool (spawn away from light, chase, dissolve, hit), the tower with door, beam and ship.
- `play/placeholders.js` (gameplay): simple stand-in models for every `models` key, built only when the game passes none.
- `ui/hud.js` (gameplay): plain DOM HUD: lantern count, hand lantern pips, sun arc, opening line, interact prompt over the target, hit vignette, fade, end screens.
- `light/mood.js` (lighting): `setupMood(scene, startHour)` sets the base environment, the grading keyframes over the run's hour (`keys`), its own sun path (`sky.sunElevation`, `sky.sunAzimuth`: golden at 17:00, sunset about 17:45, -15 degrees at 19:00), a moon and the star sky; `lightRun(scene, run)` adds a downward pool spot under each lantern, scales lantern lights, lantern glass, hand flame, shadow eyes and sparks by `lantern.duskBoost` over the hour, and turns on the beam mist when the beam is lit. `beamModel(scene)` is the beam shaft passed as `models.beam`.
- `light/night-sky.js` (lighting): `nightSky(scene, { stars })` star field in the sky hook, in light units, so it shows only once the sky is dark.
- `light/beam.js` (lighting): `beamShaft` asset (soft cone that fades along its length and toward its edges), `beamMist(scene, medium)` volumetric mist with an emissive beam cone, `aim(lamp, dir, { angle, reach, color, glow })` each frame.

## Budget (owner: Director)
60 fps on an M1 with engine defaults (agents/knowledge/performance.md). Use the engine's auto settings (`scene.performance`) if trivial.

## Out of scope (owner: Director)
Audio in the first task, saving, menus and settings screens, touch, story beyond the opening and closing lines, combat, more than one island, skeletal animation of the player or shadows.
