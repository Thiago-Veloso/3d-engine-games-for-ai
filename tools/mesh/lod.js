// Automatic levels of detail. Three strategies:
// - solid meshes (default): QEM simplification with seams kept (simplify.js), a nested chain of levels each with its
//   measured geometric error, so the renderer switches by projected error in pixels;
// - solid meshes, `method: 'cluster'`: vertex clustering (vertices in the same grid cell merge), fast, switched by
//   distance in mesh radii;
// - card meshes (leaves, grass: alpha-tested quads): keep a subset of quads and grow them to keep the same coverage.
// Pure functions on mesh data ({ vertices, indices, stride (floats per vertex, default 12), attributes }), usable in workers.
import { simplifyChain } from './simplify.js';

const SIZES = { tangent: 4, uv2: 2, joints: 4, weights: 4 }; // optional attributes after the 12 base floats (mesh.js EXTRA)

/** Vertex clustering. cell: grid size in meters. Returns { vertices, indices, triangles }. */
export function clusterSimplify(data, cell) {
  const STRIDE = data.stride || 12, v = data.vertices, idx = data.indices, n = v.length / STRIDE;
  const map = new Map(), remap = new Int32Array(n), acc = [];
  for (let i = 0; i < n; i++) {
    const o = i * STRIDE;
    // normals split clusters on hard edges so faceted shapes keep their silhouette shading
    const key = `${Math.floor(v[o] / cell)},${Math.floor(v[o + 1] / cell)},${Math.floor(v[o + 2] / cell)},${v[o + 3] > 0.5 ? 1 : v[o + 3] < -0.5 ? -1 : 0}${v[o + 4] > 0.5 ? 1 : v[o + 4] < -0.5 ? -1 : 0}${v[o + 5] > 0.5 ? 1 : v[o + 5] < -0.5 ? -1 : 0}`;
    let k = map.get(key);
    if (k === undefined) { k = acc.length; map.set(key, k); acc.push({ sum: new Float64Array(STRIDE), count: 0, uv: [v[o + 6], v[o + 7]], first: o }); }
    const a = acc[k]; for (let c = 0; c < STRIDE; c++) a.sum[c] += v[o + c]; a.count++;
    remap[i] = k;
  }
  const out = new Float32Array(acc.length * STRIDE);
  acc.forEach((a, k) => {
    for (let c = 0; c < STRIDE; c++) out[k * STRIDE + c] = a.sum[c] / a.count;
    const nx = out[k * STRIDE + 3], ny = out[k * STRIDE + 4], nz = out[k * STRIDE + 5], l = Math.hypot(nx, ny, nz) || 1;
    out[k * STRIDE + 3] = nx / l; out[k * STRIDE + 4] = ny / l; out[k * STRIDE + 5] = nz / l;
    out[k * STRIDE + 6] = a.uv[0]; out[k * STRIDE + 7] = a.uv[1];
    // optional attributes: tangents averaged and renormalized; uv2, joints and weights from the cluster's first vertex
    let off = 12;
    for (const name of data.attributes || []) {
      const z = SIZES[name], q = k * STRIDE + off;
      if (name === 'tangent') { const l = Math.hypot(out[q], out[q + 1], out[q + 2]) || 1; out[q] /= l; out[q + 1] /= l; out[q + 2] /= l; out[q + 3] = v[a.first + off + 3]; }
      else for (let j = 0; j < z; j++) out[q + j] = v[a.first + off + j];
      off += z;
    }
  });
  const tris = [], seen = new Set();
  for (let t = 0; t < idx.length; t += 3) {
    const a = remap[idx[t]], b = remap[idx[t + 1]], c = remap[idx[t + 2]];
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(key)) continue;
    seen.add(key); tris.push(a, b, c);
  }
  return { vertices: out, indices: new Uint32Array(tris), triangles: tris.length / 3, bounds: data.bounds, attributes: data.attributes, stride: data.stride };
}

/** Card thinning: keeps 1 of every `keep` quads (pairs of triangles) and scales each kept quad by sqrt(keep) around its center. */
export function thinCards(data, keep) {
  const STRIDE = data.stride || 12, v = data.vertices, idx = data.indices, quads = Math.floor(idx.length / 6);
  const outV = [], outI = [], grow = Math.sqrt(keep);
  for (let q = 0; q < quads; q += keep) {
    const ids = [...new Set(Array.from(idx.subarray(q * 6, q * 6 + 6)))];
    const c = [0, 0, 0]; for (const i of ids) for (let k = 0; k < 3; k++) c[k] += v[i * STRIDE + k] / ids.length;
    const base = outV.length / STRIDE, local = new Map();
    for (const i of ids) {
      local.set(i, base + local.size);
      const o = i * STRIDE, row = Array.from(v.subarray(o, o + STRIDE));
      for (let k = 0; k < 3; k++) row[k] = c[k] + (row[k] - c[k]) * grow;
      outV.push(...row);
    }
    for (let t = q * 6; t < q * 6 + 6; t++) outI.push(local.get(idx[t]));
  }
  return { vertices: new Float32Array(outV), indices: new Uint32Array(outI), triangles: outI.length / 3, bounds: data.bounds, attributes: data.attributes, stride: data.stride };
}

/**
 * Builds LOD levels for a mesh: [{ data, error }] (QEM: error in mesh units, measured against the original surface; the
 * renderer picks the coarsest level whose error projects under its pixel threshold) or [{ data, distance }] (clustering and
 * cards: switch when the camera is farther than radius * distance). Options (a material's `lod: { ... }`):
 * cards (alpha-tested quads), method ('qem' default | 'cluster'), levels (most levels, default 8), minTriangles (stop
 * below, default 24), maxError (stop when a level's error passes this fraction of the radius, default 0.25),
 * lockBorder (open borders stay where they are), weights ({ normal, uv, color }: simplify.js).
 */
export function buildLods(data, { cards = false, method = 'qem', levels = 8, minTriangles = 24, maxError = 0.25, lockBorder = false, weights } = {}) {
  const r = data.bounds.radius || 1, out = [];
  if (data.triangles < 300) return out;
  if (cards) {
    for (const [keep, dist] of [[2, 14], [4, 32]]) { const d = thinCards(data, keep); if (d.triangles >= 2) out.push({ data: d, distance: dist }); }
    return out;
  }
  if (method === 'cluster') {
    let prev = data.triangles;
    for (const [cellK, dist, minRatio] of [[0.045, 10, 0.75], [0.11, 26, 0.6], [0.24, 60, 0.6]]) {
      const d = clusterSimplify(data, r * cellK);
      if (d.triangles >= 8 && d.triangles < prev * minRatio) { out.push({ data: d, distance: dist }); prev = d.triangles; }
    }
    return out;
  }
  // halve the triangles per level; stop when a level would be useless (too few triangles, or an error so large that the
  // mesh is smaller than a pixel or two by the time it may switch)
  const targets = [];
  for (let k = 1, t = data.triangles / 2; k <= levels && t >= minTriangles; k++, t /= 2) targets.push({ triangles: Math.floor(t) });
  for (const l of simplifyChain(data, targets, { lockBorder, weights })) {
    if (l.error > maxError * r) break;
    out.push({ data: l, error: l.error });
  }
  return out;
}
