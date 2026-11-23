// Automatic levels of detail. Two strategies:
// - solid meshes: vertex clustering (vertices in the same grid cell merge; collapsed triangles disappear);
// - card meshes (leaves, grass: alpha-tested quads): keep a subset of quads and grow them to keep the same coverage.
// Pure functions on mesh data ({ vertices: Float32Array stride 12, indices }), usable in workers.

const STRIDE = 12;

/** Vertex clustering. cell: grid size in meters. Returns { vertices, indices, triangles }. */
export function clusterSimplify(data, cell) {
  const v = data.vertices, idx = data.indices, n = v.length / STRIDE;
  const map = new Map(), remap = new Int32Array(n), acc = [];
  for (let i = 0; i < n; i++) {
    const o = i * STRIDE;
    // normals split clusters on hard edges so faceted shapes keep their silhouette shading
    const key = `${Math.floor(v[o] / cell)},${Math.floor(v[o + 1] / cell)},${Math.floor(v[o + 2] / cell)},${v[o + 3] > 0.5 ? 1 : v[o + 3] < -0.5 ? -1 : 0}${v[o + 4] > 0.5 ? 1 : v[o + 4] < -0.5 ? -1 : 0}${v[o + 5] > 0.5 ? 1 : v[o + 5] < -0.5 ? -1 : 0}`;
    let k = map.get(key);
    if (k === undefined) { k = acc.length; map.set(key, k); acc.push({ sum: new Float64Array(STRIDE), count: 0, uv: [v[o + 6], v[o + 7]] }); }
    const a = acc[k]; for (let c = 0; c < STRIDE; c++) a.sum[c] += v[o + c]; a.count++;
    remap[i] = k;
  }
  const out = new Float32Array(acc.length * STRIDE);
  acc.forEach((a, k) => {
    for (let c = 0; c < STRIDE; c++) out[k * STRIDE + c] = a.sum[c] / a.count;
    const nx = out[k * STRIDE + 3], ny = out[k * STRIDE + 4], nz = out[k * STRIDE + 5], l = Math.hypot(nx, ny, nz) || 1;
    out[k * STRIDE + 3] = nx / l; out[k * STRIDE + 4] = ny / l; out[k * STRIDE + 5] = nz / l;
    out[k * STRIDE + 6] = a.uv[0]; out[k * STRIDE + 7] = a.uv[1];
  });
  const tris = [], seen = new Set();
  for (let t = 0; t < idx.length; t += 3) {
    const a = remap[idx[t]], b = remap[idx[t + 1]], c = remap[idx[t + 2]];
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(key)) continue;
    seen.add(key); tris.push(a, b, c);
  }
  return { vertices: out, indices: new Uint32Array(tris), triangles: tris.length / 3, bounds: data.bounds };
}

/** Card thinning: keeps 1 of every `keep` quads (pairs of triangles) and scales each kept quad by sqrt(keep) around its center. */
export function thinCards(data, keep) {
  const v = data.vertices, idx = data.indices, quads = Math.floor(idx.length / 6);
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
  return { vertices: new Float32Array(outV), indices: new Uint32Array(outI), triangles: outI.length / 3, bounds: data.bounds };
}

/**
 * Builds LOD levels for a mesh: [{ data, distance }] where distance is in multiples of the mesh radius
 * (switch when the camera is farther than radius * distance). cards: true for alpha-tested quad meshes.
 */
export function buildLods(data, { cards = false } = {}) {
  const r = data.bounds.radius || 1, levels = [];
  if (data.triangles < 300) return levels;
  if (cards) {
    for (const [keep, dist] of [[2, 14], [4, 32]]) { const d = thinCards(data, keep); if (d.triangles >= 2) levels.push({ data: d, distance: dist }); }
    return levels;
  }
  let prev = data.triangles;
  for (const [cellK, dist, minRatio] of [[0.045, 10, 0.75], [0.11, 26, 0.6], [0.24, 60, 0.6]]) {
    const d = clusterSimplify(data, r * cellK);
    if (d.triangles >= 8 && d.triangles < prev * minRatio) { levels.push({ data: d, distance: dist }); prev = d.triangles; }
  }
  return levels;
}
