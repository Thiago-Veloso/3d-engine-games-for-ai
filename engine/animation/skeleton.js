// Skeletal animation data, pure JS (no DOM, no GPU): Skeleton (joint hierarchy in depth-first order, rest pose, skin
// palette with inverse bind matrices), poses (Float32Array, 10 floats per joint: translation 3, rotation quaternion 4,
// scale 3), pose math (blend, additive, model space, skin matrix rows) and Clip (keyed tracks per joint, sampled into a
// pose; from glTF or from code). Used by engine/animation/skeletal.js and the kit (kit.skeleton, kit.clip).
import { m4, quat, DEG } from '../core/math.js';
import { EASE } from './animation.js';

export const PS = 10; // pose stride: t xyz, r xyzw, s xyz

// ---------------- quaternion helpers on flat arrays (no allocation) ----------------
/** out[o..o+3] = a[ia..] * b[ib..] */
export function qmul(a, ia, b, ib, out, o) {
  const ax = a[ia], ay = a[ia + 1], az = a[ia + 2], aw = a[ia + 3], bx = b[ib], by = b[ib + 1], bz = b[ib + 2], bw = b[ib + 3];
  out[o] = aw * bx + ax * bw + ay * bz - az * by; out[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw; out[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
/** Rotates v (array at iv) by q (at iq) into out at o. */
export function qrot(q, iq, v, iv, out, o) {
  const x = q[iq], y = q[iq + 1], z = q[iq + 2], w = q[iq + 3], vx = v[iv], vy = v[iv + 1], vz = v[iv + 2];
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  out[o] = vx + w * tx + (y * tz - z * ty); out[o + 1] = vy + w * ty + (z * tx - x * tz); out[o + 2] = vz + w * tz + (x * ty - y * tx);
}
/** Spherical interpolation of a (at ia) toward b (at ib) by u into out at o (shortest path). */
export function qslerp(a, ia, b, ib, u, out, o) {
  let bx = b[ib], by = b[ib + 1], bz = b[ib + 2], bw = b[ib + 3];
  let d = a[ia] * bx + a[ia + 1] * by + a[ia + 2] * bz + a[ia + 3] * bw;
  if (d < 0) { d = -d; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let ka = 1 - u, kb = u;
  if (d < 0.9995) { const th = Math.acos(d), st = Math.sin(th); ka = Math.sin((1 - u) * th) / st; kb = Math.sin(u * th) / st; }
  const x = ka * a[ia] + kb * bx, y = ka * a[ia + 1] + kb * by, z = ka * a[ia + 2] + kb * bz, w = ka * a[ia + 3] + kb * bw, l = Math.hypot(x, y, z, w) || 1;
  out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l; out[o + 3] = w / l;
}
/** Rotation taking unit vector a to unit vector b (array of 4). */
export function qfromTo(a, b, out = [0, 0, 0, 1]) {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (d < -0.999999) { // opposite: any perpendicular axis
    let ax = [0, -a[2], a[1]]; if (Math.hypot(...ax) < 1e-6) ax = [-a[2], 0, a[0]];
    const l = Math.hypot(...ax); out[0] = ax[0] / l; out[1] = ax[1] / l; out[2] = ax[2] / l; out[3] = 0; return out;
  }
  const cx = a[1] * b[2] - a[2] * b[1], cy = a[2] * b[0] - a[0] * b[2], cz = a[0] * b[1] - a[1] * b[0], w = 1 + d, l = Math.hypot(cx, cy, cz, w);
  out[0] = cx / l; out[1] = cy / l; out[2] = cz / l; out[3] = w / l; return out;
}
/** Quaternion from [x, y, z] degrees (engine order: Y, then X, then Z) or a quaternion. */
export function toQuat(r) { return !r ? [0, 0, 0, 1] : r.length === 4 ? r : quat.euler(r[0] * DEG, r[1] * DEG, r[2] * DEG); }

// ---------------- skeleton ----------------
export class Skeleton {
  /**
   * joints: [{ name, parent (index into this list, -1 for a root), t: [x,y,z], r: [x,y,z,w], s: [x,y,z], tail? }] (any
   * order with valid parents; stored depth-first so every joint's subtree is contiguous). opts.palette: skin entries
   * { joints: [joint index per entry (input indices)], ibm: Float32Array(16 per entry) }; default: one entry per joint with
   * the inverse of its rest model matrix. opts.root: matrix applied to the whole skeleton (asset scale, offset).
   */
  constructor(joints, { palette, root = null } = {}) {
    // depth-first order
    const kids = joints.map(() => []), roots = [];
    joints.forEach((j, i) => (j.parent >= 0 ? kids[j.parent].push(i) : roots.push(i)));
    const order = [], visit = (i) => { order.push(i); kids[i].forEach(visit); };
    roots.forEach(visit);
    if (order.length !== joints.length) throw new Error('skeleton: joint parents form a cycle or point outside the list');
    const newIndex = new Int32Array(joints.length); order.forEach((old, i) => (newIndex[old] = i));
    const n = this.count = joints.length;
    this.names = order.map((i) => joints[i].name);
    this.parents = Int16Array.from(order.map((i) => (joints[i].parent >= 0 ? newIndex[joints[i].parent] : -1)));
    this.tails = order.map((i) => joints[i].tail || null);
    this.index = new Map();
    this.names.forEach((nm, i) => { if (!this.index.has(nm)) this.index.set(nm, i); });
    this.end = new Int32Array(n); // subtree of joint i: [i, end[i])
    for (let i = n - 1; i >= 0; i--) { if (this.end[i] === 0) this.end[i] = i + 1; const p = this.parents[i]; if (p >= 0) this.end[p] = Math.max(this.end[p], this.end[i]); }
    this.rest = new Float32Array(n * PS);
    order.forEach((old, i) => {
      const j = joints[old], o = i * PS, r = j.r || [0, 0, 0, 1], l = Math.hypot(...r) || 1, s = typeof j.s === 'number' ? [j.s, j.s, j.s] : j.s || [1, 1, 1];
      this.rest.set(j.t || [0, 0, 0], o); this.rest.set([r[0] / l, r[1] / l, r[2] / l, r[3] / l], o + 3); this.rest.set(s, o + 7);
    });
    this.root = root;
    this.restModel = modelSpace(this, this.rest, new Float32Array(n * PS));
    if (palette) {
      this.paletteJoints = Int32Array.from(palette.joints.map((j) => newIndex[j]));
      this.ibm = Float32Array.from(palette.ibm);
    } else {
      this.paletteJoints = Int32Array.from({ length: n }, (_, i) => i);
      this.ibm = new Float32Array(n * 16);
      for (let i = 0; i < n; i++) this.ibm.set(m4.invert(trsOf(this.restModel, i * PS)), i * 16);
    }
    this.paletteCount = this.paletteJoints.length;
    this.pad = 0; // largest distance of a skinned vertex from its main joint (bounds); set by the asset library
  }

  /**
   * Skeleton from code: [{ name, parent: name | null, at: [x,y,z] (model-space position) | position: [x,y,z] (local, from
   * the parent), rotation: [x,y,z] degrees | quaternion (local rest rotation), scale, tail: [x,y,z] (model-space end of the
   * bone, for automatic weights) }]. The rest pose is the bind pose.
   */
  static from(list, opts = {}) {
    const idx = new Map(list.map((j, i) => [j.name, i]));
    const model = []; // model-space position and rotation of each entry, resolved parent-first
    const resolve = (i) => {
      if (model[i]) return model[i];
      const j = list[i];
      if (j.parent != null && !idx.has(j.parent)) throw new Error(`skeleton: joint "${j.name}" has unknown parent "${j.parent}"`);
      const p = j.parent != null ? resolve(idx.get(j.parent)) : { t: [0, 0, 0], r: [0, 0, 0, 1] };
      const r = toQuat(j.rotation);
      let t;
      if (j.at) { // model-space position -> local translation (inverse of the parent's rotation)
        const d = [j.at[0] - p.t[0], j.at[1] - p.t[1], j.at[2] - p.t[2]], inv = [-p.r[0], -p.r[1], -p.r[2], p.r[3]], out = [0, 0, 0];
        qrot(inv, 0, d, 0, out, 0); t = out;
      } else t = j.position || [0, 0, 0];
      const wt = [0, 0, 0]; qrot(p.r, 0, t, 0, wt, 0);
      const wr = [0, 0, 0, 1]; qmul(p.r, 0, r, 0, wr, 0);
      model[i] = { t: [p.t[0] + wt[0], p.t[1] + wt[1], p.t[2] + wt[2]], r: wr, local: t, lr: r };
      return model[i];
    };
    return new Skeleton(list.map((j, i) => ({ name: j.name, parent: j.parent != null ? idx.get(j.parent) : -1, t: resolve(i).local, r: resolve(i).lr,
      s: j.scale, tail: j.tail })), opts);
  }

  /** Joint index by name (or index); throws with the closest names when unknown. */
  joint(name) {
    if (typeof name === 'number') return name;
    const i = this.index.get(name);
    if (i === undefined) throw new Error(`skeleton has no joint "${name}" (joints: ${this.names.slice(0, 40).join(', ')}${this.count > 40 ? '...' : ''})`);
    return i;
  }
  /**
   * Per-joint weights for a layer: names (or one name) select their subtrees with weight 1; opts.exclude removes
   * subtrees; opts.weight scales; opts.falloff: { joint: weight } overrides single joints (e.g. a spine blended in at 0.5).
   */
  mask(names, { exclude = [], weight = 1, falloff = {} } = {}) {
    const m = new Float32Array(this.count);
    for (const n of [].concat(names)) { const i = this.joint(n); m.fill(weight, i, this.end[i]); }
    for (const n of [].concat(exclude)) { const i = this.joint(n); m.fill(0, i, this.end[i]); }
    for (const [n, w] of Object.entries(falloff)) m[this.joint(n)] = w;
    return m;
  }
  /** Rest model-space position of joint i (or of a palette entry's bind pose). */
  restPosition(i) { const o = this.joint(i) * PS; return [this.restModel[o], this.restModel[o + 1], this.restModel[o + 2]]; }
  /** Bind-pose position of palette entry k (from its inverse bind matrix). */
  bindPosition(k) { const m = m4.invert(this.ibm.subarray(k * 16, k * 16 + 16)); return [m[12], m[13], m[14]]; }
}

/** Matrix of the TRS at pose[o..]. */
export function trsOf(pose, o, out = new Float32Array(16)) {
  return m4.trs([pose[o], pose[o + 1], pose[o + 2]], [pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6]], [pose[o + 7], pose[o + 8], pose[o + 9]], out);
}

// ---------------- pose math ----------------
export function copyPose(src, dst) { dst.set(src); return dst; }
/** dst = mix(dst, src, w * mask[j]) per joint (translation and scale linear, rotation spherical). */
export function blendPose(dst, src, w, mask, n) {
  if (w <= 0) return dst;
  for (let j = 0; j < n; j++) {
    const k = mask ? w * mask[j] : w; if (k <= 0) continue;
    const o = j * PS;
    if (k >= 1) { for (let c = 0; c < PS; c++) dst[o + c] = src[o + c]; continue; }
    for (let c = 0; c < 3; c++) { dst[o + c] += (src[o + c] - dst[o + c]) * k; dst[o + 7 + c] += (src[o + 7 + c] - dst[o + 7 + c]) * k; }
    qslerp(dst, o + 3, src, o + 3, k, dst, o + 3);
  }
  return dst;
}
const QI = new Float32Array([0, 0, 0, 1]), TMP = new Float32Array(8);
/** Additive: dst += w * mask * (src - ref): translation offset, rotation delta inv(ref) * src applied after dst, scale ratio. */
export function addPose(dst, src, ref, w, mask, n) {
  if (w <= 0) return dst;
  for (let j = 0; j < n; j++) {
    const k = mask ? w * mask[j] : w; if (k <= 0) continue;
    const o = j * PS;
    for (let c = 0; c < 3; c++) { dst[o + c] += (src[o + c] - ref[o + c]) * k; dst[o + 7 + c] *= 1 + (src[o + 7 + c] / (ref[o + 7 + c] || 1) - 1) * k; }
    TMP[0] = -ref[o + 3]; TMP[1] = -ref[o + 4]; TMP[2] = -ref[o + 5]; TMP[3] = ref[o + 6];
    qmul(TMP, 0, src, o + 3, TMP, 4);                  // delta = inv(ref) * src
    if (k < 1) qslerp(QI, 0, TMP, 4, k, TMP, 4);
    qmul(dst, o + 3, TMP, 4, TMP, 0);
    const l = Math.hypot(TMP[0], TMP[1], TMP[2], TMP[3]) || 1;
    dst[o + 3] = TMP[0] / l; dst[o + 4] = TMP[1] / l; dst[o + 5] = TMP[2] / l; dst[o + 6] = TMP[3] / l;
  }
  return dst;
}
const V3 = new Float32Array(3);
/** Model-space TRS of every joint from local poses (parents first), into out. from: recompute only joints >= from. */
export function modelSpace(skel, pose, out, from = 0, to = skel.count) {
  const P = skel.parents;
  for (let j = from; j < to; j++) {
    const o = j * PS, p = P[j];
    if (p < 0) { for (let c = 0; c < PS; c++) out[o + c] = pose[o + c]; continue; }
    const q = p * PS;
    V3[0] = pose[o] * out[q + 7]; V3[1] = pose[o + 1] * out[q + 8]; V3[2] = pose[o + 2] * out[q + 9];
    qrot(out, q + 3, V3, 0, out, o);
    out[o] += out[q]; out[o + 1] += out[q + 1]; out[o + 2] += out[q + 2];
    qmul(out, q + 3, pose, o + 3, out, o + 3);
    out[o + 7] = out[q + 7] * pose[o + 7]; out[o + 8] = out[q + 8] * pose[o + 8]; out[o + 9] = out[q + 9] * pose[o + 9];
  }
  return out;
}
const MA = new Float32Array(12);
/**
 * Skin matrices of every palette entry as 3 rows of 4 floats (affine), into out at entry offset `base`:
 * root * model[joint] * inverseBind. Allocation-free (it runs for every joint of every character each update).
 */
export function skinRows(skel, model, out, base = 0) {
  const pj = skel.paletteJoints, I = skel.ibm, R = skel.root;
  for (let k = 0; k < skel.paletteCount; k++) {
    // A = trs(model joint) as rows (3x4)
    const p = pj[k] * PS, x = model[p + 3], y = model[p + 4], z = model[p + 5], w = model[p + 6], sx = model[p + 7], sy = model[p + 8], sz = model[p + 9];
    const x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    const a00 = (1 - (yy + zz)) * sx, a01 = (xy - wz) * sy, a02 = (xz + wy) * sz, a03 = model[p];
    const a10 = (xy + wz) * sx, a11 = (1 - (xx + zz)) * sy, a12 = (yz - wx) * sz, a13 = model[p + 1];
    const a20 = (xz - wy) * sx, a21 = (yz + wx) * sy, a22 = (1 - (xx + yy)) * sz, a23 = model[p + 2];
    // rows of A * ibm (ibm column-major: element (r, c) = I[i + c * 4 + r])
    const i = k * 16;
    for (let r = 0; r < 3; r++) {
      const b0 = r === 0 ? a00 : r === 1 ? a10 : a20, b1 = r === 0 ? a01 : r === 1 ? a11 : a21, b2 = r === 0 ? a02 : r === 1 ? a12 : a22, b3 = r === 0 ? a03 : r === 1 ? a13 : a23;
      MA[r * 4] = b0 * I[i] + b1 * I[i + 1] + b2 * I[i + 2];
      MA[r * 4 + 1] = b0 * I[i + 4] + b1 * I[i + 5] + b2 * I[i + 6];
      MA[r * 4 + 2] = b0 * I[i + 8] + b1 * I[i + 9] + b2 * I[i + 10];
      MA[r * 4 + 3] = b0 * I[i + 12] + b1 * I[i + 13] + b2 * I[i + 14] + b3;
    }
    const o = (base + k) * 12;
    if (!R) { for (let c = 0; c < 12; c++) out[o + c] = MA[c]; continue; }
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) out[o + r * 4 + c] = R[r] * MA[c] + R[4 + r] * MA[4 + c] + R[8 + r] * MA[8 + c] + (c === 3 ? R[12 + r] : 0);
  }
  return out;
}

// ---------------- clips ----------------
const PATH = { translation: 0, position: 0, rotation: 1, scale: 2 };
const PATH_OFF = [0, 3, 7], PATH_SIZE = [3, 4, 3];
const S4 = new Float32Array(16);

/**
 * An animation clip: keyed tracks per joint name. Track: { joint (name), path ('translation' | 'rotation' | 'scale'),
 * times (Float32Array, s), values (Float32Array: 3 or 4 per key; CUBICSPLINE: in-tangent, value, out-tangent per key),
 * interpolation ('LINEAR' | 'STEP' | 'CUBICSPLINE' | 'SMOOTH' (Catmull-Rom through the keys)), eases (per key, optional) }.
 * relative: values apply on top of the rest pose (rotation rest * key, translation rest + key, scale rest * key).
 * events: [{ time, name, data }].
 */
export class Clip {
  constructor({ name = 'clip', duration, loop = true, tracks = [], events = [], relative = false }) {
    this.name = name; this.loop = loop; this.relative = relative;
    this.tracks = tracks.map((t) => ({ ...t, p: PATH[t.path] ?? 1 }));
    this.duration = duration ?? Math.max(0, ...this.tracks.map((t) => t.times[t.times.length - 1] || 0));
    this.events = events.map((e) => (Array.isArray(e) ? { time: e[0], name: e[1], data: e[2] } : e)).sort((a, b) => a.time - b.time);
    this.bound = new WeakMap();
  }
  /** Joint index per track for a skeleton (-1: no such joint), cached. */
  bind(skel) {
    let b = this.bound.get(skel);
    if (!b) {
      b = Int16Array.from(this.tracks.map((t) => (skel.index.has(t.joint) ? skel.index.get(t.joint) : -1)));
      const missing = this.tracks.filter((t, i) => b[i] < 0).map((t) => t.joint);
      if (missing.length) console.warn(`[motor] clip "${this.name}": no joint ${[...new Set(missing)].slice(0, 8).join(', ')} in this skeleton (tracks ignored)`);
      this.bound.set(skel, b);
    }
    return b;
  }
  /** Writes the clip at time t (s, clamped; looped clips wrap) into pose (which should start as the rest pose or a base). */
  sample(skel, t, pose) {
    const b = this.bind(skel), d = this.duration;
    if (this.loop && d > 0) { t %= d; if (t < 0) t += d; } else t = Math.max(0, Math.min(d, t));
    for (let i = 0; i < this.tracks.length; i++) {
      const j = b[i]; if (j < 0) continue;
      const tr = this.tracks[i], p = tr.p, o = j * PS + PATH_OFF[p];
      sampleTrack(tr, t, this.loop ? d : 0, S4, 0);
      if (this.relative) {
        const r = skel.rest;
        if (p === 1) qmul(r, o, S4, 0, pose, o);
        else if (p === 0) { pose[o] = r[o] + S4[0]; pose[o + 1] = r[o + 1] + S4[1]; pose[o + 2] = r[o + 2] + S4[2]; }
        else { pose[o] = r[o] * S4[0]; pose[o + 1] = r[o + 1] * S4[1]; pose[o + 2] = r[o + 2] * S4[2]; }
      } else for (let c = 0; c < PATH_SIZE[p]; c++) pose[o + c] = S4[c];
    }
    return pose;
  }
  /** Translation track index of a joint (for root motion), or -1. */
  translationTrack(skel, joint) {
    const b = this.bind(skel);
    for (let i = 0; i < this.tracks.length; i++) if (b[i] === joint && this.tracks[i].p === 0) return i;
    return -1;
  }
  rotationTrack(skel, joint) {
    const b = this.bind(skel);
    for (let i = 0; i < this.tracks.length; i++) if (b[i] === joint && this.tracks[i].p === 1) return i;
    return -1;
  }
  /** Value of track i at time t (wrapped for looped clips) into out. */
  trackAt(i, t, out) {
    const d = this.duration;
    if (this.loop && d > 0) { t %= d; if (t < 0) t += d; } else t = Math.max(0, Math.min(d, t));
    return sampleTrack(this.tracks[i], t, this.loop ? d : 0, out, 0);
  }
  /**
   * Clip from code. spec: { name, duration, loop, relative, interpolation ('smooth' default, 'linear', 'step'),
   * tracks: { jointName: { rotation: [[t, [x,y,z] deg | quat, ease?], ...], position: [[t, [x,y,z]]], scale: [[t, s | [x,y,z]]] } },
   * events: [[t, name, data?]] }. Rotations in degrees use the engine order (Y, then X, then Z).
   */
  static from(spec) {
    const interp = { smooth: 'SMOOTH', linear: 'LINEAR', step: 'STEP' }[spec.interpolation || 'smooth'] || 'SMOOTH';
    const tracks = [];
    for (const [joint, paths] of Object.entries(spec.tracks || {})) {
      for (const [path, keys] of Object.entries(paths)) {
        if (!(path in PATH)) throw new Error(`clip "${spec.name}": joint "${joint}" has unknown path "${path}" (use rotation, position, scale)`);
        const p = PATH[path], size = PATH_SIZE[p], sorted = keys.slice().sort((a, b) => a[0] - b[0]);
        const times = Float32Array.from(sorted.map((k) => k[0])), values = new Float32Array(sorted.length * size);
        sorted.forEach((k, i) => {
          const v = p === 1 ? toQuat(k[1]) : p === 2 && typeof k[1] === 'number' ? [k[1], k[1], k[1]] : k[1];
          values.set(v, i * size);
        });
        if (p === 1) for (let i = 1; i < sorted.length; i++) { // keep consecutive keys on the same hemisphere
          const a = (i - 1) * 4, b = i * 4;
          if (values[a] * values[b] + values[a + 1] * values[b + 1] + values[a + 2] * values[b + 2] + values[a + 3] * values[b + 3] < 0) for (let c = 0; c < 4; c++) values[b + c] = -values[b + c];
        }
        const eases = sorted.some((k) => k[2]) ? sorted.map((k) => (k[2] ? (typeof k[2] === 'function' ? k[2] : EASE[k[2]]) : null)) : null;
        tracks.push({ joint, path: path === 'position' ? 'translation' : path, times, values, interpolation: interp, eases });
      }
    }
    return new Clip({ name: spec.name, duration: spec.duration, loop: spec.loop !== false, tracks, events: spec.events || [], relative: !!spec.relative });
  }
}

/**
 * One track at time t into out[o..]. period > 0: a looped clip whose keys wrap (SMOOTH uses neighbours across the seam
 * when the first key is at 0 and the last at the period).
 */
export function sampleTrack(tr, t, period, out, o) {
  const T = tr.times, V = tr.values, last = T.length - 1, s = tr.p === undefined ? (V.length / T.length) : PATH_SIZE[tr.p];
  const cubic = tr.interpolation === 'CUBICSPLINE', at = (k, part = 1) => (cubic ? (k * 3 + part) * s : k * s);
  if (last <= 0 || t <= T[0]) { for (let i = 0; i < s; i++) out[o + i] = V[at(0) + i]; return out; }
  if (t >= T[last]) { for (let i = 0; i < s; i++) out[o + i] = V[at(last) + i]; return out; }
  let lo = 0, hi = last;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
  const dt = T[hi] - T[lo];
  let u = dt > 0 ? (t - T[lo]) / dt : 0;
  if (tr.eases && tr.eases[hi]) u = tr.eases[hi](u);
  const rot = s === 4;
  if (tr.interpolation === 'STEP') { for (let i = 0; i < s; i++) out[o + i] = V[lo * s + i]; return out; }
  if (cubic) {
    const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    for (let i = 0; i < s; i++) out[o + i] = h00 * V[at(lo) + i] + h10 * dt * V[at(lo, 2) + i] + h01 * V[at(hi) + i] + h11 * dt * V[at(hi, 0) + i];
  } else if (tr.interpolation === 'SMOOTH' && last >= 2) {
    // Catmull-Rom (uniform in time per segment) through the keys; looped tracks take neighbours across the seam
    const wrap = period > 0 && T[0] === 0 && Math.abs(T[last] - period) < 1e-5;
    const prev = lo > 0 ? lo - 1 : wrap ? last - 1 : lo, next = hi < last ? hi + 1 : wrap ? 1 : hi;
    for (let i = 0; i < s; i++) {
      const p0 = V[prev * s + i], p1 = V[lo * s + i], p2 = V[hi * s + i], p3 = V[next * s + i];
      let a = p0, d = p3;
      if (rot) { // neighbours on the same hemisphere as p1 / p2
        const d01 = V[prev * s] * V[lo * s] + V[prev * s + 1] * V[lo * s + 1] + V[prev * s + 2] * V[lo * s + 2] + V[prev * s + 3] * V[lo * s + 3];
        const d23 = V[next * s] * V[hi * s] + V[next * s + 1] * V[hi * s + 1] + V[next * s + 2] * V[hi * s + 2] + V[next * s + 3] * V[hi * s + 3];
        if (d01 < 0) a = -a; if (d23 < 0) d = -d;
      }
      out[o + i] = 0.5 * ((2 * p1) + (-a + p2) * u + (2 * a - 5 * p1 + 4 * p2 - d) * u * u + (-a + 3 * p1 - 3 * p2 + d) * u * u * u);
    }
  } else if (rot) { qslerp(V, lo * 4, V, hi * 4, u, out, o); return out; }
  else for (let i = 0; i < s; i++) out[o + i] = V[lo * s + i] + (V[hi * s + i] - V[lo * s + i]) * u;
  if (rot) { const l = Math.hypot(out[o], out[o + 1], out[o + 2], out[o + 3]) || 1; for (let i = 0; i < 4; i++) out[o + i] /= l; }
  return out;
}
