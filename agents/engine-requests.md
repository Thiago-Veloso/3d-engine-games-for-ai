# Engine requests

The one path from a game to the engine. Game sessions never change the engine on their own: the Director (or a specialist, through its report) appends a request here, and the engine owner session (`ENGINE.md`) reviews it, builds it one at a time and writes back when it is done. Check `docs/roadmap.md` first: the capability may already be planned. Ask for general capabilities (what every game could use: "a camera that can follow any entity at any distance"), never for one game's case ("a camera for my cabin").

The only exception is a small engine bugfix (a clear bug, a few lines, no new or changed API) that blocks a game: it may go to an `engine-developer` brief from the game session, listed under In progress while it runs, and it starts only when In progress is empty and `git status --short engine tools cli docs` shows nothing uncommitted. When done it moves to Done with its commit, for the engine owner to review.

Format: `- [ ] <date> <game> <what is needed, in one line> (why: <what it unblocks>)`. When done: `- [x] ... → done in <commit or doc page>: <how to use it, one line>`.

## Open

- [ ] 2026-11-24 lake2 Check that a dynamic body hinged to the world (`ph.joint('hinge', { a: body })`, b null) still collides with static asset colliders: lake2's door, hung 3 cm inside a wall box, swung 78 degrees outward straight through the wall when its spring pointed that way (seen once in a playtest shot; the game now limits the hinge to the inward side) (why: doors, gates and lids hinged to the world must be stopped by walls, not only by joint limits).
- [ ] 2026-11-24 lake2 Masked coats (`layers` of a layered material) on the terrain material: the terrain's own `layers` key is its 4 splat textures, so a wet band along a shore, moss by facing or puddles by altitude cannot be layered there; lake2 uses a `shader.surface` hook instead (why: weathering on terrain the same way as on meshes, without custom WGSL).
- [ ] 2026-11-24 lake2 Check a hard horizontal tint line across lake2's interior walls at the camera's eye height (below it the boards look greener and darker), present with and without a reflection probe and with roughness raised to 1.3: `shot --game lake2 --cam 33.62,3.65,-14.63 --look 36.68,2.75,-15.31` (why: interiors read as two-toned; probably sky ambient or reflection inside an ambient volume split at the horizon).
- [ ] 2026-11-24 lake2 Interior occlusion: from inside a closed room (lake2's cabin) the whole outdoors in the view frustum is still drawn (about 1500 draws, GPU near the outdoor cost); portals or a coarse occluder volume per building would let interiors cost what they show (why: walkable houses in open worlds).

## In progress

## Done
