// Collision shapes: sphere, capsule, box, cylinder (16-sided prism), convex hull, triangle mesh (static level
// geometry, with a BVH and smooth-edge flags), heightfield (terrain) and plane. Builds them from specs, gives mass
// properties, world-space proxies for the narrow phase (collide.js), bounding boxes and ray casts.
import { cubePoly, prismPoly, hullOf, polyMass } from './hull.js';
import { AABBTree } from './tree.js';
import { triProxy } from './collide.js';
import { add, sub, scale, dot, cross, norm, len, qrot, qinvrot, qof } from './vec.js';

const CUBE = cubePoly(), PRISM = prismPoly(16);
const BIG = 1e7;

/** Precomputes the scaled local data of a hull shape (vertices, face normals, unique edge directions). */
function hullShape(poly, s = [1, 1, 1], extra = {}) {
  const verts = poly.verts.map((v) => [v[0] * s[0], v[1] * s[1], v[2] * s[2]]);
  const faces = poly.faces.map((f) => ({ v: f.v, n: norm([f.n[0] / s[0], f.n[1] / s[1], f.n[2] / s[2]]) }));
  const dirs = [];
  for (const e of poly.edges) {
    const d = norm(sub(verts[e.b], verts[e.a]));
    if (!dirs.some((u) => Math.abs(dot(u, d)) > 0.9999)) dirs.push(d);
  }
  let radius = 0; for (const v of verts) radius = Math.max(radius, len(v));
  return { type: 'hull', poly, scale: s, verts, faces, dirs, edges: poly.edges, radius, ...extra };
}

/**
 * Shape from a spec (sizes in meters, local to the collider):
 * { type: 'sphere', radius } | { type: 'capsule', radius, height (total) } | { type: 'box', size: [w, h, d] } |
 * { type: 'cylinder', radius, height } | { type: 'hull', points | mesh, maxVerts } | { type: 'mesh', mesh | positions + indices } |
 * { type: 'heightfield', heights, columns, rows, cellSize, ... } | { type: 'plane' }.
 */
export function makeShape(spec) { const s = buildShape(spec); s.isShape = true; return s; }
function buildShape(spec) {
  switch (spec.type) {
    case 'sphere': return { type: 'sphere', radius: spec.radius ?? 0.5 };
    case 'capsule': { const r = spec.radius ?? 0.3, h = spec.height ?? 1.8; return { type: 'capsule', radius: r, half: Math.max(0, h / 2 - r) }; }
    case 'box': { const s = spec.size || [1, 1, 1]; return hullShape(CUBE, [s[0] / 2, s[1] / 2, s[2] / 2], { box: true }); }
    case 'cylinder': { const r = spec.radius ?? 0.5, h = spec.height ?? 1; return hullShape(PRISM, [r, h / 2, r], { cylinder: true }); }
    case 'hull': {
      const pts = spec.points || (spec.mesh && (spec.mesh.p || spec.mesh.positions));
      const poly = pts && hullOf(pts, spec.maxVerts || 48);
      if (!poly) throw new Error('physics: a hull needs at least 4 points that are not coplanar (spec.points or spec.mesh)');
      return hullShape(poly);
    }
    case 'mesh': return meshShape(spec);
    case 'heightfield': return heightShape(spec);
    case 'plane': return { type: 'plane' };
    default: throw new Error(`physics: unknown shape type "${spec.type}" (sphere, capsule, box, cylinder, hull, mesh, heightfield, plane)`);
  }
}

/** Mass properties for density 1: { volume, center (local), inertia (3x3 row-major, about the center) }. */
export function massOf(shape) {
  if (shape.type === 'sphere') { const r = shape.radius, V = (4 / 3) * Math.PI * r ** 3, I = 0.4 * V * r * r; return { volume: V, center: [0, 0, 0], inertia: [I, 0, 0, 0, I, 0, 0, 0, I] }; }
  if (shape.type === 'capsule') {
    const r = shape.radius, h = shape.half * 2, Vc = Math.PI * r * r * h, Vs = (4 / 3) * Math.PI * r ** 3;
    const Iy = Vc * r * r / 2 + Vs * 0.4 * r * r;
    const Ix = Vc * (h * h / 12 + r * r / 4) + Vs * (0.4 * r * r + h * h / 4 + (3 * h * r) / 8);
    return { volume: Vc + Vs, center: [0, 0, 0], inertia: [Ix, 0, 0, 0, Iy, 0, 0, 0, Ix] };
  }
  if (shape.type === 'hull') return polyMass(shape.poly, shape.scale);
  return { volume: 0, center: [0, 0, 0], inertia: [0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

/** World-space proxy of a shape at pose (p, q) for the narrow phase, with its bounding box. */
export function worldProxy(shape, p, q) {
  switch (shape.type) {
    case 'sphere': { const r = shape.radius; return { kind: 'core', v: [p.slice()], r, aabb: [p[0] - r, p[1] - r, p[2] - r, p[0] + r, p[1] + r, p[2] + r] }; }
    case 'capsule': {
      const ax = qrot(q, [0, shape.half, 0]), a = sub(p, ax), b = add(p, ax), r = shape.radius;
      return { kind: 'core', v: [a, b], r, aabb: [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.min(a[2], b[2]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, Math.max(a[2], b[2]) + r] };
    }
    case 'hull': {
      const v = shape.verts.map((x) => add(qrot(q, x), p));
      const aabb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (const x of v) for (let k = 0; k < 3; k++) { if (x[k] < aabb[k]) aabb[k] = x[k]; if (x[k] > aabb[k + 3]) aabb[k + 3] = x[k]; }
      const faces = shape.faces.map((f) => { const n = qrot(q, f.n); return { v: f.v, n, d: dot(n, v[f.v[0]]) }; });
      return { kind: 'poly', v, r: 0, faces, dirs: shape.dirs.map((d) => qrot(q, d)), edges: shape.edges, center: p.slice(), aabb };
    }
    case 'plane': {
      const n = qrot(q, [0, 1, 0]), d = dot(n, p);
      const aabb = [-BIG, -BIG, -BIG, BIG, BIG, BIG];
      if (n[1] > 0.9999) aabb[4] = p[1]; else if (n[1] < -0.9999) aabb[1] = p[1];
      return { kind: 'plane', n, d, aabb, v: [] };
    }
    case 'mesh': return meshProxy(shape, p, q);
    case 'heightfield': return heightProxy(shape, p);
  }
  return null;
}

// ---------- ray casts (world) ----------
/** Ray o + d t (d unit) against a proxy; hits only surfaces the ray enters. Returns { t, normal, tri? } or null. */
export function rayProxy(P, shape, o, d, maxT) {
  switch (P.kind) {
    case 'core': return P.v.length === 1 ? raySphere(o, d, P.v[0], P.r, maxT) : rayCapsule(o, d, P.v[0], P.v[1], P.r, maxT);
    case 'poly': return rayPoly(o, d, P, maxT);
    case 'plane': { const dn = dot(P.n, d), dist = dot(P.n, o) - P.d; if (dist < 0 || dn >= -1e-12) return null; const t = -dist / dn; return t <= maxT ? { t, normal: P.n } : null; }
    case 'tris': return P.ray(o, d, maxT);
  }
  return null;
}
function raySphere(o, d, c, r, maxT) {
  const m = sub(o, c), b = dot(m, d), cc = dot(m, m) - r * r;
  if (cc <= 0 || b > 0) return null; // inside, or pointing away
  const disc = b * b - cc; if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t <= maxT ? { t, normal: norm(sub(add(o, scale(d, t)), c)) } : null;
}
function rayCapsule(o, d, a, b, r, maxT) {
  const ab = sub(b, a), L = len(ab); if (L < 1e-9) return raySphere(o, d, a, r, maxT);
  const u = scale(ab, 1 / L);
  // inside test
  const k = Math.max(0, Math.min(L, dot(sub(o, a), u)));
  if (len(sub(o, add(a, scale(u, k)))) <= r) return null;
  let best = null;
  // infinite cylinder
  const m = sub(o, a), md = dot(m, u), dd = dot(d, u);
  const dp = sub(d, scale(u, dd)), mp = sub(m, scale(u, md));
  const A = dot(dp, dp), B = dot(mp, dp), C = dot(mp, mp) - r * r;
  if (A > 1e-12) {
    const disc = B * B - A * C;
    if (disc >= 0) {
      const t = (-B - Math.sqrt(disc)) / A, y = md + t * dd;
      if (t >= 0 && t <= maxT && y >= 0 && y <= L) best = { t, normal: norm(sub(add(o, scale(d, t)), add(a, scale(u, y)))) };
    }
  }
  for (const c of [a, b]) { const h = raySphere(o, d, c, r, maxT); if (h && (!best || h.t < best.t)) best = h; }
  return best;
}
function rayPoly(o, d, P, maxT) {
  let t0 = 0, t1 = maxT, nf = null, inside = true;
  for (const f of P.faces) {
    if (f.skip) continue;
    const dist = dot(f.n, o) - f.d, dn = dot(f.n, d);
    if (dist > 0) inside = false;
    if (Math.abs(dn) < 1e-12) { if (dist > 0) return null; continue; }
    const t = -dist / dn;
    if (dn < 0) { if (t > t0) { t0 = t; nf = f.n; } } else if (t < t1) t1 = t;
    if (t0 > t1) return null;
  }
  if (inside || !nf) return null;
  return { t: t0, normal: nf };
}
function rayTri(o, d, a, b, c, maxT, oneSided) {
  const e1 = sub(b, a), e2 = sub(c, a), pv = cross(d, e2), det = dot(e1, pv);
  if (oneSided ? det < 1e-12 : Math.abs(det) < 1e-12) return null;
  const inv = 1 / det, tv = sub(o, a), u = dot(tv, pv) * inv; if (u < 0 || u > 1) return null;
  const qv = cross(tv, e1), v = dot(d, qv) * inv; if (v < 0 || u + v > 1) return null;
  const t = dot(e2, qv) * inv; if (t < 0 || t > maxT) return null;
  let n = norm(cross(e1, e2)); if (dot(n, d) > 0) n = scale(n, -1);
  return { t, normal: n };
}

// ---------- triangle mesh ----------
function meshShape(spec) {
  const m = spec.mesh;
  const P = m ? (m.p || m.positions) : spec.positions, I = m ? (m.idx || m.indices) : spec.indices;
  if (!P || !I) throw new Error('physics: a mesh shape needs spec.mesh (a kit mesh) or positions and indices');
  const pos = Float64Array.from(P), idx = Uint32Array.from(I), nt = idx.length / 3;
  const tree = new AABBTree(Math.max(64, nt * 2));
  const normals = new Float64Array(nt * 3);
  const vtx = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  for (let t = 0; t < nt; t++) {
    const a = vtx(idx[t * 3]), b = vtx(idx[t * 3 + 1]), c = vtx(idx[t * 3 + 2]);
    const n = norm(cross(sub(b, a), sub(c, a))); normals.set(n, t * 3);
    tree.create([Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.min(a[2], b[2], c[2]), Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), Math.max(a[2], b[2], c[2])], t);
  }
  tree.flush();
  // an edge is active (a real edge contacts may come from) when it is a border or a convex crease of more than ~10 deg;
  // flat and concave edges push along the face normal (no bumps when sliding across them)
  const edges = new Map(), active = new Uint8Array(nt);
  const weldKey = (i) => { const v = vtx(i); return Math.round(v[0] * 1e4) + ',' + Math.round(v[1] * 1e4) + ',' + Math.round(v[2] * 1e4); };
  const keys = Array.from(idx, weldKey);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const a = keys[t * 3 + k], b = keys[t * 3 + (k + 1) % 3], key = a < b ? a + '|' + b : b + '|' + a;
    if (!edges.has(key)) edges.set(key, []);
    edges.get(key).push([t, k]);
  }
  for (const list of edges.values()) {
    if (list.length !== 2) { for (const [t, k] of list) active[t] |= 1 << k; continue; }
    const [[t1, k1], [t2, k2]] = list;
    const n1 = [normals[t1 * 3], normals[t1 * 3 + 1], normals[t1 * 3 + 2]], n2 = [normals[t2 * 3], normals[t2 * 3 + 1], normals[t2 * 3 + 2]];
    const other = vtx(idx[t2 * 3 + (k2 + 2) % 3]), onEdge = vtx(idx[t1 * 3 + k1]);
    const convex = dot(n1, sub(other, onEdge)) < -1e-6;
    if (convex && dot(n1, n2) < Math.cos(10 * Math.PI / 180)) { active[t1] |= 1 << k1; active[t2] |= 1 << k2; }
  }
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[i + k]); hi[k] = Math.max(hi[k], pos[i + k]); }
  return { type: 'mesh', pos, idx, normals, active, tree, lo, hi, triangles: nt };
}
function meshProxy(S, p, q) {
  const corners = [];
  for (let i = 0; i < 8; i++) corners.push(add(qrot(q, [i & 1 ? S.hi[0] : S.lo[0], i & 2 ? S.hi[1] : S.lo[1], i & 4 ? S.hi[2] : S.lo[2]]), p));
  const aabb = boundsOf(corners);
  const W = (i) => add(qrot(q, [S.pos[i * 3], S.pos[i * 3 + 1], S.pos[i * 3 + 2]]), p);
  const local = (box, pad) => {
    const cs = [];
    for (let i = 0; i < 8; i++) cs.push(qinvrot(q, sub([i & 1 ? box[3] + pad : box[0] - pad, i & 2 ? box[4] + pad : box[1] - pad, i & 4 ? box[5] + pad : box[2] - pad], p)));
    return boundsOf(cs);
  };
  return {
    kind: 'tris', aabb, v: [],
    each(box, pad, fn) {
      S.tree.query(local(box, pad), (t) => { fn(triProxy(W(S.idx[t * 3]), W(S.idx[t * 3 + 1]), W(S.idx[t * 3 + 2]), S.active[t], false)); });
    },
    ray(o, d, maxT) {
      const lo = qinvrot(q, sub(o, p)), ld = qinvrot(q, d);
      let best = null;
      S.tree.raycast(lo, ld, maxT, (t, m) => {
        const i = S.idx;
        const h = rayTri(lo, ld, [S.pos[i[t * 3] * 3], S.pos[i[t * 3] * 3 + 1], S.pos[i[t * 3] * 3 + 2]], [S.pos[i[t * 3 + 1] * 3], S.pos[i[t * 3 + 1] * 3 + 1], S.pos[i[t * 3 + 1] * 3 + 2]], [S.pos[i[t * 3 + 2] * 3], S.pos[i[t * 3 + 2] * 3 + 1], S.pos[i[t * 3 + 2] * 3 + 2]], m, false);
        if (h && h.t < m) { best = { t: h.t, normal: qrot(q, h.normal), tri: t }; return h.t; }
        return m;
      });
      return best;
    },
  };
}
function boundsOf(pts) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const x of pts) for (let k = 0; k < 3; k++) { if (x[k] < b[k]) b[k] = x[k]; if (x[k] > b[k + 3]) b[k + 3] = x[k]; }
  return b;
}

// ---------- heightfield ----------
/**
 * spec: heights (Float32Array, rows x columns, row-major along z), columns, rows, cellSize, origin [x0, z0] (the
 * corner of sample 0), diagonal(i, j) -> true when cell (i, j) splits from (i, j) to (i+1, j+1). Axis-aligned; the
 * collider position offsets it.
 */
function heightShape(spec) {
  const h = spec.heights, nx = spec.columns, nz = spec.rows, step = spec.cellSize;
  let minH = Infinity, maxH = -Infinity;
  for (let i = 0; i < h.length; i++) { if (h[i] < minH) minH = h[i]; if (h[i] > maxH) maxH = h[i]; }
  return { type: 'heightfield', h, nx, nz, step, x0: spec.origin?.[0] ?? 0, z0: spec.origin?.[1] ?? 0, diag: spec.diagonal || ((i, j) => (i + j) % 2 === 1), minH, maxH };
}
/** The two triangles of cell (i, j), counter-clockwise from above, as vertex index pairs [[i, j], ...]. */
function cellTris(S, i, j) {
  const a = [i, j], b = [i, j + 1], c = [i + 1, j + 1], d = [i + 1, j];
  return S.diag(i, j) ? [[a, b, c], [a, c, d]] : [[a, b, d], [d, b, c]];
}
function heightProxy(S, p) {
  const X = (i) => p[0] + S.x0 + i * S.step, Z = (j) => p[2] + S.z0 + j * S.step, H = (i, j) => p[1] + S.h[j * S.nx + i];
  const V = ([i, j]) => [X(i), H(i, j), Z(j)];
  const aabb = [X(0), p[1] + S.minH, Z(0), X(S.nx - 1), p[1] + S.maxH, Z(S.nz - 1)];
  const range = (box, pad) => [
    Math.max(0, Math.floor((box[0] - pad - p[0] - S.x0) / S.step)), Math.min(S.nx - 2, Math.floor((box[3] + pad - p[0] - S.x0) / S.step)),
    Math.max(0, Math.floor((box[2] - pad - p[2] - S.z0) / S.step)), Math.min(S.nz - 2, Math.floor((box[5] + pad - p[2] - S.z0) / S.step)),
  ];
  return {
    kind: 'tris', aabb, v: [],
    each(box, pad, fn) {
      const [i0, i1, j0, j1] = range(box, pad);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        // skip cells entirely below or above the box
        const h00 = H(i, j), h10 = H(i + 1, j), h01 = H(i, j + 1), h11 = H(i + 1, j + 1);
        if (Math.max(h00, h10, h01, h11) < box[1] - pad) continue;
        for (const t of cellTris(S, i, j)) fn(triProxy(V(t[0]), V(t[1]), V(t[2]), 0, true));
      }
    },
    ray(o, d, maxT) { return rayHeight(S, p, o, d, maxT, V); },
    heightAt(x, z) { return heightAt(S, p, x, z, V); },
  };
}
function heightAt(S, p, x, z, V) {
  const fx = (x - p[0] - S.x0) / S.step, fz = (z - p[2] - S.z0) / S.step;
  const i = Math.min(S.nx - 2, Math.max(0, Math.floor(fx))), j = Math.min(S.nz - 2, Math.max(0, Math.floor(fz)));
  for (const t of cellTris(S, i, j)) {
    const h = rayTri([x, 1e6, z], [0, -1, 0], V(t[0]), V(t[1]), V(t[2]), 2e6, true);
    if (h) return 1e6 - h.t;
  }
  return p[1] + S.h[j * S.nx + i];
}
function rayHeight(S, p, o, d, maxT, V) {
  // clip the ray to the field's box, then walk the cells it crosses (2D DDA), nearest first
  const x0 = p[0] + S.x0, z0 = p[2] + S.z0, x1 = x0 + (S.nx - 1) * S.step, z1 = z0 + (S.nz - 1) * S.step;
  const lo = [x0, p[1] + S.minH - 1e-3, z0], hi = [x1, p[1] + S.maxH + 1e-3, z1];
  let t0 = 0, t1 = maxT;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-12) { if (o[k] < lo[k] || o[k] > hi[k]) return null; continue; }
    let a = (lo[k] - o[k]) / d[k], b = (hi[k] - o[k]) / d[k]; if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return null;
  }
  const s = add(o, scale(d, t0));
  let i = Math.min(S.nx - 2, Math.max(0, Math.floor((s[0] - x0) / S.step))), j = Math.min(S.nz - 2, Math.max(0, Math.floor((s[2] - z0) / S.step)));
  const si = Math.sign(d[0]), sj = Math.sign(d[2]);
  const tdx = si ? S.step / Math.abs(d[0]) : Infinity, tdz = sj ? S.step / Math.abs(d[2]) : Infinity;
  let tx = si ? t0 + ((si > 0 ? x0 + (i + 1) * S.step - s[0] : s[0] - (x0 + i * S.step)) / Math.abs(d[0])) : Infinity;
  let tz = sj ? t0 + ((sj > 0 ? z0 + (j + 1) * S.step - s[2] : s[2] - (z0 + j * S.step)) / Math.abs(d[2])) : Infinity;
  for (let n = 0; n < 1e6; n++) {
    let best = null;
    for (const t of cellTris(S, i, j)) { const h = rayTri(o, d, V(t[0]), V(t[1]), V(t[2]), t1, true); if (h && (!best || h.t < best.t)) best = h; }
    if (best) return best;
    if (Math.min(tx, tz) > t1) return null;
    if (tx < tz) { i += si; tx += tdx; } else { j += sj; tz += tdz; }
    if (i < 0 || j < 0 || i > S.nx - 2 || j > S.nz - 2) return null;
  }
  return null;
}
export { qof };
