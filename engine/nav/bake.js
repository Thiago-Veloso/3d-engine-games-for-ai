import { expandHeights } from './gather.js';
const DX = [-1, 0, 1, 0], DZ = [0, 1, 0, -1];
const MAX_H = 0xffff, NONE = -1;
const BORDER_REG = 0x8000, REG_MASK = 0xffff, AREA_BORDER = 0x20000;
const NULL_IDX = 0xffff, PORTAL = 0x8000;

export function navConfig(o = {}) {
  const a = o.agent || {};
  const radius = a.radius ?? 0.4, height = a.height ?? 1.8, climb = a.stepHeight ?? 0.4, slope = a.maxSlope ?? 45;
  const cs = o.cellSize ?? Math.max(0.05, radius / 2), ch = o.cellHeight ?? Math.max(0.02, Math.min(cs / 2, climb / 3));
  const tileCells = Math.max(16, Math.round((o.tileSize ?? 24) / cs));
  return {
    cs, ch, tileCells, tileSize: tileCells * cs, radius, height, climb, slope,
    walkableHeight: Math.ceil(height / ch - 1e-6), walkableClimb: Math.floor(climb / ch + 1e-6), walkableRadius: Math.ceil(radius / cs - 1e-6),
    walkableSlope: Math.cos((slope * Math.PI) / 180),
    border: Math.ceil(radius / cs - 1e-6) + 3,
    maxError: o.maxError ?? cs * 1.3, maxEdgeCells: Math.round((o.maxEdge ?? 12) / cs),
    minRegionArea: Math.round((o.minRegion ?? 1.5) / (cs * cs)),
    detailSpacing: Math.max(2, Math.round((o.detailSpacing ?? 1) / cs)), detailMaxError: o.detailError ?? Math.max(ch * 1.5, 0.08),
    regionCells: Math.max(8, Math.round((o.regionSize ?? 6) / cs)),
    nvp: 6,
  };
}

class Heightfield {
  constructor(w, h, bmin, cs, ch) {
    this.w = w; this.h = h; this.bmin = bmin; this.cs = cs; this.ch = ch;
    this.head = new Int32Array(w * h).fill(NONE);
    this.cap = Math.max(1024, w * h); this.n = 0;
    this.smin = new Uint16Array(this.cap); this.smax = new Uint16Array(this.cap); this.area = new Uint8Array(this.cap); this.next = new Int32Array(this.cap);
  }
  grow() {
    const c = this.cap * 2, g = (A, T) => { const B = new T(c); B.set(A); return B; };
    this.smin = g(this.smin, Uint16Array); this.smax = g(this.smax, Uint16Array); this.area = g(this.area, Uint8Array); this.next = g(this.next, Int32Array); this.cap = c;
  }
  addSpan(x, z, smin, smax, area, thr) {
    if (this.n === this.cap) this.grow();
    const col = x + z * this.w, s = this.n++;
    let lo = smin, hi = smax, ar = area, prev = NONE, cur = this.head[col];
    const S0 = this.smin, S1 = this.smax, A = this.area, N = this.next;
    while (cur !== NONE) {
      if (S0[cur] > hi) break;
      if (S1[cur] < lo) { prev = cur; cur = N[cur]; continue; }
      if (S0[cur] < lo) lo = S0[cur];
      if (S1[cur] > hi) hi = S1[cur];
      if (Math.abs(hi - S1[cur]) <= thr) ar = Math.max(ar, A[cur]);
      const nx = N[cur];
      if (prev !== NONE) N[prev] = nx; else this.head[col] = nx;
      cur = nx;
    }
    S0[s] = lo; S1[s] = hi; A[s] = ar;
    if (prev !== NONE) { N[s] = N[prev]; N[prev] = s; } else { N[s] = this.head[col]; this.head[col] = s; }
  }
}

const P1 = new Float64Array(36), P2 = new Float64Array(36), P3 = new Float64Array(36), P4 = new Float64Array(36), PIN = new Float64Array(36);
function divide(src, n, out1, out2, x, axis) {
  const d = divide.d;
  for (let i = 0; i < n; i++) d[i] = x - src[i * 3 + axis];
  let m = 0, k = 0;
  for (let i = 0, j = n - 1; i < n; j = i, i++) {
    const ina = d[j] >= 0, inb = d[i] >= 0;
    if (ina !== inb) {
      const s = d[j] / (d[j] - d[i]);
      for (let c = 0; c < 3; c++) { const v = src[j * 3 + c] + (src[i * 3 + c] - src[j * 3 + c]) * s; out1[m * 3 + c] = v; out2[k * 3 + c] = v; }
      m++; k++;
      if (d[i] > 0) { out1[m * 3] = src[i * 3]; out1[m * 3 + 1] = src[i * 3 + 1]; out1[m * 3 + 2] = src[i * 3 + 2]; m++; }
      else if (d[i] < 0) { out2[k * 3] = src[i * 3]; out2[k * 3 + 1] = src[i * 3 + 1]; out2[k * 3 + 2] = src[i * 3 + 2]; k++; }
    } else {
      if (d[i] >= 0) { out1[m * 3] = src[i * 3]; out1[m * 3 + 1] = src[i * 3 + 1]; out1[m * 3 + 2] = src[i * 3 + 2]; m++; if (d[i] !== 0) continue; }
      out2[k * 3] = src[i * 3]; out2[k * 3 + 1] = src[i * 3 + 1]; out2[k * 3 + 2] = src[i * 3 + 2]; k++;
    }
  }
  divide.m = m; divide.k = k;
}
divide.d = new Float64Array(12); divide.m = 0; divide.k = 0;

function rasterize(hf, tris, areas, walkableSlope, thr, yTop) {
  const { w, h, bmin, cs, ch } = hf, ics = 1 / cs, ich = 1 / ch, by = yTop - bmin[1];
  const bx1 = bmin[0] + w * cs, bz1 = bmin[2] + h * cs;
  const nt = tris.length / 9;
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    const ax = tris[o], ay = tris[o + 1], az = tris[o + 2], bx = tris[o + 3], bY = tris[o + 4], bz = tris[o + 5], cx = tris[o + 6], cy = tris[o + 7], cz = tris[o + 8];
    const minx = Math.min(ax, bx, cx), maxx = Math.max(ax, bx, cx), minz = Math.min(az, bz, cz), maxz = Math.max(az, bz, cz), miny = Math.min(ay, bY, cy), maxy = Math.max(ay, bY, cy);
    if (minx > bx1 || maxx < bmin[0] || minz > bz1 || maxz < bmin[2] || miny > yTop || maxy < bmin[1]) continue;
    const ux = bx - ax, uy = bY - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-12) continue;
    const area = areas[t] && ny / nl >= walkableSlope ? areas[t] : 0;
    let z0 = Math.floor((minz - bmin[2]) * ics), z1 = Math.floor((maxz - bmin[2]) * ics);
    z0 = Math.max(-1, Math.min(h - 1, z0)); z1 = Math.max(0, Math.min(h - 1, z1));
    let src = PIN, rest = P1;
    for (let k = 0; k < 9; k++) src[k] = tris[o + k];
    let nIn = 3;
    for (let z = z0; z <= z1; z++) {
      const czl = bmin[2] + z * cs;
      divide(src, nIn, P3, rest, czl + cs, 2);
      const nrow = divide.m; nIn = divide.k;
      const sw = src; src = rest; rest = sw;
      if (nrow < 3 || z < 0) continue;
      let rminx = P3[0], rmaxx = P3[0];
      for (let i = 1; i < nrow; i++) { const vx2 = P3[i * 3]; if (vx2 < rminx) rminx = vx2; if (vx2 > rmaxx) rmaxx = vx2; }
      let x0 = Math.floor((rminx - bmin[0]) * ics), x1 = Math.floor((rmaxx - bmin[0]) * ics);
      if (x1 < 0 || x0 >= w) continue;
      x0 = Math.max(-1, Math.min(w - 1, x0)); x1 = Math.max(0, Math.min(w - 1, x1));
      let row = P3, rrest = P4, nv2 = nrow;
      for (let x = x0; x <= x1; x++) {
        const cxl = bmin[0] + x * cs;
        divide(row, nv2, P2, rrest, cxl + cs, 0);
        const nv = divide.m; nv2 = divide.k;
        const s2 = row; row = rrest; rrest = s2;
        if (nv < 3 || x < 0) continue;
        let smin = P2[1], smax = P2[1];
        for (let i = 1; i < nv; i++) { const yy = P2[i * 3 + 1]; if (yy < smin) smin = yy; if (yy > smax) smax = yy; }
        smin -= bmin[1]; smax -= bmin[1];
        if (smax < 0 || smin > by) continue;
        if (smin < 0) smin = 0; if (smax > by) smax = by;
        const is0 = Math.max(0, Math.min(MAX_H, Math.floor(smin * ich))), is1 = Math.max(is0 + 1, Math.min(MAX_H, Math.ceil(smax * ich)));
        hf.addSpan(x, z, is0, is1, area, thr);
      }
    }
  }
}

function filterSpans(hf, walkableHeight, climb) {
  const { w, h, head, smin, smax, area, next } = hf;
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    let prevWalk = false, prevArea = 0, prevMax = 0;
    for (let s = head[x + z * w]; s !== NONE; s = next[s]) {
      const walk = area[s] !== 0;
      if (!walk && prevWalk && Math.abs(smax[s] - prevMax) <= climb) area[s] = prevArea;
      prevWalk = walk; prevArea = area[s]; prevMax = smax[s];
    }
  }
  const drop = new Uint8Array(hf.n);
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    for (let s = head[x + z * w]; s !== NONE; s = next[s]) {
      if (!area[s]) continue;
      const bot = smax[s], top = next[s] !== NONE ? smin[next[s]] : MAX_H;
      let minh = MAX_H, asmin = bot, asmax = bot;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], nz = z + DZ[d];
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) { minh = Math.min(minh, -climb - bot); continue; }
        let ns = head[nx + nz * w];
        let nbot = -climb, ntop = ns !== NONE ? smin[ns] : MAX_H;
        if (Math.min(top, ntop) - Math.max(bot, nbot) > walkableHeight) minh = Math.min(minh, nbot - bot);
        for (; ns !== NONE; ns = next[ns]) {
          nbot = smax[ns]; ntop = next[ns] !== NONE ? smin[next[ns]] : MAX_H;
          if (Math.min(top, ntop) - Math.max(bot, nbot) > walkableHeight) {
            minh = Math.min(minh, nbot - bot);
            if (Math.abs(nbot - bot) <= climb) { if (nbot < asmin) asmin = nbot; if (nbot > asmax) asmax = nbot; }
          }
        }
      }
      if (minh < -climb || asmax - asmin > climb * 2) drop[s] = 1;
    }
  }
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    for (let s = head[x + z * w]; s !== NONE; s = next[s]) {
      if (drop[s]) { area[s] = 0; continue; }
      const top = next[s] !== NONE ? smin[next[s]] : MAX_H;
      if (top - smax[s] < walkableHeight) area[s] = 0;
    }
  }
}

class Compact {
  constructor(hf, walkableHeight, climb) {
    const { w, h, head, smin, smax, area, next } = hf;
    this.w = w; this.h = h; this.bmin = hf.bmin; this.cs = hf.cs; this.ch = hf.ch;
    let n = 0;
    for (let i = 0; i < w * h; i++) for (let s = head[i]; s !== NONE; s = next[s]) if (area[s]) n++;
    this.n = n;
    this.index = new Int32Array(w * h); this.count = new Uint8Array(w * h);
    this.y = new Uint16Array(n); this.hh = new Uint16Array(n); this.area = new Uint8Array(n); this.con = new Int32Array(n * 4).fill(NONE);
    this.reg = new Uint16Array(n);
    let k = 0;
    for (let i = 0; i < w * h; i++) {
      this.index[i] = k;
      for (let s = head[i]; s !== NONE; s = next[s]) {
        if (!area[s]) continue;
        const top = next[s] !== NONE ? smin[next[s]] : MAX_H;
        this.y[k] = smax[s]; this.hh[k] = Math.min(MAX_H, top - smax[s]); this.area[k] = area[s]; k++;
      }
      this.count[i] = k - this.index[i];
    }
    const Y = this.y, H = this.hh, C = this.con;
    for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
      const c = x + z * w, i0 = this.index[c], i1 = i0 + this.count[c];
      for (let i = i0; i < i1; i++) {
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d], nz = z + DZ[d];
          if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
          const nc = nx + nz * w, j0 = this.index[nc], j1 = j0 + this.count[nc];
          for (let j = j0; j < j1; j++) {
            const bot = Math.max(Y[i], Y[j]), top = Math.min(Y[i] + H[i], Y[j] + H[j]);
            if (top - bot >= walkableHeight && Math.abs(Y[j] - Y[i]) <= climb) { C[i * 4 + d] = j; break; }
          }
        }
      }
    }
  }
}

function erode(cf, radius) {
  const { w, h, index, count, area, con, n } = cf;
  const dist = new Uint8Array(n).fill(255);
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    const c = x + z * w;
    for (let i = index[c], e = i + count[c]; i < e; i++) {
      if (!area[i]) { dist[i] = 0; continue; }
      let nc = 0;
      for (let d = 0; d < 4; d++) { const j = con[i * 4 + d]; if (j !== NONE && area[j]) nc++; }
      if (nc !== 4) dist[i] = 0;
    }
  }
  const relax = (i, j, cost) => { const v = dist[j] + cost; if (v < dist[i]) dist[i] = v > 255 ? 255 : v; };
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    const c = x + z * w;
    for (let i = index[c], e = i + count[c]; i < e; i++) {
      let j = con[i * 4]; if (j !== NONE) { relax(i, j, 2); const k = con[j * 4 + 3]; if (k !== NONE) relax(i, k, 3); }
      j = con[i * 4 + 3]; if (j !== NONE) { relax(i, j, 2); const k = con[j * 4 + 2]; if (k !== NONE) relax(i, k, 3); }
    }
  }
  for (let z = h - 1; z >= 0; z--) for (let x = w - 1; x >= 0; x--) {
    const c = x + z * w;
    for (let i = index[c], e = i + count[c]; i < e; i++) {
      let j = con[i * 4 + 2]; if (j !== NONE) { relax(i, j, 2); const k = con[j * 4 + 1]; if (k !== NONE) relax(i, k, 3); }
      j = con[i * 4 + 1]; if (j !== NONE) { relax(i, j, 2); const k = con[j * 4]; if (k !== NONE) relax(i, k, 3); }
    }
  }
  const thr = radius * 2;
  for (let i = 0; i < n; i++) if (dist[i] < thr) area[i] = 0;
}

function pointInPoly(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], zi = pts[i + 1], xj = pts[j], zj = pts[j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
function markShapes(cf, shapes, setArea) {
  const { w, h, bmin, cs, ch, index, count, y, area } = cf;
  for (const s of shapes) {
    let test, x0, x1, z0, z1;
    if (s.type === 'cylinder') {
      const r2 = s.radius * s.radius;
      x0 = s.x - s.radius; x1 = s.x + s.radius; z0 = s.z - s.radius; z1 = s.z + s.radius;
      test = (px, pz) => (px - s.x) ** 2 + (pz - s.z) ** 2 <= r2;
    } else if (s.type === 'box') {
      const cy = Math.cos(s.yaw || 0), sy = Math.sin(s.yaw || 0), ex = Math.abs(cy) * s.hx + Math.abs(sy) * s.hz, ez = Math.abs(sy) * s.hx + Math.abs(cy) * s.hz;
      x0 = s.x - ex; x1 = s.x + ex; z0 = s.z - ez; z1 = s.z + ez;
      test = (px, pz) => { const dx = px - s.x, dz = pz - s.z, lx = dx * cy - dz * sy, lz = dx * sy + dz * cy; return Math.abs(lx) <= s.hx && Math.abs(lz) <= s.hz; };
    } else {
      const P = s.points; x0 = Infinity; x1 = -Infinity; z0 = Infinity; z1 = -Infinity;
      for (let i = 0; i < P.length; i += 2) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); z0 = Math.min(z0, P[i + 1]); z1 = Math.max(z1, P[i + 1]); }
      test = (px, pz) => pointInPoly(P, px, pz);
    }
    const ix0 = Math.max(0, Math.floor((x0 - bmin[0]) / cs)), ix1 = Math.min(w - 1, Math.floor((x1 - bmin[0]) / cs));
    const iz0 = Math.max(0, Math.floor((z0 - bmin[2]) / cs)), iz1 = Math.min(h - 1, Math.floor((z1 - bmin[2]) / cs));
    const y0 = s.ymin ?? -Infinity, y1 = s.ymax ?? Infinity;
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      if (!test(bmin[0] + (ix + 0.5) * cs, bmin[2] + (iz + 0.5) * cs)) continue;
      const c = ix + iz * w;
      for (let i = index[c], e = i + count[c]; i < e; i++) {
        if (!area[i]) continue;
        const yy = bmin[1] + y[i] * ch;
        if (yy >= y0 && yy <= y1) area[i] = setArea(s, area[i]);
      }
    }
  }
}

function removeIslands(cf, minArea, border) {
  const { w, h, index, count, area, con, n } = cf;
  const comp = new Int32Array(n).fill(NONE), stack = new Int32Array(n), colOf = new Int32Array(n);
  for (let c = 0; c < w * h; c++) for (let i = index[c], e = i + count[c]; i < e; i++) colOf[i] = c;
  const members = [];
  for (let s = 0; s < n; s++) {
    if (!area[s] || comp[s] !== NONE) continue;
    let sp = 0, size = 0, edge = false; stack[sp++] = s; comp[s] = s; members.length = 0;
    while (sp) {
      const i = stack[--sp]; size++; members.push(i);
      const c = colOf[i], x = c % w, z = (c / w) | 0;
      if (x < border || z < border || x >= w - border || z >= h - border) edge = true;
      for (let d = 0; d < 4; d++) { const j = con[i * 4 + d]; if (j !== NONE && area[j] && comp[j] === NONE) { comp[j] = s; stack[sp++] = j; } }
    }
    if (!edge && size < minArea) for (const i of members) area[i] = 0;
  }
}

function buildRegions(cf, border, chunk) {
  const { w, h, index, count, area, con, reg } = cf;
  reg.fill(0);
  let id = 1;
  const paint = (x0, x1, z0, z1, r) => {
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) { const c = x + z * w; for (let i = index[c], e = i + count[c]; i < e; i++) if (area[i]) reg[i] = r; }
  };
  const bw = Math.min(w, border), bh = Math.min(h, border);
  paint(0, bw, 0, h, id++ | BORDER_REG); paint(w - bw, w, 0, h, id++ | BORDER_REG);
  paint(0, w, 0, bh, id++ | BORDER_REG); paint(0, w, h - bh, h, id++ | BORDER_REG);
  const cap = Math.max(256, w * 4);
  let sweepRid = new Int32Array(cap), sweepNs = new Int32Array(cap), sweepNei = new Int32Array(cap), sweepId = new Int32Array(cap);
  let prev = new Int32Array(Math.max(256, id + 16));
  const NULL_NEI = -1;
  const inner = Math.max(1, w - border * 2), parts = Math.max(1, Math.round(inner / chunk)), cut = new Uint8Array(Math.max(w, h));
  for (let k = 1; k < cut.length; k++) cut[k] = Math.floor(((k - border) * parts) / inner) !== Math.floor(((k - 1 - border) * parts) / inner) ? 1 : 0;
  for (let z = border; z < h - border; z++) {
    if (prev.length < id + 16) prev = new Int32Array((id + 16) * 2);
    prev.fill(0, 0, id + 1);
    let rid = 1;
    for (let x = border; x < w - border; x++) {
      const c = x + z * w;
      for (let i = index[c], e = i + count[c]; i < e; i++) {
        if (!area[i]) continue;
        let previd = 0;
        const a0 = con[i * 4];
        if (a0 !== NONE && !cut[x] && !(reg[a0] & BORDER_REG) && area[a0] === area[i]) previd = reg[a0];
        if (!previd) {
          previd = rid++;
          if (rid >= sweepRid.length) { const g = (A) => { const B = new Int32Array(A.length * 2); B.set(A); return B; }; sweepRid = g(sweepRid); sweepNs = g(sweepNs); sweepNei = g(sweepNei); sweepId = g(sweepId); }
          sweepRid[previd] = previd; sweepNs[previd] = 0; sweepNei[previd] = 0;
        }
        const a3 = con[i * 4 + 3];
        if (a3 !== NONE && !cut[z] && reg[a3] && !(reg[a3] & BORDER_REG) && area[a3] === area[i]) {
          const nr = reg[a3];
          if (!sweepNei[previd] || sweepNei[previd] === nr) { sweepNei[previd] = nr; sweepNs[previd]++; prev[nr]++; }
          else sweepNei[previd] = NULL_NEI;
        }
        reg[i] = previd;
      }
    }
    for (let i = 1; i < rid; i++) {
      const nei = sweepNei[i];
      if (nei !== NULL_NEI && nei !== 0 && prev[nei] === sweepNs[i]) sweepId[i] = nei;
      else sweepId[i] = id++;
    }
    for (let x = border; x < w - border; x++) {
      const c = x + z * w;
      for (let i = index[c], e = i + count[c]; i < e; i++) if (reg[i] > 0 && reg[i] < rid && !(reg[i] & BORDER_REG)) reg[i] = sweepId[reg[i]];
    }
  }
  return id;
}

function cornerHeight(cf, x, z, i, dir) {
  const { w, y, con } = cf, dirp = (dir + 1) & 3;
  let hgt = y[i];
  const a = con[i * 4 + dir];
  if (a !== NONE) { hgt = Math.max(hgt, y[a]); const b = con[a * 4 + dirp]; if (b !== NONE) hgt = Math.max(hgt, y[b]); }
  const c = con[i * 4 + dirp];
  if (c !== NONE) { hgt = Math.max(hgt, y[c]); const d = con[c * 4 + dir]; if (d !== NONE) hgt = Math.max(hgt, y[d]); }
  void w; void x; void z;
  return hgt;
}

function walkContour(cf, x, z, i, flags, out) {
  const { w, con, reg, area } = cf;
  let dir = 0;
  while (!(flags[i] & (1 << dir))) dir++;
  const startDir = dir, starti = i, ar = area[i];
  for (let iter = 0; iter < 40000; iter++) {
    if (flags[i] & (1 << dir)) {
      const py = cornerHeight(cf, x, z, i, dir);
      let px = x, pz = z;
      if (dir === 0) pz++; else if (dir === 1) { px++; pz++; } else if (dir === 2) px++;
      let r = 0;
      const a = con[i * 4 + dir];
      if (a !== NONE) { r = reg[a]; if (area[a] !== ar) r |= AREA_BORDER; }
      else r = 0;
      out.push(px, py, pz, r);
      flags[i] &= ~(1 << dir);
      dir = (dir + 1) & 3;
    } else {
      const a = con[i * 4 + dir];
      if (a === NONE) return;
      x += DX[dir]; z += DZ[dir]; i = a;
      dir = (dir + 3) & 3;
    }
    if (starti === i && startDir === dir) break;
  }
  void w;
}

function distSeg2(x, z, px, pz, qx, qz) {
  const dx = qx - px, dz = qz - pz, ex = x - px, ez = z - pz, d = dx * dx + dz * dz;
  let t = dx * ex + dz * ez;
  if (d > 0) t /= d;
  t = Math.max(0, Math.min(1, t));
  const fx = px + t * dx - x, fz = pz + t * dz - z;
  return fx * fx + fz * fz;
}

function simplifyContour(raw, maxError, maxEdge) {
  const pn = raw.length / 4, s = [];
  let hasCon = false;
  for (let i = 0; i < pn; i++) if (raw[i * 4 + 3] & REG_MASK) { hasCon = true; break; }
  if (hasCon) {
    for (let i = 0; i < pn; i++) {
      const ii = (i + 1) % pn, ri = raw[i * 4 + 3], rii = raw[ii * 4 + 3];
      if ((ri & REG_MASK) !== (rii & REG_MASK) || (ri & AREA_BORDER) !== (rii & AREA_BORDER)) s.push(raw[i * 4], raw[i * 4 + 1], raw[i * 4 + 2], i);
    }
  }
  if (!s.length) {
    let ll = 0, ur = 0;
    for (let i = 1; i < pn; i++) {
      const x = raw[i * 4], z = raw[i * 4 + 2];
      if (x < raw[ll * 4] || (x === raw[ll * 4] && z < raw[ll * 4 + 2])) ll = i;
      if (x > raw[ur * 4] || (x === raw[ur * 4] && z > raw[ur * 4 + 2])) ur = i;
    }
    s.push(raw[ll * 4], raw[ll * 4 + 1], raw[ll * 4 + 2], ll);
    if (ur !== ll) s.push(raw[ur * 4], raw[ur * 4 + 1], raw[ur * 4 + 2], ur);
  }
  const me2 = maxError * maxError;
  for (let i = 0; i < s.length / 4;) {
    const ii = (i + 1) % (s.length / 4);
    let ax = s[i * 4], az = s[i * 4 + 2], ai = s[i * 4 + 3], bx = s[ii * 4], bz = s[ii * 4 + 2], bi = s[ii * 4 + 3];
    let maxd = 0, maxi = -1, ci, cinc, endi;
    if (bx > ax || (bx === ax && bz > az)) { cinc = 1; ci = (ai + cinc) % pn; endi = bi; }
    else { cinc = pn - 1; ci = (bi + cinc) % pn; endi = ai; [ax, bx] = [bx, ax]; [az, bz] = [bz, az]; }
    if (!(raw[ci * 4 + 3] & REG_MASK) || (raw[ci * 4 + 3] & AREA_BORDER)) {
      while (ci !== endi) {
        const d = distSeg2(raw[ci * 4], raw[ci * 4 + 2], ax, az, bx, bz);
        if (d > maxd) { maxd = d; maxi = ci; }
        ci = (ci + cinc) % pn;
      }
    }
    if (maxi !== -1 && maxd > me2) s.splice((i + 1) * 4, 0, raw[maxi * 4], raw[maxi * 4 + 1], raw[maxi * 4 + 2], maxi);
    else i++;
  }
  if (maxEdge > 0) {
    for (let i = 0; i < s.length / 4;) {
      const ii = (i + 1) % (s.length / 4);
      const ax = s[i * 4], az = s[i * 4 + 2], ai = s[i * 4 + 3], bx = s[ii * 4], bz = s[ii * 4 + 2], bi = s[ii * 4 + 3];
      let maxi = -1;
      const ci = (ai + 1) % pn, r = raw[ci * 4 + 3];
      if (!(r & REG_MASK) || (r & AREA_BORDER)) {
        const dx = bx - ax, dz = bz - az;
        if (dx * dx + dz * dz > maxEdge * maxEdge) {
          const n = bi < ai ? bi + pn - ai : bi - ai;
          if (n > 1) maxi = bx > ax || (bx === ax && bz > az) ? (ai + (n >> 1)) % pn : (ai + ((n + 1) >> 1)) % pn;
        }
      }
      if (maxi !== -1) s.splice((i + 1) * 4, 0, raw[maxi * 4], raw[maxi * 4 + 1], raw[maxi * 4 + 2], maxi);
      else i++;
    }
  }
  const out = [];
  const n = s.length / 4;
  for (let i = 0; i < n; i++) {
    const ai = (s[i * 4 + 3] + 1) % pn;
    out.push(s[i * 4], s[i * 4 + 1], s[i * 4 + 2], raw[ai * 4 + 3] & (REG_MASK | AREA_BORDER));
  }
  for (let i = 0; i < out.length / 4 && out.length / 4 > 3;) {
    const ni = (i + 1) % (out.length / 4);
    if (out[i * 4] === out[ni * 4] && out[i * 4 + 2] === out[ni * 4 + 2]) out.splice(i * 4, 4); else i++;
  }
  return out;
}

function buildContours(cf, maxError, maxEdge, border) {
  const { w, h, index, count, area, con, reg } = cf;
  const flags = new Uint8Array(cf.n);
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    const c = x + z * w;
    for (let i = index[c], e = i + count[c]; i < e; i++) {
      if (!reg[i] || (reg[i] & BORDER_REG)) continue;
      let res = 0;
      for (let d = 0; d < 4; d++) { const a = con[i * 4 + d]; if (a !== NONE && reg[a] === reg[i]) res |= 1 << d; }
      flags[i] = res ^ 0xf;
    }
  }
  const contours = [], raw = [];
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    const c = x + z * w;
    for (let i = index[c], e = i + count[c]; i < e; i++) {
      if (!flags[i] || flags[i] === 0xf) { flags[i] = 0; continue; }
      const r = reg[i];
      if (!r || (r & BORDER_REG)) continue;
      raw.length = 0;
      walkContour(cf, x, z, i, flags, raw);
      const v = simplifyContour(raw, maxError, maxEdge);
      if (v.length / 4 < 3) continue;
      for (let k = 0; k < v.length; k += 4) { v[k] -= border; v[k + 2] -= border; }
      contours.push({ v, reg: r, area: area[i] });
    }
  }
  return contours;
}

const area2 = (V, a, b, c) => (V[b * 4] - V[a * 4]) * (V[c * 4 + 2] - V[a * 4 + 2]) - (V[c * 4] - V[a * 4]) * (V[b * 4 + 2] - V[a * 4 + 2]);
const left = (V, a, b, c) => area2(V, a, b, c) < 0;
const leftOn = (V, a, b, c) => area2(V, a, b, c) <= 0;
const collinear = (V, a, b, c) => area2(V, a, b, c) === 0;
const xorb = (x, y) => !x !== !y;
function intersectProp(V, a, b, c, d) {
  if (collinear(V, a, b, c) || collinear(V, a, b, d) || collinear(V, c, d, a) || collinear(V, c, d, b)) return false;
  return xorb(left(V, a, b, c), left(V, a, b, d)) && xorb(left(V, c, d, a), left(V, c, d, b));
}
function between(V, a, b, c) {
  if (!collinear(V, a, b, c)) return false;
  if (V[a * 4] !== V[b * 4]) return (V[a * 4] <= V[c * 4] && V[c * 4] <= V[b * 4]) || (V[a * 4] >= V[c * 4] && V[c * 4] >= V[b * 4]);
  return (V[a * 4 + 2] <= V[c * 4 + 2] && V[c * 4 + 2] <= V[b * 4 + 2]) || (V[a * 4 + 2] >= V[c * 4 + 2] && V[c * 4 + 2] >= V[b * 4 + 2]);
}
const intersect = (V, a, b, c, d) => intersectProp(V, a, b, c, d) || between(V, a, b, c) || between(V, a, b, d) || between(V, c, d, a) || between(V, c, d, b);
const vequal = (V, a, b) => V[a * 4] === V[b * 4] && V[a * 4 + 2] === V[b * 4 + 2];
function diagonalie(V, idx, n, i, j, loose) {
  const d0 = idx[i], d1 = idx[j];
  for (let k = 0; k < n; k++) {
    const k1 = (k + 1) % n;
    if (k === i || k1 === i || k === j || k1 === j) continue;
    const p0 = idx[k], p1 = idx[k1];
    if (vequal(V, d0, p0) || vequal(V, d1, p0) || vequal(V, d0, p1) || vequal(V, d1, p1)) continue;
    if (loose ? intersectProp(V, d0, d1, p0, p1) : intersect(V, d0, d1, p0, p1)) return false;
  }
  return true;
}
function inCone(V, idx, n, i, j, loose) {
  const pi = idx[i], pj = idx[j], pi1 = idx[(i + 1) % n], pin1 = idx[(i + n - 1) % n];
  const L = loose ? leftOn : left;
  if (leftOn(V, pin1, pi, pi1)) return L(V, pi, pj, pin1) && L(V, pj, pi, pi1);
  return !(leftOn(V, pi, pj, pi1) && leftOn(V, pj, pi, pin1));
}
const diagonal = (V, idx, n, i, j, loose = false) => inCone(V, idx, n, i, j, loose) && diagonalie(V, idx, n, i, j, loose);

function triangulate(V, nverts) {
  let n = nverts;
  const idx = Array.from({ length: n }, (_, i) => i), ear = new Uint8Array(n), tris = [];
  for (let i = 0; i < n; i++) ear[(i + 1) % n] = diagonal(V, idx, n, i, (i + 2) % n) ? 1 : 0;
  while (n > 3) {
    let minLen = -1, mini = -1;
    for (let i = 0; i < n; i++) {
      const i1 = (i + 1) % n;
      if (!ear[i1]) continue;
      const p0 = idx[i], p2 = idx[(i1 + 1) % n], dx = V[p2 * 4] - V[p0 * 4], dz = V[p2 * 4 + 2] - V[p0 * 4 + 2], l = dx * dx + dz * dz;
      if (minLen < 0 || l < minLen) { minLen = l; mini = i; }
    }
    if (mini === -1) {
      for (let i = 0; i < n; i++) {
        const i1 = (i + 1) % n, i2 = (i1 + 1) % n;
        if (!diagonal(V, idx, n, i, i2, true)) continue;
        const p0 = idx[i], p2 = idx[i2], dx = V[p2 * 4] - V[p0 * 4], dz = V[p2 * 4 + 2] - V[p0 * 4 + 2], l = dx * dx + dz * dz;
        if (minLen < 0 || l < minLen) { minLen = l; mini = i; }
      }
      if (mini === -1) return tris.length ? tris : null;
    }
    let i = mini, i1 = (i + 1) % n;
    const i2 = (i1 + 1) % n;
    tris.push(idx[i], idx[i1], idx[i2]);
    n--;
    idx.splice(i1, 1); for (let k = i1; k < n; k++) ear[k] = ear[k + 1];
    if (i1 >= n) i1 = 0;
    i = (i1 + n - 1) % n;
    ear[i] = diagonal(V, idx, n, (i + n - 1) % n, i1) ? 1 : 0;
    ear[i1] = diagonal(V, idx, n, i, (i1 + 1) % n) ? 1 : 0;
  }
  tris.push(idx[0], idx[1], idx[2]);
  return tris;
}

const uleft = (VX, VZ, a, b, c) => (VX[b] - VX[a]) * (VZ[c] - VZ[a]) - (VX[c] - VX[a]) * (VZ[b] - VZ[a]) < 0;
function mergeValue(pa, pb, VX, VZ, nvp) {
  const na = pa.length, nb = pb.length;
  if (na + nb - 2 > nvp) return null;
  let ea = -1, eb = -1;
  for (let i = 0; i < na && ea < 0; i++) {
    let a0 = pa[i], a1 = pa[(i + 1) % na]; if (a0 > a1) [a0, a1] = [a1, a0];
    for (let j = 0; j < nb; j++) {
      let b0 = pb[j], b1 = pb[(j + 1) % nb]; if (b0 > b1) [b0, b1] = [b1, b0];
      if (a0 === b0 && a1 === b1) { ea = i; eb = j; break; }
    }
  }
  if (ea < 0) return null;
  if (!uleft(VX, VZ, pa[(ea + na - 1) % na], pa[ea], pb[(eb + 2) % nb])) return null;
  if (!uleft(VX, VZ, pb[(eb + nb - 1) % nb], pb[eb], pa[(ea + 2) % na])) return null;
  const va = pa[ea], vb = pa[(ea + 1) % na], dx = VX[va] - VX[vb], dz = VZ[va] - VZ[vb];
  return { value: dx * dx + dz * dz, ea, eb };
}

function buildPolyMesh(contours, nvp, tileW, tileH) {
  const VX = [], VY = [], VZ = [], buckets = new Map();
  const addVertex = (x, y, z) => {
    const key = x * 73856093 ^ z * 19349663, list = buckets.get(key);
    if (list) for (const k of list) if (VX[k] === x && VZ[k] === z && Math.abs(VY[k] - y) <= 2) return k;
    const k = VX.length; VX.push(x); VY.push(y); VZ.push(z);
    if (list) list.push(k); else buckets.set(key, [k]);
    return k;
  };
  const polys = [], areas = [], regs = [];
  let failed = 0;
  for (const ct of contours) {
    const n = ct.v.length / 4;
    const tris = triangulate(ct.v, n);
    if (!tris) { failed++; continue; }
    const map = new Array(n);
    for (let i = 0; i < n; i++) map[i] = addVertex(ct.v[i * 4], ct.v[i * 4 + 1], ct.v[i * 4 + 2]);
    let local = [];
    for (let t = 0; t < tris.length; t += 3) {
      const a = map[tris[t]], b = map[tris[t + 1]], c = map[tris[t + 2]];
      if (a !== b && a !== c && b !== c) local.push([a, b, c]);
    }
    if (nvp > 3) {
      for (;;) {
        let best = 0, ba = -1, bb = -1, bea = 0, beb = 0;
        for (let j = 0; j < local.length - 1; j++) for (let k = j + 1; k < local.length; k++) {
          const m = mergeValue(local[j], local[k], VX, VZ, nvp);
          if (m && m.value > best) { best = m.value; ba = j; bb = k; bea = m.ea; beb = m.eb; }
        }
        if (ba < 0) break;
        const pa = local[ba], pb = local[bb], na = pa.length, nb = pb.length, tmp = [];
        for (let i = 0; i < na - 1; i++) tmp.push(pa[(bea + 1 + i) % na]);
        for (let i = 0; i < nb - 1; i++) tmp.push(pb[(beb + 1 + i) % nb]);
        local[ba] = tmp; local[bb] = local[local.length - 1]; local.pop();
      }
    }
    for (const p of local) { polys.push(p); areas.push(ct.area); regs.push(ct.reg); }
  }
  const np = polys.length;
  const P = new Uint16Array(np * nvp).fill(NULL_IDX), N = new Uint16Array(np * nvp);
  const edges = new Map();
  for (let i = 0; i < np; i++) {
    const p = polys[i];
    for (let j = 0; j < p.length; j++) P[i * nvp + j] = p[j];
    for (let j = 0; j < p.length; j++) {
      const a = p[j], b = p[(j + 1) % p.length];
      const key = Math.min(a, b) * 65536 + Math.max(a, b), e = edges.get(key);
      if (e && e.p1 < 0 && e.p0 !== i) { e.p1 = i; e.e1 = j; } else if (!e) edges.set(key, { p0: i, e0: j, p1: -1, e1: -1 });
    }
  }
  for (const e of edges.values()) if (e.p1 >= 0) { N[e.p0 * nvp + e.e0] = e.p1 + 1; N[e.p1 * nvp + e.e1] = e.p0 + 1; }
  for (let i = 0; i < np; i++) {
    const p = polys[i];
    for (let j = 0; j < p.length; j++) {
      if (N[i * nvp + j]) continue;
      const a = p[j], b = p[(j + 1) % p.length];
      if (VX[a] === 0 && VX[b] === 0) N[i * nvp + j] = PORTAL | 0;
      else if (VZ[a] === tileH && VZ[b] === tileH) N[i * nvp + j] = PORTAL | 1;
      else if (VX[a] === tileW && VX[b] === tileW) N[i * nvp + j] = PORTAL | 2;
      else if (VZ[a] === 0 && VZ[b] === 0) N[i * nvp + j] = PORTAL | 3;
    }
  }
  return { VX, VY, VZ, P, N, np, areas, regs, failed };
}

function planeOf(xs, ys, zs) {
  let nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0;
  const n = xs.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    nx += (ys[i] - ys[j]) * (zs[i] + zs[j]); ny += (zs[i] - zs[j]) * (xs[i] + xs[j]); nz += (xs[i] - xs[j]) * (ys[i] + ys[j]);
    cx += xs[i]; cy += ys[i]; cz += zs[i];
  }
  cx /= n; cy /= n; cz /= n;
  if (Math.abs(ny) < 1e-9) return { at: () => cy };
  return { at: (x, z) => cy - (nx * (x - cx) + nz * (z - cz)) / ny };
}
function fanHeight(xs, ys, zs, x, z) {
  const n = xs.length;
  for (let i = 1; i < n - 1; i++) {
    const ax = xs[0], az = zs[0], bx = xs[i], bz = zs[i], cx = xs[i + 1], cz = zs[i + 1];
    const v0x = cx - ax, v0z = cz - az, v1x = bx - ax, v1z = bz - az, v2x = x - ax, v2z = z - az;
    const d00 = v0x * v0x + v0z * v0z, d01 = v0x * v1x + v0z * v1z, d02 = v0x * v2x + v0z * v2z, d11 = v1x * v1x + v1z * v1z, d12 = v1x * v2x + v1z * v2z;
    const den = d00 * d11 - d01 * d01; if (Math.abs(den) < 1e-12) continue;
    const u = (d11 * d02 - d01 * d12) / den, v = (d00 * d12 - d01 * d02) / den, eps = 1e-4;
    if (u >= -eps && v >= -eps && u + v <= 1 + eps) return ys[0] + (ys[i + 1] - ys[0]) * u + (ys[i] - ys[0]) * v;
  }
  return null;
}

function buildDetail(cf, mesh, cfg, origin) {
  const { cs, ch } = cfg, { w, h, index, count, y: Y, bmin } = cf;
  const ds = cfg.detailSpacing * cs, nvp = cfg.nvp, tol = cfg.walkableClimb * ch * 2 + ds;
  const offsets = new Int32Array(mesh.np * 5).fill(-1), samples = [];
  const xs = [], ys = [], zs = [];
  for (let p = 0; p < mesh.np; p++) {
    xs.length = ys.length = zs.length = 0;
    for (let j = 0; j < nvp; j++) {
      const v = mesh.P[p * nvp + j]; if (v === NULL_IDX) break;
      xs.push(origin[0] + mesh.VX[v] * cs); ys.push(origin[1] + mesh.VY[v] * ch); zs.push(origin[2] + mesh.VZ[v] * cs);
    }
    const plane = planeOf(xs, ys, zs);
    const gx0 = Math.floor(Math.min(...xs) / ds), gx1 = Math.ceil(Math.max(...xs) / ds), gz0 = Math.floor(Math.min(...zs) / ds), gz1 = Math.ceil(Math.max(...zs) / ds);
    const nx = gx1 - gx0 + 1, nz = gz1 - gz0 + 1, start = samples.length;
    let maxErr = 0;
    for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
      const x = gx * ds, z = gz * ds, est = fanHeight(xs, ys, zs, x, z) ?? plane.at(x, z);
      const cx = Math.max(0, Math.min(w - 1, Math.floor((x - bmin[0]) / cs))), cz = Math.max(0, Math.min(h - 1, Math.floor((z - bmin[2]) / cs)));
      let best = est, bd = tol;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (dx && dz) continue;
        const qx = cx + dx, qz = cz + dz; if (qx < 0 || qz < 0 || qx >= w || qz >= h) continue;
        const c = qx + qz * w;
        for (let i = index[c], e = i + count[c]; i < e; i++) {
          const yy = bmin[1] + Y[i] * ch, d = Math.abs(yy - est) + (dx || dz ? 0.02 : 0);
          if (d < bd) { bd = d; best = yy; }
        }
      }
      samples.push(best);
      maxErr = Math.max(maxErr, Math.abs(best - est));
    }
    if (maxErr <= cfg.detailMaxError) { samples.length = start; continue; }
    offsets.set([start, gx0, gz0, nx, nz], p * 5);
  }
  return { offsets, samples: Float32Array.from(samples), spacing: ds };
}

export function compactOf(input, cfg) {
  const { cs, ch, tileCells, border } = cfg;
  const W = tileCells + border * 2;
  const bmin = [input.bmin[0] - border * cs, input.bmin[1], input.bmin[2] - border * cs];
  const hf = new Heightfield(W, W, bmin, cs, ch);
  expandHeights(input);
  rasterize(hf, input.tris, input.areas, cfg.walkableSlope, cfg.walkableClimb, input.bmax[1]);
  filterSpans(hf, cfg.walkableHeight, cfg.walkableClimb);
  return new Compact(hf, cfg.walkableHeight, cfg.walkableClimb);
}

export function bakeTile(input, cfg, cached = null) {
  const T = {}, t0 = performance.now();
  let cf = cached;
  if (!cf) { cf = compactOf(input, cfg); T.voxels = performance.now() - t0; }
  const t1 = performance.now();
  const area = cached ? cf.baseArea.slice() : null;
  if (cached) cf.area = area; else cf.baseArea = cf.area.slice();
  if (input.obstacles?.length) markShapes(cf, input.obstacles, () => 0);
  erode(cf, cfg.walkableRadius);
  if (input.volumes?.length) markShapes(cf, input.volumes, (s, a) => (s.area === undefined ? a : s.area));
  removeIslands(cf, cfg.minRegionArea, cfg.border);
  T.areas = performance.now() - t1;
  const t2 = performance.now();
  const regions = buildRegions(cf, cfg.border, cfg.regionCells);
  T.regions = performance.now() - t2;
  const t3 = performance.now();
  const contours = buildContours(cf, cfg.maxError / cfg.cs, cfg.maxEdgeCells, cfg.border);
  T.contours = performance.now() - t3;
  const t4 = performance.now();
  const mesh = buildPolyMesh(contours, cfg.nvp, cfg.tileCells, cfg.tileCells);
  T.polys = performance.now() - t4;
  const t5 = performance.now();
  const origin = [input.bmin[0], cf.bmin[1], input.bmin[2]];
  const detail = buildDetail(cf, mesh, cfg, origin);
  T.detail = performance.now() - t5;
  const nv = mesh.VX.length, verts = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) { verts[i * 3] = origin[0] + mesh.VX[i] * cfg.cs; verts[i * 3 + 1] = origin[1] + mesh.VY[i] * cfg.ch; verts[i * 3 + 2] = origin[2] + mesh.VZ[i] * cfg.cs; }
  T.total = performance.now() - t0;
  return {
    key: input.key, tx: input.tx, tz: input.tz, bmin: input.bmin, bmax: input.bmax,
    verts, polys: mesh.P, neis: mesh.N, areas: Uint8Array.from(mesh.areas), npolys: mesh.np, nvp: cfg.nvp,
    detail, stats: { triangles: input.tris ? input.tris.length / 9 : 0, reused: !!cached, spans: cf.n, regions: regions - 1, contours: contours.length, polys: mesh.np, verts: nv, failed: mesh.failed, ms: T },
    compact: cf,
  };
}
