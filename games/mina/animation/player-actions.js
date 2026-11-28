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
  axe: { joint: 'back', position: [0.246, 0.271, 0.12], down: [-0.611, -0.782, -0.119], face: [0, 0, -1] },
  pickaxe: { joint: 'back', position: [-0.275, 0.28, 0.068], down: [0.581, -0.8, -0.148], face: [0.809, 0.588, 0] },
  sword: { joint: 'belt', position: [0, 0, 0], down: [0.149, -0.565, -0.811], face: [1, 0, 0] },
};

export const GRIP = { blend: 0.12, end: -0.05, minSpread: 0.1, maxSpread: 0.42, aimIn: 0.3, hold: 0.2, aimOut: 0.35, wide: 0.34, close: 0.09, slide: 0.24, settle: 0.45 };

export const ARC = { ready: 20, readyCock: 15, topCock: 40, down: 0.24, lift: 0.18, follow: 8, followTime: 0.12, recover: 0.3, near: 0.42, far: 0.6, ahead: 0.14, poles: [0.55, -0.6, -0.15] };

export const TOOL_HEAD = { axe: 0.5, pickaxe: 0.56 };

export const CARRY = { up: [0, 0.93, 0.36], face: [0, 0, 1], along: 0.36 };

export const STRIKE = {
  chop: { clip: 'mine', plane: [0.71, 0.71, 0], top: 125, cock: 30, lean: -14, aim: [0, -0.1, 1], width: 0.2, height: 0.85, reach: 0.62 },
  trim: { clip: 'mine', plane: [0.5, 0.87, 0], top: 115, cock: 30, lean: -18, aim: [0, -0.3, 1], width: 0.2, height: 0.9, reach: 0.8 },
  mine: { clip: 'mine', plane: [1, 0, 0], top: 150, cock: -40, lean: 0, aim: [0, -0.65, 0.76], width: 0.2, height: 0.55, reach: 0.6 },
  mineHigh: { clip: 'mine', plane: [1, 0, 0], top: 150, cock: -40, lean: -10, aim: [0, 0.05, 1], width: 0.22, height: 0.9, reach: 0.62 },
};

export const strikeOf = (kind, style = kind === 'axe' ? 'side' : 'down') => STRIKE[style === 'side' ? 'chop' : style === 'trim' ? 'trim' : style === 'high' ? 'mineHigh' : 'mine'];

export function strikePlan(scene, { entity, at, from, kind, style, ground = 0 }) {
  const S = strikeOf(kind, style), dir = unit([at[0] - from[0], 0, at[2] - from[2]]);
  const filter = (c) => c.entity === entity, model = scene.world.get(entity, 'model');
  if (model?.asset?.name === 'pine') {
    const H = model.asset.bounds.max[1] - model.asset.bounds.min[1], u = Math.min(1, S.height / (0.8 * H)), r = (0.11 + H * 0.012) * (1 - u) + 0.05 * u;
    const point = [at[0] - dir[0] * r, ground + S.height, at[2] - dir[2] * r];
    return { point, spot: [point[0] - dir[0] * S.reach, ground, point[2] - dir[2] * S.reach], face: Math.atan2(dir[0], dir[2]) };
  }
  for (let h = S.height; h > 0.15; h -= 0.08) {
    const o = [at[0] - dir[0] * 4, ground + h, at[2] - dir[2] * 4], hit = scene.physics.raycast(o, dir, 8, { filter, triggers: false });
    if (!hit) continue;
    const point = hit.point.slice();
    return { point, spot: [point[0] - dir[0] * S.reach, ground, point[2] - dir[2] * S.reach], face: Math.atan2(dir[0], dir[2]) };
  }
  return null;
}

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
  const st = { held: null, busy: null, two: 0, twoGoal: 0, slide: null, strike: null, lean: 0, run: 0 };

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
    anim.play(clip, { layer, inertialize: 0.3, fade: 0.3, restart: true, onEnd: () => { offs.forEach((o) => o()); anim.stop(layer, 0.35); resolve(); } });
  });
  const draw = async (kind) => {
    if (st.held === kind) return;
    if (st.held) await put();
    const my = st.run;
    st.busy = 'draw';
    await once('reach', 'draw', { grab: () => { if (my === st.run) { toHand(kind); st.held = kind; } } });
    if (my === st.run) st.busy = null;
  };
  const put = async () => {
    if (!st.held) return;
    const kind = st.held, my = st.run;
    st.busy = 'stow';
    await once('reach', 'stow', { release: () => { if (my === st.run) { toBack(kind); st.held = null; } } });
    if (my === st.run) st.busy = null;
  };
  const swing = async (kind, onImpact, style = kind === 'axe' ? 'side' : 'down', point = null) => {
    const my = st.run;
    await draw(kind);
    if (my !== st.run) return;
    const s = strikeOf(kind, style);
    st.busy = kind; st.strike = s; st.twoGoal = 1; st.strikeT = 0; st.point = point; st.impactT = (mocapData(s.clip).events.find((e) => e[1] === 'impact') || [0.9])[0];
    await once('strike', s.clip, { impact: () => { if (my === st.run) onImpact?.(); } });
    if (my !== st.run) return;
    st.twoGoal = 0; st.busy = null; st.point = null;
  };

  const aimR = anim.ik('aim.R', { chain: ['upperarm.R', 'forearm.R', 'hand.R'], target: [0, 0, 0], pole: [0, 0, 0], weight: 0 });
  const gripL = anim.ik('grip.L', { chain: ['upperarm.L', 'forearm.L', 'hand.L'], target: [0, 0, 0], pole: [0, 0, 0], weight: 0 });
  const offset = (a, from, to) => { const p = a.jointPosition(from), q = a.jointPosition(to); return sub(p, q); };
  const spreadAt = (dt) => (dt < -GRIP.slide ? GRIP.wide : dt < 0 ? GRIP.close + (GRIP.wide - GRIP.close) * (1 - smooth(1 + dt / GRIP.slide)) : GRIP.close + (GRIP.wide - GRIP.close) * smooth((dt - GRIP.hold) / GRIP.settle));
  const arcAt = (t, ti, dur, impact, top) => {
    const tTop = ti - ARC.down, tLift = Math.max(0.05, tTop - ARC.lift * 2.4), tBack = ti + ARC.followTime + ARC.recover;
    if (t < tLift) return [ARC.ready, ARC.readyCock];
    if (t < tTop) { const u = smooth((t - tLift) / (tTop - tLift)); return [ARC.ready + (top - ARC.ready) * u, ARC.readyCock + (ARC.topCock - ARC.readyCock) * u]; }
    if (t < ti) { const u = (t - tTop) / ARC.down, e = u * u; return [top + (impact - top) * e, ARC.topCock * (1 - e)]; }
    if (t < ti + ARC.followTime) { const u = smooth((t - ti) / ARC.followTime); return [impact - ARC.follow * u, 0]; }
    const u = smooth((t - ti - ARC.followTime) / Math.max(0.05, Math.min(ARC.recover, dur - ti - ARC.followTime)));
    return [impact - ARC.follow + (ARC.ready - impact + ARC.follow) * u, ARC.readyCock * u];
  };
  const strikeFrame = (a) => {
    const yaw = (world.get(id, 'transform').rotation[1] || 0) * RAD, S = st.strike;
    const sl = a.jointPosition('upperarm.L'), sr = a.jointPosition('upperarm.R');
    const n = unit(rotY(S.plane, yaw)), up = unit(sub([0, 1, 0], scale(n, n[1]))), fwd = unit(cross(n, up)), pivot = add(scale(add(sl, sr), 0.5), scale(fwd, ARC.ahead));
    const radial = (deg) => { const r = deg * RAD; return add(scale(fwd, Math.cos(r)), scale(up, Math.sin(r))); };
    const toPoint = st.point ? sub(st.point, pivot) : rotY(S.aim, yaw), inPlane = sub(toPoint, scale(n, dot(toPoint, n)));
    const impact = Math.atan2(dot(inPlane, up), dot(inPlane, fwd)) / RAD;
    const dur = mocapData(S.clip).duration, [phi, cock] = arcAt(st.strikeT, st.impactT, dur, impact, S.top);
    const reach = ARC.near + (ARC.far - ARC.near) * smooth((ARC.ready + 40 - phi) / 80);
    const Ya = radial(phi + cock), Za = unit(cross(n, Ya)), dt = st.strikeT - st.impactT, sp = spreadAt(dt);
    const w = dt < 0 ? smooth(1 + dt / GRIP.aimIn) : dt < GRIP.hold ? 1 : 1 - smooth((dt - GRIP.hold) / GRIP.aimOut);
    const L = add(pivot, scale(radial(phi), reach)), Y = Ya, Z = Za;
    const head = add(L, scale(Y, TOOL_HEAD[st.held] - GRIP.end)), delta = st.point ? scale(sub(st.point, head), w) : [0, 0, 0];
    return { Y, Z, L: add(L, delta), R: add(L, add(scale(Y, sp), delta)), aim: w, yaw };
  };
  anim.goal('toolAim', { type: 'toolAim', weight: 1, solve(a) {
    const k = st.strike && st.held && !st.slide ? smooth(st.two) : 0;
    if (k <= 0.001) { aimR.weight = 0; gripL.weight = 0; st.frame = null; return; }
    const f = st.frame = strikeFrame(a);
    f.k = k;
    aimR.target = add(f.R, offset(a, 'hand.R', 'tool.R')); aimR.weight = k;
    gripL.target = add(f.L, offset(a, 'hand.L', 'hold.L')); gripL.weight = k;
    const P = ARC.poles;
    aimR.pole = add(a.jointPosition('upperarm.R'), rotY([-P[0], P[1], P[2]], f.yaw));
    gripL.pole = add(a.jointPosition('upperarm.L'), rotY([P[0], P[1], P[2]], f.yaw));
  } });
  const toolPose = () => {
    const c = carryPose(), carryY = qRot(c.q, [0, 1, 0]), carryZ = qRot(c.q, [0, 0, 1]), f = st.frame;
    if (!f) return { p: c.p, Y: carryY, Z: carryZ };
    const L = anim.jointPosition('hold.L'), p = add(L, scale(f.Y, -GRIP.end));
    return { p: add(scale(c.p, 1 - f.k), scale(p, f.k)), Y: unit(add(scale(carryY, 1 - f.k), scale(f.Y, f.k))), Z: unit(add(scale(carryZ, 1 - f.k), scale(f.Z, f.k))) };
  };
  delete anim.goals['aim.R']; delete anim.goals['grip.L'];
  const order = Object.entries(anim.goals), at = order.findIndex(([n]) => n === 'toolAim');
  order.splice(at + 1, 0, ['aim.R', aimR], ['grip.L', gripL]);
  for (const k of Object.keys(anim.goals)) delete anim.goals[k];
  for (const [k, g] of order) anim.goals[k] = g;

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
    const T = toolPose();
    anim.detach(ids[st.held]);
    const t = world.get(ids[st.held], 'transform');
    t.position[0] = T.p[0]; t.position[1] = T.p[1]; t.position[2] = T.p[2];
    t.rotation = basisQuat(T.Y, T.Z);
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
