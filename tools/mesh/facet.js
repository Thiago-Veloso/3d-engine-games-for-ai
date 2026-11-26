import { Mesh } from './mesh.js';
import { triangulate } from './outline.js';
import { simplify } from './simplify.js';

class Heap {
  constructor() { this.k = []; this.a = []; this.b = []; }
  get size() { return this.k.length; }
  push(key, a, b) {
    const K = this.k, A = this.a, B = this.b; let i = K.length; K.push(key); A.push(a); B.push(b);
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= key) break; K[i] = K[p]; A[i] = A[p]; B[i] = B[p]; i = p; }
    K[i] = key; A[i] = a; B[i] = b;
  }
  pop(out) {
    const K = this.k, A = this.a, B = this.b; out[0] = A[0]; out[1] = B[0]; out[2] = K[0];
    const k = K.pop(), a = A.pop(), b = B.pop(), n = K.length; if (!n) return out;
    let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= k) break; K[i] = K[c]; A[i] = A[c]; B[i] = B[c]; i = c; }
    K[i] = k; A[i] = a; B[i] = b; return out;
  }
}

function solvePoint(planes, p0, lambda) {
  const A = [lambda, 0, 0, 0, lambda, 0, 0, 0, lambda], b = [lambda * p0[0], lambda * p0[1], lambda * p0[2]];
  for (const [n, d] of planes) for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) A[r * 3 + c] += n[r] * n[c]; b[r] += n[r] * d; }
  const det = A[0] * (A[4] * A[8] - A[5] * A[7]) - A[1] * (A[3] * A[8] - A[5] * A[6]) + A[2] * (A[3] * A[7] - A[4] * A[6]);
  if (Math.abs(det) < 1e-18) return p0.slice();
  const inv = [A[4] * A[8] - A[5] * A[7], A[2] * A[7] - A[1] * A[8], A[1] * A[5] - A[2] * A[4], A[5] * A[6] - A[3] * A[8], A[0] * A[8] - A[2] * A[6], A[2] * A[3] - A[0] * A[5], A[3] * A[7] - A[4] * A[6], A[1] * A[6] - A[0] * A[7], A[0] * A[4] - A[1] * A[3]];
  return [0, 1, 2].map((r) => (inv[r * 3] * b[0] + inv[r * 3 + 1] * b[1] + inv[r * 3 + 2] * b[2]) / det);
}

export function facet(d0, opts = {}) {
  const t0 = Date.now(), d = (opts.input ?? 30000) && d0.indices.length / 3 > (opts.input ?? 30000) ? simplify(d0, { triangles: opts.input ?? 30000, measure: false }) : d0, S = d.stride || 12, V = d.vertices, I = d.indices, nv0 = V.length / S, ntr = I.length / 3;
  const { facets = 64, iterations = 12, featureWeight = 1, sharp = 180, chord = 0.12, lambda = 0.5, colors = 'facet', colorWeight = 4 } = opts;
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nv0; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], V[i * S + k]); hi[k] = Math.max(hi[k], V[i * S + k]); }
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1, q = diag * 1e-6, keyOf = new Map(), wid = new Int32Array(nv0), rep = [];
  for (let i = 0; i < nv0; i++) {
    const key = Math.round(V[i * S] / q) + ',' + Math.round(V[i * S + 1] / q) + ',' + Math.round(V[i * S + 2] / q);
    let w = keyOf.get(key); if (w === undefined) { w = rep.length; keyOf.set(key, w); rep.push(i); } wid[i] = w;
  }
  const nv = rep.length, P = new Float64Array(nv * 3), Col = new Float64Array(nv * 3), cnt = new Float64Array(nv);
  for (let i = 0; i < nv0; i++) { const w = wid[i]; for (let k = 0; k < 3; k++) Col[w * 3 + k] += V[i * S + 8 + k]; cnt[w]++; }
  for (let w = 0; w < nv; w++) for (let k = 0; k < 3; k++) { P[w * 3 + k] = V[rep[w] * S + k]; Col[w * 3 + k] /= cnt[w]; }
  const tri = [], tgIn = d.groups ? d.groups.ids : null, G = [];
  for (let t = 0; t < ntr; t++) { const a = wid[I[t * 3]], b = wid[I[t * 3 + 1]], c = wid[I[t * 3 + 2]]; if (a !== b && b !== c && a !== c) { tri.push(a, b, c); G.push(tgIn ? tgIn[t] : 0); } }
  const nf = tri.length / 3, N = new Float64Array(nf * 3), Ar = new Float64Array(nf), C = new Float64Array(nf * 3);
  for (let f = 0; f < nf; f++) {
    const a = tri[f * 3], b = tri[f * 3 + 1], c = tri[f * 3 + 2];
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    Ar[f] = l / 2; if (l > 0) { N[f * 3] = nx / l; N[f * 3 + 1] = ny / l; N[f * 3 + 2] = nz / l; } else N[f * 3 + 1] = 1;
    for (let k = 0; k < 3; k++) C[f * 3 + k] = (P[a * 3 + k] + P[b * 3 + k] + P[c * 3 + k]) / 3;
  }
  const edges = new Map(), ek = (a, b) => (a < b ? a * nv + b : b * nv + a);
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) { const e = ek(tri[f * 3 + k], tri[f * 3 + (k + 1) % 3]); const L = edges.get(e); if (L) L.push(f); else edges.set(e, [f]); }
  const cosSharp = Math.cos(Math.min(180, sharp) * Math.PI / 180) - 1e-9, adj = Array.from({ length: nf }, () => []);
  for (const fs of edges.values()) for (let i = 0; i < fs.length; i++) for (let j = 0; j < fs.length; j++) {
    if (i === j) continue; const f = fs[i], g = fs[j];
    if (G[f] !== G[g]) continue;
    const c = N[f * 3] * N[g * 3] + N[f * 3 + 1] * N[g * 3 + 1] + N[f * 3 + 2] * N[g * 3 + 2];
    if (c < cosSharp) continue;
    adj[f].push(g, 1 - c);
  }
  const comp = new Int32Array(nf).fill(-1), comps = [];
  for (let f = 0; f < nf; f++) {
    if (comp[f] >= 0) continue;
    const id = comps.length, st = [f]; comp[f] = id; let area = 0;
    while (st.length) { const x = st.pop(); area += Ar[x]; const A = adj[x]; for (let j = 0; j < A.length; j += 2) if (comp[A[j]] < 0) { comp[A[j]] = id; st.push(A[j]); } }
    comps.push({ seed: f, area, group: G[f] });
  }
  const groupNames = d.groups ? d.groups.names : ['default'], budget = new Map();
  if (typeof facets === 'object') for (const [name, n] of Object.entries(facets)) { const g = groupNames.indexOf(name); if (g >= 0) budget.set(g, n); }
  const groupsPresent = [...new Set(G)], totalBudget = typeof facets === 'number' ? Math.max(comps.length, Math.round(facets)) : groupsPresent.reduce((s, g) => s + (budget.get(g) ?? 16), 0);
  const groupBudget = (g) => (typeof facets === 'number' ? Infinity : budget.get(g) ?? 16);
  let pn = [], pd = [], seeds = comps.map((c) => c.seed), pg = comps.map((c) => c.group);
  const FC = new Float64Array(nf * 3);
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) FC[f * 3 + k] = (Col[tri[f * 3] * 3 + k] + Col[tri[f * 3 + 1] * 3 + k] + Col[tri[f * 3 + 2] * 3 + k]) / 3;
  const label = new Int32Array(nf), err = (f, p) => {
    const dx = N[f * 3] - pn[p * 3], dy = N[f * 3 + 1] - pn[p * 3 + 1], dz = N[f * 3 + 2] - pn[p * 3 + 2];
    let e = dx * dx + dy * dy + dz * dz;
    if (colorWeight) { const s = seeds[p], r = FC[f * 3] - FC[s * 3], g = FC[f * 3 + 1] - FC[s * 3 + 1], b = FC[f * 3 + 2] - FC[s * 3 + 2]; e += colorWeight * (r * r + g * g + b * b); }
    return Ar[f] * e;
  };
  const fit = () => {
    const k = seeds.length; pn = new Float64Array(k * 3); pd = new Float64Array(k); const wa = new Float64Array(k);
    for (let f = 0; f < nf; f++) { const p = label[f]; if (p < 0) continue; for (let j = 0; j < 3; j++) pn[p * 3 + j] += Ar[f] * N[f * 3 + j]; wa[p] += Ar[f]; }
    for (let p = 0; p < k; p++) { const l = Math.hypot(pn[p * 3], pn[p * 3 + 1], pn[p * 3 + 2]); if (l > 0) for (let j = 0; j < 3; j++) pn[p * 3 + j] /= l; else { const s = seeds[p]; for (let j = 0; j < 3; j++) pn[p * 3 + j] = N[s * 3 + j]; } }
    for (let f = 0; f < nf; f++) { const p = label[f]; if (p < 0) continue; pd[p] += Ar[f] * (pn[p * 3] * C[f * 3] + pn[p * 3 + 1] * C[f * 3 + 1] + pn[p * 3 + 2] * C[f * 3 + 2]); }
    for (let p = 0; p < k; p++) pd[p] = wa[p] > 0 ? pd[p] / wa[p] : 0;
  };
  const partition = () => {
    label.fill(-1); const h = new Heap(), out = [0, 0, 0];
    seeds.forEach((s, p) => { label[s] = p; });
    seeds.forEach((s, p) => { const A = adj[s]; for (let j = 0; j < A.length; j += 2) if (label[A[j]] < 0) h.push(err(A[j], p) + featureWeight * Ar[A[j]] * A[j + 1], A[j], p); });
    while (h.size) {
      h.pop(out); const g = out[0], p = out[1];
      if (label[g] >= 0) continue; label[g] = p;
      const A = adj[g]; for (let j = 0; j < A.length; j += 2) if (label[A[j]] < 0) h.push(err(A[j], p) + featureWeight * Ar[A[j]] * A[j + 1], A[j], p);
    }
  };
  const reseed = () => {
    const best = new Float64Array(seeds.length).fill(Infinity);
    for (let f = 0; f < nf; f++) { const p = label[f]; if (p < 0) continue; const e = err(f, p); if (e < best[p] || (e === best[p] && f < seeds[p])) { best[p] = e; seeds[p] = f; } }
  };
  const regionErr = () => { const e = new Float64Array(seeds.length), worst = new Int32Array(seeds.length).fill(-1), we = new Float64Array(seeds.length).fill(-1); for (let f = 0; f < nf; f++) { const p = label[f], x = err(f, p); e[p] += x; if (x > we[p]) { we[p] = x; worst[p] = f; } } return { e, worst }; };
  for (let f = 0; f < nf; f++) label[f] = -1;
  seeds.forEach((s, p) => { label[s] = p; });
  fit(); partition(); fit();
  const perGroup = () => { const m = new Map(); pg.forEach((g) => m.set(g, (m.get(g) || 0) + 1)); return m; };
  while (seeds.length < totalBudget) {
    for (let it = 0; it < 3; it++) { reseed(); partition(); fit(); }
    const { e, worst } = regionErr(), counts = perGroup(), order = [...e.keys()].sort((a, b) => e[b] - e[a]), want = Math.min(totalBudget - seeds.length, Math.max(1, Math.ceil(seeds.length * 0.5)));
    let added = 0;
    for (const p of order) {
      if (added >= want) break;
      const f = worst[p], g = pg[p]; if (f < 0 || f === seeds[p] || e[p] <= 1e-14) continue;
      if ((counts.get(g) || 0) >= groupBudget(g)) continue;
      counts.set(g, (counts.get(g) || 0) + 1); seeds.push(f); pg.push(g); label[f] = seeds.length - 1; added++;
    }
    if (!added) break;
    const k = seeds.length; pn = Float64Array.from({ length: k * 3 }, (_, i) => (i < pn.length ? pn[i] : N[seeds[(i / 3) | 0] * 3 + (i % 3)])); pd = Float64Array.from({ length: k }, (_, i) => pd[i] || 0);
    partition(); fit();
  }
  for (let it = 0; it < iterations; it++) { const prev = seeds.slice(); reseed(); partition(); fit(); if (seeds.every((s, i) => s === prev[i])) break; }
  const relax = (passes) => {
    const isSeed = new Uint8Array(nf); for (const s0 of seeds) isSeed[s0] = 1;
    for (let pass = 0; pass < passes; pass++) {
      let moved = 0;
      for (let f = 0; f < nf; f++) {
        if (isSeed[f]) continue;
        const A = adj[f], own = label[f]; let same = 0, best = -1, bestN = 0;
        const cnt = new Map();
        for (let j = 0; j < A.length; j += 2) { const l = label[A[j]]; if (l === own) same++; else { const c = (cnt.get(l) || 0) + 1; cnt.set(l, c); if (c > bestN) { bestN = c; best = l; } } }
        if (best >= 0 && bestN >= 2 && same <= 1 && pg[best] === pg[own]) { label[f] = best; moved++; }
      }
      if (!moved) break;
    }
  };
  const remesh = (final) => {
  relax(opts.relax ?? 8); fit();
  const K = seeds.length, used = new Int32Array(K);
  for (let f = 0; f < nf; f++) used[label[f]]++;

  const vlab = Array.from({ length: nv }, () => new Set()), border = new Uint8Array(nv);
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) vlab[tri[f * 3 + k]].add(label[f]);
  for (const [e, fs] of edges) if (fs.length === 1 || fs.length > 2) { const a = Math.floor(e / nv), b = e % nv; border[a] = border[b] = 1; }
  const anchor = new Uint8Array(nv), keep = new Uint8Array(nv), raw = new Uint8Array(nv);
  for (let v = 0; v < nv; v++) if (vlab[v].size + border[v] >= 3 || (border[v] && vlab[v].size >= 2)) anchor[v] = 1;
  const regionFaces = Array.from({ length: K }, () => []);
  for (let f = 0; f < nf; f++) regionFaces[label[f]].push(f);
  const nbrLabel = (f, a, b) => { const fs = edges.get(ek(a, b)); if (!fs || fs.length !== 2) return -1; const g = fs[0] === f ? fs[1] : fs[0]; return label[g]; };
  const boundaryOf = (R) => {
    const next = new Map(), other = new Map();
    for (const f of regionFaces[R]) for (let k = 0; k < 3; k++) {
      const a = tri[f * 3 + k], b = tri[f * 3 + (k + 1) % 3], n = nbrLabel(f, a, b);
      if (n === R) continue;
      if (next.has(a)) anchor[a] = 1;
      let L = next.get(a); if (!L) next.set(a, L = []); L.push(b); other.set(a + ',' + b, n);
    }
    return { next, other };
  };
  const B = Array.from({ length: K }, (_, R) => (used[R] ? boundaryOf(R) : null));
  const loopsOf = (R) => {
    const { next } = B[R], used2 = new Set(), loops = [];
    for (const [a0, L0] of next) for (const b0 of L0) {
      if (used2.has(a0 + ',' + b0)) continue;
      const loop = [a0]; let a = a0, b = b0, guard = 0;
      while (guard++ < 1e6) {
        used2.add(a + ',' + b);
        if (b === a0) break;
        loop.push(b);
        const L = next.get(b), c = L ? (L.find((x) => !used2.has(b + ',' + x)) ?? L[0]) : undefined;
        if (c === undefined) break;
        a = b; b = c;
      }
      loops.push(loop);
    }
    return loops;
  };
  const loops = B.map((b, R) => (b ? loopsOf(R) : []));
  for (let R = 0; R < K; R++) for (const loop of loops[R]) {
    if (loop.some((v) => anchor[v])) continue;
    const n = loop.length, start = loop.indexOf(Math.min(...loop));
    for (const t of [0, 1 / 3, 2 / 3]) anchor[loop[(start + Math.round(t * n)) % n]] = 1;
  }
  const dist2seg = (v, a, b) => {
    const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2], ux = P[b * 3] - ax, uy = P[b * 3 + 1] - ay, uz = P[b * 3 + 2] - az, px = P[v * 3] - ax, py = P[v * 3 + 1] - ay, pz = P[v * 3 + 2] - az;
    const l2 = ux * ux + uy * uy + uz * uz, t = l2 > 0 ? Math.max(0, Math.min(1, (px * ux + py * uy + pz * uz) / l2)) : 0;
    return Math.hypot(px - ux * t, py - uy * t, pz - uz * t);
  };
  const sinBetween = (R, Sx) => { if (Sx < 0) return 1; const c = pn[R * 3] * pn[Sx * 3] + pn[R * 3 + 1] * pn[Sx * 3 + 1] + pn[R * 3 + 2] * pn[Sx * 3 + 2]; return Math.sqrt(Math.max(0, 1 - c * c)); };
  const simplifyChain = (ch, R, Sx, tol = chord) => {
    const sn = Math.max(0.3, sinBetween(R, Sx)), rec = (i, j) => {
      if (j - i < 2) return;
      const a = ch[i], b = ch[j]; let best = -1, bd = -1;
      for (let k = i + 1; k < j; k++) { const dd = a === b ? Math.hypot(P[ch[k] * 3] - P[a * 3], P[ch[k] * 3 + 1] - P[a * 3 + 1], P[ch[k] * 3 + 2] - P[a * 3 + 2]) : dist2seg(ch[k], a, b); if (dd > bd) { bd = dd; best = k; } }
      const len = a === b ? Infinity : Math.hypot(P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]);
      if (a === b || bd * sn > tol * len) { keep[ch[best]] = 1; rec(i, best); rec(best, j); }
    };
    rec(0, ch.length - 1);
  };
  const chainsOf = (R) => {
    const out = [];
    for (const loop of loops[R]) {
      const n = loop.length, s = loop.findIndex((v) => anchor[v]); if (s < 0) continue;
      let ch = [loop[s]];
      for (let k = 1; k <= n; k++) { const v = loop[(s + k) % n]; ch.push(v); if (anchor[v]) { out.push(ch); ch = [v]; } }
    }
    return out;
  };
  for (let R = 0; R < K; R++) for (const ch of chainsOf(R)) {
    const Sx = B[R].other.get(ch[0] + ',' + ch[1]) ?? -1;
    if (Sx > R || Sx < 0) simplifyChain(ch, R, Sx);
  }
  const kept = (v) => anchor[v] || keep[v];
  const polysOf = (R) => loops[R].map((loop) => loop.filter(kept));
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let R = 0; R < K; R++) loops[R].forEach((loop, li) => {
      if (loop.filter(kept).length >= 3) return;
      for (const ch of chainsOf(R)) if (loops[R][li].includes(ch[0]) && ch.length > 2) { const m = ch[ch.length >> 1]; if (!keep[m]) { keep[m] = 1; changed = true; } }
      if (loop.filter(kept).length < 3) for (const v of loop) if (!kept(v)) { keep[v] = 1; changed = true; if (loop.filter(kept).length >= 3) break; }
    });
    if (!changed) break;
  }
  const NP = new Map(), near = new Float64Array(nv).fill(Infinity), nearKept = () => {
    near.fill(Infinity); NP.clear();
    for (let R = 0; R < K; R++) for (const loop of loops[R]) {
      const kl = loop.filter(kept);
      for (let i = 0; i < kl.length; i++) { const a = kl[i], b = kl[(i + 1) % kl.length], dd = Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]); if (dd < near[a]) near[a] = dd; if (dd < near[b]) near[b] = dd; }
    }
  };
  const posOf = (v) => {
    let x = NP.get(v); if (x) return x;
    const planes = [...vlab[v]].map((p) => [[pn[p * 3], pn[p * 3 + 1], pn[p * 3 + 2]], pd[p]]), p0 = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    x = raw[v] ? p0 : solvePoint(planes, p0, lambda);
    const mv = Math.hypot(x[0] - p0[0], x[1] - p0[1], x[2] - p0[2]), lim = Math.min(diag * 0.05, near[v] * 0.3);
    if (mv > lim) x = p0.map((c, k) => c + (x[k] - c) * (lim / mv));
    NP.set(v, x); return x;
  };
  const attrs = d.attributes || [];
  const extraOf = (v) => { const o = {}; let off = 12; for (const k of attrs) { const z = { tangent: 4, uv2: 2, joints: 4, weights: 4 }[k]; if (k !== 'tangent') o[k] = Array.from(V.subarray(rep[v] * S + off, rep[v] * S + off + z)); off += z; } return o; };
  const regionPolygon = (R, U, W) => {
    const polys = polysOf(R).filter((p) => p.length >= 3), proj = (v) => { const x = posOf(v); return [x[0] * U[0] + x[1] * U[1] + x[2] * U[2], x[0] * W[0] + x[1] * W[1] + x[2] * W[2]]; };
    const area2 = (pp) => { let a = 0; for (let i = 0; i < pp.length; i++) { const p = pp[i], qq = pp[(i + 1) % pp.length]; a += p[0] * qq[1] - qq[0] * p[1]; } return a / 2; };
    polys.sort((a, b) => Math.abs(area2(b.map(proj))) - Math.abs(area2(a.map(proj))));
    if (!polys.length) return null;
    let outer = polys[0].slice();
    for (const hole of polys.slice(1)) {
      const H = hole.map(proj), O = outer.map(proj);
      let bi = 0, bj = 0, bd = Infinity;
      for (let i = 0; i < H.length; i++) for (let j = 0; j < O.length; j++) { const dd = (H[i][0] - O[j][0]) ** 2 + (H[i][1] - O[j][1]) ** 2; if (dd < bd) { bd = dd; bi = i; bj = j; } }
      const hr = [...hole.slice(bi), ...hole.slice(0, bi), hole[bi]];
      outer = [...outer.slice(0, bj + 1), ...hr, ...outer.slice(bj)];
    }
    const poly2 = outer.map(proj);
    if (area2(poly2) <= 0) return null;
    const t2 = triangulate(poly2);
    let covered = 0;
    for (const [a, b, c] of t2) { const A = poly2[a], Bq = poly2[b], Cq = poly2[c], cr = (Bq[0] - A[0]) * (Cq[1] - A[1]) - (Bq[1] - A[1]) * (Cq[0] - A[0]); if (cr <= 0) return null; covered += cr / 2; }
    if (Math.abs(covered - area2(poly2)) > 1e-3 * Math.abs(area2(poly2)) + 1e-12) return null;
    return { tris: t2, verts: outer };
  };
  const frame = (R) => {
    const n = [pn[R * 3], pn[R * 3 + 1], pn[R * 3 + 2]], u = Math.abs(n[0]) < 0.9 ? [0, -n[2], n[1]] : [-n[2], 0, n[0]], ul = Math.hypot(...u), U = u.map((x) => x / ul);
    return { n, U, W: [n[1] * U[2] - n[2] * U[1], n[2] * U[0] - n[0] * U[2], n[0] * U[1] - n[1] * U[0]] };
  };
  let failedList = [];
  for (let pass = 0; pass < 3; pass++) {
    failedList = []; nearKept();
    for (let R = 0; R < K; R++) {
      if (!used[R]) continue;
      const { U, W } = frame(R);
      if (regionPolygon(R, U, W)) continue;
      failedList.push(R);
      if (pass === 0) { for (const ch of chainsOf(R)) simplifyChain(ch, R, -1, chord * 0.2); }
      else for (const loop of loops[R]) for (const v of loop) if (!kept(v)) { keep[v] = 1; raw[v] = 1; }
    }
    if (!failedList.length) break;
  }
  if (failedList.length && !final) return { failed: failedList };
  const m = new Mesh(), outGroups = [];
  for (const k of attrs) if (k !== 'tangent') m.enableAttribute(k);
  let fallbacks = 0, slivers = 0;
  for (let R = 0; R < K; R++) {
    if (!used[R]) continue;
    const { n, U, W } = frame(R);
    let col = [0, 0, 0], wa = 0;
    for (const f of regionFaces[R]) { for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) col[j] += Ar[f] * Col[tri[f * 3 + k] * 3 + j] / 3; wa += Ar[f]; }
    col = col.map((x) => x / (wa || 1));
    const got = regionPolygon(R, U, W);
    let tris = got ? got.tris : null, verts = got ? got.verts : null, extraPos = null;
    if (!tris) {
      fallbacks++;
      const local = new Map(), lv = [], lt = [];
      for (const f of regionFaces[R]) for (let k = 0; k < 3; k++) { const v = tri[f * 3 + k]; if (!local.has(v)) { local.set(v, lv.length); lv.push(v); } lt.push(local.get(v)); }
      const sv = new Float32Array(lv.length * 12);
      lv.forEach((v, i) => {
        let x = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
        if (kept(v)) x = posOf(v); else { const dd = x[0] * n[0] + x[1] * n[1] + x[2] * n[2] - pd[R]; x = [x[0] - n[0] * dd, x[1] - n[1] * dd, x[2] - n[2] * dd]; }
        sv.set([x[0], x[1], x[2], n[0], n[1], n[2], i, 0, 1, 1, 1, 0], i * 12);
      });
      const sd = simplify({ vertices: sv, indices: Uint32Array.from(lt), stride: 12, attributes: [] }, { triangles: 0, lockBorder: true, measure: false, relax: false });
      verts = []; tris = []; extraPos = new Map();
      const back = new Map();
      for (let i = 0; i < sd.vertices.length / 12; i++) { const src = lv[Math.round(sd.vertices[i * 12 + 6])]; back.set(i, verts.length); verts.push(src); extraPos.set(src, [sd.vertices[i * 12], sd.vertices[i * 12 + 1], sd.vertices[i * 12 + 2]]); }
      for (let t = 0; t < sd.indices.length; t += 3) tris.push([back.get(sd.indices[t]), back.get(sd.indices[t + 1]), back.get(sd.indices[t + 2])]);
    }
    const posFn = (v) => (kept(v) ? posOf(v) : extraPos?.get(v) || [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]), colorOf = (v) => (colors === 'facet' ? [col[0], col[1], col[2], 0] : [Col[v * 3], Col[v * 3 + 1], Col[v * 3 + 2], 0]);
    const base = m.vertexCount;
    if (got) for (const v of verts) m.addVertex(posFn(v), n, [0, 0], colorOf(v), extraOf(v));
    for (const [a, b, c] of tris) {
      const pa = posFn(verts[a]), pb = posFn(verts[b]), pc = posFn(verts[c]);
      if (got) m.addTri(base + a, base + b, base + c);
      else {
        const u1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], u2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]], fn = [u1[1] * u2[2] - u1[2] * u2[1], u1[2] * u2[0] - u1[0] * u2[2], u1[0] * u2[1] - u1[1] * u2[0]], fl = Math.hypot(...fn) || 1;
        const ids = [a, b, c].map((k, i) => m.addVertex([pa, pb, pc][i], fn.map((x) => x / fl), [0, 0], colorOf(verts[k]), extraOf(verts[k])));
        m.addTri(ids[0], ids[1], ids[2]);
      }
      outGroups.push(G[regionFaces[R][0]]);
      const e = [Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]), Math.hypot(pc[0] - pb[0], pc[1] - pb[1], pc[2] - pb[2]), Math.hypot(pa[0] - pc[0], pa[1] - pc[1], pa[2] - pc[2])];
      const s2 = (e[0] + e[1] + e[2]) / 2, ar = Math.sqrt(Math.max(0, s2 * (s2 - e[0]) * (s2 - e[1]) * (s2 - e[2]))), lmax = Math.max(...e);
      if (lmax > 0 && (2 * ar) / lmax < lmax * 0.05) slivers++;
    }
  }
  const repaired = repair(m, outGroups);
  if (d.groups) { m.groupNames = d.groups.names.slice(); m.tg = outGroups; }
  const out = m.toData();
  return { data: out, stats: { facets: K, regions: used.filter((x) => x).length, inputTriangles: d0.indices.length / 3, triangles: m.triangleCount, anchors: anchor.reduce((s, x) => s + x, 0), split, fallbacks, repaired, slivers, ms: Date.now() - t0 } };
  };
  let split = 0;
  for (let round = 0; round < (opts.repair ?? 0); round++) {
    const r = remesh(false);
    if (!r.failed) return r;
    const { e, worst } = regionErr();
    for (const R of r.failed) { const f = worst[R]; if (f < 0 || f === seeds[R] || e[R] <= 1e-14) continue; seeds.push(f); pg.push(pg[R]); split++; }
    const k = seeds.length; pn = Float64Array.from({ length: k * 3 }, (_, i) => (i < pn.length ? pn[i] : N[seeds[(i / 3) | 0] * 3 + (i % 3)])); pd = Float64Array.from({ length: k }, (_, i) => pd[i] || 0);
    for (let it = 0; it < 3; it++) { partition(); fit(); reseed(); }
    partition(); fit();
  }
  return remesh(true);
}

function repair(m, groups) {
  const b = m.bounds(), q = Math.max(1e-9, (b.radius || 1) * 1e-6), ids = new Map(), wid = new Int32Array(m.vertexCount);
  for (let i = 0; i < m.vertexCount; i++) { const k = `${Math.round(m.p[i * 3] / q)},${Math.round(m.p[i * 3 + 1] / q)},${Math.round(m.p[i * 3 + 2] / q)}`; let w = ids.get(k); if (w === undefined) { w = ids.size; ids.set(k, w); } wid[i] = w; }
  const nt = m.triangleCount, seen = new Map(), drop = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) {
    const k = [wid[m.idx[t * 3]], wid[m.idx[t * 3 + 1]], wid[m.idx[t * 3 + 2]]].sort((x, y) => x - y).join(',');
    if (seen.has(k)) { const u = seen.get(k); if (u >= 0) { drop[u] = drop[t] = 1; seen.set(k, -1); } } else seen.set(k, t);
  }
  let fins = 0;
  if (drop.some((x) => x)) {
    const idx = [], tg = [];
    for (let t = 0; t < nt; t++) if (!drop[t]) { idx.push(m.idx[t * 3], m.idx[t * 3 + 1], m.idx[t * 3 + 2]); tg.push(groups[t]); } else fins++;
    m.idx = idx; groups.length = 0; groups.push(...tg);
  }
  const dir = new Map(), rep = new Map();
  for (let t = 0; t < m.triangleCount; t++) for (let k = 0; k < 3; k++) {
    const a = m.idx[t * 3 + k], c = m.idx[t * 3 + (k + 1) % 3], wa = wid[a], wc = wid[c];
    rep.set(wa, a); rep.set(wc, c);
    const key = wa + ',' + wc, back = wc + ',' + wa;
    if (dir.has(back)) dir.delete(back); else dir.set(key, t);
  }
  const next = new Map();
  for (const key of dir.keys()) { const [a, c] = key.split(',').map(Number); next.set(c, a); }
  let filled = 0;
  const done = new Set();
  for (const start of next.keys()) {
    if (done.has(start)) continue;
    const loop = [start]; let v = next.get(start), guard = 0;
    while (v !== undefined && v !== start && guard++ < 64) { loop.push(v); v = next.get(v); }
    loop.forEach((x) => done.add(x));
    if (v !== start || loop.length < 3 || loop.length > 12) continue;
    const P = loop.map((w) => { const i = rep.get(w); return [m.p[i * 3], m.p[i * 3 + 1], m.p[i * 3 + 2]]; });
    let n = [0, 0, 0];
    for (let i = 0; i < P.length; i++) { const a = P[i], c = P[(i + 1) % P.length]; n = [n[0] + a[1] * c[2] - a[2] * c[1], n[1] + a[2] * c[0] - a[0] * c[2], n[2] + a[0] * c[1] - a[1] * c[0]]; }
    const l = Math.hypot(...n) || 1; n = n.map((x) => x / l);
    const i0 = rep.get(loop[0]), col = m.c.slice(i0 * 4, i0 * 4 + 4), base = m.vertexCount;
    P.forEach((p) => m.addVertex(p, n, [0, 0], col));
    for (let i = 1; i + 1 < P.length; i++) { m.addTri(base, base + i, base + i + 1); groups.push(groups[0] ?? 0); }
    filled++;
  }
  return fins + filled;
}
