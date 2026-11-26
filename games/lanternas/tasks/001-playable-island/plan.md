# Plan: Playable island

Briefs in order: B1, then B2, then B3. Shapes: agents/protocol.md. MVP pace: each gate is one quick look (one screenshot or one playthrough), one fix round at most.

Shared contract between briefs: `games/lanternas/world/route.js` exports plain data: `start` (player spawn and yaw), `wreck`, `lanterns` (five `{ position, yaw }` in route order), `lighthouse` (`{ position, door, top }`), `ship` (far point at sea). B1 creates it with placeholder positions on flat ground; B2 rewrites the values to fit the real island; B3 reads it. Gameplay code reads positions only from there.

## B1 gameplay-programmer: the whole loop on placeholder ground
Kind: production
Gate: game-design-director
Goal: every rule of the game working on the current flat ground, so B2 and B3 only change the world and the light. This is the mechanic the person judges first.
Scope: `games/lanternas/play/` (your modules), `games/lanternas/world/route.js` (create with placeholder data), `games/lanternas/ui/` (HUD as plain DOM), lines in `game.js` that compose them. Placeholder shapes for lanterns, lighthouse and shadows are yours until B2 replaces them (simple primitives, clearly named so they can be swapped).
Inputs: bible Game design (arc, shadows, hits, controls, interface flow, tuning intent). docs/capabilities.md rows: Controllers and Camera (own controller object), Character controller, Queries (camera pulled in front of walls), Actions and bindings, Contexts, Devices (pointer lock, gamepad), Local lights, Particles (sparks, shadow dissolve), Tweens and keyframes (door, fades), ECS and systems, Time, Interface (DOM, `scene.debugHud(false)` for play), World to screen (interact prompt), Atmosphere and sky (`environment({ time })` driven by the run clock), Auto-tune (already on in game.js).
Acceptance:
- Third-person figure (capsule body, head, hand lantern with a small light) with mouse orbit, WASD, Shift run, E / gamepad south to interact; camera never inside walls.
- Run clock drives the sun from ~17:00 to full night in ~4 min; HUD shows lanterns n/5 and a small sun arc; opening line at start; E prompt near an unlit lantern / the open lighthouse door.
- Lighting a lantern: warm local light on, spark burst, becomes the checkpoint. Shadows spawn away from lit light, more and faster as it darkens, drift to the player, dissolve on entering a lit radius; a hit pushes back and dims the hand lantern; 3 hits collapse and respawn at the last lit lantern.
- All five lit opens the lighthouse door; interact at the top lights a sweeping beam that dissolves every shadow, the distant ship turns, end screen with time. Night first: shadows close in, lose screen, Retry restarts cleanly.
Minimal check: one scripted playthrough with `eval`/`engine.simulate` reaching the win screen, and one reaching the lose screen; report the win time in seconds and fps. Save `deliverables/B1-play.png` (mid-run, a lit lantern and shadows in frame).
Notes: all tuning values in `games/lanternas/play/tuning.js`. Lantern light color/intensity/radius are placeholders B3 will tune: expose them in tuning.js. Shadows are simple meshes (blob plus two emissive eyes), no skeletons. Ship's horn: leave a hook, no sound in this task. Seeded randomness only.

## B2 asset-artist: the island, its objects and the route
Kind: production
Gate: art-director
Goal: the real place: a small island the route climbs, with the wreck at the start and the dark lighthouse on top, replacing the flat ground and B1's placeholder shapes.
Scope: `games/lanternas/assets/`, `games/lanternas/world/` (terrain, water, placement; rewrite the values in `route.js`), lines in `game.js` for the world. Append the art and level placeholders in the bible with what you actually made (one paragraph each). Do not change rules in `play/`; swap placeholder meshes through the names B1 left.
Inputs: bible Art direction and Level design placeholders, B1's route.js and placeholder names. docs/capabilities.md rows: Terrain, Terrain materials, Water, Scatter, Instancing, Asset builders, Primitives and mesh methods, Signed distance modeling (rocks), GPU texture recipes, Layered materials, Foliage (trees), Local lights (asset `lights` for the lantern and lighthouse lamp positions), Collision world (colliders on everything solid), `audit`, `view`.
Acceptance:
- Island ~120-160 m across in water, beach start with a wrecked rowboat, one readable route climbing to the lighthouse on the highest point; each next lantern visible or hinted from the last; dark pockets (rocks, trees) where shadows can emerge.
- Assets in warm stylized low-poly at true scale: lantern on post (with a lamp point for the light), lighthouse with an opening door and a reachable top, wreck, a few rock and tree variants, a couple of props. Nothing floats, sinks or lacks a collider.
- Walking the route at walk speed takes about 3 minutes (B1's run still wins with slack).
- `motor audit` clean; frame within budget.
Minimal check: one `shot --sweep` contact sheet `deliverables/B2-island-sheet.png` (start, mid-route, lighthouse, an overview) and the measured route walk time.
Notes: rewrite route.js values only, keep its shape. Lighting stays as it is; B3 owns it.

## B3 lighting-artist: dusk to night, lantern pools and the beam
Kind: production
Gate: art-director
Goal: the mood that makes the game: warm golden hour sliding into deep blue night over the run, lit lanterns as unmistakable warm safe pools, the lighthouse beam as the payoff.
Scope: `games/lanternas/light/` (your modules: environment keyframes along the run clock, exposure, grading, fog), the light values in `play/tuning.js` (color, intensity, radius, shadow), the beam's look (a spot light plus a visible cone or volumetric shaft), a night sky if needed, lines in `game.js`.
Inputs: bible Art direction and Pillars, B1's run clock (how it drives time), B2's island. docs/capabilities.md rows: Atmosphere and sky, Night sky (sky hook, `directional` moon), Exposure (auto exposure keeps night dark), Tone map, grading, bloom, Height fog, Volumetric fog and light (beam shaft, if within budget), Local lights, Local light shadows, Bounce light, `shot --sweep` across hours, `profile`.
Acceptance:
- Start reads late golden afternoon, the last minute reads night: dark but the path, shadows' eyes and the lighthouse silhouette still readable.
- A lit lantern pool is clearly bounded so the player sees where safety ends; the hand lantern is a small, weaker glow.
- The beam sweeps visibly across the island at the end and reads as the brightest, warmest thing in the game.
- 60 fps on the M1 at the darkest moment with all five lanterns and the beam on.
Minimal check: one `shot --sweep` across four moments of the run (start, two lit, last minute, beam on) saved as `deliverables/B3-mood-sheet.png`, with GPU ms of the worst frame.
