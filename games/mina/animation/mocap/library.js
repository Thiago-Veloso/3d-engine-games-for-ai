import { MOCAP_CLIPS } from './clips.js';

const decode = (b64, scale) => {
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return Array.from(new Int16Array(bytes.buffer), (v) => v / scale);
};

const cache = new Map();

export function mocapData(name) {
  if (cache.has(name)) return cache.get(name);
  const c = MOCAP_CLIPS[name];
  if (!c) throw new Error(`no mocap clip ${name}`);
  const rot = decode(c.rot, 32767), pos = decode(c.pos, 4000), travel = decode(c.travel, 4000), yaw = decode(c.yaw, 100);
  const n = c.keys, times = Array.from({ length: n }, (_, i) => (i / (n - 1)) * c.duration);
  const quats = {};
  c.joints.forEach((j, ji) => {
    quats[j] = times.map((_, i) => { const o = (ji * n + i) * 4, q = rot.slice(o, o + 4), l = Math.hypot(...q) || 1; return q.map((v) => v / l); });
  });
  const data = { ...c, times, quats, hips: times.map((_, i) => pos.slice(i * 3, i * 3 + 3)), travel: times.map((_, i) => travel.slice(i * 2, i * 2 + 2)), yaw };
  cache.set(name, data);
  return data;
}

export function mocapClip(name, { as = name, loop, skip = [], rate = 1 } = {}) {
  const d0 = mocapData(name), tracks = {}, r = (t) => t / rate;
  const d = { ...d0, times: d0.times.map(r), duration: d0.duration / rate };
  for (const j of d.joints) if (!skip.includes(j)) tracks[j] = { rotation: d.times.map((t, i) => [t, d.quats[j][i]]) };
  tracks.hips = { ...(tracks.hips || {}), position: d.times.map((t, i) => [t, d.hips[i]]) };
  return { name: as, duration: d.duration, loop: loop ?? d.loop, interpolation: 'linear', tracks, contacts: Object.fromEntries(Object.entries(d.contacts).map(([k, l]) => [k, l.map(([a, b]) => [r(a), r(b)])])), events: d.events.map(([t, n]) => [r(t), n]) };
}

export function mocapSample(name, key, t) {
  const d = mocapData(name), arr = d[key], x = Math.min(1, Math.max(0, t / d.duration)) * (d.keys - 1), i = Math.min(d.keys - 2, Math.floor(x)), u = x - i;
  const a = arr[i], b = arr[i + 1];
  return typeof a === 'number' ? a + (b - a) * u : a.map((v, k) => v + (b[k] - v) * u);
}

export const MOCAP_NAMES = Object.keys(MOCAP_CLIPS);

const feetCache = new Map();
const qm = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qv = (q, v) => { const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]); return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)]; };

const poseCache = new Map();
export function mocapJoints(name, joints) {
  if (poseCache.has(name)) return poseCache.get(name);
  const d = mocapData(name), out = [];
  for (let i = 0; i < d.keys; i++) {
    const P = {}, G = {};
    for (const j of joints) {
      const q = d.quats[j.name] ? d.quats[j.name][i] : [0, 0, 0, 1];
      if (!j.parent) { G[j.name] = q; P[j.name] = [0, 0, 0]; continue; }
      const par = joints.find((x) => x.name === j.parent);
      G[j.name] = qm(G[j.parent], q);
      if (j.name === 'hips') P[j.name] = d.hips[i].slice();
      else { const o = qv(G[j.parent], [j.at[0] - par.at[0], j.at[1] - par.at[1], j.at[2] - par.at[2]]); P[j.name] = [P[j.parent][0] + o[0], P[j.parent][1] + o[1], P[j.parent][2] + o[2]]; }
    }
    out.push(P);
  }
  poseCache.set(name, out);
  return out;
}

export function mocapFeet(name, joints) {
  if (feetCache.has(name)) return feetCache.get(name);
  const out = mocapJoints(name, joints).map((P) => [P['foot.L'], P['foot.R']]);
  feetCache.set(name, out);
  return out;
}

export function mocapSourceFrame(name, phase) {
  const d = mocapData(name), u = ((phase % 1) + 1) % 1;
  if (d.srcAt) { const x = u * (d.keys - 1), i = Math.min(d.keys - 2, Math.floor(x)), a = d.srcAt[i], b = d.srcAt[i + 1], span = d.frames[1] - d.frames[0]; return a + ((b - a < -span / 2 ? b + span : b) - a) * (x - i); }
  const v = ((d.reverse ? 1 - u : u) + (d.phase || 0)) % 1;
  return d.frames[0] + v * (d.frames[1] - d.frames[0]);
}
