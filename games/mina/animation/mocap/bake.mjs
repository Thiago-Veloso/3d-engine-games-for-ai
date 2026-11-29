import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBVH, bvhFrame } from './bvh.js';
import { CMU_MAP, targetRig, sourceRig, retargetFrame, headingOf, qSlerp, qInv } from './retarget.js';
import { qMul, qRot } from './bvh.js';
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
const gaussOdd = (arr, sigma) => {
  const r = Math.ceil(sigma * 3), n = arr.length, at = (k) => (k < 0 ? 2 * arr[0] - arr[Math.min(n - 1, -k)] : k >= n ? 2 * arr[n - 1] - arr[Math.max(0, 2 * (n - 1) - k)] : arr[k]);
  const w = []; for (let i = -r; i <= r; i++) w.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  return arr.map((_, i) => { let s = 0, t = 0; for (let j = -r; j <= r; j++) { s += at(i + j) * w[j + r]; t += w[j + r]; } return s / t; });
};
const unwrap = (a) => { const o = [a[0]]; for (let i = 1; i < a.length; i++) o.push(o[i - 1] + wrap(a[i] - a[i - 1])); return o; };

function hipsHeading(bvh, f) { return headingOf(bvhFrame(bvh, f).world[bvh.index.get('Hips')].q); }
function hipsPos(bvh, f) { return bvhFrame(bvh, f).world[bvh.index.get('Hips')].p; }

function poseDistance(a, b) {
  let d = 0;
  for (const n of JOINTS) { const p = a.local[n], q = b.local[n]; d += 1 - Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3]); }
  return d + Math.abs(a.hips[1] - b.hips[1]) * 10;
}

function findCycle(bvh, src, k, fa, fb, [lo, hi], from = null) {
  const dt = bvh.frameTime, step = 2, frames = [];
  for (let f = fa; f <= fb; f += step) frames.push(f);
  const R = new Map(frames.map((f) => [f, retargetFrame(bvh, src, tgt, f, { heading: hipsHeading(bvh, f), origin: [0, 0, 0], k })]));
  let best = null;
  for (const s of frames) for (const e of frames) {
    if (from && (s * dt < from[0] || s * dt > from[1])) continue;
    const T = (e - s) * dt;
    if (T < lo || T > hi) continue;
    const s2 = s + 6, e2 = e + 6;
    if (!R.has(s2) || !R.has(e2)) continue;
    const c = poseDistance(R.get(s), R.get(e)) + poseDistance(R.get(s2), R.get(e2));
    if (!best || c < best.c) best = { s, e, c };
  }
  return best;
}

const SOLE = [
  [[0.094, -0.005, -0.046], { foot: 1 }], [[0.22, -0.004, -0.109], { foot: 1 }],
  [[0.126, 0.023, 0.018], { foot: 1 }], [[0.253, 0.023, -0.04], { foot: 1 }],
  [[0.231, -0.004, 0.194], { toe: 0.9, foot: 0.1 }], [[0.333, -0.003, 0.142], { toe: 0.85, foot: 0.15 }],
];
const ARMS = { minX: 0.32, band: [-0.3, 0.22], fit: 0.6 };
const rotYv = (v, a) => qRot([0, Math.sin(a / 2), 0, Math.cos(a / 2)], v);

function solePoint(r, s, every = false) {
  const o = s === 'L' ? 1 : -1;
  const all = SOLE.map(([p, w]) => {
    const v = [0, 0, 0];
    for (const [j, k] of Object.entries(w)) {
      const n = `${j}.${s}`, rest = tgt.byName.get(n).at, d = qRot(r.global[n], [p[0] * o - rest[0], p[1] - rest[1], p[2] - rest[2]]), P = r.world(n);
      for (let c = 0; c < 3; c++) v[c] += (P[c] + d[c]) * k;
    }
    return v;
  });
  if (every) return all;
  return all.reduce((b, v) => (v[1] < b[1] ? v : b));
}
const soleLow = (r, s) => solePoint(r, s)[1];

function soleFloor(frames, dt, cut) {
  if (cut.floor !== undefined) return cut.floor;
  const lows = [];
  for (const s of ['L', 'R']) {
    const h = frames.map((r) => soleLow(r, s)), lo = Math.min(...h);
    h.forEach((v) => { if (v < lo + 0.025) lows.push(v); });
  }
  lows.sort((a, b) => a - b);
  return lows[Math.floor(lows.length / 2)];
}

function worldFoot(r, s, heading, i) { return rotYv(r.world(`foot.${s}`), heading[i]); }

function plantedFrames(frames, heading, dt, cut) {
  const out = {}, N = frames.length, win = Math.max(1, Math.round(0.03 / dt));
  for (const s of ['L', 'R']) {
    const h = frames.map((r) => soleLow(r, s)), P = frames.map((r, i) => solePoint(r, s, true).map((v) => rotYv(v, heading[i])));
    const sp = P.map((pts, i) => { const a = P[Math.max(0, i - win)], b = P[Math.min(N - 1, i + win)], n = Math.min(N - 1, i + win) - Math.max(0, i - win); let m = Infinity; pts.forEach((v, k) => { if (v[1] < h[i] + 0.015) m = Math.min(m, Math.hypot(b[k][0] - a[k][0], b[k][2] - a[k][2])); }); return m / Math.max(1e-6, n * dt); });
    const lo = h.slice().sort((a, b) => a - b)[Math.floor(h.length * 0.2)];
    let on = h.map((v, i) => v < lo + (cut.contactHeight ?? 0.05) && sp[i] < (cut.contactSpeed ?? 0.25));
    if (process.env.DEBUG === cut.name) console.log(s, h.filter((_, i) => i % 6 === 0).map((v) => (v * 100).toFixed(0)).join(' '), '\n ', sp.filter((_, i) => i % 6 === 0).map((v) => v.toFixed(2)).join(' '));
    const minF = Math.round((cut.minContact ?? 0.08) / dt);
    for (let pass = 0; pass < 2; pass++) {
      let i = 0;
      while (i < N) { let j = i; while (j + 1 < N && on[j + 1] === on[i]) j++; const len = j - i + 1; if (len < minF && i > 0 && j < N - 1) for (let k = i; k <= j; k++) on[k] = !on[k]; i = j + 1; }
    }
    if (cut.loop) on[N - 1] = on[0];
    out[s] = on;
  }
  return out;
}

function pinAnkles(frames, heading, planted, i, dt, cut) {
  const N = frames.length, P = cut.loop ? N - 1 : N, ramp = Math.max(1, Math.round(0.07 / dt)), res = {};
  const lap = cut.loop ? [frames[N - 1].hips[0] - frames[0].hips[0], 0, frames[N - 1].hips[2] - frames[0].hips[2]] : [0, 0, 0];
  const ix = (k) => (cut.loop ? ((k % P) + P) % P : Math.min(N - 1, Math.max(0, k)));
  const inside = (k) => cut.loop || (k >= 0 && k < N);
  for (const s of ['L', 'R']) {
    const on = (k) => inside(k) && planted[s][ix(k)], A = frames[i].world(`foot.${s}`), low = soleLow(frames[i], s);
    const where = (k) => { const n = Math.floor(k / P), p = worldFoot(frames[ix(k)], s, heading, ix(k)); return cut.loop ? [p[0] + lap[0] * n, 0, p[2] + lap[2] * n] : p; };
    let w = 0, pin = null, near = null;
    if (on(i)) near = i; else for (let d = 1; d <= ramp; d++) { if (on(i - d)) { near = i - d; break; } if (on(i + d)) { near = i + d; break; } }
    if (near !== null) {
      let a = near, b = near;
      while (on(a - 1) && near - a < P) a--;
      while (on(b + 1) && b - near < P) b++;
      let sx = 0, sz = 0;
      for (let k = a; k <= b; k++) { const p = where(k); sx += p[0]; sz += p[2]; }
      pin = [sx / (b - a + 1), 0, sz / (b - a + 1)];
      w = on(i) ? 1 : 1 - Math.abs(i - near) / (ramp + 1);
      w = w * w * (3 - 2 * w);
    }
    const y = A[1] - (on(i) ? low : Math.min(0, low) * (1 - w) + low * w);
    let x = A[0], z = A[2];
    if (pin) { const p = rotYv(pin, -heading[i]); x += (p[0] - x) * w; z += (p[2] - z) * w; }
    res[s] = [x, y, z];
  }
  if (res.L && res.R) {
    const H = frames[i].global.hips, side = qRot(H, [1, 0, 0]), fwd = qRot(H, [0, 0, 1]), d = [res.L[0] - res.R[0], 0, res.L[2] - res.R[2]];
    const lat = d[0] * side[0] + d[2] * side[2], lon = Math.abs(d[0] * fwd[0] + d[2] * fwd[2]), need = FEET.minSep * Math.max(0, Math.min(1, (FEET.length - lon) / 0.08)) - lat;
    if (need > 0) for (const [s, k] of [['L', 0.5], ['R', -0.5]]) { res[s][0] += side[0] * need * k; res[s][2] += side[2] * need * k; }
  }
  return res;
}
const FEET = { minSep: 0.21, length: 0.3 };

function clearArms(r, cut) {
  if (cut.arms === false) return;
  const H = r.global.hips, Hi = qInv(H), hp = r.hips, fwd = qRot(H, [0, 0, 1]), minX = cut.armsMinX ?? ARMS.minX;
  for (const s of ['L', 'R']) {
    const o = s === 'L' ? 1 : -1, U = r.world(`upperarm.${s}`), hand = r.world(`hand.${s}`), l = qRot(Hi, [hand[0] - hp[0], hand[1] - hp[1], hand[2] - hp[2]]);
    const band = cut.armsBand || ARMS.band, mx = Array.isArray(minX) ? minX[s === 'L' ? 0 : 1] : minX;
    if (l[1] < band[0] || l[1] > band[1] || o * l[0] >= mx) continue;
    const drop = Math.max(0.15, Math.hypot(hand[0] - U[0], hand[1] - U[1], hand[2] - U[2])), ang = o * Math.min(0.6, (mx - o * l[0]) / drop);
    const R = [fwd[0] * Math.sin(ang / 2), fwd[1] * Math.sin(ang / 2), fwd[2] * Math.sin(ang / 2), Math.cos(ang / 2)];
    for (const n of [`upperarm.${s}`, `forearm.${s}`, `hand.${s}`]) r.global[n] = qMul(R, r.global[n]);
    r.local[`upperarm.${s}`] = qMul(qInv(r.global[`shoulder.${s}`]), r.global[`upperarm.${s}`]);
  }
  if (cut.armsFront) for (const s of ['L', 'R']) {
    const [front, lo, wide] = cut.armsFront, U = r.world(`upperarm.${s}`), hand = r.world(`hand.${s}`), l = qRot(Hi, [hand[0] - hp[0], hand[1] - hp[1], hand[2] - hp[2]]);
    if (l[1] < lo || Math.abs(l[0]) > wide || l[2] >= front || l[2] < 0) continue;
    const side = qRot(H, [1, 0, 0]), drop = Math.max(0.15, Math.hypot(hand[0] - U[0], hand[1] - U[1], hand[2] - U[2])), ang = Math.min(0.3, (front - l[2]) / drop);
    const R = [side[0] * Math.sin(ang / 2), side[1] * Math.sin(ang / 2), side[2] * Math.sin(ang / 2), Math.cos(ang / 2)];
    for (const n of [`upperarm.${s}`, `forearm.${s}`, `hand.${s}`]) r.global[n] = qMul(R, r.global[n]);
    r.local[`upperarm.${s}`] = qMul(qInv(r.global[`shoulder.${s}`]), r.global[`upperarm.${s}`]);
  }
}

const LEG = { reach: 0.975, stand: 0.95 };
const SMOOTH = { sigma: 0.03, keep: ['hips', 'thigh', 'shin', 'foot'] };
function kneeRoom(r, pins, reach = LEG.reach) {
  let need = 0;
  for (const s of ['L', 'R']) {
    const H = r.world(`thigh.${s}`), A = pins[s] || r.world(`foot.${s}`), L = (len3(tgt.local(`shin.${s}`)) + len3(tgt.local(`foot.${s}`))) * reach;
    const hz = Math.hypot(A[0] - H[0], A[2] - H[2]);
    if (hz >= L) { need = Math.max(need, H[1] - A[1]); continue; }
    need = Math.max(need, H[1] - A[1] - Math.sqrt(L * L - hz * hz));
  }
  return Math.max(0, need);
}
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const cyc = (a, r, sigma) => { const P = a.length - 1, ext = [...a.slice(P - 3 * r, P), ...a.slice(0, P), ...a.slice(0, 3 * r + 1)], o = gauss(dilate(ext, r), sigma).slice(3 * r, 3 * r + P); return [...o, o[0]]; };
const dilate = (a, r) => a.map((_, i) => Math.max(...a.slice(Math.max(0, i - r), i + r + 1)));

function footPitch(frames, heading, dt, cut, prev = null) {
  if (cut.pitch === false) return null;
  const on = plantedFrames(frames, heading, dt, cut), out = {};
  const mid = (...v) => [0, 1, 2].map((c) => v.reduce((t, p) => t + p[c], 0) / v.length);
  for (const s of ['L', 'R']) {
    const pa = [], ra = [];
    frames.forEach((r, i) => {
      if (!on[s][i]) return;
      const P = solePoint(r, s, true), heel = mid(P[0], P[1]), ball = mid(P[4], P[5]), inner = mid(P[0], P[2]), outer = mid(P[1], P[3]);
      pa.push(Math.atan2(ball[1] - heel[1], Math.hypot(ball[0] - heel[0], ball[2] - heel[2])));
      ra.push(Math.atan2(inner[1] - outer[1], Math.hypot(inner[0] - outer[0], inner[2] - outer[2])));
    });
    const med = (a) => (a.length ? a.sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0);
    const p = med(pa), q = med(ra) * (s === 'L' ? 1 : -1);
    const fix = qMul([Math.sin(p / 2), 0, 0, Math.cos(p / 2)], [0, 0, Math.sin(q / 2), Math.cos(q / 2)]);
    out[s] = prev?.[s] ? qMul(prev[s], fix) : fix;
    if (process.env.DEBUG3) console.log(cut.name, s, 'pitch', (p * 57.3).toFixed(1), 'roll', (q * 57.3).toFixed(1));
  }
  return out;
}

const WARPED = ['hips', 'thigh', 'shin', 'foot', 'toe'];
function runWarp({ stance, flight, speed, blend = 0.015 }, planted, N, dt, off, dist) {
  const P = N - 1, fl = [];
  for (let k = 0; k < P; k++) { const i = (off + k) % P; fl.push(!planted.L[i] && !planted.R[i] ? 1 : 0); }
  const r = Math.max(1, Math.round(blend / dt)), w = [];
  for (let j = -3 * r; j <= 3 * r; j++) w.push(Math.exp(-(j * j) / (2 * r * r)));
  const f = fl.map((_, k) => { let s = 0, n = 0; for (let j = -3 * r; j <= 3 * r; j++) { s += fl[((k + j) % P + P) % P] * w[j + 3 * r]; n += w[j + 3 * r]; } return s / n; });
  const Tw = [0], Ew = [0];
  for (let k = 0; k < P; k++) Tw.push(Tw[k] + dt / (stance + (flight - stance) * f[k]));
  const T = Tw[P], E = speed * T - dist, inc = f.map((v, k) => v * (Tw[k + 1] - Tw[k])), sum = inc.reduce((a, b) => a + b, 0);
  for (let k = 0; k < P; k++) Ew.push(Ew[k] + (E * inc[k]) / sum);
  const at = (t) => {
    let lo = 0, hi = P;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (Tw[m] <= t) lo = m; else hi = m; }
    const u = Math.min(1, Math.max(0, (t - Tw[lo]) / (Tw[lo + 1] - Tw[lo])));
    return { x: lo + u, ext: Ew[lo] + (Ew[lo + 1] - Ew[lo]) * u };
  };
  if (process.env.DEBUG_WARP) console.log('warp T', T.toFixed(3), 'cadence', (120 / T).toFixed(0), 'extra per cycle', E.toFixed(3), 'flight share', (inc.reduce((a, b) => a + b, 0) / T).toFixed(2));
  return { T, speed, at };
}

const swingRamp = (planted, N) => {
  const c = [0], last = planted[N - 1] ? -1 : planted.lastIndexOf(true);
  for (let i = 1; i < N; i++) c.push(c[i - 1] + (i <= last || (planted[i - 1] && planted[i]) ? 0 : 1));
  const sm = c.map((_, i) => { let a = 0, n = 0; for (let j = -3; j <= 3; j++) { const k = Math.min(N - 1, Math.max(0, i + j)); a += c[k]; n++; } return a / n; });
  return sm.map((v) => (v - sm[0]) / (sm[N - 1] - sm[0]));
};

function bake(cut) {
  const { bvh, src } = load(cut.file), dt = bvh.frameTime, k = tgt.legLength / src.legLength;
  let fa = Math.max(1, Math.round(cut.range[0] / dt)), fb = Math.min(bvh.frames - 1, Math.round(cut.range[1] / dt));
  if (cut.loop) { const c = findCycle(bvh, src, k, fa, fb, cut.loop, cut.loopFrom); fa = c.s; fb = c.e; }
  const N = fb - fa + 1, idx = Array.from({ length: N }, (_, i) => fa + i);
  const hp = idx.map((f) => hipsPos(bvh, f));
  const rawHead = unwrap(idx.map((f) => hipsHeading(bvh, f)));
  let heading, origin = [hp[0][0], 0, hp[0][2]];
  if (cut.base !== undefined) {
    const fb0 = Math.round(cut.base / dt), w = Math.round(0.1 / dt), around = [];
    for (let f = fb0 - w; f <= fb0 + w; f++) around.push(hipsHeading(bvh, Math.min(bvh.frames - 1, Math.max(1, f))));
    const u = unwrap(around), h0 = u.reduce((s, v) => s + v, 0) / u.length, p = hipsPos(bvh, fb0);
    heading = idx.map(() => h0); origin = [p[0], 0, p[2]];
  } else if (cut.loop) {
    const d = [hp[N - 1][0] - hp[0][0], hp[N - 1][2] - hp[0][2]];
    const still = Math.hypot(d[0], d[1]) * k < 0.2, avg = rawHead.reduce((a, v) => a + v, 0) / N;
    heading = idx.map(() => (still ? avg : Math.atan2(d[0], d[1])));
  } else if (cut.mode === 'turn') heading = gauss(rawHead, (cut.smooth ?? 0.15) / dt);
  else if (cut.heading === 'travel') { const h0 = Math.atan2(hp[N - 1][0] - hp[0][0], hp[N - 1][2] - hp[0][2]); heading = idx.map(() => h0); }
  else { const h0 = rawHead.slice(0, Math.round(0.15 / dt)).reduce((s, v) => s + v, 0) / Math.round(0.15 / dt); heading = idx.map(() => h0); }
  const face = ((cut.face || 0) * Math.PI) / 180;
  heading = heading.map((h) => h + face);
  let opts = (i, extra = {}) => ({ heading: heading[i], origin, k, stride: cut.stride || 1, drop: cut.drop || 0, elbow: cut.elbow ?? 1, knees: cut.knees ?? null, ...extra });
  let frames = idx.map((f, i) => retargetFrame(bvh, src, tgt, f, opts(i)));
  const slope = cut.loop ? frames[N - 1].hips[1] - frames[0].hips[1] : 0, tilt = (i) => slope * (i / (N - 1));
  const opts0 = opts;
  const dip = (i) => (cut.dips || []).reduce((s, [t, d, w]) => s + d * Math.exp(-(((i * dt - t) / w) ** 2) / 2), cut.bend || 0);
  opts = (i, extra = {}) => { const o = opts0(i, extra); o.drop += tilt(i) + dip(i); return o; };
  frames = idx.map((f, i) => retargetFrame(bvh, src, tgt, f, opts(i)));
  let pitch = null;
  { const o1 = opts; opts = (i, extra = {}) => o1(i, { pitch, ...extra }); }
  for (let it = 0; it < 6; it++) { pitch = footPitch(frames, heading, dt, cut, pitch); frames = idx.map((f, i) => retargetFrame(bvh, src, tgt, f, opts(i))); }
  const lift = soleFloor(frames, dt, cut);
  frames = idx.map((f, i) => retargetFrame(bvh, src, tgt, f, opts(i, { drop: (cut.drop || 0) + lift })));
  const planted0 = plantedFrames(frames, heading, dt, cut);
  if (cut.pin !== false) {
    const pins = idx.map((f, i) => pinAnkles(frames, heading, planted0, i, dt, cut));
    const room = frames.map((r, i) => kneeRoom(r, pins[i], cut.knee ?? (cut.loop && cut.name !== 'idle' ? LEG.reach : LEG.stand))), sink = cut.loop ? cyc(room, Math.round(0.08 / dt), 0.04 / dt) : gauss(dilate(room, Math.round(0.08 / dt)), 0.04 / dt);
    if (process.env.DEBUG2 === cut.name) console.log('slope', slope, 'lift', lift, 'sink', sink.filter((_, i) => i % 8 === 0).map((v) => (v * 100).toFixed(1)).join(' '));
    frames = idx.map((f, i) => retargetFrame(bvh, src, tgt, f, opts(i, { drop: (cut.drop || 0) + lift + sink[i], ankles: pins[i] })));
  }
  for (const r of frames) clearArms(r, cut);
  if (process.env.DEBUG4 === cut.name) for (const s of ['L', 'R']) console.log(s, solePoint(frames[10], s, true).map((v) => (v[1] * 100).toFixed(1)).join(' '), 'ankle', frames[10].world(`foot.${s}`).map((v) => v.toFixed(3)).join(','), 'toe', frames[10].world(`toe.${s}`).map((v) => v.toFixed(3)).join(','));
  if (process.env.DEBUG2 === cut.name) for (const s of ['L', 'R']) console.log(s, frames.map((r, i) => (planted0[s][i] ? '*' : ' ') + (soleLow(r, s) * 100).toFixed(0) + '/' + (r.world(`foot.${s}`)[1] * 100).toFixed(0) + '/' + (r.hips[1] * 100).toFixed(0)).filter((_, i) => i % (+process.env.EVERY || 8) === 0).join(' '));
  const hx = frames.map((r) => r.hips[0]), hz = frames.map((r) => r.hips[2]);
  let rootX, rootZ;
  if (cut.loop) { rootX = hx.map(() => 0); rootZ = hz.map((_, i) => (hz[N - 1] - hz[0]) * (i / (N - 1))); }
  else if (cut.mode === 'inPlace' || cut.mode === 'turn') { const s = (cut.rootSmooth ?? 0.3) / dt; rootX = gaussOdd(hx, s).map((v, i, a) => v - a[0]); rootZ = gaussOdd(hz, s).map((v, i, a) => v - a[0]); }
  else { rootX = hx.map(() => 0); rootZ = hz.map(() => 0); }
  if (cut.center) { const cx = hx[0], cz = hz[0]; rootX = rootX.map((v) => v + cx); rootZ = rootZ.map((v) => v + cz); }
  let hips = frames.map((r, i) => [r.hips[0] - rootX[i], r.hips[1], r.hips[2] - rootZ[i]]);
  if (cut.mode === 'turn') {
    const W = frames.map((r, i) => rotYv([r.hips[0], 0, r.hips[2]], heading[i] - heading[0])), s2 = (cut.rootSmooth ?? 0.3) / dt;
    rootX = gaussOdd(W.map((w) => w[0]), s2).map((v, i, a) => v - a[0]); rootZ = gaussOdd(W.map((w) => w[2]), s2).map((v, i, a) => v - a[0]);
    hips = frames.map((r, i) => { const d = rotYv([W[i][0] - rootX[i], 0, W[i][2] - rootZ[i]], -(heading[i] - heading[0])); return [d[0], r.hips[1], d[2]]; });
  }
  if (cut.loop) { const dy = hips[N - 1][1] - hips[0][1], dx = hips[N - 1][0] - hips[0][0]; for (let i = 0; i < N; i++) { const u = i / (N - 1); hips[i][1] -= dy * u; hips[i][0] -= dx * u; } }

  if (cut.loop) for (const n of JOINTS) {
    const r = qMul(frames[N - 1].local[n], qInv(frames[0].local[n]));
    if (r[3] < 0) r.forEach((v, k) => { r[k] = -v; });
    const side = cut.closeInSwing && /^(thigh|shin|foot|toe)\.[LR]$/.test(n) ? n.slice(-1) : null, ramp = side ? swingRamp(planted0[side], N) : cut.closeInSwing && n === 'hips' ? swingRamp(planted0.L.map((v, i) => v || planted0.R[i]), N) : null;
    for (let i = 0; i < N; i++) frames[i].local[n] = qMul(qSlerp([0, 0, 0, 1], qInv(r), ramp ? ramp[i] : i / (N - 1)), frames[i].local[n]);
  }
  const rate = cut.rate || 1, fps = cut.fps || 30, srcDur = (N - 1) * dt;
  const off = cut.loop ? Math.max(0, planted0.L.findIndex((v, i) => v && !planted0.L[(i - 1 + N - 1) % (N - 1)])) : 0, lap = [rootX[N - 1] - rootX[0], rootZ[N - 1] - rootZ[0]];
  const warp = cut.loop && cut.warp ? runWarp(cut.warp, planted0, N, dt, off, lap[1]) : null;
  const duration = warp ? warp.T : srcDur / rate, keys = Math.max(2, Math.round(duration * fps) + 1);
  const times = Array.from({ length: keys }, (_, i) => (i / (keys - 1)) * duration);
  let wrapped = 0, ext = 0, xAbs = 0;
  const at = (t, legs = true) => {
    let x;
    if (warp && legs) { const w = warp.at(t); x = w.x + off; ext = w.ext; }
    else if (warp) { x = (t / duration) * (N - 1) + off; ext = warp.at(t).ext; }
    else x = (cut.reverse ? srcDur - t * rate : t * rate) / dt + off;
    xAbs = x;
    wrapped = 0;
    if (off && x >= N - 1) { x -= N - 1; wrapped = 1; }
    const i = Math.min(N - 2, Math.floor(x)); return [i, Math.min(1, Math.max(0, x - i))];
  };
  const base = cut.loop ? [rootX[off], rootZ[off]] : [0, 0];
  const bodyYaw = unwrap(gauss(rawHead, 0.1 / dt).map((v, i) => wrap(v - heading[i])));
  const rot = {}, pos = [], travel = [], yaw = [], srcAt = [];
  for (const n of JOINTS) rot[n] = [];
  const ankles = { L: [], R: [] };
  for (const t of times) {
    const [i, u] = at(t), A = frames[i], B = frames[i + 1];
    for (const n of JOINTS) {
      if (warp && !WARPED.some((k) => n.startsWith(k))) { const [j, v] = at(t, false); rot[n].push(qSlerp(frames[j].local[n], frames[j + 1].local[n], v)); }
      else rot[n].push(qSlerp(A.local[n], B.local[n], u));
    }
    at(t);
    srcAt.push(+(fa + i + u).toFixed(2));
    const h = hips[i].map((v, c) => v + (hips[i + 1][c] - v) * u);
    if (warp) h[2] += lap[1] * (xAbs - off) / (N - 1) + ext - warp.speed * t;
    pos.push(h);
    travel.push(warp ? [0, warp.speed * t] : [rootX[i] + (rootX[i + 1] - rootX[i]) * u + lap[0] * wrapped - base[0], rootZ[i] + (rootZ[i + 1] - rootZ[i]) * u + lap[1] * wrapped - base[1]]);
    yaw.push(cut.base !== undefined ? ((bodyYaw[i] + (bodyYaw[i + 1] - bodyYaw[i]) * u) * 180) / Math.PI : ((heading[i] + (heading[i + 1] - heading[i]) * u - heading[0]) * 180) / Math.PI);
    for (const s of ['L', 'R']) { const a = A.world(`foot.${s}`), b = B.world(`foot.${s}`); ankles[s].push(a.map((v, c) => v + (b[c] - v) * u)); }
  }
  if (cut.loop) for (const n of JOINTS) {
    const q = rot[n], r = qMul(q[keys - 1], qInv(q[0]));
    for (let i = 0; i < keys; i++) q[i] = qMul(qSlerp([0, 0, 0, 1], qInv(r), i / (keys - 1)), q[i]);
  }
  if (cut.amplify) for (const [n, f] of Object.entries(cut.amplify)) {
    const q0 = cut.toRest ? [0, 0, 0, 1] : rot[n][0], before = rot[n];
    rot[n] = rot[n].map((q) => { let d = qMul(qInv(q0), q); if (d[3] < 0) d = d.map((v) => -v); const a = Math.acos(Math.min(1, d[3])), s = Math.sin(a); if (s < 1e-6) return q; const b = a * f, k = Math.sin(b) / s; return qMul(q0, [d[0] * k, d[1] * k, d[2] * k, Math.cos(b)]); });
    if (n === 'hips' && cut.keepLegs) for (const c of ['thigh.L', 'thigh.R']) rot[c] = rot[c].map((q, i) => qMul(qMul(qInv(rot.hips[i]), before[i]), q));
  }
  if (cut.footTwist) for (const [s, o] of [['L', -1], ['R', 1]]) { const a = (o * cut.footTwist * Math.PI) / 360, q = [0, Math.sin(a), 0, Math.cos(a)]; rot[`foot.${s}`] = rot[`foot.${s}`].map((r) => qMul(q, r)); }
  for (const n of JOINTS) for (let i = 1; i < keys; i++) { const a = rot[n][i - 1], b = rot[n][i]; if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0) rot[n][i] = b.map((v) => -v); }
  const sig = (cut.smooth ?? SMOOTH.sigma) * fps;
  if (sig > 0.2) for (const n of JOINTS) {
    if (!cut.smoothAll && SMOOTH.keep.some((k) => n.startsWith(k))) continue;
    const q = rot[n], r = Math.ceil(sig * 2.5), out = [];
    for (let i = 0; i < keys; i++) {
      const acc = [0, 0, 0, 0];
      for (let j = -r; j <= r; j++) {
        let k = i + j;
        if (cut.loop) k = ((k % (keys - 1)) + (keys - 1)) % (keys - 1); else k = Math.min(keys - 1, Math.max(0, k));
        const w = Math.exp(-(j * j) / (2 * sig * sig)), b = q[k], d = q[i][0] * b[0] + q[i][1] * b[1] + q[i][2] * b[2] + q[i][3] * b[3] < 0 ? -1 : 1;
        for (let c = 0; c < 4; c++) acc[c] += b[c] * w * d;
      }
      const l = Math.hypot(...acc) || 1; out.push(acc.map((v) => v / l));
    }
    if (cut.loop) out[keys - 1] = out[0].slice();
    rot[n] = out;
  }
  if (cut.smoothAll && sig > 0.2) {
    const r = Math.ceil(sig * 2.5), P = keys - 1, src = pos.map((p) => p.slice());
    for (let i = 0; i < keys; i++) {
      const acc = [0, 0, 0]; let tw = 0;
      for (let j = -r; j <= r; j++) { const k = cut.loop ? (((i + j) % P) + P) % P : Math.min(P, Math.max(0, i + j)), w = Math.exp(-(j * j) / (2 * sig * sig)); for (let c = 0; c < 3; c++) acc[c] += src[k][c] * w; tw += w; }
      pos[i] = acc.map((v) => v / tw);
    }
    if (cut.loop) pos[P] = pos[0].slice();
  }

  const contacts = {};
  for (const s of ['L', 'R']) {
    const planted = times.map((t) => { const [i, u] = at(t); return planted0[s][u < 0.5 ? i : i + 1]; });
    const list = [];
    let start = null;
    for (let i = 0; i < keys; i++) { if (planted[i] && start === null) start = times[i]; if (!planted[i] && start !== null) { if (times[i] - start > 0.06) list.push([start, times[i]]); start = null; } }
    if (start !== null) list.push([start, times[keys - 1]]);
    if (cut.loop && list.length > 1 && list[0][0] === 0 && list[list.length - 1][1] === times[keys - 1]) { const last = list.pop(); list[0] = [last[0], list[0][1]]; }
    contacts[`foot.${s}`] = list.map(([a, b]) => [+a.toFixed(3), +b.toFixed(3)]);
  }

  if (cut.swingFlex) for (const s of ['L', 'R']) {
    const free = times.map((t) => { const [i, u] = at(t); return planted0[s][u < 0.5 ? i : i + 1] ? 0 : 1; }), r = Math.max(1, Math.round(0.04 * fps)), P = keys - 1;
    const w = free.map((_, i) => { let a = 0, n = 0; for (let j = -3 * r; j <= 3 * r; j++) { const k = cut.loop ? (((i + j) % P) + P) % P : Math.min(P, Math.max(0, i + j)), g = Math.exp(-(j * j) / (2 * r * r)); a += free[k] * g; n += g; } return a / n; });
    rot[`foot.${s}`] = rot[`foot.${s}`].map((q, i) => { const a = (-cut.swingFlex * w[i] * Math.PI) / 360; return qMul(q, [Math.sin(a), 0, 0, Math.cos(a)]); });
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

  let arc = null;
  if (cut.arc) {
    const mid = (t) => { const [i, u] = at(t), m = (f) => { const r = frames[f], a = r.world('hand.L'), b = r.world('hand.R'), c = r.world('upperarm.L'), d = r.world('upperarm.R'); return [0, 1, 2].map((x) => (a[x] + b[x] - c[x] - d[x]) / 2); }, A = m(i), B = m(i + 1); return A.map((v, x) => v + (B[x] - v) * u); };
    let s = 0, prev = mid(times[0]);
    arc = times.map((t) => { const q = mid(t); s += Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2]); prev = q; return +s.toFixed(4); });
  }
  const speed = warp ? warp.speed : cut.loop ? Math.hypot(rootX[N - 1] - rootX[0], rootZ[N - 1] - rootZ[0]) / duration : 0;
  return { name: cut.name, source: cut.file, frames: [fa, fb], phase: +(off / (N - 1)).toFixed(5), rate, reverse: !!cut.reverse, heading0: heading[0], origin, k, duration: +duration.toFixed(4), loop: !!cut.loop, fps, keys, speed: +speed.toFixed(3), joints: JOINTS, srcAt: warp ? srcAt : null, arc, rot, pos, travel, yaw, contacts, events };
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
      source: m.source, frames: m.frames, phase: m.phase, rate: m.rate, reverse: m.reverse, heading0: +m.heading0.toFixed(5), origin: m.origin.map((v) => +v.toFixed(4)), k: +m.k.toFixed(6), mirrored: m !== c, duration: m.duration, loop: m.loop, keys: m.keys, speed: m.speed, joints: m.joints, ...(m.srcAt ? { srcAt: m.srcAt } : {}),
      rot: enc(m.joints.flatMap((n) => m.rot[n].flat()), 32767), pos: enc(m.pos.flat(), 4000), travel: enc(m.travel.flat(), 4000), yaw: enc(m.yaw, 100),
      contacts: m.contacts, events: m.events, ...(m.arc ? { arc: m.arc } : {}),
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
