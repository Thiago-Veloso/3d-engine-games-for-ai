// Mesh inspection: what is wrong with a mesh, in numbers (and, with detail, in geometry an overlay can draw). Topology on
// positions welded at 1e-6 of the size (open edges and their loops, non-manifold edges, inconsistent winding, components,
// closed or not, genus), degenerate and sliver triangles, duplicate faces, normals (not unit, against their face), and the
// uv layout: stretch (anisotropy of the 3D-to-uv map), density spread, flipped triangles, overlap, outside 0..1, charts,
// texel density. Pure: pages, workers and Node.

/**
 * opts: uv ('uv' default, or 'uv2'), resolution (texture pixels per uv unit for texel density, default 1024), scale
 * (the material's meters per tile, default 1: uv / scale is what samples the texture), detail (true: also returns
 * segments and per-triangle values for overlays). Returns the report (see docs/assets.md, Inspection).
 */
export function inspect(mesh, opts = {}) {
  const d = mesh.toData ? mesh.toData() : mesh;
  const S = d.stride || 12, V = d.vertices, I = d.indices, nv = V.length / S, nt = I.length / 3;
  const uvOff = opts.uv === 'uv2' ? 12 + ((d.attributes || []).includes('tangent') ? 4 : 0) : 6;
  if (opts.uv === 'uv2' && !(d.attributes || []).includes('uv2')) return { error: 'the mesh has no uv2' };
  const b = bounds(V, S), size = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) || 1;
  const r = { triangles: nt, vertices: nv, bounds: { min: b.min.map(r4), max: b.max.map(r4), size: b.max.map((v, k) => r4(v - b.min[k])) } };
  const issues = [];

  // positions welded (vertices split for normals or uvs share a position)
  const q = size * 1e-6, pos = new Map(), P = new Int32Array(nv);
  for (let i = 0; i < nv; i++) {
    const key = `${Math.round(V[i * S] / q)},${Math.round(V[i * S + 1] / q)},${Math.round(V[i * S + 2] / q)}`;
    let p = pos.get(key); if (p === undefined) { p = pos.size; pos.set(key, p); } P[i] = p;
  }
  // faces: area, normal, degenerate, duplicates
  let area = 0, degenerate = 0, slivers = 0, duplicates = 0;
  const FA = new Float64Array(nt), FN = new Float64Array(nt * 3), faceKeys = new Set(), degenerateAt = [];
  for (let t = 0; t < nt; t++) {
    const [a, bb, c] = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]];
    const ux = V[bb * S] - V[a * S], uy = V[bb * S + 1] - V[a * S + 1], uz = V[bb * S + 2] - V[a * S + 2];
    const vx = V[c * S] - V[a * S], vy = V[c * S + 1] - V[a * S + 1], vz = V[c * S + 2] - V[a * S + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    FA[t] = l / 2; area += l / 2;
    if (l > 0) { FN[t * 3] = nx / l; FN[t * 3 + 1] = ny / l; FN[t * 3 + 2] = nz / l; }
    const e1 = Math.hypot(ux, uy, uz), e2 = Math.hypot(vx, vy, vz), e3 = Math.hypot(vx - ux, vy - uy, vz - uz), emax = Math.max(e1, e2, e3);
    if (l / 2 <= 1e-12 * size * size || P[a] === P[bb] || P[bb] === P[c] || P[a] === P[c]) { degenerate++; degenerateAt.push(t); }
    else if (l / (emax * emax) < 0.0087) slivers++; // the height is under 1% of the longest edge (angles about 1 degree)
    const key = [P[a], P[bb], P[c]].sort((x, y) => x - y).join(',');
    if (faceKeys.has(key)) duplicates++; else faceKeys.add(key);
  }
  r.area = r4(area);
  // edges on welded positions: count per undirected edge and per direction
  const edges = new Map();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const a = P[I[t * 3 + k]], c = P[I[t * 3 + (k + 1) % 3]];
    if (a === c) continue;
    const key = a < c ? a * 4294967296 + c : c * 4294967296 + a;
    let e = edges.get(key); if (!e) { e = { n: 0, fwd: 0, a: I[t * 3 + k], c: I[t * 3 + (k + 1) % 3] }; edges.set(key, e); }
    e.n++; if (a < c) e.fwd++;
  }
  let open = 0, nonManifold = 0, flippedWinding = 0;
  const openSeg = [], nmSeg = [], seg = (list, e) => list.push(V[e.a * S], V[e.a * S + 1], V[e.a * S + 2], V[e.c * S], V[e.c * S + 1], V[e.c * S + 2]);
  const openPairs = [];
  for (const [key, e] of edges) {
    if (e.n === 1) { open++; if (opts.detail) seg(openSeg, e); openPairs.push(Math.floor(key / 4294967296), key % 4294967296); }
    else if (e.n > 2) { nonManifold++; if (opts.detail) seg(nmSeg, e); }
    else if (e.fwd !== 1) flippedWinding++;
  }
  // components (union-find on welded positions through faces)
  const parent = new Int32Array(pos.size).map((_, i) => i), find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < nt; t++) { const a = find(P[I[t * 3]]); parent[find(P[I[t * 3 + 1]])] = a; parent[find(P[I[t * 3 + 2]])] = a; }
  const used = new Set(); for (let t = 0; t < nt; t++) used.add(P[I[t * 3]]), used.add(P[I[t * 3 + 1]]), used.add(P[I[t * 3 + 2]]);
  const roots = new Set([...used].map(find));
  const chi = used.size - edges.size + nt;
  r.topology = { positions: used.size, edges: edges.size, openEdges: open, openLoops: loops(openPairs), nonManifoldEdges: nonManifold, inconsistentWinding: flippedWinding, components: roots.size,
    closed: open === 0 && nonManifold === 0, eulerCharacteristic: chi };
  if (r.topology.closed && !flippedWinding) r.topology.genus = Math.max(0, (2 * roots.size - chi) / 2);
  if (open) issues.push(`${open} open edges in ${r.topology.openLoops} loops (holes or a sheet: fine for a sheet, a hole for a solid)`);
  if (nonManifold) issues.push(`${nonManifold} non-manifold edges (more than two faces on one edge)`);
  if (flippedWinding) issues.push(`${flippedWinding} edges between faces wound in opposite directions (flipped faces)`);
  r.faces = { degenerate, slivers, duplicates };
  if (degenerate) issues.push(`${degenerate} degenerate triangles (zero area or repeated corners)`);
  if (slivers) issues.push(`${slivers} sliver triangles (thinner than about 1 degree)`);
  if (duplicates) issues.push(`${duplicates} duplicate triangles`);
  // normals
  let notUnit = 0, against = 0, smoothSplit = 0;
  for (let i = 0; i < nv; i++) { const l = Math.hypot(V[i * S + 3], V[i * S + 4], V[i * S + 5]); if (Math.abs(l - 1) > 1e-3) notUnit++; }
  const againstFaces = [];
  for (let t = 0; t < nt; t++) {
    if (!FA[t]) continue;
    let bad = 0;
    for (let k = 0; k < 3; k++) { const v = I[t * 3 + k]; if (V[v * S + 3] * FN[t * 3] + V[v * S + 4] * FN[t * 3 + 1] + V[v * S + 5] * FN[t * 3 + 2] < 0) bad++; }
    if (bad >= 2) { against++; againstFaces.push(t); }
  }
  smoothSplit = nv - pos.size;
  r.normals = { notUnit, facesAgainstNormals: against, splitVertices: smoothSplit };
  if (notUnit) issues.push(`${notUnit} vertex normals are not unit length`);
  if (against) issues.push(`${against} faces whose vertex normals point away from them (inside-out or flipped)`);

  // uv
  const R = opts.resolution || 1024, scale = opts.scale || 1;
  let uvAreaSum = 0, anyUv = false;
  const stretch = new Float64Array(nt), dens = new Float64Array(nt), UA = new Float64Array(nt);
  let flippedUv = 0, pos2 = 0, neg2 = 0;
  for (let t = 0; t < nt; t++) {
    const [a, bb, c] = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]];
    const u0 = V[a * S + uvOff], v0 = V[a * S + uvOff + 1], u1 = V[bb * S + uvOff], v1 = V[bb * S + uvOff + 1], u2 = V[c * S + uvOff], v2 = V[c * S + uvOff + 1];
    if (u0 || v0 || u1 || v1 || u2 || v2) anyUv = true;
    const s1 = u1 - u0, t1 = v1 - v0, s2 = u2 - u0, t2 = v2 - v0, ua = (s1 * t2 - s2 * t1) / 2;
    UA[t] = ua; if (ua > 0) pos2 += Math.abs(ua); else if (ua < 0) neg2 += Math.abs(ua);
    uvAreaSum += Math.abs(ua);
    if (!FA[t] || !ua) { stretch[t] = Infinity; continue; }
    // 3D edges in the triangle's own frame, then the singular values of the map from uv to that frame (Sander et al.)
    const ex = V[bb * S] - V[a * S], ey = V[bb * S + 1] - V[a * S + 1], ez = V[bb * S + 2] - V[a * S + 2], fx = V[c * S] - V[a * S], fy = V[c * S + 1] - V[a * S + 1], fz = V[c * S + 2] - V[a * S + 2];
    const l1 = Math.hypot(ex, ey, ez), X1 = l1, x2 = (ex * fx + ey * fy + ez * fz) / (l1 || 1), y2 = 2 * FA[t] / (l1 || 1);
    const A = 2 * ua;
    const Ssx = (X1 * t2 - x2 * t1) / A, Ssy = (0 * t2 - y2 * t1) / A, Stx = (x2 * s1 - X1 * s2) / A, Sty = (y2 * s1 - 0 * s2) / A; // dP/du, dP/dv (2D)
    const aa = Ssx * Ssx + Ssy * Ssy, bb2 = Ssx * Stx + Ssy * Sty, cc = Stx * Stx + Sty * Sty, disc = Math.sqrt(Math.max(0, (aa - cc) ** 2 + 4 * bb2 * bb2));
    const smax = Math.sqrt(Math.max(0, (aa + cc + disc) / 2)), smin = Math.sqrt(Math.max(0, (aa + cc - disc) / 2));
    stretch[t] = smin > 0 ? smax / smin : Infinity;
    dens[t] = Math.sqrt(Math.abs(ua) / FA[t]); // uv units per meter
  }
  if (anyUv) {
    const major = pos2 >= neg2 ? 1 : -1;
    for (let t = 0; t < nt; t++) if (UA[t] * major < 0) flippedUv++;
    const w = weighted(stretch, FA), dn = weighted(dens, FA);
    const uvb = uvBounds(V, S, uvOff), mode = uvb.max[0] - uvb.min[0] > 1.01 || uvb.max[1] - uvb.min[1] > 1.01 || uvb.min[0] < -0.01 || uvb.min[1] < -0.01 ? 'tile' : 'atlas';
    const ov = mode === 'atlas' ? overlap(V, S, I, uvOff, uvb, opts.overlapResolution || 512) : null; // tile layouts reuse the texture on purpose
    const charts = uvCharts(V, S, I, uvOff, nv);
    let outside = 0; if (mode === 'atlas') for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const v = I[t * 3 + k]; const u = V[v * S + uvOff], vv = V[v * S + uvOff + 1]; if (u < -1e-4 || u > 1.0001 || vv < -1e-4 || vv > 1.0001) { outside++; break; } }
    r.uv = { set: opts.uv || 'uv', layout: mode, bounds: { min: uvb.min.map(r4), max: uvb.max.map(r4) }, charts,
      stretch: { mean: r3(w.mean), p95: r3(w.p95), max: r3(w.max) }, densitySpread: dn.p05 > 0 ? r3(dn.p95 / dn.p05) : null,
      uvPerMeter: r4(dn.median), texelsPerMeter: Math.round(dn.median * R / scale), flipped: flippedUv, overlap: ov === null ? 'n/a (tile)' : r4(ov) + '%', outside, resolution: R, scale };
    if (w.p95 > 1.5) issues.push(`uv stretch: 5% of the area is stretched more than ${w.p95.toFixed(2)}x in one direction`);
    if (r.uv.densitySpread > 2) issues.push(`texel density varies ${r.uv.densitySpread}x between the densest and sparsest 5% of the surface`);
    if (flippedUv) issues.push(`${flippedUv} triangles mirrored in uv (flipped)`);
    if (mode === 'atlas' && ov > 0.5) issues.push(`uv overlap ${r4(ov)}% of the used area (a baked or unique texture would be shared there)`);
    if (outside) issues.push(`${outside} triangles outside the 0..1 uv square`);
    if (opts.detail) r.stretchPerTriangle = Array.from(stretch, (v) => (Number.isFinite(v) ? +v.toFixed(3) : 99));
  } else { r.uv = { set: opts.uv || 'uv', present: false }; issues.push('no uvs (all zero): use triplanar, kit.unwrap or uvBox for textures'); }
  r.issues = issues;
  if (opts.detail) r.detail = { openEdges: openSeg, nonManifoldEdges: nmSeg, degenerate: degenerateAt, facesAgainstNormals: againstFaces };
  return r;
}

const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : x === Infinity ? 'inf' : x);
const r4 = (x) => Math.round(x * 10000) / 10000;
function bounds(V, S) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let o = 0; o < V.length; o += S) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], V[o + k]); max[k] = Math.max(max[k], V[o + k]); }
  return V.length ? { min, max } : { min: [0, 0, 0], max: [0, 0, 0] };
}
function uvBounds(V, S, off) {
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  for (let o = 0; o < V.length; o += S) for (let k = 0; k < 2; k++) { min[k] = Math.min(min[k], V[o + off + k]); max[k] = Math.max(max[k], V[o + off + k]); }
  return { min, max };
}
/** Area-weighted mean, median, 5th and 95th percentile and max of per-triangle values (infinite values count as max). */
function weighted(vals, w) {
  const idx = [...vals.keys()].filter((i) => w[i] > 0).sort((a, b) => vals[a] - vals[b]);
  let total = 0, sum = 0, max = 0; for (const i of idx) { total += w[i]; if (Number.isFinite(vals[i])) { sum += vals[i] * w[i]; max = Math.max(max, vals[i]); } else max = Infinity; }
  const at = (f) => { let acc = 0; for (const i of idx) { acc += w[i]; if (acc >= f * total) return vals[i]; } return idx.length ? vals[idx[idx.length - 1]] : 0; };
  return { mean: total ? sum / total : 0, median: at(0.5), p05: at(0.05), p95: at(0.95), max };
}
/** Boundary loops: connected groups of open edges. */
function loops(pairs) {
  if (!pairs.length) return 0;
  const m = new Map(), id = (x) => { let v = m.get(x); if (v === undefined) { v = m.size; m.set(x, v); } return v; };
  const e = pairs.map(id), parent = new Int32Array(m.size).map((_, i) => i), find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let i = 0; i < e.length; i += 2) parent[find(e[i])] = find(e[i + 1]);
  const roots = new Set(); for (let i = 0; i < m.size; i++) roots.add(find(i));
  return roots.size;
}
/** Percentage of the covered uv texels covered more than once (rasterized at res over the uv bounds). */
function overlap(V, S, I, off, b, res) {
  const w = Math.max(b.max[0] - b.min[0], 1e-9), h = Math.max(b.max[1] - b.min[1], 1e-9), sc = res / Math.max(w, h);
  const grid = new Uint8Array(res * res);
  for (let t = 0; t < I.length; t += 3) {
    const x = [0, 1, 2].map((k) => (V[I[t + k] * S + off] - b.min[0]) * sc), y = [0, 1, 2].map((k) => (V[I[t + k] * S + off + 1] - b.min[1]) * sc);
    const area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
    if (!area) continue;
    const x0 = Math.max(0, Math.floor(Math.min(...x))), x1 = Math.min(res - 1, Math.ceil(Math.max(...x))), y0 = Math.max(0, Math.floor(Math.min(...y))), y1 = Math.min(res - 1, Math.ceil(Math.max(...y)));
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      const cx = px + 0.5, cy = py + 0.5;
      const w0 = ((x[1] - cx) * (y[2] - cy) - (x[2] - cx) * (y[1] - cy)) / area, w1 = ((x[2] - cx) * (y[0] - cy) - (x[0] - cx) * (y[2] - cy)) / area, w2 = 1 - w0 - w1;
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) { const g = py * res + px; if (grid[g] < 2) grid[g]++; }
    }
  }
  let covered = 0, twice = 0; for (const g of grid) { if (g) covered++; if (g > 1) twice++; }
  return covered ? (twice / covered) * 100 : 0;
}
/** Uv charts: groups of triangles connected through vertices that share both position and uv. */
function uvCharts(V, S, I, off, nv) {
  const key = new Map(), id = new Int32Array(nv);
  for (let i = 0; i < nv; i++) { const k = `${V[i * S].toFixed(6)},${V[i * S + 1].toFixed(6)},${V[i * S + 2].toFixed(6)},${V[i * S + off].toFixed(6)},${V[i * S + off + 1].toFixed(6)}`; let v = key.get(k); if (v === undefined) { v = key.size; key.set(k, v); } id[i] = v; }
  const parent = new Int32Array(key.size).map((_, i) => i), find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < I.length; t += 3) { const a = find(id[I[t]]); parent[find(id[I[t + 1]])] = a; parent[find(id[I[t + 2]])] = a; }
  const roots = new Set(); for (let t = 0; t < I.length; t += 3) roots.add(find(id[I[t]]));
  return roots.size;
}
