const RAD = Math.PI / 180;
const qAxis = (ax, deg) => { const a = deg * RAD * 0.5, s = Math.sin(a); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(a)]; };
const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qRot = (q, v) => {
  const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
};
const qSlerp = (a, b, t) => {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], c = b;
  if (d < 0) { d = -d; c = b.map((v) => -v); }
  const k = d > 0.9995 ? [1 - t, t] : (() => { const th = Math.acos(d), s = Math.sin(th); return [Math.sin((1 - t) * th) / s, Math.sin(t * th) / s]; })();
  const q = a.map((v, i) => v * k[0] + c[i] * k[1]), l = Math.hypot(...q) || 1;
  return q.map((v) => v / l);
};
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

export const STOW = {
  axe: { joint: 'back', position: [0.07, -0.03, -0.035], rotation: qMul(qAxis(Z, 38), qAxis(Y, -90)), lift: 0.24 },
  pickaxe: { side: 'left', joint: 'back', position: [-0.07, -0.04, -0.065], rotation: qMul(qAxis(Z, -38), qAxis(Y, 90)), lift: 0.26 },
  sword: { joint: 'hips', position: [0.2, 0.06, -0.09], rotation: qMul(qAxis(Y, -14), qAxis(X, -122)) },
};

export const GRIP = { position: [0.0, 0.0, 0.0], rotation: qMul(qAxis(Z, -90), qAxis(X, 0)), blend: 0.14 };

export const LEFT_GRIP = { along: 0.2, pole: [0.5, -0.5, 0.3] };

const k = (t, v) => [t, v];

export const ACTION_CLIPS = {
  carry: {
    name: 'carry', duration: 1, loop: true, relative: true,
    tracks: { 'upperarm.R': { rotation: [k(0, [-12, 0, -4]), k(1, [-12, 0, -4])] }, 'forearm.R': { rotation: [k(0, [-58, 0, 0]), k(1, [-58, 0, 0])] }, 'hand.R': { rotation: [k(0, [0, -80, -20]), k(1, [0, -80, -20])] } },
  },
  draw: {
    name: 'draw', duration: 0.95, loop: false, relative: true,
    events: [[0.42, 'grab']],
    tracks: {
      spine: { rotation: [k(0, [0, 0, 0]), k(0.3, [-4, -8, 0]), k(0.5, [-5, -10, 0]), k(0.95, [0, 0, 0])] },
      neck: { rotation: [k(0, [0, 0, 0]), k(0.35, [0, -12, 0]), k(0.95, [0, 0, 0])] },
      'upperarm.R': { rotation: [k(0, [0, 0, 0]), k(0.22, [-80, 0, -30]), k(0.42, [-158, 0, -18]), k(0.6, [-105, 0, -48]), k(0.95, [-12, 0, -4])] },
      'forearm.R': { rotation: [k(0, [0, 0, 0]), k(0.22, [-60, 0, 0]), k(0.42, [-118, 0, 0]), k(0.6, [-95, 0, 0]), k(0.95, [-58, 0, 0])] },
      'hand.R': { rotation: [k(0, [0, 0, 0]), k(0.42, [-20, -60, 10]), k(0.95, [0, -80, -20])] },
    },
  },
  stow: {
    name: 'stow', duration: 0.9, loop: false, relative: true,
    events: [[0.48, 'release']],
    tracks: {
      spine: { rotation: [k(0, [0, 0, 0]), k(0.35, [-4, -8, 0]), k(0.55, [-5, -10, 0]), k(0.9, [0, 0, 0])] },
      neck: { rotation: [k(0, [0, 0, 0]), k(0.4, [0, -12, 0]), k(0.9, [0, 0, 0])] },
      'upperarm.R': { rotation: [k(0, [-12, 0, -4]), k(0.3, [-105, 0, -48]), k(0.48, [-158, 0, -18]), k(0.68, [-70, 0, -25]), k(0.9, [0, 0, 0])] },
      'forearm.R': { rotation: [k(0, [-58, 0, 0]), k(0.3, [-95, 0, 0]), k(0.48, [-118, 0, 0]), k(0.68, [-50, 0, 0]), k(0.9, [0, 0, 0])] },
      'hand.R': { rotation: [k(0, [0, -80, -20]), k(0.48, [-20, -60, 10]), k(0.9, [0, 0, 0])] },
    },
  },
  chop: {
    name: 'chop', duration: 1.05, loop: false, relative: true,
    events: [[0.5, 'impact']],
    tracks: {
      spine: { rotation: [k(0, [4, 0, 0]), k(0.34, [-2, -32, -4]), k(0.5, [10, 22, 3]), k(0.6, [10, 24, 3]), k(1.05, [4, 0, 0])] },
      chest: { rotation: [k(0, [0, 0, 0]), k(0.34, [-4, -18, -3]), k(0.5, [6, 12, 2]), k(0.6, [6, 13, 2]), k(1.05, [0, 0, 0])] },
      head: { rotation: [k(0, [6, 0, 0]), k(0.34, [4, 30, 0]), k(0.5, [10, -24, 0]), k(0.62, [10, -26, 0]), k(1.05, [6, 0, 0])] },
      'upperarm.R': { rotation: [k(0, [-30, 0, -8]), k(0.34, [-125, 0, -55]), k(0.47, [-80, 0, -5]), k(0.5, [-70, 0, 8]), k(0.62, [-68, 0, 10]), k(1.05, [-30, 0, -8])] },
      'forearm.R': { rotation: [k(0, [-50, 0, 0]), k(0.34, [-115, 0, 0]), k(0.47, [-30, 0, 0]), k(0.5, [-16, 0, 0]), k(0.62, [-18, 0, 0]), k(1.05, [-50, 0, 0])] },
      'hand.R': { rotation: [k(0, [0, -80, -20]), k(0.34, [0, -80, 20]), k(0.47, [0, -80, -55]), k(0.5, [0, -80, -70]), k(0.62, [0, -80, -68]), k(1.05, [0, -80, -20])] },
    },
  },
  mine: {
    name: 'mine', duration: 1.15, loop: false, relative: true,
    events: [[0.58, 'impact']],
    tracks: {
      spine: { rotation: [k(0, [6, 0, 0]), k(0.4, [-14, -6, 0]), k(0.58, [18, 4, 0]), k(0.7, [19, 4, 0]), k(1.15, [6, 0, 0])] },
      chest: { rotation: [k(0, [0, 0, 0]), k(0.4, [-8, -4, 0]), k(0.58, [12, 2, 0]), k(0.7, [12, 2, 0]), k(1.15, [0, 0, 0])] },
      head: { rotation: [k(0, [8, 0, 0]), k(0.4, [-6, 0, 0]), k(0.58, [14, 0, 0]), k(1.15, [8, 0, 0])] },
      'upperarm.R': { rotation: [k(0, [-35, 0, -6]), k(0.4, [-175, 0, -14]), k(0.55, [-82, 0, -4]), k(0.58, [-74, 0, -4]), k(0.7, [-74, 0, -4]), k(1.15, [-35, 0, -6])] },
      'forearm.R': { rotation: [k(0, [-45, 0, 0]), k(0.4, [-80, 0, 0]), k(0.55, [-12, 0, 0]), k(0.58, [-8, 0, 0]), k(0.7, [-10, 0, 0]), k(1.15, [-45, 0, 0])] },
      'hand.R': { rotation: [k(0, [0, -80, -20]), k(0.4, [0, -80, 25]), k(0.55, [0, -80, -50]), k(0.58, [0, -80, -60]), k(0.7, [0, -80, -58]), k(1.15, [0, -80, -20])] },
    },
  },
};

const reachLeft = (clip, name) => {
  const swap = { '[-158, 0, -18]': [-150, 0, 28], '[-80, 0, -30]': [-90, 0, 10], '[-70, 0, -25]': [-80, 0, 10], '[-105, 0, -48]': [-110, 0, 20] };
  const tracks = JSON.parse(JSON.stringify(clip.tracks));
  tracks['upperarm.R'].rotation = tracks['upperarm.R'].rotation.map(([t, v]) => [t, swap[JSON.stringify(v).replace(/,/g, ', ')] || v]);
  tracks['forearm.R'].rotation = tracks['forearm.R'].rotation.map(([t, v]) => [t, v[0] === -118 ? [-128, 0, 0] : v]);
  tracks.neck.rotation = tracks.neck.rotation.map(([t, v]) => [t, [v[0], -v[1], v[2]]]);
  tracks.spine.rotation = tracks.spine.rotation.map(([t, v]) => [t, [v[0], -v[1], v[2]]]);
  return { ...clip, name, tracks };
};
ACTION_CLIPS.drawLeft = reachLeft(ACTION_CLIPS.draw, 'drawLeft');
ACTION_CLIPS.drawLeft.tracks['upperarm.R'].rotation = [k(0, [0, 0, 0]), k(0.22, [-90, 0, 10]), k(0.42, [-150, 0, 28]), k(0.56, [-178, 0, 2]), k(0.72, [-125, 0, -45]), k(0.95, [-12, 0, -4])];
ACTION_CLIPS.drawLeft.tracks['forearm.R'].rotation = [k(0, [0, 0, 0]), k(0.22, [-60, 0, 0]), k(0.42, [-128, 0, 0]), k(0.56, [-75, 0, 0]), k(0.72, [-70, 0, 0]), k(0.95, [-58, 0, 0])];
ACTION_CLIPS.stowLeft = reachLeft(ACTION_CLIPS.stow, 'stowLeft');
ACTION_CLIPS.stowLeft.events = [[0.54, 'release']];
ACTION_CLIPS.stowLeft.tracks['upperarm.R'].rotation = [k(0, [-12, 0, -4]), k(0.24, [-125, 0, -45]), k(0.4, [-178, 0, 2]), k(0.54, [-150, 0, 28]), k(0.72, [-80, 0, 10]), k(0.9, [0, 0, 0])];
ACTION_CLIPS.stowLeft.tracks['forearm.R'].rotation = [k(0, [-58, 0, 0]), k(0.24, [-70, 0, 0]), k(0.4, [-75, 0, 0]), k(0.54, [-128, 0, 0]), k(0.72, [-50, 0, 0]), k(0.9, [0, 0, 0])];
ACTION_CLIPS.mineHigh = {
  ...ACTION_CLIPS.mine, name: 'mineHigh',
  tracks: {
    ...ACTION_CLIPS.mine.tracks,
    spine: { rotation: [k(0, [6, 0, 0]), k(0.4, [-14, -6, 0]), k(0.58, [8, 3, 0]), k(0.7, [9, 3, 0]), k(1.15, [6, 0, 0])] },
    'upperarm.R': { rotation: [k(0, [-35, 0, -6]), k(0.4, [-175, 0, -14]), k(0.55, [-104, 0, -4]), k(0.58, [-96, 0, -4]), k(0.7, [-96, 0, -4]), k(1.15, [-35, 0, -6])] },
    'forearm.R': { rotation: [k(0, [-45, 0, 0]), k(0.4, [-80, 0, 0]), k(0.55, [-14, 0, 0]), k(0.58, [-10, 0, 0]), k(0.7, [-12, 0, 0]), k(1.15, [-45, 0, 0])] },
    'hand.R': { rotation: [k(0, [0, -80, -20]), k(0.4, [0, -80, 25]), k(0.55, [0, -80, -62]), k(0.58, [0, -80, -74]), k(0.7, [0, -80, -72]), k(1.15, [0, -80, -20])] },
  },
};

export async function gearUp(scene, id, motion) {
  const anim = scene.skeleton(id), world = scene.world;
  anim.addClips(...Object.values(ACTION_CLIPS));
  anim.layer('carry', { mask: ['upperarm.R'], weight: 0 });
  anim.play('carry', { layer: 'carry', fade: 0 });
  anim.layer('action', { mask: ['spine'] });
  const add = async (kind) => scene.add(await scene.asset('gear', { kind }), { position: [0, -50, 0], static: false, collider: false });
  const ids = { axe: await add('axe'), pickaxe: await add('pickaxe'), sword: await add('sheathed') };
  const stow = (kind) => anim.attach(ids[kind], STOW[kind].joint, { position: STOW[kind].position, rotation: STOW[kind].rotation });
  for (const kind of Object.keys(ids)) stow(kind);
  const left = anim.ik('grip.L', { chain: ['upperarm.L', 'forearm.L', 'hand.L'], target: [0, 0, 0], pole: [0, 0, 0], keepEnd: false, weight: 0 });
  const st = { held: null, busy: null, carry: 0, carryGoal: 0, slide: null, left: 0, leftGoal: 0 };

  const matrixOf = (eid) => { const t = world.get(eid, 'transform'); return { p: t.position.slice(), q: t.rotation.length === 4 ? t.rotation.slice() : [0, 0, 0, 1] }; };
  const handFrame = () => { const M = anim.jointMatrix('tool.R'), s = Math.hypot(M[0], M[1], M[2]) || 1; return { p: [M[12], M[13], M[14]], q: quatOf(M, s) }; };
  const toHand = (kind) => {
    const h = handFrame(), w = matrixOf(ids[kind]), iq = [-h.q[0], -h.q[1], -h.q[2], h.q[3]];
    const rel = { p: qRot(iq, [w.p[0] - h.p[0], w.p[1] - h.p[1], w.p[2] - h.p[2]]), q: qMul(iq, w.q) };
    st.slide = { kind, from: rel, t: 0, to: { p: GRIP.position, q: GRIP.rotation }, joint: 'tool.R' };
  };
  const toBack = (kind) => {
    const S = STOW[kind], M = anim.jointMatrix(S.joint), s = Math.hypot(M[0], M[1], M[2]) || 1, j = { p: [M[12], M[13], M[14]], q: quatOf(M, s) };
    const w = matrixOf(ids[kind]), iq = [-j.q[0], -j.q[1], -j.q[2], j.q[3]];
    st.slide = { kind, from: { p: qRot(iq, [w.p[0] - j.p[0], w.p[1] - j.p[1], w.p[2] - j.p[2]]), q: qMul(iq, w.q) }, t: 0, to: { p: S.position, q: S.rotation }, joint: S.joint };
  };
  const once = (clip, events = {}) => new Promise((resolve) => {
    const offs = Object.entries(events).map(([name, fn]) => anim.on(name, (n, info) => { if (info.clip === clip) fn(); }));
    anim.play(clip, { layer: 'action', inertialize: 0.25, restart: true, onEnd: () => { offs.forEach((o) => o()); anim.stop('action', 0.2); resolve(); } });
  });
  const draw = async (kind) => {
    if (st.held === kind) return;
    if (st.held) await put();
    st.busy = 'draw';
    await once(STOW[kind].side === 'left' ? 'drawLeft' : 'draw', { grab: () => { toHand(kind); st.held = kind; st.carryGoal = 1; } });
    st.busy = null;
  };
  const put = async () => {
    if (!st.held) return;
    const kind = st.held;
    st.busy = 'stow'; st.carryGoal = 0; st.leftGoal = 0;
    await once(STOW[kind].side === 'left' ? 'stowLeft' : 'stow', { release: () => { toBack(kind); st.held = null; } });
    st.busy = null;
  };
  const swing = async (kind, onImpact, style = kind === 'axe' ? 'side' : 'down') => {
    await draw(kind);
    st.busy = kind; st.leftGoal = 1;
    await once(style === 'side' ? 'chop' : style === 'high' ? 'mineHigh' : 'mine', { impact: () => onImpact?.() });
    st.leftGoal = 0; st.busy = null;
  };

  scene.system((w, dt) => {
    st.carry += (st.carryGoal * (st.busy && st.busy !== 'draw' && st.busy !== 'stow' ? 0 : 1) - st.carry) * (1 - Math.exp(-10 * dt));
    anim.layer('carry', { weight: st.carry });
    motion.carry = st.held ? 1 : 0;
    motion.busy = !!st.busy || !!motion.seated;
    st.left += (st.leftGoal - st.left) * (1 - Math.exp(-14 * dt));
    if (st.slide) {
      const s = st.slide; s.t = Math.min(1, s.t + dt / GRIP.blend);
      const e = smooth(s.t), p = s.from.p.map((v, i) => v + (s.to.p[i] - v) * e);
      anim.attach(ids[s.kind], s.joint, { position: p, rotation: qSlerp(s.from.q, s.to.q, e) });
      if (s.t >= 1) st.slide = null;
    }
    if (st.held && st.left > 0.01) {
      const tool = matrixOf(ids[st.held]);
      left.target = tool.p.map((v, i) => v + qRot(tool.q, [0, LEFT_GRIP.along, 0])[i]);
      const sh = anim.jointPosition('upperarm.L'), yaw = (world.get(id, 'transform').rotation[1] || 0) * RAD, c = Math.cos(yaw), sn = Math.sin(yaw), P = LEFT_GRIP.pole;
      left.pole = [sh[0] + c * P[0] + sn * P[2], sh[1] + P[1], sh[2] - sn * P[0] + c * P[2]];
    }
    left.weight = st.left;
  }, 60);

  return { ids, draw, put, swing, state: st, get held() { return st.held; }, get busy() { return st.busy; } };
}

function quatOf(m, s) {
  const a = m[0] / s, b = m[4] / s, c = m[8] / s, d = m[1] / s, e = m[5] / s, f = m[9] / s, g = m[2] / s, h = m[6] / s, i = m[10] / s, t = a + e + i;
  let q;
  if (t > 0) { const r = Math.sqrt(t + 1) * 2; q = [(h - f) / r, (c - g) / r, (d - b) / r, r / 4]; }
  else if (a > e && a > i) { const r = Math.sqrt(1 + a - e - i) * 2; q = [r / 4, (b + d) / r, (c + g) / r, (h - f) / r]; }
  else if (e > i) { const r = Math.sqrt(1 + e - a - i) * 2; q = [(b + d) / r, r / 4, (f + h) / r, (c - g) / r]; }
  else { const r = Math.sqrt(1 + i - a - e) * 2; q = [(c + g) / r, (f + h) / r, r / 4, (d - b) / r]; }
  return q;
}
