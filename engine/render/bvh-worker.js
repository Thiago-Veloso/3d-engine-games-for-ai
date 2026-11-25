const BINS = 16, MAX_DEPTH = 44;

function octPack(x, y, z) {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l, v = y / l;
  if (z < 0) { const pu = u, pv = v; u = (1 - Math.abs(pv)) * (pu >= 0 ? 1 : -1); v = (1 - Math.abs(pu)) * (pv >= 0 ? 1 : -1); }
  const qu = Math.round(Math.max(-1, Math.min(1, u)) * 32767) & 0xffff, qv = Math.round(Math.max(-1, Math.min(1, v)) * 32767) & 0xffff;
  return (qu | (qv << 16)) >>> 0;
}

export function buildBVH(vertexBytes, stride, indices, { maxLeaf = 4 } = {}) {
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
    stack.push([left + 1, mid, start + count - mid, depth + 1]);
    stack.push([left, start, mid - start, depth + 1]);
  }
  const triBuf = new ArrayBuffer(n * 48), tf = new Float32Array(triBuf), tu = new Uint32Array(triBuf);
  for (let i = 0; i < n; i++) {
    const t = order[i], a = indices[t * 3] * sw, b = indices[t * 3 + 1] * sw, c = indices[t * 3 + 2] * sw, o = i * 12;
    tf[o] = vf[a]; tf[o + 1] = vf[a + 1]; tf[o + 2] = vf[a + 2];
    tf[o + 4] = vf[b] - vf[a]; tf[o + 5] = vf[b + 1] - vf[a + 1]; tf[o + 6] = vf[b + 2] - vf[a + 2];
    tf[o + 8] = vf[c] - vf[a]; tf[o + 9] = vf[c + 1] - vf[a + 1]; tf[o + 10] = vf[c + 2] - vf[a + 2];
    tu[o + 3] = octPack(vf[a + 3], vf[a + 4], vf[a + 5]);
    tu[o + 7] = octPack(vf[b + 3], vf[b + 4], vf[b + 5]);
    tu[o + 11] = octPack(vf[c + 3], vf[c + 4], vf[c + 5]);
  }
  return { nodes: nodeBuf.slice(0, used * 32), tris: triBuf, nodeCount: used, triCount: n, depth: depthMax, leaves, ms: performance.now() - t0 };
}

if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (e) => {
    const { id, vertices, stride, indices, maxLeaf } = e.data;
    const r = buildBVH(vertices, stride, new Uint32Array(indices), { maxLeaf });
    self.postMessage({ id, ...r }, [r.nodes, r.tris]);
  };
}
