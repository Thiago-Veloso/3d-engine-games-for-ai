const RAD = Math.PI / 180;

export const GAIT = {
  topSpeed: 2.7,
  stance: [0.2, 0.46],
  duty: [0.64, 0.47],
  land: 0.44,
  slowCycle: 0.62,
  width: [0.185, 0.15],
  lift: [0.035, 0.07],
  strike: [6, 14],
  swingToe: [6, 16],
  crouch: [0.012, 0.03],
  reach: 0.972,
  settle: 0.07,
  settleYaw: 32,
  moving: 0.08,
  hipYaw: 16,
  chestTwist: 1.25,
  armSwing: 100,
  armBend: [10, 26],
  armOut: 5,
  waddle: [3.5, 2.2],
  sway: [0.016, 0.006],
  lean: 5,
  accelLean: 0.9,
  turnLean: 0.85,
  turnLook: 0.12,
  bounce: 0.014,
};

export const IDLE = { gap: [6, 10], fade: 0.35 };

export const SCRATCH = { reachIn: 0.42, scratch: [0.75, 2.35], reachOut: 0.6, rate: 4.2, wrist: [-0.05, -0.085, 0.07], pole: [-0.45, -0.25, 0.25] };

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const mix = (a, b, t) => a + (b - a) * t;
const sat = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const t = sat(x); return t * t * (3 - 2 * t); };
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const range = (r, t) => mix(r[0], r[1], t);

const qAxis = (ax, deg) => { const a = deg * RAD * 0.5, s = Math.sin(a); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(a)]; };
const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qInv = (q) => [-q[0], -q[1], -q[2], q[3]];
const qRot = (q, v) => {
  const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
};
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const qFromTo = (a, b) => {
  const c = cross(a, b), w = 1 + dot(a, b), l = Math.hypot(c[0], c[1], c[2], w) || 1;
  return [c[0] / l, c[1] / l, c[2] / l, w / l];
};
const qBasis = (e1, e2, f1, f2) => {
  const e3 = cross(e1, e2), f3 = cross(f1, f2), E = [e1, e2, e3], F = [f1, f2, f3];
  const m = (i, j) => F[0][i] * E[0][j] + F[1][i] * E[1][j] + F[2][i] * E[2][j];
  const t = m(0, 0) + m(1, 1) + m(2, 2);
  let q;
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; q = [(m(2, 1) - m(1, 2)) / s, (m(0, 2) - m(2, 0)) / s, (m(1, 0) - m(0, 1)) / s, s / 4]; }
  else if (m(0, 0) > m(1, 1) && m(0, 0) > m(2, 2)) { const s = Math.sqrt(1 + m(0, 0) - m(1, 1) - m(2, 2)) * 2; q = [s / 4, (m(0, 1) + m(1, 0)) / s, (m(0, 2) + m(2, 0)) / s, (m(2, 1) - m(1, 2)) / s]; }
  else if (m(1, 1) > m(2, 2)) { const s = Math.sqrt(1 + m(1, 1) - m(0, 0) - m(2, 2)) * 2; q = [(m(0, 1) + m(1, 0)) / s, s / 4, (m(1, 2) + m(2, 1)) / s, (m(0, 2) - m(2, 0)) / s]; }
  else { const s = Math.sqrt(1 + m(2, 2) - m(0, 0) - m(1, 1)) * 2; q = [(m(0, 2) + m(2, 0)) / s, (m(1, 2) + m(2, 1)) / s, s / 4, (m(1, 0) - m(0, 1)) / s]; }
  const l = Math.hypot(...q) || 1;
  return q.map((v) => v / l);
};

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const key = (t, v) => [t, v];

export const PLAYER_CLIPS = {
  idle: {
    name: 'idle', duration: 8, loop: true, relative: true,
    tracks: {
      hips: {
        position: [key(0, [0.011, -0.004, 0]), key(3.0, [0.012, -0.005, 0]), key(4.3, [-0.011, -0.004, 0]), key(7.0, [-0.012, -0.005, 0]), key(8, [0.011, -0.004, 0])],
        rotation: [key(0, [0, -2, 2.2]), key(3.0, [0, -2.4, 2.4]), key(4.3, [0, 2, -2.2]), key(7.0, [0, 2.4, -2.4]), key(8, [0, -2, 2.2])],
      },
      spine: { rotation: [key(0, [1, 1.2, -1.4]), key(3.0, [1, 1.4, -1.6]), key(4.3, [1, -1.2, 1.4]), key(7.0, [1, -1.4, 1.6]), key(8, [1, 1.2, -1.4])] },
      chest: { rotation: [key(0, [0, 0, -0.6]), key(1.7, [-2.2, 0, -0.7]), key(4, [0, 0, 0.6]), key(5.7, [-2.2, 0, 0.7]), key(8, [0, 0, -0.6])] },
      'shoulder.L': { rotation: [key(0, [0, 0, 0]), key(1.8, [0, 0, 1.8]), key(4, [0, 0, 0]), key(5.8, [0, 0, 1.8]), key(8, [0, 0, 0])] },
      'shoulder.R': { rotation: [key(0, [0, 0, 0]), key(1.8, [0, 0, -1.8]), key(4, [0, 0, 0]), key(5.8, [0, 0, -1.8]), key(8, [0, 0, 0])] },
      'upperarm.L': { rotation: [key(0, [-2, 0, 2]), key(2.1, [-3.2, 0, 3]), key(4.2, [-1.6, 0, 2]), key(6.1, [-3, 0, 2.8]), key(8, [-2, 0, 2])] },
      'upperarm.R': { rotation: [key(0, [-1.5, 0, -2]), key(2.0, [-2.8, 0, -3]), key(4.1, [-1.8, 0, -2]), key(6.2, [-3.2, 0, -2.8]), key(8, [-1.5, 0, -2])] },
      'forearm.L': { rotation: [key(0, [-12, 0, 0]), key(2.3, [-14, 0, 0]), key(4.4, [-11, 0, 0]), key(6.3, [-14, 0, 0]), key(8, [-12, 0, 0])] },
      'forearm.R': { rotation: [key(0, [-13, 0, 0]), key(2.2, [-15, 0, 0]), key(4.3, [-12, 0, 0]), key(6.4, [-15, 0, 0]), key(8, [-13, 0, 0])] },
      neck: { rotation: [key(0, [0, 0, 0]), key(2.5, [1.5, 3, 0]), key(5.2, [0.5, -2, 0]), key(8, [0, 0, 0])] },
      head: { rotation: [key(0, [0, 0, -1]), key(1.7, [1.4, 0, -1.2]), key(4, [0, 0, 1]), key(5.7, [1.4, 0, 1.2]), key(8, [0, 0, -1])] },
    },
  },
  look: {
    name: 'look', duration: 3.4, loop: false, relative: true,
    tracks: {
      chest: { rotation: [key(0, [0, 0, 0]), key(0.55, [0, 7, 0]), key(1.5, [0, 8, 0]), key(2.1, [0, -4, 0]), key(2.6, [0, -4.5, 0]), key(3.4, [0, 0, 0])] },
      neck: { rotation: [key(0, [0, 0, 0]), key(0.12, [1.5, -2, 0]), key(0.55, [-3, 14, 0]), key(1.5, [-3, 15, 0]), key(2.1, [-1, -10, 0]), key(2.6, [-1, -11, 0]), key(3.4, [0, 0, 0])] },
      head: { rotation: [key(0, [0, 0, 0]), key(0.12, [2, -3, 0]), key(0.6, [-6, 24, 3]), key(1.5, [-7, 26, 4]), key(2.15, [-2, -18, -2]), key(2.6, [-2, -19, -2]), key(3.4, [0, 0, 0])] },
    },
  },
  scratch: {
    name: 'scratch', duration: 3.4, loop: false, relative: true,
    tracks: {
      'shoulder.R': { rotation: [key(0, [0, 0, 0]), key(0.35, [0, 0, -5]), key(2.6, [0, 0, -4]), key(3.4, [0, 0, 0])] },
      chest: { rotation: [key(0, [0, 0, 0]), key(0.4, [-2, -5, 1]), key(2.6, [-2, -5, 1]), key(3.4, [0, 0, 0])] },
      neck: { rotation: [key(0, [0, 0, 0]), key(0.45, [-5, 0, 0]), key(2.5, [-6, 0, 0]), key(3.4, [0, 0, 0])] },
      head: { rotation: [key(0, [0, 0, 0]), key(0.45, [-9, 8, 7]), key(1.4, [-10, 9, 8]), key(1.5, [-8, 7, 6]), key(2.5, [-10, 9, 8]), key(3.4, [0, 0, 0])] },
      'hand.R': { rotation: [key(0, [0, 0, 0]), key(0.45, [-30, 0, -10]), key(2.5, [-30, 0, -10]), key(3.4, [0, 0, 0])] },
      'upperarm.L': { rotation: [key(0, [0, 0, 0]), key(0.6, [-3, 0, 1]), key(2.6, [-3, 0, 1]), key(3.4, [0, 0, 0])] },
    },
  },
};

const LEGS = [['L', 1], ['R', -1]];

export function animatePlayer(scene, id, { ctrl = null, seed = 11 } = {}) {
  const anim = scene.skeleton(id), skel = anim.skeleton, world = scene.world;
  anim.lod = false;
  const J = (n) => skel.joint(n), rest = skel.rest;
  const restT = (n) => { const o = J(n) * 10; return [rest[o], rest[o + 1], rest[o + 2]]; };
  const restM = (n) => skel.restPosition(n);
  anim.addClips(...Object.values(PLAYER_CLIPS), { ...PLAYER_CLIPS.look, name: 'look-r', tracks: mirrorYaw(PLAYER_CLIPS.look.tracks) });
  anim.play('idle', { fade: 0 });
  anim.layer('gesture', { additive: true });
  const ik = anim.ik('scratch', { chain: ['upperarm.R', 'forearm.R', 'hand.R'], target: [0, 0, 0], pole: [0, 0, 0], keepEnd: false, weight: 0 });

  const ankleH = restM('foot.L')[1];
  const legs = LEGS.map(([s, k]) => {
    const u1 = restT(`shin.${s}`), u2 = restT(`foot.${s}`), toe = restT(`toe.${s}`);
    const yz = (u) => [u[1], u[2]];
    const [y1, z1] = yz(u1), [y2, z2] = yz(u2);
    return {
      s, k, thigh: J(`thigh.${s}`), shin: J(`shin.${s}`), foot: J(`foot.${s}`), toeJ: J(`toe.${s}`),
      hip: restT(`thigh.${s}`), u1, u2, P: y1 * y2 + z1 * z2, Q: z1 * y2 - y1 * z2,
      K: (u1[0] + u2[0]) ** 2 + y1 * y1 + z1 * z1 + y2 * y2 + z2 * z2,
      reach: len(add(u1, u2)), ball: [toe[0], 0, toe[2]], heel: [k * 0.005, 0, -0.075],
      plant: null, normal: [0, 1, 0], yaw: 0, swing: false, p: 0, dur: 0.3, from: null, fromYaw: 0, fromPitch: 0, to: null, toNormal: [0, 1, 0],
      pitch: 0, stanceT: 1, ankle: null, frozenPitch: 0,
    };
  });
  const hipsJ = J('hips'), rootJ = J('root'), spineJ = J('spine'), chestJ = J('chest'), neckJ = J('neck'), headJ = J('head');
  const arm = { L: { up: J('upperarm.L'), fore: J('forearm.L') }, R: { up: J('upperarm.R'), fore: J('forearm.R') } };
  const chinOffset = sub([0, restM('head')[1] - 0.012, 0.1], restM('head'));

  const tr = () => world.get(id, 'transform');
  const st = {
    pos: null, yaw: 0, vel: [0, 0, 0], speed: 0, yawRate: 0, accel: 0, phase: 0, frozen: true, loco: 0,
    drop: 0, dropV: 0, lean: 0, leanV: 0, roll: 0, rollV: 0, sway: 0, swayV: 0, turn: 0, arms: { L: [0, 0, 0, 0], R: [0, 0, 0, 0] },
    gestureIn: 1.6, gesture: null, gestureT: 0, last: null, random: rng(seed), bounce: 0,
  };

  const ground = (x, z, y) => {
    let gy = y, n = [0, 1, 0];
    {
      const hit = scene.physics.raycast([x, y + 0.6, z], [0, -1, 0], 1.3, { exclude: ctrl ? [ctrl] : [], filter: (c) => c.name !== 'walk bound' && c.walkable !== false, triggers: false });
      if (hit && hit.point[1] < y + 0.3 && hit.point[1] > y - 0.45) { gy = hit.point[1]; n = hit.normal[1] > 0.55 ? hit.normal : [0, 1, 0]; }
    }
    return { y: gy, n };
  };

  const toModel = (p) => { const d = sub(p, st.pos), c = Math.cos(-st.yaw), s = Math.sin(-st.yaw); return [c * d[0] + s * d[2], d[1], -s * d[0] + c * d[2]]; };
  const dirToModel = (v) => { const c = Math.cos(-st.yaw), s = Math.sin(-st.yaw); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]; };
  const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]; };
  const speedK = () => sat(st.speed / GAIT.topSpeed);
  const width = () => range(GAIT.width, sat(st.loco));
  const home = (leg, yaw) => add(st.pos, rotY([leg.k * width(), 0, 0], yaw));

  const plantAt = (leg, p, yaw) => {
    const g = ground(p[0], p[2], st.pos[1]);
    leg.plant = [p[0], g.y, p[2]]; leg.normal = g.n; leg.yaw = yaw; leg.swing = false; leg.stanceT = 0;
  };
  const cycle = () => {
    const v = Math.max(st.speed, 0.35), k = speedK();
    const stance = range(GAIT.stance, k), duty = range(GAIT.duty, k);
    const T = Math.min(GAIT.slowCycle, stance / (v * duty));
    return { T, duty, stance };
  };
  const offHome = (leg) => {
    if (!leg.plant) return true;
    const h = home(leg, st.yaw), d = Math.hypot(h[0] - leg.plant[0], h[2] - leg.plant[2]);
    return d > GAIT.settle || Math.abs(wrap(st.yaw - leg.yaw)) > GAIT.settleYaw * RAD;
  };
  const lift = (leg, c) => {
    leg.swing = true; leg.p = 0; leg.dur = Math.max(0.13, (1 - c.duty) * c.T);
    leg.from = leg.ankle ? leg.ankle.slice() : add(leg.plant, [0, ankleH, 0]);
    leg.fromYaw = leg.yaw; leg.fromPitch = leg.pitch;
  };
  const target = (leg, c) => {
    const left = (1 - leg.p) * leg.dur, yaw = st.yaw + Math.max(-1.2, Math.min(1.2, st.yawRate * left));
    const ahead = left + c.duty * c.T * GAIT.land;
    const at = add(add(st.pos, [st.vel[0] * ahead, 0, st.vel[2] * ahead]), rotY([leg.k * width(), 0, 0], yaw));
    return { at, yaw };
  };

  const stepGait = (dt) => {
    const c = cycle(), moving = st.speed > GAIT.moving, need = moving || legs.some((l) => !l.swing && offHome(l));
    const anySwing = legs.some((l) => l.swing);
    if (st.frozen && need && !anySwing) {
      st.frozen = false;
      const fwd = st.speed > 0.05 ? unit([st.vel[0], 0, st.vel[2]]) : null;
      const score = (l) => fwd ? dot(sub(l.plant, st.pos), fwd) : -Math.hypot(...sub(home(l, st.yaw), l.plant));
      const first = score(legs[0]) <= score(legs[1]) ? 0 : 1;
      st.phase = first === 0 ? 0.999 : 0.499;
    }
    if (!st.frozen) {
      const p0 = st.phase, p1 = p0 + dt / c.T;
      legs.forEach((leg, i) => {
        const at = i === 0 ? 0 : 0.5;
        if (!leg.swing && Math.floor(p1 - at) > Math.floor(p0 - at) && (moving || offHome(leg))) lift(leg, c);
      });
      st.phase = p1 % 1;
      if (!need && !legs.some((l) => l.swing)) st.frozen = true;
    }
    for (const leg of legs) {
      if (!leg.swing) { leg.stanceT += dt; continue; }
      leg.p = Math.min(1, leg.p + dt / leg.dur);
      const t = target(leg, c);
      leg.to = t.at; leg.toYaw = t.yaw;
      const g = ground(t.at[0], t.at[2], st.pos[1]);
      leg.to[1] = g.y; leg.toNormal = g.n;
      if (leg.p >= 1) { leg.plant = leg.to.slice(); leg.normal = leg.toNormal; leg.yaw = leg.toYaw; leg.swing = false; leg.stanceT = 0; }
    }
  };

  const footFrame = (n, yawRel, pitch) => qMul(qMul(qFromTo(Y, n), qAxis(Y, yawRel / RAD)), qAxis(X, pitch));
  const plantedAnkle = (leg, pitch) => {
    const gm = toModel(leg.plant), n = dirToModel(leg.normal), yawRel = wrap(leg.yaw - st.yaw);
    const pivot = pitch >= 0 ? leg.ball : leg.heel, a0 = [0, ankleH, 0];
    const local = add(pivot, qRot(qAxis(X, pitch), sub(a0, pivot)));
    const q = footFrame(n, yawRel, pitch);
    return { at: add(gm, qRot(qMul(qFromTo(Y, n), qAxis(Y, yawRel / RAD)), local)), q };
  };

  const solveLeg = (pose, leg, Rh, hipsPos, ankle, qFoot, toe) => {
    const H = add(hipsPos, qRot(Rh, leg.hip));
    let d = sub(ankle, H), dist = len(d);
    const reach = leg.reach * 0.9995;
    if (dist > reach) { d = scale(d, reach / dist); dist = reach; }
    const R = (dist * dist - leg.K) / 2, M = Math.hypot(leg.P, leg.Q) || 1;
    const beta = Math.atan2(leg.Q, leg.P) + Math.acos(Math.max(-1, Math.min(1, R / M)));
    const qKnee = qAxis(X, beta / RAD);
    const v = add(leg.u1, qRot(qKnee, leg.u2));
    const e1 = unit(v), e2 = unit(sub(Z, scale(e1, dot(Z, e1))));
    const f1 = unit(d), fwd = qRot(qFoot, Z), knee = rotY(unit([fwd[0], 0, fwd[2]]), leg.k * 8 * RAD);
    const f2 = unit(sub(knee, scale(f1, dot(knee, f1))));
    const qT = qBasis(e1, e2, f1, f2);
    const set = (j, q) => { const o = j * 10; pose[o + 3] = q[0]; pose[o + 4] = q[1]; pose[o + 5] = q[2]; pose[o + 6] = q[3]; };
    set(leg.thigh, qMul(qInv(Rh), qT));
    set(leg.shin, qKnee);
    set(leg.foot, qMul(qInv(qMul(qT, qKnee)), qFoot));
    set(leg.toeJ, qAxis(X, toe));
  };

  const getQ = (pose, j) => { const o = j * 10; return [pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6]]; };
  const setQ = (pose, j, q) => { const o = j * 10; pose[o + 3] = q[0]; pose[o + 4] = q[1]; pose[o + 5] = q[2]; pose[o + 6] = q[3]; };
  const turn = (pose, j, ...rots) => { let q = getQ(pose, j); for (const [ax, deg] of rots) if (deg) q = qMul(q, qAxis(ax, deg)); setQ(pose, j, q); };
  const spring = (v, k, goal, rate, zeta, dt) => {
    const e = goal - st[v]; st[k] += (rate * rate * e - 2 * zeta * rate * st[k]) * dt; st[v] += st[k] * dt;
  };

  const gestures = (dt) => {
    const idle = st.loco < 0.04 && st.frozen;
    if (st.gesture) {
      st.gestureT += dt;
      if (!idle && !st.gesture.leaving) { st.gesture.leaving = true; anim.stop('gesture', 0.25); }
      if (st.gesture.name === 'scratch') {
        const t = st.gestureT, [a, b] = SCRATCH.scratch;
        let w = t < SCRATCH.reachIn ? smooth(t / SCRATCH.reachIn) : t < b ? 1 : 1 - smooth((t - b) / SCRATCH.reachOut);
        if (st.gesture.leaving) st.gesture.w = Math.max(0, (st.gesture.w ?? w) - dt / 0.25), w = Math.min(w, st.gesture.w);
        const head = anim.jointMatrix('head');
        const rub = t > a && t < b ? Math.sin((t - a) * SCRATCH.rate * Math.PI * 2) : 0;
        const local = add(chinOffset, [SCRATCH.wrist[0] + rub * 0.006, SCRATCH.wrist[1] + rub * 0.012, SCRATCH.wrist[2]]);
        ik.target = [head[0] * local[0] + head[4] * local[1] + head[8] * local[2] + head[12], head[1] * local[0] + head[5] * local[1] + head[9] * local[2] + head[13], head[2] * local[0] + head[6] * local[1] + head[10] * local[2] + head[14]];
        const sh = anim.jointPosition('upperarm.R'), pl = rotY(SCRATCH.pole, st.yaw);
        ik.pole = add(sh, pl);
        ik.weight = Math.max(0, w);
      }
      if (st.gestureT >= st.gesture.length) { st.gesture = null; ik.weight = 0; st.gestureIn = range(IDLE.gap, st.random()); }
      return;
    }
    if (!idle) { st.gestureIn = Math.max(st.gestureIn, 2.5); return; }
    st.gestureIn -= dt;
    if (st.gestureIn > 0) return;
    const pick = st.last === 'look' ? (st.random() < 0.75 ? 'scratch' : 'look') : st.last === 'scratch' ? (st.random() < 0.75 ? 'look' : 'scratch') : (st.random() < 0.5 ? 'look' : 'scratch');
    play(pick);
  };
  const play = (name) => {
    const clip = name === 'look' && st.random() < 0.5 ? 'look-r' : name;
    anim.play(clip, { layer: 'gesture', fade: 0.05, restart: true });
    st.gesture = { name, length: PLAYER_CLIPS[name].duration, leaving: false };
    st.gestureT = 0; st.last = name;
  };

  anim.onPose = (pose, a, dt) => {
    const t = tr(); if (!t) return;
    const yaw = (t.rotation?.[1] || 0) * RAD, pos = [t.position[0], t.position[1], t.position[2]];
    if (!st.pos || len(sub(pos, st.pos)) > 1.5) {
      st.pos = pos; st.yaw = yaw; st.vel = [0, 0, 0];
      for (const leg of legs) plantAt(leg, home(leg, yaw), yaw), leg.ankle = null;
    }
    if (dt > 0) {
      const v = scale(sub(pos, st.pos), 1 / dt), k = damp(18, dt);
      const before = st.speed;
      st.vel = add(st.vel, scale(sub([v[0], 0, v[2]], st.vel), k));
      st.speed = Math.hypot(st.vel[0], st.vel[2]);
      st.accel += ((st.speed - before) / dt - st.accel) * damp(8, dt);
      st.yawRate += (wrap(yaw - st.yaw) / dt - st.yawRate) * damp(10, dt);
      st.pos = pos; st.yaw = yaw;
      st.loco += ((st.speed > GAIT.moving || !st.frozen ? sat(st.speed / 0.9) : 0) - st.loco) * damp(st.speed > GAIT.moving ? 9 : 5, dt);
      stepGait(dt);
      gestures(dt);
    }
    const k = speedK(), w = st.loco;
    const hipsYaw = (() => {
      const f = legs.map((l) => { const at = l.ankle ? toModel(l.ankle) : toModel(l.plant); return at[2]; });
      return -GAIT.hipYaw * (f[0] - f[1]);
    })();
    const planted = legs.map((l) => (l.swing ? 0 : 1));
    if (dt > 0) {
      spring('lean', 'leanV', GAIT.lean * k + Math.max(-4, Math.min(5, st.accel * GAIT.accelLean)), 11, 0.55, dt);
      spring('roll', 'rollV', range(GAIT.waddle, k) * (planted[0] - planted[1]) * w, 16, 0.6, dt);
      spring('sway', 'swayV', range(GAIT.sway, k) * (planted[0] - planted[1]) * w, 14, 0.7, dt);
      st.turn += (Math.max(-10, Math.min(10, -GAIT.turnLean * st.speed * st.yawRate / RAD * 0.03)) - st.turn) * damp(8, dt);
      st.bounce += ((legs.every((l) => l.swing) ? 1 : 0) - st.bounce) * damp(20, dt);
    }

    turn(pose, hipsJ, [Y, hipsYaw * w], [Z, st.roll + st.turn * 0.6]);
    turn(pose, spineJ, [X, st.lean * 0.55], [Y, -hipsYaw * GAIT.chestTwist * 0.6 * w], [Z, -st.roll * 0.6 + st.turn * 0.25]);
    turn(pose, chestJ, [X, st.lean * 0.45], [Y, -hipsYaw * GAIT.chestTwist * 0.6 * w]);
    turn(pose, neckJ, [Y, Math.max(-18, Math.min(18, st.yawRate / RAD * GAIT.turnLook * w * 0.5))], [X, -st.lean * 0.35]);
    turn(pose, headJ, [Y, Math.max(-14, Math.min(14, st.yawRate / RAD * GAIT.turnLook * w * 0.5))], [X, -st.lean * 0.45], [Z, -(st.roll * 0.4 + st.turn * 0.7)]);

    const forward = legs.map((l) => { const at = l.ankle ? toModel(l.ankle) : toModel(l.plant); return at[2]; });
    for (const [s, kk, other] of [['L', 1, 1], ['R', -1, 0]]) {
      const A = st.arms[s], goal = -GAIT.armSwing * forward[other] * w, fwd = Math.max(0, -goal);
      if (dt > 0) {
        A[1] += (170 * (goal - A[0]) - 2 * 0.45 * 13 * A[1]) * dt; A[0] += A[1] * dt;
        const bend = -(range(GAIT.armBend, k) * w + fwd * 0.45);
        A[3] += (110 * (bend - A[2]) - 2 * 0.5 * 10.5 * A[3]) * dt; A[2] += A[3] * dt;
      }
      turn(pose, arm[s].up, [X, A[0]], [Z, kk * GAIT.armOut * w]);
      turn(pose, arm[s].fore, [X, A[2]]);
    }

    const ho = hipsJ * 10;
    const crouch = range(GAIT.crouch, k) * w;
    pose[ho] += st.sway; pose[ho + 1] -= crouch;
    pose[ho + 1] += GAIT.bounce * k * st.bounce;
    const Rroot = getQ(pose, rootJ), Rh = qMul(Rroot, getQ(pose, hipsJ));
    const rootPos = [pose[rootJ * 10], pose[rootJ * 10 + 1], pose[rootJ * 10 + 2]];
    const hipsLocal = [pose[ho], pose[ho + 1], pose[ho + 2]];

    const targets = legs.map((leg) => {
      if (!leg.swing) {
        if (leg.stanceT === 0) leg.frozenPitch = Math.min(0, leg.pitch);
        const pitch = leg.stanceT < 0.09 ? leg.frozenPitch * (1 - smooth(leg.stanceT / 0.09)) : 0;
        const hips = add(rootPos, qRot(Rroot, hipsLocal));
        const H = add(hips, qRot(Rh, leg.hip));
        const along = toModel(leg.plant)[2] - H[2];
        let lift = st.speed > GAIT.moving ? smooth(sat((-along - 0.1) / 0.2)) * 32 * k : 0;
        let at = plantedAnkle(leg, Math.max(pitch, lift));
        const reach = leg.reach * GAIT.reach;
        if (len(sub(at.at, sub(H, [0, st.drop, 0]))) > reach) {
          let lo = Math.max(pitch, lift), hi = 50;
          for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; const c = plantedAnkle(leg, m); if (len(sub(c.at, sub(H, [0, st.drop, 0]))) > reach) lo = m; else hi = m; }
          lift = hi; at = plantedAnkle(leg, hi);
        }
        const p = pitch < 0 ? pitch : Math.max(pitch, lift);
        leg.pitch = p;
        return { ankle: at.at, q: at.q, toe: p > 0 ? -p * 0.9 : 0 };
      }
      const e = smooth(smooth(leg.p)), from = toModel(leg.from);
      const to = plantedAnkle({ ...leg, plant: leg.to, normal: leg.toNormal, yaw: leg.toYaw }, -range(GAIT.strike, k) * (st.speed > GAIT.moving ? 1 : 0.3));
      const arc = range(GAIT.lift, k) * Math.sin(Math.PI * Math.pow(leg.p, 0.8)) * (st.speed > GAIT.moving ? 1 : 0.6);
      const ankle = add(add(scale(from, 1 - e), scale(to.at, e)), [0, arc, 0]);
      const strike = -range(GAIT.strike, k) * (st.speed > GAIT.moving ? 1 : 0.3), mid = range(GAIT.swingToe, k) * (st.speed > GAIT.moving ? 1 : 0.4);
      const pitch = leg.p < 0.4 ? mix(leg.fromPitch, mid, smooth(leg.p / 0.4)) : mix(mid, strike, smooth((leg.p - 0.4) / 0.5));
      leg.pitch = pitch;
      const yawRel = wrap(mix(leg.fromYaw, leg.fromYaw + wrap(leg.toYaw - leg.fromYaw), e) - st.yaw);
      const n = unit(add(scale(dirToModel(leg.normal), 1 - e), scale(dirToModel(leg.toNormal), e)));
      return { ankle, q: footFrame(n, yawRel, pitch), toe: leg.p < 0.3 ? -Math.max(0, leg.fromPitch) * 0.9 * (1 - leg.p / 0.3) : 0 };
    });

    const hips0 = add(rootPos, qRot(Rroot, hipsLocal));
    let need = 0;
    legs.forEach((leg, i) => {
      if (leg.swing) return;
      const H = add(hips0, qRot(Rh, leg.hip)), a = targets[i].ankle, reach = leg.reach * GAIT.reach;
      const hd = Math.hypot(a[0] - H[0], a[2] - H[2]), vd = H[1] - a[1];
      if (hd < reach) need = Math.max(need, vd - Math.sqrt(reach * reach - hd * hd));
    });
    need = Math.max(0, Math.min(0.32, need));
    if (dt > 0) {
      st.dropV += (420 * (need - st.drop) - 2 * 0.62 * 20.5 * st.dropV) * dt; st.drop += st.dropV * dt;
    }
    st.drop = Math.max(st.drop, need - 0.006);
    pose[ho + 1] -= st.drop;
    const hips = add(rootPos, qRot(Rroot, [pose[ho], pose[ho + 1], pose[ho + 2]]));
    legs.forEach((leg, i) => {
      const tg = targets[i];
      solveLeg(pose, leg, Rh, hips, tg.ankle, tg.q, tg.toe);
      leg.ankle = add(st.pos, rotY(tg.ankle, st.yaw));
    });
  };

  anim.motion = { state: st, legs, play, GAIT };
  return anim.motion;
}

function mirrorYaw(tracks) {
  const out = {};
  for (const [j, t] of Object.entries(tracks)) out[j] = { rotation: t.rotation.map(([time, [x, y, z]]) => [time, [x, -y, -z]]) };
  return out;
}
