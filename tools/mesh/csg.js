// Booleans on triangle meshes (union, subtract, intersect) by BSP trees (the method of Naylor, Amanatides and Thibault as
// in Evan Wallace's csg.js): exact planes, so architecture keeps its flat faces, exact sizes, sharp edges and the uvs,
// normals, colors and extra attributes of both inputs (interpolated where a face is cut). Then the cleanup that makes the
// result a good mesh: T-junctions from cuts are closed (the mesh stays watertight when the inputs were), identical
// vertices welded, and coplanar fragments merged back by QEM with a near-zero error (seams and hard edges kept).
// Inputs should be closed meshes (kit primitives with caps are). Pure: pages, workers and Node.
import { simplify } from './simplify.js';
import { improveTriangles } from './flip.js';

/**
 * op: 'union' | 'subtract' | 'intersect'; a, b: mesh data ({ vertices, indices, stride, attributes }). opts: split (true:
 * return { a, b } with the faces that came from each input, e.g. a wall and the reveals its cutter made), cleanup (default
 * true). Returns mesh data, or { a, b }.
 */
export function csg(op, a, b, opts = {}) {
  const attrs = mergeAttributes(a, b), S = 12 + attrs.reduce((s, k) => s + SIZES[k], 0);
  const size = Math.max(extent(a), extent(b)) || 1, eps = 1e-5 * Math.max(1, size);
  const A = new Node(polygons(a, attrs, S, 0, eps), eps), Bn = new Node(polygons(b, attrs, S, 1, eps), eps);
  let polys;
  if (op === 'union') { A.clipTo(Bn); Bn.clipTo(A); Bn.invert(); Bn.clipTo(A); Bn.invert(); A.build(Bn.all()); polys = A.all(); }
  else if (op === 'subtract') { A.invert(); A.clipTo(Bn); Bn.clipTo(A); Bn.invert(); Bn.clipTo(A); Bn.invert(); A.build(Bn.all()); A.invert(); polys = A.all(); }
  else if (op === 'intersect') { A.invert(); Bn.clipTo(A); Bn.invert(); A.clipTo(Bn); Bn.clipTo(A); A.build(Bn.all()); A.invert(); polys = A.all(); }
  else throw new Error(`csg: unknown operation "${op}" (union, subtract, intersect)`);
  fixTJunctions(polys, S, eps);
  const d = triangulate(polys, S, attrs), out = opts.cleanup === false || !d.triangles ? d : tidy(d, size);
  if (opts.split) return splitBySource(out);
  delete out.vsrc;
  return out;
}

/** Faces from the first input and from the others, as two meshes (cleaned together, so their borders still meet). */
function splitBySource(d) {
  const S = d.stride, V = d.vertices, I = d.indices, src = d.vsrc, parts = [{ map: new Map(), V: [], I: [] }, { map: new Map(), V: [], I: [] }];
  for (let t = 0; t < I.length; t += 3) {
    let votes = 0; for (let k = 0; k < 3; k++) { const s2 = src[I[t + k]]; if (s2 === 0) votes--; else if (s2 === 1) votes++; }
    const o = parts[votes > 0 ? 1 : 0];
    for (let k = 0; k < 3; k++) {
      const i = I[t + k]; let j = o.map.get(i);
      if (j === undefined) { j = o.V.length / S; o.map.set(i, j); for (let c = 0; c < S; c++) o.V.push(V[i * S + c]); }
      o.I.push(j);
    }
  }
  const [a, b] = parts.map((o) => { const vertices = new Float32Array(o.V); return { vertices, indices: new Uint32Array(o.I), triangles: o.I.length / 3, stride: S, attributes: d.attributes, bounds: boundsOf(vertices, S) }; });
  return { a, b };
}

const SIZES = { tangent: 4, uv2: 2, joints: 4, weights: 4 };
const ORDER = ['tangent', 'uv2', 'joints', 'weights'];
const DEFAULTS = { tangent: [1, 0, 0, 1], uv2: [0, 0], joints: [0, 0, 0, 0], weights: [1, 0, 0, 0] };
function mergeAttributes(a, b) { const s = new Set([...(a.attributes || []), ...(b.attributes || [])]); return ORDER.filter((k) => s.has(k)); }
function extent(d) { const S = d.stride || 12, v = d.vertices; let m = 0; const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]; for (let o = 0; o < v.length; o += S) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[o + k]); max[k] = Math.max(max[k], v[o + k]); } for (let k = 0; k < 3; k++) m = Math.max(m, max[k] - min[k]); return m; }

/** Convex polygons (one per triangle) with every attribute in one Float64Array per vertex (stride S, layout `attrs`). */
function polygons(d, attrs, S, src, eps) {
  const s = d.stride || 12, v = d.vertices, I = d.indices, have = d.attributes || [], out = [];
  const vert = (i) => {
    const o = new Float64Array(S);
    for (let k = 0; k < 12; k++) o[k] = v[i * s + k];
    let off = 12;
    for (const k of attrs) {
      const j = have.indexOf(k);
      if (j >= 0) { let so = 12; for (const h of have.slice(0, j)) so += SIZES[h]; for (let c = 0; c < SIZES[k]; c++) o[off + c] = v[i * s + so + c]; }
      else for (let c = 0; c < SIZES[k]; c++) o[off + c] = DEFAULTS[k][c];
      off += SIZES[k];
    }
    return o;
  };
  for (let t = 0; t < I.length; t += 3) {
    const vs = [vert(I[t]), vert(I[t + 1]), vert(I[t + 2])], pl = planeOf(vs);
    if (pl) out.push({ v: vs, n: pl.n, w: pl.w, src, attrs });
  }
  return out;
}
function planeOf(vs) {
  const [a, b, c] = vs, ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
  if (l < 1e-18) return null;
  const n = [nx / l, ny / l, nz / l];
  return { n, w: n[0] * a[0] + n[1] * a[1] + n[2] * a[2] };
}
function flip(p) {
  p.v.reverse();
  for (const x of p.v) { x[3] = -x[3]; x[4] = -x[4]; x[5] = -x[5]; }
  p.n = [-p.n[0], -p.n[1], -p.n[2]]; p.w = -p.w;
}
function lerp(a, b, t, attrs) {
  const o = new Float64Array(a.length);
  for (let k = 0; k < a.length; k++) o[k] = a[k] + (b[k] - a[k]) * t;
  const l = Math.hypot(o[3], o[4], o[5]) || 1; o[3] /= l; o[4] /= l; o[5] /= l;
  if (attrs.includes('tangent')) { const l2 = Math.hypot(o[12], o[13], o[14]) || 1; o[12] /= l2; o[13] /= l2; o[14] /= l2; o[15] = a[15]; }
  let off = 12; for (const k of attrs) { if (k === 'joints') for (let c = 0; c < 4; c++) o[off + c] = (t < 0.5 ? a : b)[off + c]; off += SIZES[k]; }
  return o;
}

const COPLANAR = 0, FRONT = 1, BACK = 2, SPANNING = 3;
/** Splits polygon p by the plane (n, w) into the four lists. */
function split(n, w, p, cf, cb, f, b, eps) {
  let type = 0; const types = [];
  for (const v of p.v) { const t = n[0] * v[0] + n[1] * v[1] + n[2] * v[2] - w, c = t < -eps ? BACK : t > eps ? FRONT : COPLANAR; type |= c; types.push(c); }
  if (type === COPLANAR) (n[0] * p.n[0] + n[1] * p.n[1] + n[2] * p.n[2] > 0 ? cf : cb).push(p);
  else if (type === FRONT) f.push(p);
  else if (type === BACK) b.push(p);
  else {
    const fv = [], bv = [];
    for (let i = 0; i < p.v.length; i++) {
      const j = (i + 1) % p.v.length, ti = types[i], tj = types[j], vi = p.v[i], vj = p.v[j];
      if (ti !== BACK) fv.push(vi);
      if (ti !== FRONT) bv.push(ti !== BACK ? Float64Array.from(vi) : vi);
      if ((ti | tj) === SPANNING) {
        const di = n[0] * vi[0] + n[1] * vi[1] + n[2] * vi[2], dj = n[0] * vj[0] + n[1] * vj[1] + n[2] * vj[2];
        const v = lerp(vi, vj, (w - di) / (dj - di), p.attrs);
        fv.push(v); bv.push(Float64Array.from(v));
      }
    }
    if (fv.length >= 3) f.push({ ...p, v: fv });
    if (bv.length >= 3) b.push({ ...p, v: bv });
  }
}

/** BSP node; built and walked without recursion (deep trees on curved inputs). */
class Node {
  constructor(polys, eps) { this.eps = eps; this.plane = null; this.front = null; this.back = null; this.polys = []; if (polys?.length) this.build(polys); }
  build(polys) {
    const stack = [[this, polys]];
    while (stack.length) {
      const [node, list] = stack.pop();
      if (!list.length) continue;
      if (!node.plane) node.plane = { n: list[0].n, w: list[0].w };
      const f = [], b = [];
      for (const p of list) split(node.plane.n, node.plane.w, p, node.polys, node.polys, f, b, this.eps);
      if (f.length) { node.front = node.front || new Node(null, this.eps); stack.push([node.front, f]); }
      if (b.length) { node.back = node.back || new Node(null, this.eps); stack.push([node.back, b]); }
    }
  }
  nodes() { const out = [], stack = [this]; while (stack.length) { const n = stack.pop(); out.push(n); if (n.front) stack.push(n.front); if (n.back) stack.push(n.back); } return out; }
  invert() {
    for (const n of this.nodes()) {
      for (const p of n.polys) flip(p);
      if (n.plane) n.plane = { n: [-n.plane.n[0], -n.plane.n[1], -n.plane.n[2]], w: -n.plane.w };
      [n.front, n.back] = [n.back, n.front];
    }
  }
  /** Removes the parts of polys inside this tree's solid. */
  clip(polys) {
    const out = [], stack = [[this, polys]];
    while (stack.length) {
      const [node, list] = stack.pop();
      if (!node.plane) { out.push(...list); continue; }
      const f = [], b = [];
      for (const p of list) split(node.plane.n, node.plane.w, p, f, b, f, b, this.eps);
      if (node.front) stack.push([node.front, f]); else out.push(...f);
      if (node.back) stack.push([node.back, b]); // without a back node, the back polygons are inside: dropped
    }
    return out;
  }
  clipTo(tree) { for (const n of this.nodes()) n.polys = tree.clip(n.polys); }
  all() { return this.nodes().flatMap((n) => n.polys); }
}

/**
 * Cuts leave vertices in the middle of a neighbor's edge (T-junctions: hairline cracks, open edges). Every polygon edge
 * that has another polygon's vertex on it gets that vertex (exact position, interpolated attributes).
 */
function fixTJunctions(polys, S, eps) {
  // every vertex is registered in the grid cells its tolerance ball touches; each edge visits exactly the cells it crosses
  const tol = eps * 2, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of polys) for (const v of p.v) for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; }
  const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1, cell = Math.max(size / 128, tol * 8);
  const grid = new Map(), points = [], ck = (x, y, z) => (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
  const cellsOf = (c) => grid.get(ck(c[0], c[1], c[2]));
  for (const p of polys) for (const v of p.v) {
    const id = points.length; points.push(v);
    const lo = [0, 1, 2].map((k) => Math.floor((v[k] - min[k] - tol) / cell)), hi = [0, 1, 2].map((k) => Math.floor((v[k] - min[k] + tol) / cell));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
      const k = ck(x, y, z); let list = grid.get(k); if (!list) { list = []; grid.set(k, list); } list.push(id);
    }
  }
  for (const p of polys) {
    let changed = false; const out = [];
    for (let i = 0; i < p.v.length; i++) {
      const a = p.v[i], b = p.v[(i + 1) % p.v.length];
      out.push(a);
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l2 = dx * dx + dy * dy + dz * dz, len = Math.sqrt(l2);
      if (len < tol) continue;
      const found = [], seen = new Set();
      // 3D DDA through the grid from a to b
      const pos = [a[0] - min[0], a[1] - min[1], a[2] - min[2]], dir = [dx / len, dy / len, dz / len];
      const c = pos.map((x) => Math.floor(x / cell)), end = [b[0] - min[0], b[1] - min[1], b[2] - min[2]].map((x) => Math.floor(x / cell));
      const step = dir.map((x) => (x > 0 ? 1 : x < 0 ? -1 : 0));
      const tMax = [0, 1, 2].map((k) => (step[k] ? ((c[k] + (step[k] > 0 ? 1 : 0)) * cell - pos[k]) / dir[k] : Infinity));
      const tDelta = [0, 1, 2].map((k) => (step[k] ? cell / Math.abs(dir[k]) : Infinity));
      for (let guard = 0; guard < 100000; guard++) {
        for (const id of cellsOf(c) || []) {
          if (seen.has(id)) continue; seen.add(id);
          const v = points[id], t2 = ((v[0] - a[0]) * dx + (v[1] - a[1]) * dy + (v[2] - a[2]) * dz) / l2;
          if (t2 * len < tol || (1 - t2) * len < tol) continue;
          const ex = a[0] + dx * t2 - v[0], ey = a[1] + dy * t2 - v[1], ez = a[2] + dz * t2 - v[2];
          if (ex * ex + ey * ey + ez * ez <= tol * tol) found.push([t2, v]);
        }
        if (c[0] === end[0] && c[1] === end[1] && c[2] === end[2]) break;
        const k = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
        if (tMax[k] > len + cell) break;
        c[k] += step[k]; tMax[k] += tDelta[k];
      }
      if (!found.length) continue;
      found.sort((x, y) => x[0] - y[0]);
      let last = -1;
      for (const [t, v] of found) {
        if ((t - last) * len < tol) continue; last = t;
        const nv = lerp(a, b, t, p.attrs); nv[0] = v[0]; nv[1] = v[1]; nv[2] = v[2];
        out.push(nv); changed = true;
      }
    }
    if (changed) { p.v = out; p.tj = true; }
  }
}

/** Convex polygons to indexed triangles: a fan, or around a center vertex when an edge got T-junction vertices. */
function triangulate(polys, S, attrs) {
  const V = [], I = [], vsrc = [];
  let src = 0;
  const add = (v) => { for (let k = 0; k < S; k++) V.push(v[k]); vsrc.push(src); return V.length / S - 1; };
  for (const p of polys) {
    src = p.src;
    if (p.v.length < 3) continue;
    if (!p.tj) { const ids = p.v.map(add); for (let i = 1; i + 1 < ids.length; i++) I.push(ids[0], ids[i], ids[i + 1]); continue; }
    const c = new Float64Array(S); for (const v of p.v) for (let k = 0; k < S; k++) c[k] += v[k] / p.v.length;
    const l = Math.hypot(c[3], c[4], c[5]) || 1; c[3] /= l; c[4] /= l; c[5] /= l;
    if (attrs.includes('joints')) for (let k = 0; k < 4; k++) c[12 + (attrs.includes('tangent') ? 4 : 0) + (attrs.includes('uv2') ? 2 : 0) + k] = p.v[0][12 + (attrs.includes('tangent') ? 4 : 0) + (attrs.includes('uv2') ? 2 : 0) + k];
    const ci = add(c), ids = p.v.map(add);
    for (let i = 0; i < ids.length; i++) I.push(ci, ids[i], ids[(i + 1) % ids.length]);
  }
  const vertices = new Float32Array(V);
  return { vertices, indices: new Uint32Array(I), triangles: I.length / 3, stride: S, attributes: attrs, bounds: boundsOf(vertices, S), vsrc: Int8Array.from(vsrc) };
}

/** Welds identical vertices and merges coplanar fragments (QEM with an error a millionth of the size: nothing visible moves). */
function tidy(d, size) {
  // which input each vertex came from survives as a map from its exact row (a vertex both inputs share counts as -1)
  const S = d.stride, v = d.vertices, map = new Map(), V = [], remap = new Int32Array(v.length / S), rowSrc = new Map();
  const keyOf = (row) => Array.from(row, (x) => Math.round(x * 1e6)).join(',');
  for (let i = 0; i < v.length / S; i++) {
    const row = v.subarray(i * S, i * S + S), k = keyOf(row);
    let j = map.get(k); if (j === undefined) { j = V.length / S; map.set(k, j); for (const x of row) V.push(x); }
    remap[i] = j;
    const prev = rowSrc.get(k); rowSrc.set(k, prev === undefined || prev === d.vsrc[i] ? d.vsrc[i] : -1);
  }
  const I = [];
  for (let t = 0; t < d.indices.length; t += 3) { const a = remap[d.indices[t]], b = remap[d.indices[t + 1]], c = remap[d.indices[t + 2]]; if (a !== b && b !== c && a !== c) I.push(a, b, c); }
  const vertices = new Float32Array(V), welded = { vertices, indices: new Uint32Array(I), triangles: I.length / 3, stride: S, attributes: d.attributes, bounds: boundsOf(vertices, S) };
  if (!welded.triangles) return { ...welded, vsrc: new Int8Array(0) };
  const s = simplify(welded, { triangles: 0, error: size * 1e-6, measure: false });
  const out = { vertices: s.vertices, indices: s.indices, triangles: s.triangles, stride: S, attributes: d.attributes, bounds: boundsOf(s.vertices, S) };
  improveTriangles(out);
  out.vsrc = new Int8Array(out.vertices.length / S);
  for (let i = 0; i < out.vsrc.length; i++) { const k = keyOf(out.vertices.subarray(i * S, i * S + S)); out.vsrc[i] = rowSrc.get(k) ?? -1; }
  return out;
}

function boundsOf(v, S) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let o = 0; o < v.length; o += S) for (let k = 0; k < 3; k++) { if (v[o + k] < min[k]) min[k] = v[o + k]; if (v[o + k] > max[k]) max[k] = v[o + k]; }
  if (!v.length) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], radius: 0 };
  const center = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
  let r = 0; for (let o = 0; o < v.length; o += S) r = Math.max(r, Math.hypot(v[o] - center[0], v[o + 1] - center[1], v[o + 2] - center[2]));
  return { min, max, center, radius: r };
}
