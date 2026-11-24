const MANIFOLD = 0, BORDER = 1, SEAM = 2, LOCKED = 3;
const HAS_OPPOSITE = [[1, 1, 1, 1], [1, 0, 1, 0], [1, 1, 1, 1], [1, 0, 1, 0]];
const Q = 11;

export function simplify(data, opts = {}) {
  const s = new Simplifier(data, opts);
  const target = opts.triangles ?? Math.floor(s.triangleCount * (opts.ratio ?? 0.5));
  s.run(target, opts.error ?? Infinity);
  const out = s.output();
  out.error = levelError(out, opts.measure === false ? out.quadricError : measureError(data, out));
  return out;
}

export function simplifyChain(data, targets, opts = {}) {
  const s = new Simplifier(data, opts), out = [], total = s.triangleCount, minReduction = opts.minReduction ?? 0.25;
  const gridA = opts.measure === false ? null : new TriangleGrid(data), radius = data.bounds?.radius || 1;
  let prev = total, relaxed = null, last = data, lastError = 0;
  for (const t of targets) {
    const byError = t.triangles === undefined && t.ratio === undefined && t.error !== undefined;
    const goal = t.triangles ?? (t.ratio !== undefined ? Math.floor(total * t.ratio) : 0), maxErr = t.error ?? opts.error ?? Infinity;
    const enough = (n) => n <= prev * (1 - minReduction) && n >= 1;
    let level = null;
    if (!relaxed) {
      s.totalLimit = byError;
      s.run(goal, maxErr);
      if (enough(s.triangleCount)) level = s.output();
      else if (opts.relax !== false && !opts.lockBorder && maxErr >= radius * (opts.relaxFrom ?? 1 / 256)) {
        const cur = s.output(), probe = new Simplifier(cur, opts);
        probe.run(Math.floor(prev * (1 - minReduction)), Infinity);
        if (!enough(probe.triangleCount)) relaxed = new Relaxed(cur);
      }
    }
    if (relaxed) {
      relaxed.dropSmall(maxErr * 2, Math.max(lastError, radius * 0.004) * 2);
      relaxed.s.run(goal, maxErr);
      if (enough(relaxed.s.triangleCount)) level = relaxed.output();
    }
    if (!level) { if (byError) continue; break; }
    level.error = Math.max(lastError, levelError(level, opts.measure === false ? level.quadricError : measureError(data, level, { gridA })));
    out.push(level);
    prev = level.triangles; last = level; lastError = level.error;
  }
  return out;
}

const VOTE = [[1 / 3, 1 / 3, 1 / 3, 2], [0.6, 0.2, 0.2, 1], [0.2, 0.6, 0.2, 1], [0.2, 0.2, 0.6, 1], [0.45, 0.45, 0.1, 0.5], [0.1, 0.45, 0.45, 0.5], [0.45, 0.1, 0.45, 0.5]];

class Relaxed {
  constructor(d) {
    const S = d.stride || 12, V = d.vertices, n = V.length / S, b = boundsOf(V, S, n);
    const q = (Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) || 1) * 1e-6, key = new Map(), of = new Int32Array(n), wedges = [];
    for (let i = 0; i < n; i++) {
      const k = `${Math.round(V[i * S] / q)},${Math.round(V[i * S + 1] / q)},${Math.round(V[i * S + 2] / q)}`;
      let id = key.get(k); if (id === undefined) { id = wedges.length; key.set(k, id); wedges.push([]); }
      of[i] = id; wedges[id].push(i);
    }
    const W = new Float32Array(wedges.length * 12);
    wedges.forEach((list, id) => {
      const o = list[0] * S, nn = [0, 0, 0];
      for (const v of list) for (let k = 0; k < 3; k++) nn[k] += V[v * S + 3 + k];
      const l = Math.hypot(nn[0], nn[1], nn[2]) || 1;
      W.set([V[o], V[o + 1], V[o + 2], nn[0] / l, nn[1] / l, nn[2] / l, V[o + 6], V[o + 7], 1, 1, 1, 0], id * 12);
    });
    const I = new Uint32Array(d.indices.length);
    for (let k = 0; k < I.length; k++) I[k] = of[d.indices[k]];
    this.d = d; this.S = S; this.wedges = wedges; this.W = W;
    this.s = new Simplifier({ vertices: W, indices: I, stride: 12, attributes: [] }, { weights: { normal: 0, uv: 0, color: 0 }, geometryOnly: true });
  }
  dropSmall(limit, fallback) {
    const size = Number.isFinite(limit) ? limit : fallback;
    if (!(size > 0)) return;
    const s = this.s, I = s.I, pos = s.pos, parent = new Int32Array(s.n).map((_, i) => i);
    const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    for (let t = 0; t < I.length; t += 3) { const a = find(pos[I[t]]); parent[find(pos[I[t + 1]])] = a; parent[find(pos[I[t + 2]])] = a; }
    const box = new Map(), W = this.W;
    for (let k = 0; k < I.length; k++) {
      const r = find(pos[I[k]]), v = I[k];
      let bb = box.get(r); if (!bb) box.set(r, bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
      for (let j = 0; j < 3; j++) { bb[j] = Math.min(bb[j], W[v * 12 + j]); bb[3 + j] = Math.max(bb[3 + j], W[v * 12 + j]); }
    }
    const small = new Set();
    for (const [r, bb] of box) if (Math.hypot(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]) < size && box.size - small.size > 1) small.add(r);
    if (!small.size) return;
    let o = 0;
    for (let t = 0; t < I.length; t += 3) { if (small.has(find(pos[I[t]]))) continue; I[o++] = I[t]; I[o++] = I[t + 1]; I[o++] = I[t + 2]; }
    s.I = I.subarray(0, o); s.triangleCount = o / 3;
  }
  charts() {
    if (this.chart) return this.chart;
    const { d, S, wedges } = this, V = d.vertices, I = d.indices, n = V.length / S, at = d.attributes || [];
    const uvOff = at.includes('uv2') ? 12 + (at.includes('tangent') ? 4 : 0) : 6;
    const parent = Int32Array.from({ length: n }, (_, i) => i), find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    for (let t = 0; t < I.length; t += 3) { const a = find(I[t]); parent[find(I[t + 1])] = a; parent[find(I[t + 2])] = a; }
    const sets = [6, ...(uvOff !== 6 ? [uvOff] : [])], same = (a, b) => sets.every((o) => V[a * S + o] === V[b * S + o] && V[a * S + o + 1] === V[b * S + o + 1]);
    for (const list of wedges) for (let i = 1; i < list.length; i++) for (let j = 0; j < i; j++) if (same(list[i], list[j])) parent[find(list[i])] = find(list[j]);
    const chart = new Int32Array(n), tris = new Map();
    for (let i = 0; i < n; i++) chart[i] = find(i);
    for (let t = 0; t < I.length; t += 3) { const c = chart[I[t]]; let l = tris.get(c); if (!l) tris.set(c, l = []); l.push(t); }
    this.chartTris = tris; this.uvSets = [6, ...(at.includes('uv2') ? [uvOff] : [])];
    return (this.chart = chart);
  }
  extendUv(c, p, base) {
    const { d, S } = this, V = d.vertices, I = d.indices, out = V.slice(base * S, base * S + S);
    let best = -1, bd = Infinity;
    for (const t of this.chartTris.get(c) || []) {
      const dd = pointTriangle(p[0], p[1], p[2], V, I[t] * S, I[t + 1] * S, I[t + 2] * S);
      if (dd < bd) { bd = dd; best = t; }
    }
    if (best < 0) return out;
    const a = I[best] * S, b = I[best + 1] * S, e = I[best + 2] * S, [wx, wy, wz] = barycentric(p, V, [a, b, e], false);
    for (const o of this.uvSets) for (let j = 0; j < 2; j++) out[o + j] = wx * V[a + o + j] + wy * V[b + o + j] + wz * V[e + o + j];
    return out;
  }
  vote(p, fn) {
    const { d, S } = this, V = d.vertices, I = d.indices, chart = this.charts();
    if (!this.grid) {
      this.grid = new TriangleGrid(d); this.faceN = new Float32Array(I.length);
      for (let t = 0; t < I.length; t += 3) {
        const a = I[t] * S, b = I[t + 1] * S, c = I[t + 2] * S, n = cross(V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2], V[c] - V[a], V[c + 1] - V[a + 1], V[c + 2] - V[a + 2]), l = Math.hypot(n[0], n[1], n[2]) || 1;
        this.faceN.set([n[0] / l, n[1] / l, n[2] / l], t);
      }
    }
    const N = this.faceN, accept = (t) => N[t * 3] * fn[0] + N[t * 3 + 1] * fn[1] + N[t * 3 + 2] * fn[2] > 0.5, votes = new Map();
    for (const w of VOTE) {
      const x = w[0] * p[0][0] + w[1] * p[1][0] + w[2] * p[2][0], y = w[0] * p[0][1] + w[1] * p[1][1] + w[2] * p[2][1], z = w[0] * p[0][2] + w[1] * p[1][2] + w[2] * p[2][2];
      const { triangle } = this.grid.closest(x, y, z, accept);
      if (triangle < 0) continue;
      const c = chart[I[triangle * 3]]; votes.set(c, (votes.get(c) || 0) + w[3]);
    }
    return votes.size ? votes : null;
  }
  output() {
    const { d, S, wedges, W } = this, V = d.vertices, I = this.s.I, map = new Map(), idx = [], extra = [], chart = this.charts();
    const fit = (w, fn) => V[w * S + 3] * fn[0] + V[w * S + 4] * fn[1] + V[w * S + 5] * fn[2];
    const use = (w) => { if (!map.has(w)) map.set(w, map.size); return map.get(w); };
    for (let t = 0; t < I.length; t += 3) {
      const p = [I[t], I[t + 1], I[t + 2]].map((v) => [W[v * 12], W[v * 12 + 1], W[v * 12 + 2]]);
      const fn = cross(p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2], p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]);
      const fl = Math.hypot(fn[0], fn[1], fn[2]) || 1; fn[0] /= fl; fn[1] /= fl; fn[2] /= fl;
      const score = new Map(), votes = this.vote(p, fn);
      if (votes) for (const [c, v] of votes) score.set(c, [v + 3, 0]);
      for (let k = 0; k < 3; k++) {
        const seen = new Map();
        for (const w of wedges[I[t + k]]) { const c = chart[w], f = fit(w, fn); if (!seen.has(c) || seen.get(c) < f) seen.set(c, f); }
        for (const [c, f] of seen) { const s = score.get(c) || [0, 0]; s[0]++; s[1] += f; score.set(c, s); }
      }
      let bc = -1, bs = null;
      for (const [c, s] of score) if (!bs || s[0] > bs[0] || (s[0] === bs[0] && s[1] > bs[1])) { bs = s; bc = c; }
      for (let k = 0; k < 3; k++) {
        let best = -1, bd = -Infinity, own = -1, od = -Infinity;
        for (const w of wedges[I[t + k]]) { const f = fit(w, fn); if (f > bd) { bd = f; best = w; } if (chart[w] === bc && f > od) { od = f; own = w; } }
        if (own >= 0) { idx.push(use(own)); continue; }
        extra.push(this.extendUv(bc, p[k], best));
        idx.push(-extra.length);
      }
    }
    const count = map.size + extra.length, vertices = new Float32Array(count * S);
    for (const [v, i] of map) vertices.set(V.subarray(v * S, v * S + S), i * S);
    extra.forEach((row, i) => vertices.set(row, (map.size + i) * S));
    for (let k = 0; k < idx.length; k++) if (idx[k] < 0) idx[k] = map.size - idx[k] - 1;
    return { vertices, indices: Uint32Array.from(idx), triangles: idx.length / 3, stride: d.stride, attributes: d.attributes, bounds: d.bounds,
      quadricError: Math.sqrt(this.s.maxGeo) * this.s.scale, attributeError: 0, relaxed: true };
  }
}

const levelError = (l, geo) => { l.geometricError = geo; return Math.max(geo, l.attributeError); };

class Simplifier {
  constructor(data, { lockBorder = false, weights = {}, geometryOnly = false, attributeError = Infinity, shading = null } = {}) {
    this.geometryOnly = geometryOnly;
    this.attrLimit = attributeError === Infinity ? Infinity : attributeError * attributeError;
    this.shading = shading && shading.angle > 0 ? { limit: (2 * Math.sin(shading.angle * Math.PI / 360) * (weights.normal ?? 0.5)) ** 2, size: shading.size ?? 4, mask: !!shading.mask, colors: !!shading.colors } : null;
    this.shadeL2 = Infinity;
    const S = data.stride || 12, src = data.vertices, n = src.length / S;
    this.data = data; this.S = S;
    const b = boundsOf(src, S, n);
    const scale = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) || 1;
    const qp = new Int32Array(n * 3), eps = scale * 1e-6;
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) qp[i * 3 + k] = Math.round((src[i * S + k] - b.min[k]) / eps) | 0;
    const posOf = hashGroups(n, (i) => hashWords(qp, i * 3, 3), (a, c) => sameWords(qp, a * 3, c * 3, 3));
    const bits = new Uint32Array(src.length);
    for (let k = 0; k < src.length; k++) bits[k] = src[k] === 0 ? 0 : floatBits(src[k]);
    for (let i = 0; i < n; i++) bits[i * S] = posOf[i];
    const canon = hashGroups(n, (i) => hashWords(bits, i * S, S) ^ hashWords(bits, i * S + 3, S - 3), (a, c) => bits[a * S] === bits[c * S] && sameWords(bits, a * S + 3, c * S + 3, S - 3));
    const I = new Uint32Array(data.indices.length);
    for (let k = 0; k < I.length; k++) I[k] = canon[data.indices[k]];
    const P = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) P[i * 3 + k] = (src[i * S + k] - b.min[k]) / scale;
    this.scale = scale; this.P = P; this.I = I; this.n = n; this.pos = posOf;
    const used = new Uint8Array(n); for (const v of I) used[v] = 1;
    const wedge = new Int32Array(n).fill(-1), last = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) if (used[i]) {
      const p = posOf[i];
      if (last[p] < 0) { wedge[i] = i; last[p] = i; } else { wedge[i] = wedge[last[p]]; wedge[last[p]] = i; last[p] = i; }
    }
    this.wedge = wedge; this.used = used;
    this.triangleCount = this.removeDegenerate();
    this.classify(lockBorder);
    const wn = weights.normal ?? 0.5, wu = weights.uv ?? 0.05, wc = weights.color ?? 0.25;
    const attrs = [];
    if (wn > 0) for (let k = 0; k < 3; k++) attrs.push([3 + k, wn]);
    if (wu > 0) for (let k = 0; k < 2; k++) attrs.push([6 + k, wu]);
    if (wc > 0) for (let k = 0; k < 4; k++) attrs.push([8 + k, wc]);
    this.attrs = attrs; this.A = attrs.length;
    this.fillQuadrics();
    this.maxGeo = 0; this.maxCost = 0;
    if (this.shading) {
      const sp = new Float64Array(n), cs = new Uint8Array(n), w2 = (weights.normal ?? 0.5) ** 2, I0 = this.I, { mask, colors } = this.shading;
      for (let t = 0; t < I0.length; t += 3) for (let e = 0; e < 3; e++) {
        const a = I0[t + e], b = I0[t + (e + 1) % 3];
        if (mask) {
          const d = ((src[a * S + 3] - src[b * S + 3]) ** 2 + (src[a * S + 4] - src[b * S + 4]) ** 2 + (src[a * S + 5] - src[b * S + 5]) ** 2) * w2;
          if (d > sp[posOf[a]]) sp[posOf[a]] = d; if (d > sp[posOf[b]]) sp[posOf[b]] = d;
        }
        if (colors && (src[a * S + 8] !== src[b * S + 8] || src[a * S + 9] !== src[b * S + 9] || src[a * S + 10] !== src[b * S + 10] || src[a * S + 11] !== src[b * S + 11])) cs[posOf[a]] = cs[posOf[b]] = 1;
      }
      this.spread = sp; this.colorEdge = cs;
    }
  }

  classify(lockBorder) {
    const { n, I, wedge, pos } = this;
    const adj = this.adjacency();
    const openOut = new Int32Array(n).fill(-1), openIn = new Int32Array(n).fill(-1);
    for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = I[t + e], c = I[t + (e + 1) % 3];
      if (hasEdge(adj, I, c, a)) continue;
      openOut[a] = openOut[a] === -1 ? c : a;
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
        if (oiv >= 0 && oiv !== i && oov >= 0 && oov !== i && oiw >= 0 && oiw !== w && oow >= 0 && oow !== w &&
          pos[oiv] === pos[oow] && pos[oov] === pos[oiw] && pos[oiv] !== pos[oov]) k = SEAM;
      }
      let v = i; do { kind[v] = k; seen[v] = 1; v = wedge[v]; } while (v !== i);
    }
    for (let i = 0; i < n; i++) if (kind[i] === BORDER || kind[i] === SEAM) { loop[i] = openOut[i]; loopback[i] = openIn[i]; }
    this.kind = kind; this.loop = loop; this.loopback = loopback;
  }

  adjacency() {
    const { n, I } = this, count = new Uint32Array(n + 1);
    for (let k = 0; k < I.length; k++) count[I[k] + 1]++;
    for (let i = 0; i < n; i++) count[i + 1] += count[i];
    const list = new Uint32Array(I.length), fill = count.slice(0, n);
    for (let k = 0; k < I.length; k++) list[fill[I[k]]++] = (k / 3) | 0;
    return { off: count, list };
  }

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
      for (let e = 0; e < 3; e++) {
        const a = I[t + e], c = I[t + (e + 1) % 3];
        if ((kind[a] !== BORDER && kind[a] !== SEAM) || loop[a] !== c) continue;
        if (HAS_OPPOSITE[kind[a]][kind[c]] && kind[a] === SEAM && pos[c] > pos[a]) continue;
        const ex = P[c * 3] - P[a * 3], ey = P[c * 3 + 1] - P[a * 3 + 1], ez = P[c * 3 + 2] - P[a * 3 + 2], el = Math.hypot(ex, ey, ez);
        if (el < 1e-30) continue;
        let px = ey * nz - ez * ny, py = ez * nx - ex * nz, pz = ex * ny - ey * nx; const pl = Math.hypot(px, py, pz) || 1;
        px /= pl; py /= pl; pz /= pl;
        const pd = -(px * P[a * 3] + py * P[a * 3 + 1] + pz * P[a * 3 + 2]), w = el * (kind[a] === BORDER ? 10 : 1);
        addPlane(QP, pos[a] * Q, px, py, pz, pd, w); addPlane(QP, pos[c] * Q, px, py, pz, pd, w);
      }
      if (!A) continue;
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

  cost(v, t) {
    const { P, QP, pos } = this, x = P[t * 3], y = P[t * 3 + 1], z = P[t * 3 + 2];
    const qo = pos[v] * Q, w = QP[qo + 10];
    const geo = w > 0 ? Math.abs(evalQ(QP, qo, x, y, z)) / w : 0;
    const a = this.attrCost(v, t, x, y, z);
    let attr = a[0], drift = a[1];
    if (this.kind[v] === SEAM) { const s0 = this.wedge[v], s1 = this.loop[v] === t ? this.loopback[s0] : this.loop[s0], b = this.attrCost(s0, s1, x, y, z); attr += b[0]; drift = Math.max(drift, b[1]); }
    return [geo, geo + attr, drift, (x - P[v * 3]) ** 2 + (y - P[v * 3 + 1]) ** 2 + (z - P[v * 3 + 2]) ** 2];
  }
  attrCost(v, t, x, y, z) {
    const { A } = this; if (!A) return [0, 0];
    const { QA, G, attrs, S, P } = this, src = this.data.vertices, qo = v * Q, w = QA[qo + 10];
    if (!(w > 0)) return [0, 0];
    let r = evalQ(QA, qo, x, y, z), direct = 0;
    for (let k = 0; k < A; k++) {
      const a = src[t * S + attrs[k][0]] * attrs[k][1], go = (v * A + k) * 4, dv = a - src[v * S + attrs[k][0]] * attrs[k][1];
      r += a * a * w - 2 * a * (G[go] * x + G[go + 1] * y + G[go + 2] * z + G[go + 3]);
      direct += dv * dv;
    }
    const L2 = (x - P[v * 3]) ** 2 + (y - P[v * 3 + 1]) ** 2 + (z - P[v * 3 + 2]) ** 2;
    return [Math.min(Math.abs(r) / w, direct * L2), Math.abs(r) / w];
  }

  allowed(v, t) {
    const kv = this.kind[v], kt = this.kind[t];
    if (kv === LOCKED) return false;
    if (kv === MANIFOLD) return true;
    if (this.loop[v] !== t && this.loopback[v] !== t) return false;
    if (kv === BORDER) return kt === BORDER || kt === LOCKED;
    if (kt !== SEAM && kt !== LOCKED) return false;
    const s0 = this.wedge[v], s1 = this.loop[v] === t ? this.loopback[s0] : this.loop[s0];
    return s1 >= 0 && this.pos[s1] === this.pos[t];
  }

  run(target, maxError) {
    const limit = maxError === Infinity ? Infinity : (maxError / this.scale) ** 2;
    this.shadeL2 = this.shading && maxError !== Infinity ? (this.shading.size * maxError / this.scale) ** 2 : Infinity;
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
    const from = new Int32Array(m), to = new Int32Array(m), geo = new Float64Array(m), cost = new Float32Array(m), drift = new Float64Array(m), move = new Float64Array(m);
    let count = 0, ring = null;
    if (this.shading) {
      const P = this.P; ring = new Float64Array(this.n);
      for (let t = 0; t < m; t += 3) for (let e = 0; e < 3; e++) {
        const a = I[t + e], b = I[t + (e + 1) % 3], d = (P[a * 3] - P[b * 3]) ** 2 + (P[a * 3 + 1] - P[b * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[b * 3 + 2]) ** 2;
        if (d > ring[pos[a]]) ring[pos[a]] = d; if (d > ring[pos[b]]) ring[pos[b]] = d;
      }
    }
    for (let t = 0; t < m; t += 3) for (let e = 0; e < 3; e++) {
      const a = I[t + e], b = I[t + (e + 1) % 3], ka = kind[a], kb = kind[b];
      if (HAS_OPPOSITE[ka][kb] && pos[b] > pos[a]) continue;
      const okA = this.allowed(a, b), okB = this.allowed(b, a);
      if (!okA && !okB) continue;
      const ca = okA ? this.cost(a, b) : null, cb = okB ? this.cost(b, a) : null;
      const useA = ca && (!cb || ca[1] <= cb[1]), c = useA ? ca : cb;
      from[count] = useA ? a : b; to[count] = useA ? b : a; geo[count] = c[0]; cost[count] = c[1]; drift[count] = c[2]; move[count] = ring ? Math.max(c[3], ring[pos[from[count]]]) : c[3]; count++;
    }
    return { from, to, geo, cost, drift, move, count };
  }

  collapse(adj, cand, goal, limit) {
    const { n, I, pos, wedge, kind } = this;
    const order = sortByKey(cand.cost, cand.count);
    const touched = new Uint8Array(n), remap = new Int32Array(n);
    for (let i = 0; i < n; i++) remap[i] = i;
    const half = Math.min(cand.count - 1, Math.max(0, (goal >> 1))), passLimit = cand.cost[order[half]] * 1.5 + 1e-12;
    let removed = 0;
    for (let oi = 0; oi < cand.count && removed < goal; oi++) {
      const c = order[oi], v = cand.from[c], t = cand.to[c];
      if ((this.totalLimit ? cand.cost[c] : cand.geo[c]) > limit || cand.drift[c] > this.attrLimit) continue;
      if (this.shading && cand.drift[c] > Math.max(this.shading.limit, this.spread[pos[v]]) && (cand.move[c] > this.shadeL2 || this.colorEdge[pos[v]])) continue;
      if (cand.cost[c] > passLimit && removed > goal / 10) break;
      if (touched[pos[v]] || touched[pos[t]]) continue;
      if (this.flips(adj, v, t)) continue;
      if (kind[v] === SEAM) { const s0 = wedge[v], s1 = this.loop[v] === t ? this.loopback[s0] : this.loop[s0]; remap[v] = t; remap[s0] = s1; this.merge(s0, s1); }
      else remap[v] = t;
      this.merge(v, t, true);
      this.maxGeo = Math.max(this.maxGeo, cand.geo[c]); this.maxCost = Math.max(this.maxCost, cand.cost[c]);
      let w = v; do {
        for (let k = adj.off[w]; k < adj.off[w + 1]; k++) { const tri = adj.list[k] * 3; touched[pos[I[tri]]] = touched[pos[I[tri + 1]]] = touched[pos[I[tri + 2]]] = 1; }
        w = wedge[w];
      } while (w !== v);
      touched[pos[v]] = touched[pos[t]] = 1;
      removed += kind[v] === BORDER ? 1 : 2;
    }
    if (!removed) return 0;
    for (let k = 0; k < I.length; k++) I[k] = remap[I[k]];
    for (const L of [this.loop, this.loopback]) for (let i = 0; i < n; i++) {
      const l = L[i]; if (l < 0) continue;
      const r = remap[l]; L[i] = r === i ? L[l] : r;
    }
    for (let i = 0; i < n; i++) if (remap[i] !== i) this.used[i] = 0;
    return removed;
  }
  merge(v, t, position) {
    const { QA, G, A, QP, pos } = this;
    for (let j = 0; j < Q; j++) QA[t * Q + j] += QA[v * Q + j];
    for (let j = 0; j < A * 4; j++) G[t * A * 4 + j] += G[v * A * 4 + j];
    if (position) for (let j = 0; j < Q; j++) QP[pos[t] * Q + j] += QP[pos[v] * Q + j];
  }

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
        if (pos[a] === pt || pos[b] === pt || pos[c] === pt) continue;
        const [o1, o2] = pos[a] === pos[v] ? [b, c] : pos[b] === pos[v] ? [c, a] : [a, b];
        const bx = P[o1 * 3], by = P[o1 * 3 + 1], bz = P[o1 * 3 + 2], cx = P[o2 * 3], cy = P[o2 * 3 + 1], cz = P[o2 * 3 + 2];
        const vx = P[v * 3], vy = P[v * 3 + 1], vz = P[v * 3 + 2];
        const n0 = cross(bx - vx, by - vy, bz - vz, cx - vx, cy - vy, cz - vz), n1 = cross(bx - tx, by - ty, bz - tz, cx - tx, cy - ty, cz - tz);
        const d = n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2], l1 = Math.hypot(n1[0], n1[1], n1[2]);
        if (d <= 0.25 * Math.hypot(n0[0], n0[1], n0[2]) * l1) return true;
        if (this.geometryOnly) continue;
        const src = this.data.vertices, S = this.S, l0 = Math.hypot(n0[0], n0[1], n0[2]);
        const agree = (q, n, l) => (src[q * S + 3] * n[0] + src[q * S + 4] * n[1] + src[q * S + 5] * n[2]) / l;
        const before = Math.min(agree(v, n0, l0), agree(o1, n0, l0), agree(o2, n0, l0));
        if (Math.min(agree(t, n1, l1), agree(o1, n1, l1), agree(o2, n1, l1)) < Math.min(before, 0.866) - 1e-3) return true;
      }
      w = wedge[w];
    } while (w !== v);
    return false;
  }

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

export class TriangleGrid {
  constructor(m) {
    const S = m.stride || 12, v = m.vertices, I = m.indices, T = I.length / 3;
    const b = boundsOf(v, S, v.length / S);
    const ext = [0, 1, 2].map((k) => b.max[k] - b.min[k]), big = Math.max(...ext) || 1;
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
  closest(x, y, z, accept = null) {
    this.hit = -1; const d = this.distance(x, y, z, 0, true, accept);
    return { distance: d, triangle: this.hit };
  }
  distance(x, y, z, enough = 0, track = false, accept = null) {
    const { cell, dims, min, off, list, S, v, I, stamp } = this;
    const cx = Math.floor((x - min[0]) / cell), cy = Math.floor((y - min[1]) / cell), cz = Math.floor((z - min[2]) / cell);
    let best = Infinity; const tick = ++this.tick;
    const maxR = Math.max(dims[0], dims[1], dims[2]) + Math.max(Math.abs(cx), Math.abs(cy), Math.abs(cz)) + 1;
    for (let r = 0; r <= maxR; r++) {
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
              if (accept && !accept(t)) continue;
              const d = pointTriangle(x, y, z, v, I[t * 3] * S, I[t * 3 + 1] * S, I[t * 3 + 2] * S);
              if (d < best) { best = d; if (track) this.hit = t; }
            }
          }
        }
      }
      if (best <= enough * enough) break;
    }
    return Math.sqrt(best);
  }
}
export function shadingSize(a, b, { angle = 2, gridA } = {}) {
  const grid = gridA || new TriangleGrid(a), cosT = Math.cos(angle * Math.PI / 180);
  const SA = a.stride || 12, VA = a.vertices, IA = a.indices, S = b.stride || 12, V = b.vertices, I = b.indices, T = I.length / 3;
  const W = [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]], sizes = [];
  let total = 0;
  for (let t = 0; t < T; t++) {
    const o = [I[t * 3] * S, I[t * 3 + 1] * S, I[t * 3 + 2] * S];
    const edge = Math.max(...[0, 1, 2].map((k) => Math.hypot(V[o[k]] - V[o[(k + 1) % 3]], V[o[k] + 1] - V[o[(k + 1) % 3] + 1], V[o[k] + 2] - V[o[(k + 1) % 3] + 2])));
    const e1 = [0, 1, 2].map((k) => V[o[1] + k] - V[o[0] + k]), e2 = [0, 1, 2].map((k) => V[o[2] + k] - V[o[0] + k]), fn = cross(...e1, ...e2), area = Math.hypot(...fn) / 2;
    total += area;
    let bad = 0;
    for (const w of W) {
      const p = [0, 1, 2].map((k) => w[0] * V[o[0] + k] + w[1] * V[o[1] + k] + w[2] * V[o[2] + k]);
      const n = [0, 1, 2].map((k) => w[0] * V[o[0] + 3 + k] + w[1] * V[o[1] + 3 + k] + w[2] * V[o[2] + 3 + k]), nl = Math.hypot(...n) || 1;
      const { distance, triangle } = grid.closest(...p);
      if (triangle < 0 || distance > edge * 0.25) continue;
      const q = [IA[triangle * 3] * SA, IA[triangle * 3 + 1] * SA, IA[triangle * 3 + 2] * SA], bc = barycentric(p, VA, q);
      const m = [0, 1, 2].map((k) => bc[0] * VA[q[0] + 3 + k] + bc[1] * VA[q[1] + 3 + k] + bc[2] * VA[q[2] + 3 + k]), ml = Math.hypot(...m) || 1;
      const d = (n[0] * m[0] + n[1] * m[1] + n[2] * m[2]) / (nl * ml);
      let mask = 1;
      for (let i = 0; i < 3; i++) { const u = q[i], w = q[(i + 1) % 3]; mask = Math.min(mask, VA[u + 3] * VA[w + 3] + VA[u + 4] * VA[w + 4] + VA[u + 5] * VA[w + 5]); }
      if (d > 0 && d < Math.min(cosT, mask)) bad++;
    }
    if (bad >= 2) sizes.push([Math.min(edge, 2 * area / (edge || 1) * 1.5), area]);
  }
  sizes.sort((x, y) => y[0] - x[0]);
  let acc = 0;
  for (const [edge, area] of sizes) { acc += area; if (acc > total * 0.002) return edge; }
  return 0;
}
function barycentric(p, v, [a, b, c], clamp = true) {
  const v0 = [0, 1, 2].map((k) => v[b + k] - v[a + k]), v1 = [0, 1, 2].map((k) => v[c + k] - v[a + k]), v2 = [0, 1, 2].map((k) => p[k] - v[a + k]);
  const d00 = v0[0] * v0[0] + v0[1] * v0[1] + v0[2] * v0[2], d01 = v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2], d11 = v1[0] * v1[0] + v1[1] * v1[1] + v1[2] * v1[2];
  const d20 = v2[0] * v0[0] + v2[1] * v0[1] + v2[2] * v0[2], d21 = v2[0] * v1[0] + v2[1] * v1[1] + v2[2] * v1[2], den = d00 * d11 - d01 * d01;
  if (Math.abs(den) < 1e-30) return [1, 0, 0];
  if (!clamp) { const y = (d11 * d20 - d01 * d21) / den, z = (d00 * d21 - d01 * d20) / den; return [1 - y - z, y, z]; }
  const y = Math.min(1, Math.max(0, (d11 * d20 - d01 * d21) / den)), z = Math.min(1 - y, Math.max(0, (d00 * d21 - d01 * d20) / den));
  return [1 - y - z, y, z];
}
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
function sortByKey(keys, count) {
  const bits = new Uint32Array(keys.buffer, keys.byteOffset, count), hist = new Uint32Array(2049), order = new Uint32Array(count);
  const bucket = (i) => Math.min(2047, bits[i] >>> 20);
  for (let i = 0; i < count; i++) hist[bucket(i) + 1]++;
  for (let b = 0; b < 2048; b++) hist[b + 1] += hist[b];
  const fill = hist.slice();
  for (let i = 0; i < count; i++) order[fill[bucket(i)]++] = i;
  return order;
}
