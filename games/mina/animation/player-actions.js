import { mocapClip, mocapData } from './mocap/library.js';

const RAD = Math.PI / 180;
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
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const axisRot = (v, n, a) => { const c = Math.cos(a), s = Math.sin(a), d = dot(n, v), x = cross(n, v); return [v[0] * c + x[0] * s + n[0] * d * (1 - c), v[1] * c + x[1] * s + n[1] * d * (1 - c), v[2] * c + x[2] * s + n[2] * d * (1 - c)]; };
const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]; };

export function basisQuat(y, z) {
  y = unit(y); z = unit(sub(z, scale(y, dot(z, y)))); const x = cross(y, z);
  const m00 = x[0], m01 = y[0], m02 = z[0], m10 = x[1], m11 = y[1], m12 = z[1], m20 = x[2], m21 = y[2], m22 = z[2], t = m00 + m11 + m22;
  let q;
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4]; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s]; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s]; }
  return q;
}

export const STOW = {
  axe: { joint: 'back', position: [-0.12, 0.17, -0.035], down: [0.36, -0.93, 0.02], face: [0, 0, -1] },
  pickaxe: { joint: 'back', position: [-0.075, 0.19, -0.005], down: [0.2, -0.98, -0.02], face: [0.98, 0.2, 0] },
  sword: { joint: 'hips', position: [0.205, 0.07, -0.02], down: [0.12, -0.75, 0.65], face: [1, 0, 0] },
};

export const GRIP = { blend: 0.12 };

export const CARRY = { up: [0, 0.93, 0.36], face: [0, 0, 1], along: 0.36 };

export const STRIKE = {
  chop: { clip: 'chop', plane: [0.25, 0.97, 0], cock: 30, lean: 0, aim: [0, -0.1, 1], width: 0.2 },
  mine: { clip: 'mine', plane: [1, 0, 0], cock: -40, lean: 0, aim: [0, -0.65, 0.76], width: 0.2 },
  mineHigh: { clip: 'mine', plane: [1, 0, 0], cock: -40, lean: -10, aim: [0, 0.05, 1], width: 0.22 },
};

export function actionClips() {
  return [mocapClip('chop'), mocapClip('mine'), mocapClip('draw'), mocapClip('stow')];
}

export async function gearUp(scene, id, motion) {
  const anim = scene.skeleton(id), world = scene.world;
  anim.addClips(...actionClips());
  anim.layer('reach', { mask: ['spine'] });
  anim.layer('strike', {});
  const make = async (kind) => scene.add(await scene.asset('gear', { kind }), { position: [0, -50, 0], static: false, collider: false });
  const ids = { axe: await make('axe'), pickaxe: await make('pickaxe'), sword: await make('sheathed') };
  const stowRot = (kind) => basisQuat(STOW[kind].down, STOW[kind].face);
  const stow = (kind) => anim.attach(ids[kind], STOW[kind].joint, { position: STOW[kind].position, rotation: stowRot(kind) });
  for (const kind of Object.keys(ids)) stow(kind);
  const st = { held: null, busy: null, two: 0, twoGoal: 0, slide: null, strike: null, lean: 0 };

  const frameOf = (eid) => { const t = world.get(eid, 'transform'); return { p: t.position.slice(), q: t.rotation.length === 4 ? t.rotation.slice() : [0, 0, 0, 1] }; };
  const jointFrame = (name) => { const M = anim.jointMatrix(name), s = Math.hypot(M[0], M[1], M[2]) || 1; return { p: [M[12], M[13], M[14]], q: quatOf(M, s) }; };
  const relTo = (joint, eid) => { const j = jointFrame(joint), w = frameOf(eid), iq = [-j.q[0], -j.q[1], -j.q[2], j.q[3]]; return { p: qRot(iq, sub(w.p, j.p)), q: qMul(iq, w.q) }; };
  const carryPose = () => {
    const R = jointFrame('tool.R'), yaw = (world.get(id, 'transform').rotation[1] || 0) * RAD, Y = unit(rotY(CARRY.up, yaw)), Z = rotY(CARRY.face, yaw);
    return { p: sub(R.p, scale(Y, CARRY.along)), q: basisQuat(Y, Z), R };
  };
  const toHand = (kind) => {
    const c = carryPose(), iq = [-c.R.q[0], -c.R.q[1], -c.R.q[2], c.R.q[3]];
    st.slide = { kind, joint: 'tool.R', from: relTo('tool.R', ids[kind]), to: { p: qRot(iq, sub(c.p, c.R.p)), q: qMul(iq, c.q) }, t: 0 };
  };
  const toBack = (kind) => { const S = STOW[kind]; st.slide = { kind, joint: S.joint, from: relTo(S.joint, ids[kind]), to: { p: S.position, q: stowRot(kind) }, t: 0 }; };
  const once = (layer, clip, events = {}) => new Promise((resolve) => {
    const offs = Object.entries(events).map(([name, fn]) => anim.on(name, (n, info) => { if (info.clip === clip) fn(); }));
    anim.play(clip, { layer, inertialize: 0.3, restart: true, onEnd: () => { offs.forEach((o) => o()); anim.stop(layer, 0.35); resolve(); } });
  });
  const draw = async (kind) => {
    if (st.held === kind) return;
    if (st.held) await put();
    st.busy = 'draw';
    await once('reach', 'draw', { grab: () => { toHand(kind); st.held = kind; } });
    st.busy = null;
  };
  const put = async () => {
    if (!st.held) return;
    const kind = st.held;
    st.busy = 'stow';
    await once('reach', 'stow', { release: () => { toBack(kind); st.held = null; } });
    st.busy = null;
  };
  const swing = async (kind, onImpact, style = kind === 'axe' ? 'side' : 'down') => {
    await draw(kind);
    const s = STRIKE[style === 'side' ? 'chop' : style === 'high' ? 'mineHigh' : 'mine'];
    st.busy = kind; st.strike = s; st.twoGoal = 1; st.strikeT = 0; st.impactT = (mocapData(s.clip).events.find((e) => e[1] === 'impact') || [0.9])[0];
    await once('strike', s.clip, { impact: () => onImpact?.() });
    st.twoGoal = 0; st.busy = null;
  };

  scene.system((w, dt) => {
    motion.carry = st.held ? 1 : 0;
    motion.busy = !!st.busy || !!motion.seated;
    st.two += (st.twoGoal - st.two) * (1 - Math.exp(-9 * dt));
    if (st.strike) st.strikeT += dt;
    st.lean += ((st.twoGoal && st.strike ? st.strike.lean : 0) - st.lean) * (1 - Math.exp(-6 * dt));
    motion.spineBias = st.lean;
    if (st.slide) {
      const s = st.slide; s.t = Math.min(1, s.t + dt / GRIP.blend);
      const e = smooth(s.t);
      anim.attach(ids[s.kind], s.joint, { position: s.from.p.map((v, i) => v + (s.to.p[i] - v) * e), rotation: qSlerp(s.from.q, s.to.q, e) });
      if (s.t >= 1) st.slide = null;
    }
  }, 40);

  scene.system(() => {
    if (!st.held || st.slide) return;
    const c = carryPose(), R = c.R, yaw = (world.get(id, 'transform').rotation[1] || 0) * RAD;
    const carryY = qRot(c.q, [0, 1, 0]), carryZ = qRot(c.q, [0, 0, 1]);
    let Y = carryY, Z = carryZ, along = CARRY.along;
    const k = st.strike ? smooth(st.two) : 0;
    if (k > 0.001) {
      const L = anim.jointPosition('hold.L');
      const sh = scale(add(anim.jointPosition('upperarm.L'), anim.jointPosition('upperarm.R')), 0.5), arms = unit(sub(scale(add(L, R.p), 0.5), sh));
      const n = unit(rotY(st.strike.plane, yaw)), aim = unit(rotY(st.strike.aim, yaw)), a = Math.exp(-(((st.strikeT - st.impactT) / st.strike.width) ** 2));
      const swingY = axisRot(arms, n, st.strike.cock * RAD), y = unit(add(scale(swingY, 1 - a * 0.85), scale(aim, a * 0.85))), z = unit(cross(n, y));
      Y = unit(add(scale(carryY, 1 - k), scale(y, k))); Z = unit(add(scale(carryZ, 1 - k), scale(z, k))); along = CARRY.along * (1 - k);
    }
    anim.detach(ids[st.held]);
    const t = world.get(ids[st.held], 'transform'), p = sub(R.p, scale(Y, along));
    t.position[0] = p[0]; t.position[1] = p[1]; t.position[2] = p[2];
    t.rotation = basisQuat(Y, Z);
  }, 55);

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
