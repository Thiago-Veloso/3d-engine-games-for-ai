// Inverse kinematics on a posed skeleton (engine/animation/skeletal.js runs them after blending, before skinning):
// two-bone (arms, legs: analytic, with pole and end rotation kept), look-at (one joint or a chain sharing the turn,
// with an angle limit) and ground adaptation (pelvis drop + leg IK to the floor under each foot + foot alignment to the
// ground normal). Each works in the skeleton's model space; targets are world positions. `a` is a SkeletonAnimator.
import { m4 } from '../core/math.js';
import { PS, qmul, qrot, qslerp, qfromTo, modelSpace } from './skeleton.js';

const QA = new Float32Array(4), QB = new Float32Array(4), V = new Float32Array(3);
const pos = (a, j) => { const o = j * PS; return [a.model[o], a.model[o + 1], a.model[o + 2]]; };
const sub = (x, y) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);
const norm = (v) => { const l = len(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
const cross = (x, y) => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
const clamp1 = (x) => Math.max(-1, Math.min(1, x));
const axisAngle = (ax, ang, out = QA) => { const s = Math.sin(ang / 2); out[0] = ax[0] * s; out[1] = ax[1] * s; out[2] = ax[2] * s; out[3] = Math.cos(ang / 2); return out; };

/** World point -> skeleton model space (inverse of the animator's toWorld). */
export function toModel(a, p) { return m4.point(a.fromWorld, p); }
/** Model-space point -> world. */
export function toWorld(a, p) { return m4.point(a.toWorld, p); }
/** Model-space direction -> world (normalized). */
function dirToModel(a, d) { const m = a.fromWorld; return norm([m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]]); }

/** Pre-multiplies joint j's model rotation by q (a rotation about the joint in model space) and updates its subtree. */
export function rotateModel(a, j, q) {
  const s = a.skeleton, o = j * PS, p = s.parents[j];
  qmul(q, 0, a.model, o + 3, QB, 0); // new model rotation
  if (p < 0) a.pose.set(QB, o + 3);
  else { const po = p * PS; V[0] = -a.model[po + 3]; V[1] = -a.model[po + 4]; V[2] = -a.model[po + 5]; QA[0] = V[0]; QA[1] = V[1]; QA[2] = V[2]; QA[3] = a.model[po + 6]; qmul(QA, 0, QB, 0, a.pose, o + 3); }
  modelSpace(s, a.pose, a.model, j, s.end[j]);
}
/** Sets joint j's model rotation (quaternion) and updates its subtree. */
export function setModelRotation(a, j, q) {
  const s = a.skeleton, o = j * PS, p = s.parents[j];
  if (p < 0) a.pose.set(q, o + 3);
  else { const po = p * PS; QA[0] = -a.model[po + 3]; QA[1] = -a.model[po + 4]; QA[2] = -a.model[po + 5]; QA[3] = a.model[po + 6]; qmul(QA, 0, q, 0, a.pose, o + 3); }
  modelSpace(s, a.pose, a.model, j, s.end[j]);
}
/** Moves joint j by a model-space offset (its local translation changes) and updates its subtree. */
export function translateModel(a, j, d) {
  const s = a.skeleton, o = j * PS, p = s.parents[j];
  if (p < 0) { a.pose[o] += d[0]; a.pose[o + 1] += d[1]; a.pose[o + 2] += d[2]; }
  else {
    const po = p * PS; QA[0] = -a.model[po + 3]; QA[1] = -a.model[po + 4]; QA[2] = -a.model[po + 5]; QA[3] = a.model[po + 6];
    qrot(QA, 0, d, 0, V, 0);
    a.pose[o] += V[0] / a.model[po + 7]; a.pose[o + 1] += V[1] / a.model[po + 8]; a.pose[o + 2] += V[2] / a.model[po + 9];
  }
  modelSpace(s, a.pose, a.model, j, s.end[j]);
}

/**
 * Two-bone IK: root, mid, end joints (indices), target (world), optional pole (world point the middle joint bends
 * toward), weight (0..1), keepEnd (true: the end keeps its animated model rotation, e.g. a foot stays level).
 * Returns the distance left between the end joint and the target (world units of the model space).
 */
export function twoBone(a, { root, mid, end, target, pole, weight = 1, keepEnd = true, targetModel }) {
  if (weight <= 0) return 0;
  const s = a.skeleton, save = [root, mid, end].map((j) => a.pose.slice(j * PS + 3, j * PS + 7));
  const endRot = a.model.slice(end * PS + 3, end * PS + 7);
  const A = pos(a, root), B = pos(a, mid), C = pos(a, end), T = targetModel || toModel(a, target);
  const lab = len(sub(B, A)), lcb = len(sub(C, B));
  const lat = Math.max(Math.abs(lab - lcb) + 1e-4, Math.min(len(sub(T, A)), (lab + lcb) * 0.9999));
  // 1. bend the middle joint so the end is `lat` away from the root
  const ba = sub(A, B), bc = sub(C, B);
  let n = cross(ba, bc);
  if (len(n) < 1e-6) n = pole ? cross(ba, sub(toModel(a, pole), B)) : cross(ba, Math.abs(ba[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
  n = norm(n);
  const th0 = Math.acos(clamp1(dot(norm(ba), norm(bc)))), th1 = Math.acos(clamp1((lab * lab + lcb * lcb - lat * lat) / (2 * lab * lcb)));
  rotateModel(a, mid, axisAngle(n, th1 - th0));
  // 2. aim the chain at the target
  const C1 = pos(a, end);
  rotateModel(a, root, qfromTo(norm(sub(C1, A)), norm(sub(T, A)), QA));
  // 3. twist about the root-target axis so the middle joint points at the pole
  if (pole) {
    const P = toModel(a, pole), ax = norm(sub(T, A)), B2 = pos(a, mid);
    const proj = (v) => { const d = dot(v, ax); return [v[0] - ax[0] * d, v[1] - ax[1] * d, v[2] - ax[2] * d]; };
    const u = proj(sub(B2, A)), w = proj(sub(P, A));
    if (len(u) > 1e-5 && len(w) > 1e-5) {
      const un = norm(u), wn = norm(w), ang = Math.atan2(dot(cross(un, wn), ax), dot(un, wn));
      rotateModel(a, root, axisAngle(ax, ang));
    }
  }
  if (keepEnd) setModelRotation(a, end, endRot);
  if (weight < 1) {
    [root, mid, end].forEach((j, k) => qslerp(save[k], 0, a.pose, j * PS + 3, weight, a.pose, j * PS + 3));
    modelSpace(s, a.pose, a.model, root, s.end[root]);
  }
  return len(sub(pos(a, end), T));
}

/**
 * Look-at: turns a chain of joints (e.g. [spine, neck, head], each taking a share) so the last one's `axis` (local
 * forward, default +z) points at the target (world). limit: largest turn in degrees from the animated pose; weight 0..1.
 * shares: optional weights per joint (default equal; normalized).
 */
export function lookAt(a, { joints, target, axis = [0, 0, 1], limit = 75, weight = 1, shares, targetModel }) {
  if (weight <= 0 || !joints.length) return 0;
  const head = joints[joints.length - 1], T = targetModel || toModel(a, target);
  const fwd0 = [0, 0, 0]; qrot(a.model, head * PS + 3, axis, 0, fwd0, 0);
  let want = norm(sub(T, pos(a, head)));
  const total = Math.acos(clamp1(dot(norm(fwd0), want))), lim = limit * Math.PI / 180;
  if (total > lim) { // clamp: turn toward the target by `limit` at most
    const q = qfromTo(norm(fwd0), want, [0, 0, 0, 1]), part = new Float32Array(4);
    qslerp(new Float32Array([0, 0, 0, 1]), 0, q, 0, lim / total, part, 0);
    const out = [0, 0, 0]; qrot(part, 0, norm(fwd0), 0, out, 0); want = out;
  }
  const sh = shares || joints.map(() => 1), sum = sh.reduce((x, y) => x + y, 0);
  let left = sum;
  for (let k = 0; k < joints.length; k++) {
    const f = left > 0 ? sh[k] / left : 1; left -= sh[k];
    const fwd = [0, 0, 0]; qrot(a.model, head * PS + 3, axis, 0, fwd, 0);
    const q = qfromTo(norm(fwd), want, [0, 0, 0, 1]), part = new Float32Array(4);
    qslerp(new Float32Array([0, 0, 0, 1]), 0, q, 0, f * weight, part, 0);
    rotateModel(a, joints[k], part);
  }
  return Math.min(total, lim) * 180 / Math.PI;
}

/**
 * Ground adaptation: legs [{ root, mid, end, pole? (world) }], pelvis (joint), heightAt(x, z, aboveY) -> floor y,
 * maxDrop / maxRaise (world m the pelvis may move), align (0..1: feet tilt to the ground normal), smooth (s), weight.
 * Each foot keeps its animated height above the character's origin, measured from the floor under it; the pelvis
 * drops so the lowest foot can reach. state keeps the smoothed pelvis offset between updates.
 */
export function ground(a, g, dt) {
  const w = g.weight ?? 1; if (w <= 0 || !g.legs?.length) return;
  const st = g.state || (g.state = { offset: 0 }), baseY = a.toWorld[13];
  const feet = g.legs.map((l) => {
    const f = toWorld(a, pos(a, l.end)), floor = g.heightAt(f[0], f[2], f[1] + (g.probe ?? 0.6));
    const ok = Number.isFinite(floor) && floor > -1e8, ty = ok ? floor + (f[1] - baseY) : f[1];
    return { l, f, floor, ok, off: (ty - f[1]) * w };
  });
  let want = Math.min(0, ...feet.map((x) => x.off));
  if (feet.every((x) => x.off > 0)) want = Math.min(...feet.map((x) => x.off)); // every foot higher: lift (up to maxRaise)
  want = Math.max(-(g.maxDrop ?? 0.4), Math.min(g.maxRaise ?? 0, want));
  st.offset += (want - st.offset) * (g.smooth > 0 && dt > 0 ? 1 - Math.exp(-dt / g.smooth) : 1);
  if (g.pelvis !== undefined && Math.abs(st.offset) > 1e-5) translateModel(a, g.pelvis, linear(a.fromWorld, [0, st.offset, 0]));
  const up = dirToModel(a, [0, 1, 0]);
  for (const x of feet) {
    if (!x.ok) continue;
    const target = [x.f[0], x.f[1] + x.off, x.f[2]];
    twoBone(a, { root: x.l.root, mid: x.l.mid, end: x.l.end, target, pole: x.l.pole, weight: 1 });
    const align = (g.align ?? 1) * w * Math.max(0, 1 - Math.max(0, x.f[1] - baseY - (g.footHeight ?? 0.05)) / 0.25);
    if (align > 0) {
      const e = 0.12, h = (dx, dz) => g.heightAt(target[0] + dx, target[2] + dz, target[1] + (g.probe ?? 0.6));
      const hx0 = h(-e, 0), hx1 = h(e, 0), hz0 = h(0, -e), hz1 = h(0, e);
      if ([hx0, hx1, hz0, hz1].every(Number.isFinite)) {
        const nm = dirToModel(a, norm([hx0 - hx1, 2 * e, hz0 - hz1]));
        const q = qfromTo(up, nm, [0, 0, 0, 1]), part = new Float32Array(4);
        qslerp(new Float32Array([0, 0, 0, 1]), 0, q, 0, align, part, 0);
        rotateModel(a, x.l.end, part);
      }
    }
  }
}
// a world offset (vector) in model space
function linear(m, d) { return [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]]; }
