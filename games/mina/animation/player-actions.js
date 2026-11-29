import { mocapClip, mocapData, mocapSample } from './mocap/library.js';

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
  axe: { joint: 'back', position: [0.189, 0.12, 0.027], down: [-0.718, -0.694, 0.05], face: [0, 0, -1] },
  pickaxe: { joint: 'back', position: [-0.197, 0.081, 0.052], down: [0.654, -0.727, -0.21], face: [0.743, 0.669, 0.0], out: 0.05 },
  sword: { joint: 'belt', position: [0, 0, 0], down: [0.252, -0.696, -0.672], face: [1, 0, 0] },
};

export const GRIP = { blend: 0.12, end: -0.05, minSpread: 0.1, maxSpread: 0.42, aimIn: 0.3, hold: 0.2, aimOut: 0.35, wide: 0.34, close: 0.09, slide: 0.24, settle: 0.45 };

export const ARC = { ready: 20, readyCock: 15, topCock: 40, release: 0.45, down: 0.24, lift: 0.18, follow: 8, followTime: 0.12, recover: 0.3, near: 0.42, far: 0.6, ahead: 0.14, poles: [0.55, -0.6, -0.15] };

export const SWING = { clip: 'swing', as: 'axeSwing', speed: 1.15, after: 0.03, hold: 0.16, back: 0.55, ready: 12, readyCock: 10, topCock: 15, two: 9, settle: 8, extend: 0.35, aimIn: 0.3, edge: 0.11, fade: 0.2, lift: 0.2 };

export const PICK = { clip: 'pick', as: 'pickSwing', speed: 1, after: 0.04, hold: 0.07, back: 0.3, enter: 0.2, ready: 18, readyCock: 8, topCock: 85, two: 9, settle: 8, extend: 0.3, aimIn: 0.25, edge: 0.258, tip: 0.028, lift: 0.03, fade: 0.5, untwo: 4 };

export const TOOL_HEAD = { axe: 0.36, pickaxe: 0.4 };

export const CARRY = { up: [0, 0.99, 0.1], face: [0, 0, 1], along: 0.12, free: 5 };

export const HAND = { axe: { joint: 'hold.L', draw: 'draw.m', stow: 'stow.m', along: -0.05, keep: true }, pickaxe: { joint: 'tool.R', draw: 'draw', stow: 'stow', along: CARRY.along, keep: true, free: true } };

export const STRIKE = {
  chop: { clip: 'axeSwing', curve: true, plane: [0.3, 0.95, 0], top: 112, lean: -14, aim: [0, -0.35, 1], width: 0.2, height: 0.85, reach: 0.72, near: 0.22, far: 0.26, wide: 0.21, close: 0.11, ahead: 0.05, drop: 0.08, side: 10 },
  trim: { clip: 'axeSwing', curve: true, plane: [0.4, 0.92, 0], top: 108, lean: -14, aim: [0, -0.5, 1], width: 0.2, height: 0.9, reach: 0.8, near: 0.22, far: 0.26, wide: 0.21, close: 0.11, ahead: 0.05, drop: 0.08 },
  mine: { clip: 'pickSwing', curve: true, swing: PICK, plane: [0.87, 0.5, 0], top: 75, lean: 0, aim: [0, -0.6, 0.8], width: 0.2, height: 0.85, highest: 1.08, flat: 0.88, slope: 0.6, inset: 0.04, rise: 0.6, reach: 0.76, near: 0.18, far: 0.3, wide: 0.16, close: 0.15, ahead: 0, drop: 0, shift: 0.14, level: true, shrug: 10, arm: [0.34, 0.38], poles: [0.8, -0.3, -0.5], polesL: [0.2, -1, 0.3] },
  mineHigh: { clip: 'pickSwing', curve: true, swing: PICK, plane: [0.87, 0.5, 0], top: 75, lean: -4, aim: [0, -0.3, 1], width: 0.22, height: 0.85, highest: 1.08, flat: 0.88, slope: 0.6, inset: 0.04, rise: 0.6, reach: 0.76, near: 0.18, far: 0.3, wide: 0.16, close: 0.15, ahead: 0, drop: 0, shift: 0.14, level: true, shrug: 10, arm: [0.34, 0.38], poles: [0.8, -0.3, -0.5], polesL: [0.2, -1, 0.3] },
};

export const strikeOf = (kind, style = kind === 'axe' ? 'side' : 'down') => STRIKE[style === 'side' ? 'chop' : style === 'trim' ? 'trim' : style === 'high' ? 'mineHigh' : 'mine'];

export function swingTimes(cfg = SWING) {
  const d = mocapData(cfg.clip), ev = (n) => d.events.find((e) => e[1] === n)[0], k = cfg.speed;
  const capture = Math.min(d.duration, ev('impact') + cfg.after);
  return { top: ev('top') / k, impact: ev('impact') / k, capture: capture / k, hold: capture / k + cfg.hold, end: capture / k + cfg.hold + cfg.back, enter: (cfg.enter ?? 0) / k, source: (t) => Math.min(t, capture / k) * k };
}

export const axeSwingClip = () => swingClip(SWING);

export function swingClip(cfg) {
  const d = mocapData(cfg.clip), T = swingTimes(cfg), k = cfg.speed, tracks = {}, n = 14;
  const at = (arr, t) => { const x = Math.min(1, Math.max(0, t / d.duration)) * (d.keys - 1), i = Math.min(d.keys - 2, Math.floor(x)), u = x - i; return [arr[i], arr[i + 1], u]; };
  const keys = d.times.map((t) => t / k).filter((t) => t < T.capture - 1e-6).concat([T.capture]);
  const back = Array.from({ length: n }, (_, i) => T.hold + (i + 1) / n * cfg.back);
  for (const j of d.joints) {
    const q = (t) => { const [a, b, u] = at(d.quats[j], t * k); return qSlerp(a, b, u); };
    const end = q(T.capture), first = q(0);
    tracks[j] = { rotation: keys.map((t) => [t, q(t)]).concat([[T.hold, end]], back.map((t) => [t, qSlerp(end, first, smooth((t - T.hold) / cfg.back))])) };
  }
  const h = (t) => { const [a, b, u] = at(d.hips, t * k); return a.map((v, i) => v + (b[i] - v) * u); }, e = h(T.capture), f = h(0);
  tracks.hips.position = keys.map((t) => [t, h(t)]).concat([[T.hold, e]], back.map((t) => { const u = smooth((t - T.hold) / cfg.back); return [t, e.map((v, i) => v + (f[i] - v) * u)]; }));
  return { name: cfg.as, duration: T.end, loop: false, interpolation: 'linear', tracks, contacts: { 'foot.L': [[0, T.end]], 'foot.R': [[0, T.end]] }, events: [[T.top, 'top'], [T.impact, 'impact']] };
}

export function strikePlan(scene, { entity, at, from, kind, style, ground = 0 }) {
  const S = strikeOf(kind, style), dir = unit([at[0] - from[0], 0, at[2] - from[2]]);
  const filter = (c) => c.entity === entity, model = scene.world.get(entity, 'model');
  if (model?.asset?.name === 'pine') {
    const H = model.asset.bounds.max[1] - model.asset.bounds.min[1], u = Math.min(1, S.height / (0.8 * H)), r = (0.11 + H * 0.012) * (1 - u) + 0.05 * u;
    const right = [-dir[2], 0, dir[0]], a = (S.side ?? 0) * RAD, out = [right[0] * Math.cos(a) - dir[0] * Math.sin(a), 0, right[2] * Math.cos(a) - dir[2] * Math.sin(a)];
    const point = [at[0] + out[0] * r, ground + S.height, at[2] + out[2] * r];
    return { point, spot: [point[0] - dir[0] * S.reach, ground, point[2] - dir[2] * S.reach], face: Math.atan2(dir[0], dir[2]) };
  }
  if (S.swing === PICK) {
    const ray = (o, d) => scene.physics.raycast(o, d, 8, { filter, triggers: false }), plan = (point) => { const r = S.reach + Math.max(0, point[1] - ground - 0.75) * S.rise; return { point, spot: [point[0] - dir[0] * r, ground, point[2] - dir[2] * r], face: Math.atan2(dir[0], dir[2]) }; };
    for (const [most, least] of [[S.height, S.flat], [S.height + 0.05, S.slope], [S.highest, S.flat]]) for (let u = -2; u <= 2; u += 0.03) {
      const hit = ray([at[0] + dir[0] * u, ground + 4, at[2] + dir[2] * u], [0, -1, 0]);
      if (!hit || hit.point[1] - ground > most || hit.normal[1] < least) continue;
      const deep = ray([at[0] + dir[0] * (u + S.inset), ground + 4, at[2] + dir[2] * (u + S.inset)], [0, -1, 0]);
      return plan((deep && deep.point[1] - ground <= most + 0.02 && deep.normal[1] >= least ? deep : hit).point.slice());
    }
    for (let h = S.height; h > 0.2; h -= 0.03) {
      const hit = ray([at[0] - dir[0] * 4, ground + h, at[2] - dir[2] * 4], dir);
      if (hit && hit.normal[1] >= S.slope) return plan(hit.point.slice());
    }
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
  return [mocapClip('chop'), mocapClip('mine'), axeSwingClip(), swingClip(PICK), mocapClip('draw'), mocapClip('stow'), mocapClip('draw.m'), mocapClip('stow.m')];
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
  const st = { held: null, busy: null, two: 0, twoGoal: 0, slide: null, strike: null, lean: 0, run: 0, port: false };
  const TIMES = new Map(), timesOf = (cfg) => { if (!TIMES.has(cfg)) TIMES.set(cfg, swingTimes(cfg)); return TIMES.get(cfg); };
  const cfgOf = (S = st.strike) => S?.swing || SWING, T = timesOf(SWING), arcLen = (cfg, t) => mocapSample(cfg.clip, 'arc', timesOf(cfg).source(t));

  const frameOf = (eid) => { const t = world.get(eid, 'transform'); return { p: t.position.slice(), q: t.rotation.length === 4 ? t.rotation.slice() : [0, 0, 0, 1] }; };
  const jointFrame = (name) => { const M = anim.jointMatrix(name), s = Math.hypot(M[0], M[1], M[2]) || 1; return { p: [M[12], M[13], M[14]], q: quatOf(M, s) }; };
  const relTo = (joint, eid) => { const j = jointFrame(joint), w = frameOf(eid), iq = [-j.q[0], -j.q[1], -j.q[2], j.q[3]]; return { p: qRot(iq, sub(w.p, j.p)), q: qMul(iq, w.q) }; };
  const handOf = (kind) => HAND[kind] || HAND.pickaxe;
  const bodyYaw = () => (motion.state && Number.isFinite(motion.state.vis) ? motion.state.vis : (world.get(id, 'transform').rotation[1] || 0) * RAD);
  const carryPose = (kind = st.held) => {
    const H = handOf(kind), R = jointFrame(H.joint);
    const yaw = bodyYaw(), Y = unit(rotY(CARRY.up, yaw)), Z = rotY(CARRY.face, yaw), free = { p: sub(R.p, scale(Y, H.along)), q: basisQuat(Y, Z), R };
    if (H.keep && st.carryRel) {
      const q = qMul(R.q, st.carryRel.q), kept = { p: add(R.p, qRot(R.q, st.carryRel.p)), q, R }, w = smooth(st.freeW || 0);
      if (w <= 0.001) return kept;
      const inv = (a) => [-a[0], -a[1], -a[2], a[3]], hk = qRot(inv(kept.q), sub(R.p, kept.p)), hf = qRot(inv(free.q), sub(R.p, free.p)), qb = qSlerp(kept.q, free.q, w);
      return { p: sub(R.p, qRot(qb, add(scale(hk, 1 - w), scale(hf, w)))), q: qb, R };
    }
    return free;
  };
  const toHand = (kind) => {
    if (handOf(kind).keep) {
      const joint = handOf(kind).joint, w = frameOf(ids[kind]), Y = qRot(w.q, [0, 1, 0]), h = jointFrame(joint).p, u = Math.max(GRIP.end - 0.02, Math.min(0.3, dot(sub(h, w.p), Y))), p = add(w.p, sub(h, add(w.p, scale(Y, u))));
      const from = relTo(joint, ids[kind]), j = jointFrame(joint), iq = [-j.q[0], -j.q[1], -j.q[2], j.q[3]];
      st.carryRel = { p: qRot(iq, sub(p, j.p)), q: from.q };
      st.slide = { kind, joint, from, to: st.carryRel, t: 0 };
      return;
    }
    const c = carryPose(kind), iq = [-c.R.q[0], -c.R.q[1], -c.R.q[2], c.R.q[3]], joint = handOf(kind).joint;
    st.slide = { kind, joint, from: relTo(joint, ids[kind]), to: { p: qRot(iq, sub(c.p, c.R.p)), q: qMul(iq, c.q) }, t: 0 };
  };
  const toBack = (kind) => { const S = STOW[kind]; st.slide = { kind, joint: S.joint, from: relTo(S.joint, ids[kind]), to: { p: S.position, q: stowRot(kind) }, t: 0, out: S.out || 0 }; };
  const once = (layer, clip, events = {}, { late = 0, stop = true } = {}) => new Promise((resolve) => {
    const offs = Object.entries(events).map(([name, fn]) => anim.on(name, (n, info) => { if (info.clip === clip) fn(); }));
    const dur = anim.clip(clip).duration;
    anim.play(clip, { layer, inertialize: 0.3, fade: 0.3, restart: true, time: late, onEnd: (S) => { offs.forEach((o) => o()); if (stop) anim.stop(layer, 0.35); resolve(Math.max(0, S.time + (st.dt || 0) - dur) * 0); } });
  });
  const draw = async (kind, style = null) => {
    if (st.held === kind) return;
    if (st.held) await put();
    const my = st.run, H = handOf(kind);
    st.busy = 'draw';
    await once('reach', H.draw, { grab: () => { if (my !== st.run) return; toHand(kind); st.held = kind; if (style) { st.strike = strikeOf(kind, style); st.strikeT = st.rest = timesOf(cfgOf()).enter || timesOf(cfgOf()).end; st.point = null; st.twoGoal = 1; } } });
    if (my === st.run) st.busy = null;
  };
  const put = async () => {
    if (!st.held) return;
    const kind = st.held, my = st.run;
    release(true);
    st.busy = 'stow';
    await once('reach', handOf(kind).stow, { release: () => { if (my === st.run) { toBack(kind); st.held = null; } } });
    if (my === st.run) st.busy = null;
  };
  const swing = async (kind, onImpact, style = kind === 'axe' ? 'side' : 'down', point = null, { keep = false } = {}) => {
    const my = st.run, s = strikeOf(kind, style);
    if (st.held !== kind) await draw(kind, s.curve ? style : null);
    if (my !== st.run) return 0;
    const C = timesOf(cfgOf(s)), holding = strikeState()?.clip?.name === s.clip, late = s.curve && C.enter && !(st.strike === s && holding) ? C.enter : 0;
    st.busy = kind; st.strike = s; st.twoGoal = 1; st.strikeT = late; st.rest = C.end; st.point = point; st.port = false;
    st.impactT = s.curve ? C.impact : (mocapData(s.clip).events.find((e) => e[1] === 'impact') || [0.9])[0];
    await once('strike', s.clip, { impact: () => { if (my === st.run) onImpact?.(); } }, { stop: !(keep && s.curve), late });
    if (my !== st.run) return 0;
    if (!keep) { st.twoGoal = 0; st.point = null; }
    st.busy = null;
    return 0;
  };
  const release = (full = false) => {
    anim.stop('strike', cfgOf().fade ?? SWING.fade);
    st.point = null;
    if (!full && st.strike?.swing) st.rest = timesOf(cfgOf()).enter || st.rest;
    if (full || !st.strike?.curve) { st.twoGoal = 0; st.port = false; } else st.port = true;
  };

  const aimR = anim.ik('aim.R', { chain: ['upperarm.R', 'forearm.R', 'hand.R'], target: [0, 0, 0], pole: [0, 0, 0], weight: 0 });
  const gripL = anim.ik('grip.L', { chain: ['upperarm.L', 'forearm.L', 'hand.L'], target: [0, 0, 0], pole: [0, 0, 0], weight: 0 });
  const offset = (a, from, to) => { const p = a.jointPosition(from), q = a.jointPosition(to); return sub(p, q); };
  const spreadAt = (dt, wide) => (dt < -GRIP.slide ? wide : dt < 0 ? GRIP.close + (wide - GRIP.close) * (1 - smooth(1 + dt / GRIP.slide)) : GRIP.close + (wide - GRIP.close) * smooth((dt - GRIP.hold) / GRIP.settle));
  const curveSpread = (t, wide, close) => { const T = timesOf(cfgOf()); return t <= T.top ? close + (wide - close) * smooth(t / T.top) : t <= T.impact ? close + (wide - close) * smooth((T.impact - t) / GRIP.slide) : close; };
  const curveAt = (t, impact, top) => {
    const C = cfgOf(), T = timesOf(C), ARCLEN = (x) => arcLen(C, x), ready = impact + C.ready, sTop = ARCLEN(T.top), sHit = ARCLEN(T.impact);
    if (t <= T.top) { const u = smooth(ARCLEN(t) / sTop); return [ready + (top - ready) * u, C.readyCock + (C.topCock - C.readyCock) * u]; }
    if (t <= T.impact) { const u = (ARCLEN(t) - sTop) / Math.max(1e-6, sHit - sTop); return [top + (impact - top) * u, C.topCock * (1 - smooth((u - ARC.release) / (1 - ARC.release)))]; }
    if (t <= T.hold) return [impact, 0];
    const u = smooth((t - T.hold) / C.back);
    return [impact + (ready - impact) * u, C.readyCock * u];
  };
  const arcAt = (t, ti, dur, impact, top) => {
    if (st.strike.curve) return curveAt(t, impact, top);
    const tTop = ti - ARC.down, tLift = Math.max(0.05, tTop - ARC.lift * 2.4);
    if (t < tLift) return [ARC.ready, ARC.readyCock];
    if (t < tTop) { const u = smooth((t - tLift) / (tTop - tLift)); return [ARC.ready + (top - ARC.ready) * u, ARC.readyCock + (ARC.topCock - ARC.readyCock) * u]; }
    if (t < ti) { const u = (t - tTop) / ARC.down, e = u * u; return [top + (impact - top) * e, ARC.topCock * (1 - e)]; }
    if (t < ti + ARC.followTime) { const u = smooth((t - ti) / ARC.followTime); return [impact - ARC.follow * u, 0]; }
    const u = smooth((t - ti - ARC.followTime) / Math.max(0.05, Math.min(ARC.recover, dur - ti - ARC.followTime)));
    return [impact - ARC.follow + (ARC.ready - impact + ARC.follow) * u, ARC.readyCock * u];
  };
  const strikeState = () => st.strike && anim.layer('strike').states.find((x) => x.clip?.name === st.strike.clip && x.target > 0);
  const strikeFrame = (a) => {
    const yaw = bodyYaw(), S = st.strike, C = cfgOf(S), TC = timesOf(C), tipAlong = C.tip || 0, edge = C.edge;
    const sl = a.jointPosition('upperarm.L'), sr = a.jointPosition('upperarm.R');
    const n0 = unit(rotY(S.plane, yaw)), up0 = unit(sub([0, 1, 0], scale(n0, n0[1]))), fwd0 = unit(cross(n0, up0)), pivot = add(add(scale(add(sl, sr), 0.5), add(scale(fwd0, S.ahead ?? ARC.ahead), [0, -(S.drop || 0), 0])), rotY([-(S.shift || 0), 0, 0], yaw));
    let n = n0, up = up0, fwd = fwd0, hit = null, tilt = 0;
    const toHead = TOOL_HEAD[st.held] - GRIP.end;
    if (S.curve) {
      const d = st.point ? sub(st.point, pivot) : rotY(S.aim, yaw), m = unit(cross(up0, unit(d)));
      if (dot(m, n0) > 0.3) n = m;
      if (st.point) {
        const D = Math.hypot(...d), along = Math.sqrt(Math.max(0, D * D - edge * edge));
        hit = Math.min(S.far + 0.06, Math.max(0.12, along - toHead - tipAlong));
        tilt = Math.atan2(edge, hit + toHead + tipAlong) / RAD;
      }
    }
    if (S.curve) {
      const k = st.nS ? 1 - Math.exp(-C.settle * (st.dt || 0)) : 1, lw = qRot([0, Math.sin(-yaw / 2), 0, Math.cos(-yaw / 2)], n);
      st.nS = unit(st.nS ? add(st.nS, scale(sub(lw, st.nS), k)) : lw);
      n = unit(qRot([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], st.nS)); up = unit(sub(up0, scale(n, dot(up0, n)))); fwd = unit(cross(n, up));
    }
    const radial = (deg) => { const r = deg * RAD; return add(scale(fwd, Math.cos(r)), scale(up, Math.sin(r))); };
    const toPoint = st.point ? sub(st.point, pivot) : rotY(S.aim, yaw), inPlane = sub(toPoint, scale(n, dot(toPoint, n)));
    const want = Math.atan2(dot(inPlane, up), dot(inPlane, fwd)) / RAD + (C === SWING ? 0 : tilt);
    st.impactA = st.impactA == null || !S.curve ? want : st.impactA + (want - st.impactA) * (1 - Math.exp(-C.settle * (st.dt || 0)));
    const impact = st.impactA, tI = st.impactT ?? TC.impact;
    const now = st.strikeT, dur = anim.clip(S.clip).duration, [phi, cock] = arcAt(now, tI, dur, impact, S.top);
    const near = S.near ?? ARC.near, far = S.far ?? ARC.far, reach = S.curve ? near + ((hit ?? far) - near) * smooth(1 - Math.abs(now - tI) / C.extend) : near + (far - near) * smooth((ARC.ready + 40 - phi) / 80);
    st.rise = S.curve ? Math.max(0, Math.min(1, phi / S.top)) ** 2 : 0;
    const Ya = radial(phi + cock), Za = unit(cross(S.level ? unit([n[0], 0, n[2]]) : n, Ya)), dt = now - tI, sp = S.curve ? (st.port ? S.close : curveSpread(now, S.wide, S.close)) : spreadAt(dt, S.wide ?? GRIP.wide);
    const w = !st.point ? 0 : dt < 0 ? smooth(1 + dt / (S.curve ? C.aimIn : GRIP.aimIn)) : dt < (S.curve ? C.hold : GRIP.hold) ? 1 : 1 - smooth((dt - (S.curve ? C.hold : GRIP.hold)) / GRIP.aimOut);
    const L = add(add(add(pivot, scale(radial(phi), reach)), [0, S.curve ? C.lift * Math.max(0, Math.min(1, phi / S.top)) ** 2 : 0, 0]), rotY([-(S.side || 0) * st.rise, 0, 0], yaw)), Y = Ya, Z = Za;
    const head = S.curve && hit != null ? add(add(pivot, scale(radial(impact), hit + toHead + tipAlong)), scale(unit(cross(S.level ? unit([n[0], 0, n[2]]) : n, radial(impact))), edge)) : add(L, scale(Y, toHead)), delta = st.point ? scale(sub(st.point, head), w) : [0, 0, 0];
    let Lf = add(L, delta), spR = sp;
    if (S.arm) {
      const [aL, aR] = S.arm, toward = (p, c, r) => { const v = sub(p, c), l = Math.hypot(...v); return l > r ? add(c, scale(v, r / l)) : p; };
      for (let i = 0; i < 6; i++) {
        Lf = toward(Lf, sl, aL);
        const o = sub(Lf, sr), b = dot(o, Y), c = dot(o, o) - aR * aR, disc = b * b - c;
        spR = disc >= 0 ? Math.max(S.close - 0.015, Math.min(sp, -b + Math.sqrt(disc))) : S.close - 0.015;
        const R = add(Lf, scale(Y, spR)), e = Math.hypot(...sub(R, sr)) - aR;
        if (e <= 0.002) break;
        Lf = add(Lf, scale(unit(sub(sr, R)), e));
      }
    }
    return S.arm ? { Y, Z, L: Lf, R: add(Lf, scale(Y, spR)), aim: w, yaw } : { Y, Z, L: add(L, delta), R: add(L, add(scale(Y, sp), delta)), aim: w, yaw };
  };
  anim.goal('toolAim', { type: 'toolAim', weight: 1, solve(a) {
    const k = st.strike && st.held && !st.slide ? smooth(st.two) : 0;
    if (k <= 0.001) { aimR.weight = 0; gripL.weight = 0; st.frame = null; return; }
    const f = st.frame = strikeFrame(a);
    f.k = k;
    aimR.target = add(f.R, offset(a, 'hand.R', 'tool.R')); aimR.weight = k;
    gripL.target = add(f.L, offset(a, 'hand.L', 'hold.L')); gripL.weight = k;
    const P = st.strike.poles || ARC.poles, pole = (joint, base, target) => {
      const S = a.jointPosition(joint), d = unit(sub(target, S)), p = sub(base, scale(d, dot(base, d)));
      return add(S, scale(unit(add(p, scale(base, 0.15))), 0.5));
    };
    const own = (side, base) => (st.strike.poles ? unit(add(scale(base, k), scale(unit(sub(a.jointPosition('forearm.' + side), a.jointPosition('upperarm.' + side))), 1 - k))) : base);
    aimR.pole = pole('upperarm.R', own('R', rotY([-P[0], P[1], P[2]], f.yaw)), aimR.target);
    const PL = st.strike.polesL || P;
    gripL.pole = pole('upperarm.L', own('L', rotY([PL[0], PL[1], PL[2]], f.yaw)), gripL.target);
  } });
  const toolPose = () => {
    const c = carryPose(), carryY = qRot(c.q, [0, 1, 0]), carryZ = qRot(c.q, [0, 0, 1]), f = st.frame;
    if (!f) return { p: c.p, Y: carryY, Z: carryZ };
    const L = anim.jointPosition('hold.L'), p = add(L, scale(f.Y, -GRIP.end));
    if (st.strike?.swing === PICK) {
      const q2 = basisQuat(f.Y, f.Z), qb = qSlerp(c.q, q2, f.k), R = anim.jointPosition('tool.R'), inv = (a) => [-a[0], -a[1], -a[2], a[3]];
      const hc = qRot(inv(c.q), sub(R, c.p)), h2 = [0, qRot(inv(q2), sub(R, p))[1], 0];
      return { p: sub(R, qRot(qb, add(scale(hc, 1 - f.k), scale(h2, f.k)))), q: qb };
    }
    return { p: add(scale(c.p, 1 - f.k), scale(p, f.k)), Y: unit(add(scale(carryY, 1 - f.k), scale(f.Y, f.k))), Z: unit(add(scale(carryZ, 1 - f.k), scale(f.Z, f.k))) };
  };
  delete anim.goals['aim.R']; delete anim.goals['grip.L'];
  const order = Object.entries(anim.goals), at = order.findIndex(([n]) => n === 'toolAim');
  order.splice(at + 1, 0, ['aim.R', aimR], ['grip.L', gripL]);
  for (const k of Object.keys(anim.goals)) delete anim.goals[k];
  for (const [k, g] of order) anim.goals[k] = g;

  scene.system((w, dt) => {
    st.dt = dt;
    motion.carry = st.held ? 1 : 0;
    motion.busy = !!st.busy || !!motion.seated;
    st.freeW = (st.freeW || 0) + ((st.held && HAND[st.held]?.free && !st.twoGoal && st.busy !== 'stow' && st.busy !== 'draw' && !st.slide ? 1 : 0) - (st.freeW || 0)) * (1 - Math.exp(-CARRY.free * dt));
    if (!st.slide) st.two += (st.twoGoal - st.two) * (1 - Math.exp(-(st.twoGoal ? cfgOf().two : cfgOf().untwo ?? cfgOf().two) * dt));
    if (st.strike) { const S = strikeState(); st.strikeT = S ? S.time : st.strike.curve ? st.rest ?? timesOf(cfgOf()).end : st.strikeT + dt; }
    st.lean += ((st.twoGoal && st.strike && !st.port ? st.strike.lean : 0) - st.lean) * (1 - Math.exp(-6 * dt));
    motion.spineBias = st.lean;
    motion.protract = st.held && st.strike?.protract ? st.strike.protract * smooth(st.two) : 0;
    motion.shrug = st.held && st.strike?.shrug && !st.port ? st.strike.shrug * smooth(st.two) * (st.rise || 0) : 0;
    if (st.slide) {
      const s = st.slide; s.t = Math.min(1, s.t + dt / GRIP.blend);
      const e = smooth(s.t);
      anim.attach(ids[s.kind], s.joint, { position: s.from.p.map((v, i) => v + (s.to.p[i] - v) * e - (i === 2 ? (s.out || 0) * Math.sin(Math.PI * e) : 0)), rotation: qSlerp(s.from.q, s.to.q, e) });
      if (s.t >= 1) st.slide = null;
    }
  }, 40);

  scene.system(() => {
    if (!st.held || st.slide) return;
    const P = toolPose();
    anim.detach(ids[st.held]);
    const t = world.get(ids[st.held], 'transform');
    t.position[0] = P.p[0]; t.position[1] = P.p[1]; t.position[2] = P.p[2];
    t.rotation = P.q || basisQuat(P.Y, P.Z);
  }, 55);

  return { ids, draw, put, swing, release, state: st, get held() { return st.held; }, get busy() { return st.busy; } };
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
