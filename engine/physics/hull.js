// Convex polyhedra for collision: the convex hull of a point set (incremental, coplanar triangles merged into polygon
// faces, reduced to a vertex budget), the unit cube and the unit cylinder prism, with faces, planes, edges and their
// adjacent faces (for SAT), and mass properties (volume, center, inertia) by tetrahedra.
import { sub, cross, dot, norm, len, add, scale } from './vec.js';

/** Builds a polyhedron from vertices and polygon faces (vertex index lists, counter-clockwise seen from outside). */
export function polyhedron(verts, faces) {
  const center = verts.reduce((c, v) => add(c, v), [0, 0, 0]).map((x) => x / verts.length);
  const F = faces.map((idx0) => {
    let idx = idx0;
    // Newell normal: robust for polygons
    const n = [0, 0, 0];
    for (let i = 0; i < idx.length; i++) {
      const a = verts[idx[i]], b = verts[idx[(i + 1) % idx.length]];
      n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let nn = norm(n);
    if (dot(nn, sub(verts[idx[0]], center)) < 0) { idx = idx.slice().reverse(); nn = nn.map((x) => -x); } // outward
    return { v: idx, n: nn, d: dot(nn, verts[idx[0]]) };
  });
  const edgeMap = new Map(), edges = [];
  F.forEach((f, fi) => {
    for (let i = 0; i < f.v.length; i++) {
      const a = f.v[i], b = f.v[(i + 1) % f.v.length], key = a < b ? a + ',' + b : b + ',' + a;
      const e = edgeMap.get(key);
      if (e) e.f1 = fi; else { const ne = { a, b, f0: fi, f1: -1 }; edgeMap.set(key, ne); edges.push(ne); }
    }
  });
  let radius = 0; for (const v of verts) radius = Math.max(radius, len(v));
  return { verts, faces: F, edges: edges.filter((e) => e.f1 >= 0), center, radius };
}

/** The cube with corners at +-1. */
export function cubePoly() {
  const v = [];
  for (let i = 0; i < 8; i++) v.push([i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1]);
  return polyhedron(v, [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]);
}

/** A vertical prism of `sides` sides inscribed in the cylinder of radius 1 from y = -1 to 1. */
export function prismPoly(sides = 16) {
  const v = [];
  for (let i = 0; i < sides; i++) { const a = (i / sides) * Math.PI * 2; v.push([Math.cos(a), -1, -Math.sin(a)]); }
  for (let i = 0; i < sides; i++) { const a = (i / sides) * Math.PI * 2; v.push([Math.cos(a), 1, -Math.sin(a)]); }
  const faces = [];
  faces.push([...Array(sides).keys()]); // bottom
  faces.push([...Array(sides).keys()].map((i) => sides + i)); // top
  for (let i = 0; i < sides; i++) { const j = (i + 1) % sides; faces.push([i, j, sides + j, sides + i]); }
  return polyhedron(v, faces); // faces are turned outward there
}

/**
 * Convex hull of points ([[x,y,z]...] or a flat array). maxVerts: the hull is reduced to at most this many vertices
 * (support points in evenly spread directions), so collision stays cheap. Returns a polyhedron, or null for fewer than
 * 4 non-coplanar points.
 */
export function hullOf(points, maxVerts = 48) {
  let pts = Array.isArray(points[0]) ? points : toTriples(points);
  if (pts.length > maxVerts * 8) pts = extremes(pts, fibonacci(maxVerts * 8)); // the hull is reduced anyway: keep extreme points
  let h = quickHull(pts);
  if (!h) return null;
  for (let n = maxVerts * 2, k = 0; h.verts.length > maxVerts && k < 6; n = Math.floor(n * 0.75), k++) {
    const r = quickHull(extremes(h.verts, fibonacci(n)));
    if (!r) break;
    h = r;
  }
  return polyhedron(h.verts, h.faces);
}

/** The distinct points that are farthest along each direction. */
function extremes(pts, dirs) {
  const set = new Set();
  for (const d of dirs) { let best = null, bd = -Infinity; for (const p of pts) { const s = p[0] * d[0] + p[1] * d[1] + p[2] * d[2]; if (s > bd) { bd = s; best = p; } } set.add(best); }
  return [...set];
}
function toTriples(a) { const o = []; for (let i = 0; i + 2 < a.length; i += 3) o.push([a[i], a[i + 1], a[i + 2]]); return o; }
function fibonacci(n) {
  const o = [], g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) { const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = g * i; o.push([Math.cos(a) * r, y, Math.sin(a) * r]); }
  return o;
}

/** Incremental convex hull. Returns { verts, faces } with coplanar triangles merged into polygons, or null. */
function quickHull(input) {
  // dedupe
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of input) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  const ext = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  if (!(ext > 0)) return null;
  const eps = ext * 1e-6, q = ext * 1e-5, seen = new Map(), pts = [];
  for (const p of input) { const k = Math.round(p[0] / q) + ',' + Math.round(p[1] / q) + ',' + Math.round(p[2] / q); if (!seen.has(k)) { seen.set(k, 1); pts.push(p); } }
  if (pts.length < 4) return null;
  // initial tetrahedron
  let i0 = 0, i1 = 0;
  for (let i = 0; i < pts.length; i++) { if (pts[i][0] < pts[i0][0]) i0 = i; if (pts[i][0] > pts[i1][0]) i1 = i; }
  if (i0 === i1) { i1 = pts.findIndex((p) => len(sub(p, pts[i0])) > eps); if (i1 < 0) return null; }
  const ab = sub(pts[i1], pts[i0]);
  let i2 = -1, best = eps;
  for (let i = 0; i < pts.length; i++) { const d = len(cross(ab, sub(pts[i], pts[i0]))); if (d > best) { best = d; i2 = i; } }
  if (i2 < 0) return null;
  const n0 = norm(cross(ab, sub(pts[i2], pts[i0])));
  let i3 = -1; best = eps;
  for (let i = 0; i < pts.length; i++) { const d = Math.abs(dot(n0, sub(pts[i], pts[i0]))); if (d > best) { best = d; i3 = i; } }
  if (i3 < 0) return null;
  const faces = []; // { v: [a,b,c], n, d, out: [point idx], alive }
  const mk = (a, b, c) => {
    const n = norm(cross(sub(pts[b], pts[a]), sub(pts[c], pts[a])));
    const f = { v: [a, b, c], n, d: dot(n, pts[a]), out: [], alive: true };
    faces.push(f); return f;
  };
  const centroid = scale(add(add(pts[i0], pts[i1]), add(pts[i2], pts[i3])), 0.25);
  const tet = [[i0, i1, i2], [i0, i3, i1], [i1, i3, i2], [i2, i3, i0]].map(([a, b, c]) => {
    const f = mk(a, b, c);
    if (dot(f.n, centroid) - f.d > 0) { f.v = [a, c, b]; f.n = f.n.map((x) => -x); f.d = -f.d; }
    return f;
  });
  const used = new Set([i0, i1, i2, i3]);
  for (let i = 0; i < pts.length; i++) {
    if (used.has(i)) continue;
    let bf = null, bd = eps;
    for (const f of tet) { const d = dot(f.n, pts[i]) - f.d; if (d > bd) { bd = d; bf = f; } }
    if (bf) bf.out.push(i);
  }
  for (let iter = 0, cursor = 0; iter < 100000; iter++) {
    if (faces.length > 64 && faces.length > 2 * faces.filter((x) => x.alive).length) { const live = faces.filter((x) => x.alive); faces.length = 0; faces.push(...live); cursor = 0; }
    while (cursor < faces.length && !(faces[cursor].alive && faces[cursor].out.length)) cursor++;
    if (cursor >= faces.length) { cursor = 0; while (cursor < faces.length && !(faces[cursor].alive && faces[cursor].out.length)) cursor++; if (cursor >= faces.length) break; }
    const f = faces[cursor];
    // farthest point of this face
    let pi = f.out[0], pd = -Infinity;
    for (const i of f.out) { const d = dot(f.n, pts[i]) - f.d; if (d > pd) { pd = d; pi = i; } }
    const p = pts[pi];
    const visible = faces.filter((x) => x.alive && dot(x.n, p) - x.d > eps);
    // horizon: directed edges of visible faces whose reverse is not in a visible face
    const edgeSet = new Set();
    for (const v of visible) for (let k = 0; k < 3; k++) edgeSet.add(v.v[k] + ',' + v.v[(k + 1) % 3]);
    const horizon = [];
    for (const v of visible) for (let k = 0; k < 3; k++) { const a = v.v[k], b = v.v[(k + 1) % 3]; if (!edgeSet.has(b + ',' + a)) horizon.push([a, b]); }
    const orphans = [];
    for (const v of visible) { v.alive = false; for (const i of v.out) if (i !== pi) orphans.push(i); v.out = []; }
    const created = horizon.map(([a, b]) => mk(a, b, pi));
    for (const i of orphans) {
      let bf = null, bd = eps;
      for (const c of created) { const d = dot(c.n, pts[i]) - c.d; if (d > bd) { bd = d; bf = c; } }
      if (bf) bf.out.push(i);
    }
  }
  const tris = faces.filter((f) => f.alive);
  // merge coplanar neighbours into polygons
  const groups = [], gOf = new Map();
  for (const t of tris) {
    let g = groups.find((gg) => dot(gg.n, t.n) > 1 - 1e-6 && Math.abs(gg.d - t.d) < eps * 10);
    if (!g) { g = { n: t.n, d: t.d, tris: [] }; groups.push(g); }
    g.tris.push(t); gOf.set(t, g);
  }
  const vmap = new Map(), verts = [];
  const vid = (i) => { if (!vmap.has(i)) { vmap.set(i, verts.length); verts.push(pts[i].slice()); } return vmap.get(i); };
  const outFaces = [];
  for (const g of groups) {
    const es = new Map();
    for (const t of g.tris) for (let k = 0; k < 3; k++) es.set(t.v[k] + ',' + t.v[(k + 1) % 3], [t.v[k], t.v[(k + 1) % 3]]);
    const next = new Map();
    for (const [, [a, b]] of es) if (!es.has(b + ',' + a)) next.set(a, b);
    if (!next.size) continue;
    const start = next.keys().next().value, loop = [start];
    for (let c = next.get(start), k = 0; c !== start && c !== undefined && k < 10000; c = next.get(c), k++) loop.push(c);
    // drop collinear vertices
    const clean = loop.filter((v, k) => {
      const a = pts[loop[(k + loop.length - 1) % loop.length]], b = pts[v], c = pts[loop[(k + 1) % loop.length]];
      return len(cross(sub(b, a), sub(c, b))) > eps * ext;
    });
    if (clean.length >= 3) outFaces.push(clean.map(vid));
  }
  return { verts, faces: outFaces };
}

/**
 * Mass properties of a polyhedron with vertices scaled by s [sx, sy, sz]: { volume, center, inertia } where inertia is
 * the 3x3 tensor (row-major) about the center for density 1.
 */
export function polyMass(poly, s = [1, 1, 1]) {
  const V = poly.verts.map((v) => [v[0] * s[0], v[1] * s[1], v[2] * s[2]]);
  const ref = V.reduce((c, v) => add(c, v), [0, 0, 0]).map((x) => x / V.length);
  let vol = 0; const com = [0, 0, 0]; const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const f of poly.faces) {
    for (let k = 1; k + 1 < f.v.length; k++) {
      const a = sub(V[f.v[0]], ref), b = sub(V[f.v[k]], ref), c = sub(V[f.v[k + 1]], ref);
      const det = dot(a, cross(b, c)); // 6 x signed volume
      vol += det / 6;
      for (let j = 0; j < 3; j++) com[j] += (det / 6) * (a[j] + b[j] + c[j]) / 4;
      // covariance of the tetrahedron (0, a, b, c): det/120 * (sum_i x_i x_i^T + (sum x)(sum x)^T)
      const sx = add(add(a, b), c);
      for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) C[r * 3 + q] += (det / 120) * (a[r] * a[q] + b[r] * b[q] + c[r] * c[q] + sx[r] * sx[q]);
    }
  }
  if (!(vol > 0)) return { volume: 0, center: ref, inertia: [0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const cm = com.map((x) => x / vol);
  for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) C[r * 3 + q] -= vol * cm[r] * cm[q];
  const tr = C[0] + C[4] + C[8];
  const I = [tr - C[0], -C[1], -C[2], -C[3], tr - C[4], -C[5], -C[6], -C[7], tr - C[8]];
  return { volume: vol, center: add(cm, ref), inertia: I };
}
