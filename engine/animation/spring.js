import { PS, qrot, qfromTo, qslerp } from './skeleton.js';
import { toWorld, rotateModel } from './ik.js';

const QI = new Float32Array([0, 0, 0, 1]), QP = new Float32Array(4);

export function springCoefficients(w, z, t, out = new Float64Array(4)) {
  if (t <= 0) { out[0] = 1; out[1] = 0; out[2] = 0; out[3] = 1; return out; }
  if (Math.abs(z - 1) < 1e-4) {
    const e = Math.exp(-w * t);
    out[0] = (1 + w * t) * e; out[1] = t * e; out[2] = -w * w * t * e; out[3] = (1 - w * t) * e;
  } else if (z < 1) {
    const wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * t), c = Math.cos(wd * t), s = Math.sin(wd * t);
    out[0] = e * (c + (z * w / wd) * s); out[1] = e * s / wd; out[2] = -e * (w * w / wd) * s; out[3] = e * (c - (z * w / wd) * s);
  } else {
    const q = Math.sqrt(z * z - 1), r1 = -w * (z - q), r2 = -w * (z + q), e1 = Math.exp(r1 * t), e2 = Math.exp(r2 * t), k = 1 / (r1 - r2);
    out[0] = (-r2 * e1 + r1 * e2) * k; out[1] = (e1 - e2) * k; out[2] = (-r2 * r1 * e1 + r1 * r2 * e2) * k; out[3] = (r1 * e1 - r2 * e2) * k;
  }
  return out;
}

export function springGoal(a, g) {
  const s = a.skeleton, chains = (g.chains || [g.joints]).map((c) => [].concat(c).map((n) => s.joint(n)));
  const nodes = [];
  for (const c of chains) c.forEach((j, i) => {
    const next = c[i + 1];
    let tip;
    if (next !== undefined) tip = { joint: next };
    else {
      const t = s.tails[j], r = s.restModel, o = j * PS;
      let d;
      if (t) d = [t[0] - r[o], t[1] - r[o + 1], t[2] - r[o + 2]];
      else { const p = s.parents[j], po = p * PS; d = p >= 0 ? [(r[o] - r[po]) * 0.6, (r[o + 1] - r[po + 1]) * 0.6, (r[o + 2] - r[po + 2]) * 0.6] : [0, -0.1, 0]; }
      const inv = [-r[o + 3], -r[o + 4], -r[o + 5], r[o + 6]], l = [0, 0, 0]; qrot(inv, 0, d, 0, l, 0);
      tip = { local: [l[0] / r[o + 7], l[1] / r[o + 8], l[2] / r[o + 9]] };
    }
    nodes.push({ joint: j, tip, x: null, v: [0, 0, 0], tPrev: null });
  });
  const colliders = (g.colliders || []).map((c) => ({ joint: s.joint(c.joint), radius: c.radius ?? 0.1, offset: c.offset || [0, 0, 0] }));
  return { type: 'spring', weight: 1, frequency: 3, damping: 1, gravity: 0, force: null, limit: 60, radius: 0.01, reset: 1, ...g, nodes, colliderList: colliders, solve: solveSpring, coef: new Float64Array(4), time: 0,
    save() { return { time: this.time, nodes: this.nodes.map((n) => ({ x: n.x && n.x.slice(), v: n.v.slice(), tPrev: n.tPrev && n.tPrev.slice() })) }; },
    load(d) { this.time = d.time; d.nodes.forEach((s, i) => Object.assign(this.nodes[i], { x: s.x && s.x.slice(), v: s.v.slice(), tPrev: s.tPrev && s.tPrev.slice() })); } };
}

function tipWorld(a, n) {
  const M = a.model;
  if (n.tip.joint !== undefined) { const o = n.tip.joint * PS; return toWorld(a, [M[o], M[o + 1], M[o + 2]]); }
  const o = n.joint * PS, l = n.tip.local, v = [l[0] * M[o + 7], l[1] * M[o + 8], l[2] * M[o + 9]], r = [0, 0, 0];
  qrot(M, o + 3, v, 0, r, 0);
  return toWorld(a, [M[o] + r[0], M[o + 1] + r[1], M[o + 2] + r[2]]);
}
function dirToModel(a, d) { const m = a.fromWorld; return [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]]; }
const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

function solveSpring(a, g, dt) {
  const w = 2 * Math.PI * Math.max(0.01, g.frequency), C = springCoefficients(w, Math.max(0.01, g.damping), dt, g.coef), M = a.model;
  g.time += dt;
  const f = typeof g.force === 'function' ? g.force(g.time, a) : g.force, acc = [(f?.[0] || 0), (f?.[1] || 0) - (g.gravity || 0), (f?.[2] || 0)];
  const sag = [acc[0] / (w * w), acc[1] / (w * w), acc[2] / (w * w)], cl = g.colliderList.map((c) => {
    const o = c.joint * PS, r = [0, 0, 0]; qrot(M, o + 3, c.offset, 0, r, 0);
    const sc = Math.hypot(a.toWorld[0], a.toWorld[1], a.toWorld[2]);
    return { p: toWorld(a, [M[o] + r[0] * M[o + 7], M[o + 1] + r[1] * M[o + 8], M[o + 2] + r[2] * M[o + 9]]), r: c.radius * sc };
  });
  for (const n of g.nodes) {
    const o = n.joint * PS, P = toWorld(a, [M[o], M[o + 1], M[o + 2]]), A = tipWorld(a, n);
    const ad = [A[0] - P[0], A[1] - P[1], A[2] - P[2]], len = Math.hypot(ad[0], ad[1], ad[2]);
    if (len < 1e-6) continue;
    const T = [A[0] + sag[0], A[1] + sag[1], A[2] + sag[2]];
    if (!n.x || Math.hypot(n.x[0] - A[0], n.x[1] - A[1], n.x[2] - A[2]) > g.reset) { n.x = A.slice(); n.v = [0, 0, 0]; n.tPrev = T.slice(); }
    if (dt > 0) {
      for (let c = 0; c < 3; c++) {
        const vt = (T[c] - n.tPrev[c]) / dt, y0 = n.x[c] - n.tPrev[c], w0 = n.v[c] - vt;
        n.x[c] = T[c] + C[0] * y0 + C[1] * w0; n.v[c] = vt + C[2] * y0 + C[3] * w0;
      }
      n.tPrev = T;
      for (const s of cl) {
        const d = [n.x[0] - s.p[0], n.x[1] - s.p[1], n.x[2] - s.p[2]], l = Math.hypot(d[0], d[1], d[2]), min = s.r + g.radius;
        if (l < min && l > 1e-6) { const k = min / l; n.x = [s.p[0] + d[0] * k, s.p[1] + d[1] * k, s.p[2] + d[2] * k]; const nn = [d[0] / l, d[1] / l, d[2] / l], vn = n.v[0] * nn[0] + n.v[1] * nn[1] + n.v[2] * nn[2]; if (vn < 0) n.v = [n.v[0] - vn * nn[0], n.v[1] - vn * nn[1], n.v[2] - vn * nn[2]]; }
      }
    }
    const a0 = norm(ad);
    let dir = norm([n.x[0] - P[0], n.x[1] - P[1], n.x[2] - P[2]]);
    const cosA = Math.max(-1, Math.min(1, a0[0] * dir[0] + a0[1] * dir[1] + a0[2] * dir[2])), ang = Math.acos(cosA), lim = g.limit * Math.PI / 180;
    if (ang > lim) {
      const q = qfromTo(a0, dir, [0, 0, 0, 1]); qslerp(QI, 0, q, 0, lim / ang, QP, 0);
      const r = [0, 0, 0]; qrot(QP, 0, a0, 0, r, 0); dir = r;
    }
    if (dt > 0) {
      const x = [P[0] + dir[0] * len, P[1] + dir[1] * len, P[2] + dir[2] * len], vr = n.v[0] * dir[0] + n.v[1] * dir[1] + n.v[2] * dir[2];
      n.x = x; n.v = [n.v[0] - vr * dir[0], n.v[1] - vr * dir[1], n.v[2] - vr * dir[2]];
    }
    const q = qfromTo(norm(dirToModel(a, a0)), norm(dirToModel(a, dir)), [0, 0, 0, 1]);
    if (g.weight < 1) { qslerp(QI, 0, q, 0, g.weight, QP, 0); rotateModel(a, n.joint, QP); } else rotateModel(a, n.joint, q);
  }
}
