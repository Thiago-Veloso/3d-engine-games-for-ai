const BINS = 16, MAX_DEPTH = 44;

function octPack(x, y, z) {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l, v = y / l;
  if (z < 0) { const pu = u, pv = v; u = (1 - Math.abs(pv)) * (pu >= 0 ? 1 : -1); v = (1 - Math.abs(pu)) * (pv >= 0 ? 1 : -1); }
  const qu = Math.round(Math.max(-1, Math.min(1, u)) * 32767) & 0xffff, qv = Math.round(Math.max(-1, Math.min(1, v)) * 32767) & 0xffff;
  return (qu | (qv << 16)) >>> 0;
}

export function buildBVH(vertexBytes, stride, indices, { maxLeaf = 4, skin = false } = {}) {
  const t0 = performance.now();
  const vf = new Float32Array(vertexBytes, 0, vertexBytes.byteLength >> 2), sw = stride >> 2;
  const n = (indices.length / 3) | 0;
  const tb = new Float32Array(n * 6), cen = new Float32Array(n * 3), order = new Uint32Array(n);
  for (let t = 0; t < n; t++) {
    const a = indices[t * 3] * sw, b = indices[t * 3 + 1] * sw, c = indices[t * 3 + 2] * sw;
    for (let k = 0; k < 3; k++) {
      const x = vf[a + k], y = vf[b + k], z = vf[c + k];
      const lo = Math.min(x, y, z), hi = Math.max(x, y, z);
      tb[t * 6 + k] = lo; tb[t * 6 + 3 + k] = hi; cen[t * 3 + k] = (lo + hi) * 0.5;
    }
    order[t] = t;
  }
  const cap = Math.max(1, 2 * n);
  const nodeBuf = new ArrayBuffer(cap * 32), nf = new Float32Array(nodeBuf), nu = new Uint32Array(nodeBuf);
  let used = 1, depthMax = 0, leaves = 0;
  const bc = new Uint32Array(BINS), bb = new Float32Array(BINS * 6), rArea = new Float32Array(BINS), rCount = new Uint32Array(BINS);
  const stack = [[0, 0, n, 0]];
  const parentOf = skin ? new Uint32Array(cap) : null;
  const area = (x0, y0, z0, x1, y1, z1) => { const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0; return dx < 0 ? 0 : dx * dy + dy * dz + dz * dx; };
  while (stack.length) {
    const [node, start, count, depth] = stack.pop();
    if (depth > depthMax) depthMax = depth;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    let cx0 = Infinity, cy0 = Infinity, cz0 = Infinity, cx1 = -Infinity, cy1 = -Infinity, cz1 = -Infinity;
    for (let i = start; i < start + count; i++) {
      const t = order[i], o = t * 6, c = t * 3;
      if (tb[o] < x0) x0 = tb[o]; if (tb[o + 1] < y0) y0 = tb[o + 1]; if (tb[o + 2] < z0) z0 = tb[o + 2];
      if (tb[o + 3] > x1) x1 = tb[o + 3]; if (tb[o + 4] > y1) y1 = tb[o + 4]; if (tb[o + 5] > z1) z1 = tb[o + 5];
      if (cen[c] < cx0) cx0 = cen[c]; if (cen[c + 1] < cy0) cy0 = cen[c + 1]; if (cen[c + 2] < cz0) cz0 = cen[c + 2];
      if (cen[c] > cx1) cx1 = cen[c]; if (cen[c + 1] > cy1) cy1 = cen[c + 1]; if (cen[c + 2] > cz1) cz1 = cen[c + 2];
    }
    const nb = node * 8;
    nf[nb] = x0; nf[nb + 1] = y0; nf[nb + 2] = z0; nf[nb + 4] = x1; nf[nb + 5] = y1; nf[nb + 6] = z1;
    const leaf = () => { nu[nb + 3] = start; nu[nb + 7] = count; leaves++; };
    if (count <= 1 || depth >= MAX_DEPTH) { leaf(); continue; }
    const parentArea = area(x0, y0, z0, x1, y1, z1);
    let bestCost = Infinity, bestAxis = -1, bestSplit = 0;
    const cmin = [cx0, cy0, cz0], cmax = [cx1, cy1, cz1];
    for (let ax = 0; ax < 3; ax++) {
      const ext = cmax[ax] - cmin[ax];
      if (!(ext > 0)) continue;
      const scale = BINS / ext;
      bc.fill(0);
      for (let k = 0; k < BINS; k++) { bb[k * 6] = bb[k * 6 + 1] = bb[k * 6 + 2] = Infinity; bb[k * 6 + 3] = bb[k * 6 + 4] = bb[k * 6 + 5] = -Infinity; }
      for (let i = start; i < start + count; i++) {
        const t = order[i];
        let b = ((cen[t * 3 + ax] - cmin[ax]) * scale) | 0; if (b >= BINS) b = BINS - 1;
        bc[b]++;
        const o = t * 6, q = b * 6;
        if (tb[o] < bb[q]) bb[q] = tb[o]; if (tb[o + 1] < bb[q + 1]) bb[q + 1] = tb[o + 1]; if (tb[o + 2] < bb[q + 2]) bb[q + 2] = tb[o + 2];
        if (tb[o + 3] > bb[q + 3]) bb[q + 3] = tb[o + 3]; if (tb[o + 4] > bb[q + 4]) bb[q + 4] = tb[o + 4]; if (tb[o + 5] > bb[q + 5]) bb[q + 5] = tb[o + 5];
      }
      let ax0 = Infinity, ay0 = Infinity, az0 = Infinity, ax1 = -Infinity, ay1 = -Infinity, az1 = -Infinity, cnt = 0;
      for (let k = BINS - 1; k > 0; k--) {
        const q = k * 6;
        if (bc[k]) {
          if (bb[q] < ax0) ax0 = bb[q]; if (bb[q + 1] < ay0) ay0 = bb[q + 1]; if (bb[q + 2] < az0) az0 = bb[q + 2];
          if (bb[q + 3] > ax1) ax1 = bb[q + 3]; if (bb[q + 4] > ay1) ay1 = bb[q + 4]; if (bb[q + 5] > az1) az1 = bb[q + 5];
        }
        cnt += bc[k]; rCount[k] = cnt; rArea[k] = cnt ? area(ax0, ay0, az0, ax1, ay1, az1) : 0;
      }
      ax0 = ay0 = az0 = Infinity; ax1 = ay1 = az1 = -Infinity; cnt = 0;
      for (let k = 0; k < BINS - 1; k++) {
        const q = k * 6;
        if (bc[k]) {
          if (bb[q] < ax0) ax0 = bb[q]; if (bb[q + 1] < ay0) ay0 = bb[q + 1]; if (bb[q + 2] < az0) az0 = bb[q + 2];
          if (bb[q + 3] > ax1) ax1 = bb[q + 3]; if (bb[q + 4] > ay1) ay1 = bb[q + 4]; if (bb[q + 5] > az1) az1 = bb[q + 5];
        }
        cnt += bc[k];
        if (!cnt || !rCount[k + 1]) continue;
        const cost = cnt * area(ax0, ay0, az0, ax1, ay1, az1) + rCount[k + 1] * rArea[k + 1];
        if (cost < bestCost) { bestCost = cost; bestAxis = ax; bestSplit = k + 1; }
      }
    }
    let mid;
    if (bestAxis < 0) {
      if (count <= maxLeaf) { leaf(); continue; }
      mid = start + (count >> 1);
    } else {
      const splitCost = 1 + bestCost / (parentArea || 1);
      if (count <= maxLeaf && splitCost >= count) { leaf(); continue; }
      const ax = bestAxis, scale = BINS / (cmax[ax] - cmin[ax]);
      let i = start, j = start + count - 1;
      while (i <= j) {
        let b = ((cen[order[i] * 3 + ax] - cmin[ax]) * scale) | 0; if (b >= BINS) b = BINS - 1;
        if (b < bestSplit) i++; else { const s = order[i]; order[i] = order[j]; order[j] = s; j--; }
      }
      mid = i;
      if (mid === start || mid === start + count) mid = start + (count >> 1);
    }
    const left = used; used += 2;
    nu[nb + 3] = left; nu[nb + 7] = 0;
    if (skin) { parentOf[left] = node; parentOf[left + 1] = node; }
    stack.push([left + 1, mid, start + count - mid, depth + 1]);
    stack.push([left, start, mid - start, depth + 1]);
  }
  const triBuf = new ArrayBuffer(n * 48), tf = new Float32Array(triBuf), tu = new Uint32Array(triBuf);
  const attrBuf = new ArrayBuffer(n * 24), af = new Float32Array(attrBuf), au = new Uint32Array(attrBuf);
  const skinTris = skin ? new Uint32Array(n * 4) : null;
  for (let i = 0; i < n; i++) {
    const t = order[i], a = indices[t * 3] * sw, b = indices[t * 3 + 1] * sw, c = indices[t * 3 + 2] * sw, o = i * 12, q = i * 6;
    af[q] = vf[a + 6]; af[q + 1] = vf[a + 7];
    au[q + 2] = half2(vf[b + 6] - vf[a + 6], vf[b + 7] - vf[a + 7]); au[q + 3] = half2(vf[c + 6] - vf[a + 6], vf[c + 7] - vf[a + 7]);
    au[q + 4] = rgba8((vf[a + 8] + vf[b + 8] + vf[c + 8]) / 3, (vf[a + 9] + vf[b + 9] + vf[c + 9]) / 3, (vf[a + 10] + vf[b + 10] + vf[c + 10]) / 3, (vf[a + 11] + vf[b + 11] + vf[c + 11]) / 3);
    if (skin) { skinTris[i * 4] = indices[t * 3]; skinTris[i * 4 + 1] = indices[t * 3 + 1]; skinTris[i * 4 + 2] = indices[t * 3 + 2]; }
    tf[o] = vf[a]; tf[o + 1] = vf[a + 1]; tf[o + 2] = vf[a + 2];
    tf[o + 4] = vf[b] - vf[a]; tf[o + 5] = vf[b + 1] - vf[a + 1]; tf[o + 6] = vf[b + 2] - vf[a + 2];
    tf[o + 8] = vf[c] - vf[a]; tf[o + 9] = vf[c + 1] - vf[a + 1]; tf[o + 10] = vf[c + 2] - vf[a + 2];
    tu[o + 3] = octPack(vf[a + 3], vf[a + 4], vf[a + 5]);
    tu[o + 7] = octPack(vf[b + 3], vf[b + 4], vf[b + 5]);
    tu[o + 11] = octPack(vf[c + 3], vf[c + 4], vf[c + 5]);
  }
  const out = { nodes: nodeBuf.slice(0, used * 32), tris: triBuf, attrs: attrBuf, nodeCount: used, triCount: n, depth: depthMax, leaves, ms: performance.now() - t0 };
  if (skin) {
    const leafList = [];
    for (let k = 0; k < used; k++) if (nu[k * 8 + 7]) leafList.push(k);
    out.skin = { tris: skinTris.buffer, parents: parentOf.slice(0, used).buffer, leaves: Uint32Array.from(leafList).buffer };
  }
  return out;
}

const f16 = new Float32Array(1), f16u = new Uint32Array(f16.buffer);
function toHalf(v) {
  f16[0] = v; const x = f16u[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
  if (e <= 0) return sign;
  if (e >= 31) return sign | 0x7bff;
  return sign | (e << 10) | ((m + 0x1000) >>> 13);
}
const half2 = (a, b) => (toHalf(a) | (toHalf(b) << 16)) >>> 0;
const u8 = (v) => Math.max(0, Math.min(255, Math.round((Number.isFinite(v) ? v : 1) * 255)));
const rgba8 = (r, g, b, a) => (u8(r) | (u8(g) << 8) | (u8(b) << 16) | (u8(a) << 24)) >>> 0;

const SAH_BINS = 32;
export function sahTree(boxes, n) {
  const cen = new Float32Array(n * 3), order = new Uint32Array(n);
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) cen[i * 3 + k] = (boxes[i * 6 + k] + boxes[i * 6 + 3 + k]) * 0.5; order[i] = i; }
  const child = new Uint32Array(Math.max(1, n - 1) * 2), nodeParent = new Uint32Array(n), leafParent = new Uint32Array(n), leafOrder = new Uint32Array(n);
  const bc = new Uint32Array(SAH_BINS), bb = new Float32Array(SAH_BINS * 6), rA = new Float64Array(SAH_BINS), rC = new Uint32Array(SAH_BINS);
  const area = (b) => { const x = b[3] - b[0], y = b[4] - b[1], z = b[5] - b[2]; return x < 0 ? 0 : x * y + y * z + z * x; };
  const acc = new Float32Array(6), lo = new Float64Array(3), hi = new Float64Array(3);
  const reset = (b, o = 0) => { b[o] = b[o + 1] = b[o + 2] = Infinity; b[o + 3] = b[o + 4] = b[o + 5] = -Infinity; };
  const grow = (b, bo, src, o) => { for (let k = 0; k < 3; k++) { if (src[o + k] < b[bo + k]) b[bo + k] = src[o + k]; if (src[o + 3 + k] > b[bo + 3 + k]) b[bo + 3 + k] = src[o + 3 + k]; } };
  let nextNode = 1, nextLeaf = 0;
  const stack = [0, 0, n];
  while (stack.length) {
    const count = stack.pop(), start = stack.pop(), node = stack.pop();
    lo.fill(Infinity); hi.fill(-Infinity);
    for (let i = start; i < start + count; i++) for (let k = 0; k < 3; k++) { const c = cen[order[i] * 3 + k]; if (c < lo[k]) lo[k] = c; if (c > hi[k]) hi[k] = c; }
    let best = Infinity, bestAx = -1, bestBin = 0;
    for (let ax = 0; ax < 3; ax++) {
      const ext = hi[ax] - lo[ax]; if (!(ext > 0)) continue;
      const sc = SAH_BINS / ext;
      bc.fill(0); for (let b = 0; b < SAH_BINS; b++) reset(bb, b * 6);
      for (let i = start; i < start + count; i++) { const t = order[i]; let b = ((cen[t * 3 + ax] - lo[ax]) * sc) | 0; if (b >= SAH_BINS) b = SAH_BINS - 1; bc[b]++; grow(bb, b * 6, boxes, t * 6); }
      reset(acc); let cnt = 0;
      for (let b = SAH_BINS - 1; b > 0; b--) { if (bc[b]) grow(acc, 0, bb, b * 6); cnt += bc[b]; rC[b] = cnt; rA[b] = area(acc); }
      reset(acc); cnt = 0;
      for (let b = 0; b < SAH_BINS - 1; b++) {
        if (bc[b]) grow(acc, 0, bb, b * 6); cnt += bc[b];
        if (!cnt || !rC[b + 1]) continue;
        const cost = cnt * area(acc) + rC[b + 1] * rA[b + 1];
        if (cost < best) { best = cost; bestAx = ax; bestBin = b + 1; }
      }
    }
    let mid = start + (count >> 1);
    if (bestAx >= 0) {
      const sc = SAH_BINS / (hi[bestAx] - lo[bestAx]);
      let i = start, j = start + count - 1;
      while (i <= j) { let b = ((cen[order[i] * 3 + bestAx] - lo[bestAx]) * sc) | 0; if (b >= SAH_BINS) b = SAH_BINS - 1; if (b < bestBin) i++; else { const s = order[i]; order[i] = order[j]; order[j] = s; j--; } }
      if (i > start && i < start + count) mid = i;
    }
    for (let side = 1; side >= 0; side--) {
      const s = side ? mid : start, c = side ? start + count - mid : mid - start;
      if (c === 1) { const inst = order[s], pos = nextLeaf++; leafOrder[pos] = inst; leafParent[pos] = (node << 1) | side; child[node * 2 + side] = (0x80000000 | inst) >>> 0; }
      else { const k = nextNode++; nodeParent[k] = (node << 1) | side; child[node * 2 + side] = k; stack.push(k, s, c); }
    }
  }
  return { child, nodeParent, leafParent, leafOrder };
}

if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (e) => {
    const m = e.data;
    if (m.tlas) {
      const t0 = performance.now(), t = sahTree(new Float32Array(m.boxes), m.n);
      self.postMessage({ id: m.id, tlas: true, ms: performance.now() - t0, child: t.child.buffer, nodeParent: t.nodeParent.buffer, leafParent: t.leafParent.buffer, leafOrder: t.leafOrder.buffer },
        [t.child.buffer, t.nodeParent.buffer, t.leafParent.buffer, t.leafOrder.buffer]);
      return;
    }
    const r = buildBVH(m.vertices, m.stride, new Uint32Array(m.indices), { maxLeaf: m.maxLeaf, skin: m.skin });
    const keep = m.skin ? [m.vertices] : [];
    if (m.skin) r.vertices = m.vertices;
    self.postMessage({ id: m.id, ...r }, [r.nodes, r.tris, r.attrs, ...keep, ...(r.skin ? [r.skin.tris, r.skin.parents, r.skin.leaves] : [])]);
  };
}
