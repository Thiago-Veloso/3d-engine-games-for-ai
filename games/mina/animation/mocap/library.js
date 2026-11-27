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
