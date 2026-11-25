# Navigation: navmeshes, paths, crowds

`scene.navmesh(opts)` bakes a navigation mesh from the collision world (everything `scene.physics` knows that does not move: placed colliders, meshes, hulls, terrain and streamed terrain tiles, the ground plane), in tiles, in workers. It is a tool: where agents go, why, and what they do when they get there is the game's code. There are no behaviors, enemies or patrols in the engine.

```js
const nav = scene.navmesh({
  name: 'people',
  agent: { radius: 0.35, height: 1.8, maxSlope: 40, stepHeight: 0.35 },   // meters and degrees
  bounds: { min: [-40, -2, -40], max: [40, 12, 40] },                     // or around: { radius: 160 } for a streamed world
  areas: { mud: { cost: 4 }, road: { cost: 0.7 }, door: {} },              // the game's own area names and costs
});
await nav.whenReady();
```

## Options

| Option | Default | What it does |
|---|---|---|
| `agent.radius`, `height`, `maxSlope`, `stepHeight` | 0.4, 1.8, 45, 0.4 | The body the mesh is for: walls are kept `radius` away, ceilings lower than `height` close a passage, slopes steeper than `maxSlope` are not walkable, steps up to `stepHeight` are climbed. Several agent sizes are several navmeshes (a person, a horse, a cart), each with its own name. |
| `bounds` | the static colliders' box | `{ min: [x, y, z], max }`: the region to bake. Needed with an infinite ground plane. |
| `around` | none | `{ radius, hysteresis, focus }`: only tiles within `radius` of `focus()` (the camera by default) exist; tiles farther than `radius + hysteresis` are dropped. For large and streamed worlds. |
| `cellSize`, `cellHeight` | radius / 2, min(cell / 2, step / 3) | Voxel size of the bake: smaller is more exact and slower. |
| `tileSize` | 24 m | One tile is baked at a time in a worker; a change rebuilds only the tiles it touches. |
| `regionSize` | 6 m | Walkable space is cut into pieces no larger than this before it becomes polygons, which keeps polygons compact (no long slivers). |
| `maxError`, `maxEdge` | 1.3 cells, 12 m | How far simplified borders may leave the voxel outline; longest border edge. |
| `minRegion` | 1.5 m² | Walkable islands smaller than this, not touching a tile border, are dropped (table tops, crate lids). |
| `detailSpacing`, `detailError` | 1 m, max(1.5 cells high, 8 cm) | Polygons whose surface departs from their flat outline by more than `detailError` keep a height grid at `detailSpacing`, so heights on terrain and stairs follow the ground. |
| `areas` | `walkable` | `{ name: { cost } }`, up to 63. Cost multiplies the length of a path through the area; queries may override costs or exclude areas. |
| `areaOf(collider)` | by `collider.surface` | Returns an area name, `null` (walkable) or `false` (an obstacle, never walkable). By default a collider whose `surface` names an area gives that area (stairs with `surface: 'wood'` are area `wood` if it is defined). |
| `include(collider)`, `mask` | all | Which colliders count. Triggers, characters and dynamic bodies never do; `kinematic: true` adds kinematic bodies. |
| `workers` | 1 to 3 | Bake workers; 0 bakes on the main thread. |
| `budget` | 2 ms | Main-thread time per frame for gathering triangles and adding finished tiles. Heightfields (terrain) are not turned into triangles on the main thread: their heights in the tile are copied and triangulated in the bake worker. |
| `debug` | true | Whether this navmesh is drawn when the navigation debug view is on (an object passes draw options: `range`). |

## Areas, volumes and off-mesh links

- **Volumes** mark an area on whatever is walkable inside a shape: `nav.volume({ area: 'mud', points: [[x, z], ...], ymin, ymax })`, a box `{ area, position, size, yaw }` or a cylinder `{ area, position, radius, height }`. `volume.remove()`. Use it for water, mud, roads, a door's floor (exclude `door` from a query while the door is locked).
- **Off-mesh links** connect two points the mesh does not connect (a jump down, a gap, a ladder, a teleporter, a door the agent opens): `nav.link({ start, end, bidirectional: true, radius, area, cost, kind, userData })`. Each end attaches to the nearest polygon within `radius`; the link attaches again whenever tiles are rebuilt. `link.enabled`, `link.move(start, end)`, `link.remove()`. What an agent does on a link (a jump animation, climbing) is the game's; `kind` and `userData` are free data for it.

## Queries

All positions are world meters; a query snaps its points to the mesh first (`extents`, default about four radii across and one agent height up and down).

| Call | Returns |
|---|---|
| `nav.findPath(start, end, opts)` | `{ status, points, links, refs, length, nodes }`. `status` is `'complete'`, `'partial'` (the end cannot be reached, or lies off the mesh: the path goes to the reachable point nearest to it) or `'none'` (the start is off the mesh). `points` are the corners of the shortest path through the polygons (A* on polygons, then string pulling), with heights on the surface. `links` lists the off-mesh links the path takes: `{ index, link, side }`, where `points[index]` is where the link starts and `points[index + 1]` where it lands. |
| `nav.nearest(point, { extents, filter })` | `{ ref, point, inside, distance }`: the nearest point on the mesh, or null. |
| `nav.raycast(start, end, { filter })` | `{ hit, t, point, normal, refs }`: walks the mesh along the straight line in plan; `hit` when a wall (or an excluded area) stops it, at fraction `t` with the wall's normal facing back. Line of sight on the ground, for shortcuts and "can I walk straight there". |
| `nav.pathSearch(start, end, opts)` | The same search as `findPath`, run in slices: `q.step(maxNodes, deadline)` expands up to that many nodes or until `performance.now()` passes `deadline` and returns true when done; `q.result()` gives what `findPath` gives (`points: false` in `opts` skips the string pulling when only `refs` are needed). For a game's own planners that spread work over frames. |
| `nav.walls(ref, point, range, filter, out)` | The mesh borders within `range` of `point` reachable from `ref`: a flat list of `[ax, az, bx, bz, nx, nz]` per segment, `n` the normal facing into the mesh. Borders are walls, drops, excluded areas and edges no tile connects. |
| `nav.moveAlong(ref, start, end)` | `{ point, ref, visited }`: the point nearest to `end` reachable from `start` without leaving the mesh (slides along walls). The step a game's own movement code takes each frame. |
| `nav.heightAt(x, z, y?)` | The mesh's height there (nearest layer to `y`), or null. |
| `nav.closestOnPoly(ref, point)`, `nav.polyHeight`, `nav.areaName(ref)`, `nav.valid(ref)` | Lower-level helpers; `ref` numbers stay valid until their tile is rebuilt (`valid` says). |

Options shared by queries: `filter: { costs: { mud: 10 }, exclude: ['door'], include: [...], links: (link) => bool }` changes costs and allowed areas for this query only (an agent in a hurry crosses mud, a guard never opens doors); `maxNodes` (4096) bounds the search, after which the path is partial towards the closest point found; `startRef` / `endRef` skip the snapping.

Numbers (M1, Chrome): a path across the 80 m sandbox, 40 to 80 polygons visited, 0.1 to 0.5 ms; 200 paths across a 60 m test field 51 ms in all.

## Crowds

A crowd moves many agents on one navmesh: each follows its path, steers around the others (reciprocal velocity obstacles: every pair shares the work of avoiding, so groups pass through each other without touching), keeps off walls (it steers away from them and never heads into one, instead of sliding along) and crosses off-mesh links. Which agent goes where, and when, is the game's.

```js
const crowd = nav.crowd({ budget: 1.5, onArrive: (a) => game.arrived(a), onLink: (a, link, side, state) => game.onLink(a, link, state) });
const a = crowd.add({ position, radius: 0.32, maxSpeed: 3, maxAccel: 10, entity: id, filter: { exclude: ['door'] } });
a.moveTo(target);                 // a path request, planned within the crowd's budget
a.state;                          // 'idle' | 'waiting' | 'moving' | 'arrived' | 'partial' (as close as it could get) | 'failed'
a.position; a.velocity; a.path;   // a.path: the next corners
a.stop(); a.teleport(p); a.remove();
```

| Crowd option | Default | What it does |
|---|---|---|
| `budget` | 1.5 ms | Main-thread time per frame for path requests. A long search is not finished in one frame: it continues in the next frames where it stopped (sliced A*), so many agents planning at once cost at most the budget per frame; the rest wait in a queue (`waiting`; an agent already walking keeps its old path meanwhile). |
| `nodeBudget`, `maxNodes` | 4096, 2048 | Search nodes expanded per frame across all requests; nodes one path may visit before it ends partial. |
| `walls` | true | Agents keep `wallMargin` from the mesh's borders when there is room (a gentle push away, stronger the closer they are) and never move toward a wall faster than they can stop within `wallHorizon`: wall constraints are hard lines in the same velocity solve as the other agents, so a crowd squeezing through a door slows rather than scraping along the jambs. false: the old behavior (only `moveAlong` keeps them on the mesh, sliding along walls). |
| `wallMargin` | half the agent's radius | Extra clearance from walls, on top of the erosion the mesh already has for the agent's radius. Near its target an agent may come closer, so targets next to walls are still reached. |
| `wallHorizon` | 1 s | How early agents slow down toward a wall. |
| `cornerEvery` | 0.25 s | How often an agent's next corners are recomputed while nothing else changes (also when its polygon or path changes, or it nears its next corner); spread over agents. |
| `neighborDist`, `maxNeighbors` | 4 m, 8 | Who each agent avoids. |
| `timeHorizon` | 1.6 s | How far ahead agents avoid each other: longer is calmer and earlier, shorter is more crowded. |
| `replan` | 2 s | An agent on a partial path asks again this often (a door may have opened). |
| `onArrive(agent)` | none | Called when an agent reaches its target (or the end of a partial path). |
| `onLink(agent, link, side, state)` | none | Called when an agent reaches an off-mesh link. Return `true` to move it yourself (play the jump, climb the ladder: set `agent.position` each frame, then `crowd.endLink(agent)`); otherwise it crosses at its speed on a hop (a straight line when `link.kind` is `'ladder'`). |

| Agent option | Default | |
|---|---|---|
| `radius`, `height` | the navmesh agent's | Keep `radius` at most the navmesh's: the mesh is eroded for it. |
| `maxSpeed`, `maxAccel` | 3.5 m/s, 10 m/s² | |
| `arrive`, `slowDown` | radius / 2, from speed and acceleration | Arrival distance; distance over which it slows before the target. |
| `filter` | none | Area costs and exclusions for this agent's paths (`moveTo(p, { filter })` changes it). |
| `avoidance` | true | false: it does not steer around others (others still avoid it). |
| `walls`, `wallMargin` | the crowd's | Per-agent wall avoidance and clearance. |
| `entity`, `face` | none, true | Its transform follows the agent (position, and yaw toward where it walks). |

Agents re-snap and replan by themselves when tiles under them are rebuilt. `window.engine.crowds()` gives each crowd's agents by state and its cost (`ms` split into paths, corners, avoidance and movement; `expanded` search nodes this frame and `searching` requests in progress; `timing`: median, p95, p99 and max over the last 300 frames). The navigation debug view draws agents as circles (white moving, blue waiting, green arrived, orange partial, red failed, yellow on a link) with their velocity and next corners.

Numbers (M1, Chrome, sandbox `?agents=200`: 200 agents walking to random goals, each new goal on arrival, a cart carving the mesh 4 to 7 times a second): crowd step 0.8 ms median with walls on or off (wall avoidance costs about 0.2 ms for 200 agents); p99 about 3 ms on a machine busy with other work, set by the path budget, because every carve makes the agents whose path crossed that tile plan again (200 to 340 requests a second); earlier, without carving and before slicing, 0.8 ms median and 1.0 ms p99; the frame holds 60 fps (p99 18.4 ms). 60 agents in two lines crossing head-on: 0.2 ms median, closest approach 9 mm of overlap over 840 steps.

## Rebuilding, streaming and carving

Any static collider added, removed, moved or switched on or off marks the tiles it touches, which rebuild in the background within `budget`, nearest the focus first: streamed cells that load or unload their terrain and colliders rebuild the tiles under them by themselves. With `around`, tiles exist only near the focus, are baked as it moves and are dropped behind it. `nav.rebuild(box?)` forces a rebuild and returns a promise; `nav.whenReady()` resolves when nothing is waiting (it also works during `setup`, before the frame loop runs). `nav.onChange(fn)` is called when a tile changes. `nav.close()` removes the navmesh.

**Obstacles** carve the mesh without touching the collision world: things that move or come and go (a cart, a parked car, a barricade, a crate pushed around, a closed gate):

```js
const ob = nav.obstacle({ position, size: [w, h, d], yaw });     // or { position, radius, height }
ob.move(position, yaw); ob.enabled = false; ob.remove();
nav.obstacle({ body, padding: 0.05 });                           // follows a physics body (its colliders' box)
nav.obstacle({ entity, size, padding });                         // follows an entity's transform
```

A followed obstacle rebuilds only when it has moved more than `threshold` (two cells by default) or turned more than 10 degrees; a tile carved again is rebuilt at most every `carveInterval` (0.25 s). Carving does not voxelize the tile again: the worker keeps the tile's voxels (for the tiles that have obstacles, 32 per worker) and only marks the obstacles, erodes and rebuilds the polygons, about a tenth of a full bake. Agents whose path crossed a rebuilt tile plan again, within the crowd's budget.

Numbers (M1, Chrome). Sandbox with `?agents=200`, a cart crossing back and forth and 42 physics bodies followed as obstacles: carving rebuilds take 2.6 ms per tile in a worker (a full bake 24 ms), and the frame holds 60 fps (p99 19.4 ms). Bigworld with `?agents=200` (navmesh `around: { radius: 96 }`, 32 m tiles, 0.25 m cells): 40 tiles and 2758 polygons at the start, 7 to 10 ms per tile in a worker. Flying 300 m at 25 m/s baked 114 more tiles in 12 s with every frame at 16.7 ms. The navmesh's main-thread work peaked at 8.4 ms in one frame (gathering one terrain tile); terrain is now copied as a height patch and triangulated in the worker: the same 40 tiles and 2758 polygons, gathering at most 2.6 ms and the navmesh's main-thread frame at most 3.3 ms (machine busy with other work), the worker's share per tile larger (about 20 ms). The crowd costs 1.0 ms median and 2.8 ms p99 standing, and 4.7 ms p99 while the camera flies away, because agents left behind are moved and plan again.

## Seeing it

`?nav=debug`, `shot --query nav=debug` or `window.engine.navDebug(true)` draws every navmesh over the game (in screenshots and contact sheets too): polygons filled by area (walkable teal, each area its own color), borders against walls red, tile borders connected to the next tile blue (orange when nothing connects), off-mesh links as yellow arcs (grey when not attached, red when disabled), volumes dashed. `window.engine.navPath(start, end, opts)` finds a path on the first navmesh (or `opts.navmesh` by name) and draws it (white; orange when partial; `keep: true` adds to the ones drawn). `window.engine.navmesh()` gives each navmesh's tiles, polygons, bake times (`workMs`: worker compute per tile; `bakeMs`: wall time from request to result) and main-thread cost.

`games/sandbox/nav-test.js` bakes the sandbox (80 m square, 16 tiles) with a mud volume and a jump link off the stairs' landing; `?agents=200` adds a crowd walking to random goals (`agentSeed` changes them) and a cart that carves the mesh as it moves (`?carve=1` without the crowd), and the physics test's bodies become obstacles. `games/bigworld` takes `?navmesh=1` (a streamed navmesh around the camera) and `?agents=N`.

## Cost (M1, Chrome)

A 24 m tile at 0.175 m cells bakes in about 6 to 16 ms in a worker (warm); the sandbox's 16 tiles about 130 ms of worker time in all. The main thread only gathers triangles (under 5 ms for the busiest sandbox tile) and links tiles (under 0.3 ms).
