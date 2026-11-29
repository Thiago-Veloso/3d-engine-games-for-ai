import { PS, qfromTo, qslerp, qrot } from './skeleton.js';
import { twoBone, toWorld, translateModel, rotateModel } from './ik.js';
import { m4 } from '../core/math.js';

const UP = [0, 1, 0], ID = [0, 0, 0, 1];
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

function sideOf(name) {
  const n = name.toLowerCase();
  if (/left/.test(n) || /(^|[^a-z])l([^a-z]|$)/.test(n)) return 'L';
  if (/right/.test(n) || /(^|[^a-z])r([^a-z]|$)/.test(n)) return 'R';
  return null;
}

function restY(s, j) {
  const r = s.restModel, o = j * PS, R = s.root;
  return R ? R[1] * r[o] + R[5] * r[o + 1] + R[9] * r[o + 2] + R[13] : r[o + 1];
}

function toeOf(s, foot) {
  const kids = [];
  for (let i = 0; i < s.count; i++) if (s.parents[i] === foot) kids.push(i);
  return kids.find((k) => /toe|ball/i.test(s.names[k])) ?? kids[0] ?? -1;
}

export function findLegs(s) {
  const side = {};
  for (let i = 0; i < s.count; i++) {
    const n = s.names[i].toLowerCase();
    if (!/foot|ankle/.test(n) || /toe|ball|end|tip|nub|ik|target|pole|ctrl|roll|heel/.test(n)) continue;
    const k = sideOf(n), mid = s.parents[i], root = mid >= 0 ? s.parents[mid] : -1;
    if (!k || root < 0 || side[k]) continue;
    side[k] = { root, mid, end: i };
  }
  if (!side.L || !side.R) return null;
  const up = new Set();
  for (let j = side.L.root; j >= 0; j = s.parents[j]) up.add(j);
  let p = side.R.root;
  while (p >= 0 && !up.has(p)) p = s.parents[p];
  if (p < 0 || p === side.L.root || p === side.R.root) return null;
  for (const L of [side.L, side.R]) if (!(restY(s, L.root) > restY(s, L.mid) && restY(s, L.mid) > restY(s, L.end))) return null;
  return { legs: [side.L, side.R], pelvis: p };
}

export function recordSoles(data, s) {
  const st = data.stride, jo = 12 + (data.attributes.includes('tangent') ? 4 : 0) + (data.attributes.includes('uv2') ? 2 : 0), v = data.vertices, r = s.restModel, R = s.root;
  const soles = s.soles || (s.soles = new Map()), q = [0, 0, 0], band = 0.015;
  for (let o = 0; o < v.length; o += st) {
    let k = 0; for (let c = 1; c < 4; c++) if (v[o + jo + 4 + c] > v[o + jo + 4 + k]) k = c;
    const e = v[o + jo + k] | 0; if (e >= s.paletteCount) continue;
    const j = s.paletteJoints[e], l = m4.point(s.ibm.subarray(e * 16, e * 16 + 16), [v[o], v[o + 1], v[o + 2]]), jo2 = j * PS;
    qrot(r, jo2 + 3, [l[0] * r[jo2 + 7], l[1] * r[jo2 + 8], l[2] * r[jo2 + 9]], 0, q, 0);
    const m = [r[jo2] + q[0], r[jo2 + 1] + q[1], r[jo2 + 2] + q[2]], w = R ? m4.point(R, m) : m;
    let S = soles.get(j);
    if (!S) soles.set(j, (S = { min: Infinity, pts: [] }));
    if (w[1] > S.min + band) continue;
    if (w[1] < S.min) { S.min = w[1]; S.pts = S.pts.filter((p) => p[3] <= S.min + band); }
    S.pts.push([l[0], l[1], l[2], w[1], w[0], w[2]]);
  }
}

function soleOf(s, L, g) {
  const fromSkin = skinSole(s, L);
  if (fromSkin) return fromSkin;
  const r = s.restModel, P = (j) => [r[j * PS], r[j * PS + 1], r[j * PS + 2]], R = s.root, Ri = R ? m4.invert(R) : null;
  const up = (p) => (R ? m4.point(R, p) : p.slice()), down = (p) => (Ri ? m4.point(Ri, p) : p);
  const A = up(P(L.end));
  let tipM;
  if (L.toe >= 0) {
    const T = P(L.toe), d = Math.hypot(T[0] - r[L.end * PS], T[1] - r[L.end * PS + 1], T[2] - r[L.end * PS + 2]), t = s.tails[L.toe];
    const k = g.toeTip ?? (t && d > 1e-4 ? Math.hypot(t[0] - T[0], t[1] - T[1], t[2] - T[2]) / d : 0.5);
    tipM = [T[0] + (T[0] - r[L.end * PS]) * k, T[1] + (T[1] - r[L.end * PS + 1]) * k, T[2] + (T[2] - r[L.end * PS + 2]) * k];
  } else {
    const f = up([0, 0, 1]).map((x, i) => x - up([0, 0, 0])[i]);
    tipM = down([A[0] + f[0] * 0.15, A[1], A[2] + f[2] * 0.15]);
  }
  const tip = up(tipM), fx = tip[0] - A[0], fz = tip[2] - A[2], fl = Math.hypot(fx, fz) || 1, back = (g.heel ?? 0.3) * fl;
  const heel = down([A[0] - fx / fl * back, Math.min(0, tip[1]), A[2] - fz / fl * back]), ball = down([tip[0], Math.min(0, tip[1]), tip[2]]);
  const off = (p, j) => [p[0] - r[j * PS], p[1] - r[j * PS + 1], p[2] - r[j * PS + 2]];
  const inv = (j) => [-r[j * PS + 3], -r[j * PS + 4], -r[j * PS + 5], r[j * PS + 6]];
  const toeJ = L.toe >= 0 ? L.toe : L.end, h = [0, 0, 0], b = [0, 0, 0];
  qrot(inv(L.end), 0, off(heel, L.end), 0, h, 0);
  qrot(inv(toeJ), 0, off(ball, toeJ), 0, b, 0);
  const sc = (v, j) => v.map((x, i) => x / (r[j * PS + 7 + i] || 1));
  return { points: [{ j: L.end, at: sc(h, L.end) }, { j: toeJ, at: sc(b, toeJ) }], toeJ };
}

export function footPlacementGoal(a, g = {}) {
  const s = a.skeleton, e = a.engine, J = (n) => (typeof n === 'number' ? n : s.joint(n));
  let legs, pelvis = g.pelvis != null ? J(g.pelvis) : -1;
  if (g.legs) {
    legs = g.legs.map((l) => { const c = Array.isArray(l) ? l : l.chain; return { root: J(c[0]), mid: J(c[1]), end: J(c[2]), toe: l.toe === null ? -1 : l.toe !== undefined ? J(l.toe) : undefined, pole: l.pole, contact: l.contact }; });
  } else {
    const f = findLegs(s);
    if (!f) return null;
    legs = f.legs;
    if (pelvis < 0) pelvis = f.pelvis;
  }
  legs = legs.map((L) => {
    const M = { ...L, toe: L.toe === undefined ? toeOf(s, L.end) : L.toe };
    return { ...M, sole: soleOf(s, M, g), contact: M.contact ?? s.names[M.end], c: 0, dy: 0, g: null, n: UP.slice(), hits: [null, null], free: true };
  });
  const self = new Set([a.entity]);
  const filter = (c) => c.walkable !== false && !c.character && !c.body?.dynamic && !self.has(c.entity);
  const copy = (h) => h && { p: h.p.slice(), n: h.n.slice() };
  return {
    type: 'footPlacement', weight: 1, maxDrop: 0.4, maxRaise: 0.1, maxTilt: 35, align: 1, probe: 0.5, smooth: 0.08, footSmooth: 0.05, normalSmooth: 0.08, contactIn: 0.02, contactOut: 0.12,
    lift: [0.02, 0.08], castRate: 4, skipRate: 8, recast: 0.01, offscreen: true, heightAt: null,
    ...g, legs, pelvisId: pelvis, solve: solveFeet, offset: 0, ready: false, lastY: null,
    cast(x, z, top, bottom) {
      if (this.heightAt) {
        const y = this.heightAt(x, z, top);
        if (!Number.isFinite(y) || y < bottom || y > top) return null;
        if (!(this.align > 0)) return { p: [x, y, z], n: UP.slice() };
        const d = 0.08, h = (dx, dz) => { const v = this.heightAt(x + dx, z + dz, top); return Number.isFinite(v) ? v : y; };
        return { p: [x, y, z], n: norm([h(-d, 0) - h(d, 0), 2 * d, h(0, -d) - h(0, d)]) };
      }
      for (const at of a.attachments) self.add(at.entity);
      const ph = e.physics, hit = ph && ph.raycast([x, top, z], [0, -1, 0], top - bottom, { filter });
      if (!hit) return null;
      const n = hit.normal[1] < 0 ? [-hit.normal[0], -hit.normal[1], -hit.normal[2]] : hit.normal;
      return { p: hit.point.slice(), n: n.slice() };
    },
    save() { return { offset: this.offset, ready: this.ready, lastY: this.lastY, legs: this.legs.map((L) => ({ at: L.at && L.at.map((p) => p.slice()), c: L.c, dy: L.dy, g: L.g, n: L.n.slice(), free: L.free, hits: L.hits.map(copy) })) }; },
    load(d) { Object.assign(this, { offset: d.offset, ready: d.ready, lastY: d.lastY }); d.legs.forEach((x, i) => Object.assign(this.legs[i], { at: x.at && x.at.map((p) => p.slice()), c: x.c, dy: x.dy, g: x.g, n: x.n.slice(), free: x.free, hits: x.hits.map(copy) })); },
  };
}

function skinSole(s, L) {
  if (!s.soles) return null;
  const joints = [], walk = (j) => { joints.push(j); for (let i = 0; i < s.count; i++) if (s.parents[i] === j) walk(i); };
  walk(L.end);
  const pts = [];
  for (const j of joints) for (const p of s.soles.get(j)?.pts || []) pts.push([j, p]);
  if (pts.length < 2) return null;
  const lo = Math.min(...pts.map(([, p]) => p[3])), bottom = pts.filter(([, p]) => p[3] <= lo + 0.015);
  const A = restRooted(s, L.end), T = L.toe >= 0 ? restRooted(s, L.toe) : null;
  let fx = T ? T[0] - A[0] : 0, fz = T ? T[2] - A[2] : 0;
  if (Math.hypot(fx, fz) < 1e-4) { const c = bottom.reduce((m, [, p]) => [m[0] + p[4] / bottom.length, m[1] + p[5] / bottom.length], [0, 0]); fx = c[0] - A[0]; fz = c[1] - A[2]; }
  const fl = Math.hypot(fx, fz), along = ([, p]) => (p[4] * fx + p[5] * fz) / fl, side = ([, p]) => (p[5] * fx - p[4] * fz) / fl;
  const span = (f) => { let lo = Infinity, hi = -Infinity; for (const x of bottom) { const v = f(x); lo = Math.min(lo, v); hi = Math.max(hi, v); } return [lo, hi]; };
  const [a0, a1] = span(along), [s0, s1] = span(side);
  if (a1 - a0 < 1e-3) return null;
  const pick = (u, v) => bottom.reduce((m, x) => { const k = u * (along(x) - a0) / (a1 - a0) + v * (side(x) - s0) / Math.max(1e-3, s1 - s0); return k > m[0] ? [k, x] : m; }, [-Infinity, null])[1];
  const sel = s1 - s0 > 0.2 * (a1 - a0) ? [pick(-1, -1), pick(-1, 1), pick(1, -1), pick(1, 1)] : [pick(-1, 0), pick(1, 0)];
  const b = pick(1, 0);
  return { points: sel.map(([j, p]) => ({ j, at: p.slice(0, 3) })), toeJ: b[0] };
}

function restRooted(s, j) { const r = s.restModel, p = [r[j * PS], r[j * PS + 1], r[j * PS + 2]]; return s.root ? m4.point(s.root, p) : p; }

function fitNormal(on) {
  const n = on.length, ys = on.map(([p, h]) => planeY(h, p[0], p[2]));
  if (n >= 3) {
    let cx = 0, cz = 0, cy = 0;
    on.forEach(([p], i) => { cx += p[0] / n; cz += p[2] / n; cy += ys[i] / n; });
    let xx = 0, xz = 0, zz = 0, xy = 0, zy = 0;
    on.forEach(([p], i) => { const x = p[0] - cx, z = p[2] - cz, y = ys[i] - cy; xx += x * x; xz += x * z; zz += z * z; xy += x * y; zy += z * y; });
    const det = xx * zz - xz * xz;
    if (det > 1e-8) return norm([-(xy * zz - zy * xz) / det, 1, -(zy * xx - xy * xz) / det]);
  }
  const avg = norm(on.reduce((m, [, h]) => [m[0] + h.n[0], m[1] + h.n[1], m[2] + h.n[2]], [0, 0, 0]));
  if (n < 2) return avg;
  const [p0] = on[0], [p1] = on[n - 1], fx = p1[0] - p0[0], fz = p1[2] - p0[2], d = Math.hypot(fx, fz);
  if (d < 0.02) return avg;
  const f = [fx / d, 0, fz / d], r = [-f[2], 0, f[0]], sl = (ys[n - 1] - ys[0]) / d, k = -(avg[0] * r[0] + avg[2] * r[2]) / Math.max(0.2, avg[1]);
  return norm([-f[0] * sl - r[0] * k, 1, -f[2] * sl - r[2] * k]);
}

function planeY(h, x, z) { const n = h.n; return h.p[1] - (n[0] * (x - h.p[0]) + n[2] * (z - h.p[2])) / Math.max(0.2, n[1]); }

function clampTilt(n, max) {
  const cos = Math.cos(max * Math.PI / 180);
  if (n[1] >= cos) return n;
  const hl = Math.hypot(n[0], n[2]) || 1, sin = Math.sqrt(1 - cos * cos);
  return [n[0] / hl * sin, cos, n[2] / hl * sin];
}

function dirToModel(a, d) { const m = a.fromWorld; return norm([m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]]); }
function jointWorld(a, j) { const o = j * PS, M = a.model; return toWorld(a, [M[o], M[o + 1], M[o + 2]]); }
function pointOn(a, j, l) { const o = j * PS, M = a.model, v = [0, 0, 0]; qrot(M, o + 3, [l[0] * M[o + 7], l[1] * M[o + 8], l[2] * M[o + 9]], 0, v, 0); return toWorld(a, [M[o] + v[0], M[o + 1] + v[1], M[o + 2] + v[2]]); }

function solveFeet(a, g, dt) {
  const w = g.weight;
  if (!(w > 0) || (g.offscreen && a.offscreen) || (g.ready && a.rate >= g.skipRate)) return;
  const first = !g.ready, rate = (tau) => (first ? 1 : dt > 0 ? (tau > 0 ? 1 - Math.exp(-dt / tau) : 1) : 0);
  const baseY = a.toWorld[13], cast = first || !!g.heightAt || !(a.rate >= g.castRate);
  const scale = Math.hypot(a.toWorld[4], a.toWorld[5], a.toWorld[6]) || 1;
  const kin = rate(g.contactIn), kout = rate(g.contactOut), kf = rate(g.footSmooth), kn = rate(g.normalSmooth), qT = [0, 0, 0, 1], v = [0, 0, 0];
  let lo = Infinity, any = false, planted = false;
  for (const L of g.legs) {
    const A = jointWorld(a, L.end), S = L.sole.points.map((p) => pointOn(a, p.j, p.at));
    const clear = Math.min(...S.map((p) => p[1])) - baseY;
    let c = a.contact(L.contact);
    if (c == null) c = 1 - smoothstep(g.lift[0] * scale, g.lift[1] * scale, clear);
    L.c += (c - L.c) * (c > L.c ? kin : kout);
    const bottom = Math.min(A[1], baseY) - g.maxDrop - 0.25 * scale;
    if (cast && (!L.at || S.some((p, i) => Math.abs(p[0] - L.at[i][0]) + Math.abs(p[2] - L.at[i][2]) > g.recast * scale || p[1] < L.at[i][1] - 0.5 * g.probe * scale))) {
      L.hits = S.map((p) => g.cast(p[0], p[2], Math.max(p[1], baseY) + g.probe * scale, bottom));
      L.at = S;
    }
    const on = [];
    S.forEach((p, i) => { if (L.hits[i]) on.push([p, L.hits[i]]); });
    L.free = !on.length;
    if (L.free) { L.dy = 0; L.g = null; L.n = norm(L.n.map((x, i) => x + (UP[i] - x) * kn)); continue; }
    L.n = norm(L.n.map((x, i) => x + (clampTilt(fitNormal(on), g.maxTilt)[i] - x) * kn));
    const tilt = g.align * L.c * w;
    qslerp(ID, 0, qfromTo(UP, L.n, [0, 0, 0, 1]), 0, tilt, qT, 0);
    let hard = -Infinity, low = Infinity;
    for (const [p, h] of on) {
      qrot(qT, 0, [p[0] - A[0], p[1] - A[1], p[2] - A[2]], 0, v, 0);
      const gap = A[1] + v[1] - planeY(h, A[0] + v[0], A[2] + v[2]);
      hard = Math.max(hard, -gap); low = Math.min(low, gap);
    }
    const support = A[1] - low;
    L.g = L.g == null || Math.abs(support - L.g) > 0.5 * scale ? support : L.g + (support - L.g) * kf;
    const adapt = L.g - A[1] + Math.max(0, clear), swing = Math.max(0, hard);
    L.dy = swing + (Math.max(adapt, hard) - swing) * L.c;
    lo = Math.min(lo, L.dy * w); any = true;
    if (L.c > 0.5) planted = true;
  }
  const P = !any ? 0 : lo < 0 ? Math.max(-g.maxDrop, lo) : Math.min(g.maxRaise, lo), moved = g.lastY == null ? 0 : baseY - g.lastY;
  if (planted && Math.abs(moved) < 0.5 * scale) g.offset = Math.max(-g.maxDrop, Math.min(g.maxRaise, g.offset - moved));
  g.offset += (P - g.offset) * rate(g.smooth);
  g.lastY = baseY; g.ready = true;
  if (g.pelvisId >= 0 && Math.abs(g.offset) > 5e-4) { const m = a.fromWorld; translateModel(a, g.pelvisId, [m[4] * g.offset, m[5] * g.offset, m[6] * g.offset]); }
  const upM = dirToModel(a, UP);
  for (const L of g.legs) {
    const A = jointWorld(a, L.end), dy = L.free ? 0 : L.dy * w;
    const goalY = A[1] - (g.pelvisId >= 0 && Math.abs(g.offset) > 5e-4 ? g.offset : 0) + dy;
    if (Math.abs(goalY - A[1]) > 5e-4) {
      let pole = L.pole;
      if (!pole) {
        const R = jointWorld(a, L.root), K = jointWorld(a, L.mid), u = [K[0] - R[0], K[1] - R[1], K[2] - R[2]], t = [A[0] - K[0], A[1] - K[1], A[2] - K[2]];
        const c = (u[0] * t[0] + u[1] * t[1] + u[2] * t[2]) / ((Math.hypot(...u) * Math.hypot(...t)) || 1);
        if (c > 0.996) { const B = jointWorld(a, L.sole.toeJ), f = norm([B[0] - A[0], 0, B[2] - A[2]]); pole = [K[0] + f[0] * 0.5, K[1], K[2] + f[2] * 0.5]; }
      }
      twoBone(a, { root: L.root, mid: L.mid, end: L.end, target: [A[0], goalY, A[2]], pole, weight: 1, keepEnd: true });
    }
    const tilt = L.free ? 0 : g.align * L.c * w;
    if (tilt * Math.acos(Math.min(1, L.n[1])) > 0.009) {
      const q = qfromTo(upM, dirToModel(a, L.n), [0, 0, 0, 1]), part = new Float32Array(4);
      qslerp(ID, 0, q, 0, tilt, part, 0);
      rotateModel(a, L.end, part);
    }
  }
}
