import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBVH, bvhFrame } from './bvh.js';
import { CMU_MAP, targetRig, sourceRig, retargetFrame, headingOf, qSlerp, qInv } from './retarget.js';
import { qMul } from './bvh.js';
import { PLAYER_JOINTS } from '../../assets/player.js';
import { CUTS } from './cuts.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const media = path.resolve(here, '../../media/mocap');
const JOINTS = Object.keys(CMU_MAP);
const tgt = targetRig(PLAYER_JOINTS);
const cache = new Map();
const load = (file) => {
  if (!cache.has(file)) { const b = parseBVH(fs.readFileSync(path.join(media, file + '.bvh'), 'utf8')); cache.set(file, { bvh: b, src: sourceRig(b) }); }
  return cache.get(file);
};

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const gauss = (arr, sigma) => {
  if (!sigma) return arr.slice();
  const r = Math.ceil(sigma * 3), w = [];
  for (let i = -r; i <= r; i++) w.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  return arr.map((_, i) => { let s = 0, n = 0; for (let j = -r; j <= r; j++) { const k = Math.min(arr.length - 1, Math.max(0, i + j)); s += arr[k] * w[j + r]; n += w[j + r]; } return s / n; });
};
const unwrap = (a) => { const o = [a[0]]; for (let i = 1; i < a.length; i++) o.push(o[i - 1] + wrap(a[i] - a[i - 1])); return o; };

function hipsHeading(bvh, f) { return headingOf(bvhFrame(bvh, f).world[bvh.index.get('Hips')].q); }
function hipsPos(bvh, f) { return bvhFrame(bvh, f).world[bvh.index.get('Hips')].p; }

function poseDistance(a, b) {
  let d = 0;
  for (const n of JOINTS) { const p = a.local[n], q = b.local[n]; d += 1 - Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3]); }
  return d + Math.abs(a.hips[1] - b.hips[1]) * 10;
}

function findCycle(bvh, src, k, fa, fb, [lo, hi]) {
  const dt = bvh.frameTime, step = 2, frames = [];
  for (let f = fa; f <= fb; f += step) frames.push(f);
  const R = new Map(frames.map((f) => [f, retargetFrame(bvh, src, tgt, f, { heading: hipsHeading(bvh, f), origin: [0, 0, 0], k })]));
  let best = null;
  for (const s of frames) for (const e of frames) {
    const T = (e - s) * dt;
    if (T < lo || T > hi) continue;
    const s2 = s + 6, e2 = e + 6;
    if (!R.has(s2) || !R.has(e2)) continue;
    const c = poseDistance(R.get(s), R.get(e)) + poseDistance(R.get(s2), R.get(e2));
    if (!best || c < best.c) best = { s, e, c };
  }
  return best;
}

function bake(cut) {
  const { bvh, src } = load(cut.file), dt = bvh.frameTime, k = tgt.legLength / src.legLength;
  let fa = Math.max(1, Math.round(cut.range[0] / dt)), fb = Math.min(bvh.frames - 1, Math.round(cut.range[1] / dt));
  if (cut.loop) { const c = findCycle(bvh, src, k, fa, fb, cut.loop); fa = c.s; fb = c.e; }
  const N = fb - fa + 1, idx = Array.from({ length: N }, (_, i) => fa + i);
  const hp = idx.map((f) => hipsPos(bvh, f));
  const rawHead = unwrap(idx.map((f) => hipsHeading(bvh, f)));
  let heading, origin = [hp[0][0], 0, hp[0][2]];
  if (cut.loop) {
    const d = [hp[N - 1][0] - hp[0][0], hp[N - 1][2] - hp[0][2]];
    const still = Math.hypot(d[0], d[1]) * k < 0.2, avg = rawHead.reduce((a, v) => a + v, 0) / N;
    heading = idx.map(() => (still ? avg : Math.atan2(d[0], d[1])));
  } else if (cut.mode === 'turn') heading = gauss(rawHead, (cut.smooth ?? 0.15) / dt);
  else { const h0 = rawHead.slice(0, Math.round(0.15 / dt)).reduce((s, v) => s + v, 0) / Math.round(0.15 / dt); heading = idx.map(() => h0); }
  const face = ((cut.face || 0) * Math.PI) / 180;
  heading = heading.map((h) => h + face);
  const frames = idx.map((f, i) => retargetFrame(bvh, src, tgt, f, { heading: heading[i], origin, k, stride: cut.stride || 1, drop: cut.drop || 0 }));
  const hx = frames.map((r) => r.hips[0]), hz = frames.map((r) => r.hips[2]);
  let rootX, rootZ;
  if (cut.loop) { rootX = hx.map(() => 0); rootZ = hz.map((_, i) => (hz[N - 1] - hz[0]) * (i / (N - 1))); }
  else if (cut.mode === 'inPlace' || cut.mode === 'turn') { const s = (cut.rootSmooth ?? 0.3) / dt; rootX = gauss(hx, s).map((v, i, a) => v - a[0]); rootZ = gauss(hz, s).map((v, i, a) => v - a[0]); }
  else { rootX = hx.map(() => 0); rootZ = hz.map(() => 0); }
  if (cut.center) { const cx = hx[0], cz = hz[0]; rootX = rootX.map((v) => v + cx); rootZ = rootZ.map((v) => v + cz); }
  const hips = frames.map((r, i) => [r.hips[0] - rootX[i], r.hips[1], r.hips[2] - rootZ[i]]);
  if (cut.loop) { const dy = hips[N - 1][1] - hips[0][1], dx = hips[N - 1][0] - hips[0][0]; for (let i = 0; i < N; i++) { const u = i / (N - 1); hips[i][1] -= dy * u; hips[i][0] -= dx * u; } }

  const rate = cut.rate || 1, fps = cut.fps || 30, srcDur = (N - 1) * dt, duration = srcDur / rate, keys = Math.max(2, Math.round(duration * fps) + 1);
  const times = Array.from({ length: keys }, (_, i) => (i / (keys - 1)) * duration);
  const at = (t) => { const x = (cut.reverse ? srcDur - t * rate : t * rate) / dt, i = Math.min(N - 2, Math.floor(x)); return [i, Math.min(1, Math.max(0, x - i))]; };
  const rot = {}, pos = [], travel = [], yaw = [];
  for (const n of JOINTS) rot[n] = [];
  const ankles = { L: [], R: [] };
  for (const t of times) {
    const [i, u] = at(t), A = frames[i], B = frames[i + 1];
    for (const n of JOINTS) rot[n].push(qSlerp(A.local[n], B.local[n], u));
    pos.push(hips[i].map((v, c) => v + (hips[i + 1][c] - v) * u));
    travel.push([rootX[i] + (rootX[i + 1] - rootX[i]) * u, rootZ[i] + (rootZ[i + 1] - rootZ[i]) * u]);
    yaw.push(((heading[i] + (heading[i + 1] - heading[i]) * u - heading[0]) * 180) / Math.PI);
    for (const s of ['L', 'R']) { const a = A.world(`foot.${s}`), b = B.world(`foot.${s}`); ankles[s].push(a.map((v, c) => v + (b[c] - v) * u)); }
  }
  if (cut.loop) for (const n of JOINTS) {
    const q = rot[n], r = qMul(q[keys - 1], qInv(q[0]));
    for (let i = 0; i < keys; i++) q[i] = qMul(qSlerp([0, 0, 0, 1], qInv(r), i / (keys - 1)), q[i]);
  }
  if (cut.amplify) for (const [n, f] of Object.entries(cut.amplify)) {
    const q0 = cut.toRest ? [0, 0, 0, 1] : rot[n][0];
    rot[n] = rot[n].map((q) => { let d = qMul(qInv(q0), q); if (d[3] < 0) d = d.map((v) => -v); const a = Math.acos(Math.min(1, d[3])), s = Math.sin(a); if (s < 1e-6) return q; const b = a * f, k = Math.sin(b) / s; return qMul(q0, [d[0] * k, d[1] * k, d[2] * k, Math.cos(b)]); });
  }
  for (const n of JOINTS) for (let i = 1; i < keys; i++) { const a = rot[n][i - 1], b = rot[n][i]; if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0) rot[n][i] = b.map((v) => -v); }

  const contacts = {};
  for (const s of ['L', 'R']) {
    const w = ankles[s];
    const low = Math.min(...w.map((a) => a[1]));
    const planted = w.map((a, i) => {
      const j = Math.min(keys - 1, i + 1), h = Math.max(0, i - 1), sp = Math.hypot(w[j][0] - w[h][0], w[j][2] - w[h][2]) / Math.max(1e-6, times[j] - times[h]);
      return a[1] < low + (cut.contactHeight ?? 0.03) && sp < (cut.contactSpeed ?? 0.35);
    });
    const list = [];
    let start = null;
    for (let i = 0; i < keys; i++) { if (planted[i] && start === null) start = times[i]; if (!planted[i] && start !== null) { if (times[i] - start > 0.06) list.push([start, times[i]]); start = null; } }
    if (start !== null) list.push([start, times[keys - 1]]);
    if (cut.loop && list.length > 1 && list[0][0] === 0 && list[list.length - 1][1] === times[keys - 1]) { const last = list.pop(); list[0] = [last[0], list[0][1]]; }
    contacts[`foot.${s}`] = list.map(([a, b]) => [+a.toFixed(3), +b.toFixed(3)]);
  }

  const events = [];
  if (cut.events) for (const [name, rule] of Object.entries(cut.events)) {
    if (typeof rule === 'number') { events.push([rule, name]); continue; }
    const hand = rule.hand || 'R', h = times.map((t) => { const [i, u] = at(t); const a = frames[i].world(`hand.${hand}`), b = frames[i + 1].world(`hand.${hand}`); return a[1] + (b[1] - a[1]) * u; });
    const lo = Math.round((rule.after || 0) * fps), peak = h.indexOf(Math.max(...h.slice(lo)), lo);
    let ev = peak;
    if (rule.at === 'low') { ev = peak; for (let i = peak; i < keys - 1; i++) { if (h[i + 1] > h[i] && h[i] < h[peak] - 0.15) { ev = i; break; } ev = i; } }
    events.push([+(times[ev] + (rule.offset || 0)).toFixed(3), name]);
  }

  const speed = cut.loop ? Math.hypot(rootX[N - 1] - rootX[0], rootZ[N - 1] - rootZ[0]) / duration : 0;
  return { name: cut.name, source: cut.file, frames: [fa, fb], rate, reverse: !!cut.reverse, heading0: heading[0], origin, k, duration: +duration.toFixed(4), loop: !!cut.loop, fps, keys, speed: +speed.toFixed(3), joints: JOINTS, rot, pos, travel, yaw, contacts, events };
}

function mirror(c, name) {
  const swap = (n) => n.endsWith('.L') ? n.slice(0, -2) + '.R' : n.endsWith('.R') ? n.slice(0, -2) + '.L' : n;
  const rot = {};
  for (const n of c.joints) rot[swap(n)] = c.rot[n].map(([x, y, z, w]) => [x, -y, -z, w]);
  const contacts = {};
  for (const [f, l] of Object.entries(c.contacts)) contacts[swap(f)] = l;
  return { ...c, name, rot, pos: c.pos.map(([x, y, z]) => [-x, y, z]), travel: c.travel.map(([x, z]) => [-x, z]), yaw: c.yaw.map((v) => -v), contacts };
}

const enc = (values, scale) => {
  const a = new Int16Array(values.length);
  values.forEach((v, i) => { a[i] = Math.max(-32767, Math.min(32767, Math.round(v * scale))); });
  return Buffer.from(a.buffer).toString('base64');
};

const only = process.argv.slice(2);
const out = {}, report = [];
const previousPath = path.join(here, 'clips.js');
for (const cut of CUTS) {
  if (only.length && !only.includes(cut.name)) continue;
  const c = bake(cut);
  const list = [c];
  if (cut.mirror) list.push(mirror(c, cut.mirror));
  for (const m of list) {
    out[m.name] = {
      source: m.source, frames: m.frames, rate: m.rate, reverse: m.reverse, heading0: +m.heading0.toFixed(5), origin: m.origin.map((v) => +v.toFixed(4)), k: +m.k.toFixed(6), mirrored: m !== c, duration: m.duration, loop: m.loop, keys: m.keys, speed: m.speed, joints: m.joints,
      rot: enc(m.joints.flatMap((n) => m.rot[n].flat()), 32767), pos: enc(m.pos.flat(), 4000), travel: enc(m.travel.flat(), 4000), yaw: enc(m.yaw, 100),
      contacts: m.contacts, events: m.events,
    };
    report.push(`${m.name.padEnd(12)} ${m.source} ${m.duration.toFixed(2)}s keys ${m.keys} speed ${m.speed} contacts L${JSON.stringify(m.contacts['foot.L'])} R${JSON.stringify(m.contacts['foot.R'])} events ${JSON.stringify(m.events)}`);
  }
}
let merged = out;
if (only.length && fs.existsSync(previousPath)) {
  const prev = JSON.parse(fs.readFileSync(previousPath, 'utf8').replace(/^export const MOCAP_CLIPS = /, '').replace(/;\s*$/, ''));
  merged = { ...prev, ...out };
}
fs.writeFileSync(previousPath, `export const MOCAP_CLIPS = ${JSON.stringify(merged)};\n`);
console.log(report.join('\n'));
console.log('bytes', fs.statSync(previousPath).size);
