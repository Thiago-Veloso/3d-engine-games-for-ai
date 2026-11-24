// Mesh building toolkit. A Mesh holds plain arrays while it is being built and becomes typed arrays with toData().
// Vertex = position, normal, uv, color (rgba). Color rgb tints the material; color alpha is the wind weight (0 rigid, 1 sways).
// Optional vertex attributes (EXTRA): tangent (xyz + handedness w), uv2, joints and weights (4 bone indices and weights,
// for skinning). A mesh has an extra attribute once any vertex sets it; the others get its default.
import { m4, quat, DEG } from '../../engine/core/math.js';
import { noise3, fbm3 } from '../noise.js';
import { mikkTangents } from './tangents.js';
import { simplify as simplifyData } from './simplify.js';

/** Optional attributes in their fixed order after the base vertex (pos3 nrm3 uv2 col4): name -> float count. */
export const EXTRA = { tangent: 4, uv2: 2, joints: 4, weights: 4 };
const EXTRA_DEFAULT = { tangent: [1, 0, 0, 1], uv2: [0, 0], joints: [0, 0, 0, 0], weights: [1, 0, 0, 0] };
export const BASE_FLOATS = 12;

export class Mesh {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.idx = []; this.x = {}; }
  get vertexCount() { return this.p.length / 3; }
  get triangleCount() { return this.idx.length / 3; }
  /** Names of the optional attributes this mesh has, in layout order. */
  get attributes() { return Object.keys(EXTRA).filter((k) => this.x[k]); }

  /** extra: optional { tangent: [x, y, z, w], uv2: [u, v], joints: [a, b, c, d], weights: [a, b, c, d] }. */
  addVertex(p, n = [0, 1, 0], uv = [0, 0], c = [1, 1, 1, 0], extra) {
    if (extra) for (const k in extra) if (extra[k] && !this.x[k]) this.enableAttribute(k);
    this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.uv.push(uv[0], uv[1]); this.c.push(c[0], c[1], c[2], c[3] ?? 0);
    for (const k in this.x) { const v = extra?.[k] || EXTRA_DEFAULT[k]; for (let i = 0; i < EXTRA[k]; i++) this.x[k].push(v[i] ?? EXTRA_DEFAULT[k][i]); }
    return this.vertexCount - 1;
  }
  /** Adds an optional attribute (tangent, uv2, joints, weights) with its default on every vertex so far. */
  enableAttribute(k) {
    if (!EXTRA[k]) throw new Error(`unknown vertex attribute "${k}" (use ${Object.keys(EXTRA).join(', ')})`);
    if (!this.x[k]) { this.x[k] = []; for (let i = 0; i < this.vertexCount; i++) this.x[k].push(...EXTRA_DEFAULT[k]); }
    return this;
  }
  /** Optional attribute values of vertex i: { tangent, uv2, ... } (only the ones the mesh has). */
  extraOf(i) { const o = {}; for (const k in this.x) o[k] = this.x[k].slice(i * EXTRA[k], (i + 1) * EXTRA[k]); return o; }
  /** Sets optional attribute k of vertex i. */
  setAttribute(i, k, v) { this.enableAttribute(k); for (let j = 0; j < EXTRA[k]; j++) this.x[k][i * EXTRA[k] + j] = v[j]; return this; }
  addTri(a, b, c) { this.idx.push(a, b, c); return this; }
  /** Quad a-b-c-d counter-clockwise when seen from the front. */
  addQuad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); return this; }

  clone() { const m = new Mesh(); m.p = this.p.slice(); m.n = this.n.slice(); m.uv = this.uv.slice(); m.c = this.c.slice(); m.idx = this.idx.slice(); for (const k in this.x) m.x[k] = this.x[k].slice(); return m; }

  /** Applies a 4x4 matrix, or { position, rotation: quat | [xDeg,yDeg,zDeg], scale }. Normals are transformed too. */
  transform(t) {
    let m = t;
    if (!(t instanceof Float32Array)) {
      const r = t.rotation ? (t.rotation.length === 4 ? t.rotation : quat.euler(t.rotation[0] * DEG, t.rotation[1] * DEG, t.rotation[2] * DEG)) : undefined;
      m = m4.trs(t.position, r, t.scale ?? 1);
    }
    const nm = m4.invert(m); // normal matrix = transpose(inverse)
    for (let i = 0; i < this.p.length; i += 3) {
      const [x, y, z] = [this.p[i], this.p[i + 1], this.p[i + 2]];
      this.p[i] = m[0] * x + m[4] * y + m[8] * z + m[12]; this.p[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; this.p[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
      const [a, b, c] = [this.n[i], this.n[i + 1], this.n[i + 2]];
      let nx = nm[0] * a + nm[1] * b + nm[2] * c, ny = nm[4] * a + nm[5] * b + nm[6] * c, nz = nm[8] * a + nm[9] * b + nm[10] * c;
      const l = Math.hypot(nx, ny, nz) || 1; this.n[i] = nx / l; this.n[i + 1] = ny / l; this.n[i + 2] = nz / l;
    }
    const tg = this.x.tangent; // tangents follow the surface: model matrix (not the normal matrix)
    if (tg) for (let i = 0; i < tg.length; i += 4) {
      const [a, b, c] = [tg[i], tg[i + 1], tg[i + 2]];
      const tx = m[0] * a + m[4] * b + m[8] * c, ty = m[1] * a + m[5] * b + m[9] * c, tz = m[2] * a + m[6] * b + m[10] * c, l = Math.hypot(tx, ty, tz) || 1;
      tg[i] = tx / l; tg[i + 1] = ty / l; tg[i + 2] = tz / l;
    }
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
    if (det < 0) {
      for (let i = 0; i < this.idx.length; i += 3) { const t2 = this.idx[i + 1]; this.idx[i + 1] = this.idx[i + 2]; this.idx[i + 2] = t2; }
      if (tg) for (let i = 3; i < tg.length; i += 4) tg[i] = -tg[i]; // a mirror flips the bitangent
    }
    return this;
  }
  translate(x, y, z) { return this.transform({ position: [x, y, z] }); }
  rotate(xDeg, yDeg, zDeg) { return this.transform({ rotation: [xDeg, yDeg, zDeg] }); }
  scale(x, y = x, z = x) { return this.transform({ scale: [x, y, z] }); }

  /** Appends other meshes into this one. */
  merge(...meshes) {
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

  /** Recomputes normals. flat: true gives faceted shading (vertices are split). */
  computeNormals({ flat = false } = {}) {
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
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]; // area weighted
      for (const k of [a, b, c]) { acc[k * 3] += n[0]; acc[k * 3 + 1] += n[1]; acc[k * 3 + 2] += n[2]; }
    }
    for (let i = 0; i < acc.length; i += 3) {
      const l = Math.hypot(acc[i], acc[i + 1], acc[i + 2]) || 1;
      this.n[i] = acc[i] / l; this.n[i + 1] = acc[i + 1] / l; this.n[i + 2] = acc[i + 2] / l;
    }
    return this;
  }

  /** Merges vertices closer than eps (needed before smooth normals or displacement of primitives with seams). */
  weld(eps = 1e-4) {
    const map = new Map(), remap = new Int32Array(this.vertexCount), m = new Mesh();
    for (let i = 0; i < this.vertexCount; i++) {
      const key = `${Math.round(this.p[i * 3] / eps)},${Math.round(this.p[i * 3 + 1] / eps)},${Math.round(this.p[i * 3 + 2] / eps)}`;
      if (map.has(key)) remap[i] = map.get(key);
      else { const v = m.addVertex(this.p.slice(i * 3, i * 3 + 3), this.n.slice(i * 3, i * 3 + 3), this.uv.slice(i * 2, i * 2 + 2), this.c.slice(i * 4, i * 4 + 4), this.extraOf(i)); map.set(key, v); remap[i] = v; }
    }
    for (let i = 0; i < this.idx.length; i += 3) {
      const a = remap[this.idx[i]], b = remap[this.idx[i + 1]], c = remap[this.idx[i + 2]];
      if (a !== b && b !== c && a !== c) m.addTri(a, b, c);
    }
    Object.assign(this, { p: m.p, n: m.n, uv: m.uv, c: m.c, idx: m.idx, x: m.x });
    return this;
  }

  /** Moves each vertex: fn(position, normal, index) returns [dx,dy,dz] or a number (offset along the normal). */
  displace(fn) {
    for (let i = 0; i < this.vertexCount; i++) {
      const p = [this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]], n = [this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]];
      const d = fn(p, n, i);
      const off = typeof d === 'number' ? [n[0] * d, n[1] * d, n[2] * d] : d;
      this.p[i * 3] += off[0]; this.p[i * 3 + 1] += off[1]; this.p[i * 3 + 2] += off[2];
    }
    return this;
  }
  /** Organic surface noise along the normal. Weld first for primitives with seams. */
  noiseDisplace({ amount = 0.1, frequency = 1, octaves = 4, seed = 0 } = {}) {
    return this.displace((p) => amount * fbm3(p[0] * frequency, p[1] * frequency, p[2] * frequency, { octaves, seed }));
  }
  /** Generic vertex edit: fn(p) returns the new position [x,y,z]. */
  deform(fn) { for (let i = 0; i < this.vertexCount; i++) { const q = fn([this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]], i); this.p[i * 3] = q[0]; this.p[i * 3 + 1] = q[1]; this.p[i * 3 + 2] = q[2]; } return this; }
  /** Scales x/z by fn(y): taper along height. */
  taper(fn) { return this.deform(([x, y, z]) => { const s = fn(y); return [x * s, y, z * s]; }); }
  /** Bends along +y towards +x: angle grows with height (radians per meter). */
  bend(radiansPerMeter) {
    return this.deform(([x, y, z]) => {
      const a = y * radiansPerMeter; if (Math.abs(a) < 1e-6) return [x, y, z];
      const r = 1 / radiansPerMeter;
      return [r - (r - x) * Math.cos(a), (r - x) * Math.sin(a), z];
    });
  }
  twist(radiansPerMeter) { return this.deform(([x, y, z]) => { const a = y * radiansPerMeter, c = Math.cos(a), s = Math.sin(a); return [x * c - z * s, y, x * s + z * c]; }); }

  /** Sets vertex colors: fn(p, n, i) returns [r,g,b] or [r,g,b,a] (sRGB-ish multipliers, 1 = untouched). */
  colorize(fn) {
    for (let i = 0; i < this.vertexCount; i++) {
      const c = fn([this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]], [this.n[i * 3], this.n[i * 3 + 1], this.n[i * 3 + 2]], i);
      this.c[i * 4] = c[0]; this.c[i * 4 + 1] = c[1]; this.c[i * 4 + 2] = c[2]; if (c.length > 3) this.c[i * 4 + 3] = c[3];
    }
    return this;
  }
  /** Wind weight (color alpha). Default: grows with height from y0 to y1 (squared, so the base stays still). */
  wind(fnOrRange = {}) {
    const fn = typeof fnOrRange === 'function' ? fnOrRange : (() => {
      const b = this.bounds(); const y0 = fnOrRange.from ?? b.min[1], y1 = fnOrRange.to ?? b.max[1], s = fnOrRange.strength ?? 1;
      return (p) => s * Math.pow(Math.min(1, Math.max(0, (p[1] - y0) / (y1 - y0 || 1))), 2);
    })();
    for (let i = 0; i < this.vertexCount; i++) this.c[i * 4 + 3] = fn([this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]]);
    return this;
  }
  /** Box-projected UVs in meters * scale (good default for hard-surface parts). */
  uvBox(scale = 1) {
    for (let i = 0; i < this.vertexCount; i++) {
      const [x, y, z] = [this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]], [a, b, c] = [Math.abs(this.n[i * 3]), Math.abs(this.n[i * 3 + 1]), Math.abs(this.n[i * 3 + 2])];
      const uv = a >= b && a >= c ? [z, y] : b >= c ? [x, z] : [x, y];
      this.uv[i * 2] = uv[0] * scale; this.uv[i * 2 + 1] = uv[1] * scale;
    }
    return this;
  }
  uvScale(su, sv = su) { for (let i = 0; i < this.uv.length; i += 2) { this.uv[i] *= su; this.uv[i + 1] *= sv; } return this; }

  /** Clamps vertices below y to y (flat base for rocks and props). */
  flattenBelow(y) { for (let i = 1; i < this.p.length; i += 3) if (this.p[i] < y) this.p[i] = y; return this; }

  bounds() {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.p.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], this.p[i + k]); max[k] = Math.max(max[k], this.p[i + k]); }
    if (!this.p.length) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], radius: 0 };
    const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    let r = 0; for (let i = 0; i < this.p.length; i += 3) r = Math.max(r, Math.hypot(this.p[i] - center[0], this.p[i + 1] - center[1], this.p[i + 2] - center[2]));
    return { min, max, center, radius: r };
  }

  /**
   * MikkTSpace tangents (tools/mesh/tangents.js: the convention of Blender, Substance, xNormal and glTF, so baked normal maps
   * shade as they were baked), for normal maps that follow the mesh's uv layout exactly. Vertices shared by triangles of
   * opposite uv orientation (mirrored uv seams) are split. Without tangents the engine derives a frame per pixel.
   */
  computeTangents() {
    const r = mikkTangents(this.p, this.n, this.uv, this.idx);
    for (const v of r.dup) { // a vertex on a mirrored seam: one copy per orientation
      this.p.push(this.p[v * 3], this.p[v * 3 + 1], this.p[v * 3 + 2]); this.n.push(this.n[v * 3], this.n[v * 3 + 1], this.n[v * 3 + 2]);
      this.uv.push(this.uv[v * 2], this.uv[v * 2 + 1]); this.c.push(this.c[v * 4], this.c[v * 4 + 1], this.c[v * 4 + 2], this.c[v * 4 + 3]);
      for (const k in this.x) for (let j = 0; j < EXTRA[k]; j++) this.x[k].push(this.x[k][v * EXTRA[k] + j]);
    }
    this.idx = Array.from(r.indices);
    this.enableAttribute('tangent');
    this.x.tangent = Array.from(r.tangents);
    return this;
  }

  /**
   * Fewer triangles with the same look (QEM, tools/mesh/simplify.js): UV and hard-normal seams, open borders and corners
   * kept, every remaining vertex an original one with all its attributes. opts: ratio (fraction of triangles to keep,
   * default 0.5) or triangles, error (largest distance from the original surface allowed, meters), lockBorder, weights
   * ({ normal, uv, color }). Sets `this.simplifyError` to the measured distance from the original (meters).
   */
  simplify(opts = {}) {
    const d = simplifyData(this.toData(), opts);
    Object.assign(this, Mesh.fromData(d));
    this.simplifyError = d.geometricError;
    return this;
  }
  /** Mesh from typed mesh data ({ vertices, indices, stride, attributes }: toData(), kit.gltf parts, LOD levels). */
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
    return m;
  }

  /**
   * Typed arrays for the GPU. Interleaved layout: pos3 nrm3 uv2 col4 (48 bytes), then the optional attributes this mesh
   * has in EXTRA order (tangent4, uv2 2, joints4, weights4). `attributes` names them, `stride` is floats per vertex.
   */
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
    return { vertices: v, indices: new Uint32Array(this.idx), bounds: this.bounds(), triangles: this.triangleCount, attributes, stride };
  }
}

export function faceNormal(a, b, c) {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const l = Math.hypot(...n) || 1; return [n[0] / l, n[1] / l, n[2] / l];
}
export { noise3 };
