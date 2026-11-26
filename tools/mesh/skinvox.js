class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const K = this.k, V = this.v; let i = K.length; K.push(key); V.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= key) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = key; V[i] = val;
  }
  pop() {
    const K = this.k, V = this.v, top = V[0], k = K.pop(), v = V.pop(), n = K.length;
    if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= k) break; K[i] = K[c]; V[i] = V[c]; i = c; } K[i] = k; V[i] = v; }
    return top;
  }
}

function distSeg(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2], t = l2 > 0 ? Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2)) : 0;
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
}

export function skinWeights(d, bones, opts = {}) {
  const t0 = Date.now(), S = d.stride || 12, Vb = d.vertices, I = d.indices, nv = Vb.length / S, nt = I.length / 3;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], Vb[i * S + k]); hi[k] = Math.max(hi[k], Vb[i * S + k]); }
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1, h = opts.voxel || Math.max(0.003, size / 160);
  const o = lo.map((x) => x - 2 * h), n = [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k]) / h) + 5), [nx, ny, nz] = n, NC = nx * ny * nz;
  if (NC > 24e6) throw new Error(`skinWeights: ${nx}x${ny}x${nz} voxels is too many; raise voxel (now ${h.toFixed(4)} m)`);
  const id = (x, y, z) => x + nx * (y + ny * z), solid = new Uint8Array(NC), P = (v, k) => Vb[v * S + k];
  const wind = new Uint8Array(NC), cols = new Map();
  const raster = (t, arr) => {
    const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2], A = [P(a, 0), P(a, 1), P(a, 2)], e1 = [P(b, 0) - A[0], P(b, 1) - A[1], P(b, 2) - A[2]], e2 = [P(c, 0) - A[0], P(c, 1) - A[1], P(c, 2) - A[2]];
    const steps = Math.max(1, Math.ceil(Math.max(Math.hypot(...e1), Math.hypot(...e2), Math.hypot(e1[0] - e2[0], e1[1] - e2[1], e1[2] - e2[2])) / (h * 0.5)));
    for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps - i; j++) {
      const u = i / steps, w = j / steps, x = Math.floor((A[0] + e1[0] * u + e2[0] * w - o[0]) / h), y = Math.floor((A[1] + e1[1] * u + e2[1] * w - o[1]) / h), z = Math.floor((A[2] + e1[2] * u + e2[2] * w - o[2]) / h);
      if (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz) arr[id(x, y, z)] = 1;
    }
  };
  for (let t = 0; t < nt; t++) {
    const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2];
    const A = [P(a, 0), P(a, 1), P(a, 2)], B = [P(b, 0), P(b, 1), P(b, 2)], C = [P(c, 0), P(c, 1), P(c, 2)];
    const e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], e2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const nxv = e1[1] * e2[2] - e1[2] * e2[1];
    if (Math.abs(nxv) < 1e-14) continue;
    const ymin = Math.min(A[1], B[1], C[1]), ymax = Math.max(A[1], B[1], C[1]), zmin = Math.min(A[2], B[2], C[2]), zmax = Math.max(A[2], B[2], C[2]);
    for (let y = Math.max(0, Math.ceil((ymin - o[1]) / h - 0.5)); y < ny && o[1] + (y + 0.5) * h <= ymax; y++) {
      const py = o[1] + (y + 0.5) * h;
      for (let z = Math.max(0, Math.ceil((zmin - o[2]) / h - 0.5)); z < nz && o[2] + (z + 0.5) * h <= zmax; z++) {
        const pz = o[2] + (z + 0.5) * h;
        const d0 = (B[1] - A[1]) * (pz - A[2]) - (B[2] - A[2]) * (py - A[1]), d1 = (C[1] - B[1]) * (pz - B[2]) - (C[2] - B[2]) * (py - B[1]), d2 = (A[1] - C[1]) * (pz - C[2]) - (A[2] - C[2]) * (py - C[1]);
        if (!((d0 >= 0 && d1 >= 0 && d2 >= 0) || (d0 <= 0 && d1 <= 0 && d2 <= 0))) continue;
        const sum = d0 + d1 + d2; if (Math.abs(sum) < 1e-18) continue;
        const px = (d1 * A[0] + d2 * B[0] + d0 * C[0]) / sum, key = y + ny * z;
        let L = cols.get(key); if (!L) cols.set(key, L = []); L.push(px, nxv > 0 ? 1 : -1);
      }
    }
  }
  for (const [key, L] of cols) {
    const y = key % ny, z = (key / ny) | 0, hits = [];
    for (let i = 0; i < L.length; i += 2) hits.push([L[i], L[i + 1]]);
    hits.sort((a, b) => a[0] - b[0]);
    let w = 0, k = 0;
    for (let x = 0; x < nx; x++) {
      const px = o[0] + (x + 0.5) * h;
      while (k < hits.length && hits[k][0] < px) { w -= hits[k][1]; k++; }
      if (w !== 0) wind[id(x, y, z)] = 1;
    }
  }
  for (let i = 0; i < NC; i++) if (wind[i]) solid[i] = 1;
  const voxOf = (p) => { const x = Math.floor((p[0] - o[0]) / h), y = Math.floor((p[1] - o[1]) / h), z = Math.floor((p[2] - o[2]) / h); return x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz ? id(x, y, z) : -1; };
  const center = (c) => { const x = c % nx, y = ((c / nx) | 0) % ny, z = (c / (nx * ny)) | 0; return [o[0] + (x + 0.5) * h, o[1] + (y + 0.5) * h, o[2] + (z + 0.5) * h]; };
  const vvox = new Int32Array(nv), voff = new Float32Array(nv);
  let thin = 0;
  for (let v = 0; v < nv; v++) {
    const p = [P(v, 0), P(v, 1), P(v, 2)], nn = [P(v, 3), P(v, 4), P(v, 5)];
    let c = -1;
    for (let k = 0; k < 8 && c < 0; k++) { const q = voxOf(p.map((x, j) => x - nn[j] * h * (0.25 + k * 0.5))); if (q >= 0 && solid[q]) c = q; }
    if (c < 0) {
      const x0 = Math.floor((p[0] - o[0]) / h), y0 = Math.floor((p[1] - o[1]) / h), z0 = Math.floor((p[2] - o[2]) / h); let bd = Infinity;
      for (let dz = -2; dz <= 2; dz++) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const X = x0 + dx, Y = y0 + dy, Z = z0 + dz; if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
        const q = id(X, Y, Z); if (!solid[q]) continue;
        const cc = center(q), dd = Math.hypot(cc[0] - p[0], cc[1] - p[1], cc[2] - p[2]); if (dd < bd && (cc[0] - p[0]) * nn[0] + (cc[1] - p[1]) * nn[1] + (cc[2] - p[2]) * nn[2] <= 0) { bd = dd; c = q; }
      }
    }
    if (c < 0) { c = voxOf(p); if (c >= 0) { solid[c] = 1; thin++; } }
    vvox[v] = c; voff[v] = c >= 0 ? Math.hypot(...center(c).map((x, k) => x - p[k])) : 0;
  }
  if (thin) {
    const isThin = new Uint8Array(nv);
    for (let v = 0; v < nv; v++) { const c = vvox[v]; if (c >= 0 && !wind[c]) isThin[v] = 1; }
    for (let t = 0; t < nt; t++) if (isThin[I[t * 3]] || isThin[I[t * 3 + 1]] || isThin[I[t * 3 + 2]]) raster(t, solid);
  }
  const NB = [];
  for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy || dz) NB.push([dx, dy, dz, h * Math.hypot(dx, dy, dz)]);
  const J = bones.length, D = new Float32Array(nv * J).fill(Infinity), dist = new Float32Array(NC);
  let solidCount = 0; for (let i = 0; i < NC; i++) solidCount += solid[i];
  const capDist = opts.reach ?? Infinity;
  bones.forEach((bone, j) => {
    dist.fill(Infinity); const heap = new Heap();
    for (const [a, b] of bone.segments) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), steps = Math.max(1, Math.ceil(len / (h * 0.5)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], c = voxOf(p);
        if (c >= 0 && solid[c]) { const d0 = Math.fround(Math.hypot(...center(c).map((x, k) => x - p[k]))); if (d0 < dist[c]) { dist[c] = d0; heap.push(d0, c); } }
      }
    }
    if (!heap.size) {
      let best = -1, bd = Infinity;
      for (let c = 0; c < NC; c++) if (solid[c]) { const q = center(c), dd = Math.min(...bone.segments.map(([a, b]) => distSeg(q, a, b))); if (dd < bd) { bd = dd; best = c; } }
      if (best >= 0) { dist[best] = bd; heap.push(dist[best], best); }
    }
    while (heap.size) {
      const dc = heap.k[0], c = heap.pop();
      if (dc > dist[c] + 1e-9 || dc > capDist) continue;
      const x = c % nx, y = ((c / nx) | 0) % ny, z = (c / (nx * ny)) | 0;
      for (const [dx, dy, dz, w] of NB) {
        const X = x + dx, Y = y + dy, Z = z + dz;
        if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
        const e = id(X, Y, Z); if (!solid[e]) continue;
        const nd = Math.fround(dc + w); if (nd < dist[e]) { dist[e] = nd; heap.push(nd, e); }
      }
    }
    for (let v = 0; v < nv; v++) { const c = vvox[v]; if (c >= 0 && dist[c] < Infinity) D[v * J + j] = dist[c] + voff[v]; }
  });
  const lens = bones.flatMap((b) => b.segments.map(([a, c]) => Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]))).filter((l) => l > 1e-4).sort((x, y) => x - y);
  const blend = opts.blend ?? Math.max(0.01, (lens[lens.length >> 1] || 0.2) * 0.2), falloff = opts.falloff ?? 2;
  let fallback = 0;
  const W = Array.from({ length: nv }, (_, v) => {
    const p = [P(v, 0), P(v, 1), P(v, 2)];
    let row = Array.from({ length: J }, (_, j) => D[v * J + j]);
    if (!row.some((x) => x < Infinity)) { fallback++; row = bones.map((b) => Math.min(...b.segments.map(([a, c]) => distSeg(p, a, c)))); }
    const dmin = Math.min(...row), m = new Map();
    row.forEach((dj, j) => { let w = Math.max(0, 1 - (dj - dmin) / blend); w = w ** falloff; if (w > 1e-4) m.set(j, w); });
    return m;
  });
  const smooth = opts.smooth ?? 0;
  if (smooth > 0) {
    const q = size * 1e-6, keyOf = new Map(), wid = new Int32Array(nv), nb = [];
    for (let v = 0; v < nv; v++) { const k = Math.round(P(v, 0) / q) + ',' + Math.round(P(v, 1) / q) + ',' + Math.round(P(v, 2) / q); let w = keyOf.get(k); if (w === undefined) { w = keyOf.size; keyOf.set(k, w); nb.push(new Set()); } wid[v] = w; }
    for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const a = wid[I[t * 3 + k]], b = wid[I[t * 3 + (k + 1) % 3]]; if (a !== b) { nb[a].add(b); nb[b].add(a); } }
    const nw = nb.length, members = Array.from({ length: nw }, () => []);
    for (let v = 0; v < nv; v++) members[wid[v]].push(v);
    let cur = members.map((vs) => { const m = new Map(); for (const v of vs) for (const [j, w] of W[v]) m.set(j, (m.get(j) || 0) + w / vs.length); return m; });
    for (let it = 0; it < smooth; it++) {
      cur = cur.map((m, a) => {
        const out = new Map(), k = nb[a].size;
        for (const [j, w] of m) out.set(j, w * 0.5);
        for (const b of nb[a]) for (const [j, w] of cur[b]) out.set(j, (out.get(j) || 0) + (0.5 * w) / k);
        return out;
      });
    }
    for (let v = 0; v < nv; v++) W[v] = cur[wid[v]];
  }
  const joints = new Float32Array(nv * 4), weights = new Float32Array(nv * 4);
  for (let v = 0; v < nv; v++) {
    const list = [...W[v]].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = list.reduce((s, x) => s + x[1], 0) || 1;
    if (!list.length) { joints[v * 4] = bones[0].joint; weights[v * 4] = 1; continue; }
    list.forEach(([j, w], k) => { joints[v * 4 + k] = bones[j].joint; weights[v * 4 + k] = w / sum; });
  }
  return { joints, weights, stats: { voxel: +h.toFixed(4), grid: n, solid: solidCount, thin, bones: J, fallback, ms: Date.now() - t0 } };
}
