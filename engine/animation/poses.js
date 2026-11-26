import { PS, Clip, modelSpace, qmul, qrot, toQuat } from './skeleton.js';

const PAIRS = [['.L', '.R'], ['_L', '_R'], ['.l', '.r'], ['_l', '_r'], ['-L', '-R'], [' L', ' R'], ['L.', 'R.'], ['L_', 'R_'], ['l_', 'r_'], ['Left', 'Right'], ['left', 'right'], ['LEFT', 'RIGHT']];

export function mirrorName(name, skel = null, pairs = PAIRS) {
  const has = (n) => !skel || skel.index.has(n);
  for (const [a, b] of pairs) {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (name.endsWith(x)) { const n = name.slice(0, -x.length) + y; if (has(n)) return n; }
      if (name.startsWith(x)) { const n = y + name.slice(x.length); if (has(n)) return n; }
    }
  }
  for (const [x, y] of [['Left', 'Right'], ['Right', 'Left'], ['left', 'right'], ['right', 'left']]) if (name.includes(x)) { const n = name.replace(x, y); if (has(n)) return n; }
  return name;
}

function mirrorAxis(skel, axis) {
  if (axis !== undefined) return typeof axis === 'number' ? axis : 'xyz'.indexOf(axis);
  const R = skel.root; if (!R) return 0;
  const v = [R[0], R[4], R[8]], m = v.map(Math.abs);
  return m.indexOf(Math.max(...m));
}
function mirQ(q, i, k, out, o) {
  out[o] = k === 0 ? q[i] : -q[i]; out[o + 1] = k === 1 ? q[i + 1] : -q[i + 1]; out[o + 2] = k === 2 ? q[i + 2] : -q[i + 2]; out[o + 3] = q[i + 3];
}

export function mirrorPose(skel, pose, out = new Float32Array(pose.length), { axis, pairs } = {}) {
  const n = skel.count, k = mirrorAxis(skel, axis), map = skel.mirrorMap || (skel.mirrorMap = Int32Array.from(skel.names, (nm) => skel.joint(mirrorName(nm, skel, pairs))));
  const M = modelSpace(skel, pose, new Float32Array(n * PS)), R = skel.restModel, N = new Float32Array(n * PS), T = new Float32Array(12);
  for (let j = 0; j < n; j++) {
    const m = map[j], o = j * PS, om = m * PS;
    mirQ(M, om + 3, k, T, 0); mirQ(R, om + 3, k, T, 4); T[4] = -T[4]; T[5] = -T[5]; T[6] = -T[6];
    qmul(T, 0, T, 4, T, 8); qmul(T, 8, R, o + 3, N, o + 3);
    N[o] = M[om]; N[o + 1] = M[om + 1]; N[o + 2] = M[om + 2]; N[o + k] = -N[o + k];
    N[o + 7] = M[om + 7]; N[o + 8] = M[om + 8]; N[o + 9] = M[om + 9];
  }
  for (let j = 0; j < n; j++) {
    const o = j * PS, p = skel.parents[j], m = map[j], om = m * PS;
    out[o + 7] = pose[om + 7]; out[o + 8] = pose[om + 8]; out[o + 9] = pose[om + 9];
    if (p < 0) { for (let c = 0; c < 7; c++) out[o + c] = N[o + c]; continue; }
    const po = p * PS, inv = [-N[po + 3], -N[po + 4], -N[po + 5], N[po + 6]], d = [N[o] - N[po], N[o + 1] - N[po + 1], N[o + 2] - N[po + 2]], l = [0, 0, 0];
    qrot(inv, 0, d, 0, l, 0);
    out[o] = l[0] / N[po + 7]; out[o + 1] = l[1] / N[po + 8]; out[o + 2] = l[2] / N[po + 9];
    qmul(inv, 0, N, o + 3, out, o + 3);
  }
  return out;
}

function keyTimes(clip) {
  const s = new Set([0, clip.duration]);
  for (const t of clip.tracks) for (const x of t.times) s.add(+x.toFixed(5));
  return [...s].filter((t) => t >= 0 && t <= clip.duration).sort((a, b) => a - b);
}

export function clipFromPoses(skel, name, keys, { duration, loop = true, interpolation = 'smooth', events = [], contacts = null, joints = null } = {}) {
  const used = joints ? joints.map((j) => skel.joint(j)) : changedJoints(skel, keys.map((k) => k[1]));
  const tracks = {};
  for (const j of used) {
    const o = j * PS, r = skel.rest, nm = skel.names[j], rot = [], pos = [], scl = [];
    let moves = false, scales = false;
    for (const [t, p, ease] of keys) {
      rot.push([t, [p[o + 3], p[o + 4], p[o + 5], p[o + 6]], ease]); pos.push([t, [p[o], p[o + 1], p[o + 2]], ease]); scl.push([t, [p[o + 7], p[o + 8], p[o + 9]], ease]);
      if (Math.abs(p[o] - r[o]) + Math.abs(p[o + 1] - r[o + 1]) + Math.abs(p[o + 2] - r[o + 2]) > 1e-6) moves = true;
      if (Math.abs(p[o + 7] - r[o + 7]) + Math.abs(p[o + 8] - r[o + 8]) + Math.abs(p[o + 9] - r[o + 9]) > 1e-6) scales = true;
    }
    tracks[nm] = { rotation: rot.map((k) => (k[2] ? k : k.slice(0, 2))), ...(moves ? { position: pos.map((k) => (k[2] ? k : k.slice(0, 2))) } : {}), ...(scales ? { scale: scl.map((k) => (k[2] ? k : k.slice(0, 2))) } : {}) };
  }
  return Clip.from({ name, duration: duration ?? keys[keys.length - 1][0], loop, interpolation, tracks, events, contacts });
}
function changedJoints(skel, poses) {
  const r = skel.rest, out = [];
  for (let j = 0; j < skel.count; j++) {
    const o = j * PS;
    if (poses.some((p) => { for (let c = 0; c < PS; c++) if (Math.abs(p[o + c] - r[o + c]) > 1e-6) return true; return false; })) out.push(j);
  }
  return out;
}

export function mirrorClip(clip, skel, { name, axis, pairs } = {}) {
  const times = keyTimes(clip), keys = [], bound = clip.bind(skel), joints = new Set();
  clip.tracks.forEach((t, i) => { if (bound[i] >= 0) { joints.add(bound[i]); joints.add(skel.mirrorMap ? skel.mirrorMap[bound[i]] : skel.joint(mirrorName(skel.names[bound[i]], skel, pairs))); } });
  for (const t of times) { const p = skel.rest.slice(); clip.sample(skel, t, p); keys.push([t, mirrorPose(skel, p, undefined, { axis, pairs })]); }
  const interp = { SMOOTH: 'smooth', LINEAR: 'linear', STEP: 'step' }[clip.tracks[0]?.interpolation] || 'smooth';
  const contacts = clip.contacts ? Object.fromEntries(Object.entries(clip.contacts).map(([j, l]) => [mirrorName(j, skel, pairs), l])) : null;
  return clipFromPoses(skel, name || clip.name + '.mirror', keys, { duration: clip.duration, loop: clip.loop, interpolation: interp, events: clip.events.map((e) => ({ ...e })), contacts, joints: [...joints] });
}

export class PoseLibrary {
  constructor(skel, specs = {}, { axis, pairs } = {}) {
    this.skeleton = skel; this.axis = axis; this.pairs = pairs; this.poses = new Map(); this.specs = new Map();
    for (const [k, v] of Object.entries(specs)) this.add(k, v);
  }
  add(name, spec) {
    const s = this.skeleton, p = s.rest.slice();
    if (spec instanceof Float32Array) p.set(spec);
    else {
      if (spec.from) p.set(this.get(spec.from));
      for (const [j, v] of Object.entries(spec.joints || spec)) {
        if (j === 'from') continue;
        const o = s.joint(j) * PS, base = spec.absolute ? null : s.rest;
        if (v.rotation) { const q = toQuat(v.rotation); if (base) qmul(base, o + 3, q, 0, p, o + 3); else p.set(q, o + 3); }
        if (v.position) for (let c = 0; c < 3; c++) p[o + c] = (base ? base[o + c] : 0) + v.position[c];
        if (v.scale !== undefined) { const sc = typeof v.scale === 'number' ? [v.scale, v.scale, v.scale] : v.scale; for (let c = 0; c < 3; c++) p[o + 7 + c] = (base ? base[o + 7 + c] : 1) * sc[c]; }
      }
    }
    this.poses.set(name, p); this.specs.set(name, spec);
    return p;
  }
  get(name) {
    if (name instanceof Float32Array) return name;
    const p = this.poses.get(name);
    if (!p) throw new Error(`pose library: no pose "${name}" (poses: ${[...this.poses.keys()].join(', ')})`);
    return p;
  }
  names() { return [...this.poses.keys()]; }
  mirror(name, as) { return this.add(as || name + '.mirror', mirrorPose(this.skeleton, this.get(name), undefined, { axis: this.axis, pairs: this.pairs })); }
  mix(a, b, u, as) {
    const A = this.get(a), B = this.get(b), out = A.slice(), s = this.skeleton;
    for (let j = 0; j < s.count; j++) { const o = j * PS; for (const c of [0, 1, 2, 7, 8, 9]) out[o + c] += (B[o + c] - A[o + c]) * u; qslerpInto(A, B, o + 3, u, out); }
    return as ? this.add(as, out) : out;
  }
  data(name) {
    const s = this.skeleton, p = this.get(name), r = s.rest, out = {};
    for (let j = 0; j < s.count; j++) {
      const o = j * PS, inv = [-r[o + 3], -r[o + 4], -r[o + 5], r[o + 6]], q = [0, 0, 0, 1];
      qmul(inv, 0, p, o + 3, q, 0);
      const e = {};
      if (Math.abs(q[3]) < 0.999999) e.rotation = q.map((v) => +v.toFixed(6));
      const d = [p[o] - r[o], p[o + 1] - r[o + 1], p[o + 2] - r[o + 2]];
      if (Math.hypot(...d) > 1e-6) e.position = d.map((v) => +v.toFixed(5));
      if (Object.keys(e).length) out[s.names[j]] = e;
    }
    return out;
  }
  clip({ name = 'poses', timing, duration, loop = true, interpolation = 'smooth', events, contacts, joints }) {
    const keys = timing.map(([t, pose, ease]) => [t, this.get(pose), ease]);
    if (loop && duration !== undefined && keys[keys.length - 1][0] < duration - 1e-6) keys.push([duration, keys[0][1]]);
    return clipFromPoses(this.skeleton, name, keys, { duration, loop, interpolation, events, contacts, joints });
  }
}

function qslerpInto(A, B, o, u, out) {
  let bx = B[o], by = B[o + 1], bz = B[o + 2], bw = B[o + 3], d = A[o] * bx + A[o + 1] * by + A[o + 2] * bz + A[o + 3] * bw;
  if (d < 0) { d = -d; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let ka = 1 - u, kb = u;
  if (d < 0.9995) { const th = Math.acos(d), st = Math.sin(th); ka = Math.sin((1 - u) * th) / st; kb = Math.sin(u * th) / st; }
  const x = ka * A[o] + kb * bx, y = ka * A[o + 1] + kb * by, z = ka * A[o + 2] + kb * bz, w = ka * A[o + 3] + kb * bw, l = Math.hypot(x, y, z, w) || 1;
  out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l; out[o + 3] = w / l;
}
