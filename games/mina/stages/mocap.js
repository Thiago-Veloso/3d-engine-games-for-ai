import { lightClearing } from '../lighting/daylight.js';
import { parseBVH, bvhFrame } from '../animation/mocap/bvh.js';
import { mocapClip, mocapData, mocapSample, mocapSourceFrame } from '../animation/mocap/library.js';
import { SOURCE_FLOOR_ANKLE } from '../animation/mocap/retarget.js';

export const MOCAP_VIEW = { source: [-0.9, 0, 0], cam: { position: [3.4, 1.1, 3.4], target: [-0.45, 0.7, 0], fov: 34 } };

const qFromTo = (a, b) => {
  const la = Math.hypot(...a) || 1, lb = Math.hypot(...b) || 1, u = a.map((v) => v / la), w = b.map((v) => v / lb);
  const d = u[0] * w[0] + u[1] * w[1] + u[2] * w[2], c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  if (d < -0.9999) return [1, 0, 0, 0];
  const l = Math.hypot(c[0], c[1], c[2], 1 + d);
  return [c[0] / l, c[1] / l, c[2] / l, (1 + d) / l];
};

export async function mocapStage(scene, kit, name, query) {
  scene.controller('none');
  lightClearing(scene);
  const ground = await scene.build((p, k) => ({ mesh: k.plane(40, 40, { segX: 4, segZ: 4 }), material: { name: 'mocap floor', color: '#6f9a45', roughness: 0.95 } }));
  scene.add(ground, { collider: false });
  const grid = await scene.build((p, k) => ({ mesh: k.Mesh.merge(...Array.from({ length: 21 }, (_, i) => k.box(0.012, 0.004, 20).translate(-5 + i * 0.5, 0.002, 0)), ...Array.from({ length: 41 }, (_, i) => k.box(10, 0.004, 0.012).translate(0, 0.002, -10 + i * 0.5))), material: { name: 'mocap grid', color: '#4f7232', roughness: 1 } }));
  scene.add(grid, { collider: false });
  const travel = query.get('travel') === '1';
  const data = mocapData(name), rate = +(query.get('rate') || 1), src = query.get('src') ? query.get('src').split(',').map(Number) : [MOCAP_VIEW.source[0], MOCAP_VIEW.source[2]];
  const id = scene.add(await scene.asset('player', {}), { position: [0, 0, 0], rotation: [0, 0, 0], static: false, collider: false });
  const anim = scene.skeleton(id);
  anim.lod = false;
  anim.addClips(mocapClip(name, { loop: true, rate }));
  anim.play(name, { fade: 0 });
  const cam = MOCAP_VIEW.cam;
  scene.camera({ position: query.get('cam') ? query.get('cam').split(',').map(Number) : cam.position, target: query.get('look') ? query.get('look').split(',').map(Number) : cam.target, fov: cam.fov });

  const text = await (await fetch(`/games/mina/media/mocap/${data.source}.bvh`)).text();
  const bvh = parseBVH(text);
  const ball = await scene.build((p, k) => ({ mesh: k.sphere(0.022, { segments: 8 }), material: { name: 'mocap joint', color: '#f2e6c8', roughness: 0.6 } }));
  const stick = await scene.build((p, k) => ({ mesh: k.cylinder(0.012, 1, { segments: 6 }).translate(0, 0.5, 0), material: { name: 'mocap bone', color: '#d9cba8', roughness: 0.6 } }));
  const balls = bvh.joints.map(() => scene.add(ball, { position: [0, -10, 0], static: false, collider: false }));
  const bones = bvh.joints.map(() => scene.add(stick, { position: [0, -10, 0], rotation: [0, 0, 0, 1], scale: [1, 0.001, 1], static: false, collider: false }));
  const c = Math.cos(-data.heading0), s = Math.sin(-data.heading0), o = data.origin, k = data.k;
  const place = (p, shift) => {
    const dx = p[0] - o[0], dz = p[2] - o[2];
    let x = (c * dx + s * dz) * k, z = (-s * dx + c * dz) * k;
    if (data.mirrored) x = -x;
    return [x + src[0] + shift[0], 0.09 + (p[1] - SOURCE_FLOOR_ANKLE) * k, z + src[1] + shift[1]];
  };
  scene.system((w, dt, time) => {
    const st = anim.playing().base?.states?.[0], total = (st ? st.time : time) * rate, ct = total % data.duration;
    const tr = mocapSample(name, 'travel', ct), laps = data.loop ? data.speed * data.duration * Math.floor(total / data.duration) : 0;
    const shift = travel ? [0, laps] : [-tr[0], -tr[1]];
    const ent = w.get(id, 'transform');
    if (travel) { ent.position[0] = data.loop ? 0 : tr[0]; ent.position[2] = data.loop ? data.speed * total : tr[1]; }
    const u = data.srcAt ? mocapSourceFrame(name, ct / data.duration) : (data.reverse ? data.duration - ct : ct) * data.rate / bvh.frameTime + data.frames[0];
    const f = Math.min(bvh.frames - 1, Math.round(u));
    const { world } = bvhFrame(bvh, f);
    if (data.srcAt) { const h = place(world[0].p, [0, 0]), c = mocapSample(name, 'hips', ct), lap = travel ? [ent.position[0], ent.position[2]] : [0, 0]; shift[0] = c[0] + lap[0] - (h[0] - src[0]); shift[1] = c[2] + lap[1] - (h[2] - src[1]); }
    const pts = world.map((j) => place(j.p, shift));
    bvh.joints.forEach((j, i) => {
      const b = w.get(balls[i], 'transform'); b.position[0] = pts[i][0]; b.position[1] = pts[i][1]; b.position[2] = pts[i][2];
      const bone = w.get(bones[i], 'transform');
      if (j.parent < 0) { bone.scale = [1, 0.001, 1]; return; }
      const a = pts[j.parent], d = [pts[i][0] - a[0], pts[i][1] - a[1], pts[i][2] - a[2]], L = Math.hypot(...d);
      bone.position[0] = a[0]; bone.position[1] = a[1]; bone.position[2] = a[2];
      bone.rotation = qFromTo([0, 1, 0], L > 1e-5 ? d : [0, 1, 0]);
      bone.scale = [1, Math.max(0.001, L), 1];
    });
  });
  return id;
}

export const TURN_SCRIPT = [[0.5, 45], [13 / 6, -45], [4, 135], [20 / 3, -45], [55 / 6, -90], [65 / 6, 0]];
export const TURN_WALK = 38 / 3;
export const QUICK_SCRIPT = [[0.6, 'face', 180], [1.7, 'face', 90], [2.6, 'face', -90], [3.6, 'go', 0, 2.6], [5.4, 'go', 2.2, 0.4], [7.0, 'go', -0.6, -3.2], [9.4, 'face', 0], [10.4, 'go', 0.3, 2.4]];
export const TURN_BACK = -150;

export const PLAY_SPOTS = { pine: [-3.2, 3.4], rock: [3.2, 3.4], stump: [0, -3.2], tall: [3.2, -1.2] };

export async function mocapPlay(scene, kit, query) {
  const { animatePlayer } = await import('../animation/player-motion.js');
  const { gearUp, strikePlan } = await import('../animation/player-actions.js');
  scene.controller('none');
  lightClearing(scene);
  const ground = await scene.build((p, k) => ({ mesh: k.plane(60, 60, { segX: 4, segZ: 4 }), material: { name: 'play floor', color: '#6f9a45', roughness: 0.95 } }));
  scene.add(ground, { collider: { type: 'box', size: [60, 0.2, 60], offset: [0, -0.1, 0] } });
  const S = PLAY_SPOTS;
  const R = {};
  const { placeChoppable, choppingSystem, chopTree } = await import('../play/chopping.js');
  const { makeWorker } = await import('../play/work.js');
  const tree = await placeChoppable(scene, kit, { position: [S.pine[0], 0, S.pine[1]], yaw: 20, params: { seed: 361, height: 6.5 } });
  choppingSystem(scene, [tree]);
  R.pine = tree.skirt.R; R.pineId = tree.id; R.tree = tree;
  for (const [key, name, params] of [['rock', 'ore-rock', { seed: 2, ore: 'copper', size: 0.8 }], ['tall', 'ore-rock', { seed: 4, size: 1.3 }]]) {
    const a = await scene.asset(name, params), b = a.bounds;
    R[key] = key === 'pine' ? 0.75 : Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) / 2;
    R[key + 'Id'] = scene.add(a, { position: [S[key][0], 0, S[key][1]] });
  }
  const { SEAT } = await import('../assets/stump.js');
  const stump = await scene.asset('stump', { seed: 5, radius: SEAT.radius, height: SEAT.top + SEAT.sink });
  R.stumpId = scene.add(stump, { position: [S.stump[0], -SEAT.sink, S.stump[1]] });
  const id = scene.add(await scene.asset('player', {}), { position: [0, 0, 0], rotation: [0, 0, 0], static: false, collider: false });
  const motion = animatePlayer(scene, id, {});
  const gear = motion.gear = await gearUp(scene, id, motion);
  const { WALK, pace, limitSpeed } = await import('../play/walk.js');
  const w = motion.walker = { path: null, at: 0, wait: 0, face: null, task: null, vx: 0, vz: 0, yaw: 0 };
  const tr = scene.world.get(id, 'transform');
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const damp = (r, dt) => 1 - Math.exp(-r * dt);
  const steer = (dt) => {
    let wx = 0, wz = 0;
    if (w.wait > 0) w.wait -= dt;
    else if (w.path) {
      const p = tr.position;
      while (w.at < w.path.length - 1 && Math.hypot(w.path[w.at][0] - p[0], w.path[w.at][2] - p[2]) < WALK.corner) w.at++;
      const c = w.path[w.at];
      let left = Math.hypot(c[0] - p[0], c[2] - p[2]);
      for (let i = w.at; i < w.path.length - 1; i++) left += Math.hypot(w.path[i + 1][0] - w.path[i][0], w.path[i + 1][2] - w.path[i][2]);
      if (left < WALK.arrive || (w.task && !w.task.seat && left < 0.3 && Math.hypot(w.vx, w.vz) < 0.35)) w.path = null;
      else {
        const v = pace(w, left), d = Math.hypot(c[0] - p[0], c[2] - p[2]) || 1;
        wx = (c[0] - p[0]) / d * v; wz = (c[2] - p[2]) / d * v;
      }
    }
    const slowing = (wx || wz) && Math.hypot(wx, wz) < Math.hypot(w.vx, w.vz);
    const k = damp(wx || wz ? WALK.accelerate * (slowing ? WALK.brakeFollow : 1) : WALK.accelerate * (w.task ? 4 : 1.6), dt);
    const before = Math.hypot(w.vx, w.vz);
    w.vx += (wx - w.vx) * k; w.vz += (wz - w.vz) * k;
    limitSpeed(w, before, dt, !!(wx || wz));
    tr.position[0] += w.vx * dt; tr.position[2] += w.vz * dt;
    const sp = Math.hypot(w.vx, w.vz);
    w.went = (w.went || 0) + sp * dt;
    if (sp > 0.15) w.yaw += wrap(Math.atan2(w.vx, w.vz) - w.yaw) * damp(WALK.turn, dt);
    else if (w.face != null && motion.steerFace()) w.yaw += wrap(w.face - w.yaw) * damp(WALK.turn * (w.task ? 1.4 : 0.7), dt);
  };
  scene.system((world, dt) => {
    if (dt <= 0) return;
    motion.beforeSteer(dt);
    const dr = motion.drift(); tr.position[0] += dr[0]; tr.position[2] += dr[2];
    const n = Math.max(1, Math.ceil(dt / WALK.step - 1e-6));
    for (let i = 0; i < n; i++) steer(dt / n);
    tr.rotation[1] = w.yaw * 180 / Math.PI;
    if (w.task && !w.path && Math.hypot(w.vx, w.vz) < 0.5 && (w.face == null || motion.ready(w.face))) {
      const t = w.task; w.task = null;
      if (t.arrive) arrive(true); else if (t.seat) motion.sit(t.seat); else gear.swing(t.tool, null, t.style, t.point);
    }
  }, 10);
  let arriving = null;
  const arrive = (ok) => { const r = arriving; arriving = null; r?.(ok); };
  const goSpot = (spot, face) => new Promise((res) => { arrive(false); const p = tr.position; w.path = [[p[0], 0, p[2]], [spot[0], 0, spot[2]]]; w.at = 1; w.went = 0; w.long = false; w.face = face; arriving = res; w.task = { arrive: true }; });
  motion.tree = tree;
  const worker = motion.worker = makeWorker(scene, { gear, go: goSpot, here: () => tr.position });
  const { strikePlan: plan } = await import('../animation/player-actions.js');
  motion.workOn = (kind) => {
    worker.cancel(); arrive(false);
    if (kind === 'pine') return worker.start({ entity: tree.id, at: tree.position, tool: 'axe', style: 'side', tree, alive: () => tree.state === 'standing', hit: (from) => chopTree(scene, tree, clock, from),
      plan: (from) => { const d = Math.hypot(from[0] - tree.position[0], from[2] - tree.position[2]) || 1; return plan(scene, { entity: tree.id, at: tree.position, from: [tree.position[0] + (from[0] - tree.position[0]) / d * 2, 0, tree.position[2] + (from[2] - tree.position[2]) / d * 2], kind: 'axe', style: 'side' }); } });
    const key = kind === 'tall' ? 'tall' : 'rock', at = [S[key][0], 0, S[key][1]], hits = { n: 0 };
    return worker.start({ entity: R[key + 'Id'], at, tool: 'pickaxe', style: key === 'tall' ? 'high' : 'down', alive: () => hits.n < 4, hit: () => { hits.n++; }, plan: (from) => plan(scene, { entity: R[key + 'Id'], at, from, kind: 'pickaxe', style: key === 'tall' ? 'high' : 'down' }) });
  };
  const go = (to, opts = {}) => { const p = tr.position; w.path = [[p[0], 0, p[2]], ...(opts.via || []).map((q) => [q[0], 0, q[1]]), [to[0], 0, to[1]]]; w.at = 1; w.went = 0; w.long = !!opts.long; w.face = opts.face ?? null; w.task = opts.task || null; };
  const toward = (from, at) => Math.atan2(at[0] - from[0], at[1] - from[1]);
  const strikeAt = (key, tool, style) => {
    const at = [S[key][0], 0, S[key][1]], plan = strikePlan(scene, { entity: R[key + 'Id'], at, from: [0, 0, 0], kind: tool, style });
    w.point = plan.point;
    go([plan.spot[0], plan.spot[2]], { face: plan.face, task: { tool, style, point: plan.point } });
  };
  const approach = (spot, r, from) => { const d = [from[0] - spot[0], from[1] - spot[1]], l = Math.hypot(...d); return [spot[0] + d[0] / l * r, spot[1] + d[1] / l * r]; };
  const script = {
    walk: [[0.5, () => go([0, 9], { long: true })], [6.5, () => go([0, 2.5])]],
    stroll: [[0.5, () => go([0, 5])], [5.5, () => go([0, 7.2])], [8.5, () => go([0, 2])]],
    jog: [[0.5, () => go([0, 14], { long: true })]],
    jogwalk: [[0.5, () => go([0, 16], { long: true })], [2.4, () => { const p = tr.position; go([p[0], p[2] + 3.5]); }]],
    turn: TURN_SCRIPT.map(([t, a]) => [t, () => { w.face = a * Math.PI / 180; }]).concat([[TURN_WALK, () => go([3 * Math.sin(TURN_BACK * Math.PI / 180), 3 * Math.cos(TURN_BACK * Math.PI / 180)])]]),
    quick: QUICK_SCRIPT.map(([t, k, a, b]) => [t, k === 'face' ? () => { w.face = a * Math.PI / 180; } : () => { const p = tr.position; go([p[0] + a, p[2] + b]); }]),
    chop: [[0.5, () => motion.workOn('pine')]],
    mine: [[0.5, () => motion.workOn('rock')]],
    high: [[0.5, () => strikeAt('tall', 'pickaxe', 'high')], [6.2, () => { w.task = { tool: 'pickaxe', style: 'high', point: w.point }; }]],
    sit: [[0.5, () => { const hit = scene.physics.raycast([S.stump[0], 2, S.stump[1]], [0, -1, 0], 3, { triggers: false, filter: (c) => c.entity === R.stumpId }), seat = [S.stump[0], hit ? hit.point[1] : 0.28, S.stump[1]], plan = motion.seatPlan(seat, toward(S.stump, [0, 0]), { entity: R.stumpId, radius: 0.19, base: 1.7 }); motion.holdSeat(plan); go([plan.approach[0], plan.approach[2]], { face: plan.face, task: { seat: plan } }); }], [+(query.get('seated') || 6.5), () => { w.wait = motion.stand(); go([1.2, -1.6]); }]],
  }[query.get('script') || 'walk'] || [];
  if (query.get('ref')) await seatReference(scene, motion, id, query.get('ref').split(',').map(Number));
  if (query.get('tref')) await turnReference(scene, motion, id, query.get('tref').split(',').map(Number));
  if (query.get('sref')) { motion.refSwing = query.get('script') === 'mine' ? 'pick' : 'axe'; await swingReference(scene, motion, id, query.get('sref').split(',').map(Number), query); }
  let clock = 0;
  scene.system((world, dt) => { clock += dt; while (script.length && clock >= script[0][0]) script.shift()[1](); }, 5);
  const fixed = query.get('cam'), follow = !fixed, off = (query.get('off') || '3.2,1.2,1.6').split(',').map(Number), lookH = +(query.get('lookh') || 0.8);
  const fov = +(query.get('fov') || 34);
  scene.camera(fixed ? { position: fixed.split(',').map(Number), target: query.get('look').split(',').map(Number), fov } : { position: off, target: [0, lookH, 0], fov });
  const look = [0, lookH, 0];
  scene.system((world, dt) => {
    if (!follow) return;
    const p = tr.position, k = dt > 0 ? damp(6, dt) : 1;
    look[0] += (p[0] - look[0]) * k; look[2] += (p[2] - look[2]) * k;
    scene.engine.camera.position = [look[0] + off[0], lookH + off[1], look[2] + off[2]];
    scene.engine.camera.lookAt(look);
  }, 60);
  return id;
}

export async function seatReference(scene, motion, id, off) {
  const anim = scene.skeleton(id), clips = ['sit', 'seated', 'rise'], data = mocapData('sit');
  const bvh = parseBVH(await (await fetch(`/games/mina/media/mocap/${data.source}.bvh`)).text());
  const ball = await scene.build((p, k) => ({ mesh: k.sphere(0.03, { segments: 8 }), material: { name: 'reference joint', color: '#1d6fd1', roughness: 0.6 } }));
  const stick = await scene.build((p, k) => ({ mesh: k.cylinder(0.02, 1, { segments: 6 }).translate(0, 0.5, 0), material: { name: 'reference bone', color: '#2a8de0', roughness: 0.6 } }));
  const balls = bvh.joints.map(() => scene.add(ball, { position: [0, -10, 0], static: false, collider: false }));
  const bones = bvh.joints.map(() => scene.add(stick, { position: [0, -10, 0], rotation: [0, 0, 0, 1], scale: [1, 0.001, 1], static: false, collider: false }));
  const hide = () => { for (const b of [...balls, ...bones]) scene.world.get(b, 'transform').position[1] = -10; };
  scene.system((w) => {
    const S = anim.layer('base').states.filter((x) => clips.includes(x.clip?.name)).sort((a, b) => b.weight - a.weight)[0], seat = motion.state.seat;
    if (!S || !seat) return hide();
    const d = mocapData(S.clip.name), t = d.loop ? ((S.time % d.duration) + d.duration) % d.duration : Math.min(d.duration, S.time);
    const f = Math.min(bvh.frames - 1, Math.max(0, Math.round(mocapSourceFrame(S.clip.name, t / d.duration))));
    const { world } = bvhFrame(bvh, f), c = Math.cos(-d.heading0), sn = Math.sin(-d.heading0), o = d.origin, k = d.k, F = seat.F, cf = Math.cos(F), sf = Math.sin(F);
    const hc = mocapSample(S.clip.name, 'hips', t), h0 = world[0].p, hx = (c * (h0[0] - o[0]) + sn * (h0[2] - o[2])) * k, hz = (-sn * (h0[0] - o[0]) + c * (h0[2] - o[2])) * k;
    const pts = world.map((j) => {
      const x = (c * (j.p[0] - o[0]) + sn * (j.p[2] - o[2])) * k - hx + hc[0], z = (-sn * (j.p[0] - o[0]) + c * (j.p[2] - o[2])) * k - hz + hc[2];
      const rx = cf * x + sf * z, rz = -sf * x + cf * z, a = seat.A;
      return [a[0] + rx + off[0], 0.09 + (j.p[1] - SOURCE_FLOOR_ANKLE) * k, a[2] + rz + off[1]];
    });
    bvh.joints.forEach((j, i) => {
      const b = w.get(balls[i], 'transform'); b.position[0] = pts[i][0]; b.position[1] = pts[i][1]; b.position[2] = pts[i][2];
      const bone = w.get(bones[i], 'transform');
      if (j.parent < 0) { bone.scale = [1, 0.001, 1]; return; }
      const a = pts[j.parent], v = [pts[i][0] - a[0], pts[i][1] - a[1], pts[i][2] - a[2]], L = Math.hypot(...v);
      bone.position[0] = a[0]; bone.position[1] = a[1]; bone.position[2] = a[2];
      bone.rotation = qFromTo([0, 1, 0], L > 1e-5 ? v : [0, 1, 0]);
      bone.scale = [1, Math.max(0.001, L), 1];
    });
  }, 70);
}

export async function turnReference(scene, motion, id, off) {
  const anim = scene.skeleton(id), clips = ['turnL', 'turnR', 'turn180L', 'turn180R'], bvhs = {};
  for (const c of clips) bvhs[c] = parseBVH(await (await fetch(`/games/mina/media/mocap/${mocapData(c).source}.bvh`)).text());
  const joints = bvhs.turnL.joints;
  const ball = await scene.build((p, k) => ({ mesh: k.sphere(0.03, { segments: 8 }), material: { name: 'reference joint', color: '#1d6fd1', roughness: 0.6 } }));
  const stick = await scene.build((p, k) => ({ mesh: k.cylinder(0.02, 1, { segments: 6 }).translate(0, 0.5, 0), material: { name: 'reference bone', color: '#2a8de0', roughness: 0.6 } }));
  const balls = joints.map(() => scene.add(ball, { position: [0, -10, 0], static: false, collider: false }));
  const bones = joints.map(() => scene.add(stick, { position: [0, -10, 0], rotation: [0, 0, 0, 1], scale: [1, 0.001, 1], static: false, collider: false }));
  const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]; };
  let held = null;
  scene.system((w) => {
    const T = motion.state.mode === 'turn' ? motion.state.turn : null, S = T && anim.layer('base').states.find((x) => x.clip?.name === T.clip && x.target > 0);
    if (S) held = { T, t: Math.min(mocapData(T.clip).duration, S.time) };
    else if (held && held.t < mocapData(held.T.clip).duration) held.t = mocapData(held.T.clip).duration;
    if (motion.state.seat) held = null;
    if (!held) { for (const b of [...balls, ...bones]) w.get(b, 'transform').position[1] = -10; return; }
    const { T: R, t } = held, d = mocapData(R.clip), bvh = bvhs[R.clip];
    const f = Math.min(bvh.frames - 1, Math.max(0, Math.round(mocapSourceFrame(R.clip, t / d.duration))));
    const { world } = bvhFrame(bvh, f), c = Math.cos(-d.heading0), s = Math.sin(-d.heading0), o = d.origin, k = d.k;
    const pts = world.map((j) => {
      let x = (c * (j.p[0] - o[0]) + s * (j.p[2] - o[2])) * k; const z = (-s * (j.p[0] - o[0]) + c * (j.p[2] - o[2])) * k;
      if (d.mirrored) x = -x;
      const v = rotY([x, 0, z], R.from);
      return [R.O[0] + off[0] + v[0], 0.09 + (j.p[1] - SOURCE_FLOOR_ANKLE) * k, R.O[2] + off[1] + v[2]];
    });
    joints.forEach((j, i) => {
      const b = w.get(balls[i], 'transform'); b.position[0] = pts[i][0]; b.position[1] = pts[i][1]; b.position[2] = pts[i][2];
      const bone = w.get(bones[i], 'transform');
      if (j.parent < 0) { bone.scale = [1, 0.001, 1]; return; }
      const a = pts[j.parent], v = [pts[i][0] - a[0], pts[i][1] - a[1], pts[i][2] - a[2]], L = Math.hypot(...v);
      bone.position[0] = a[0]; bone.position[1] = a[1]; bone.position[2] = a[2];
      bone.rotation = qFromTo([0, 1, 0], L > 1e-5 ? v : [0, 1, 0]);
      bone.scale = [1, Math.max(0.001, L), 1];
    });
  }, 70);
}

export async function swingReference(scene, motion, id, off, query = new URLSearchParams()) {
  const { SWING, PICK, swingTimes } = await import('../animation/player-actions.js');
  const cfg = query.get('sref') && motion.refSwing === 'pick' ? PICK : SWING;
  const anim = scene.skeleton(id), d = mocapData(cfg.clip), T = swingTimes(cfg);
  const bvh = parseBVH(await (await fetch(`/games/mina/media/mocap/${d.source}.bvh`)).text());
  const ball = await scene.build((p, k) => ({ mesh: k.sphere(0.03, { segments: 8 }), material: { name: 'reference joint', color: '#1d6fd1', roughness: 0.6 } }));
  const stick = await scene.build((p, k) => ({ mesh: k.cylinder(0.02, 1, { segments: 6 }).translate(0, 0.5, 0), material: { name: 'reference bone', color: '#2a8de0', roughness: 0.6 } }));
  const balls = bvh.joints.map(() => scene.add(ball, { position: [0, -10, 0], static: false, collider: false }));
  const bones = bvh.joints.map(() => scene.add(stick, { position: [0, -10, 0], rotation: [0, 0, 0, 1], scale: [1, 0.001, 1], static: false, collider: false }));
  const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]; };
  let last = 0;
  scene.system((w) => {
    const S = anim.layer('strike').states.find((x) => x.clip?.name === cfg.as && x.target > 0);
    if (S) last = Math.min(T.capture, S.time) * cfg.speed;
    if (!motion.gear?.state?.held) { for (const b of [...balls, ...bones]) w.get(b, 'transform').position[1] = -10; return; }
    const f = Math.min(bvh.frames - 1, Math.max(0, Math.round(mocapSourceFrame(cfg.clip, last / d.duration))));
    const { world } = bvhFrame(bvh, f), c = Math.cos(-d.heading0), sn = Math.sin(-d.heading0), o = d.origin, k = d.k, yaw = motion.state.vis, P = w.get(id, 'transform').position, O = rotY([off[0], 0, off[1]], yaw);
    const pts = world.map((j) => { const v = rotY([(c * (j.p[0] - o[0]) + sn * (j.p[2] - o[2])) * k, 0, (-sn * (j.p[0] - o[0]) + c * (j.p[2] - o[2])) * k], yaw); return [P[0] + O[0] + v[0], P[1] + 0.09 + (j.p[1] - SOURCE_FLOOR_ANKLE) * k, P[2] + O[2] + v[2]]; });
    bvh.joints.forEach((j, i) => {
      const b = w.get(balls[i], 'transform'); b.position[0] = pts[i][0]; b.position[1] = pts[i][1]; b.position[2] = pts[i][2];
      const bone = w.get(bones[i], 'transform');
      if (j.parent < 0) { bone.scale = [1, 0.001, 1]; return; }
      const a = pts[j.parent], v = [pts[i][0] - a[0], pts[i][1] - a[1], pts[i][2] - a[2]], L = Math.hypot(...v);
      bone.position[0] = a[0]; bone.position[1] = a[1]; bone.position[2] = a[2];
      bone.rotation = qFromTo([0, 1, 0], L > 1e-5 ? v : [0, 1, 0]);
      bone.scale = [1, Math.max(0.001, L), 1];
    });
  }, 70);
}
