import { gjk } from './gjk.js';
import { sub, dot, cross, len, norm, add, scale } from './vec.js';

export function contacts(A, B, margin) {
  if (B.kind === 'tris') return trisContacts(A, B, margin);
  if (B.kind === 'plane') return planeContacts(A, B, margin);
  if (A.kind === 'core' && B.kind === 'core') return coreCore(A, B, margin);
  if (A.kind === 'core' && B.kind === 'poly') return corePoly(A, B, margin);
  if (A.kind === 'poly' && B.kind === 'core') return flip(corePoly(B, A, margin));
  if (A.kind === 'poly' && B.kind === 'poly') return polyPoly(A, B, margin);
  return [];
}
const flip = (cs) => { for (const c of cs) { const t = c.pA; c.pA = c.pB; c.pB = t; c.n = [-c.n[0], -c.n[1], -c.n[2]]; } return cs; };
const mk = (pA, pB, n) => ({ pA, pB, n, sep: dot(sub(pB, pA), n) });

export function closestSegSeg(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s, t;
  if (a <= 1e-12 && e <= 1e-12) return [p1, p2, 0, 0];
  if (a <= 1e-12) { s = 0; t = clamp01(f / e); }
  else {
    const c = dot(d1, r);
    if (e <= 1e-12) { t = 0; s = clamp01(-c / a); }
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-12 ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp01(-c / a); } else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
    }
  }
  return [add(p1, scale(d1, s)), add(p2, scale(d2, t)), s, t];
}
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
function closestOnSeg(p, a, b) { const ab = sub(b, a), t = clamp01(dot(sub(p, a), ab) / Math.max(dot(ab, ab), 1e-30)); return add(a, scale(ab, t)); }
const segOf = (C) => (C.v.length === 1 ? [C.v[0], C.v[0]] : [C.v[0], C.v[1]]);

function coreCore(A, B, margin) {
  const [a0, a1] = segOf(A), [b0, b1] = segOf(B);
  const out = [];
  if (A.v.length === 2 && B.v.length === 2) {
    const da = sub(a1, a0), db = sub(b1, b0), la = len(da), lb = len(db);
    if (la > 1e-6 && lb > 1e-6 && Math.abs(dot(da, db)) / (la * lb) > 0.995) {
      const u = scale(da, 1 / la);
      let t0 = clamp01(dot(sub(b0, a0), u) / la), t1 = clamp01(dot(sub(b1, a0), u) / la);
      if (Math.abs(t1 - t0) * la > 0.02) {
        for (const t of [t0, t1]) {
          const pa = add(a0, scale(da, t)), pb = closestOnSeg(pa, b0, b1), d = len(sub(pb, pa));
          if (d < 1e-9) continue;
          const n = scale(sub(pb, pa), 1 / d);
          if (d - A.r - B.r <= margin) out.push(mk(add(pa, scale(n, A.r)), sub(pb, scale(n, B.r)), n));
        }
        if (out.length === 2) return out;
        out.length = 0;
      }
    }
  }
  const [c1, c2] = closestSegSeg(a0, a1, b0, b1);
  let d = len(sub(c2, c1)), n;
  if (d - A.r - B.r > margin) return out;
  if (d > 1e-9) n = scale(sub(c2, c1), 1 / d);
  else { const ax = A.v.length === 2 ? sub(a1, a0) : B.v.length === 2 ? sub(b1, b0) : [0, 1, 0]; n = norm(Math.abs(ax[1]) < 0.9 * len(ax) ? cross(ax, [0, 1, 0]) : cross(ax, [1, 0, 0])); }
  out.push(mk(add(c1, scale(n, A.r)), sub(c2, scale(n, B.r)), n));
  return out;
}

function corePoly(C, P, margin) {
  const out = [];
  const g = gjk(C, P);
  const [s0, s1] = segOf(C), capsule = C.v.length === 2;
  if (!g.overlap && g.dist > 1e-7) {
    if (g.dist - C.r > margin) return out;
    const n = scale(sub(g.pB, g.pA), 1 / g.dist);
    if (capsule) {
      let fi = -1, best = 0.95;
      for (let i = 0; i < P.faces.length; i++) { const s = -dot(P.faces[i].n, n); if (s > best) { best = s; fi = i; } }
      if (fi >= 0) {
        const f = P.faces[fi], sd = norm(sub(s1, s0));
        if (Math.abs(dot(sd, f.n)) < 0.25) {
          const seg = clipSegToFace(s0, s1, P, f);
          if (seg) {
            for (const q of seg) {
              const dist = dot(f.n, q) - f.d;
              if (dist - C.r <= margin) out.push(mk(sub(q, scale(f.n, C.r)), sub(q, scale(f.n, dist)), scale(f.n, -1)));
            }
            if (out.length) return out;
          }
        }
      }
    }
    out.push(mk(add(g.pA, scale(n, C.r)), g.pB.slice(), n));
    return out;
  }
  let bestSep = -Infinity, bestF = -1;
  for (let i = 0; i < P.faces.length; i++) {
    const f = P.faces[i];
    const s = Math.min(dot(f.n, s0), dot(f.n, s1)) - f.d - C.r;
    if (s > bestSep) { bestSep = s; bestF = i; }
  }
  let edgeAxis = null, edgeSep = -Infinity;
  if (capsule) {
    const sd = sub(s1, s0);
    for (const e of P.dirs) {
      let ax = cross(sd, e); const l = len(ax); if (l < 1e-6 * len(sd)) continue; ax = scale(ax, 1 / l);
      const [pmin, pmax] = project(P.v, ax), cmin = Math.min(dot(ax, s0), dot(ax, s1)) - C.r, cmax = Math.max(dot(ax, s0), dot(ax, s1)) + C.r;
      let s = pmin - cmax, n = ax;
      if (cmin - pmax > s) { s = cmin - pmax; n = scale(ax, -1); }
      if (s > edgeSep) { edgeSep = s; edgeAxis = n; }
    }
  }
  if (bestSep > margin && (!edgeAxis || edgeSep > margin)) return out;
  if (edgeAxis && edgeSep > bestSep + 0.005) {
    const n = edgeAxis;
    let be = null, bp = Infinity;
    for (const e of P.edges) { const m = dot(n, P.v[e.a]) + dot(n, P.v[e.b]); if (m < bp) { bp = m; be = e; } }
    const [cs, ce] = closestSegSeg(s0, s1, P.v[be.a], P.v[be.b]);
    out.push(mk(add(cs, scale(n, C.r)), ce, n));
    return out;
  }
  const f = P.faces[bestF];
  const pts = capsule ? (clipSegToFace(s0, s1, P, f) || [dot(f.n, s0) < dot(f.n, s1) ? s0 : s1]) : [s0];
  for (const q of pts) {
    const dist = dot(f.n, q) - f.d;
    if (dist - C.r <= margin) out.push(mk(sub(q, scale(f.n, C.r)), sub(q, scale(f.n, dist)), scale(f.n, -1)));
  }
  return out;
}
function project(V, ax) { let mn = Infinity, mx = -Infinity; for (const v of V) { const s = v[0] * ax[0] + v[1] * ax[1] + v[2] * ax[2]; if (s < mn) mn = s; if (s > mx) mx = s; } return [mn, mx]; }
function clipSegToFace(s0, s1, P, f) {
  let t0 = 0, t1 = 1;
  const d = sub(s1, s0), m = f.v.length;
  for (let i = 0; i < m; i++) {
    const a = P.v[f.v[i]], b = P.v[f.v[(i + 1) % m]], sn = cross(sub(b, a), f.n);
    const da = dot(sn, sub(s0, a)), dd = dot(sn, d);
    if (Math.abs(dd) < 1e-12) { if (da > 0) return null; continue; }
    const t = -da / dd;
    if (dd > 0) t1 = Math.min(t1, t); else t0 = Math.max(t0, t);
    if (t0 > t1) return null;
  }
  return [add(s0, scale(d, t0)), add(s0, scale(d, t1))];
}

function polyPoly(A, B, margin) {
  const [sa, fa] = faceQuery(A, B);
  if (sa > margin) return [];
  const [sb, fb] = faceQuery(B, A);
  if (sb > margin) return [];
  const eq = (B.tri && !B.tri.active) || (A.tri && !A.tri.active) ? NO_EDGE : A.tri || B.tri ? edgeQuery(A, B, margin) : gaussEdges(A, B, margin);
  if (eq.sep > margin) return [];
  const faceBest = Math.max(sa, sb);
  if (eq.axis && eq.sep > faceBest + 0.005 + 0.02 * Math.abs(faceBest)) {
    const n = eq.axis;
    let ea = eq.ea, eb = eq.eb;
    if (!ea) {
      let ma = -Infinity, mb = Infinity;
      for (const e of A.edges) { if (Math.abs(dot(norm(sub(A.v[e.b], A.v[e.a])), eq.dA)) < 0.999) continue; const m = dot(n, A.v[e.a]) + dot(n, A.v[e.b]); if (m > ma) { ma = m; ea = e; } }
      for (const e of B.edges) { if (Math.abs(dot(norm(sub(B.v[e.b], B.v[e.a])), eq.dB)) < 0.999) continue; const m = dot(n, B.v[e.a]) + dot(n, B.v[e.b]); if (m < mb) { mb = m; eb = e; } }
    }
    if (ea && eb) {
      const [c1, c2] = closestSegSeg(A.v[ea.a], A.v[ea.b], B.v[eb.a], B.v[eb.b]);
      return [{ pA: c1, pB: c2, n, sep: dot(sub(c2, c1), n) }];
    }
  }
  const refA = !(sb > sa + 0.001 + 0.01 * Math.abs(sa));
  const R = refA ? A : B, I = refA ? B : A, rf = R.faces[refA ? fa : fb];
  let fi = 0, md = Infinity;
  for (let i = 0; i < I.faces.length; i++) { const d = dot(I.faces[i].n, rf.n); if (d < md) { md = d; fi = i; } }
  let poly = I.faces[fi].v.map((k) => I.v[k]);
  const m = rf.v.length;
  for (let i = 0; i < m && poly.length; i++) {
    const a = R.v[rf.v[i]], b = R.v[rf.v[(i + 1) % m]], sn = norm(cross(sub(b, a), rf.n));
    poly = clipPoly(poly, sn, dot(sn, a));
  }
  const out = [];
  for (const p of poly) {
    const s = dot(rf.n, p) - rf.d;
    if (s > margin) continue;
    const onR = sub(p, scale(rf.n, s));
    if (refA) out.push({ pA: onR, pB: p, n: rf.n, sep: s });
    else out.push({ pA: p, pB: onR, n: scale(rf.n, -1), sep: s });
  }
  return reduce(out);
}
function faceQuery(A, B) {
  let best = -Infinity, bi = -1;
  for (let i = 0; i < A.faces.length; i++) {
    const f = A.faces[i];
    if (f.skip) continue;
    let mn = Infinity;
    for (const v of B.v) { const s = f.n[0] * v[0] + f.n[1] * v[1] + f.n[2] * v[2]; if (s < mn) mn = s; }
    const sep = mn - f.d - (B.r || 0);
    if (sep > best) { best = sep; bi = i; }
  }
  return [best, bi];
}
const NO_EDGE = { sep: -Infinity, axis: null };
let gaussBuf = new Float64Array(256 * 9);
function gaussEdges(A, B, margin) {
  const VA = A.v, VB = B.v, FA = A.faces, FB = B.faces, EA = A.edges, EB = B.edges, C = A.center, nb = EB.length;
  if (gaussBuf.length < nb * 9) gaussBuf = new Float64Array(nb * 18);
  const G = gaussBuf;
  for (let j = 0; j < nb; j++) {
    const e = EB[j], u = FB[e.f0].n, v = FB[e.f1].n, o = j * 9;
    G[o] = -u[0]; G[o + 1] = -u[1]; G[o + 2] = -u[2]; G[o + 3] = -v[0]; G[o + 4] = -v[1]; G[o + 5] = -v[2];
    G[o + 6] = v[1] * u[2] - v[2] * u[1]; G[o + 7] = v[2] * u[0] - v[0] * u[2]; G[o + 8] = v[0] * u[1] - v[1] * u[0];
  }
  let best = -Infinity, bi = -1, bj = -1, nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < EA.length; i++) {
    const e = EA[i], a = FA[e.f0].n, b = FA[e.f1].n;
    const bax = b[1] * a[2] - b[2] * a[1], bay = b[2] * a[0] - b[0] * a[2], baz = b[0] * a[1] - b[1] * a[0];
    const P = VA[e.a], Q = VA[e.b], e1x = Q[0] - P[0], e1y = Q[1] - P[1], e1z = Q[2] - P[2], l1 = e1x * e1x + e1y * e1y + e1z * e1z;
    for (let j = 0, o = 0; j < nb; j++, o += 9) {
      const cba = G[o] * bax + G[o + 1] * bay + G[o + 2] * baz, dba = G[o + 3] * bax + G[o + 4] * bay + G[o + 5] * baz;
      if (cba * dba >= 0) continue;
      const adc = a[0] * G[o + 6] + a[1] * G[o + 7] + a[2] * G[o + 8], bdc = b[0] * G[o + 6] + b[1] * G[o + 7] + b[2] * G[o + 8];
      if (adc * bdc >= 0 || cba * bdc <= 0) continue;
      const f = EB[j], R = VB[f.a], S = VB[f.b], e2x = S[0] - R[0], e2y = S[1] - R[1], e2z = S[2] - R[2];
      let x = e1y * e2z - e1z * e2y, y = e1z * e2x - e1x * e2z, z = e1x * e2y - e1y * e2x;
      const l = Math.sqrt(x * x + y * y + z * z);
      if (l < 0.005 * Math.sqrt(l1 * (e2x * e2x + e2y * e2y + e2z * e2z))) continue;
      x /= l; y /= l; z /= l;
      if (x * (P[0] - C[0]) + y * (P[1] - C[1]) + z * (P[2] - C[2]) < 0) { x = -x; y = -y; z = -z; }
      const s = x * (R[0] - P[0]) + y * (R[1] - P[1]) + z * (R[2] - P[2]);
      if (s > best) { best = s; bi = i; bj = j; nx = x; ny = y; nz = z; if (s > margin) return { sep: s, axis: [x, y, z], ea: e, eb: f }; }
    }
  }
  return bi < 0 ? NO_EDGE : { sep: best, axis: [nx, ny, nz], ea: EA[bi], eb: EB[bj] };
}
function edgeQuery(A, B, margin = Infinity) {
  let best = -Infinity, axis = null, dA = null, dB = null;
  const VA = A.v, VB = B.v;
  for (const ea of A.dirs) for (const eb of B.dirs) {
    let x = ea[1] * eb[2] - ea[2] * eb[1], y = ea[2] * eb[0] - ea[0] * eb[2], z = ea[0] * eb[1] - ea[1] * eb[0];
    const l = Math.sqrt(x * x + y * y + z * z); if (l < 1e-5) continue; x /= l; y /= l; z /= l;
    let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
    for (let i = 0; i < VA.length; i++) { const v = VA[i], p = v[0] * x + v[1] * y + v[2] * z; if (p < amin) amin = p; if (p > amax) amax = p; }
    for (let i = 0; i < VB.length; i++) { const v = VB[i], p = v[0] * x + v[1] * y + v[2] * z; if (p < bmin) bmin = p; if (p > bmax) bmax = p; }
    let s = bmin - amax, sg = 1;
    if (amin - bmax > s) { s = amin - bmax; sg = -1; }
    if (s > best) { best = s; axis = [x * sg, y * sg, z * sg]; dA = ea; dB = eb; if (s > margin) return { sep: s, axis, dA, dB }; }
  }
  return { sep: best, axis, dA, dB };
}
function clipPoly(poly, n, d) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], da = dot(n, a) - d, db = dot(n, b) - d;
    if (da <= 0) out.push(a);
    if ((da <= 0) !== (db <= 0)) { const t = da / (da - db); out.push(add(a, scale(sub(b, a), t))); }
  }
  return out;
}
export function reduce(cs) {
  if (cs.length <= 4) return cs;
  const P = (c) => c.pB;
  let i0 = 0; for (let i = 1; i < cs.length; i++) if (cs[i].sep < cs[i0].sep) i0 = i;
  let i1 = -1, d1 = -1; for (let i = 0; i < cs.length; i++) { const d = len(sub(P(cs[i]), P(cs[i0]))); if (d > d1) { d1 = d; i1 = i; } }
  const n = cs[i0].n, a = P(cs[i0]), b = P(cs[i1]);
  const area = (p) => dot(cross(sub(b, a), sub(p, a)), n);
  let i2 = -1, i3 = -1, mx = 0, mn = 0;
  for (let i = 0; i < cs.length; i++) { if (i === i0 || i === i1) continue; const s = area(P(cs[i])); if (s > mx) { mx = s; i2 = i; } if (s < mn) { mn = s; i3 = i; } }
  return [i0, i1, i2, i3].filter((i) => i >= 0).map((i) => cs[i]);
}

function planeContacts(A, B, margin) {
  const out = [], n = B.n, r = A.r || 0;
  for (const v of A.v) {
    const dist = dot(n, v) - B.d;
    if (dist - r > margin) continue;
    out.push({ pA: sub(v, scale(n, r)), pB: sub(v, scale(n, dist)), n: scale(n, -1), sep: dist - r });
  }
  return reduce(out);
}

export function triProxy(a, b, c, active = 7, oneSided = false) {
  const n = norm(cross(sub(b, a), sub(c, a))), d = dot(n, a);
  const e0 = norm(sub(b, a)), e1 = norm(sub(c, b)), e2 = norm(sub(a, c));
  return {
    kind: 'poly', v: [a, b, c], r: 0,
    faces: [{ v: [0, 1, 2], n, d }, { v: [2, 1, 0], n: scale(n, -1), d: -d, skip: oneSided }],
    dirs: [e0, e1, e2], edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 0 }],
    center: scale(add(add(a, b), c), 1 / 3), tri: { n, active, oneSided },
  };
}
function trisContacts(A, B, margin) {
  const all = [];
  B.each(A.aabb, margin, (T) => {
    const cs = A.kind === 'core' ? corePoly(A, T, margin) : polyPoly(A, T, margin);
    for (const c of cs) { fixEdge(c, T, A); all.push(c); }
  });
  return reduce(all);
}
function fixEdge(c, T, A) {
  const { n: fn, active, oneSided } = T.tri;
  const sepDir = scale(c.n, -1);
  const al = dot(sepDir, fn);
  if (al > 0.9999) return;
  let face = fn;
  if (!oneSided && al < 0) { if (al < -0.9999) return; face = scale(fn, -1); }
  if (al < 0 && oneSided) return pushAlong(c, face, T, A);
  const [a, b, d] = T.v, p = c.pB;
  const bc = bary(p, a, b, d), tol = 1e-3;
  const onE = [bc[2] < tol, bc[0] < tol, bc[1] < tol];
  const cnt = onE.filter(Boolean).length;
  let smooth;
  if (cnt === 0) smooth = true;
  else if (cnt === 1) smooth = !(active & (onE[0] ? 1 : onE[1] ? 2 : 4));
  else { const m = (onE[0] ? 1 : 0) | (onE[1] ? 2 : 0) | (onE[2] ? 4 : 0); smooth = !(active & m); }
  if (!smooth) return;
  pushAlong(c, face, T, A);
}
function pushAlong(c, face, T, A) {
  if (A.kind === 'core') {
    let q = A.v[0]; if (A.v.length === 2 && dot(A.v[1], face) < dot(q, face)) q = A.v[1];
    if (A.v.length === 2 && Math.abs(dot(sub(A.v[1], A.v[0]), face)) < 1e-6 * len(sub(A.v[1], A.v[0]))) q = closestOnSeg(c.pA, A.v[0], A.v[1]);
    c.pA = sub(q, scale(face, A.r));
  }
  const a = T.v[0], dist = dot(sub(c.pA, a), face);
  c.pB = sub(c.pA, scale(face, dist)); c.n = scale(face, -1); c.sep = dist;
}
function bary(p, a, b, c) {
  const v0 = sub(b, a), v1 = sub(c, a), v2 = sub(p, a);
  const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1), den = d00 * d11 - d01 * d01;
  if (Math.abs(den) < 1e-20) return [1, 0, 0];
  const v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den;
  return [1 - v - w, v, w];
}

export function overlaps(A, B) {
  if (B.kind === 'tris') { let hit = false; B.each(A.aabb, 0, (T) => { if (!hit && gjkOverlap(A, T)) hit = true; }); return hit; }
  if (A.kind === 'tris') return overlaps(B, A);
  if (B.kind === 'plane') { const r = A.r || 0; return A.v.some((v) => dot(B.n, v) - B.d - r < 0); }
  if (A.kind === 'plane') return overlaps(B, A);
  return gjkOverlap(A, B);
}
function gjkOverlap(A, B) { const g = gjk(A, B); return g.overlap || g.dist < (A.r || 0) + (B.r || 0); }
