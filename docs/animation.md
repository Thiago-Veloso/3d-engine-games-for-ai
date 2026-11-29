# Animation: tweens (`scene.animate`) and skeletal animation (`scene.skeleton`)

Two tools: `scene.animate` tweens any property of any component (below); skeletal animation poses skinned characters and creatures with clips, layers and IK (Skeletal animation, further down). They work together: tweens can drive a skeleton's layer weights, blend parameters and IK weights.

## Tweens and keyframes: `scene.animate`

A general tool that animates any property of any component over time: a number, an array of numbers (`[x, y, z]`) or a `'#rrggbb'` color. One engine system updates every running animation. Doors, lifts, drawers, bobbing pickups, light pulses and cutscene moves are built by the game on top of it.

```js
const door = scene.add(doorAsset, { position: [4, 0, 2], static: false });          // moving transforms need static: false
const open = scene.animate(door, { 'transform.rotation': [0, 95, 0] }, { duration: 0.8, ease: 'out' });
await open;                                                                           // the handle is then-able
open.reverse();                                                                       // plays back to where it started

scene.animate(lampId, { 'light.intensity': [[0, 0], [0.1, 5, 'out'], [1, 3]] });    // keyframes: [time s, value, ease?]
scene.animate(id, { 'light.color': '#ff6a2a' }, { duration: 2 });                   // colors blend in sRGB
scene.animate(id, { 'transform.position': [0, 1.2, 0] }, { duration: 1.2, ease: 'inOut', loop: true, yoyo: true });
scene.animate(id, { 'myComponent.openness': 1 }, { delay: 0.5, events: [[0.4, (engine) => scene.audio.play('latch')]] });
```

**Paths** are `'<component>.<field>'` with any depth (`'particles.opacity'`, `'water.waveStrength'`, `'myComponent.state.level'`). The entity must already have the component; a missing one throws.

**Targets:** a plain value animates from the current value (or `opts.from[path]`) to it over `duration`. An array of `[time, value, ease?]` pairs is keyframes in seconds; a first key after 0 starts from the current value.

**Options:** `duration` (s, default 1), `delay` (s), `ease` (name or `t => t`; also per key), `loop` (`true` or a count), `yoyo` (ping-pong), `speed` (multiplier, live), `from` (`{ path: value }`), `onUpdate(progress, handle)`, `onDone(engine, handle)`, `events: [[time, fn(engine, handle)], ...]`.

**Eases:** `linear`, `smooth` (default), `in`, `out`, `inOut`, `inCubic`, `outCubic`, `back`, `elastic`, `bounce`, `step`.

**Handle:** `then` / `promise`, `pause()`, `resume()`, `stop(finish)` (`true` jumps to the end), `reverse()`, `seek(time)`, live `speed`, `done`. `scene.engine.animator.stopAll(entity, path?)` stops an entity's animations. Destroying the entity ends its animations.

Notes: the animation system runs before the game's systems (order -10), so a system can read the animated values in the same frame. Animating the transform of a static model (`static: true`, the default) makes it dynamic first, so it follows; placing anything that moves with `static: false` from the start avoids one batch rebuild. For per-frame logic that is not a tween (physics, steering, procedural motion), write a system (`scene.system`).

## Skeletal animation

An asset with a skeleton is animated: every entity placed from it gets its own pose (component `skeleton`), skinned on the GPU in every pass (main, shadows, reflections, debug views). Skeletons come from a skinned glTF/GLB (import.md) or from code (below). Characters of one asset share one mesh and draw as one instanced call when they are in view together; their joint matrices live in one storage buffer.

```js
const hero = await scene.asset('media/hero.glb');               // skinned: asset.skeleton, asset.clips (the file's animations)
const id = scene.add(hero, { position: [0, 0, 4] });             // always dynamic
const anim = scene.skeleton(id);                                 // the animator (also world.get(id, 'skeleton'))
anim.play('walk');                                               // base layer, looping as the clip says
anim.play('run', { fade: 0.3, sync: true });                     // cross-fade; sync keeps the feet in step
anim.layer('upper', { mask: 'spine' }); anim.play('aim', { layer: 'upper' });   // upper body only
anim.layer('breath', { additive: true }); anim.play('breathe', { layer: 'breath' });
anim.blend([['idle', 0], ['walk', 1.4], ['run', 4]], { param: 'speed' });       // 1D blend by anim.params.speed
anim.params.speed = 2.1;                                         // or scene.animate(id, { 'skeleton.params.speed': 4 })
anim.rootMotion = true;                                          // the clip's travel moves the entity
anim.lookAt('look', { joints: ['neck', 'head'], target: [x, y, z], limit: 70 });
anim.ik('hand', { chain: ['upperarm.L', 'forearm.L', 'hand.L'], target, pole });
anim.footPlacement({ maxDrop: 0.3 });                           // humanoids get it automatically; this tunes it (false: off)
anim.attach(swordId, 'hand.R', { position: [0, -0.05, 0], rotation: [90, 0, 0] });
anim.on('step', (name, info) => scene.audio.play('step'));       // clip events
```

### Playing clips

| Call | Does |
|---|---|
| `play(clip, opts)` | Plays a clip (name of one of the asset's clips, a `Clip`, or a code spec) on a layer, cross-fading from what plays there. opts: `layer` ('base'), `fade` (s; default 0.25 when something already plays there, else 0), `inertialize` (s: an inertialized transition instead of the fade, below), `loop` (default: the clip's), `speed`, `time` (start), `sync` (start at the current clip's normalized time), `weight` (target, default 1), `restart` (replay a clip that already plays), `onEnd(state)`. Returns the state `{ clip, time, speed, weight, done }`; it is then-able when a clip that does not loop ends. Playing the clip that already plays only updates speed, loop and weight. |
| `blend2d(points, opts)`, `machine(opts)` | 2D blend space and state machine (below). |
| `blend(points, opts)` | A 1D blend state: `[[clip, value], ...]` mixed by `params[opts.param]` (default `'speed'`; `opts.value` sets it), the two neighbouring clips with their cycles in phase (durations blended, so feet stay in step). opts as `play` (layer, fade, speed). |
| `stop(layer, fade)` | Fades a layer's clips out. |
| `layer(name, opts)` | Gets or creates a layer (applied in creation order after 'base'). `weight` (0..1), `mask` (joint name or names: their subtrees; `{ joints, exclude, falloff: { joint: weight } }`; or a Float32Array per joint), `additive` (adds each clip's difference from its first frame on top of the layers below: breathing, recoil, leaning). |
| `params`, `speed`, `paused` | Free values for blends (tween them); time multiplier; freeze. |
| `playing()` | `{ layer: { weight, additive, states: [{ clip, time, weight }] } }`. |
| `clip(name)`, `addClips(...clips)`, `clips` | The asset's clips by name (a Map); add more per character (clips from other files or code, matched by joint name). |
| `on(event, fn)` | `fn(name, { clip, time, data, animator })` when a playing clip crosses an event (`'*'` for all); returns `off()`. |

**Root motion.** `rootMotion: true` (or `'xz'`) takes the root joint's horizontal travel out of the pose and moves the entity by it, turned by the entity's rotation; `'xyz'` also moves it vertically; `rootRotation = true` also turns it by the root's yaw. The root joint is `rootJoint` (a name) or, by default, the first joint the clips move with a translation track. `onRootMotion(worldDelta, yawDegrees, animator)` sees each frame's travel first: return `false` to keep the entity where it is (walking in place, or a character controller that moves it: `ctrl.move([d[0], vy * dt, d[2]], dt)` with the controller's `entity` set, so the body stays on floors and climbs stairs while the clip sets the pace; physics.md, Character controller).

**Pose hook.** `onPose = (pose, animator, dt) => {}` runs after the layers are blended and before IK: edit local joint transforms directly (procedural motion, physics-driven joints, ragdoll blending). The pose is a Float32Array with 10 floats per joint (translation xyz, rotation quaternion xyzw, scale xyz), joints in `animator.skeleton` order (`skeleton.joint(name)` gives the index).

### IK goals

Goals run after the pose, in the order they were added, each with a `weight` (0..1; tween `'skeleton.goals.<name>.weight'`). Change `target` and the rest live (a system each frame). Targets are world positions. `removeGoal(name)` removes one.

| Goal | Fields |
|---|---|
| `ik(name, g)` | Two-bone (arms, legs): `chain: [root, mid, end]`, `target`, `pole` (world point the middle joint bends toward: behind an elbow, in front of a knee), `keepEnd` (default true: the end keeps its animated rotation). Out-of-reach targets stretch the chain straight toward them. |
| `lookAt(name, g)` | `joints` (one name, or a chain such as `['spine', 'neck', 'head']` sharing the turn; the last one aims), `target`, `axis` (the last joint's local forward, default `[0, 0, 1]`), `limit` (degrees from the animated pose, default 75), `shares` (weight of each joint). |
| `ground(name, g)` | Foot placement (below) with the legs given: `legs` (`[root, mid, end]` chains or `{ chain, pole, toe, contact }`), `pelvis`, and every field of `footPlacement`. For creatures and rigs whose legs are not found by name (many legs, paws, hooves); it replaces the automatic one. |

`attach(entity, joint, { position, rotation, scale })` keeps another entity (made dynamic) on a joint; `detach(entity)`. Queries: `jointPosition(name)` and `jointMatrix(name)` (world), `jointRotation(name)` (local quaternion), `bounds` (entity space: the joints' box plus the skin's reach; used for culling).

### Foot placement

Every humanoid character is kept on the ground it stands on, with no work per clip: on slopes, steps, logs, rocks and anything with a collider. It is on by default for any skeleton with a left and a right leg found by name (a joint named `foot` or `ankle` with a side, `L`, `R`, `left`, `right` in any of the usual spellings; its parent and grandparent are the leg; the joint where both legs meet is the pelvis), and runs as the first IK goal (`goals.footPlacement`), so the game's own goals (`footLock`, reach, seats) build on grounded feet.

Each update, per foot: four points of the sole (the heel and toe corners, taken once from the lowest skinned vertices of the foot and its children when the asset loads; from the toe joint's proportions without a skin) are cast straight down into the physics world (static and walkable colliders, terrain, the character's own colliders and anything it holds left out). The foot's ground plane is fitted to the hits (least squares; tilt clamped to `maxTilt`) and the foot turned onto it about the ankle; a two-bone solve brings the ankle to the height that rests the lowest sole point on the ground. A planted foot (the clip's contact markers through `anim.contact`, or, when no clip says, a sole within `lift` of the character's origin) adapts fully, keeping the clip's own lift above the ground; a swinging foot keeps its animated path and is only pushed up where it would go into the ground. Contact weight blends in fast (`contactIn`) and out slowly (`contactOut`), so a touch-down lands without a jump. The pelvis goes down by the largest drop of the feet (up to `maxDrop`) or up by the smallest rise when every foot is higher (up to `maxRaise`), and keeps its height in the world when the character's origin jumps while a foot is planted (a controller stepping onto a log or a stair), so the step is absorbed by the legs instead of popping the body. Ground height, foot tilt and pelvis are smoothed exponentially (the same at 12 and 144 fps); state is saved with snapshots.

```js
anim.footPlacement({ maxDrop: 0.3, maxTilt: 25 });     // tune this character
anim.footPlacement(false);                               // off (climbing, swimming, riding, ragdoll); footPlacement() back on
anim.goals.footPlacement.weight = 0;                     // or fade it: scene.animate(id, { 'skeleton.goals.footPlacement.weight': 0 }, { duration: 0.3 })
scene.engine.skeletal.footPlacement = false;             // no automatic placement for characters created from now on (or an options object)
anim.ground('paws', { legs: [['upper.FL', 'lower.FL', 'paw.FL'], ...], pelvis: 'pelvis', heightAt: (x, z, aboveY) => myHeight(x, z) });
```

Fields: `weight` (1), `maxDrop` (0.4 m), `maxRaise` (0.1 m), `maxTilt` (35 degrees), `align` (1: how much the foot takes the ground's tilt), `probe` (0.5 m: how far above the foot rays start, so a step up is found), `smooth` (0.08 s: pelvis), `footSmooth` (0.05 s: ground height under a planted foot), `normalSmooth` (0.08 s), `contactIn` (0.02 s), `contactOut` (0.12 s), `lift` ([0.02, 0.08] m: detected contact fades out between these sole heights), `heightAt(x, z, aboveY)` (instead of rays: the ground's height, with the tilt from four nearby samples), `toeTip` (how far past the toe joint the toe reaches, as a share of foot to toe, when the asset has no skin), `heel` (0.3: the same behind the ankle), `offscreen` (true: skip while off screen), `castRate` (4: from this animation update interval on, the last hits are reused), `skipRate` (8: from this interval on, under about 30 px tall, the goal is skipped), `recast` (0.01 m: rays are cast again only when a sole point moved this far). Per leg on `goals.footPlacement.legs[i]`: `c` (contact weight), `dy` (the ankle's correction, m), `n` (the ground normal used), `hits`, `free` (no ground within reach).

It costs about 11 µs per character update (4 µs of it the 8 rays), so 100 walkers updated every frame add 1.1 ms of CPU (sandbox, Chrome, M1); the animation level of detail updates crowd members every 2 to 8 frames, and rays are reused while a foot stays put. What it does not do: see objects without colliders (a decorative stone with `collider: false` is passed through; give it a collider), choose where feet land (that is the clip, `footLock` or `gait`), or move the character's origin (the character controller does, physics.md).

### Skeletons, skins and clips from code

A builder returns `skeleton` and `clips` with its parts; parts with `joints` and `weights` are skinned, and `joint: name` binds a whole part to one joint (rigid pieces: armor, a robot's limbs, a held tool).

```js
export function build(p, k) {
  const skel = k.skeleton([
    { name: 'hips', at: [0, 0.9, 0] },                           // `at`: model-space position in the rest (bind) pose
    { name: 'spine', parent: 'hips', at: [0, 1.15, 0] },
    { name: 'head', parent: 'spine', at: [0, 1.55, 0], tail: [0, 1.8, 0] },   // tail: the bone's end, for weights
    // or { position: [x, y, z] } (local, from the parent), rotation (degrees or quaternion), scale
  ]);
  const body = k.autoWeights(bodyMesh, skel, { blend: 0.06 });   // meshes built where the joints are (the bind pose)
  const walk = k.clip({ name: 'walk', duration: 1, relative: true, tracks: {
    hips: { position: [[0, [0, 0, 0]], [0.5, [0, 0.03, 0]], [1, [0, 0, 0]]] },
    spine: { rotation: [[0, [0, 6, 0]], [0.5, [0, -6, 0]], [1, [0, 6, 0]]] },  // degrees (Y, then X, then Z) or quaternions
  }, events: [[0.1, 'step'], [0.6, 'step']] });
  return { parts: [{ mesh: body, material }, { mesh: helmet, material: metal, joint: 'head' }], skeleton: skel, clips: [walk] };
}
```

- `kit.skeleton(list, { root })`: joints with `name`, `parent`, `at` or `position`, `rotation`, `scale`, `tail`. The rest pose is the bind pose; joints are stored depth-first (`skeleton.names`, `parents`, `joint(name)`, `mask(names, opts)`, `restPosition(name)`).
- `kit.autoWeights(mesh, skeleton, { blend, only, exclude, weight })`: up to 4 joints per vertex by distance to the bones (a bone runs from a joint to each child, to its `tail`, or a short stub past a leaf); `blend` (m) is how far past the nearest bone the others still share a vertex (default a fifth of the median bone length: smooth elbows and knees); `only` / `exclude` restrict the joints; `weight(p, joint, distance)` biases by hand. Meant for simple shapes (limbs, bodies, tails); sculpted characters come weighted from their tool (glTF). `kit.bindJoint(mesh, skeleton, joint)` binds every vertex to one joint.
- `await kit.skinWeights(mesh, skeleton, { voxel, blend, falloff, smooth, only, exclude })`: weights by distances measured inside the voxelized body, so close limbs do not share weight (modeling.md, Stylized low-poly characters); use it for characters, `autoWeights` for simple or rigid shapes.
- `kit.clip({ name, duration, loop, relative, interpolation, tracks, events })`: `tracks: { joint: { rotation | position | scale: [[time, value, ease?], ...] } }`; `relative: true` applies keys on top of the rest pose (rotation rest * key, position rest + key, scale rest * key), handy for imported rigs; `interpolation` `'smooth'` (default: a spline through the keys, looping clips wrap), `'linear'`, `'step'`; per-key eases as in `scene.animate`. Clips bind to any skeleton by joint name, so one clip can drive many characters, and a code clip can play on an imported rig.
- `animator.play({ name, tracks, ... })` also accepts a spec directly.

### Foot contacts and foot-lock

A clip can say when each foot is planted: `contacts: { 'foot.L': [[start, end], ...] }` in seconds (an interval whose start is after its end wraps around a looping clip's end), in `kit.clip` or set on a `Clip` afterwards. `kit.contacts(clip, skeleton, feet, { height: 0.03, fps: 60, minTime: 0.06 })` finds them from the clip itself: the frames where a foot is within `height` of its lowest point; mirrored clips (`kit.mirrorClip`) carry them to the other foot. `anim.contact(joint)` is the planted weight 0..1 of what plays now (weighted by the states and layers that play it, blend spaces included), or of a `gait` goal, or `null` when nothing says.

```js
walk.contacts = kit.contacts(walk, skeleton, ['foot.L', 'foot.R']);
anim.footLock('feet', { legs: [['thigh.L', 'shin.L', 'foot.L'], ['thigh.R', 'shin.R', 'foot.R']] });
```

`footLock(name, g)` is an IK goal that pins each planted foot where it touched down, in world space, and lets go at lift-off: while the contact holds, a two-bone solve keeps the foot on its lock point (and its world rotation, `rotation: true`) whatever the body does (a game moving the character faster or slower than the clip's stride, turning on the spot, the pelvis bob); at lift-off the foot blends from the lock back to the animation over `blendOut` (0.2 s; `blendIn` 0: the lock takes the foot where it touches down, so it starts without a jump). Fields: `legs` (chains or `{ chain, pole, contact }`, `contact` the joint whose contact counts, default the chain's end), `release` (0.3 m: a lock this far from the animated foot, or out of the leg's reach, lets go and waits for the next contact), `detect` (true: when no clip says, a foot within `height`, 0.04 m, of the ground under it and moving up or down under 0.5 m/s counts as planted), `heightAt`, `weight`. Foot placement runs before it (or add it after a `ground` goal), so the lock point is already on the ground. Each leg's state is on the goal (`goals.feet.legs[i]`: `locked`, `w`, `lock`).

### Spring bones

`spring(name, g)` gives joints secondary motion that follows the animated pose: hair, beards, scarves, ears, tails, bags, straps, held tools, antennae. Each joint aims its bone at a point that a spring pulls toward where the animation puts the bone's tip; the joint turns to it, within `limit` degrees of the animated direction.

```js
anim.spring('hair', { joints: ['hair1', 'hair2', 'hair3'], frequency: 2.2, damping: 0.55, gravity: 3, limit: 55,
  colliders: [{ joint: 'head', radius: 0.13, offset: [0, 0.12, 0] }] });
anim.spring('ears', { chains: [['ear.L'], ['ear.R']], frequency: 4, damping: 0.35, limit: 35 });
```

Fields: `joints` (one chain, root first) or `chains`, `frequency` (Hz, 3: how fast it catches up), `damping` (ratio, 1: critically damped, no overshoot; under 1 swings, over 1 drags), `gravity` (m/s² of sag, 0), `force` (world acceleration `[x, y, z]` or `(time, anim) => [x, y, z]`: wind, a vehicle's push), `limit` (60 degrees), `colliders` (`{ joint, radius, offset }` spheres the tips stay out of: the head under a ponytail, the thigh under a satchel), `radius` (0.01 m of the tip), `reset` (1 m: a target that jumps farther, a teleport, snaps instead of whipping), `weight`. The tip of the last joint is its `tail`, or a point past it along its parent. Integration is the exact solution of the damped spring for a target moving in a straight line over the step, so the motion is the same at 30, 60 or 144 fps and through the animation level of detail's skipped frames (in the sandbox lab the spring joints of a jogging figure differ by under 4 cm between 30 and 144 fps, the same as the body they hang from). Springs are saved and restored with snapshots. `springCoefficients(omega, zeta, dt)` (`engine/animation/spring.js`) gives the same integrator to a game's own springs.

### Pose library, mirroring and clips from a timing chart

Poses are data: joint rotations (degrees, Y then X then Z, or quaternions), positions and scales on top of the rest pose, like a `relative` clip key. A library turns them into clips by timing alone, the way an animator works from keys and breakdowns.

```js
const lib = kit.poses(skeleton, {
  contact: { hips: { position: [0, -0.01, 0] }, 'thigh.L': { rotation: [-24, 0, 0] }, 'thigh.R': { rotation: [18, 0, 0] } },
  passing: { 'thigh.R': { rotation: [-16, 0, 0] }, 'shin.R': { rotation: [58, 0, 0] } },
});
lib.mirror('contact', 'contact.m');                            // the same pose on the other side
const walk = lib.clip({ name: 'walk', duration: 1, timing: [[0, 'contact'], [0.25, 'passing', 'inOut'], [0.5, 'contact.m'], [0.75, 'passing.m']] });
const blocking = lib.clip({ ..., interpolation: 'step' });     // stepped, for blocking
const strafeR = kit.mirrorClip(strafeL, skeleton, { name: 'strafe.R' });
```

- `kit.poses(skeleton, specs, { axis, pairs })`: `add(name, spec)` (a spec, `{ from: 'other', ...joints }`, or a pose array), `get(name)` (the local pose, 10 floats per joint), `mirror(name, as)`, `mix(a, b, u, as)`, `data(name)` (the pose back as data, to save), `names()`, `clip({ name, timing: [[time, pose, ease?], ...], duration, loop, interpolation: 'smooth' | 'linear' | 'step', events, contacts, joints })`. A looping clip whose last key is before `duration` returns to its first pose. Tracks are made for every joint any of its poses moves (or `joints`).
- Mirroring works in model space with each joint's rest frame, so it is exact for any symmetric rig, code skeletons and imported ones alike: left and right are found by name (`.L`/`.R`, `_L`/`_R`, `.l`/`.r`, `Left`/`Right`, `left`/`right`, prefixes too; `kit.mirrorName(name, skeleton)`); the plane is the character's left-right one (`axis` 'x' by default, from the skeleton's root matrix for imported rigs). `kit.mirrorPose(skeleton, pose)` and `kit.mirrorClip(clip, skeleton)` (keys sampled at the clip's key times; events and contacts carried over, contacts to the other foot). Checked: the sandbox walk mirrored equals itself half a cycle later within 0.04 degrees.
- `kit.clipFromPoses(skeleton, name, [[time, poseArray, ease?], ...], opts)` builds a clip from any pose arrays (sampled, generated or edited).

### 2D blend spaces and state machines

`blend2d(points, opts)` mixes clips placed on a plane by two parameters, for example sideways and forward speed: `[[clip, x, y], ...]` with `opts.params` (default `['x', 'y']`, read from `anim.params`; `opts.value` sets them). Weights are gradient-band interpolation (each clip's influence falls off toward each other clip), so any layout works (idle at the center, walk and run ahead, back behind, strafes to the sides, diagonals or not); every clip plays at one shared normalized phase with the durations blended, so feet stay in step. Root motion, events (of the heaviest clip) and contacts follow the weights. Other options as `play` (layer, fade, speed, inertialize).

```js
anim.blend2d([['idle', 0, 0], ['walk', 0, 1.3], ['jog', 0, 2.4], ['back', 0, -0.9], ['strafe.L', 0.8, 0], ['strafe.R', -0.8, 0]], { params: ['vx', 'vz'] });
const m = anim.machine({ layer: 'base', initial: 'idle', states: {
  idle: { clip: 'idle' },
  move: { blend2d: [...], params: ['vx', 'vz'] },
  jump: { clip: 'jump', loop: false },
}, transitions: [
  { from: 'idle', to: 'move', when: (p) => Math.hypot(p.vx, p.vz) > 0.08, inertialize: 0.25 },
  { from: 'move', to: 'idle', when: (p) => Math.hypot(p.vx, p.vz) < 0.04, fade: 0.3 },
  { from: '*', to: 'jump', when: (p) => p.jump },
  { from: 'jump', to: 'idle', exitTime: 'end' },
] });
anim.layer('carry', { mask: { joints: ['chest'], exclude: ['neck'] } });
anim.machine({ layer: 'carry', states: { free: { stop: true }, carry: { clip: 'carry' } }, transitions: [{ from: 'free', to: 'carry', when: (p) => p.carry }, { from: 'carry', to: 'free', when: (p) => !p.carry }] });
```

`anim.machine(opts)` is a small helper over the layers: one machine drives one layer, so a loaded walk, an aim or a carry is a second machine on a masked (or additive) layer above the locomotion one. A state is `{ clip, loop, speed }`, `{ blend, param }`, `{ blend2d, params }` or `{ stop: true }` (fade the layer out), with `fade`, `inertialize`, `sync`, `onEnter(anim, machine)`, `onExit`. Transitions are checked in order each animator update; the first that matches wins: `from` (a state, a list or `'*'`), `to`, `when(params, anim, machine)`, `exitTime` (normalized phase of the current state to wait for, or `'end'` for a clip that does not loop), `fade`, `inertialize`, `sync`. The machine: `state`, `time` (in the state), `go(name, opts)` to force a state, `on((state, from, machine) => {})`, `phase()`. Machines are saved with snapshots. Ease parameters the game sets (velocity especially) with a short damp rather than jumping them: a blend space follows its parameters at once, and a parameter that jumps makes the pose jump (`motor anim` reports it as a pop).

### Inertialization

An option on every transition instead of a cross-fade: `play(clip, { inertialize: 0.3 })`, the same on `blend`, `blend2d` and machine states and transitions. The new animation takes over at once (no blend of two poses, no time where neither is fully playing), and the difference from the old pose, with its velocity, decays to zero over the given seconds on a quintic curve that starts with the old motion's velocity and ends with zero velocity and acceleration (Bollo, GDC 2018). It costs one evaluation of the new animation per frame instead of two, keeps the target's contacts and timing exact, and avoids the floaty mush of long cross-fades between different motions; a cross-fade is still right between cycles in phase (walk to jog with `sync`). The offsets apply to the whole pose after the layers and before `onPose` and IK; a new inertialized transition during one starts from the current output. Snapshots save it.

### Gait generator

`gait(name, g)` walks legs procedurally, for any number of legs: creatures, insects, robots, mechs, or a biped's legs under an animated upper body. Each leg plants its foot in world space during its stance, lifts it and swings it along an arc to a landing point ahead (where the hip will be at mid-stance, from the body's velocity), and the pelvis bobs and rolls with the stance. Speed comes from the entity's motion (or `velocity`), so the cycle follows the game's movement; when the body stops, the legs finish their steps and settle under it.

```js
bug.gait('legs', { legs: [{ chain: ['hip.L1', 'knee.L1', 'foot.L1'], phase: 0 }, { chain: ['hip.R1', 'knee.R1', 'foot.R1'], phase: 0.5 }, ...],
  pelvis: 'body', stride: 0.42, duty: 0.55, stepHeight: 0.07, bob: 0.015, roll: 4 });
```

Fields: `legs` (chains or `{ chain, phase, pole }`; `phase` 0..1 in the cycle: biped 0 and 0.5, quadruped walk 0, 0.5, 0.25, 0.75, trot diagonal pairs, tripod for six legs), `stride` (m per cycle; the cycle is `stride / speed` within `minCycle` 0.4 s and `maxCycle` 1.4 s), `duty` (0.6: share of the cycle a foot is planted; under 0.5 a run with flight), `stepHeight` (0.08 m), `bob` (0.025 m pelvis drop at touch-down), `roll` (3 degrees toward the stance side), `pelvis`, `settle` (0.5 s cycle while settling), `threshold` (0.06 m a resting foot may be off before it steps), `speedSmooth` (0.15 s), `velocity` (world `[x, y, z]` or `(anim) => [x, y, z]`), `heightAt` (ground under the feet), `weight`. The rest or animated pose underneath gives each foot's home and the knee's bend; the goal's legs expose `stance`, `plant` and `target`, and `anim.contact(foot)` reads its stance, so `motor anim` and other goals see its contacts.

### Reviewing motion: `motor anim`

```
node cli/motor.mjs anim --game <g> [--entity id|name] [--clip walk] [--seconds 2] [--frames 8] [--views side,front,top] [--cam x,y,z --look x,y,z]
     [--joints head,hand.L] [--feet foot.L,foot.R] [--ground-speed 1.3] [--fps 60] [--cell 300x340] [--onion 2] [--before '<js>'] [--query k=v] [--out f.png]
```

One sheet that shows what a viewer of motion feels before they can name it. The character (default the first one) plays its clip from the start (`--clip`, on the base layer) or lives as the game drives it, simulated at a fixed step (`--fps`, without rendering) for `--seconds` (default one cycle of what plays). Each view is a row: side, front and top are orthographic, framed on the whole motion, with anything in front of the character clipped away; when the character travels or turns (more than its height, or 35 degrees) the cameras follow its body, so arcs read relative to it (`follow` in the report). `--cam/--look` adds a perspective view from the game's camera. The first cell overlays every frame as onion skin with the joint arcs (head, hands and feet by name, or `--joints`), the foot contacts (green under 2 cm of slide, red over) and rings on pops; the next cells are the frames, each with the `--onion` frames before (orange) and after (blue) as ghosts. Ghosts are cut out by comparing an unlit render with one without the character, so shadows and the rest of the scene stay out. Below, a timeline: each foot's contacts with their slide in cm, and every tracked joint's speed with pops marked.

Measured and written to `<out>.json`: per foot, the contacts (from the clips' contact markers or a `gait`, else detected: within `--contact-height` 0.03 m of the foot's lowest height) with the slide in cm (the farthest the foot travels on the ground during the contact, in world space); pops (a frame whose joint speed is over 2.5 times both neighbours' and 0.4 m/s above them); and the 30 vs 144 fps check: the same seconds replayed from a snapshot at both rates, every tracked joint compared at the shared instants (every 1/6 s), max and mean difference in cm and per joint. An in-place clip played with no travel shows its whole stride as slide: give `--ground-speed` (the speed it was made for, moved along the character's facing) or review it in the game. The check replays from `scene.snapshot`, so state the game keeps outside it (closures not registered with `scene.state.register`) is not rewound and shows as a difference. In the sandbox lab (`?game=sandbox&animlab=1`) a sheet of three views and eight frames takes 20 to 40 s.

### Verifying motion: `motor animcheck`

```
node cli/motor.mjs animcheck --game <g> [--entity name] [--actions walk,jog,turn,sit,chop,mine,draw] [--stages test,map]
     [--rates 12,30,60,144] [--checks ground,slide,self,world,tool,limits,pops,posture,visibility,rates,reference]
     [--thresholds slideCm=2,refDeg=20 | @thresholds.json] [--no-sheet] [--shots-per-action 4] [--max-shots 20] [--trace hips,foot.L] [--out f]
```

An automatic verifier that finds what the person would find: it drives the character through each action of the game, in every stage the game lists (a clean test stage and the real map), simulates it frame by frame without rendering, and reports every failure with its time, its value against the limit and an image of the frame. It is the animator's own gate: `motor anim` shows motion to an eye, `animcheck` measures it. Exit code 1 on any failure. Outputs: `<out>.json` (every issue, grouped into events with `from`, `to`, the peak `t`, `value`, `limit`, `severity` = value / limit, the world `point`), `<out>-<stage>-issues.png` (the worst frames, the worst of each kind first, with the place ringed in red, the ground line dashed in cyan for feet, the two body parts drawn for an interpenetration) and `<out>-<stage>-reference.png` (the reference comparison below). A test stage of seven actions takes about a minute; a heavy map costs its load time plus about as much.

**The spec.** The engine knows nothing of the game's actions, so the game writes them once in `games/<g>/animcheck.js` (the animator owns it; keep top-level imports out, import game modules inside the functions, since the CLI reads the file in Node first):

```js
export default {
  entity: 'player',                                   // the character: entity name or asset name
  stages: { test: 'mocap=play&script=none', map: '' },// query strings of the stages to check in
  ignore: ['clearing-ground', 'grass-clump'],         // asset names the body may pass through (floors, grass)
  thresholds: { slideCm: 2 },                         // the game's own limits over the defaults
  async prepare(ctx) {},                              // once per stage: load what the checks need (reference data)
  async reset(ctx) {},                                // before every run: put the game's own state back (the snapshot restores the engine's)
  mode(ctx) { return 'move'; },                       // per frame: 'move' | 'sit' | 'act' | 'transition' (posture rules below)
  tools(ctx) { return [{ name: 'axe', entity, handle: [[0, -0.09, 0], [0, 0.45, 0]], head: [0, 0.5, 0.1], edge: [0, 0, 1],
    hands: ['hand.R', 'hand.L'], grip: () => ['tool.R'], held: () => true, symmetric: false }]; },   // points in the tool's own space
  actions: {
    chop: { stages: ['test', 'map'], seconds: 8,
      start(ctx) { /* set the action going with the game's own code */ return { seconds, target: { entity, point }, seat }; },
      reference: { clips: ['chop'], joints(clip, phase, ctx) { return { hips: [x, y, z], 'thigh.L': [...], ... }; } } },
  },
};
```

`ctx`: `scene`, `engine`, `anim` (the animator), `id`, `stage`, `query`, `fps`, `time` (seconds into the action), `at(seconds, fn)` (do something later in the action: stand up, turn again), `step(seconds)` (simulate, inside `reset`), `position()`, `nearest(assetName, filter)`, `groundAt(x, z, aboveY)`. Each action starts from the same state: the scene is snapshotted once per stage (`scene.snapshot`), restored before every run, then `reset` and `start` run. State the game keeps in closures is the spec's job in `reset`; the report says when two runs at the same rate still differ (`replay`), which means the rate comparison cannot be trusted.

**What it measures** (each check can be turned off with `--checks`; every limit is a threshold in `ANIMCHECK_THRESHOLDS`, strict by default, overridable per run, per game and per action):

| Check | Fails when | Thresholds (default) |
|---|---|---|
| ground | the sole sinks into the ground, or floats above it while the foot is planted (the sole is the lowest skinned vertices of the foot and toe, skinned on the CPU exactly as the GPU does; the ground is the engine floor under it) | `sinkCm` 1.5, `floatCm` 2 |
| slide | a planted foot skates: the sole vertices that stay on the ground move (summed over the contact, so a heel-to-toe roll is not a slide); also how far the ankle drifts | `slideCm` 2 |
| self | one body part passes into another: capsules fitted to each joint's skin (median radius, rest overlaps subtracted), confirmed against that joint's own triangles | `selfPenCm` 1.5 |
| world | a body part passes into anything solid near it (the target, a seat, a rock on the way), measured against the object's triangles | `worldPenCm` 2 |
| tool | a tool passes into the body (the holding hands excepted) or into the world; a tool not held floats off the body; the handle is not in the gripping hands; at the clip's `impact` event the head faces away from the target (`edge` against the target's surface normal; `symmetric` for a double head) or misses it | `toolBodyPenCm` 1, `toolWorldPenCm` 3, `toolDetachCm` 3, `gripCm` 3, `bladeDeg` 30, `headMissCm` 10 |
| limits | a knee or elbow bends the wrong way (judged in the limb's own frame, so shoulder twist does not fool it) or folds past a body's range; a foot twists against its knee or points away from the body's facing (the foot turning backwards before a turn); the head turns or pitches too far from the chest; the chest twists against the hips; a joint turns more than `flipDeg` in one frame (a twist flip) | `kneeBackDeg` 3, `elbowBackDeg` 8, `kneeMaxDeg` 160, `elbowMaxDeg` 155, `footTwistDeg` 30, `footYawDeg` 45, `neckYawDeg` 75, `neckPitchDeg` 50, `spineTwistDeg` 45, `flipDeg` 60 |
| pops | a joint's angular speed spikes over `popRatio` times both neighbours and `popDegS` above them; head, hands, feet or hips jump in speed; the character's root jumps; each says when it happens at a transition and between which states | `popRatio` 2.5, `popDegS` 300, `popMs` 0.4, `rootJumpCm` 4 |
| posture | the spine (hips to neck) leans from vertical more than allowed for the mode; seated, the underside of the hips and thighs is off the seat; acting, the body faces away from the target | `standSpineDeg` 20, `actSpineDeg` 40, `sitSpineDeg` 15, `seatGapCm` 3, `faceDeg` 25 |
| visibility | joint transforms are not finite (the character vanishes); the body reaches outside the bounds the renderer culls it by; the character leaves the game camera's view (`camera: false` in the spec or action skips it) | `boundsCm` 1 |
| rates | the same action at 12, 30 and 144 fps against 60: the body-local pose (hips, head, hands, feet) and the path differ at the shared instants (every 1/6 s); any failure that shows only at one rate is reported with `fps` | `rateCm` 3, `ratePathCm` 10 |
| reference | the pose departs from the reference: see below | `refDeg` 20 |

**Reference comparison.** An action with `reference` is compared, frame by frame, with real motion matched by phase: whenever one of its `clips` plays with most of the weight, its normalized phase picks the reference pose (`joints(clip, phase)` returns world positions by the character's joint names, in any units and facing: the source motion capture played on its own skeleton, for example). The reference is scaled to the character's leg, turned to its facing and placed at its hips, then each bone (hips to chest, chest to neck, neck to head, upper arm, forearm, thigh, shin, foot) is compared by direction. A bone whose mean difference passes `refDeg`, or whose worst passes twice that, is an issue with the phase where it is worst. The reference sheet shows eight phases per action from the side: the character with its bones white (yellow over half the limit, red over it) and the reference skeleton in cyan, with the three bones that differ most under each frame. Photographs or frames of real people doing the action go in `games/<g>/animcheck/refs/<action>/` (png, jpg or webp; a name that starts with the phase, `0.25-plant.jpg`, places it, otherwise the files spread over the cycle in name order) and appear under the matching frames, for the eye: images are not measured.

**Reading it.** Fix from the top: the sheet puts the worst of each kind first and the JSON sorts by severity. A failure at one frame rate only is a frame-rate bug in the game's code (a value advanced per frame instead of per second, a spring without substeps). `--trace hips,foot.L` adds every frame's state, contacts, sole height and those joints to the JSON, to see what happened around a failure. `window.engine.animCheck({ spec: '/games/<g>/animcheck.js', stage, actions, rates, checks, thresholds })` runs it from a page (the CLI adds `keepData=1` to the URL: the checks need the meshes' data on the CPU).

What it cannot judge: appeal, weight and timing (look at `motor anim` sheets and play it); skin stretching and candy-wrapper twists inside a limb (it sees joints, capsules and triangles, not deformation quality); glTF rigs with a root transform are measured in their bind space and may be off by that transform.

### Performance and level of detail

- GPU: linear blend skinning in the vertex shader (4 joints per vertex), one storage buffer of joint matrices (3 rows of 4 floats per joint) for every character; each entity's range start rides in its instance matrix, so copies of one character in view draw in one call. Only the joint ranges that changed are uploaded. Automatic mesh LOD works on skinned meshes.
- CPU: a character update (sample, blend, IK, joint matrices) costs about 10 µs for an 18-joint walker in Chrome on an M1. The update rate drops with the character's height on screen: every frame from 160 px, every 2nd from 70 px, every 4th from 30 px, every 8th below and off screen (time still accumulates, so clips stay in time). Tune `scene.engine.skeletal.rates` (`[[minPixels, everyNFrames], ...]`), `offscreenRate`, or turn it off globally (`skeletal.lod = false`) or per character (`animator.lod = false`, e.g. the player). A character with nothing playing and no goals of its own (the automatic foot placement does not count) is not updated at all.
- Measured (sandbox, 200 walkers of 6.9 k triangles in view, medium, Chrome, M1): 151 draws for 1,248 instances, +2.65 ms GPU against the same view without them, skeletal update 1.1 to 1.3 ms CPU per frame with LOD (2.0 ms without).
- Check with `window.engine.skeletons()` (per character: joints, palette range, update rate, what plays, goals, bounds), `window.engine.joint(id, name)`, `info().skeletal` (characters, updated this frame, ms, palette entries) and `motor shot --frames 8 --step 0.125` (a filmstrip over game time).

Not yet: dual-quaternion skinning (linear blending can pinch strongly twisted joints), morph targets (blend shapes, facial), cloth simulation (spring bones cover chains, not sheets), ragdolls (step D, physics), motion matching.

### Crowds on the GPU: `scene.gpuAnimation`

For hundreds or thousands of characters that only play clips (crowds, herds, armies, spectators, flocks). The clips are baked once into joint matrices at a fixed rate, and a compute pass evaluates every member's pose on the GPU each frame (sample two baked frames, interpolate, cross-fade two clips) straight into the joint palette the skinning shader already reads. The CPU does nothing per member per frame: no sampling, blending or upload. Members draw, shadow, reflect and ray trace like any skinned copy.

```js
const walker = await scene.asset('media/walker.glb');
const herd = scene.gpuAnimation(walker, { clips: ['walk', 'idle', 'run'], fps: 30 });   // bakes once
const id = herd.add({ position: [x, 0, z], rotation: [0, yaw, 0], clip: 'walk', time: rng(), speed: 0.9 + rng() * 0.2 });
herd.play(id, 'run', { fade: 0.3, sync: true });                                        // cross-fade, feet in step
herd.speed(id, 1.2);                                                                      // playback rate
herd.state(id);                                                                           // { clip, time, speed, fading }
herd.remove(id);                                                                          // or scene.world.destroy(id)
```

| Call | Does |
|---|---|
| `scene.gpuAnimation(asset, opts)` | Bakes the asset's clips. opts: `clips` (names or `Clip`s, default every clip of the asset), `fps` (bake rate, default 30; poses between baked frames are interpolated), `inPlace` (default true: the root joint's horizontal travel is taken out so the member walks on the spot and the game moves the entity, like `rootMotion` with `onRootMotion` returning false), `rootJoint` (default: the first joint with a translation track), `name`. |
| `add(opts)` | Places a member and returns its entity: the options of `scene.add` (position, rotation, scale, name, collider, body, region) plus `clip` (default the first baked), `time` (start offset in seconds: give each member its own so they do not move in unison), `speed` (default 1). |
| `play(id, clip, { fade, speed, time, sync })` | Cross-fades to another baked clip in `fade` seconds (default 0.25; 0 cuts). `sync` starts the new clip at the current one's normalized phase. Playing the clip already playing only changes `speed`. A new `play` during a fade settles the fade first (to whichever clip weighs more). |
| `speed(id, s)`, `state(id)`, `remove(id)` | Playback rate without a jump; what plays; remove the member. |
| `members`, `time`, `info()`, `dispose()` | The members; the crowd's clock (the `animation` time group, so `scene.time` scale and pause apply); counts and baked size; remove every member and free the buffers. |

Move members with their transforms as usual (`world.get(id, 'transform').position = ...`), for example from `nav.crowd` agents (navigation.md, Crowds). Baked size: clip seconds x fps x joints x 48 bytes (a 1 s walk of 60 joints at 30 fps is 90 KB, once for every member).

Choose it over `scene.skeleton` when members only play clips. What it does not do, by design: layers and masks, additive clips, 1D blends, IK, pose hooks, attachments, clip events and root motion (each is per-character CPU work; give the few characters that need them a normal animator, `scene.add`). The cross-fade blends joint matrices, which is exact for short fades between similar poses and can shorten a limb slightly when two very different poses meet halfway; keep fades short (0.2-0.4 s). Snapshots do not save member clip times.

Check with `window.engine.gpuAnimations()` (members, clips, baked frames, size) and `motor shot --frames 8 --step 0.125`. The sandbox shows it with `?gpucrowd=200`.

Order of a frame: tweens (`scene.animate`, order -10), the game's systems (0), skeletal animation (order 50: clips, root motion, pose hook, foot placement and the other IK goals in the order they were added, joint matrices, attachments). A game system that must see the final pose this frame runs after 50.
