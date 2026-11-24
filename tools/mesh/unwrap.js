const SIZES = { tangent: 4, uv2: 2, joints: 4, weights: 4 };

export function unwrap(d, opts = {}) {
  const S = d.stride || 12, V = d.vertices, I = d.indices, nv = V.length / S, nt = I.length / 3;
  const layout = opts.layout || 'tile', target = opts.target || 'uv';
  const cosA = Math.cos((opts.angle ?? 60) * Math.PI / 180), cosC = Math.cos((opts.crease ?? 50) * Math.PI / 180);
  const b = bounds(V, S), size = Math.max(...b.max.map((v, k) => v - b.min[k])) || 1, q = size * 1e-6;
  const pmap = new Map(), P = new Int32Array(nv), PX = [];
  for (let i = 0; i < nv; i++) {
    const k = `${Math.round(V[i * S] / q)},${Math.round(V[i * S + 1] / q)},${Math.round(V[i * S + 2] / q)}`;
    let p = pmap.get(k); if (p === undefined) { p = PX.length / 3; pmap.set(k, p); PX.push(V[i * S], V[i * S + 1], V[i * S + 2]); } P[i] = p;
  }
  const FN = new Float64Array(nt * 3), FA = new Float64Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = I[t * 3], c1 = I[t * 3 + 1], c2 = I[t * 3 + 2];
    const ux = V[c1 * S] - V[a * S], uy = V[c1 * S + 1] - V[a * S + 1], uz = V[c1 * S + 2] - V[a * S + 2], vx = V[c2 * S] - V[a * S], vy = V[c2 * S + 1] - V[a * S + 1], vz = V[c2 * S + 2] - V[a * S + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    FA[t] = l / 2; if (l > 0) { FN[t * 3] = nx / l; FN[t * 3 + 1] = ny / l; FN[t * 3 + 2] = nz / l; }
  }
  const edges = new Map();
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
    const a = P[I[t * 3 + k]], c = P[I[t * 3 + (k + 1) % 3]]; if (a === c) continue;
    const key = a < c ? a * 4294967296 + c : c * 4294967296 + a; const e = edges.get(key); if (e) e.push(t); else edges.set(key, [t]);
  }
  const adj = Array.from({ length: nt }, () => []);
  for (const f of edges.values()) if (f.length === 2) {
    const [x, y] = f, dot = FN[x * 3] * FN[y * 3] + FN[x * 3 + 1] * FN[y * 3 + 1] + FN[x * 3 + 2] * FN[y * 3 + 2];
    if (dot >= cosC && FA[x] > 0 && FA[y] > 0) { adj[x].push(y); adj[y].push(x); }
  }
  let SN = Float64Array.from(FN);
  for (let it = 0; it < 2; it++) {
    const nx = new Float64Array(nt * 3);
    for (let t = 0; t < nt; t++) {
      let x = SN[t * 3] * FA[t], y = SN[t * 3 + 1] * FA[t], z = SN[t * 3 + 2] * FA[t];
      for (const o of adj[t]) { x += SN[o * 3] * FA[o]; y += SN[o * 3 + 1] * FA[o]; z += SN[o * 3 + 2] * FA[o]; }
      const l = Math.hypot(x, y, z) || 1; nx[t * 3] = x / l; nx[t * 3 + 1] = y / l; nx[t * 3 + 2] = z / l;
    }
    SN = nx;
  }
  const chart = new Int32Array(nt).fill(-1), charts = [];
  const order = [...Array(nt).keys()].sort((x, y) => FA[y] - FA[x]);
  for (const seed of order) {
    if (chart[seed] >= 0) continue;
    const id = charts.length, faces = [seed], n = [SN[seed * 3] * FA[seed], SN[seed * 3 + 1] * FA[seed], SN[seed * 3 + 2] * FA[seed]];
    chart[seed] = id;
    for (let h = 0; h < faces.length; h++) {
      const l = Math.hypot(n[0], n[1], n[2]) || 1, mx = n[0] / l, my = n[1] / l, mz = n[2] / l;
      for (const o of adj[faces[h]]) {
        if (chart[o] >= 0) continue;
        if (SN[o * 3] * mx + SN[o * 3 + 1] * my + SN[o * 3 + 2] * mz < cosA || FN[o * 3] * mx + FN[o * 3 + 1] * my + FN[o * 3 + 2] * mz < cosA * 0.7) continue;
        chart[o] = id; faces.push(o); n[0] += SN[o * 3] * FA[o]; n[1] += SN[o * 3 + 1] * FA[o]; n[2] += SN[o * 3 + 2] * FA[o];
      }
    }
    charts.push({ faces, n: norm(n) });
  }
  const outIndex = new Map(), outV = [], outI = new Uint32Array(nt * 3), uvOut = [];
  let relaxed = 0, area3 = 0;
  for (let c = 0; c < charts.length; c++) {
    const ch = charts[c], N = ch.n;
    const U = Math.abs(N[1]) < 0.9 ? norm(cross([0, 1, 0], N)) : norm(cross(N, [0, 0, 1]));
    const Vb = cross(N, U);
    const local = new Map(), pos = [];
    for (const t of ch.faces) for (let k = 0; k < 3; k++) { const p = P[I[t * 3 + k]]; if (!local.has(p)) { local.set(p, pos.length / 3); pos.push(PX[p * 3], PX[p * 3 + 1], PX[p * 3 + 2]); } }
    const m = pos.length / 3, uv = new Float64Array(m * 2);
    for (let i = 0; i < m; i++) { uv[i * 2] = pos[i * 3] * U[0] + pos[i * 3 + 1] * U[1] + pos[i * 3 + 2] * U[2]; uv[i * 2 + 1] = pos[i * 3] * Vb[0] + pos[i * 3 + 1] * Vb[1] + pos[i * 3 + 2] * Vb[2]; }
    const tris = ch.faces.map((t) => [local.get(P[I[t * 3]]), local.get(P[I[t * 3 + 1]]), local.get(P[I[t * 3 + 2]])]);
    let A3 = 0; for (const t of ch.faces) A3 += FA[t]; area3 += A3;
    let spread = 1; for (const t of ch.faces) spread = Math.min(spread, FN[t * 3] * N[0] + FN[t * 3 + 1] * N[1] + FN[t * 3 + 2] * N[2]);
    if (opts.relax !== false && spread < Math.cos(12 * Math.PI / 180) && m > 3) {
      const lscm = conformal(pos, tris, uv);
      if (lscm && !folds(lscm, tris) && stretchOf(pos, tris, lscm) <= stretchOf(pos, tris, uv) * 1.02) {
        const s = Math.sqrt(A3 / (uvArea(lscm, tris) || 1)), c0 = centroid(uv), c1 = centroid(lscm);
        for (let i = 0; i < m; i++) { uv[i * 2] = c0[0] + (lscm[i * 2] - c1[0]) * s; uv[i * 2 + 1] = c0[1] + (lscm[i * 2 + 1] - c1[1]) * s; }
        relaxed++;
      }
    }
    ch.uv = uv; ch.tris = tris; ch.local = local; ch.area = A3;
  }
  const stats = { charts: charts.length, relaxed, layout };
  if (layout === 'atlas') Object.assign(stats, pack(charts, opts, area3));
  else { const dens = opts.density ?? 1; for (const ch of charts) for (let i = 0; i < ch.uv.length; i++) ch.uv[i] *= dens; stats.uvPerMeter = dens; }
  const attrs = (d.attributes || []).slice();
  if (target === 'uv2' && !attrs.includes('uv2')) attrs.splice(attrs.includes('tangent') ? 1 : 0, 0, 'uv2');
  const OS = 12 + attrs.reduce((s2, k) => s2 + SIZES[k], 0);
  const srcOff = offsets(d.attributes || []), dstOff = offsets(attrs);
  for (let c = 0; c < charts.length; c++) {
    const ch = charts[c];
    for (const t of ch.faces) for (let k = 0; k < 3; k++) {
      const vi = I[t * 3 + k], key = vi * charts.length + c;
      let o = outIndex.get(key);
      if (o === undefined) {
        o = outV.length / OS; outIndex.set(key, o);
        const row = new Array(OS).fill(0);
        for (let j = 0; j < 12; j++) row[j] = V[vi * S + j];
        for (const a of attrs) { const z = SIZES[a]; if (srcOff[a] !== undefined) for (let j = 0; j < z; j++) row[dstOff[a] + j] = V[vi * S + srcOff[a] + j]; }
        const l = ch.local.get(P[vi]), u = ch.uv[l * 2], v = ch.uv[l * 2 + 1];
        if (target === 'uv2') { row[dstOff.uv2] = u; row[dstOff.uv2 + 1] = v; } else { row[6] = u; row[7] = v; }
        outV.push(...row); uvOut.push(u, v);
      }
      outI[t * 3 + k] = o;
    }
  }
  const vertices = new Float32Array(outV);
  return { data: { vertices, indices: outI, triangles: nt, stride: OS, attributes: attrs, bounds: d.bounds || bounds(vertices, OS) }, stats };
}

function offsets(attrs) { const o = {}; let off = 12; for (const a of ['tangent', 'uv2', 'joints', 'weights']) if (attrs.includes(a)) { o[a] = off; off += SIZES[a]; } return o; }
function bounds(V, S) { const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]; for (let o = 0; o < V.length; o += S) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], V[o + k]); max[k] = Math.max(max[k], V[o + k]); } return { min, max }; }
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const centroid = (uv) => { let x = 0, y = 0; const n = uv.length / 2; for (let i = 0; i < n; i++) { x += uv[i * 2]; y += uv[i * 2 + 1]; } return [x / n, y / n]; };
const triArea = (uv, [a, b, c]) => ((uv[b * 2] - uv[a * 2]) * (uv[c * 2 + 1] - uv[a * 2 + 1]) - (uv[c * 2] - uv[a * 2]) * (uv[b * 2 + 1] - uv[a * 2 + 1])) / 2;
const uvArea = (uv, tris) => tris.reduce((s, t) => s + Math.abs(triArea(uv, t)), 0);
function folds(uv, tris) { let pos = 0, neg = 0; for (const t of tris) { const a = triArea(uv, t); if (a > 0) pos++; else neg++; } return pos && neg; }
function stretchOf(P, tris, uv) {
  let sum = 0, wsum = 0;
  for (const t of tris) {
    const [a, b, c] = t, ex = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]], fx = [P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]];
    const l1 = Math.hypot(...ex), n = cross(ex, fx), A = Math.hypot(...n) / 2; if (!A || !l1) continue;
    const x2 = (ex[0] * fx[0] + ex[1] * fx[1] + ex[2] * fx[2]) / l1, y2 = 2 * A / l1;
    const s1 = uv[b * 2] - uv[a * 2], t1 = uv[b * 2 + 1] - uv[a * 2 + 1], s2 = uv[c * 2] - uv[a * 2], t2 = uv[c * 2 + 1] - uv[a * 2 + 1], D = s1 * t2 - s2 * t1;
    if (!D) { sum += 10 * A; wsum += A; continue; }
    const Ssx = (l1 * t2 - x2 * t1) / D, Ssy = (-y2 * t1) / D, Stx = (x2 * s1 - l1 * s2) / D, Sty = (y2 * s1) / D;
    const aa = Ssx * Ssx + Ssy * Ssy, bb = Ssx * Stx + Ssy * Sty, cc = Stx * Stx + Sty * Sty, disc = Math.sqrt(Math.max(0, (aa - cc) ** 2 + 4 * bb * bb));
    const smax = Math.sqrt((aa + cc + disc) / 2), smin = Math.sqrt(Math.max(1e-30, (aa + cc - disc) / 2));
    sum += Math.min(10, smax / smin) * A; wsum += A;
  }
  return wsum ? sum / wsum : 1;
}

function conformal(P, tris, init) {
  const n = P.length / 3, T = tris.length;
  const Wr = new Float64Array(T * 3), Wi = new Float64Array(T * 3);
  for (let t = 0; t < T; t++) {
    const [a, b, c] = tris[t], e1 = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]], e2 = [P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]];
    const l1 = Math.hypot(...e1), nn = cross(e1, e2), A2 = Math.hypot(...nn);
    if (!l1 || !A2) continue;
    const x = [0, l1, (e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2]) / l1], y = [0, 0, A2 / l1], s = 1 / Math.sqrt(A2);
    for (let k = 0; k < 3; k++) { const k1 = (k + 1) % 3, k2 = (k + 2) % 3; Wr[t * 3 + k] = (x[k2] - x[k1]) * s; Wi[t * 3 + k] = (y[k2] - y[k1]) * s; }
  }
  let p0 = 0, p1 = 0;
  { let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity, a0 = 0, a1 = 0, b0 = 0, b1 = 0;
    for (let i = 0; i < n; i++) { const u = init[i * 2], v = init[i * 2 + 1]; if (u < minU) { minU = u; a0 = i; } if (u > maxU) { maxU = u; a1 = i; } if (v < minV) { minV = v; b0 = i; } if (v > maxV) { maxV = v; b1 = i; } }
    [p0, p1] = maxU - minU >= maxV - minV ? [a0, a1] : [b0, b1]; }
  if (p0 === p1) return null;
  const free = new Int32Array(n).fill(-1); let nf = 0; for (let i = 0; i < n; i++) if (i !== p0 && i !== p1) free[i] = nf++;
  const pinned = (i) => i === p0 || i === p1;
  const Ax = (x, out) => {
    for (let t = 0; t < T; t++) {
      let re = 0, im = 0;
      for (let k = 0; k < 3; k++) {
        const vi = tris[t][k]; let u, v;
        if (pinned(vi)) continue; u = x[free[vi]]; v = x[nf + free[vi]];
        const wr = Wr[t * 3 + k], wi = Wi[t * 3 + k];
        re += wr * u - wi * v; im += wi * u + wr * v;
      }
      out[t * 2] = re; out[t * 2 + 1] = im;
    }
  };
  const ATy = (y, out) => {
    out.fill(0);
    for (let t = 0; t < T; t++) for (let k = 0; k < 3; k++) {
      const vi = tris[t][k]; if (pinned(vi)) continue;
      const wr = Wr[t * 3 + k], wi = Wi[t * 3 + k], re = y[t * 2], im = y[t * 2 + 1];
      out[free[vi]] += wr * re + wi * im; out[nf + free[vi]] += -wi * re + wr * im;
    }
  };
  const bvec = new Float64Array(T * 2);
  for (let t = 0; t < T; t++) for (let k = 0; k < 3; k++) {
    const vi = tris[t][k]; if (!pinned(vi)) continue;
    const u = init[vi * 2], v = init[vi * 2 + 1], wr = Wr[t * 3 + k], wi = Wi[t * 3 + k];
    bvec[t * 2] += wr * u - wi * v; bvec[t * 2 + 1] += wi * u + wr * v;
  }
  const N2 = nf * 2, x = new Float64Array(N2), rhs = new Float64Array(N2), tmpT = new Float64Array(T * 2), tmpN = new Float64Array(N2);
  for (let i = 0; i < n; i++) if (!pinned(i)) { x[free[i]] = init[i * 2]; x[nf + free[i]] = init[i * 2 + 1]; }
  ATy(bvec, rhs); for (let i = 0; i < N2; i++) rhs[i] = -rhs[i];
  const mul = (v, out) => { Ax(v, tmpT); ATy(tmpT, out); };
  const diag = new Float64Array(N2);
  for (let t = 0; t < T; t++) for (let k = 0; k < 3; k++) { const vi = tris[t][k]; if (pinned(vi)) continue; const w2 = Wr[t * 3 + k] ** 2 + Wi[t * 3 + k] ** 2; diag[free[vi]] += w2; diag[nf + free[vi]] += w2; }
  for (let i = 0; i < N2; i++) diag[i] = diag[i] > 0 ? 1 / diag[i] : 1;
  const r = new Float64Array(N2), z = new Float64Array(N2), p = new Float64Array(N2);
  mul(x, tmpN); for (let i = 0; i < N2; i++) r[i] = rhs[i] - tmpN[i];
  let rz = 0; for (let i = 0; i < N2; i++) { z[i] = r[i] * diag[i]; p[i] = z[i]; rz += r[i] * z[i]; }
  const r0 = Math.sqrt(r.reduce((s, v) => s + v * v, 0)) || 1;
  for (let it = 0; it < Math.min(2000, 4 * N2); it++) {
    mul(p, tmpN);
    let pAp = 0; for (let i = 0; i < N2; i++) pAp += p[i] * tmpN[i];
    if (!(pAp > 0)) break;
    const alpha = rz / pAp; let rn = 0;
    for (let i = 0; i < N2; i++) { x[i] += alpha * p[i]; r[i] -= alpha * tmpN[i]; rn += r[i] * r[i]; }
    if (Math.sqrt(rn) < 1e-9 * r0) break;
    let rz2 = 0; for (let i = 0; i < N2; i++) { z[i] = r[i] * diag[i]; rz2 += r[i] * z[i]; }
    const beta = rz2 / rz; rz = rz2;
    for (let i = 0; i < N2; i++) p[i] = z[i] + beta * p[i];
  }
  const out = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) { if (pinned(i)) { out[i * 2] = init[i * 2]; out[i * 2 + 1] = init[i * 2 + 1]; } else { out[i * 2] = x[free[i]]; out[i * 2 + 1] = x[nf + free[i]]; } }
  return out.every(Number.isFinite) ? out : null;
}

function pack(charts, opts, area3) {
  const R = opts.resolution || 1024, padPx = opts.padding ?? 4, pad = padPx / R;
  for (const ch of charts) {
    const m = ch.uv.length / 2, hull = convexHull(ch.uv);
    let best = { area: Infinity, a: 0 };
    for (let i = 0; i < hull.length; i++) {
      const [x0, y0] = hull[i], [x1, y1] = hull[(i + 1) % hull.length], a = Math.atan2(y1 - y0, x1 - x0), c = Math.cos(-a), s = Math.sin(-a);
      let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
      for (const [x, y] of hull) { const u = x * c - y * s, v = x * s + y * c; minx = Math.min(minx, u); maxx = Math.max(maxx, u); miny = Math.min(miny, v); maxy = Math.max(maxy, v); }
      const area = (maxx - minx) * (maxy - miny); if (area < best.area) best = { area, a, w: maxx - minx, h: maxy - miny };
    }
    let ang = -best.a; if (best.h > best.w) ang += Math.PI / 2;
    const c = Math.cos(ang), s = Math.sin(ang);
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (let i = 0; i < m; i++) { const u = ch.uv[i * 2] * c - ch.uv[i * 2 + 1] * s, v = ch.uv[i * 2] * s + ch.uv[i * 2 + 1] * c; ch.uv[i * 2] = u; ch.uv[i * 2 + 1] = v; minx = Math.min(minx, u); maxx = Math.max(maxx, u); miny = Math.min(miny, v); maxy = Math.max(maxy, v); }
    for (let i = 0; i < m; i++) { ch.uv[i * 2] -= minx; ch.uv[i * 2 + 1] -= miny; }
    ch.w = maxx - minx; ch.h = maxy - miny;
  }
  const order = charts.slice().sort((a, b) => b.area - a.area || b.h - a.h);
  const total = charts.reduce((s, ch) => s + ch.area, 0) || area3 || 1;
  const attempt = (padPx, cellPx, commit, fixed) => {
    const G = Math.max(16, Math.floor(R / cellPx)), dil = Math.max(1, Math.ceil(padPx / cellPx));
    const place = (scale, save) => {
      const occ = new Uint8Array(G * G), k = scale * G;
      for (const ch of order) {
        let best = null;
        for (const rot of [0, 1]) {
          const mask = chartMask(ch, k, rot, dil);
          if (mask.w > G || mask.h > G) continue;
          const pos = firstFit(occ, G, mask, best ? best.y + best.mask.h : G);
          if (pos && (!best || pos.y + mask.h < best.y + best.mask.h || (pos.y + mask.h === best.y + best.mask.h && pos.x < best.x))) best = { ...pos, mask, rot };
        }
        if (!best) return false;
        const { x, y, mask } = best;
        for (let r = 0; r < mask.h; r++) for (const [a, b] of mask.rows[r]) occ.fill(1, (y + r) * G + x + a, (y + r) * G + x + b + 1);
        if (save) ch.cell = { x, y, rot: best.rot, off: mask.off };
      }
      return true;
    };
    if (fixed) return place(fixed, commit) ? { scale: fixed, G, padPx } : null;
    let hi = Math.sqrt(0.95 / total), lo;
    if (place(hi, false)) { for (let i = 0; i < 40 && place(hi * 1.25, false); i++) hi *= 1.25; lo = hi; hi *= 1.25; }
    else { let i = 0; while (i < 40 && !place(hi * 0.5, false)) { hi *= 0.5; i++; } if (i >= 40) return null; lo = hi * 0.5; }
    for (let it = 0; it < 9; it++) { const mid = (lo + hi) / 2; if (place(mid, false)) lo = mid; else hi = mid; }
    if (commit) place(lo, true);
    return { scale: lo, G, padPx };
  };
  const tries = [];
  for (let pp = padPx; ; pp = Math.max(1, Math.floor(pp / 2))) { tries.push([pp, Math.max(1, pp, R / 512)]); if (pp === padPx) tries.push([pp, Math.max(1, R / 512)]); if (pp <= 1) break; }
  let chosen = null;
  if (opts.texelsPerMeter) for (const [pp, cp] of tries) { chosen = attempt(pp, cp, true, opts.texelsPerMeter / R); if (chosen) break; }
  if (!chosen) {
    let best = null;
    for (const [pp, cp] of tries) {
      const r = attempt(pp, cp, false);
      if (r && (!best || r.scale > best.scale * 1.15)) best = { ...r, cp };
      if (best && best.padPx === padPx && total * best.scale * best.scale >= 0.3) break;
    }
    if (!best) throw new Error(`unwrap atlas: ${charts.length} charts do not fit in ${R} px even with 1 px of padding: raise resolution or join charts (angle, crease)`);
    chosen = attempt(best.padPx, best.cp, true);
  }
  const { scale, G } = chosen;
  const cell = 1 / G;
  for (const ch of charts) {
    const { x, y, rot, off } = ch.cell;
    for (let i = 0; i < ch.uv.length / 2; i++) {
      let u = ch.uv[i * 2] * scale, v = ch.uv[i * 2 + 1] * scale;
      const q = turn(ch, u / scale, v / scale, rot); u = q[0] * scale; v = q[1] * scale;
      ch.uv[i * 2] = (x + off[0]) * cell + u; ch.uv[i * 2 + 1] = (y + off[1]) * cell + v;
    }
  }
  const used = charts.reduce((s, ch) => s + ch.area, 0) * scale * scale;
  return { uvPerMeter: +scale.toFixed(5), texelsPerMeter: Math.round(scale * R), fill: +(used).toFixed(3), fits: true, padding: chosen.padPx };
}
function turn(ch, u, v, rot) { return rot === 1 ? [ch.h - v, u] : rot === 2 ? [ch.w - u, ch.h - v] : rot === 3 ? [v, ch.w - u] : [u, v]; }
function chartMask(ch, k, rot, dil) {
  const W = rot & 1 ? ch.h : ch.w, H = rot & 1 ? ch.w : ch.h, w = Math.ceil(W * k) + 2 * dil + 1, h = Math.ceil(H * k) + 2 * dil + 1;
  const grid = new Uint8Array(w * h), P = (i) => { const q = turn(ch, ch.uv[i * 2], ch.uv[i * 2 + 1], rot); return [q[0] * k + dil, q[1] * k + dil]; };
  for (const [a, b, c] of ch.tris) {
    const A = P(a), B = P(b), C = P(c);
    const x0 = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))), x1 = Math.min(w - 1, Math.floor(Math.max(A[0], B[0], C[0])));
    const y0 = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))), y1 = Math.min(h - 1, Math.floor(Math.max(A[1], B[1], C[1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (!grid[y * w + x] && triBox(A, B, C, x, y)) grid[y * w + x] = 1;
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!grid[y * w + x]) continue;
    for (let dy = -dil; dy <= dil; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; out.fill(1, yy * w + Math.max(0, x - dil), yy * w + Math.min(w - 1, x + dil) + 1); }
  }
  const rows = [];
  for (let y = 0; y < h; y++) { const runs = []; let s = -1; for (let x = 0; x <= w; x++) { const on = x < w && out[y * w + x]; if (on && s < 0) s = x; else if (!on && s >= 0) { runs.push([s, x - 1]); s = -1; } } rows.push(runs); }
  return { w, h, rows, off: [dil, dil] };
}
function triBox(A, B, C, x, y) {
  const ax = [A, B, C];
  if (ax.some((p) => p[0] >= x && p[0] <= x + 1 && p[1] >= y && p[1] <= y + 1)) return true;
  const inside = (px, py) => { const d1 = (B[0] - A[0]) * (py - A[1]) - (B[1] - A[1]) * (px - A[0]), d2 = (C[0] - B[0]) * (py - B[1]) - (C[1] - B[1]) * (px - B[0]), d3 = (A[0] - C[0]) * (py - C[1]) - (A[1] - C[1]) * (px - C[0]); return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0); };
  if (inside(x, y) || inside(x + 1, y) || inside(x, y + 1) || inside(x + 1, y + 1) || inside(x + 0.5, y + 0.5)) return true;
  const seg = (p, q) => { for (let t = 0; t <= 8; t++) { const px = p[0] + (q[0] - p[0]) * t / 8, py = p[1] + (q[1] - p[1]) * t / 8; if (px >= x && px <= x + 1 && py >= y && py <= y + 1) return true; } return false; };
  return seg(A, B) || seg(B, C) || seg(C, A);
}
function firstFit(occ, G, mask, yLimit) {
  const { w, h, rows } = mask;
  for (let y = 0; y + h <= G && y + h <= yLimit; y++) {
    for (let x = 0; x + w <= G;) {
      let next = -1;
      for (let r = 0; r < h && next < 0; r++) {
        const base = (y + r) * G;
        for (const [a, b] of rows[r]) {
          for (let i = x + a; i <= x + b; i++) if (occ[base + i]) { let e = i; while (e < G && occ[base + e]) e++; next = e - a; break; }
          if (next >= 0) break;
        }
      }
      if (next < 0) return { x, y };
      x = Math.max(x + 1, next);
    }
  }
  return null;
}
function convexHull(uv) {
  const pts = []; for (let i = 0; i < uv.length; i += 2) pts.push([uv[i], uv[i + 1]]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const crossz = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) { while (lower.length >= 2 && crossz(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && crossz(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  upper.pop(); lower.pop();
  const h = lower.concat(upper); return h.length ? h : pts.slice(0, 1);
}
