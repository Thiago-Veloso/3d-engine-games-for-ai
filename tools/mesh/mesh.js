import { m4, quat, DEG } from '../../engine/core/math.js';
import { noise3, fbm3 } from '../noise.js';
import { mikkTangents } from './tangents.js';
import { simplify as simplifyData } from './simplify.js';

export const EXTRA = { tangent: 4, uv2: 2, joints: 4, weights: 4 };
const EXTRA_DEFAULT = { tangent: [1, 0, 0, 1], uv2: [0, 0], joints: [0, 0, 0, 0], weights: [1, 0, 0, 0] };
export const BASE_FLOATS = 12;

export class Mesh {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.idx = []; this.x = {}; this.tg = null; this.groupNames = null; }
  get vertexCount() { return this.p.length / 3; }
  get triangleCount() { return this.idx.length / 3; }
  get attributes() { return Object.keys(EXTRA).filter((k) => this.x[k]); }

  addVertex(p, n = [0, 1, 0], uv = [0, 0], c = [1, 1, 1, 0], extra) {
    if (extra) for (const k in extra) if (extra[k] && !this.x[k]) this.enableAttribute(k);
    this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.uv.push(uv[0], uv[1]); this.c.push(c[0], c[1], c[2], c[3] ?? 0);
    for (const k in this.x) { const v = extra?.[k] || EXTRA_DEFAULT[k]; for (let i = 0; i < EXTRA[k]; i++) this.x[k].push(v[i] ?? EXTRA_DEFAULT[k][i]); }
    return this.vertexCount - 1;
  }
  enableAttribute(k) {
    if (!EXTRA[k]) throw new Error(`unknown vertex attribute "${k}" (use ${Object.keys(EXTRA).join(', ')})`);
    if (!this.x[k]) { this.x[k] = []; for (let i = 0; i < this.vertexCount; i++) this.x[k].push(...EXTRA_DEFAULT[k]); }
    return this;
  }
  extraOf(i) { const o = {}; for (const k in this.x) o[k] = this.x[k].slice(i * EXTRA[k], (i + 1) * EXTRA[k]); return o; }
  setAttribute(i, k, v) { this.enableAttribute(k); for (let j = 0; j < EXTRA[k]; j++) this.x[k][i * EXTRA[k] + j] = v[j]; return this; }
  addTri(a, b, c) { this.idx.push(a, b, c); return this; }
  addQuad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); return this; }

  clone() { const m = new Mesh(); m.p = this.p.slice(); m.n = this.n.slice(); m.uv = this.uv.slice(); m.c = this.c.slice(); m.idx = this.idx.slice(); for (const k in this.x) m.x[k] = this.x[k].slice(); if (this.tg) { m.tg = this.tg.slice(); m.groupNames = this.groupNames.slice(); } return m; }

  named(name) { this.groupNames = [String(name)]; this.tg = new Array(this.triangleCount).fill(0); return this; }
  get name() { return this.groupNames && this.groupNames.length === 1 ? this.groupNames[0] : undefined; }
  set name(v) { this.named(v); }
  groupOf(t) { return this.tg ? this.groupNames[this.tg[t]] : undefined; }
  syncGroups() { if (this.tg && this.tg.length !== this.triangleCount) { const last = this.tg[this.tg.length - 1] ?? 0; while (this.tg.length < this.triangleCount) this.tg.push(last); this.tg.length = this.triangleCount; } return this; }
  parts() {
    this.syncGroups();
    if (!this.tg) return [];
    const out = this.groupNames.map((name) => ({ name, triangles: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
    for (let t = 0; t < this.tg.length; t++) {
      const g = out[this.tg[t]]; g.triangles++;
      for (let k = 0; k < 3; k++) { const v = this.idx[t * 3 + k]; for (let a = 0; a < 3; a++) { g.min[a] = Math.min(g.min[a], this.p[v * 3 + a]); g.max[a] = Math.max(g.max[a], this.p[v * 3 + a]); } }
    }
    return out.filter((g) => g.triangles).map((g) => ({ name: g.name, triangles: g.triangles, bounds: { min: g.min, max: g.max } }));
  }
  part(name) {
    this.syncGroups();
    const want = typeof name === 'function' ? name : (n) => n === name, m = new Mesh(), map = new Map();
    for (const k in this.x) m.enableAttribute(k);
    for (let t = 0; t < this.triangleCount; t++) {
      if (!this.tg || !want(this.groupNames[this.tg[t]])) continue;
      const ids = [0, 1, 2].map((k) => { const v = this.idx[t * 3 + k]; if (!map.has(v)) map.set(v, m.addVertex(this.p.slice(v * 3, v * 3 + 3), this.n.slice(v * 3, v * 3 + 3), this.uv.slice(v * 2, v * 2 + 2), this.c.slice(v * 4, v * 4 + 4), this.extraOf(v))); return map.get(v); });
      m.addTri(ids[0], ids[1], ids[2]);
    }
    if (typeof name === 'string') m.named(name);
    return m;
  }

  transform(t) {
    let m = t;
    if (!(t instanceof Float32Array)) {
      const r = t.rotation ? (t.rotation.length === 4 ? t.rotation : quat.euler(t.rotation[0] * DEG, t.rotation[1] * DEG, t.rotation[2] * DEG)) : undefined;
      m = m4.trs(t.position, r, t.scale ?? 1);
    }
    const nm = m4.invert(m);
    for (let i = 0; i < this.p.length; i += 3) {
      const [x, y, z] = [this.p[i], this.p[i + 1], this.p[i + 2]];
      this.p[i] = m[0] * x + m[4] * y + m[8] * z + m[12]; this.p[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; this.p[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      const [a, b, c] = [this.n[i], this.n[i + 1], this.n[i + 2]];
      let nx = nm[0] * a + nm[1] * b + nm[2] * c, ny = nm[4] * a + nm[5] * b + nm[6] * c, nz = nm[8] * a + nm[9] * b + nm[10] * c;
      const l = Math.hypot(nx, ny, nz) || 1; this.n[i] = nx / l; this.n[i + 1] = ny / l; this.n[i + 2] = nz / l;
    }
    const tg = this.x.tangent;
    if (tg) for (let i = 0; i < tg.length; i += 4) {
      const [a, b, c] = [tg[i], tg[i + 1], tg[i + 2]];
      const tx = m[0] * a + m[4] * b + m[8] * c, ty = m[1] * a + m[5] * b + m[9] * c, tz = m[2] * a + m[6] * b + m[10] * c, l = Math.hypot(tx, ty, tz) || 1;
      tg[i] = tx / l; tg[i + 1] = ty / l; tg[i + 2] = tz / l;
    }
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
    if (det < 0) {
      for (let i = 0; i < this.idx.length; i += 3) { const t2 = this.idx[i + 1]; this.idx[i + 1] = this.idx[i + 2]; this.idx[i + 2] = t2; }
      if (tg) for (let i = 3; i < tg.length; i += 4) tg[i] = -tg[i];
    }
    return this;
  }
  translate(x, y, z) { return this.transform({ position: [x, y, z] }); }
  rotate(xDeg, yDeg, zDeg) { return this.transform({ rotation: [xDeg, yDeg, zDeg] }); }
  scale(x, y = x, z = x) { return this.transform({ scale: [x, y, z] }); }

  merge(...meshes) {
    if (meshes.some((o) => o.tg) || this.tg) {
      this.syncGroups();
      if (!this.tg) { this.tg = new Array(this.triangleCount).fill(0); this.groupNames = ['unnamed']; if (!this.triangleCount) this.groupNames = []; }
      for (const o of meshes) {
        o.syncGroups?.();
        const names = o.tg ? o.groupNames : ['unnamed'], ids = names.map((nm) => { let k = this.groupNames.indexOf(nm); if (k < 0) { k = this.groupNames.length; this.groupNames.push(nm); } return k; });
        for (let t = 0; t < o.triangleCount; t++) this.tg.push(ids[o.tg ? o.tg[t] : 0]);
      }
    }
    for (const o of meshes) {
      const base = this.vertexCount, count = o.vertexCount;
      for (const k in o.x) this.enableAttribute(k);
      this.p.push(...o.p); this.n.push(...o.n); this.uv.push(...o.uv); this.c.push(...o.c);
      for (const k in this.x) { if (o.x[k]) this.x[k].push(...o.x[k]); else for (let i = 0; i < count; i++) this.x[k].push(...EXTRA_DEFAULT[k]); }
      for (const i of o.idx) this.idx.push(i + base);
    }
    return this;
  }
  static merge(...meshes) { return new Mesh().merge(...meshes); }

  computeNormals({ flat = false, crease, groups } = {}) {
    if (!flat && (crease !== undefined || groups !== undefined)) return this.autoSmooth(crease ?? 180, groups);
    if (flat) {
      const m = new Mesh();
      for (let i = 0; i < this.idx.length; i += 3) {
        const ids = [this.idx[i], this.idx[i + 1], this.idx[i + 2]];
        const P = ids.map((k) => [this.p[k * 3], this.p[k * 3 + 1], this.p[k * 3 + 2]]);
        const n = faceNormal(P[0], P[1], P[2]);
        const v = ids.map((k, j) => m.addVertex(P[j], n, [this.uv[k * 2], this.uv[k * 2 + 1]], this.c.slice(k * 4, k * 4 + 4), this.extraOf(k)));
        m.addTri(v[0], v[1], v[2]);
      }
      Object.assign(this, { p: m.p, n: m.n, uv: m.uv, c: m.c, idx: m.idx, x: m.x });
      return this;
    }
    const acc = new Float64Array(this.p.length);
    for (let i = 0; i < this.idx.length; i += 3) {
      const [a, b, c] = [this.idx[i], this.idx[i + 1], this.idx[i + 2]];
      const pa = [this.p[a * 3], this.p[a * 3 + 1], this.p[a * 3 + 2]], pb = [this.p[b * 3], this.p[b * 3 + 1], this.p[b * 3 + 2]], pc = [this.p[c * 3], this.p[c * 3 + 1], this.p[c * 3 + 2]];
      const e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      for (const k of [a, b, c]) { acc[k * 3] += n[0]; acc[k * 3 + 1] += n[1]; acc[k * 3 + 2] += n[2]; }
    }
    for (let i = 0; i < acc.length; i += 3) {
      const l = Math.hypot(acc[i], acc[i + 1], acc[i + 2]) || 1;
      this.n[i] = acc[i] / l; this.n[i + 1] = acc[i + 1] / l; this.n[i + 2] = acc[i + 2] / l;
    }
    return this;
  }

  autoSmooth(crease = 40, groups) {
    this.syncGroups();
    const nt = this.triangleCount, nv = this.vertexCount, P = this.p, I = this.idx;
    const grp = groups === 'parts' ? (t) => (this.tg ? this.tg[t] : 0) : Array.isArray(groups) ? (t) => groups[t] : typeof groups === 'function' ? groups : () => 0;
    const b = this.bounds(), q = Math.max(1e-9, (b.radius || 1) * 1e-6), posKey = new Map(), pid = new Int32Array(nv);
    for (let i = 0; i < nv; i++) { const k = `${Math.round(P[i * 3] / q)},${Math.round(P[i * 3 + 1] / q)},${Math.round(P[i * 3 + 2] / q)}`; let id = posKey.get(k); if (id === undefined) { id = posKey.size; posKey.set(k, id); } pid[i] = id; }
    const FN = new Float64Array(nt * 3), CW = new Float64Array(nt * 3), G = new Array(nt);
    for (let t = 0; t < nt; t++) {
      const v = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]], X = v.map((k) => [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]]);
      const n = cross3([X[1][0] - X[0][0], X[1][1] - X[0][1], X[1][2] - X[0][2]], [X[2][0] - X[0][0], X[2][1] - X[0][1], X[2][2] - X[0][2]]), l = Math.hypot(n[0], n[1], n[2]) || 1;
      FN[t * 3] = n[0] / l; FN[t * 3 + 1] = n[1] / l; FN[t * 3 + 2] = n[2] / l; G[t] = grp(t);
      for (let k = 0; k < 3; k++) {
        const a = X[k], e1 = X[(k + 1) % 3].map((x, j) => x - a[j]), e2 = X[(k + 2) % 3].map((x, j) => x - a[j]), d = Math.hypot(...e1) * Math.hypot(...e2);
        CW[t * 3 + k] = d > 0 ? Math.acos(Math.max(-1, Math.min(1, (e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2]) / d))) : 0;
      }
    }
    const around = new Map();
    for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const id = pid[I[t * 3 + k]]; let L = around.get(id); if (!L) around.set(id, L = []); L.push(t * 3 + k); }
    const cosC = Math.cos(Math.min(180, crease) * Math.PI / 180) - 1e-9, m = new Mesh(), made = new Map(), out = [];
    for (const k in this.x) m.enableAttribute(k);
    for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) {
      const v = I[t * 3 + k], L = around.get(pid[v]), n = [0, 0, 0];
      for (const c of L) {
        const u = (c / 3) | 0;
        if (G[u] !== G[t] || FN[u * 3] * FN[t * 3] + FN[u * 3 + 1] * FN[t * 3 + 1] + FN[u * 3 + 2] * FN[t * 3 + 2] < cosC) continue;
        const w = CW[c]; n[0] += FN[u * 3] * w; n[1] += FN[u * 3 + 1] * w; n[2] += FN[u * 3 + 2] * w;
      }
      const l = Math.hypot(n[0], n[1], n[2]) || 1, nn = [n[0] / l, n[1] / l, n[2] / l];
      const key = v + ':' + nn.map((x) => Math.round(x * 1e4)).join(',');
      let id = made.get(key);
      if (id === undefined) { id = m.addVertex(P.slice(v * 3, v * 3 + 3), nn, this.uv.slice(v * 2, v * 2 + 2), this.c.slice(v * 4, v * 4 + 4), this.extraOf(v)); made.set(key, id); }
      out.push(id);
    }
    Object.assign(this, { p: m.p, n: m.n, uv: m.uv, c: m.c, idx: out, x: m.x });
    return this;
  }

  weld(eps = 1e-4) {
    const map = new Map(), remap = new Int32Array(this.vertexCount), m = new Mesh();
    for (let i = 0; i < this.vertexCount; i++) {
      const key = `${Math.round(this.p[i * 3] / eps)},${Math.round(this.p[i * 3 + 1] / eps)},${Math.round(this.p[i * 3 + 2] / eps)}`;
      if (map.has(key)) remap[i] = map.get(key);
      else { const v = m.addVertex(this.p.slice(i * 3, i * 3 + 3), this.n.slice(i * 3, i * 3 + 3), this.uv.slice(i * 2, i * 2 + 2), this.c.slice(i * 4, i * 4 + 4), this.extraOf(i)); map.set(key, v); remap[i] = v; }
    }
    this.syncGroups();
    const tg = this.tg ? [] : null;
    for (let i = 0; i < this.idx.length; i += 3) {
      const a = remap[this.idx[i]], b = remap[this.idx[i + 1]], c = remap[this.idx[i + 2]];
      if (a !== b && b !== c && a !== c) { m.addTri(a, b, c); if (tg) tg.push(this.tg[i / 3]); }
    }
    Object.assign(this, { p: m.p, n: m.n, uv: m.uv, c: m.c, idx: m.idx, x: m.x, tg });
    return this;
  }

  mirror(axis = 'x', { at = 0, keep = '+', clip = true, weld = 1e-4, seam = 'auto' } = {}) {
    const k = { x: 0, y: 1, z: 2 }[axis];
    if (k === undefined) throw new Error(`mirror axis "${axis}" (use x, y or z)`);
    this.syncGroups();
    const sg = keep === '-' ? -1 : 1, side = (v) => sg * (this.p[v * 3 + k] - at);
    const lerp = (a, b, t) => {
      const L = (arr, n) => Array.from({ length: n }, (_, j) => arr[a * n + j] + (arr[b * n + j] - arr[a * n + j]) * t);
      const n = L(this.n, 3), l = Math.hypot(...n) || 1, x = {};
      for (const key in this.x) x[key] = key === 'joints' ? this.x[key].slice((t < 0.5 ? a : b) * 4, (t < 0.5 ? a : b) * 4 + 4) : L(this.x[key], EXTRA[key]);
      const p = L(this.p, 3); p[k] = at;
      return this.addVertex(p, n.map((v) => v / l), L(this.uv, 2), L(this.c, 4), x);
    };
    if (clip) {
      const idx = [], tg = this.tg ? [] : null, cut = new Map();
      const edgeVert = (a, b) => { const key = a < b ? a + ',' + b : b + ',' + a; if (!cut.has(key)) { const sa = side(a), sb = side(b); cut.set(key, lerp(a, b, sa / (sa - sb))); } return cut.get(key); };
      for (let t = 0; t < this.triangleCount; t++) {
        const v = [this.idx[t * 3], this.idx[t * 3 + 1], this.idx[t * 3 + 2]], s = v.map((i) => side(i)), inside = s.map((x) => x >= -weld);
        if (inside.every(Boolean)) { idx.push(...v); if (tg) tg.push(this.tg[t]); continue; }
        if (!inside.some(Boolean)) continue;
        const poly = [];
        for (let j = 0; j < 3; j++) {
          const a = v[j], b = v[(j + 1) % 3], ia = inside[j], ib = inside[(j + 1) % 3];
          if (ia) poly.push(a);
          if (ia !== ib && Math.abs(s[j]) > weld && Math.abs(s[(j + 1) % 3]) > weld) poly.push(edgeVert(a, b));
        }
        for (let j = 1; j + 1 < poly.length; j++) { idx.push(poly[0], poly[j], poly[j + 1]); if (tg) tg.push(this.tg[t]); }
      }
      this.idx = idx; if (tg) this.tg = tg;
    }
    const n0 = this.vertexCount, map = new Int32Array(n0), onSeam = new Uint8Array(n0);
    for (let v = 0; v < n0; v++) if (Math.abs(this.p[v * 3 + k] - at) <= weld) { this.p[v * 3 + k] = at; onSeam[v] = 1; }
    for (let v = 0; v < n0; v++) {
      if (onSeam[v] && seam === 'smooth') { this.n[v * 3 + k] = 0; const l = Math.hypot(this.n[v * 3], this.n[v * 3 + 1], this.n[v * 3 + 2]) || 1; for (let j = 0; j < 3; j++) this.n[v * 3 + j] /= l; }
      if (onSeam[v] && Math.abs(this.n[v * 3 + k]) < 1e-3) { map[v] = v; continue; }
      const p = this.p.slice(v * 3, v * 3 + 3), n = this.n.slice(v * 3, v * 3 + 3), x = this.extraOf(v);
      p[k] = 2 * at - p[k]; n[k] = -n[k];
      if (x.tangent) { x.tangent[k] = -x.tangent[k]; x.tangent[3] = -x.tangent[3]; }
      map[v] = this.addVertex(p, n, this.uv.slice(v * 2, v * 2 + 2), this.c.slice(v * 4, v * 4 + 4), x);
    }
    const nt = this.idx.length / 3;
    for (let t = 0; t < nt; t++) { this.idx.push(map[this.idx[t * 3]], map[this.idx[t * 3 + 2]], map[this.idx[t * 3 + 1]]); if (this.tg) this.tg.push(this.tg[t]); }
    return this;
  }

  displace(fn) {
    for (let i = 0; i < this.vertexCount; i++) {
      const p = [this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]], n = [this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]];
      const d = fn(p, n, i);
      const off = typeof d === 'number' ? [n[0] * d, n[1] * d, n[2] * d] : d;
      this.p[i * 3] += off[0]; this.p[i * 3 + 1] += off[1]; this.p[i * 3 + 2] += off[2];
    }
    return this;
  }
  noiseDisplace({ amount = 0.1, frequency = 1, octaves = 4, seed = 0 } = {}) {
    return this.displace((p) => amount * fbm3(p[0] * frequency, p[1] * frequency, p[2] * frequency, { octaves, seed }));
  }
  deform(fn, { normals = true } = {}) {
    const n = this.vertexCount, out = new Float64Array(n * 3), tg = this.x.tangent;
    const h = Math.max(1e-7, (this.bounds().radius || 1) * 1e-5);
    let negDet = 0;
    for (let i = 0; i < n; i++) {
      const p = [this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]], q = fn(p.slice(), i);
      out[i * 3] = q[0]; out[i * 3 + 1] = q[1]; out[i * 3 + 2] = q[2];
      if (!normals) continue;
      const J = [0, 1, 2].map((k) => { const a = p.slice(), b = p.slice(); a[k] += h; b[k] -= h; const qa = fn(a, i), qb = fn(b, i); return [(qa[0] - qb[0]) / (2 * h), (qa[1] - qb[1]) / (2 * h), (qa[2] - qb[2]) / (2 * h)]; });
      const [c0, c1, c2] = J, cof = [cross3(c1, c2), cross3(c2, c0), cross3(c0, c1)];
      if (c0[0] * cof[0][0] + c0[1] * cof[0][1] + c0[2] * cof[0][2] < 0) negDet++;
      const nn = [this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]];
      const r = [cof[0][0] * nn[0] + cof[1][0] * nn[1] + cof[2][0] * nn[2], cof[0][1] * nn[0] + cof[1][1] * nn[1] + cof[2][1] * nn[2], cof[0][2] * nn[0] + cof[1][2] * nn[1] + cof[2][2] * nn[2]];
      const l = Math.hypot(r[0], r[1], r[2]);
      if (l > 0) { this.n[i * 3] = r[0] / l; this.n[i * 3 + 1] = r[1] / l; this.n[i * 3 + 2] = r[2] / l; }
      if (tg) {
        const t = [tg[i * 4], tg[i * 4 + 1], tg[i * 4 + 2]], u = [c0[0] * t[0] + c1[0] * t[1] + c2[0] * t[2], c0[1] * t[0] + c1[1] * t[1] + c2[1] * t[2], c0[2] * t[0] + c1[2] * t[1] + c2[2] * t[2]], ul = Math.hypot(u[0], u[1], u[2]);
        if (ul > 0) { tg[i * 4] = u[0] / ul; tg[i * 4 + 1] = u[1] / ul; tg[i * 4 + 2] = u[2] / ul; }
        if (c0[0] * cof[0][0] + c0[1] * cof[0][1] + c0[2] * cof[0][2] < 0) tg[i * 4 + 3] = -tg[i * 4 + 3];
      }
    }
    for (let i = 0; i < n * 3; i++) this.p[i] = out[i];
    if (normals && n && negDet === n) {
      for (let i = 0; i < this.idx.length; i += 3) { const t = this.idx[i + 1]; this.idx[i + 1] = this.idx[i + 2]; this.idx[i + 2] = t; }
      for (let i = 0; i < n * 3; i++) this.n[i] = -this.n[i];
      if (tg) for (let i = 3; i < tg.length; i += 4) tg[i] = -tg[i];
    }
    return this;
  }
  taper(fn) { return this.deform(([x, y, z]) => { const s = fn(y); return [x * s, y, z * s]; }); }
  bend(radiansPerMeter) {
    return this.deform(([x, y, z]) => {
      const a = y * radiansPerMeter; if (Math.abs(a) < 1e-6) return [x, y, z];
      const r = 1 / radiansPerMeter;
      return [r - (r - x) * Math.cos(a), (r - x) * Math.sin(a), z];
    });
  }
  twist(radiansPerMeter) { return this.deform(([x, y, z]) => { const a = y * radiansPerMeter, c = Math.cos(a), s = Math.sin(a); return [x * c - z * s, y, x * s + z * c]; }); }

  splitFaces() {
    const m = new Mesh();
    for (const k in this.x) m.enableAttribute(k);
    for (let i = 0; i < this.idx.length; i++) {
      const v = this.idx[i];
      m.addVertex(this.p.slice(v * 3, v * 3 + 3), this.n.slice(v * 3, v * 3 + 3), this.uv.slice(v * 2, v * 2 + 2), this.c.slice(v * 4, v * 4 + 4), this.extraOf(v));
    }
    m.idx = Array.from({ length: this.idx.length }, (_, i) => i);
    Object.assign(this, { p: m.p, n: m.n, uv: m.uv, c: m.c, idx: m.idx, x: m.x });
    return this;
  }
  facets({ angle = 1 } = {}) {
    const nt = this.triangleCount, b = this.bounds(), q = Math.max(1e-9, (b.radius || 1) * 1e-6), pid = new Map(), id = (v) => { const k = `${Math.round(this.p[v * 3] / q)},${Math.round(this.p[v * 3 + 1] / q)},${Math.round(this.p[v * 3 + 2] / q)}`; let x = pid.get(k); if (x === undefined) { x = pid.size; pid.set(k, x); } return x; };
    const N = [], C = [], edges = new Map(), cosA = Math.cos(angle * Math.PI / 180);
    for (let t = 0; t < nt; t++) {
      const v = [this.idx[t * 3], this.idx[t * 3 + 1], this.idx[t * 3 + 2]], P = v.map((k) => [this.p[k * 3], this.p[k * 3 + 1], this.p[k * 3 + 2]]);
      N.push(faceNormal(P[0], P[1], P[2])); C.push(v.map((k) => this.c.slice(k * 4, k * 4 + 3)).flat());
      const w = v.map(id);
      for (let k = 0; k < 3; k++) { const a = w[k], c = w[(k + 1) % 3], key = a < c ? a + ',' + c : c + ',' + a; const L = edges.get(key); if (L) L.push(t); else edges.set(key, [t]); }
    }
    const parent = Array.from({ length: nt }, (_, i) => i), find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const sameColor = (a, b) => C[a].every((x, k) => Math.abs(x - C[b][k]) < 1e-4);
    for (const L of edges.values()) if (L.length === 2) { const [a, c] = L; if (N[a][0] * N[c][0] + N[a][1] * N[c][1] + N[a][2] * N[c][2] >= cosA && sameColor(a, c)) parent[find(a)] = find(c); }
    const ids = new Map();
    return Array.from({ length: nt }, (_, t) => { const r = find(t); if (!ids.has(r)) ids.set(r, ids.size); return ids.get(r); });
  }
  paintFaces(fn, { palette = null, split = true } = {}) {
    if (split) this.splitFaces();
    this.syncGroups();
    const col = (c) => (typeof c === 'string' && palette && palette[c] !== undefined ? col(palette[c]) : typeof c === 'string' ? hexLinear(c) : c);
    for (let t = 0; t < this.triangleCount; t++) {
      const v = [this.idx[t * 3], this.idx[t * 3 + 1], this.idx[t * 3 + 2]], P = v.map((k) => [this.p[k * 3], this.p[k * 3 + 1], this.p[k * 3 + 2]]);
      const center = [0, 1, 2].map((k) => (P[0][k] + P[1][k] + P[2][k]) / 3), c = fn(center, faceNormal(P[0], P[1], P[2]), t, this.groupOf(t));
      if (c === null || c === undefined || c === false) continue;
      const rgb = col(c);
      for (const k of v) { this.c[k * 4] = rgb[0]; this.c[k * 4 + 1] = rgb[1]; this.c[k * 4 + 2] = rgb[2]; }
    }
    return this;
  }
  jitterColors({ amount = 0.06, hue = 0.015, saturation = 0.05, seed = 1, by = 'facet', angle = 1 } = {}) {
    this.splitFaces();
    const groups = by === 'triangle' ? Array.from({ length: this.triangleCount }, (_, t) => t) : this.facets({ angle }), done = new Map();
    const hash = (x) => { let h = (seed * 374761393 + x * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
    const key = new Map(), b = this.bounds(), q = Math.max(1e-6, (b.radius || 1) * 1e-3);
    for (let t = 0; t < this.triangleCount; t++) {
      const g = groups[t]; if (key.has(g)) continue;
      const v = this.idx[t * 3];
      key.set(g, Math.round(this.p[v * 3] / q) * 73856093 ^ Math.round(this.p[v * 3 + 1] / q) * 19349663 ^ Math.round(this.p[v * 3 + 2] / q) * 83492791);
    }
    for (let t = 0; t < this.triangleCount; t++) {
      const g = groups[t]; let f = done.get(g);
      if (!f) { const k = key.get(g); f = [hash(k) * 2 - 1, hash(k + 1) * 2 - 1, hash(k + 2) * 2 - 1]; done.set(g, f); }
      for (let j = 0; j < 3; j++) {
        const v = this.idx[t * 3 + j], [r, gg, bb] = jitterRgb([this.c[v * 4], this.c[v * 4 + 1], this.c[v * 4 + 2]], f[0] * amount, f[1] * hue, f[2] * saturation);
        this.c[v * 4] = r; this.c[v * 4 + 1] = gg; this.c[v * 4 + 2] = bb;
      }
    }
    return this;
  }

  colorize(fn) {
    for (let i = 0; i < this.vertexCount; i++) {
      const c = fn([this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]], [this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]], i);
      this.c[i * 4] = c[0]; this.c[i * 4 + 1] = c[1]; this.c[i * 4 + 2] = c[2]; if (c.length > 3) this.c[i * 4 + 3] = c[3];
    }
    return this;
  }
  wind(fnOrRange = {}) {
    const fn = typeof fnOrRange === 'function' ? fnOrRange : (() => {
      const b = this.bounds(); const y0 = fnOrRange.from ?? b.min[1], y1 = fnOrRange.to ?? b.max[1], s = fnOrRange.strength ?? 1;
      return (p) => s * Math.pow(Math.min(1, Math.max(0, (p[1] - y0) / (y1 - y0 || 1))), 2);
    })();
    for (let i = 0; i < this.vertexCount; i++) this.c[i * 4 + 3] = fn([this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]]);
    return this;
  }
  uvBox(scale = 1) {
    for (let i = 0; i < this.vertexCount; i++) {
      const [x, y, z] = [this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]], [a, b, c] = [Math.abs(this.n[i * 3]), Math.abs(this.n[i * 3 + 1]), Math.abs(this.n[i * 3 + 2])];
      const uv = a >= b && a >= c ? [z, y] : b >= c ? [x, z] : [x, y];
      this.uv[i * 2] = uv[0] * scale; this.uv[i * 2 + 1] = uv[1] * scale;
    }
    return this;
  }
  uvScale(su, sv = su) { for (let i = 0; i < this.uv.length; i += 2) { this.uv[i] *= su; this.uv[i + 1] *= sv; } return this; }

  flattenBelow(y) { for (let i = 1; i < this.p.length; i += 3) if (this.p[i] < y) this.p[i] = y; return this; }

  bounds() {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.p.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], this.p[i + k]); max[k] = Math.max(max[k], this.p[i + k]); }
    if (!this.p.length) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], radius: 0 };
    const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    let r = 0; for (let i = 0; i < this.p.length; i += 3) r = Math.max(r, Math.hypot(this.p[i] - center[0], this.p[i + 1] - center[1], this.p[i + 2] - center[2]));
    return { min, max, center, radius: r };
  }

  computeTangents() {
    const r = mikkTangents(this.p, this.n, this.uv, this.idx);
    for (const v of r.dup) {
      this.p.push(this.p[v * 3], this.p[v * 3 + 1], this.p[v * 3 + 2]); this.n.push(this.n[v * 3], this.n[v * 3 + 1], this.n[v * 3 + 2]);
      this.uv.push(this.uv[v * 2], this.uv[v * 2 + 1]); this.c.push(this.c[v * 4], this.c[v * 4 + 1], this.c[v * 4 + 2], this.c[v * 4 + 3]);
      for (const k in this.x) for (let j = 0; j < EXTRA[k]; j++) this.x[k].push(this.x[k][v * EXTRA[k] + j]);
    }
    this.idx = Array.from(r.indices);
    this.enableAttribute('tangent');
    this.x.tangent = Array.from(r.tangents);
    return this;
  }

  simplify(opts = {}) {
    const d = simplifyData(this.toData(), opts);
    Object.assign(this, Mesh.fromData(d));
    this.simplifyError = d.geometricError;
    return this;
  }
  static fromData(d) {
    const m = new Mesh(), S = d.stride || BASE_FLOATS, v = d.vertices, n = v.length / S, attrs = d.attributes || [];
    for (const k of attrs) m.x[k] = [];
    for (let i = 0; i < n; i++) {
      const o = i * S;
      m.p.push(v[o], v[o + 1], v[o + 2]); m.n.push(v[o + 3], v[o + 4], v[o + 5]); m.uv.push(v[o + 6], v[o + 7]); m.c.push(v[o + 8], v[o + 9], v[o + 10], v[o + 11]);
      let off = o + BASE_FLOATS;
      for (const k of attrs) { for (let j = 0; j < EXTRA[k]; j++) m.x[k].push(v[off + j]); off += EXTRA[k]; }
    }
    m.idx = Array.from(d.indices);
    if (d.groups && d.groups.ids.length === m.triangleCount) { m.groupNames = d.groups.names.slice(); m.tg = Array.from(d.groups.ids); }
    return m;
  }

  toData() {
    const attributes = this.attributes, stride = BASE_FLOATS + attributes.reduce((s, k) => s + EXTRA[k], 0);
    const n = this.vertexCount, v = new Float32Array(n * stride);
    for (let i = 0; i < n; i++) {
      let o = i * stride;
      v.set([this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2], this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2], this.uv[i * 2], this.uv[i * 2 + 1],
        this.c[i * 4], this.c[i * 4 + 1], this.c[i * 4 + 2], this.c[i * 4 + 3]], o);
      o += BASE_FLOATS;
      for (const k of attributes) { const z = EXTRA[k]; for (let j = 0; j < z; j++) v[o + j] = this.x[k][i * z + j]; o += z; }
    }
    const d = { vertices: v, indices: new Uint32Array(this.idx), bounds: this.bounds(), triangles: this.triangleCount, attributes, stride };
    if (this.tg) { this.syncGroups(); d.groups = { names: this.groupNames.slice(), ids: Uint16Array.from(this.tg) }; }
    return d;
  }
}

export function hexLinear(hex) {
  if (Array.isArray(hex)) return hex.slice(0, 3);
  const h = String(hex).replace('#', ''), n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
}
const toS = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055), toL = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
function jitterRgb(rgb, dv, dh, ds) {
  const [r, g, b] = rgb.map(toS), mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0; if (d > 1e-6) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (((h / 6 + dh) % 1) + 1) % 1;
  const s = Math.min(1, Math.max(0, (mx > 0 ? d / mx : 0) * (1 + ds))), v = Math.min(1, Math.max(0, mx * (1 + dv)));
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const out = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  return out.map(toL);
}

const cross3 = (a, b) =>[a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function faceNormal(a, b, c) {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const l = Math.hypot(...n) || 1; return [n[0] / l, n[1] / l, n[2] / l];
}
export { noise3 };
