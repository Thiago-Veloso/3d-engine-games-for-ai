export class MeshDistance {
  constructor(data) {
    const S = data.positions ? 3 : (data.stride || 12), src = data.positions || data.vertices, idx = data.indices;
    const map = new Map(), P = [], remap = new Int32Array(src.length / S);
    let size = 0; for (let i = 0; i < src.length; i++) if (i % S < 3) size = Math.max(size, Math.abs(src[i]));
    const q = (size || 1) * 1e-7;
    for (let i = 0; i < src.length / S; i++) {
      const k = `${Math.round(src[i * S] / q)},${Math.round(src[i * S + 1] / q)},${Math.round(src[i * S + 2] / q)}`;
      let v = map.get(k); if (v === undefined) { v = P.length / 3; map.set(k, v); P.push(src[i * S], src[i * S + 1], src[i * S + 2]); } remap[i] = v;
    }
    const T = [], from = [];
    for (let t = 0; t < idx.length; t += 3) { const a = remap[idx[t]], b = remap[idx[t + 1]], c = remap[idx[t + 2]]; if (a !== b && b !== c && a !== c) { T.push(a, b, c); from.push(t / 3); } }
    this.P = Float64Array.from(P); this.T = Int32Array.from(T); this.source = Int32Array.from(from);
    const nt = T.length / 3, P2 = this.P;
    this.FN = new Float64Array(nt * 3); this.VN = new Float64Array(P2.length); this.EN = new Map();
    for (let t = 0; t < nt; t++) {
      const ids = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
      const n = cross(sub(P2, ids[1], ids[0]), sub(P2, ids[2], ids[0])), l = Math.hypot(...n) || 1;
      n[0] /= l; n[1] /= l; n[2] /= l; this.FN.set(n, t * 3);
      for (let k = 0; k < 3; k++) {
        const a = ids[k], b = ids[(k + 1) % 3], c = ids[(k + 2) % 3];
        const u = norm(sub(P2, b, a)), v = norm(sub(P2, c, a)), ang = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])));
        for (let j = 0; j < 3; j++) this.VN[a * 3 + j] += n[j] * ang;
        const ek = a < b ? a * 4294967296 + b : b * 4294967296 + a, e = this.EN.get(ek) || [0, 0, 0];
        e[0] += n[0]; e[1] += n[1]; e[2] += n[2]; this.EN.set(ek, e);
      }
    }
    this.build();
  }
  build() {
    const T = this.T, P = this.P, nt = T.length / 3, order = new Int32Array(nt).map((_, i) => i), C = new Float64Array(nt * 3), nodes = [];
    for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) C[t * 3 + k] = (P[T[t * 3] * 3 + k] + P[T[t * 3 + 1] * 3 + k] + P[T[t * 3 + 2] * 3 + k]) / 3;
    const make = (lo, hi) => {
      const id = nodes.length / 8; nodes.push(0, 0, 0, 0, 0, 0, 0, 0);
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = lo; i < hi; i++) for (let c = 0; c < 3; c++) { const v = T[order[i] * 3 + c] * 3; for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], P[v + k]); max[k] = Math.max(max[k], P[v + k]); } }
      nodes.splice(id * 8, 6, ...min, ...max);
      if (hi - lo <= 4) { nodes[id * 8 + 6] = lo; nodes[id * 8 + 7] = -(hi - lo); return id; }
      const ax = [0, 1, 2].reduce((a, k) => (max[k] - min[k] > max[a] - min[a] ? k : a), 0);
      const part = order.subarray(lo, hi).sort((a, b) => C[a * 3 + ax] - C[b * 3 + ax]);
      void part;
      const mid = (lo + hi) >> 1;
      const l = make(lo, mid), r = make(mid, hi);
      nodes[id * 8 + 6] = l; nodes[id * 8 + 7] = r;
      return id;
    };
    if (nt) make(0, nt);
    this.nodes = Float64Array.from(nodes); this.order = order;
  }
  distance(x, y, z) {
    const N = this.nodes, best = this.best || (this.best = { d2: 0, t: -1, feat: 0, a: 0, b: 0, px: 0, py: 0, pz: 0 }), stack = this.stack || (this.stack = new Int32Array(512));
    if (!N.length) return Infinity;
    best.d2 = Infinity;
    let sp = 0; stack[sp++] = 0;
    while (sp) {
      const id = stack[--sp], o = id * 8;
      if (boxDist2(N, o, x, y, z) >= best.d2) continue;
      if (N[o + 7] < 0) { for (let i = N[o + 6], e = i - N[o + 7]; i < e; i++) this.closest(this.order[i], x, y, z, best); continue; }
      const l = N[o + 6], r = N[o + 7], dl = boxDist2(N, l * 8, x, y, z), dr = boxDist2(N, r * 8, x, y, z);
      if (dl < dr) { if (dr < best.d2) stack[sp++] = r; stack[sp++] = l; } else { if (dl < best.d2) stack[sp++] = l; stack[sp++] = r; }
    }
    let nx, ny, nz;
    if (best.feat === 0) { nx = this.FN[best.t * 3]; ny = this.FN[best.t * 3 + 1]; nz = this.FN[best.t * 3 + 2]; }
    else if (best.feat === 1) { const a = best.a, b = best.b, e = this.EN.get(a < b ? a * 4294967296 + b : b * 4294967296 + a) || [0, 1, 0]; nx = e[0]; ny = e[1]; nz = e[2]; }
    else { nx = this.VN[best.a * 3]; ny = this.VN[best.a * 3 + 1]; nz = this.VN[best.a * 3 + 2]; }
    const ln = this.lastNormal || (this.lastNormal = new Float64Array(3)); ln[0] = nx; ln[1] = ny; ln[2] = nz;
    const d = Math.sqrt(best.d2), s = (x - best.px) * nx + (y - best.py) * ny + (z - best.pz) * nz;
    return s < 0 ? -d : d;
  }
  closest(t, x, y, z, best) {
    const T = this.T, P = this.P, ia = T[t * 3], ib = T[t * 3 + 1], ic = T[t * 3 + 2];
    const ax = P[ia * 3], ay = P[ia * 3 + 1], az = P[ia * 3 + 2], bx = P[ib * 3], by = P[ib * 3 + 1], bz = P[ib * 3 + 2], cx = P[ic * 3], cy = P[ic * 3 + 1], cz = P[ic * 3 + 2];
    const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az, apx = x - ax, apy = y - ay, apz = z - az;
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    let px, py, pz, feat, fa = 0, fb = 0;
    if (d1 <= 0 && d2 <= 0) { px = ax; py = ay; pz = az; feat = 2; fa = ia; }
    else {
      const bpx = x - bx, bpy = y - by, bpz = z - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
      if (d3 >= 0 && d4 <= d3) { px = bx; py = by; pz = bz; feat = 2; fa = ib; }
      else {
        const vc = d1 * d4 - d3 * d2;
        if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); px = ax + abx * v; py = ay + aby * v; pz = az + abz * v; feat = 1; fa = ia; fb = ib; }
        else {
          const cpx = x - cx, cpy = y - cy, cpz = z - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
          if (d6 >= 0 && d5 <= d6) { px = cx; py = cy; pz = cz; feat = 2; fa = ic; }
          else {
            const vb = d5 * d2 - d1 * d6;
            if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); px = ax + acx * w; py = ay + acy * w; pz = az + acz * w; feat = 1; fa = ia; fb = ic; }
            else {
              const va = d3 * d6 - d5 * d4;
              if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); px = bx + (cx - bx) * w; py = by + (cy - by) * w; pz = bz + (cz - bz) * w; feat = 1; fa = ib; fb = ic; }
              else { const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; px = ax + abx * v + acx * w; py = ay + aby * v + acy * w; pz = az + abz * v + acz * w; feat = 0; }
            }
          }
        }
      }
    }
    const d2b = (x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2;
    if (d2b < best.d2) { best.d2 = d2b; best.t = t; best.feat = feat; best.a = fa; best.b = fb; best.px = px; best.py = py; best.pz = pz; }
  }
  bounds() {
    const N = this.nodes; return N.length ? { min: [N[0], N[1], N[2]], max: [N[3], N[4], N[5]] } : null;
  }
  ray(ox, oy, oz, dx, dy, dz, maxT = Infinity) {
    const N = this.nodes, T = this.T, P = this.P, stack = this.rayStack || (this.rayStack = new Int32Array(512));
    if (!N.length) return null;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let best = maxT, hit = -1, sp = 0; stack[sp++] = 0;
    while (sp) {
      const o = stack[--sp] * 8;
      let t0 = (N[o] - ox) * ix, t1 = (N[o + 3] - ox) * ix, lo = Math.min(t0, t1), hi = Math.max(t0, t1);
      t0 = (N[o + 1] - oy) * iy; t1 = (N[o + 4] - oy) * iy; lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
      t0 = (N[o + 2] - oz) * iz; t1 = (N[o + 5] - oz) * iz; lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
      if (!(hi >= Math.max(lo, 0) && lo <= best)) continue;
      if (N[o + 7] < 0) {
        for (let i = N[o + 6], e = i - N[o + 7]; i < e; i++) {
          const t = this.order[i], a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3;
          const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2], e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-14) continue;
          const inv = 1 / det, sx = ox - P[a], sy = oy - P[a + 1], sz = oz - P[a + 2], u = (sx * px + sy * py + sz * pz) * inv;
          if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (dx * qx + dy * qy + dz * qz) * inv;
          if (v < 0 || u + v > 1) continue;
          const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (tt >= 0 && tt < best) { best = tt; hit = t; }
        }
        continue;
      }
      stack[sp++] = N[o + 6]; stack[sp++] = N[o + 7];
    }
    return hit < 0 ? null : { t: best, triangle: this.source[hit], normal: [this.FN[hit * 3], this.FN[hit * 3 + 1], this.FN[hit * 3 + 2]] };
  }
}

function boxDist2(N, o, x, y, z) {
  const dx = Math.max(N[o] - x, 0, x - N[o + 3]), dy = Math.max(N[o + 1] - y, 0, y - N[o + 4]), dz = Math.max(N[o + 2] - z, 0, z - N[o + 5]);
  return dx * dx + dy * dy + dz * dz;
}
const sub = (P, a, b) => [P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
