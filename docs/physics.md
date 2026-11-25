# Physics: collision, queries, rigid bodies, joints, character controllers

`scene.physics` is one 3D collision world for the whole game: everything solid is in it (placed assets' colliders, the terrain, bodies, characters), and game code asks it questions (rays, sweeps, overlaps) or lets it simulate bodies. It is a set of tools: what moves, how a character feels, what a trigger does are the game's code.

```js
const ph = scene.physics;
const crate = scene.add(crateAsset, { position: [2, 0, -3], body: 'dynamic' });     // a rigid body from the asset's collider
ph.body(doorId, { type: 'dynamic' });                                               // or on any placed entity
ph.joint('hinge', { a: ph.bodyOf(doorId), anchor: [1.5, 1, 0], axis: [0, 1, 0], limits: [-100, 100] });
const hit = ph.raycast(eye, forward, 50, { exclude: [hero] });                      // { collider, body, entity, point, normal, distance }
const hero = ph.character({ position: [0, 0, 5], radius: 0.3, height: 1.75 });       // a capsule the game moves
hero.move([vx * dt, vy * dt, vz * dt], dt);                                         // slides, steps, snaps; hero.grounded
ph.collider({ type: 'box', size: [4, 3, 4], trigger: true, onEnter: (other) => openGate() }, { position: [10, 1.5, 0] });
```

## The world

| Field / call | What it is |
|---|---|
| `gravity` | `[0, -9.81, 0]` (m/s²). |
| `rate`, `substeps`, `maxSteps`, `budgetMs` | Fixed step: 60 per second, 4 substeps each, at most 4 steps per frame. Catching up after a slow frame stops when the next step would pass `budgetMs` (8) or half the average frame interval, whichever is larger, and the rest of the time is dropped (a moment of slow motion instead of a spiral of slow frames); `Infinity` always catches up to `maxSteps`. `stats.frameSteps`, `frameMs` and `dropped` (seconds) show it. |
| `interpolate` | `true`: entity poses are blended between the last two steps, so motion is smooth at any frame rate. |
| `ordered` | `false`: contacts are solved in the order they were found. `true` (turned on by a fixed tick, `scene.time.fixed`) solves them in a fixed order, so a restored snapshot replays bit for bit (about 0.3 ms more per step in a pile of 300 bodies). With a fixed tick the physics steps once per tick (`tick(h)`) instead of on its own clock, and its catch-up rules are the tick's (`maxTicks`). |
| `saveState()`, `loadState(s)`, `hashState()` | What `scene.snapshot` and `scene.restore` use for the physics (gameplay.md, Time and state); `hashState` is a hash of every body's pose and velocity, to compare two runs. |
| `groundPlane(y \| false)` | The infinite floor of a game without terrain (default at y = 0). `scene.terrain()` replaces it with the terrain; `false` removes it (space, a game over water). Streamed terrain tiles (`physics.terrainTile`, `ctx.terrain`) remove it too and keep a safety floor 50 m under the lowest tile loaded so far, so a body over a cell not loaded yet stops there instead of falling forever (it counts as terrain: screen picking skips it, physics rays can hit it). |
| `layer(name)`, `maskOf([names])` | Collision layers (32 at most): `'default'` and `'character'` exist; a new name gets the next bit. |
| `contactHertz` (30), `jointHertz` (60), `margin` (0.04 m), `sleepTime` (0.5 s), `sleepVelocity` (0.05 m/s), `pushMax` (3 m/s) | Solver tuning; rarely changed. |
| `stats`, `summary()` | Last step: ms and where it went (`broadMs` pairs found, `narrowMs` contact points, `solveMs` solver and integration, `islandsMs` sleeping), bodies, awake, contacts, points, pairs. Also `window.engine.physics()` and `info().physics`. |

Physics runs as a system after the game's systems (order 40) and before skeletal animation (50), only while there are bodies or characters: a game without them pays nothing. Kinematic bodies read their entities at each step, dynamic ones write theirs after it.

## Shapes

A shape spec is the same everywhere: an asset's `collider`, `scene.addCollider`, `ph.collider`, a body's `shapes`.

| Spec | Notes |
|---|---|
| `{ type: 'box', size: [w, h, d] }` | Stands on `center[1]` (its base), like every box collider placed with an asset. |
| `{ type: 'cylinder', radius, height }` | A 16-sided prism; stands on `center[1]` (or `base`). |
| `{ type: 'sphere', radius }` | Centered on `center`. |
| `{ type: 'capsule', radius, height }` | `height` is the total height along local Y; centered on `center`. |
| `{ type: 'hull', mesh \| points, maxVerts }` | Convex hull of a kit mesh or points (reduced to 48 vertices). For rocks, props, vehicles' bodies. |
| `{ type: 'mesh', mesh \| positions + indices }` | Triangle mesh with its own BVH, for static level geometry (concave floors, bowls, caves). Flat and concave edges push along the face, so things slide across triangle seams without bumps. Not for dynamic bodies. |
| `{ type: 'heightfield', heights, columns, rows, cellSize, origin, diagonal }` | Terrain: `scene.terrain(t)` makes one from the terrain mesh's own vertices (exactly what you see). One-sided: things are pushed up. |
| `{ type: 'plane' }` | Infinite, solid below its local +Y. |

Every spec also takes `center` (local offset), `rotation` (degrees `[x, y, z]`; boxes also `yaw`), `friction` (0.6; two surfaces combine as the square root of the product), `restitution` (0; the larger wins), `density` (kg/m³, 1000), `layer` and `mask` (names or bits: it touches what has a layer in its mask, both ways), `trigger`, `name`, `surface` (a free tag the game reads), `walkable: false` (characters never stand on it), `onEnter`, `onExit`, `userData`.

Placed assets: box and cylinder colliders stay the light records they always were (`scene.colliders(id)`, `.enabled`, `scene.engine.colliders.update(rec)` after moving one, yaw only), mirrored in the physics world with their shape built on first use, so ten thousands of them cost little. Other shape types on an asset are placed with the full transform (rotation and scale). `scene.addCollider(spec, transform, owner)` does the same for colliders without an asset; `scene.removeCollider(list)` removes either kind.

## Queries

| Call | Returns |
|---|---|
| `raycast(origin, dir, maxDist, opts)` | Nearest hit `{ collider, body, entity, record, point, normal, distance, surface, name }` or null. Rays starting inside a shape do not hit it. `opts.all`: every hit, nearest first. |
| `castShape(spec, { position, rotation }, delta, opts)` | First hit of the shape swept along `delta`: `{ collider, body, entity, point, normal, fraction, distance, initial }`; `opts.target` stops that far from the surface. Convex shapes only (sphere, capsule, box, cylinder, hull). |
| `overlap(spec, pose, opts)` | Colliders overlapping the shape. |
| `contactsProxy(proxy, opts)` | Contacts of a world-space proxy (what the character controller uses to push out). |

`opts` of every query: `mask` (layers it sees, default all), `exclude` (colliders, bodies, characters or entity ids), `triggers` (false: triggers are skipped), `filter(collider)`. `scene.pick.collider(x, y)` is a screen ray through the same world (terrain excluded).

## Bodies

```js
scene.add(asset, { position, body: 'dynamic' | 'kinematic' | { type, mass, shapes, ... } });
const b = ph.body(entity, { type: 'dynamic', mass: 20, shapes: [...] });  // on a placed entity (shapes default: its asset's colliders, else its bounds)
const free = ph.body({ type: 'dynamic', position, rotation, shapes: [{ type: 'sphere', radius: 0.2 }] }); // no entity: read free.position
```

- `type`: `'dynamic'` (simulated), `'kinematic'` (moved by code; pushes dynamic bodies, is not pushed), `'static'`.
- Options: `mass` (total, else from densities), `velocity`, `angularVelocity` (rad/s), `linearDamping` (0.05), `angularDamping` (0.08), `gravityScale`, `sleep: false` (never sleeps), `lockRotation`, `name`.
- On an entity: a dynamic body becomes the entity's motion (its model turns dynamic; the transform is written every frame, interpolated; set poses through the body). A kinematic body follows its entity (move it with `scene.animate` or code, the body follows with the right velocity, so riders are carried); `follow: false` to drive it with `moveTo` instead. The entity's static colliders are replaced by the body's; destroying the entity removes the body.
- Methods: `applyImpulse(J, point)`, `applyForce(F, point)` (over the next step), `applyTorque(T)`, `setVelocity(v, w)`, `teleport(position, rotation)`, `moveTo(position, rotation)` (kinematic: reach it at the next step), `velocityAt(point)`, `wake()`, `remove()`. Fields: `position`, `rotation` (quaternion), `velocity`, `angularVelocity`, `mass`, `awake`, `colliders`, `entity`. `ph.attach(body, spec)` adds a shape (compound bodies).
- The solver: soft contacts with substeps, warm starting, relax and restitution passes (stable stacks, no jitter at rest), friction as a circle, speculative contacts (no tunneling at walking speeds; very fast small things can pass thin walls). Resting groups of touching bodies sleep together after half a second and wake when touched, pushed or when what they rest on changes. Fast small bodies (projectiles, balls, thrown things) can pass thin walls between two steps: give them `ccd: true` (body option, or `body.ccd = true`; `bullet` is an alias). After each step such a body that moved more than a quarter of its own size is swept from where it started along its motion (each collider's shape, conservative advancement) against static colliders, terrain, triangle meshes and dynamic bodies without `ccd` (two `ccd` bodies do not sweep against each other, nor against characters), respecting layers and masks; at the first hit it is put back at the time of impact, just short of contact (`physics.ccdSlop`, 5 mm), with its velocity kept, so the next step's contact gives the bounce and the friction. `body.ccdHit` holds that step's hit (`point`, `normal`, `collider`, `fraction`); `stats.ccdBodies`, `ccdHits`, `ccdMs`. Measured in Node on the M1, a 2 cm panel: spheres of 5 cm and boxes of 10 cm at 30, 150 and 600 m/s pass it 59 to 100 times in 100 without `ccd`, never with it; each `ccd` body costs about 3 to 5 µs per step; a 400 m/s fall onto a heightfield: 29 of 50 lost without, none with. `raycast` stays the cheapest answer for hitscan weapons.

## Joints

`ph.joint(type, { a, b, anchor, ... })`: `b` null joins `a` to the world. Anchors and axes are world positions and directions at creation.

| Type | Options |
|---|---|
| `'point'` | Ball and socket at `anchor`. |
| `'hinge'` | `axis`; `limits: [lo, hi]` degrees; `motor: { speed (deg/s), maxTorque }` (speed 0 with a small torque is friction); `spring: { angle, hertz, damping }` (a door that closes itself). `joint.angle` reads it. |
| `'fixed'` | Glues two bodies (breakable things: remove the joint). |
| `'distance'` | `anchorB` (second point); rigid by default; `limits: [min, max]` (a rope: `[0, length]`); `spring: { length, hertz, damping }`. |

Jointed bodies do not collide with each other unless `collide: true`. `joint.remove()`.

## Triggers

A collider with `trigger: true` is an overlap volume: nothing collides with it; it reports bodies and characters entering and leaving (`onEnter(other, trigger)`, `onExit`, or `ph.onTrigger(({ type, trigger, other }) => ...)` for all of them). Static triggers notice bodies and characters; a trigger on a body moves with it. `other.character` is set when it is a character's capsule, `other.entity` when it belongs to an entity. What happens is game code.

## Character controller

`ph.character(opts)` is a capsule the game moves with `move(delta, dt)`, where `delta` is what it wants to move this frame (input, gravity it integrates itself, root motion). It slides along walls, walks up steps up to `stepHeight` and slopes up to `maxSlope`, snaps down stairs and slopes while grounded, slides off things too steep to stand on (and off edges it hangs over), is pushed out of overlaps, is carried by the kinematic or dynamic body it stands on, and pushes dynamic bodies with at most `push` newtons (a heavy or loaded thing resists; the capsule also holds up to that much weight in the solver).

| Option | Default |
|---|---|
| `position` (the feet), `radius`, `height` (total) | `[0,0,0]`, 0.35, 1.8 |
| `stepHeight`, `maxSlope` (deg), `snap` (ground snapping, default `stepHeight`), `skin` | 0.35, 50, 0.35, 0.02 |
| `mass` (kg), `push` (N; 0: never pushes, and bodies fall through it) | 80, 400 |
| `layer`, `mask`, `collidable` (false: no capsule in the world) | `'character'`, all, true |
| `entity` | Its `transform.position` follows the feet; destroying it removes the controller. |

`move()` returns `{ grounded, ground, normal, hits, ceiling, stepped, moved }`; the controller keeps `position`, `grounded`, `groundCollider` (with `name`, `surface`, `body`), `groundNormal`, `velocity`, `hits` (the colliders touched, with normals). `teleport(position)`, `enabled` (off: the capsule leaves the world), `remove()`.

A gravity and jump loop is a few lines of game code:

```js
vy = hero.grounded && !jump ? 0 : vy - 18 * dt;
if (hero.grounded && jump) vy = 5.5;
const r = hero.move([vx * dt, vy * dt, vz * dt], dt);
if (r.ceiling && vy > 0) vy = 0;
```

The built-in first-person walker (`scene.player`, the dev navigation) is this controller (`scene.engine.player.ctrl`); it pushes crates, climbs stairs, stands on any surface and is blocked by everything. Custom controllers (`scene.controller(obj)`) usually own one too; the walker's capsule leaves the world while a custom controller drives.

**Skinned characters:** give each character a controller and feed it the root motion, so animation sets the pace and the controller keeps the body on the floor; ground IK puts the feet on the steps (animation.md):

```js
const ctrl = ph.character({ position: t.position, radius: 0.28, height: 1.72, entity: id });
anim.rootMotion = true;
anim.onRootMotion = (d) => { vy = ctrl.grounded ? 0 : vy - 9.81 * dt; ctrl.move([d[0], vy * dt, d[2]], dt); return false; };
anim.ground('feet', { legs: [...], pelvis: 'hips' });
```

Ragdolls (joints between bodies driven by a skeleton) are not in the engine yet.

## Seeing it

- `window.engine.physicsDebug(true)`, `?physics=debug` or `shot --query physics=debug`: wireframes over the game, in screenshots, filmstrips and contact sheets too. Static grey, terrain green, dynamic orange, sleeping blue, kinematic teal, characters cyan, triggers yellow dashed, joints magenta, contacts red.
- Debug API: `physics()` (summary), `bodies()` (pose, velocity, awake, mass of each body), `raycast(origin, dir, max)`, `player()` (`on`: what the walker stands on).
- Scenes to look at and play: `games/sandbox/physics-test.js` (stacks, a pyramid, ramp friction, a hinged door pushed by a walker, stairs with a trigger climbed by a walker on root motion, a kinematic platform, a pendulum, layers, a fixed joint, convex hulls in a mesh bowl; `?bodies=N` drops N more). `--query paused=1` keeps them still for a picture.
- Numbers (Chrome, M1, after the 2026-11 physics pass): 300 crates and balls tossed into a pile (about 230 awake, 1000 to 1300 contact points) step in about 2.8 ms median, 4.6 p99 (it was 4 to 6.5 ms); the sandbox's 45 bodies with 24 awake about 1 ms (it was 7 to 10 ms, from convex hull rocks); a resting scene of 40 bodies under 0.1 ms (sleeping); a ray among 11 k colliders about 14 µs; a character move about 5 to 10 µs. Read `stats` to see which phase grows.
- Where the time goes and why it stays low: the broad phase looks for new pairs only around colliders whose fattened box had to grow, so resting and slowly moving things cost no tree queries; a pair whose two bodies have not moved since its last contacts reuses them; convex hulls meet on the Gauss map (only edge pairs that can touch are measured), so detailed hulls (40 to 50 vertices) cost about as much per pair as a few boxes; the solver runs on flat typed arrays with no allocation per step; touching groups sleep together. What still costs: every awake contact point is solved 8 times per step (4 substeps, solve and relax), so cost grows with awake contact points, not bodies: piles that never settle (balls keep rolling, so an island that touches one stays awake) are the expensive case.
