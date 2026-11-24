// Meshlets: a mesh cut into small clusters of nearby triangles (at most 64 vertices and 124 triangles each), each with a
// bounding sphere and a normal cone, so the GPU can cull clusters (outside the view, facing away) and draw only the rest
// (engine/render/meshlets.js). Pure functions on mesh data ({ vertices, indices, stride }), usable in workers.

/**
 * Builds meshlets greedily: each grows from a seed triangle by the neighbor that adds the fewest new vertices (then the
 * nearest to its center), seeds follow a Morton order of triangle centers so clusters stay compact. Returns
 * { meshlets: [{ vertexOffset, vertexCount, triangleOffset, triangleCount, center, radius, axis, cutoff }],
 *   vertices: Uint32Array (mesh vertex index of each meshlet's local vertex, concatenated),
 *   triangles: Uint32Array (one per triangle: three local vertex indices packed in bytes 0..2) }.
 * Cone: every triangle of the meshlet faces away from a camera at c when
 * dot(center - c, axis) >= cutoff * |center - c| + radius (cutoff 1 or more: never; meshoptimizer's sphere form).
 */
export function buildMeshlets(data, { maxVertices = 64, maxTriangles = 124 } = {}) {
  const S = data.stride || 12, v = data.vertices, I = data.indices, T = I.length / 3, n = v.length / S;
  // triangle centers and unit normals
  const cen = new Float32Array(T * 3), nrm = new Float32Array(T * 3);
  for (let t = 0; t < T; t++) {
    const a = I[t * 3] * S, b = I[t * 3 + 1] * S, c = I[t * 3 + 2] * S;
    for (let k = 0; k < 3; k++) cen[t * 3 + k] = (v[a + k] + v[b + k] + v[c + k]) / 3;
    const e1 = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]], e2 = [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
    const x = e1[1] * e2[2] - e1[2] * e2[1], y = e1[2] * e2[0] - e1[0] * e2[2], z = e1[0] * e2[1] - e1[1] * e2[0], l = Math.hypot(x, y, z) || 1;
    nrm[t * 3] = x / l; nrm[t * 3 + 1] = y / l; nrm[t * 3 + 2] = z / l;
  }
  // triangles around each vertex (CSR)
  const off = new Uint32Array(n + 1);
  for (let k = 0; k < I.length; k++) off[I[k] + 1]++;
  for (let i = 0; i < n; i++) off[i + 1] += off[i];
  const adj = new Uint32Array(I.length), fill = off.slice(0, n);
  for (let k = 0; k < I.length; k++) adj[fill[I[k]]++] = (k / 3) | 0;
  // seeds in Morton order of the triangle centers
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < T; t++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], cen[t * 3 + k]); hi[k] = Math.max(hi[k], cen[t * 3 + k]); }
  const ext = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1, codes = new Float64Array(T), order = new Uint32Array(T);
  for (let t = 0; t < T; t++) { codes[t] = morton((cen[t * 3] - lo[0]) / ext, (cen[t * 3 + 1] - lo[1]) / ext, (cen[t * 3 + 2] - lo[2]) / ext); order[t] = t; }
  order.sort((a, b) => codes[a] - codes[b]);

  const used = new Uint8Array(T), local = new Int32Array(n).fill(-1), meshlets = [], verts = [], tris = [];
  const candMark = new Uint32Array(T); let stamp = 0, seedAt = 0;
  while (true) {
    while (seedAt < T && used[order[seedAt]]) seedAt++;
    if (seedAt >= T) break;
    stamp++;
    const mv = [], mt = [], cand = [];
    let cx = 0, cy = 0, cz = 0;
    const addTri = (t) => {
      used[t] = 1; mt.push(t);
      for (let k = 0; k < 3; k++) {
        const g = I[t * 3 + k];
        if (local[g] < 0) { local[g] = mv.length; mv.push(g); }
        // its unused neighbors become candidates
        for (let q = off[g]; q < off[g + 1]; q++) { const u = adj[q]; if (!used[u] && candMark[u] !== stamp) { candMark[u] = stamp; cand.push(u); } }
      }
      cx += (cen[t * 3] - cx) / mt.length; cy += (cen[t * 3 + 1] - cy) / mt.length; cz += (cen[t * 3 + 2] - cz) / mt.length;
    };
    addTri(order[seedAt]);
    while (mt.length < maxTriangles) {
      let best = -1, bestNew = 4, bestD = Infinity;
      for (let j = cand.length - 1; j >= 0; j--) {
        const u = cand[j];
        if (used[u]) { cand[j] = cand[cand.length - 1]; cand.pop(); continue; }
        let nw = 0; for (let k = 0; k < 3; k++) if (local[I[u * 3 + k]] < 0) nw++;
        if (mv.length + nw > maxVertices) continue;
        const d = (cen[u * 3] - cx) ** 2 + (cen[u * 3 + 1] - cy) ** 2 + (cen[u * 3 + 2] - cz) ** 2;
        if (nw < bestNew || (nw === bestNew && d < bestD)) { best = u; bestNew = nw; bestD = d; }
      }
      if (best < 0) break;
      addTri(best);
    }
    // bounds: sphere around the vertices, cone around the triangle normals
    const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
    for (const g of mv) for (let k = 0; k < 3; k++) { bmin[k] = Math.min(bmin[k], v[g * S + k]); bmax[k] = Math.max(bmax[k], v[g * S + k]); }
    const center = [0, 1, 2].map((k) => (bmin[k] + bmax[k]) / 2);
    let radius = 0; for (const g of mv) radius = Math.max(radius, Math.hypot(v[g * S] - center[0], v[g * S + 1] - center[1], v[g * S + 2] - center[2]));
    let ax = 0, ay = 0, az = 0; for (const t of mt) { ax += nrm[t * 3]; ay += nrm[t * 3 + 1]; az += nrm[t * 3 + 2]; }
    const al = Math.hypot(ax, ay, az); let cutoff = 2;
    if (al > 1e-6) {
      ax /= al; ay /= al; az /= al;
      let minDot = 1; for (const t of mt) minDot = Math.min(minDot, ax * nrm[t * 3] + ay * nrm[t * 3 + 1] + az * nrm[t * 3 + 2]);
      if (minDot > 0.05) cutoff = Math.sqrt(1 - minDot * minDot);
    }
    meshlets.push({ vertexOffset: verts.length, vertexCount: mv.length, triangleOffset: tris.length, triangleCount: mt.length, center, radius, axis: [ax, ay, az], cutoff });
    for (const g of mv) verts.push(g);
    for (const t of mt) tris.push(local[I[t * 3]] | (local[I[t * 3 + 1]] << 8) | (local[I[t * 3 + 2]] << 16));
    for (const g of mv) local[g] = -1;
  }
  return { meshlets, vertices: new Uint32Array(verts), triangles: new Uint32Array(tris) };
}

/** Share of a mesh's triangles that face away from a camera at `cam` and that the cones of `ml` cull (for checks). */
export function coneCulled(ml, cam) {
  let tris = 0, culled = 0;
  for (const m of ml.meshlets) {
    tris += m.triangleCount;
    const d = [m.center[0] - cam[0], m.center[1] - cam[1], m.center[2] - cam[2]];
    if (m.cutoff < 1 && d[0] * m.axis[0] + d[1] * m.axis[1] + d[2] * m.axis[2] >= m.cutoff * Math.hypot(...d) + m.radius) culled += m.triangleCount;
  }
  return tris ? culled / tris : 0;
}

function morton(x, y, z) {
  const q = (f) => { let a = Math.min(1023, Math.max(0, Math.floor(f * 1024))); a = (a | (a << 16)) & 0x030000ff; a = (a | (a << 8)) & 0x0300f00f; a = (a | (a << 4)) & 0x030c30c3; a = (a | (a << 2)) & 0x09249249; return a; };
  return q(x) * 4 + q(y) * 2 + q(z);
}
