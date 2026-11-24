function support(P, d, off) {
  const v = P.v; let best = 0, bd = -Infinity;
  for (let i = 0; i < v.length; i++) { const s = v[i][0] * d[0] + v[i][1] * d[1] + v[i][2] * d[2]; if (s > bd) { bd = s; best = i; } }
  return off ? [v[best][0] + off[0], v[best][1] + off[1], v[best][2] + off[2]] : v[best];
}

const out = { dist: 0, pA: [0, 0, 0], pB: [0, 0, 0], overlap: false, iterations: 0 };

export function gjk(A, B, offA = null) {
  const W = [], SA = [], SB = [];
  let a0 = support(A, [1, 0, 0], offA), b0 = support(B, [-1, 0, 0], null);
  W.push([a0[0] - b0[0], a0[1] - b0[1], a0[2] - b0[2]]); SA.push(a0); SB.push(b0);
  let lam = [1];
  let v = W[0].slice();
  out.overlap = false;
  let it = 0;
  for (; it < 48; it++) {
    const vv = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    if (vv < 1e-18) { out.overlap = true; break; }
    const d = [-v[0], -v[1], -v[2]];
    const a = support(A, d, offA), b = support(B, v, null);
    const w = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    if (vv - (v[0] * w[0] + v[1] * w[1] + v[2] * w[2]) <= 1e-9 * Math.max(vv, 1e-6)) break;
    let dup = false;
    for (let i = 0; i < W.length; i++) if (Math.abs(W[i][0] - w[0]) + Math.abs(W[i][1] - w[1]) + Math.abs(W[i][2] - w[2]) < 1e-12) dup = true;
    if (dup) break;
    W.push(w); SA.push(a); SB.push(b);
    const r = closest(W, SA, SB);
    if (r === 'inside') { out.overlap = true; lam = null; break; }
    lam = r; v = [0, 0, 0];
    for (let i = 0; i < W.length; i++) { v[0] += W[i][0] * lam[i]; v[1] += W[i][1] * lam[i]; v[2] += W[i][2] * lam[i]; }
    if (W.length === 4) { out.overlap = true; break; }
  }
  out.iterations = it;
  if (out.overlap || !lam) { out.dist = 0; const p = SA[SA.length - 1]; out.pA = p.slice(); out.pB = p.slice(); return out; }
  const pA = [0, 0, 0], pB = [0, 0, 0];
  for (let i = 0; i < W.length; i++) for (let k = 0; k < 3; k++) { pA[k] += SA[i][k] * lam[i]; pB[k] += SB[i][k] * lam[i]; }
  out.pA = pA; out.pB = pB;
  out.dist = Math.hypot(pA[0] - pB[0], pA[1] - pB[1], pA[2] - pB[2]);
  return out;
}

function closest(W, SA, SB) {
  const keep = (idx, l) => {
    const n = idx.length, w0 = W[idx[0]], w1 = W[idx[1]], w2 = W[idx[2]], a0 = SA[idx[0]], a1 = SA[idx[1]], a2 = SA[idx[2]], b0 = SB[idx[0]], b1 = SB[idx[1]], b2 = SB[idx[2]];
    W[0] = w0; SA[0] = a0; SB[0] = b0;
    if (n > 1) { W[1] = w1; SA[1] = a1; SB[1] = b1; }
    if (n > 2) { W[2] = w2; SA[2] = a2; SB[2] = b2; }
    W.length = SA.length = SB.length = n;
    return l;
  };
  if (W.length === 2) return seg(W[0], W[1], 0, 1, keep);
  if (W.length === 3) return tri(W[0], W[1], W[2], 0, 1, 2, keep);
  const [p0, p1, p2, p3] = W;
  const faces = [[0, 1, 2, 3], [0, 3, 1, 2], [0, 2, 3, 1], [1, 3, 2, 0]];
  let best = null, bestD = Infinity, any = false;
  for (const [i, j, k, o] of faces) {
    const A = W[i], B = W[j], C = W[k], D = W[o];
    const n = crs(sub3(B, A), sub3(C, A)), sp = -dot3(A, n), sd = dot3(sub3(D, A), n);
    if (sp * sd < 0 || Math.abs(sd) < 1e-14) {
      any = true;
      const tmp = { W: [A, B, C] };
      const l = tri(A, B, C, 0, 1, 2, (idx, lw) => { tmp.idx = idx; return lw; });
      const q = [0, 0, 0]; tmp.idx.forEach((t, m) => { const P = [A, B, C][t]; q[0] += P[0] * l[m]; q[1] += P[1] * l[m]; q[2] += P[2] * l[m]; });
      const dd = dot3(q, q);
      if (dd < bestD) { bestD = dd; best = { idx: tmp.idx.map((t) => [i, j, k][t]), l }; }
    }
  }
  if (!any) return 'inside';
  return keep(best.idx, best.l);
}
function seg(A, B, ia, ib, keep) {
  const ab = sub3(B, A), t = -dot3(A, ab) / Math.max(dot3(ab, ab), 1e-30);
  if (t <= 0) return keep([ia], [1]);
  if (t >= 1) return keep([ib], [1]);
  return keep([ia, ib], [1 - t, t]);
}
function tri(a, b, c, ia, ib, ic, keep) {
  const ab = sub3(b, a), ac = sub3(c, a);
  const d1 = -dot3(ab, a), d2 = -dot3(ac, a);
  if (d1 <= 0 && d2 <= 0) return keep([ia], [1]);
  const d3 = -dot3(ab, b), d4 = -dot3(ac, b);
  if (d3 >= 0 && d4 <= d3) return keep([ib], [1]);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return keep([ia, ib], [1 - v, v]); }
  const d5 = -dot3(ab, c), d6 = -dot3(ac, c);
  if (d6 >= 0 && d5 <= d6) return keep([ic], [1]);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return keep([ia, ic], [1 - w, w]); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return keep([ib, ic], [1 - w, w]); }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return keep([ia, ib, ic], [1 - v - w, v, w]);
}
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function cast(A, delta, B, target = 0) {
  let t = 0;
  const off = [0, 0, 0], rad = A.r + B.r;
  const dl = Math.hypot(delta[0], delta[1], delta[2]);
  if (dl < 1e-12) return null;
  for (let i = 0; i < 40; i++) {
    off[0] = delta[0] * t; off[1] = delta[1] * t; off[2] = delta[2] * t;
    const g = gjk(A, B, off);
    if (g.overlap) return i === 0 ? { t: 0, normal: [-delta[0] / dl, -delta[1] / dl, -delta[2] / dl], point: g.pB.slice(), initial: true } : null;
    const n = [(g.pA[0] - g.pB[0]) / g.dist, (g.pA[1] - g.pB[1]) / g.dist, (g.pA[2] - g.pB[2]) / g.dist];
    const d = g.dist - rad - target;
    const closing = -(delta[0] * n[0] + delta[1] * n[1] + delta[2] * n[2]);
    if (d <= 1e-4) {
      if (closing <= 1e-4 * dl) return null;
      return { t, normal: n, point: [g.pB[0] + n[0] * B.r, g.pB[1] + n[1] * B.r, g.pB[2] + n[2] * B.r], initial: i === 0 && d < -1e-4 };
    }
    if (closing <= 1e-9 * dl) return null;
    t += d / closing;
    if (t > 1) return null;
  }
  return null;
}
