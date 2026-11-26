const S = 1.2;

function figure(p, k) {
  const J = [
    { name: 'hips', at: [0, 0.95, 0] }, { name: 'spine', parent: 'hips', at: [0, 1.12, 0] }, { name: 'chest', parent: 'spine', at: [0, 1.32, 0] },
    { name: 'neck', parent: 'chest', at: [0, 1.52, 0] }, { name: 'head', parent: 'neck', at: [0, 1.62, 0], tail: [0, 1.88, 0.02] },
    { name: 'hair1', parent: 'head', at: [0, 1.8, -0.1] }, { name: 'hair2', parent: 'hair1', at: [0, 1.7, -0.19] }, { name: 'hair3', parent: 'hair2', at: [0, 1.57, -0.22], tail: [0, 1.43, -0.23] },
    { name: 'ear.L', parent: 'head', at: [0.1, 1.82, -0.01], tail: [0.17, 1.98, -0.03] }, { name: 'ear.R', parent: 'head', at: [-0.1, 1.82, -0.01], tail: [-0.17, 1.98, -0.03] },
    { name: 'scarf1', parent: 'chest', at: [0.06, 1.47, -0.1] }, { name: 'scarf2', parent: 'scarf1', at: [0.08, 1.33, -0.15], tail: [0.09, 1.18, -0.17] },
    { name: 'bag', parent: 'hips', at: [-0.2, 0.98, 0.02], tail: [-0.22, 0.78, 0.03] },
  ];
  for (const [s, x] of [['L', 1], ['R', -1]]) {
    J.push({ name: `upperarm.${s}`, parent: 'chest', at: [0.2 * x, 1.45, 0] }, { name: `forearm.${s}`, parent: `upperarm.${s}`, at: [0.25 * x, 1.18, -0.02] },
      { name: `hand.${s}`, parent: `forearm.${s}`, at: [0.27 * x, 0.94, 0.02], tail: [0.28 * x, 0.84, 0.03] },
      { name: `thigh.${s}`, parent: 'hips', at: [0.1 * x, 0.9, 0] }, { name: `shin.${s}`, parent: `thigh.${s}`, at: [0.1 * x, 0.5, 0.025] },
      { name: `foot.${s}`, parent: `shin.${s}`, at: [0.1 * x, 0.08, 0], tail: [0.1 * x, 0.03, 0.15] });
  }
  const skel = k.skeleton(J), P = (n) => skel.restPosition(n);
  const limb = (A, B, r0, r1, seg = 4) => {
    A = typeof A === 'string' ? P(A) : A; B = typeof B === 'string' ? P(B) : B;
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L = Math.hypot(...d), n = d.map((x) => x / L);
    const m = k.cylinder(r0, L, { radiusTop: r1, segments: 14, heightSegments: seg, caps: false });
    const ax = [n[2], 0, -n[0]], al = Math.hypot(...ax), ang = Math.acos(Math.max(-1, Math.min(1, n[1])));
    const q = al > 1e-6 ? k.math.quat.axisAngle(ax.map((x) => x / al), ang) : n[1] < 0 ? k.math.quat.axisAngle([0, 0, 1], Math.PI) : [0, 0, 0, 1];
    return m.transform(k.math.m4.trs(A, q, 1));
  };
  const ball = (c, r, s = [1, 1, 1]) => k.sphere(r, { widthSegments: 18, heightSegments: 12 }).scale(...s).translate(...c);
  const body = [ball([0, 0.97, 0], 0.15, [1.1, 0.8, 0.8]), limb([0, 0.95, 0], [0, 1.42, 0], 0.13, 0.15, 6), ball([0, 1.4, 0], 0.17, [1.15, 0.75, 0.75]), limb('chest', 'head', 0.05, 0.05)];
  const skin = [ball([0, 1.74, 0.01], 0.13, [0.95, 1.1, 1]), ball([0, 1.73, 0.13], 0.025)];
  for (const s of ['L', 'R']) {
    body.push(limb(`upperarm.${s}`, `forearm.${s}`, 0.05, 0.042), ball(P(`forearm.${s}`), 0.043), limb(`forearm.${s}`, `hand.${s}`, 0.042, 0.035),
      limb(`thigh.${s}`, `shin.${s}`, 0.075, 0.06), ball(P(`shin.${s}`), 0.06), limb(`shin.${s}`, `foot.${s}`, 0.06, 0.045));
    skin.push(ball(P(`hand.${s}`).map((v, i) => v + [0, -0.05, 0.01][i]), 0.045, [0.8, 1.2, 1]));
  }
  const shoes = ['L', 'R'].map((s) => ball(P(`foot.${s}`).map((v, i) => v + [0, -0.035, 0.05][i]), 0.06, [0.9, 0.55, 1.75]));
  const hair = [ball([0, 1.79, -0.02], 0.135, [1, 0.8, 1.05]), limb('hair1', 'hair2', 0.045, 0.04), limb('hair2', 'hair3', 0.04, 0.032), limb('hair3', [0, 1.43, -0.23], 0.032, 0.012)];
  const ears = ['L', 'R'].map((s) => limb(`ear.${s}`, skel.tails[skel.joint(`ear.${s}`)], 0.03, 0.008, 3));
  const scarf = [limb([0, 1.5, 0], [0, 1.5, 0.001], 0.09, 0.09), ball([0, 1.5, 0], 0.085, [1.1, 0.5, 1.1]), limb('scarf1', 'scarf2', 0.035, 0.03), limb('scarf2', [0.09, 1.18, -0.17], 0.03, 0.02)];
  const bag = k.box(0.08, 0.18, 0.2, { radius: 0.025 }).translate(-0.23, 0.74, 0.03);
  const strap = limb('bag', [-0.23, 0.82, 0.03], 0.012, 0.012);
  const body1 = ['hair1', 'hair2', 'hair3', 'ear.L', 'ear.R', 'scarf1', 'scarf2', 'bag'];
  const parts = [
    { mesh: k.autoWeights(k.Mesh.merge(...body), skel, { blend: 0.05, exclude: body1 }), material: { name: 'lab cloth', color: p.cloth, roughness: 0.8 } },
    { mesh: k.autoWeights(k.Mesh.merge(...skin), skel, { blend: 0.03, exclude: body1 }), material: { name: 'lab skin', color: '#d9a07a', roughness: 0.55 } },
    { mesh: k.autoWeights(k.Mesh.merge(...shoes), skel, { only: ['foot.L', 'foot.R'] }), material: { name: 'lab shoes', color: '#3a2a22', roughness: 0.6 } },
    { mesh: k.autoWeights(k.Mesh.merge(...hair), skel, { blend: 0.02, only: ['head', 'hair1', 'hair2', 'hair3'] }), material: { name: 'lab hair', color: p.hair, roughness: 0.7 } },
    { mesh: k.autoWeights(k.Mesh.merge(...ears), skel, { blend: 0.01, only: ['ear.L', 'ear.R'] }), material: { name: 'lab ears', color: '#d9a07a', roughness: 0.55 } },
    { mesh: k.autoWeights(k.Mesh.merge(...scarf), skel, { blend: 0.02, only: ['chest', 'scarf1', 'scarf2'] }), material: { name: 'lab scarf', color: '#c23b2a', roughness: 0.85 } },
    { mesh: k.bindJoint(k.Mesh.merge(bag, strap), skel, 'bag'), material: { name: 'lab bag', color: '#7a5a34', roughness: 0.75 } },
  ];

  const leg = (s, th, sh, ft) => ({ [`thigh.${s}`]: { rotation: [th, 0, 0] }, [`shin.${s}`]: { rotation: [sh, 0, 0] }, [`foot.${s}`]: { rotation: [ft, 0, 0] } });
  const arm = (s, up, fo) => ({ [`upperarm.${s}`]: { rotation: [up, 0, 0] }, [`forearm.${s}`]: { rotation: [fo, 0, 0] } });
  const gaitPoses = (amp, drop, lean, tag) => ({
    [`contact${tag}`]: { hips: { position: [0, -0.01 * amp, 0] }, spine: { rotation: [lean, 0, 0] }, chest: { rotation: [0, 6 * amp, 0] }, ...leg('L', -24 * amp, 6, -14 * amp), ...leg('R', 18 * amp, 14 * amp, 16 * amp), ...arm('L', 18 * amp, -12), ...arm('R', -18 * amp, -22 * amp) },
    [`down${tag}`]: { hips: { position: [0, -drop, 0] }, spine: { rotation: [lean + 2, 0, 0] }, chest: { rotation: [0, 4 * amp, 0] }, ...leg('L', -18 * amp, 18 * amp, -2), ...leg('R', 10 * amp, 38 * amp, 12 * amp), ...arm('L', 12 * amp, -10), ...arm('R', -12 * amp, -18 * amp) },
    [`passing${tag}`]: { hips: { position: [0, 0, 0] }, spine: { rotation: [lean, 0, 0] }, ...leg('L', 0, 4, -2), ...leg('R', -16 * amp, 58 * amp, -8), ...arm('L', 0, -8), ...arm('R', 0, -12) },
    [`up${tag}`]: { hips: { position: [0, 0.018 * amp, 0] }, spine: { rotation: [lean - 1, 0, 0] }, chest: { rotation: [0, -3 * amp, 0] }, ...leg('L', 14 * amp, 6, 16 * amp), ...leg('R', -26 * amp, 24 * amp, -12), ...arm('L', -10 * amp, -14), ...arm('R', 10 * amp, -10) },
  });
  const lib = k.poses(skel, {
    ...gaitPoses(1, 0.035, 3, ''), ...gaitPoses(1.55, 0.06, 9, '.jog'),
    rest: {}, breatheIn: { chest: { rotation: [-2, 0, 0] }, spine: { rotation: [-1, 0, 0] }, ...arm('L', 2, -6), ...arm('R', 2, -6), ...leg('L', 0, 2, -1), ...leg('R', 0, 2, -1) },
    breatheOut: { chest: { rotation: [1.5, 0, 0] }, hips: { position: [0, -0.008, 0] }, ...arm('L', 0, -4), ...arm('R', 0, -4), ...leg('L', -1, 4, -2), ...leg('R', -1, 4, -2) },
    stepOut: { hips: { position: [0.03, -0.02, 0] }, [`thigh.L`]: { rotation: [-8, 0, 14] }, [`shin.L`]: { rotation: [20, 0, 0] }, [`foot.L`]: { rotation: [-6, 0, -12] }, [`thigh.R`]: { rotation: [0, 0, 4] }, ...arm('L', 0, -10), ...arm('R', 0, -10) },
    land: { hips: { position: [0.06, -0.035, 0] }, [`thigh.L`]: { rotation: [0, 0, 10] }, [`foot.L`]: { rotation: [0, 0, -10] }, [`thigh.R`]: { rotation: [0, 0, 8] }, [`foot.R`]: { rotation: [0, 0, -8] }, ...arm('L', 0, -10), ...arm('R', 0, -10) },
    gather: { hips: { position: [0.09, -0.01, 0] }, [`thigh.R`]: { rotation: [-10, 0, 16] }, [`shin.R`]: { rotation: [22, 0, 0] }, [`foot.R`]: { rotation: [-6, 0, -14] }, [`thigh.L`]: { rotation: [0, 0, -6] }, [`foot.L`]: { rotation: [0, 0, 6] }, ...arm('L', 0, -10), ...arm('R', 0, -10) },
    carry: { chest: { rotation: [4, 0, 0] }, 'upperarm.L': { rotation: [-38, 0, -14] }, 'forearm.L': { rotation: [-62, 0, 0] }, 'upperarm.R': { rotation: [-38, 0, 14] }, 'forearm.R': { rotation: [-62, 0, 0] } },
  });
  for (const n of ['contact', 'down', 'passing', 'up', 'contact.jog', 'down.jog', 'passing.jog', 'up.jog']) lib.mirror(n, n.replace(/^(\w+)/, '$1.m'));
  const cycle = (tag, d) => lib.clip({ name: tag ? 'jog' : 'walk', duration: d, timing: [[0, 'contact' + tag], [d * 0.12, 'down' + tag], [d * 0.25, 'passing' + tag], [d * 0.37, 'up' + tag],
    [d * 0.5, 'contact.m' + tag], [d * 0.62, 'down.m' + tag], [d * 0.75, 'passing.m' + tag], [d * 0.87, 'up.m' + tag]] });
  const walk = cycle('', 1.0), jog = cycle('.jog', 0.68);
  const back = lib.clip({ name: 'back', duration: 1.1, timing: [[0, 'up'], [0.14, 'passing'], [0.27, 'down'], [0.4, 'contact'], [0.55, 'up.m'], [0.69, 'passing.m'], [0.82, 'down.m'], [0.95, 'contact.m']] });
  const strafeL = lib.clip({ name: 'strafe.L', duration: 0.9, timing: [[0, 'land'], [0.22, 'gather'], [0.45, 'land'], [0.67, 'stepOut']] });
  const idle = lib.clip({ name: 'idle', duration: 3.2, timing: [[0, 'breatheIn', 'inOut'], [1.6, 'breatheOut', 'inOut']] });
  const carry = lib.clip({ name: 'carry', duration: 1, timing: [[0, 'carry']], joints: ['chest', 'upperarm.L', 'forearm.L', 'upperarm.R', 'forearm.R'] });
  const clips = [walk, jog, back, strafeL, k.mirrorClip(strafeL, skel, { name: 'strafe.R' }), idle, carry];
  for (const c of clips) if (c.name !== 'idle' && c.name !== 'carry') c.contacts = k.contacts(c, skel, ['foot.L', 'foot.R'], { height: 0.025 });
  return { parts, skeleton: skel, clips };
}

function bug(p, k) {
  const J = [{ name: 'body', at: [0, 0.3, 0] }, { name: 'head', parent: 'body', at: [0, 0.31, 0.3], tail: [0, 0.3, 0.45] }];
  const legs = [];
  for (const [i, z] of [[1, 0.2], [2, 0], [3, -0.2]]) for (const [s, x] of [['L', 1], ['R', -1]]) {
    const n = `${s}${i}`;
    J.push({ name: `hip.${n}`, parent: 'body', at: [0.12 * x, 0.3, z] }, { name: `knee.${n}`, parent: `hip.${n}`, at: [0.34 * x, 0.46, z * 1.3] }, { name: `foot.${n}`, parent: `knee.${n}`, at: [0.52 * x, 0.02, z * 1.6], tail: [0.54 * x, 0, z * 1.6] });
    legs.push(n);
  }
  const skel = k.skeleton(J), P = (n) => skel.restPosition(n);
  const limb = (A, B, r0, r1) => {
    A = typeof A === 'string' ? P(A) : A; B = typeof B === 'string' ? P(B) : B;
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L = Math.hypot(...d), n = d.map((x) => x / L);
    const m = k.cylinder(r0, L, { radiusTop: r1, segments: 10, heightSegments: 3, caps: false });
    const ax = [n[2], 0, -n[0]], al = Math.hypot(...ax), ang = Math.acos(Math.max(-1, Math.min(1, n[1])));
    const q = al > 1e-6 ? k.math.quat.axisAngle(ax.map((x) => x / al), ang) : n[1] < 0 ? k.math.quat.axisAngle([0, 0, 1], Math.PI) : [0, 0, 0, 1];
    return m.transform(k.math.m4.trs(A, q, 1));
  };
  const ball = (c, r, s = [1, 1, 1]) => k.sphere(r, { widthSegments: 18, heightSegments: 12 }).scale(...s).translate(...c);
  const shell = [ball([0, 0.32, -0.02], 0.2, [0.9, 0.55, 1.5]), ball([0, 0.31, 0.32], 0.1, [1, 0.8, 1.1])];
  const limbs = [];
  for (const n of legs) limbs.push(ball(P(`hip.${n}`), 0.04), limb(`hip.${n}`, `knee.${n}`, 0.035, 0.028), ball(P(`knee.${n}`), 0.03), limb(`knee.${n}`, `foot.${n}`, 0.028, 0.012));
  return {
    parts: [
      { mesh: k.autoWeights(k.Mesh.merge(...shell), skel, { only: ['body', 'head'] }), material: { name: 'bug shell', color: '#3d6b4a', roughness: 0.35, metallic: 0.1 } },
      { mesh: k.autoWeights(k.Mesh.merge(...limbs), skel, { blend: 0.02, exclude: ['head'] }), material: { name: 'bug legs', color: '#22302a', roughness: 0.5 } },
    ],
    skeleton: skel, clips: [],
  };
}

export async function addAnimLab(scene, kit) {
  const w = scene.world, q = new URLSearchParams(location.search);
  const ground = await scene.build((p, k) => ({ mesh: k.plane(60, 60, { segX: 4, segZ: 4 }), material: { name: 'lab floor', color: '#8d8a80', roughness: 0.9 } }));
  scene.add(ground);
  const grid = await scene.build((p, k) => ({ mesh: k.Mesh.merge(...Array.from({ length: 21 }, (_, i) => k.box(0.012, 0.002, 20).translate(-10 + i, 0.001, 0)), ...Array.from({ length: 21 }, (_, i) => k.box(20, 0.002, 0.012).translate(0, 0.001, -10 + i))), material: { name: 'lab grid', color: '#5d5a52', roughness: 0.9 } }));
  scene.add(grid);
  const fig = await scene.build(figure, { cloth: '#3e6a8a', hair: '#4a2f1d' });
  const fig2 = await scene.build(figure, { cloth: '#8a6a3e', hair: '#2a2a2a' });
  const fig3 = await scene.build(figure, { cloth: '#5a7a46', hair: '#7a4a1d' });
  const sys = (fn) => scene.system(fn, 10), lab = { sp: [0, 0], mf: [0, 0], bug: [0, 0] };
  scene.state.register('animlab', { save: () => JSON.parse(JSON.stringify(lab)), load: (d) => Object.assign(lab, JSON.parse(JSON.stringify(d))) });
  const walkSpeed = 1.3;

  const r = scene.add(fig, { position: [-14, 0, -6], name: 'review walker' });
  const R = scene.skeleton(r); R.play('walk');

  const slideA = scene.add(fig2, { position: [-10, 0, -4], name: 'slide walker' });
  const slideB = scene.add(fig, { position: [-7, 0, -4], name: 'locked walker' });
  for (const id of [slideA, slideB]) {
    const A = scene.skeleton(id); A.play('walk');
    const t = w.get(id, 'transform'), x0 = t.position[0];
    sys((world, dt) => { const z = t.position[2] + 0.8 * dt; t.position = [x0, 0, z > 4 ? -4 : z]; });
  }
  scene.skeleton(slideB).footLock('feet', { legs: [['thigh.L', 'shin.L', 'foot.L'], ['thigh.R', 'shin.R', 'foot.R']], release: 0.35 });

  const sp = scene.add(fig3, { position: [0, 0, 0], name: 'spring figure' });
  const SP = scene.skeleton(sp);
  SP.blend([['idle', 0], ['walk', walkSpeed], ['jog', 2.4]], { param: 'speed', value: 0 });
  SP.spring('hair', { joints: ['hair1', 'hair2', 'hair3'], frequency: 2.2, damping: 0.55, gravity: 3, limit: 55, colliders: [{ joint: 'head', radius: 0.13, offset: [0, 0.12, 0] }, { joint: 'chest', radius: 0.17 }] });
  SP.spring('ears', { chains: [['ear.L'], ['ear.R']], frequency: 4, damping: 0.35, limit: 35 });
  SP.spring('scarf', { joints: ['scarf1', 'scarf2'], frequency: 1.6, damping: 0.6, gravity: 4, limit: 70, colliders: [{ joint: 'chest', radius: 0.16 }] });
  SP.spring('bag', { joints: ['bag'], frequency: 1.4, damping: 0.4, gravity: 2, limit: 50, colliders: [{ joint: 'thigh.R', radius: 0.08, offset: [0, -0.15, 0] }, { joint: 'hips', radius: 0.14 }] });
  {
    const t = w.get(sp, 'transform');
    const plan = [[0, 0], [1.5, 0], [2, 2.4], [5, 2.4], [5.25, 0], [7, 0], [7.5, walkSpeed], [10, walkSpeed], [10.2, 0], [12, 0]];
    sys((world, dt) => {
      const time = lab.sp[0] = (lab.sp[0] + dt) % 12;
      let i = 0; while (i < plan.length - 2 && time > plan[i + 1][0]) i++;
      const [t0, v0] = plan[i], [t1, v1] = plan[i + 1], v = v0 + (v1 - v0) * Math.min(1, (time - t0) / Math.max(1e-6, t1 - t0));
      SP.params.speed = v;
      const ang = lab.sp[1] += (v / 3) * dt;
      t.position = [3 * Math.sin(ang) + 0, 0, 3 * Math.cos(ang) - 0];
      t.rotation = [0, ang * 180 / Math.PI + 90, 0];
    });
  }

  const mfig = scene.add(fig2, { position: [12, 0, 0], name: 'machine figure' });
  const MF = scene.skeleton(mfig), blendMode = q.get('blendmode') || 'inertialize';
  const tr = blendMode === 'fade' ? { fade: 0.3 } : { inertialize: 0.3 };
  MF.params.vx = 0; MF.params.vz = 0; MF.params.carry = 0;
  const move = MF.machine({ states: {
    idle: { clip: 'idle' },
    move: { blend2d: [['idle', 0, 0], ['walk', 0, walkSpeed], ['jog', 0, 2.4], ['back', 0, -0.9], ['strafe.L', 0.35, 0], ['strafe.R', -0.35, 0]], params: ['vx', 'vz'] },
  }, transitions: [
    { from: 'idle', to: 'move', when: (p) => Math.hypot(p.vx, p.vz) > 0.08, ...tr },
    { from: 'move', to: 'idle', when: (p) => Math.hypot(p.vx, p.vz) < 0.04, ...tr },
  ] });
  MF.layer('carry', { mask: { joints: ['chest'], exclude: ['neck', 'scarf1'] } });
  MF.machine({ layer: 'carry', states: { free: { stop: true }, carry: { clip: 'carry' } }, transitions: [
    { from: 'free', to: 'carry', when: (p) => p.carry > 0.5, fade: 0.35 }, { from: 'carry', to: 'free', when: (p) => p.carry < 0.5, fade: 0.35 },
  ] });
  MF.footLock('feet', { legs: [['thigh.L', 'shin.L', 'foot.L'], ['thigh.R', 'shin.R', 'foot.R']] });
  MF.machineMove = move;
  {
    const t = w.get(mfig, 'transform');
    const plan = [[0, 0, 0, 0], [2, 0, 0, 0], [2.01, 0, walkSpeed, 0], [5, 0, walkSpeed, 1], [5.01, 0, 2.4, 1], [7, 0, 2.4, 1], [7.01, 0.35, 0, 0], [9, 0.35, 0, 0], [9.01, 0, -0.9, 0], [11, 0, -0.9, 0], [11.01, 0, 0, 0], [13, 0, 0, 0]];
    sys((world, dt) => {
      const time = lab.mf[0] = (lab.mf[0] + dt) % 13;
      let i = 0; while (i < plan.length - 2 && time > plan[i + 1][0]) i++;
      const [, vx, vz, carry] = plan[i];
      const k = 1 - Math.exp(-dt / 0.25);
      MF.params.vx += (vx - MF.params.vx) * k; MF.params.vz += (vz - MF.params.vz) * k; MF.params.carry = carry;
      const p = t.position, home = Math.atan2(12 - p[0], -p[2]) - lab.mf[1], far = Math.hypot(p[0] - 12, p[2]) > 3;
      const yaw = lab.mf[1] += (far ? Math.sign(Math.sin(home)) * 0.5 : MF.params.vz > 0.5 ? 0.3 : 0) * dt;
      const f = [Math.sin(yaw), 0, Math.cos(yaw)], l = [Math.cos(yaw), 0, -Math.sin(yaw)], ux = MF.params.vx, uz = MF.params.vz;
      t.position = [p[0] + (f[0] * uz + l[0] * ux) * dt, 0, p[2] + (f[2] * uz + l[2] * ux) * dt];
      t.rotation = [0, yaw * 180 / Math.PI, 0];
    });
  }

  const sw = scene.add(fig3, { position: [12, 0, -8], name: 'switch figure' });
  const SW = scene.skeleton(sw); SW.play('idle');
  sys(() => {
    const ph = Math.floor((scene.engine.clock.now % 3) / 1.5), want = ph ? 'jog' : 'idle';
    if (SW.order[0].states.at(-1)?.clip?.name !== want) SW.play(want, tr);
  });

  const bugAsset = await scene.build(bug, {});
  const b = scene.add(bugAsset, { position: [0, 0, 14], name: 'gait bug' });
  const B = scene.skeleton(b);
  const L = ['L1', 'R2', 'L3'], Rr = ['R1', 'L2', 'R3'];
  B.gait('legs', { legs: [...L.map((n) => ({ chain: [`hip.${n}`, `knee.${n}`, `foot.${n}`], phase: 0 })), ...Rr.map((n) => ({ chain: [`hip.${n}`, `knee.${n}`, `foot.${n}`], phase: 0.5 }))],
    pelvis: 'body', stride: 0.42, duty: 0.55, stepHeight: 0.07, bob: 0.015, roll: 4, minCycle: 0.3, maxCycle: 0.9 });
  {
    const t = w.get(b, 'transform');
    sys((world, dt) => {
      const time = lab.bug[0] = (lab.bug[0] + dt) % 10;
      const v = time < 6 ? 0.55 : time < 6.4 ? 0.55 * (6.4 - time) / 0.4 : time > 9.6 ? 0.55 * (time - 9.6) / 0.4 : 0;
      const ang = lab.bug[1] += v / 2.2 * dt;
      t.position = [2.2 * Math.sin(ang), 0, 14 + 2.2 * Math.cos(ang) - 2.2];
      t.rotation = [0, ang * 180 / Math.PI + 90, 0];
    });
  }
  scene.player({ position: [0, 9], yaw: 0 });
}
