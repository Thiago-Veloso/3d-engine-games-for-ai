export function area(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; s += p[0] * q[1] - q[0] * p[1]; }
  return s / 2;
}
export const ccw = (poly) => (area(poly) < 0 ? poly.slice().reverse() : poly.slice());
export const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

const radiusAt = (R, p, i) => (typeof R === 'function' ? R(p, i) : Array.isArray(R) ? R[i] ?? 0 : R);

export function fillet(poly, radius, { segments = 3 } = {}) {
  const n = poly.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = poly[i], a = poly[(i + n - 1) % n], b = poly[(i + 1) % n], r = radiusAt(radius, p, i) || 0;
    const u1 = [a[0] - p[0], a[1] - p[1]], u2 = [b[0] - p[0], b[1] - p[1]], l1 = Math.hypot(u1[0], u1[1]), l2 = Math.hypot(u2[0], u2[1]);
    if (r <= 0 || l1 < 1e-12 || l2 < 1e-12) { out.push(p.slice()); continue; }
    u1[0] /= l1; u1[1] /= l1; u2[0] /= l2; u2[1] /= l2;
    const ang = Math.acos(Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])));
    if (ang > Math.PI - Math.PI / 4 / Math.max(1, segments)) { out.push(p.slice()); continue; }
    const half = ang / 2, tMax = 0.5 * Math.min(l1, l2) * (1 - 1e-6);
    let t = r / Math.tan(half), rr = r;
    if (t > tMax) { t = tMax; rr = t * Math.tan(half); }
    const bis = [u1[0] + u2[0], u1[1] + u2[1]], bl = Math.hypot(bis[0], bis[1]), dc = rr / Math.sin(half);
    const c = [p[0] + bis[0] / bl * dc, p[1] + bis[1] / bl * dc];
    const a1 = Math.atan2(p[1] + u1[1] * t - c[1], p[0] + u1[0] * t - c[0]);
    let d = Math.atan2(p[1] + u2[1] * t - c[1], p[0] + u2[0] * t - c[0]) - a1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const segs = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 2) * segments));
    for (let k = 0; k <= segs; k++) { const t3 = a1 + d * k / segs; out.push([c[0] + Math.cos(t3) * rr, c[1] + Math.sin(t3) * rr]); }
  }
  return dedupe(out, true);
}

export function resample(poly, maxEdge, { closed = true } = {}) {
  const out = [], n = poly.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = poly[i], b = poly[(i + 1) % n], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxEdge - 1e-9));
    for (let j = 0; j < k; j++) out.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]);
  }
  if (!closed) out.push(poly[n - 1].slice());
  return out;
}

export function roundedRect(w, h, radius, opts) { return fillet(rect(-w / 2, -h / 2, w / 2, h / 2), radius, opts); }

function dedupe(poly, closed) {
  const s = scaleOf(poly) * 1e-9, out = [];
  for (const p of poly) { const q = out[out.length - 1]; if (!q || Math.abs(p[0] - q[0]) > s || Math.abs(p[1] - q[1]) > s) out.push(p); }
  if (closed && out.length > 1) { const a = out[0], b = out[out.length - 1]; if (Math.abs(a[0] - b[0]) <= s && Math.abs(a[1] - b[1]) <= s) out.pop(); }
  return out;
}
const scaleOf = (poly) => poly.reduce((m, p) => Math.max(m, Math.abs(p[0]), Math.abs(p[1])), 0) || 1;
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

export function triangulate(poly) {
  const n = poly.length;
  if (n < 3) return [];
  const flip = area(poly) < 0, P = flip ? poly.map((_, i) => poly[n - 1 - i]) : poly, id = (i) => (flip ? n - 1 - i : i);
  const L = scaleOf(P), eps = L * L * 1e-12, same = (a, b) => Math.abs(a[0] - b[0]) <= L * 1e-9 && Math.abs(a[1] - b[1]) <= L * 1e-9;
  let keep = [];
  for (let i = 0; i < n; i++) if (!keep.length || !same(P[keep[keep.length - 1]], P[i])) keep.push(i);
  while (keep.length > 1 && same(P[keep[0]], P[keep[keep.length - 1]])) keep.pop();
  const between = new Map();
  let changed = true;
  while (changed && keep.length > 3) {
    changed = false;
    for (let j = 0; j < keep.length && keep.length > 3; j++) {
      const m = keep.length, i0 = keep[(j + m - 1) % m], i1 = keep[j], i2 = keep[(j + 1) % m], a = P[i0], b = P[i1], c = P[i2];
      const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const straight = Math.abs(cross(a, b, c)) <= 1e-9 * ab * bc + eps && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) > 0;
      if (!straight) continue;
      const key = i0 + ',' + i2, inner = [...(between.get(i0 + ',' + i1) || []), i1, ...(between.get(i1 + ',' + i2) || [])];
      between.delete(i0 + ',' + i1); between.delete(i1 + ',' + i2); between.set(key, inner);
      keep.splice(j, 1); j--; changed = true;
    }
  }
  const tris = earClip(P, keep, eps);
  const out = [];
  for (const [a, b, c] of tris) {
    const ring = [a, ...(between.get(a + ',' + b) || []), b, ...(between.get(b + ',' + c) || []), c, ...(between.get(c + ',' + a) || [])];
    if (ring.length === 3) { out.push([a, b, c]); continue; }
    fan(P, ring, out, eps);
  }
  delaunayFlips(P, out, eps);
  return out.map((t) => (flip ? [id(t[0]), id(t[2]), id(t[1])] : t));
}

function delaunayFlips(P, tris, eps) {
  const key = (a, b) => (a < b ? a + ',' + b : b + ',' + a), n = P.length, boundary = new Set();
  for (let i = 0; i < n; i++) boundary.add(key(i, (i + 1) % n));
  const opp = (t, a, b) => tris[t].find((v) => v !== a && v !== b);
  const angleAt = (o, a, b) => { const u = [P[a][0] - P[o][0], P[a][1] - P[o][1]], v = [P[b][0] - P[o][0], P[b][1] - P[o][1]], d = Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]); return d ? Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / d))) : 0; };
  const minAngle = (a, b, c) => Math.min(angleAt(a, b, c), angleAt(b, c, a), angleAt(c, a, b));
  for (let pass = 0; pass < 64; pass++) {
    const edges = new Map();
    tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { const e = key(t[k], t[(k + 1) % 3]); if (!edges.has(e)) edges.set(e, []); edges.get(e).push(i); } });
    const touched = new Set();
    let flips = 0;
    for (const [e, ts] of edges) {
      if (ts.length !== 2 || boundary.has(e) || touched.has(ts[0]) || touched.has(ts[1])) continue;
      const [a, b] = e.split(',').map(Number), c = opp(ts[0], a, b), d = opp(ts[1], a, b);
      if (c === undefined || d === undefined || c === d) continue;
      if (cross(P[c], P[d], P[a]) * cross(P[c], P[d], P[b]) >= -eps) continue;
      if (angleAt(c, a, b) + angleAt(d, a, b) <= Math.PI + 1e-9) continue;
      const now = Math.min(minAngle(a, b, c), minAngle(a, b, d)), t0 = tris[ts[0]];
      const k0 = t0.indexOf(c), x = t0[(k0 + 1) % 3], y = t0[(k0 + 2) % 3];
      const n0 = [c, x, d], n1 = [c, d, y];
      if (cross(P[n0[0]], P[n0[1]], P[n0[2]]) <= eps || cross(P[n1[0]], P[n1[1]], P[n1[2]]) <= eps) continue;
      if (Math.min(minAngle(...n0), minAngle(...n1)) <= now + 1e-9) continue;
      tris[ts[0]] = n0; tris[ts[1]] = n1; touched.add(ts[0]); touched.add(ts[1]); flips++;
    }
    if (!flips) break;
  }
}

function fan(P, ring, out, eps) {
  for (const t of earClip(P, ring, eps)) out.push(t);
}

function earClip(P, list, eps) {
  const idx = list.slice(), tris = [];
  const ang = (a, b, c) => {
    const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - a[0], c[1] - a[1]], d = Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]);
    return d ? Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / d))) : 0;
  };
  const inside = (a, b, c, p) => cross(a, b, p) > eps && cross(b, c, p) > eps && cross(c, a, p) > eps;
  const onOrInside = (a, b, c, p) => cross(a, b, p) >= -eps && cross(b, c, p) >= -eps && cross(c, a, p) >= -eps;
  const score = (j, strict) => {
    const m = idx.length, i0 = idx[(j + m - 1) % m], i1 = idx[j], i2 = idx[(j + 1) % m], a = P[i0], b = P[i1], c = P[i2];
    const cr = cross(a, b, c);
    if (cr <= eps + 1e-9 * Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1])) return -1;
    for (const k of idx) {
      if (k === i0 || k === i1 || k === i2) continue;
      const p = P[k];
      if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
      if (strict ? onOrInside(a, b, c, p) : inside(a, b, c, p)) return -1;
    }
    return Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b)) + 1e-9;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < 1e6) {
    const m = idx.length, full = m <= 400;
    let best = -1, bq = -1;
    for (const strict of [true, false]) {
      for (let j = 0; j < m; j++) { const q = score(j, strict); if (q > bq) { bq = q; best = j; if (!full) break; } }
      if (best >= 0) break;
    }
    if (best < 0) {
      let bc = -Infinity;
      for (let j = 0; j < m; j++) { const c = cross(P[idx[(j + m - 1) % m]], P[idx[j]], P[idx[(j + 1) % m]]); if (c > bc) { bc = c; best = j; } }
      if (bc <= 0) {
        let bj = 0, bl = Infinity;
        for (let j = 0; j < m; j++) { const a = P[idx[(j + m - 1) % m]], c = P[idx[(j + 1) % m]], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (l < bl) { bl = l; bj = j; } }
        idx.splice(bj, 1); continue;
      }
    }
    tris.push([idx[(best + m - 1) % m], idx[best], idx[(best + 1) % m]]);
    idx.splice(best, 1);
  }
  if (idx.length === 3 && cross(P[idx[0]], P[idx[1]], P[idx[2]]) > 0) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}
