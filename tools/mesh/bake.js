import { compile } from './sdf.js';
import { rng } from '../noise.js';

export function bake(low, high, opts = {}) {
  const t0 = Date.now(), tile = bakeTile(low, high, opts);
  const r = bakeFinish([tile], opts);
  r.stats.ms = Date.now() - t0;
  return r;
}

export function bakeTile(low, high, opts = {}) {
  const t0 = Date.now(), size = opts.size || 512, S = low.stride || 12, V = low.vertices, I = low.indices, attrs = low.attributes || [];
  const [row0, row1] = opts.rows || [0, size];
  const hasT = attrs.includes('tangent'), useUv2 = (opts.uv || 'uv2') === 'uv2' && attrs.includes('uv2');
  const uvOff = useUv2 ? 12 + (hasT ? 4 : 0) : 6;
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < V.length; i += S) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], V[i + k]); mx[k] = Math.max(mx[k], V[i + k]); }
  const diag = Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1;
  const dist = opts.distance ?? diag * 0.02, maxDist = opts.maxDistance ?? dist * 4, aoDist = opts.aoDistance ?? diag * 0.08, aoN = opts.ao === false ? 0 : (opts.aoSamples ?? 24);
  const src = high.sdf ? sdfSource(high.sdf, diag) : meshSource(high);
  const rows = row1 - row0, n = rows * size;
  const nrm = new Uint8Array(n * 4), orm = new Uint8Array(n * 4), filled = new Uint8Array(n), ao = new Float32Array(n), P3 = new Float32Array(n * 3), N3 = new Float32Array(n * 3);
  const dirs = hemisphere(aoN, rng(opts.seed || 1)), seed = (opts.seed || 1) >>> 0;
  let texels = 0, hits = 0, recovered = 0;
  const P = [0, 0, 0], N = [0, 0, 0];
  for (let t = 0; t < I.length; t += 3) {
    const ia = I[t] * S, ib = I[t + 1] * S, ic = I[t + 2] * S;
    const ua = [V[ia + uvOff] * size, V[ia + uvOff + 1] * size], ub = [V[ib + uvOff] * size, V[ib + uvOff + 1] * size], uc = [V[ic + uvOff] * size, V[ic + uvOff + 1] * size];
    const area = (ub[0] - ua[0]) * (uc[1] - ua[1]) - (uc[0] - ua[0]) * (ub[1] - ua[1]);
    if (Math.abs(area) < 1e-12) continue;
    const y0 = Math.max(row0, Math.floor(Math.min(ua[1], ub[1], uc[1]))), y1 = Math.min(row1 - 1, Math.ceil(Math.max(ua[1], ub[1], uc[1])));
    if (y0 > y1) continue;
    const e1 = [V[ib] - V[ia], V[ib + 1] - V[ia + 1], V[ib + 2] - V[ia + 2]], e2 = [V[ic] - V[ia], V[ic + 1] - V[ia + 1], V[ic + 2] - V[ia + 2]];
    const d1 = [(ub[0] - ua[0]) / size, (ub[1] - ua[1]) / size], d2 = [(uc[0] - ua[0]) / size, (uc[1] - ua[1]) / size];
    const x0 = Math.max(0, Math.floor(Math.min(ua[0], ub[0], uc[0]))), x1 = Math.min(size - 1, Math.ceil(Math.max(ua[0], ub[0], uc[0])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      let w1 = ((px - ua[0]) * (uc[1] - ua[1]) - (uc[0] - ua[0]) * (py - ua[1])) / area;
      let w2 = ((ub[0] - ua[0]) * (py - ua[1]) - (px - ua[0]) * (ub[1] - ua[1])) / area;
      let w0 = 1 - w1 - w2;
      const e = -1e-4;
      if (w0 < e || w1 < e || w2 < e) continue;
      const k = (y - row0) * size + x;
      if (filled[k]) continue;
      w0 = Math.max(0, w0); w1 = Math.max(0, w1); w2 = Math.max(0, w2);
      for (let c = 0; c < 3; c++) { P[c] = V[ia + c] * w0 + V[ib + c] * w1 + V[ic + c] * w2; N[c] = V[ia + 3 + c] * w0 + V[ib + 3 + c] * w1 + V[ic + 3 + c] * w2; }
      norm(N);
      const F = cotFrame(N, e1, e2, d1, d2);
      texels++;
      let hit = null, cage = dist;
      for (; cage <= maxDist * 1.0001 && !hit; cage *= 2) hit = src.ray([P[0] + N[0] * cage, P[1] + N[1] * cage, P[2] + N[2] * cage], [-N[0], -N[1], -N[2]], cage * 2);
      if (hit && cage > dist * 2.0001) recovered++;
      else if (hit) hits++;
      if (!hit && opts.nearest !== false) { hit = src.nearest(P, maxDist); if (hit) { recovered++; hit.t = cage; } }
      let hn = N, off = 0;
      if (hit) { hn = hit.n; off = Math.max(-dist, Math.min(dist, (hit.p[0] - P[0]) * N[0] + (hit.p[1] - P[1]) * N[1] + (hit.p[2] - P[2]) * N[2])); }
      let q;
      if (opts.space === 'object') { q = hn.slice(); norm(q); }
      else { const tn = solve(F, hn); if (tn && tn[2] <= 0.02) tn[2] = 0.02; q = tn || [0, 0, 1]; norm(q); }
      nrm[k * 4] = enc(q[0]); nrm[k * 4 + 1] = enc(q[1]); nrm[k * 4 + 2] = enc(q[2]); nrm[k * 4 + 3] = 255;
      let a = 1;
      if (hit && aoN && src.ao) a = src.ao(hit.p, hit.n, aoDist);
      else if (hit && aoN) {
        const p = hit.p, n2 = hit.n, eps = diag * 1e-4;
        const tb = basis(n2), rot = hash01((y * size + x) ^ seed) * Math.PI * 2, ca = Math.cos(rot), sa = Math.sin(rot);
        let occ = 0;
        for (const d of dirs) {
          const dx = d[0] * ca - d[1] * sa, dy = d[0] * sa + d[1] * ca;
          const w = [tb[0][0] * dx + tb[1][0] * dy + n2[0] * d[2], tb[0][1] * dx + tb[1][1] * dy + n2[1] * d[2], tb[0][2] * dx + tb[1][2] * dy + n2[2] * d[2]];
          if (src.ray([p[0] + n2[0] * eps, p[1] + n2[1] * eps, p[2] + n2[2] * eps], w, aoDist, true)) occ++;
        }
        a = 1 - occ / dirs.length;
      }
      ao[k] = a;
      orm[k * 4] = Math.round(a * 255); orm[k * 4 + 1] = 255; orm[k * 4 + 2] = 0;
      orm[k * 4 + 3] = Math.round(Math.min(1, Math.max(0, 0.5 + off / (2 * dist))) * 255);
      const fp = hit ? hit.p : P, fn = hit ? hit.n : N;
      for (let c = 0; c < 3; c++) { P3[k * 3 + c] = fp[c]; N3[k * 3 + c] = fn[c]; }
      filled[k] = 1;
    }
  }
  return { size, rows: [row0, row1], nrm, orm, filled, ao, P: P3, N: N3, texelSize: diag, stats: { texels, hits, recovered, missed: texels - hits - recovered, distance: dist, aoSamples: aoN, rays: !src.ao, ms: Date.now() - t0 } };
}

export function bakeFinish(tiles, opts = {}) {
  const size = tiles[0].size, n = size * size, nrm = new Uint8Array(n * 4), orm = new Uint8Array(n * 4), filled = new Uint8Array(n), ao = new Float32Array(n), P = new Float32Array(n * 3), N = new Float32Array(n * 3);
  const st = { texels: 0, hits: 0, recovered: 0, missed: 0, ms: 0 };
  for (const t of tiles) {
    const o = t.rows[0] * size;
    nrm.set(t.nrm, o * 4); orm.set(t.orm, o * 4); filled.set(t.filled, o); ao.set(t.ao, o); P.set(t.P, o * 3); N.set(t.N, o * 3);
    for (const k in st) st[k] += t.stats[k] || 0;
  }
  const aoN = tiles[0].stats.aoSamples, denoise = opts.denoise ?? (tiles[0].stats.rays && aoN > 0 && aoN < 256);
  if (denoise) {
    const radius = opts.denoiseRadius ?? Math.max(1, Math.round(Math.sqrt(16 / Math.max(4, aoN)) * 1.2)), out = filterAO(ao, filled, P, N, size, radius);
    for (let k = 0; k < n; k++) if (filled[k]) orm[k * 4] = Math.round(Math.min(1, Math.max(0, out[k])) * 255);
  }
  dilate([nrm, orm], filled, size, opts.padding ?? 4, [[128, 128, 255, 255], [255, 255, 0, 128]]);
  return { normal: { width: size, height: size, data: nrm }, orm: { width: size, height: size, data: orm },
    stats: { size, texels: st.texels, hits: st.hits, recovered: st.recovered, missed: st.missed, coverage: +(st.texels / n).toFixed(3), distance: +tiles[0].stats.distance.toFixed(4), aoSamples: aoN, denoised: !!denoise, tiles: tiles.length, cpuMs: st.ms } };
}

function filterAO(ao, filled, P, N, size, radius) {
  const out = new Float32Array(ao.length), tmp = new Float32Array(ao.length);
  const gaps = [];
  for (let y = 0; y < size; y += 3) for (let x = 0; x + 1 < size; x += 3) { const k = y * size + x; if (filled[k] && filled[k + 1]) gaps.push(Math.hypot(P[k * 3] - P[k * 3 + 3], P[k * 3 + 1] - P[k * 3 + 4], P[k * 3 + 2] - P[k * 3 + 5])); }
  gaps.sort((a, b) => a - b);
  const spacing = gaps.length ? gaps[gaps.length >> 1] : 1e-3;
  const sp2 = 1 / (2 * (spacing * radius) ** 2), sx2 = 1 / (2 * (radius * 0.6) ** 2);
  const pass = (srcA, dst, dx, dy) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const k = y * size + x; if (!filled[k]) continue;
      let s = 0, w = 0;
      for (let i = -radius; i <= radius; i++) {
        const xx = x + dx * i, yy = y + dy * i; if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
        const q = yy * size + xx; if (!filled[q]) continue;
        const dp = (P[q * 3] - P[k * 3]) ** 2 + (P[q * 3 + 1] - P[k * 3 + 1]) ** 2 + (P[q * 3 + 2] - P[k * 3 + 2]) ** 2;
        const nd = N[q * 3] * N[k * 3] + N[q * 3 + 1] * N[k * 3 + 1] + N[q * 3 + 2] * N[k * 3 + 2];
        if (nd <= 0.8) continue;
        const wt = Math.exp(-i * i * sx2 - dp * sp2) * (nd - 0.8) * 5;
        s += srcA[q] * wt; w += wt;
      }
      dst[k] = w > 0 ? s / w : srcA[k];
    }
  };
  pass(ao, tmp, 1, 0); pass(tmp, out, 0, 1);
  return out;
}
const hash01 = (x) => { x = Math.imul(x ^ (x >>> 16), 0x7feb352d); x = Math.imul(x ^ (x >>> 15), 0x846ca68b); x ^= x >>> 16; return (x >>> 0) / 4294967296; };

const enc = (x) => Math.round(Math.min(1, Math.max(-1, x)) * 127.5 + 127.5);
function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= l; v[1] /= l; v[2] /= l; return v; }
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function cotFrame(N, dp1, dp2, du1, du2) {
  const dp2perp = cross(dp2, N), dp1perp = cross(N, dp1);
  const T = [0, 1, 2].map((c) => dp2perp[c] * du1[0] + dp1perp[c] * du2[0]), B = [0, 1, 2].map((c) => dp2perp[c] * du1[1] + dp1perp[c] * du2[1]);
  const det = dot(dp1, dp2perp), inv = (det >= 0 ? 1 : -1) / Math.sqrt(Math.max(dot(T, T), dot(B, B), 1e-24));
  return [T.map((x) => x * inv), B.map((x) => x * inv), N];
}
function solve(F, n) {
  const [a, b, c] = F, det = dot(a, cross(b, c));
  if (Math.abs(det) < 1e-12) return null;
  return [dot(n, cross(b, c)) / det, dot(a, cross(n, c)) / det, dot(a, cross(b, n)) / det];
}
function basis(n) {
  const a = Math.abs(n[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0], t = norm(cross(a, n)), b = cross(n, t);
  return [t, b];
}
function hemisphere(n, r) {
  const out = [], s = Math.max(1, Math.round(Math.sqrt(n)));
  for (let i = 0; i < n; i++) {
    const u = ((i % s) + r()) / s, v = ((Math.floor(i / s) % s) + r()) / s, a = 2 * Math.PI * u, rr = Math.sqrt(v);
    out.push([Math.cos(a) * rr, Math.sin(a) * rr, Math.sqrt(Math.max(0, 1 - v))]);
  }
  return out;
}
function dilate(maps, filled, size, rings, empty) {
  let cur = filled;
  for (let it = 0; it < rings; it++) {
    const next = cur.slice();
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const k = y * size + x; if (cur[k]) continue;
      const sum = maps.map(() => [0, 0, 0, 0]); let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
        const q = yy * size + xx; if (!cur[q]) continue;
        n++; maps.forEach((m, i) => { for (let c = 0; c < 4; c++) sum[i][c] += m[q * 4 + c]; });
      }
      if (!n) continue;
      maps.forEach((m, i) => { for (let c = 0; c < 4; c++) m[k * 4 + c] = Math.round(sum[i][c] / n); });
      next[k] = 1;
    }
    cur = next;
  }
  for (let k = 0; k < size * size; k++) if (!cur[k]) maps.forEach((m, i) => { for (let c = 0; c < 4; c++) m[k * 4 + c] = empty[i][c]; });
}

function meshSource(d) {
  const S = d.stride || 12, V = d.vertices, I = d.indices, nt = I.length / 3;
  const C = new Float32Array(nt * 3), order = new Int32Array(nt).map((_, i) => i), nodes = [];
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) C[t * 3 + k] = (V[I[t * 3] * S + k] + V[I[t * 3 + 1] * S + k] + V[I[t * 3 + 2] * S + k]) / 3;
  const make = (lo, hi) => {
    const id = nodes.length / 8; nodes.push(0, 0, 0, 0, 0, 0, 0, 0);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = lo; i < hi; i++) for (let c = 0; c < 3; c++) { const v = I[order[i] * 3 + c] * S; for (let k = 0; k < 3; k++) { if (V[v + k] < min[k]) min[k] = V[v + k]; if (V[v + k] > max[k]) max[k] = V[v + k]; } }
    for (let k = 0; k < 3; k++) { nodes[id * 8 + k] = min[k]; nodes[id * 8 + 3 + k] = max[k]; }
    if (hi - lo <= 4) { nodes[id * 8 + 6] = lo; nodes[id * 8 + 7] = -(hi - lo); return id; }
    const ax = [0, 1, 2].reduce((a, k) => (max[k] - min[k] > max[a] - min[a] ? k : a), 0);
    const part = order.subarray(lo, hi); part.sort((a, b) => C[a * 3 + ax] - C[b * 3 + ax]);
    const mid = (lo + hi) >> 1, l = make(lo, mid), r = make(mid, hi);
    nodes[id * 8 + 6] = l; nodes[id * 8 + 7] = r;
    return id;
  };
  if (nt) make(0, nt);
  const N = Float32Array.from(nodes), stack = new Int32Array(256);
  const slab = (o, inv, b, tmax) => {
    let t0 = 0, t1 = tmax;
    for (let k = 0; k < 3; k++) {
      let a = (N[b + k] - o[k]) * inv[k], c = (N[b + 3 + k] - o[k]) * inv[k];
      if (a > c) { const s = a; a = c; c = s; }
      if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) return false;
    }
    return true;
  };
  const closest = (p, a, b, c) => {
    const ab = [V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]], ac = [V[c] - V[a], V[c + 1] - V[a + 1], V[c + 2] - V[a + 2]], ap = [p[0] - V[a], p[1] - V[a + 1], p[2] - V[a + 2]];
    const d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
    const bp = [p[0] - V[b], p[1] - V[b + 1], p[2] - V[b + 2]], d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [1 - v, v, 0]; }
    const cp = [p[0] - V[c], p[1] - V[c + 1], p[2] - V[c + 2]], d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [1 - w, 0, w]; }
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return [0, 1 - w, w]; }
    const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; return [1 - v - w, v, w];
  };
  const boxDist2 = (p, b) => { let d = 0; for (let k = 0; k < 3; k++) { const e = Math.max(N[b + k] - p[k], 0, p[k] - N[b + 3 + k]); d += e * e; } return d; };
  return {
    nearest(p, maxD) {
      if (!nt) return null;
      let best = maxD * maxD, bt = -1, bw = null, sp = 0;
      stack[sp++] = 0;
      while (sp) {
        const id = stack[--sp], b = id * 8;
        if (boxDist2(p, b) >= best) continue;
        if (N[b + 7] < 0) {
          for (let i = N[b + 6], e = i - N[b + 7]; i < e; i++) {
            const t = order[i], a = I[t * 3] * S, bb = I[t * 3 + 1] * S, c = I[t * 3 + 2] * S, w = closest(p, a, bb, c);
            const q = [0, 1, 2].map((k) => V[a + k] * w[0] + V[bb + k] * w[1] + V[c + k] * w[2]), d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
            if (d < best) { best = d; bt = t; bw = w; }
          }
          continue;
        }
        stack[sp++] = N[b + 6]; stack[sp++] = N[b + 7];
      }
      if (bt < 0) return null;
      const a = I[bt * 3] * S, b2 = I[bt * 3 + 1] * S, c = I[bt * 3 + 2] * S;
      const n = norm([0, 1, 2].map((k) => V[a + 3 + k] * bw[0] + V[b2 + 3 + k] * bw[1] + V[c + 3 + k] * bw[2]));
      return { t: Math.sqrt(best), p: [0, 1, 2].map((k) => V[a + k] * bw[0] + V[b2 + k] * bw[1] + V[c + k] * bw[2]), n };
    },
    ray(o, dir, tmax, any = false) {
      if (!nt) return null;
      const inv = [1 / (dir[0] || 1e-20), 1 / (dir[1] || 1e-20), 1 / (dir[2] || 1e-20)];
      let best = tmax, bt = -1, bu = 0, bv = 0, sp = 0;
      stack[sp++] = 0;
      while (sp) {
        const id = stack[--sp], b = id * 8;
        if (!slab(o, inv, b, best)) continue;
        if (N[b + 7] < 0) {
          for (let i = N[b + 6], e = i - N[b + 7]; i < e; i++) {
            const t = order[i], a = I[t * 3] * S, bb = I[t * 3 + 1] * S, c = I[t * 3 + 2] * S;
            const e1x = V[bb] - V[a], e1y = V[bb + 1] - V[a + 1], e1z = V[bb + 2] - V[a + 2], e2x = V[c] - V[a], e2y = V[c + 1] - V[a + 1], e2z = V[c + 2] - V[a + 2];
            const px = dir[1] * e2z - dir[2] * e2y, py = dir[2] * e2x - dir[0] * e2z, pz = dir[0] * e2y - dir[1] * e2x, det = e1x * px + e1y * py + e1z * pz;
            if (Math.abs(det) < 1e-14) continue;
            const id2 = 1 / det, tx = o[0] - V[a], ty = o[1] - V[a + 1], tz = o[2] - V[a + 2], u = (tx * px + ty * py + tz * pz) * id2;
            if (u < 0 || u > 1) continue;
            const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * id2;
            if (v < 0 || u + v > 1) continue;
            const tt = (e2x * qx + e2y * qy + e2z * qz) * id2;
            if (tt > 0 && tt < best) { if (any) return true; best = tt; bt = t; bu = u; bv = v; }
          }
          continue;
        }
        stack[sp++] = N[b + 6]; stack[sp++] = N[b + 7];
      }
      if (bt < 0) return null;
      const a = I[bt * 3] * S, b2 = I[bt * 3 + 1] * S, c = I[bt * 3 + 2] * S, w0 = 1 - bu - bv;
      const n = [0, 1, 2].map((k) => V[a + 3 + k] * w0 + V[b2 + 3 + k] * bu + V[c + 3 + k] * bv);
      norm(n);
      return { t: best, p: [o[0] + dir[0] * best, o[1] + dir[1] * best, o[2] + dir[2] * best], n };
    },
  };
}
function sdfSource(node, diag) {
  const f = compile(node).dist, eps = diag * 2e-4;
  const grad = (p) => norm([f(p[0] + eps, p[1], p[2]) - f(p[0] - eps, p[1], p[2]), f(p[0], p[1] + eps, p[2]) - f(p[0], p[1] - eps, p[2]), f(p[0], p[1], p[2] + eps) - f(p[0], p[1], p[2] - eps)]);
  return {
    nearest(p, maxD) {
      let q = p.slice();
      for (let i = 0; i < 8; i++) { const d = f(q[0], q[1], q[2]), g = grad(q); q = [q[0] - g[0] * d, q[1] - g[1] * d, q[2] - g[2] * d]; if (Math.abs(d) < eps) break; }
      const t = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      return t <= maxD && Math.abs(f(q[0], q[1], q[2])) < eps * 4 ? { t, p: q, n: grad(q) } : null;
    },
    ao(p, n, reach) {
      let occ = 0, w = 1, sum = 0;
      for (let i = 1; i <= 6; i++) {
        const h = reach * i / 6, d = Math.max(0, f(p[0] + n[0] * h, p[1] + n[1] * h, p[2] + n[2] * h));
        occ += (h - Math.min(d, h)) / h * w; sum += w; w *= 0.7;
      }
      return Math.min(1, Math.max(0, 1 - occ / sum * 1.6));
    },
    ray(o, dir, tmax, any = false) {
      let t = 0;
      const start = f(o[0], o[1], o[2]);
      if (any && start < 0) return true;
      for (let i = 0; i < 128 && t < tmax; i++) {
        const p = [o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t], d = f(p[0], p[1], p[2]);
        if (d < eps) { if (any) return true; return { t, p, n: grad(p) }; }
        t += Math.max(d * 0.9, eps);
      }
      return any ? false : null;
    },
  };
}
