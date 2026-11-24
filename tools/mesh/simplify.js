// QEM mesh simplification (Garland and Heckbert 1997) with attribute quadrics (Hoppe 1999) and topology-aware edge
// collapses (the vertex classes of meshoptimizer): every collapse moves a vertex onto a neighbor (endpoint collapse), so
// the simplified mesh keeps exact original vertices with all their attributes (normals, uvs, colors, tangents, joints and
// weights), UV and hard-normal seams stay closed (both sides of a seam collapse together, only along the seam), open
// borders move only along themselves (or stay: lockBorder), and corners where three or more attribute charts meet stay.
// Each result carries its geometric error in mesh units, measured against the original surface (measureError).
// Pure functions on mesh data ({ vertices, indices, stride, attributes, bounds }), usable in workers.

const MANIFOLD = 0, BORDER = 1, SEAM = 2, LOCKED = 3;
// edge (k0 -> k1) appears twice in the triangle list (once per side): evaluate it once
const HAS_OPPOSITE = [[1, 1, 1, 1], [1, 0, 1, 0], [1, 1, 1, 1], [1, 0, 1, 0]];
const Q = 11; // quadric: a00 a11 a22 a10 a20 a21 b0 b1 b2 c w

/**
 * Simplifies a mesh. opts: ratio (fraction of triangles to keep, default 0.5) or triangles (target count), error (largest
 * geometric error allowed, in mesh units: stops before exceeding it), lockBorder (open borders never move), weights
 * ({ normal, uv, color }: how much attribute changes cost against geometry), measure (false: skip the measurement). Returns
 * mesh data plus `error` (what levels of detail switch by), `geometricError` (measured distance to the original surface),
 * `quadricError` and `attributeError` (the simplifier's own estimates: geometry, and geometry plus attributes).
 */
export function simplify(data, opts = {}) {
  const s = new Simplifier(data, opts);
  const target = opts.triangles ?? Math.floor(s.triangleCount * (opts.ratio ?? 0.5));
  s.run(target, opts.error ?? Infinity);
  const out = s.output();
  out.error = levelError(out, opts.measure === false ? out.quadricError : measureError(data, out));
  return out;
}

/**
 * A nested chain of simplified levels from one run (each level continues from the previous one): targets are
 * [{ triangles | ratio | error }]. Stops early when a level cannot remove at least `minReduction` (default 0.25) of the
 * previous level's triangles. Each level: mesh data with `error` measured against the original.
 */
export function simplifyChain(data, targets, opts = {}) {
  const s = new Simplifier(data, opts), out = [], total = s.triangleCount, minReduction = opts.minReduction ?? 0.25;
  const gridA = opts.measure === false ? null : new TriangleGrid(data);
  let prev = total;
  for (const t of targets) {
    const goal = t.triangles ?? (t.ratio !== undefined ? Math.floor(total * t.ratio) : 0);
    s.run(goal, t.error ?? opts.error ?? Infinity);
    if (s.triangleCount > prev * (1 - minReduction) || s.triangleCount < 1) break;
    const level = s.output();
    level.error = levelError(level, opts.measure === false ? level.quadricError : measureError(data, level, { gridA }));
    out.push(level);
    prev = s.triangleCount;
  }
  return out;
}

// the error a level is switched by: its measured distance from the original surface, or a tenth of its attribute error
// (normals, uvs and colors in the quadric, in distance units) when that is larger, so levels whose shading drifts (hard
// surfaces whose rounded edges went sharp) wait until they are smaller on screen
const levelError = (l, geo) => { l.geometricError = geo; return Math.max(geo, 0.1 * l.attributeError); };

class Simplifier {
  constructor(data, { lockBorder = false, weights = {} } = {}) {
    const S = data.stride || 12, src = data.vertices, n = src.length / S;
    this.data = data; this.S = S;
    // 1. weld vertices whose every float is identical (generators often duplicate them), then group by position
    // positions are the same when they round to the same point of a grid 1e-6 of the mesh size (generators leave
    // 1e-16 differences and signed zeros at poles and seams); other attributes must match exactly (signed zeros aside)
    const b = boundsOf(src, S, n);
    const scale = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) || 1;
    const qp = new Int32Array(n * 3), eps = scale * 1e-6;
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) qp[i * 3 + k] = Math.round((src[i * S + k] - b.min[k]) / eps) | 0;
    const posOf = hashGroups(n, (i) => hashWords(qp, i * 3, 3), (a, c) => sameWords(qp, a * 3, c * 3, 3));
    const bits = new Uint32Array(src.length);
    for (let k = 0; k < src.length; k++) bits[k] = src[k] === 0 ? 0 : floatBits(src[k]);
    for (let i = 0; i < n; i++) bits[i * S] = posOf[i]; // the attribute key starts with the position's group
    const canon = hashGroups(n, (i) => hashWords(bits, i * S, S) ^ hashWords(bits, i * S + 3, S - 3), (a, c) => bits[a * S] === bits[c * S] && sameWords(bits, a * S + 3, c * S + 3, S - 3));
    const I = new Uint32Array(data.indices.length);
    for (let k = 0; k < I.length; k++) I[k] = canon[data.indices[k]];
    // positions normalized to the unit cube (attribute weights and error limits are scale-free)
    const P = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) P[i * 3 + k] = (src[i * S + k] - b.min[k]) / scale;
    this.scale = scale; this.P = P; this.I = I; this.n = n; this.pos = posOf;
    // wedges: the referenced vertices sharing one position, as a ring
    const used = new Uint8Array(n); for (const v of I) used[v] = 1;
    const wedge = new Int32Array(n).fill(-1), last = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) if (used[i]) {
      const p = posOf[i];
      if (last[p] < 0) { wedge[i] = i; last[p] = i; } else { wedge[i] = wedge[last[p]]; wedge[last[p]] = i; last[p] = i; }
    }
    this.wedge = wedge; this.used = used;
    this.triangleCount = this.removeDegenerate();
    this.classify(lockBorder);
    // attributes in the quadrics: normal (3), uv (2), color (4), each scaled by its weight
    const wn = weights.normal ?? 0.5, wu = weights.uv ?? 0.05, wc = weights.color ?? 0.25;
    const attrs = [];
    if (wn > 0) for (let k = 0; k < 3; k++) attrs.push([3 + k, wn]);
    if (wu > 0) for (let k = 0; k < 2; k++) attrs.push([6 + k, wu]);
    if (wc > 0) for (let k = 0; k < 4; k++) attrs.push([8 + k, wc]);
    this.attrs = attrs; this.A = attrs.length;
    this.fillQuadrics();
    this.maxGeo = 0; this.maxCost = 0;
  }

  /** Vertex classes from the open edges in attribute space (render vertices) and in position space. */
  classify(lockBorder) {
    const { n, I, wedge, pos } = this;
    const adj = this.adjacency();
    const openOut = new Int32Array(n).fill(-1), openIn = new Int32Array(n).fill(-1);
    for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = I[t + e], c = I[t + (e + 1) % 3];
      if (hasEdge(adj, I, c, a)) continue; // the opposite half-edge exists: not open
      openOut[a] = openOut[a] === -1 ? c : a; // a itself marks "more than one"
      openIn[c] = openIn[c] === -1 ? a : c;
    }
    const kind = new Uint8Array(n).fill(LOCKED), loop = new Int32Array(n).fill(-1), loopback = new Int32Array(n).fill(-1);
    const seen = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!this.used[i] || seen[i]) continue;
      let k = LOCKED;
      if (wedge[i] === i) {
        const oi = openIn[i], oo = openOut[i];
        if (oi === -1 && oo === -1) k = MANIFOLD;
        else if (oi !== -1 && oo !== -1 && oi !== i && oo !== i) k = lockBorder ? LOCKED : BORDER;
      } else if (wedge[wedge[i]] === i) {
        const w = wedge[i], oiv = openIn[i], oov = openOut[i], oiw = openIn[w], oow = openOut[w];
        // a seam: each wedge has one open edge in and one out, and the two sides run between the same positions
        if (oiv >= 0 && oiv !== i && oov >= 0 && oov !== i && oiw >= 0 && oiw !== w && oow >= 0 && oow !== w &&
          pos[oiv] === pos[oow] && pos[oov] === pos[oiw] && pos[oiv] !== pos[oov]) k = SEAM;
      }
      let v = i; do { kind[v] = k; seen[v] = 1; v = wedge[v]; } while (v !== i);
    }
    for (let i = 0; i < n; i++) if (kind[i] === BORDER || kind[i] === SEAM) { loop[i] = openOut[i]; loopback[i] = openIn[i]; }
    this.kind = kind; this.loop = loop; this.loopback = loopback;
  }

  /** Triangles around each vertex: { off, list } (CSR). */
  adjacency() {
    const { n, I } = this, count = new Uint32Array(n + 1);
    for (let k = 0; k < I.length; k++) count[I[k] + 1]++;
    for (let i = 0; i < n; i++) count[i + 1] += count[i];
    const list = new Uint32Array(I.length), fill = count.slice(0, n);
    for (let k = 0; k < I.length; k++) list[fill[I[k]]++] = (k / 3) | 0;
    return { off: count, list };
  }

  /** Plane quadrics per position (area weighted), edge quadrics on borders and seams, attribute quadrics per vertex. */
  fillQuadrics() {
    const { n, I, P, pos, kind, loop, A, attrs, S } = this, src = this.data.vertices;
    const QP = new Float64Array(n * Q), QA = new Float64Array(n * Q), G = new Float64Array(n * A * 4);
    for (let t = 0; t < I.length; t += 3) {
      const i0 = I[t], i1 = I[t + 1], i2 = I[t + 2];
      const ax = P[i0 * 3], ay = P[i0 * 3 + 1], az = P[i0 * 3 + 2];
      const e1x = P[i1 * 3] - ax, e1y = P[i1 * 3 + 1] - ay, e1z = P[i1 * 3 + 2] - az;
      const e2x = P[i2 * 3] - ax, e2y = P[i2 * 3 + 1] - ay, e2z = P[i2 * 3 + 2] - az;
      let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz); if (len < 1e-30) continue;
      const area = len * 0.5; nx /= len; ny /= len; nz /= len;
      const d = -(nx * ax + ny * ay + nz * az);
      for (const v of [i0, i1, i2]) addPlane(QP, pos[v] * Q, nx, ny, nz, d, area);
      // edges on borders and seams: a plane through the edge, perpendicular to the face, weighted by its length
      for (let e = 0; e < 3; e++) {
        const a = I[t + e], c = I[t + (e + 1) % 3];
        if ((kind[a] !== BORDER && kind[a] !== SEAM) || loop[a] !== c) continue;
        if (HAS_OPPOSITE[kind[a]][kind[c]] && kind[a] === SEAM && pos[c] > pos[a]) continue; // seams: once per edge
        const ex = P[c * 3] - P[a * 3], ey = P[c * 3 + 1] - P[a * 3 + 1], ez = P[c * 3 + 2] - P[a * 3 + 2], el = Math.hypot(ex, ey, ez);
        if (el < 1e-30) continue;
        let px = ey * nz - ez * ny, py = ez * nx - ex * nz, pz = ex * ny - ey * nx; const pl = Math.hypot(px, py, pz) || 1;
        px /= pl; py /= pl; pz /= pl;
        const pd = -(px * P[a * 3] + py * P[a * 3 + 1] + pz * P[a * 3 + 2]), w = el * (kind[a] === BORDER ? 10 : 1);
        addPlane(QP, pos[a] * Q, px, py, pz, pd, w); addPlane(QP, pos[c] * Q, px, py, pz, pd, w);
      }
      if (!A) continue;
      // attribute gradients over the triangle (a(p) = g.p + gw), Hoppe's quadric in the factored form of meshoptimizer
      const d00 = e1x * e1x + e1y * e1y + e1z * e1z, d01 = e1x * e2x + e1y * e2y + e1z * e2z, d11 = e2x * e2x + e2y * e2y + e2z * e2z;
      const den = d00 * d11 - d01 * d01; if (Math.abs(den) < 1e-40) continue;
      const r = 1 / den;
      const gx1 = (d11 * e1x - d01 * e2x) * r, gx2 = (d00 * e2x - d01 * e1x) * r;
      const gy1 = (d11 * e1y - d01 * e2y) * r, gy2 = (d00 * e2y - d01 * e1y) * r;
      const gz1 = (d11 * e1z - d01 * e2z) * r, gz2 = (d00 * e2z - d01 * e1z) * r;
      const w = area;
      const q = new Float64Array(Q), g = new Float64Array(A * 4);
      for (let k = 0; k < A; k++) {
        const [c, wt] = attrs[k], a0 = src[i0 * S + c] * wt, a1 = src[i1 * S + c] * wt, a2 = src[i2 * S + c] * wt;
        const gx = gx1 * (a1 - a0) + gx2 * (a2 - a0), gy = gy1 * (a1 - a0) + gy2 * (a2 - a0), gz = gz1 * (a1 - a0) + gz2 * (a2 - a0);
        const gw = a0 - (ax * gx + ay * gy + az * gz);
        q[0] += w * gx * gx; q[1] += w * gy * gy; q[2] += w * gz * gz; q[3] += w * gy * gx; q[4] += w * gz * gx; q[5] += w * gz * gy;
        q[6] += w * gx * gw; q[7] += w * gy * gw; q[8] += w * gz * gw; q[9] += w * gw * gw;
        g[k * 4] = w * gx; g[k * 4 + 1] = w * gy; g[k * 4 + 2] = w * gz; g[k * 4 + 3] = w * gw;
      }
      q[10] = w;
      for (const v of [i0, i1, i2]) {
        for (let j = 0; j < Q; j++) QA[v * Q + j] += q[j];
        for (let j = 0; j < A * 4; j++) G[v * A * 4 + j] += g[j];
      }
    }
    this.QP = QP; this.QA = QA; this.G = G;
  }

  /** Error of moving vertex v (and its position's quadric) to vertex t: geometric part, total cost. */
  cost(v, t) {
    const { P, QP, pos } = this, x = P[t * 3], y = P[t * 3 + 1], z = P[t * 3 + 2];
    const qo = pos[v] * Q, w = QP[qo + 10];
    const geo = w > 0 ? Math.abs(evalQ(QP, qo, x, y, z)) / w : 0;
    let attr = this.attrCost(v, t, x, y, z);
    if (this.kind[v] === SEAM) { const s0 = this.wedge[v], s1 = this.loop[v] === t ? this.loopback[s0] : this.loop[s0]; attr += this.attrCost(s0, s1, x, y, z); }
    return [geo, geo + attr];
  }
  attrCost(v, t, x, y, z) {
    const { A } = this; if (!A) return 0;
    const { QA, G, attrs, S } = this, src = this.data.vertices, qo = v * Q, w = QA[qo + 10];
    if (!(w > 0)) return 0;
    let r = evalQ(QA, qo, x, y, z);
    for (let k = 0; k < A; k++) {
      const a = src[t * S + attrs[k][0]] * attrs[k][1], go = (v * A + k) * 4;
      r += a * a * w - 2 * a * (G[go] * x + G[go + 1] * y + G[go + 2] * z + G[go + 3]);
    }
    return Math.abs(r) / w;
  }

  /** Whether v -> t is a legal collapse for the classes of both ends; returns the seam partner target or -1. */
  allowed(v, t) {
    const kv = this.kind[v], kt = this.kind[t];
    if (kv === LOCKED) return false;
    if (kv === MANIFOLD) return true;
    if (this.loop[v] !== t && this.loopback[v] !== t) return false; // borders and seams move only along themselves
    if (kv === BORDER) return kt === BORDER || kt === LOCKED;
    if (kt !== SEAM && kt !== LOCKED) return false;
    const s0 = this.wedge[v], s1 = this.loop[v] === t ? this.loopback[s0] : this.loop[s0];
    return s1 >= 0 && this.pos[s1] === this.pos[t];
  }

  /** Collapses edges, cheapest first, until `target` triangles remain or the next collapse would exceed `maxError`. */
  run(target, maxError) {
    const limit = maxError === Infinity ? Infinity : (maxError / this.scale) ** 2;
    let guard = 0;
    while (this.triangleCount > target && guard++ < 200) {
      const adj = this.adjacency();
      const cand = this.candidates(adj);
      if (!cand.count) break;
      const removed = this.collapse(adj, cand, this.triangleCount - target, limit);
      if (!removed) break;
      this.triangleCount = this.removeDegenerate();
    }
  }

  candidates(adj) {
    const { I, kind, pos } = this, m = I.length;
    const from = new Int32Array(m), to = new Int32Array(m), geo = new Float64Array(m), cost = new Float32Array(m);
    let count = 0;
    for (let t = 0; t < m; t += 3) for (let e = 0; e < 3; e++) {
      const a = I[t + e], b = I[t + (e + 1) % 3], ka = kind[a], kb = kind[b];
      if (HAS_OPPOSITE[ka][kb] && pos[b] > pos[a]) continue; // the other side lists it
      const okA = this.allowed(a, b), okB = this.allowed(b, a);
      if (!okA && !okB) continue;
      const ca = okA ? this.cost(a, b) : null, cb = okB ? this.cost(b, a) : null;
      const useA = ca && (!cb || ca[1] <= cb[1]), c = useA ? ca : cb;
      from[count] = useA ? a : b; to[count] = useA ? b : a; geo[count] = c[0]; cost[count] = c[1]; count++;
    }
    return { from, to, geo, cost, count };
  }

  /** One pass: collapses in cost order, each touching vertices no other collapse of the pass touched. */
  collapse(adj, cand, goal, limit) {
    const { n, I, pos, wedge, kind } = this;
    const order = sortByKey(cand.cost, cand.count);
    const touched = new Uint8Array(n), remap = new Int32Array(n);
    for (let i = 0; i < n; i++) remap[i] = i;
    // at most this much error per pass, so cheap collapses that appear after this pass are not skipped for costly ones now
    const half = Math.min(cand.count - 1, Math.max(0, (goal >> 1))), passLimit = cand.cost[order[half]] * 1.5 + 1e-12;
    let removed = 0;
    for (let oi = 0; oi < cand.count && removed < goal; oi++) {
      const c = order[oi], v = cand.from[c], t = cand.to[c];
      if (cand.geo[c] > limit) continue;
      if (cand.cost[c] > passLimit && removed > goal / 10) break;
      if (touched[pos[v]] || touched[pos[t]]) continue;
      if (this.flips(adj, v, t)) continue;
      // apply: every wedge of v's position goes to the matching wedge of t
      if (kind[v] === SEAM) { const s0 = wedge[v], s1 = this.loop[v] === t ? this.loopback[s0] : this.loop[s0]; remap[v] = t; remap[s0] = s1; this.merge(s0, s1); }
      else remap[v] = t;
      this.merge(v, t, true);
      this.maxGeo = Math.max(this.maxGeo, cand.geo[c]); this.maxCost = Math.max(this.maxCost, cand.cost[c]);
      // lock the one-ring: its triangles were checked against v's old position
      let w = v; do {
        for (let k = adj.off[w]; k < adj.off[w + 1]; k++) { const tri = adj.list[k] * 3; touched[pos[I[tri]]] = touched[pos[I[tri + 1]]] = touched[pos[I[tri + 2]]] = 1; }
        w = wedge[w];
      } while (w !== v);
      touched[pos[v]] = touched[pos[t]] = 1;
      removed += kind[v] === BORDER ? 1 : 2;
    }
    if (!removed) return 0;
    for (let k = 0; k < I.length; k++) I[k] = remap[I[k]];
    // borders and seams: loops follow the collapses (a loop whose target collapsed onto the vertex itself skips it)
    for (const L of [this.loop, this.loopback]) for (let i = 0; i < n; i++) {
      const l = L[i]; if (l < 0) continue;
      const r = remap[l]; L[i] = r === i ? L[l] : r;
    }
    for (let i = 0; i < n; i++) if (remap[i] !== i) this.used[i] = 0;
    return removed;
  }
  /** Adds the quadrics of v to t (positions once). */
  merge(v, t, position) {
    const { QA, G, A, QP, pos } = this;
    for (let j = 0; j < Q; j++) QA[t * Q + j] += QA[v * Q + j];
    for (let j = 0; j < A * 4; j++) G[t * A * 4 + j] += G[v * A * 4 + j];
    if (position) for (let j = 0; j < Q; j++) QP[pos[t] * Q + j] += QP[pos[v] * Q + j];
  }

  /**
   * True when moving v's position onto t's would flip (or nearly) a triangle that survives the collapse, or change the
   * topology: the positions next to both ends must be exactly the third corners of the triangles on the edge (the link
   * condition), else the collapse pinches the surface (a fan closing on itself, a pole or tip vanishing).
   */
  flips(adj, v, t) {
    const { I, P, pos, wedge } = this, pt = pos[t], pv = pos[v], tx = P[t * 3], ty = P[t * 3 + 1], tz = P[t * 3 + 2];
    const mark = this.mark || (this.mark = new Uint32Array(this.n)), tick = (this.tick = (this.tick || 0) + 2);
    let shared = 0, common = 0;
    let w = v; do {
      for (let k = adj.off[w]; k < adj.off[w + 1]; k++) {
        const tri = adj.list[k] * 3, a = pos[I[tri]], b = pos[I[tri + 1]], c = pos[I[tri + 2]];
        if (a === pt || b === pt || c === pt) shared++;
        mark[a] = mark[b] = mark[c] = tick;
      }
      w = wedge[w];
    } while (w !== v);
    w = t; do {
      for (let k = adj.off[w]; k < adj.off[w + 1]; k++) {
        const tri = adj.list[k] * 3;
        for (let j = 0; j < 3; j++) { const p = pos[I[tri + j]]; if (p !== pt && p !== pv && mark[p] === tick) { mark[p] = tick + 1; common++; } }
      }
      w = wedge[w];
    } while (w !== t);
    if (common > shared) return true;
    w = v; do {
      for (let k = adj.off[w]; k < adj.off[w + 1]; k++) {
        const tri = adj.list[k] * 3, a = I[tri], b = I[tri + 1], c = I[tri + 2];
        if (pos[a] === pt || pos[b] === pt || pos[c] === pt) continue; // removed by the collapse
        // rotate so the moving corner is first
        const [o1, o2] = pos[a] === pos[v] ? [b, c] : pos[b] === pos[v] ? [c, a] : [a, b];
        const bx = P[o1 * 3], by = P[o1 * 3 + 1], bz = P[o1 * 3 + 2], cx = P[o2 * 3], cy = P[o2 * 3 + 1], cz = P[o2 * 3 + 2];
        const vx = P[v * 3], vy = P[v * 3 + 1], vz = P[v * 3 + 2];
        const n0 = cross(bx - vx, by - vy, bz - vz, cx - vx, cy - vy, cz - vz), n1 = cross(bx - tx, by - ty, bz - tz, cx - tx, cy - ty, cz - tz);
        const d = n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2], l1 = Math.hypot(n1[0], n1[1], n1[2]);
        if (d <= 0.25 * Math.hypot(n0[0], n0[1], n0[2]) * l1) return true; // turns more than ~75 degrees
        // the new face must agree with the shading normals of its corners about as well as the face did before (within 30
        // degrees, or no worse than before where it was already further off): else the corners' normals shade the face with
        // a gradient it never had (a bevel collapsed into a flat face darkens it across), or as if seen from behind
        const src = this.data.vertices, S = this.S, l0 = Math.hypot(n0[0], n0[1], n0[2]);
        const agree = (q, n, l) => (src[q * S + 3] * n[0] + src[q * S + 4] * n[1] + src[q * S + 5] * n[2]) / l;
        const before = Math.min(agree(v, n0, l0), agree(o1, n0, l0), agree(o2, n0, l0));
        if (Math.min(agree(t, n1, l1), agree(o1, n1, l1), agree(o2, n1, l1)) < Math.min(before, 0.866) - 1e-3) return true;
      }
      w = wedge[w];
    } while (w !== v);
    return false;
  }

  /** Drops triangles with two corners at one position; returns the triangle count. */
  removeDegenerate() {
    const { I, pos } = this; let o = 0;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2];
      if (pos[a] === pos[b] || pos[b] === pos[c] || pos[a] === pos[c]) continue;
      I[o++] = a; I[o++] = b; I[o++] = c;
    }
    this.I = I.subarray(0, o);
    return o / 3;
  }

  /** Compact mesh data of the current state: original vertex rows of the vertices still in use. */
  output() {
    const { I, S, n } = this, src = this.data.vertices, map = new Int32Array(n).fill(-1);
    let count = 0;
    const indices = new Uint32Array(I.length);
    for (let k = 0; k < I.length; k++) { const v = I[k]; if (map[v] < 0) map[v] = count++; indices[k] = map[v]; }
    const vertices = new Float32Array(count * S);
    for (let i = 0; i < n; i++) if (map[i] >= 0) vertices.set(src.subarray(i * S, i * S + S), map[i] * S);
    return { vertices, indices, triangles: indices.length / 3, stride: this.data.stride, attributes: this.data.attributes, bounds: this.data.bounds,
      quadricError: Math.sqrt(this.maxGeo) * this.scale, attributeError: Math.sqrt(this.maxCost) * this.scale };
  }
}

/**
 * Two-sided geometric distance between two versions of a surface (Hausdorff, sampled): the largest distance from points
 * of `a` (vertices, triangle centers) to the surface of `b` and from points of `b` (edge midpoints, centers) to `a`.
 * `samples` caps the points per side (default 20000).
 */
export function measureError(a, b, { samples = 20000, gridA } = {}) {
  if (!b.indices.length) return Infinity;
  const ga = gridA || new TriangleGrid(a), gb = new TriangleGrid(b);
  return Math.max(oneSided(a, gb, samples, false), oneSided(b, ga, samples, true));
}
function oneSided(m, grid, samples, mid) {
  const S = m.stride || 12, v = m.vertices, I = m.indices, T = I.length / 3, nv = v.length / S;
  let worst = 0;
  if (!mid) { const step = Math.max(1, Math.ceil(nv / samples)); for (let i = 0; i < nv; i += step) worst = Math.max(worst, grid.distance(v[i * S], v[i * S + 1], v[i * S + 2], worst)); }
  const step = Math.max(1, Math.ceil(T / samples));
  for (let t = 0; t < T; t += step) {
    const a = I[t * 3] * S, b = I[t * 3 + 1] * S, c = I[t * 3 + 2] * S;
    worst = Math.max(worst, grid.distance((v[a] + v[b] + v[c]) / 3, (v[a + 1] + v[b + 1] + v[c + 1]) / 3, (v[a + 2] + v[b + 2] + v[c + 2]) / 3, worst));
    if (mid) worst = Math.max(worst, grid.distance((v[a] + v[b]) / 2, (v[a + 1] + v[b + 1]) / 2, (v[a + 2] + v[b + 2]) / 2, worst));
  }
  return worst;
}

/** Uniform grid of triangles for nearest-surface distance queries. */
export class TriangleGrid {
  constructor(m) {
    const S = m.stride || 12, v = m.vertices, I = m.indices, T = I.length / 3;
    const b = boundsOf(v, S, v.length / S);
    const ext = [0, 1, 2].map((k) => b.max[k] - b.min[k]), big = Math.max(...ext) || 1;
    // about two triangles per cell on average, at most 64 cells per side
    const area = Math.max(1e-12, ext[0] * ext[1] + ext[1] * ext[2] + ext[0] * ext[2]);
    let cell = Math.max(big / 64, Math.sqrt(area / Math.max(1, T)) * 1.5);
    const dims = ext.map((e) => Math.max(1, Math.min(64, Math.ceil(e / cell + 1e-9))));
    const count = new Uint32Array(dims[0] * dims[1] * dims[2] + 1), tris = [];
    const cellOf = (x, k) => Math.min(dims[k] - 1, Math.max(0, Math.floor((x - b.min[k]) / cell)));
    for (let pass = 0; pass < 2; pass++) {
      const fill = pass ? count.slice() : null, list = pass ? new Uint32Array(count[count.length - 1]) : null;
      for (let t = 0; t < T; t++) {
        const lo = [0, 1, 2].map((k) => Math.min(v[I[t * 3] * S + k], v[I[t * 3 + 1] * S + k], v[I[t * 3 + 2] * S + k]));
        const hi = [0, 1, 2].map((k) => Math.max(v[I[t * 3] * S + k], v[I[t * 3 + 1] * S + k], v[I[t * 3 + 2] * S + k]));
        for (let z = cellOf(lo[2], 2); z <= cellOf(hi[2], 2); z++) for (let y = cellOf(lo[1], 1); y <= cellOf(hi[1], 1); y++) for (let x = cellOf(lo[0], 0); x <= cellOf(hi[0], 0); x++) {
          const c = (z * dims[1] + y) * dims[0] + x;
          if (pass) list[fill[c]++] = t; else count[c + 1]++;
        }
      }
      if (!pass) for (let c = 0; c < count.length - 1; c++) count[c + 1] += count[c];
      else tris.push(list);
    }
    Object.assign(this, { S, v, I, min: b.min, cell, dims, off: count, list: tris[0], stamp: new Uint32Array(T), tick: 0 });
  }
  /** Distance from (x, y, z) to the nearest triangle; stops early once it is known to be below `enough`. */
  distance(x, y, z, enough = 0) {
    const { cell, dims, min, off, list, S, v, I, stamp } = this;
    const cx = Math.floor((x - min[0]) / cell), cy = Math.floor((y - min[1]) / cell), cz = Math.floor((z - min[2]) / cell);
    let best = Infinity; const tick = ++this.tick;
    const maxR = Math.max(dims[0], dims[1], dims[2]) + Math.max(Math.abs(cx), Math.abs(cy), Math.abs(cz)) + 1;
    for (let r = 0; r <= maxR; r++) {
      // nearest possible point of ring r is (r - 1) cells away
      if (best !== Infinity && r > 1 && ((r - 1) * cell) ** 2 > best) break;
      for (let zz = cz - r; zz <= cz + r; zz++) {
        if (zz < 0 || zz >= dims[2]) continue;
        for (let yy = cy - r; yy <= cy + r; yy++) {
          if (yy < 0 || yy >= dims[1]) continue;
          const edge = zz === cz - r || zz === cz + r || yy === cy - r || yy === cy + r;
          for (let xx = cx - r; xx <= cx + r; xx += edge ? 1 : 2 * r || 1) {
            if (xx < 0 || xx >= dims[0]) continue;
            const c = (zz * dims[1] + yy) * dims[0] + xx;
            for (let k = off[c]; k < off[c + 1]; k++) {
              const t = list[k]; if (stamp[t] === tick) continue; stamp[t] = tick;
              const d = pointTriangle(x, y, z, v, I[t * 3] * S, I[t * 3 + 1] * S, I[t * 3 + 2] * S);
              if (d < best) best = d;
            }
          }
        }
      }
      if (best <= enough * enough) break;
    }
    return Math.sqrt(best);
  }
}
// squared distance from p to triangle (a, b, c) (Ericson, Real-Time Collision Detection 5.1.5)
function pointTriangle(px, py, pz, v, a, b, c) {
  const ax = v[a], ay = v[a + 1], az = v[a + 2];
  const abx = v[b] - ax, aby = v[b + 1] - ay, abz = v[b + 2] - az, acx = v[c] - ax, acy = v[c + 1] - ay, acz = v[c + 2] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let qx, qy, qz;
  if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; }
  else {
    const bpx = px - v[b], bpy = py - v[b + 1], bpz = pz - v[b + 2];
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = px - v[c], cpy = py - v[c + 1], cpz = pz - v[c + 2];
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) { qx = v[b]; qy = v[b + 1]; qz = v[b + 2]; }
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) { const s = d1 / (d1 - d3); qx = ax + s * abx; qy = ay + s * aby; qz = az + s * abz; }
    else if (d6 >= 0 && d5 <= d6) { qx = v[c]; qy = v[c + 1]; qz = v[c + 2]; }
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) { const s = d2 / (d2 - d6); qx = ax + s * acx; qy = ay + s * acy; qz = az + s * acz; }
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const s = (d4 - d3) / ((d4 - d3) + (d5 - d6)); qx = v[b] + s * (v[c] - v[b]); qy = v[b + 1] + s * (v[c + 1] - v[b + 1]); qz = v[b + 2] + s * (v[c + 2] - v[b + 2]); }
    else { const den = 1 / (va + vb + vc), s = vb * den, w = vc * den; qx = ax + abx * s + acx * w; qy = ay + aby * s + acy * w; qz = az + abz * s + acz * w; }
  }
  return (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
}

function addPlane(q, o, a, b, c, d, w) {
  q[o] += w * a * a; q[o + 1] += w * b * b; q[o + 2] += w * c * c; q[o + 3] += w * b * a; q[o + 4] += w * c * a; q[o + 5] += w * c * b;
  q[o + 6] += w * a * d; q[o + 7] += w * b * d; q[o + 8] += w * c * d; q[o + 9] += w * d * d; q[o + 10] += w;
}
function evalQ(q, o, x, y, z) {
  return q[o] * x * x + q[o + 1] * y * y + q[o + 2] * z * z + 2 * (q[o + 3] * x * y + q[o + 4] * x * z + q[o + 5] * y * z)
    + 2 * (q[o + 6] * x + q[o + 7] * y + q[o + 8] * z) + q[o + 9];
}
function cross(ax, ay, az, bx, by, bz) { return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]; }
function hasEdge(adj, I, a, b) {
  for (let k = adj.off[a]; k < adj.off[a + 1]; k++) {
    const t = adj.list[k] * 3;
    if ((I[t] === a && I[t + 1] === b) || (I[t + 1] === a && I[t + 2] === b) || (I[t + 2] === a && I[t] === b)) return true;
  }
  return false;
}
function boundsOf(v, S, n) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const x = v[i * S + k]; if (x < min[k]) min[k] = x; if (x > max[k]) max[k] = x; }
  return { min, max };
}
const F32 = new Float32Array(1), U32 = new Uint32Array(F32.buffer);
function floatBits(x) { F32[0] = x; return U32[0]; }
function hashWords(bits, o, len) { let h = 2166136261; for (let k = 0; k < len; k++) { h ^= bits[o + k]; h = Math.imul(h, 16777619); } return h >>> 0; }
function sameWords(bits, a, b, len) { for (let k = 0; k < len; k++) if (bits[a + k] !== bits[b + k]) return false; return true; }
/** First index of the group each of n items belongs to (open-addressing hash table). */
function hashGroups(n, hash, same) {
  const size = 1 << Math.ceil(Math.log2(n * 2 + 2)), table = new Int32Array(size).fill(-1), out = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let h = hash(i) & (size - 1);
    for (;;) {
      const j = table[h];
      if (j < 0) { table[h] = i; out[i] = i; break; }
      if (same(i, j)) { out[i] = j; break; }
      h = (h + 1) & (size - 1);
    }
  }
  return out;
}
/** Indices 0..count-1 sorted by key (non-negative floats): 11-bit radix on the float's top bits, then exact within buckets. */
function sortByKey(keys, count) {
  const bits = new Uint32Array(keys.buffer, keys.byteOffset, count), hist = new Uint32Array(2049), order = new Uint32Array(count);
  const bucket = (i) => Math.min(2047, bits[i] >>> 20);
  for (let i = 0; i < count; i++) hist[bucket(i) + 1]++;
  for (let b = 0; b < 2048; b++) hist[b + 1] += hist[b];
  const fill = hist.slice();
  for (let i = 0; i < count; i++) order[fill[bucket(i)]++] = i;
  return order;
}
