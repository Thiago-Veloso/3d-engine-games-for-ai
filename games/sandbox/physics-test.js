export async function addPhysicsTest(scene, kit, tex) {
  const ph = scene.physics, w = scene.world;
  const planks = { name: 'planks', texture: tex('planks'), scale: 1 };
  const crate = await scene.build((p, k) => ({ mesh: k.box(0.5, 0.5, 0.5, { radius: 0.02, base: true }), material: { name: 'crate small', texture: tex('planks', { plankCount: 2 }), scale: 0.5 }, collider: { type: 'box', size: [0.5, 0.5, 0.5], density: 400 } }));
  const ball = await scene.build((p, k) => ({ mesh: k.sphere(0.25, { widthSegments: 24, heightSegments: 16 }), material: { name: 'ball', color: '#c0392b', roughness: 0.4 }, collider: { type: 'sphere', radius: 0.25, density: 600 } }));

  for (let i = 0; i < 8; i++) scene.add(crate, { position: [24, i * 0.5, -6], rotation: [0, (i * 13) % 9 - 4, 0], name: 'stack ' + i, body: 'dynamic' });
  for (let r = 0; r < 5; r++) for (let k = 0; k < 5 - r; k++) scene.add(crate, { position: [27 + (k - (4 - r) / 2) * 0.52, r * 0.5, -6], name: `pyramid ${r} ${k}`, body: 'dynamic' });

  const ramp = await scene.build((p, k) => {
    const m = k.extrude([[0, 0], [4, 0], [0, 4 * Math.tan(25 * Math.PI / 180)]], 1.6).translate(0, 0, -0.8);
    return { mesh: m, material: planks, collider: { type: 'hull', mesh: m } };
  });
  scene.add(ramp, { position: [31, 0, -6], name: 'ramp' });
  const slope = (x) => (35 - x) * Math.tan(25 * Math.PI / 180);
  scene.add(ball, { position: [31.4, slope(31.4) + 0.27, -6.4], name: 'ramp ball', body: 'dynamic' });
  const block = (friction, color) => scene.build((p, k) => ({ mesh: k.box(0.4, 0.3, 0.4, { radius: 0.02, base: true }), material: { name: 'block ' + friction, color, roughness: 0.6 }, collider: { type: 'box', size: [0.4, 0.3, 0.4], friction } }));
  scene.add(await block(1, '#2f7d4f'), { position: [32, slope(32) + 0.01, -5.4], rotation: [0, 0, -25], name: 'sticky block', body: 'dynamic' });
  scene.add(await block(0.05, '#3a6fb0'), { position: [32, slope(32) + 0.01, -6.8], rotation: [0, 0, -25], name: 'slippery block', body: 'dynamic' });

  const frame = await scene.build((p, k) => ({
    parts: [{ mesh: k.box(0.2, 2.3, 0.2, { base: true }).translate(-0.6, 0, 0).merge(k.box(0.2, 2.3, 0.2, { base: true }).translate(0.6, 0, 0), k.box(1.4, 0.2, 0.2, { base: true }).translate(0, 2.1, 0)), material: { name: 'plaster', texture: tex('plaster'), scale: 2 } }],
    collider: [{ type: 'box', size: [0.2, 2.3, 0.2], center: [-0.6, 0, 0] }, { type: 'box', size: [0.2, 2.3, 0.2], center: [0.6, 0, 0] }, { type: 'box', size: [1.4, 0.2, 0.2], center: [0, 2.1, 0] }],
  }));
  scene.add(frame, { position: [24.65, 0, 2], name: 'door frame' });
  const door = await scene.build((p, k) => ({ mesh: k.box(0.94, 2.0, 0.06, { radius: 0.01, base: true }), material: planks, collider: { type: 'box', size: [0.94, 2.0, 0.06], density: 400 } }));
  const doorId = scene.add(door, { position: [24.65, 0.03, 2], name: 'door', body: { type: 'dynamic', angularDamping: 0.6 } });
  scene.physics.joint('hinge', { a: w.get(doorId, 'body'), anchor: [24.16, 1, 2], axis: [0, 1, 0], limits: [-110, 110], spring: { angle: 0, hertz: 0.5, damping: 0.4 } });

  const stairs = await scene.build((p, k) => {
    const parts = [], cols = [];
    for (let i = 0; i < 8; i++) { parts.push(k.box(2, 0.18 * (i + 1), 0.3, { base: true }).translate(0, 0, 0.15 + i * 0.3)); cols.push({ type: 'box', size: [2, 0.18 * (i + 1), 0.3], center: [0, 0, 0.15 + i * 0.3], name: 'step ' + (i + 1), surface: 'wood' }); }
    parts.push(k.box(2, 1.44, 2, { base: true }).translate(0, 0, 3.4)); cols.push({ type: 'box', size: [2, 1.44, 2], center: [0, 0, 3.4], name: 'landing', surface: 'wood' });
    const run = 1.44 / Math.tan(30 * Math.PI / 180), down = k.extrude([[0, 0], [run, 0], [0, 1.44]], 2).rotate(0, -90, 0).translate(1, 0, 4.4);
    cols.push({ type: 'hull', mesh: down, name: 'ramp down', surface: 'wood' });
    return { parts: [{ mesh: parts[0].merge(...parts.slice(1)), material: planks }, { mesh: down, material: planks }], collider: cols };
  });
  scene.add(stairs, { position: [31, 0, 0], name: 'stairs' });
  let landed = 0;
  const trigger = ph.collider({ type: 'box', size: [2, 2, 2], trigger: true, name: 'landing trigger', onEnter: (other) => { if (other.character) landed++; } }, { position: [31, 2.45, 3.4] });

  const walker = await scene.asset('media/walker.glb');
  const walkers = [];
  const addWalker = (name, pos, yaw, turnAt) => {
    const lineX = pos[0];
    const id = scene.add(walker, { position: pos, rotation: [0, yaw, 0], name });
    const anim = scene.skeleton(id), t = w.get(id, 'transform');
    const ctrl = ph.character({ position: pos, radius: 0.28, height: 1.72, stepHeight: 0.3, entity: id, name, mass: 70 });
    anim.lod = false; anim.rootMotion = true; anim.play('walk');
    anim.ground('feet', { legs: [['thigh.L', 'shin.L', 'foot.L'], ['thigh.R', 'shin.R', 'foot.R']], pelvis: 'hips', maxDrop: 0.25 });
    const st = { id, anim, ctrl, vy: 0, dt: 1 / 60, turning: 0, turns: 0, max: -Infinity, airborne: 0 };
    anim.onRootMotion = (d) => {
      st.vy = ctrl.grounded ? 0 : st.vy - 9.81 * st.dt;
      const k = st.turning ? 0 : 1, dx = (lineX - ctrl.position[0]) * 0.05;
      const r = ctrl.move([dx * k, st.vy * st.dt, d[2] * k], st.dt);
      if (!r.grounded) st.airborne += st.dt;
      st.max = Math.max(st.max, ctrl.position[1]);
      return false;
    };
    scene.system((world, dt) => {
      st.dt = dt;
      const z = ctrl.position[2], fwd = Math.cos(t.rotation[1] * Math.PI / 180);
      if (!st.turning && ((z > turnAt[1] && fwd > 0) || (z < turnAt[0] && fwd < 0))) { st.turning = 180; anim.play('idle', { fade: 0.3 }); }
      if (st.turning) {
        const a = Math.min(st.turning, 150 * dt); st.turning -= a; t.rotation = [0, t.rotation[1] + a, 0];
        if (!st.turning) { st.turns++; anim.play('walk', { fade: 0.3 }); }
      }
    }, 45);
    walkers.push(st);
    return st;
  };
  addWalker('door walker', [24.65, 0, 5], 180, [-1.5, 5]);
  addWalker('stairs walker', [31, 0, -1.2], 0, [-1.2, 8.6]);

  const plat = await scene.build((p, k) => ({ mesh: k.box(1.6, 0.2, 1.6, { radius: 0.02, base: true }), material: { name: 'metal', texture: tex('metal', { rustAmount: 0.3 }), scale: 1 }, collider: { type: 'box', size: [1.6, 0.2, 1.6] } }));
  const platId = scene.add(plat, { position: [35.5, 0.6, -1], name: 'platform', body: 'kinematic' });
  scene.animate(platId, { 'transform.position': [[0, [35.5, 0.6, -1]], [2, [38, 0.6, -1]], [4, [35.5, 0.6, -1]]] }, { loop: true, ease: 'inOut' });
  scene.add(crate, { position: [35.5, 0.81, -1], name: 'riding crate', body: 'dynamic' });

  const gallows = await scene.build((p, k) => ({ mesh: k.box(0.15, 3.4, 0.15, { base: true }).merge(k.box(1.6, 0.15, 0.15, { base: true }).translate(0.72, 3.25, 0)), material: { name: 'bark', texture: tex('bark'), scale: 1 }, collider: { type: 'box', size: [0.15, 3.4, 0.15] } }));
  scene.add(gallows, { position: [35.3, 0, 4], name: 'gallows' });
  const bob = scene.add(ball, { position: [37.3, 2.5, 4], name: 'pendulum', body: 'dynamic' });
  ph.joint('distance', { a: w.get(bob, 'body'), anchor: [37.3, 2.5, 4], anchorB: [36.5, 3.32, 4] });

  const ghost = await scene.build((p, k) => ({ mesh: k.box(0.5, 0.5, 0.5, { radius: 0.03, base: true }), material: { name: 'ghost', color: '#8e7cc3', roughness: 0.5 }, collider: { type: 'box', size: [0.5, 0.5, 0.5], layer: 'ghost', mask: ['default', 'character'] } }));
  scene.add(ghost, { position: [37.5, 1.2, 8], name: 'ghost A', body: 'dynamic' });
  scene.add(ghost, { position: [37.6, 2.2, 8.1], rotation: [0, 30, 0], name: 'ghost B', body: 'dynamic' });

  const wa = scene.add(crate, { position: [34, 1.5, 9.5], rotation: [0, 0, 25], name: 'welded A', body: 'dynamic' });
  const wb = scene.add(crate, { position: [34 + 0.5 * Math.cos(25 * Math.PI / 180), 1.5 + 0.5 * Math.sin(25 * Math.PI / 180), 9.5], rotation: [0, 0, 25], name: 'welded B', body: 'dynamic' });
  ph.joint('fixed', { a: w.get(wa, 'body'), b: w.get(wb, 'body'), anchor: [34.23, 1.85, 9.5] });

  const bowl = await scene.build((p, k) => {
    const prof = []; for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI * 0.42; prof.push([0.02 + 1.6 * Math.sin(a), 1.6 * (1 - Math.cos(a))]); }
    const m = k.lathe(prof, { segments: 32 });
    return { mesh: m, material: { name: 'bowl metal', texture: tex('metal', { rustAmount: 0.3 }), scale: 1, doubleSided: true }, collider: { type: 'mesh', mesh: m } };
  });
  scene.add(bowl, { position: [26, 0.02, 9], name: 'bowl' });
  for (let i = 0; i < 4; i++) scene.add(ball, { position: [25.2 + i * 0.5, 1.6 + i * 0.6, 8.6 + (i % 2) * 0.6], name: 'bowl ball ' + i, body: 'dynamic' });
  const rng = kit.noise.rng(11);
  for (let i = 0; i < 4; i++) {
    const rock = await scene.build((p, k) => { const m = k.icosphere(0.35, 1).noiseDisplace({ amount: 0.12, frequency: 1.4, seed: p.seed }).computeNormals({ flat: true }); return { mesh: m, material: { name: 'rock', texture: tex('rock'), scale: 1.5, triplanar: true }, collider: { type: 'hull', mesh: m } }; }, { seed: i + 1 });
    const id = scene.add(rock, { position: [29 + i * 0.7, 1 + i * 0.4, 9 + rng.range(-0.3, 0.3)], rotation: [rng.range(0, 90), rng.range(0, 360), 0], name: 'rock ' + i, body: 'dynamic' });
    w.get(id, 'body').setVelocity([-1.5, 0, rng.range(-0.5, 0.5)], [rng.range(-3, 3), 0, rng.range(-3, 3)]);
  }

  const n = Number(new URLSearchParams(location.search).get('bodies') || 0);
  for (let i = 0; i < n; i++) {
    const asset = i % 3 === 0 ? ball : crate;
    scene.add(asset, { position: [24 + rng() * 14, 3 + rng() * 8, -8 + rng() * 6], rotation: [rng() * 90, rng() * 360, 0], name: 'rain ' + i, body: 'dynamic' });
  }
  return { trigger, walkers, landed: () => landed };
}
