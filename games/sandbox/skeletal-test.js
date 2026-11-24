// Engine check for skeletal animation (behind the start view, west: x -23..-11, z 8..18): an imported skinned
// walker (media/walker.glb from cli/make-test-media.mjs) walking a circle with root motion, an upper-body wave layer
// faded in and out by scene.animate, an additive breathing layer and a head look-at; a second walker blending idle and
// walk by a parameter in place; a third reaching for a moving ball with two-bone IK, one foot on a step (ground
// adaptation) and a stick attached to its hand; a four-legged creature built in code (kit.skeleton, kit.autoWeights,
// a code clip with step events) trotting on a mound with its feet adapted to it; the import test model playing its node
// animations. ?crowd=N adds N walkers in a grid further north (z 26+) (animation LOD and instanced skinning at scale).
export async function addSkeletalTest(scene, kit, tex) {
  const w = scene.world, walker = await scene.asset('media/walker.glb');

  // A: walks a circle (root motion + turning), waves now and then (masked layer), breathes (additive), looks at a ball
  const ball = await scene.build((p, k) => ({ mesh: k.sphere(0.08), material: { name: 'look target', color: '#ffd27a', emissive: '#ffb030', emissiveStrength: 4 } }));
  const target = scene.add(ball, { position: [-18, 1.7, 15], static: false, collider: false, name: 'look target' });
  scene.animate(target, { 'transform.position': [[0, [-20, 1.6, 15.5]], [2, [-16, 2.0, 15.5]], [4, [-20, 1.6, 15.5]]] }, { loop: true, ease: 'linear' });
  const a = scene.add(walker, { position: [-18 - 2.67, 0, 11], rotation: [0, 0, 0], name: 'walker A' });
  const A = scene.skeleton(a);
  A.rootMotion = true;
  A.play('walk');
  A.layer('breathe', { additive: true, mask: 'chest' });
  A.play('idle', { layer: 'breathe' });
  A.layer('wave', { mask: 'upperarm.R', weight: 0 });
  A.play('wave', { layer: 'wave' });
  scene.animate(a, { 'skeleton.layers.wave.weight': [[0, 0], [2, 0], [2.5, 1], [4.5, 1], [5, 0], [6, 0]] }, { loop: true, ease: 'linear' });
  A.lookAt('look', { joints: ['neck', 'head'], target: [-18, 1.7, 15], limit: 70 });
  scene.system(() => { A.goals.look.target = w.get(target, 'transform').position; }, 10);
  const ta = w.get(a, 'transform');
  scene.system((world, dt) => { ta.rotation = [0, ta.rotation[1] + 30 * dt, 0]; }, 5); // turning 30 deg/s while walking 1.4 m/s: a 2.7 m circle

  // B: idle <-> walk by params.speed (tweened), in place: the root motion is consumed by the hook
  const b = scene.add(walker, { position: [-22, 0, 12], rotation: [0, 60, 0], name: 'walker B' });
  const B = scene.skeleton(b);
  B.rootMotion = true; B.onRootMotion = () => false;
  B.blend([['idle', 0], ['walk', 1.4]], { param: 'speed', value: 0 });
  scene.animate(b, { 'skeleton.params.speed': [[0, 0], [1, 0], [2.5, 1.4], [4.5, 1.4], [6, 0]] }, { loop: true, ease: 'linear' });

  // C: one foot on a step, reaching for a moving ball, holding a stick
  const step = await scene.build((p, k) => ({ mesh: k.box(0.3, 0.18, 0.5, { base: true }), material: { name: 'step', texture: tex('planks'), scale: 1 }, collider: { type: 'box', size: [0.3, 0.18, 0.5], walkable: true } }));
  scene.add(step, { position: [-14.22, 0, 16] }); // under the left foot only
  const c = scene.add(walker, { position: [-14, 0, 16], rotation: [0, 180, 0], name: 'walker C' });
  const C = scene.skeleton(c);
  C.play('idle');
  C.ground('feet', { legs: [['thigh.L', 'shin.L', 'foot.L'], ['thigh.R', 'shin.R', 'foot.R']], pelvis: 'hips', maxDrop: 0.3 });
  const reach = scene.add(ball, { position: [-14.4, 1.2, 15.7], static: false, collider: false, name: 'reach target' });
  scene.animate(reach, { 'transform.position': [[0, [-14.32, 1.32, 15.68]], [1.5, [-14.45, 1.08, 15.74]], [3, [-14.32, 1.32, 15.68]]] }, { loop: true, ease: 'smooth' });
  // pole behind the elbow (world): the character faces -z here, so behind is +z
  C.ik('reach', { chain: ['upperarm.L', 'forearm.L', 'hand.L'], target: [-14.4, 1.2, 15.7], pole: [-14.6, 1.1, 16.6] });
  scene.system(() => { C.goals.reach.target = w.get(reach, 'transform').position; }, 10);
  const stick = await scene.build((p, k) => ({ mesh: k.cylinder(0.018, 0.9, { segments: 8 }).translate(0, -0.45, 0), material: { name: 'stick', texture: tex('bark'), scale: 0.3 } }));
  C.attach(scene.add(stick, { static: false, collider: false, name: 'held stick' }), 'hand.R', { position: [0, -0.05, 0], rotation: [70, 0, 0] });

  // D: a creature built in code on a mound, feet on the slope
  const mound = (x, z) => 0.35 * Math.exp(-((x + 20) ** 2 + (z - 16.5) ** 2) / 1.2);
  const moundAsset = await scene.build((p, k) => {
    const m = k.plane(4, 4, { segX: 40, segZ: 40 });
    m.deform(([x, y, z]) => [x, mound(x - 20, z + 16.5), z]).computeNormals();
    return { mesh: m, material: { name: 'mound', texture: tex('grass'), scale: 2 } };
  });
  scene.add(moundAsset, { position: [-20, 0.003, 16.5] });
  const creature = await scene.build(buildCreature, { color: '#b5835a' });
  const d = scene.add(creature, { position: [-20, mound(-20, 16.5) - 0.05, 16.5], rotation: [0, 0, 0], name: 'creature' });
  const D = scene.skeleton(d);
  D.play('trot');
  D.ground('paws', { legs: [['upper.FL', 'lower.FL', 'paw.FL'], ['upper.FR', 'lower.FR', 'paw.FR'], ['upper.BL', 'lower.BL', 'paw.BL'], ['upper.BR', 'lower.BR', 'paw.BR']],
    pelvis: 'pelvis', heightAt: (x, z) => mound(x, z), maxDrop: 0.25, maxRaise: 0.25 });
  D.lookAt('look', { joints: ['neck', 'head'], target: [-16, 1, 12], limit: 50, axis: [0, 0, 1] });
  scene.system(() => { D.goals.look.target = A.jointPosition('head'); }, 10); // watches walker A go round
  D.steps = 0; D.on('step', () => D.steps++);
  scene.animate(d, { 'transform.rotation': [[0, [0, 0, 0]], [8, [0, 360, 0]]] }, { loop: true, ease: 'linear' });

  // E: the import test model playing its node animations (rotation, cubic translation, step rotation of a skinned arm)
  const e = scene.add(await scene.asset('media/test-model.glb'), { position: [-11.5, 0, 11], name: 'animated model' });
  scene.skeleton(e).play('idle');

  // crowd (?crowd=N): walkers in place in a grid, varied speed and phase
  const n = Number(new URLSearchParams(location.search).get('crowd') || 0);
  const rng = kit.noise.rng(7);
  for (let i = 0; i < n; i++) {
    const id = scene.add(walker, { position: [-30 + (i % 25) * 1.3, 0, 26 + Math.floor(i / 25) * 1.5], rotation: [0, rng() * 360, 0], name: 'crowd' });
    const s = scene.skeleton(id);
    s.rootMotion = true; s.onRootMotion = () => false;
    s.play('walk', { time: rng(), speed: 0.8 + rng() * 0.4 });
  }
}

/** A four-legged creature: kit.skeleton, meshes from primitives in the bind pose, automatic weights, a code trot clip. */
function buildCreature(p, k) {
  const J = [
    { name: 'pelvis', at: [0, 0.55, -0.3] }, { name: 'spine', parent: 'pelvis', at: [0, 0.57, 0.02] }, { name: 'chest', parent: 'spine', at: [0, 0.58, 0.3] },
    { name: 'neck', parent: 'chest', at: [0, 0.66, 0.46] }, { name: 'head', parent: 'neck', at: [0, 0.82, 0.62], tail: [0, 0.78, 0.9] },
    { name: 'tail1', parent: 'pelvis', at: [0, 0.57, -0.5] }, { name: 'tail2', parent: 'tail1', at: [0, 0.6, -0.75] }, { name: 'tail3', parent: 'tail2', at: [0, 0.6, -1.0], tail: [0, 0.57, -1.2] },
  ];
  for (const [side, x] of [['L', 0.15], ['R', -0.15]]) for (const [end, z, parent] of [['F', 0.32, 'chest'], ['B', -0.3, 'pelvis']]) {
    J.push({ name: `upper.${end}${side}`, parent, at: [x, 0.5, z] }, { name: `lower.${end}${side}`, parent: `upper.${end}${side}`, at: [x * 1.07, 0.28, z + (end === 'F' ? 0.02 : -0.06)] },
      { name: `paw.${end}${side}`, parent: `lower.${end}${side}`, at: [x * 1.07, 0.05, z], tail: [x * 1.07, 0.03, z + 0.1] });
  }
  const skel = k.skeleton(J), P = (n) => skel.restPosition(n);
  const limb = (A, B, r0, r1, seg = 5) => {
    A = typeof A === 'string' ? P(A) : A; B = typeof B === 'string' ? P(B) : B;
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L = Math.hypot(...d), n = d.map((x) => x / L);
    const m = k.cylinder(r0, L, { radiusTop: r1, segments: 12, heightSegments: seg, caps: false });
    const ax = [n[2], 0, -n[0]], al = Math.hypot(...ax), ang = Math.acos(Math.max(-1, Math.min(1, n[1])));
    const q = al > 1e-6 ? k.math.quat.axisAngle(ax.map((x) => x / al), ang) : n[1] < 0 ? k.math.quat.axisAngle([0, 0, 1], Math.PI) : [0, 0, 0, 1];
    return m.transform(k.math.m4.trs(A, q, 1));
  };
  const ball = (c, r, s = [1, 1, 1]) => k.sphere(r, { widthSegments: 18, heightSegments: 12 }).scale(...s).translate(...c);
  const parts = [ball([0, 0.57, 0], 0.2, [1, 0.95, 2.3]), limb('chest', 'neck', 0.14, 0.09), limb('neck', 'head', 0.09, 0.08), ball([0, 0.82, 0.66], 0.12, [1, 0.9, 1.2]),
    ball([0, 0.78, 0.8], 0.07, [1, 0.8, 1.3]), ball([0.06, 0.88, 0.74], 0.025), ball([-0.06, 0.88, 0.74], 0.025),
    limb([0, 0.57, -0.4], 'tail2', 0.08, 0.06), limb('tail2', 'tail3', 0.06, 0.035), limb('tail3', [0, 0.57, -1.2], 0.035, 0.008)];
  for (const s of ['L', 'R']) for (const e of ['F', 'B']) parts.push(limb(`upper.${e}${s}`, `lower.${e}${s}`, 0.07, 0.05), ball(P(`lower.${e}${s}`), 0.05), limb(`lower.${e}${s}`, `paw.${e}${s}`, 0.05, 0.035), ball(P(`paw.${e}${s}`), 0.045, [1, 0.6, 1.5]));
  const mesh = k.autoWeights(k.Mesh.merge(...parts), skel, { blend: 0.06 });

  // trot: diagonal pairs in phase (front left with back right), relative to the rest pose, smooth through the keys
  const keys = (fn, n = 8, dur = 0.6) => Array.from({ length: n + 1 }, (_, i) => [(i / n) * dur, fn(i / n)]);
  const S = (u, ph = 0) => Math.sin(2 * Math.PI * (u + ph)), C = (u, ph = 0) => Math.cos(2 * Math.PI * (u + ph));
  const leg = (ph, front) => ({
    [`upper`]: { rotation: keys((u) => [-24 * S(u, ph), 0, 0]) },
    [`lower`]: { rotation: keys((u) => [(front ? 1 : -1) * 28 * Math.max(0, C(u, ph)), 0, 0]) },
    [`paw`]: { rotation: keys((u) => [10 * S(u, ph + 0.2), 0, 0]) },
  });
  const tracks = {
    pelvis: { position: keys((u) => [0, 0.025 * C(2 * u), 0]) }, chest: { rotation: keys((u) => [0, 4 * S(u), 3 * S(2 * u)]) },
    neck: { rotation: keys((u) => [4 * S(2 * u, 0.1), 0, 0]) },
    tail1: { rotation: keys((u) => [6, 14 * S(u), 0]) }, tail2: { rotation: keys((u) => [4, 18 * S(u, -0.12), 0]) }, tail3: { rotation: keys((u) => [0, 22 * S(u, -0.25), 0]) },
  };
  for (const [name, ph, front] of [['FL', 0, true], ['BR', 0, false], ['FR', 0.5, true], ['BL', 0.5, false]]) for (const [j, t] of Object.entries(leg(ph, front))) tracks[`${j}.${name}`] = t;
  const trot = k.clip({ name: 'trot', duration: 0.6, relative: true, tracks, events: [[0.05, 'step'], [0.35, 'step']] });
  return { parts: [{ mesh, material: { name: 'creature hide', texture: k.tex('rock', {}, { module: '/games/sandbox/textures/surfaces.js' }), triplanar: true, scale: 0.5, color: p.color } }], skeleton: skel, clips: [trot] };
}
