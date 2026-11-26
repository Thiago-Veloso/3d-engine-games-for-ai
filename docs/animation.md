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
anim.ground('feet', { legs: [['thigh.L', 'shin.L', 'foot.L'], ['thigh.R', 'shin.R', 'foot.R']], pelvis: 'hips' });
anim.attach(swordId, 'hand.R', { position: [0, -0.05, 0], rotation: [90, 0, 0] });
anim.on('step', (name, info) => scene.audio.play('step'));       // clip events
```

### Playing clips

| Call | Does |
|---|---|
| `play(clip, opts)` | Plays a clip (name of one of the asset's clips, a `Clip`, or a code spec) on a layer, cross-fading from what plays there. opts: `layer` ('base'), `fade` (s; default 0.25 when something already plays there, else 0), `loop` (default: the clip's), `speed`, `time` (start), `sync` (start at the current clip's normalized time), `weight` (target, default 1), `restart` (replay a clip that already plays), `onEnd(state)`. Returns the state `{ clip, time, speed, weight, done }`; it is then-able when a clip that does not loop ends. Playing the clip that already plays only updates speed, loop and weight. |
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
| `ground(name, g)` | Feet on uneven ground: `legs` (`[root, mid, end]` chains or `{ chain, pole }`), `pelvis`, `heightAt(x, z, aboveY)` (default: the engine floor, terrain and walkable colliders), `maxDrop` (0.4 m the pelvis may go down so the lower foot reaches), `maxRaise` (0), `align` (1: feet tilt to the slope), `smooth` (0.08 s), `footHeight` (0.05 m: feet lower than this above the origin align fully). Each foot keeps its animated height above the character's origin, measured from the floor under it. Many-legged creatures list every leg. |

`attach(entity, joint, { position, rotation, scale })` keeps another entity (made dynamic) on a joint; `detach(entity)`. Queries: `jointPosition(name)` and `jointMatrix(name)` (world), `jointRotation(name)` (local quaternion), `bounds` (entity space: the joints' box plus the skin's reach; used for culling).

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

### Performance and level of detail

- GPU: linear blend skinning in the vertex shader (4 joints per vertex), one storage buffer of joint matrices (3 rows of 4 floats per joint) for every character; each entity's range start rides in its instance matrix, so copies of one character in view draw in one call. Only the joint ranges that changed are uploaded. Automatic mesh LOD works on skinned meshes.
- CPU: a character update (sample, blend, IK, joint matrices) costs about 10 µs for an 18-joint walker in Chrome on an M1. The update rate drops with the character's height on screen: every frame from 160 px, every 2nd from 70 px, every 4th from 30 px, every 8th below and off screen (time still accumulates, so clips stay in time). Tune `scene.engine.skeletal.rates` (`[[minPixels, everyNFrames], ...]`), `offscreenRate`, or turn it off globally (`skeletal.lod = false`) or per character (`animator.lod = false`, e.g. the player). A character with nothing playing and no goals is not updated at all.
- Measured (sandbox, 200 walkers of 6.9 k triangles in view, medium, Chrome, M1): 151 draws for 1,248 instances, +2.65 ms GPU against the same view without them, skeletal update 1.1 to 1.3 ms CPU per frame with LOD (2.0 ms without).
- Check with `window.engine.skeletons()` (per character: joints, palette range, update rate, what plays, goals, bounds), `window.engine.joint(id, name)`, `info().skeletal` (characters, updated this frame, ms, palette entries) and `motor shot --frames 8 --step 0.125` (a filmstrip over game time).

Not yet: dual-quaternion skinning (linear blending can pinch strongly twisted joints), morph targets (blend shapes, facial), 2D blend spaces and state machines (games write them on top of `blend`, layers and `params`), cloth and hair physics, ragdolls (step D, physics).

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

Order of a frame: tweens (`scene.animate`, order -10), the game's systems (0), skeletal animation (order 50: clips, root motion, pose hook, IK, joint matrices, attachments). A game system that must see the final pose this frame runs after 50.
