// Primitive shapes. All sizes in meters, origin at the center of the base unless noted. UVs are in meters (tile = 1 m).
import { Mesh, faceNormal } from './mesh.js';

/** Box centered on the origin. opts.radius > 0 rounds every edge (bevel), opts.segments = rounding smoothness. */
export function box(w = 1, h = 1, d = 1, { radius = 0, segments = 3, base = false } = {}) {
  const m = new Mesh(), hx = w / 2, hy = h / 2, hz = d / 2;
  radius = Math.min(radius, hx, hy, hz);
  const axisCoords = (half) => {
    if (radius <= 0) return [-half, half];
    const inner = half - radius, out = [];
    // angular spacing so the rounded edge is evenly tessellated; -inner..inner stays one flat span
    for (let i = segments; i >= 0; i--) out.push(-inner - radius * Math.tan((i / segments) * Math.PI / 4));
    for (let i = inner > 1e-6 ? 0 : 1; i <= segments; i++) out.push(inner + radius * Math.tan((i / segments) * Math.PI / 4));
    return out;
  };
  const inner = [hx - radius, hy - radius, hz - radius];
  // face: axis index, sign, u axis, v axis
  const faces = [[0, 1, 2, 1], [0, -1, 2, 1], [1, 1, 0, 2], [1, -1, 0, 2], [2, 1, 0, 1], [2, -1, 0, 1]];
  const half = [hx, hy, hz];
  for (const [ax, sg, ua, va] of faces) {
    const us = axisCoords(half[ua]), vs = axisCoords(half[va]);
    const start = m.vertexCount;
    for (const v of vs) for (const u of us) {
      const p = [0, 0, 0]; p[ax] = sg * half[ax]; p[ua] = u; p[va] = v;
      let n = [0, 0, 0]; n[ax] = sg;
      let q = p;
      if (radius > 0) {
        const c = p.map((x, k) => Math.max(-inner[k], Math.min(inner[k], x)));
        const o = [p[0] - c[0], p[1] - c[1], p[2] - c[2]], l = Math.hypot(...o) || 1;
        n = [o[0] / l, o[1] / l, o[2] / l]; q = [c[0] + n[0] * radius, c[1] + n[1] * radius, c[2] + n[2] * radius];
      }
      m.addVertex(q, n, [u, v], [1, 1, 1, 0]);
    }
    const cols = us.length;
    for (let j = 0; j < vs.length - 1; j++) for (let i = 0; i < cols - 1; i++) {
      const a = start + j * cols + i, b = a + 1, c = a + cols + 1, dd = a + cols;
      // orientation: make the triangle face outward
      const pa = m.p.slice(a * 3, a * 3 + 3), pb = m.p.slice(b * 3, b * 3 + 3), pc = m.p.slice(c * 3, c * 3 + 3);
      const fn = faceNormal(pa, pb, pc);
      if (fn[ax] * sg >= 0) m.addQuad(a, b, c, dd); else m.addQuad(a, dd, c, b);
    }
  }
  m.uvBox(1);
  if (base) m.translate(0, hy, 0);
  return m;
}

/** Flat grid on XZ facing up, centered. */
export function plane(w = 1, d = 1, { segX = 1, segZ = 1 } = {}) {
  const m = new Mesh();
  for (let j = 0; j <= segZ; j++) for (let i = 0; i <= segX; i++) {
    const x = -w / 2 + (w * i) / segX, z = -d / 2 + (d * j) / segZ;
    m.addVertex([x, 0, z], [0, 1, 0], [x, z]);
  }
  for (let j = 0; j < segZ; j++) for (let i = 0; i < segX; i++) {
    const a = j * (segX + 1) + i; m.addQuad(a, a + segX + 1, a + segX + 2, a + 1);
  }
  return m;
}

/** Cylinder standing on y=0. radiusTop defaults to radius (use 0 for a cone). */
export function cylinder(radius = 0.5, height = 1, { radiusTop = radius, segments = 16, heightSegments = 1, caps = true, center = false } = {}) {
  const m = new Mesh();
  const slope = (radius - radiusTop) / height;
  for (let j = 0; j <= heightSegments; j++) {
    const t = j / heightSegments, y = t * height, r = radius + (radiusTop - radius) * t;
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      const n = [c, slope, s], l = Math.hypot(...n);
      m.addVertex([c * r, y, s * r], [n[0] / l, n[1] / l, n[2] / l], [(i / segments) * Math.PI * 2 * Math.max(radius, radiusTop), y]);
    }
  }
  for (let j = 0; j < heightSegments; j++) for (let i = 0; i < segments; i++) {
    const a = j * (segments + 1) + i; m.addQuad(a, a + segments + 1, a + segments + 2, a + 1);
  }
  if (caps) {
    for (const [y, r, up] of [[0, radius, -1], [height, radiusTop, 1]]) {
      if (r <= 0) continue;
      const c0 = m.addVertex([0, y, 0], [0, up, 0], [0, 0]);
      const ring = [];
      for (let i = 0; i <= segments; i++) { const a = (i / segments) * Math.PI * 2; ring.push(m.addVertex([Math.cos(a) * r, y, Math.sin(a) * r], [0, up, 0], [Math.cos(a) * r, Math.sin(a) * r])); }
      for (let i = 0; i < segments; i++) up > 0 ? m.addTri(c0, ring[i + 1], ring[i]) : m.addTri(c0, ring[i], ring[i + 1]);
    }
  }
  if (center) m.translate(0, -height / 2, 0);
  return m;
}
export const cone = (radius = 0.5, height = 1, opts = {}) => cylinder(radius, height, { ...opts, radiusTop: 0 });

/** UV sphere centered on the origin. */
export function sphere(radius = 0.5, { widthSegments = 24, heightSegments = 16 } = {}) {
  const m = new Mesh();
  for (let j = 0; j <= heightSegments; j++) {
    const v = j / heightSegments, th = v * Math.PI;
    for (let i = 0; i <= widthSegments; i++) {
      const u = i / widthSegments, ph = u * Math.PI * 2;
      const n = [-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th)];
      m.addVertex(n.map((x) => x * radius), n, [u * Math.PI * 2 * radius, (1 - v) * Math.PI * radius]);
    }
  }
  for (let j = 0; j < heightSegments; j++) for (let i = 0; i < widthSegments; i++) {
    const a = j * (widthSegments + 1) + i, b = a + widthSegments + 1;
    if (j !== 0) m.addTri(a, b, a + 1);
    if (j !== heightSegments - 1) m.addTri(a + 1, b, b + 1);
  }
  return m;
}

/** Geodesic sphere: even triangles, ideal base for rocks (displace it with noise). detail 0..5. */
export function icosphere(radius = 0.5, detail = 3) {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
    .map((v) => { const l = Math.hypot(...v); return v.map((x) => x / l); });
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let d = 0; d < detail; d++) {
    const cache = new Map(), next = [];
    const mid = (a, b) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (cache.has(key)) return cache.get(key);
      const v = verts[a].map((x, k) => (x + verts[b][k]) / 2), l = Math.hypot(...v);
      verts.push(v.map((x) => x / l)); cache.set(key, verts.length - 1); return verts.length - 1;
    };
    for (const [a, b, c] of faces) { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
    faces = next;
  }
  const m = new Mesh();
  for (const v of verts) m.addVertex(v.map((x) => x * radius), v, [Math.atan2(v[2], v[0]) * radius, v[1] * radius]);
  for (const f of faces) m.addTri(f[0], f[1], f[2]);
  m.uvBox(1);
  return m;
}

/** Torus around the Y axis. */
export function torus(radius = 1, tube = 0.25, { radialSegments = 32, tubularSegments = 12 } = {}) {
  const m = new Mesh();
  for (let j = 0; j <= tubularSegments; j++) for (let i = 0; i <= radialSegments; i++) {
    const u = (i / radialSegments) * Math.PI * 2, v = (j / tubularSegments) * Math.PI * 2;
    const c = [Math.cos(u) * radius, 0, Math.sin(u) * radius];
    const n = [Math.cos(u) * Math.cos(v), Math.sin(v), Math.sin(u) * Math.cos(v)];
    m.addVertex([c[0] + n[0] * tube, n[1] * tube, c[2] + n[2] * tube], n, [u * radius, v * tube]);
  }
  for (let j = 0; j < tubularSegments; j++) for (let i = 0; i < radialSegments; i++) {
    const a = j * (radialSegments + 1) + i, b = a + radialSegments + 1; m.addQuad(a, b, b + 1, a + 1);
  }
  return m;
}

/** Revolves a profile [[radius, y], ...] (bottom to top) around Y. Good for vases, posts, lamps, columns. */
export function lathe(profile, { segments = 24 } = {}) {
  const m = new Mesh();
  let len = 0; const vs = [0];
  for (let k = 1; k < profile.length; k++) { len += Math.hypot(profile[k][0] - profile[k - 1][0], profile[k][1] - profile[k - 1][1]); vs.push(len); }
  for (let k = 0; k < profile.length; k++) for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2, [r, y] = profile[k];
    m.addVertex([Math.cos(a) * r, y, Math.sin(a) * r], [Math.cos(a), 0, Math.sin(a)], [(i / segments) * Math.PI * 2 * Math.max(r, 0.05), vs[k]]);
  }
  for (let k = 0; k < profile.length - 1; k++) for (let i = 0; i < segments; i++) {
    const a = k * (segments + 1) + i; m.addQuad(a, a + segments + 1, a + segments + 2, a + 1);
  }
  return m.computeNormals();
}

/** Extrudes a 2D polygon [[x,y],...] (counter-clockwise, in the XY plane) along +Z by depth. */
export function extrude(shape, depth = 1, { caps = true } = {}) {
  const m = new Mesh();
  if (signedArea(shape) < 0) shape = shape.slice().reverse();
  const n = shape.length;
  let u = 0;
  for (let i = 0; i < n; i++) {
    const a = shape[i], b = shape[(i + 1) % n], el = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nn = [(b[1] - a[1]) / el, -(b[0] - a[0]) / el, 0];
    const v0 = m.addVertex([a[0], a[1], 0], nn, [u, 0]), v1 = m.addVertex([b[0], b[1], 0], nn, [u + el, 0]);
    const v2 = m.addVertex([b[0], b[1], depth], nn, [u + el, depth]), v3 = m.addVertex([a[0], a[1], depth], nn, [u, depth]);
    m.addQuad(v0, v1, v2, v3); u += el;
  }
  if (caps) {
    const tris = triangulate(shape);
    for (const [z, nz] of [[0, -1], [depth, 1]]) {
      const base = m.vertexCount;
      for (const p of shape) m.addVertex([p[0], p[1], z], [0, 0, nz], [p[0], p[1]]);
      for (const [a, b, c] of tris) nz > 0 ? m.addTri(base + a, base + b, base + c) : m.addTri(base + a, base + c, base + b);
    }
  }
  return m;
}

/**
 * Sweeps a cross-section along a 3D path (branches, pipes, ropes, rails, beams).
 * profile: number (round tube radius) or closed 2D ring [[x,y],...]. radius: number or fn(t 0..1) -> scale.
 */
export function sweep(path, { profile = 0.1, radius = 1, segments = 8, caps = false } = {}) {
  const ring = typeof profile === 'number'
    ? Array.from({ length: segments }, (_, i) => { const a = (i / segments) * Math.PI * 2; return [Math.cos(a) * profile, Math.sin(a) * profile]; })
    : profile;
  const rf = typeof radius === 'function' ? radius : () => radius;
  const m = new Mesh();
  const n = path.length;
  // parallel transport frames
  const T = path.map((p, i) => { const a = path[Math.max(0, i - 1)], b = path[Math.min(n - 1, i + 1)]; return norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]); });
  let N = norm(cross(T[0], Math.abs(T[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const frames = [];
  for (let i = 0; i < n; i++) {
    if (i > 0) { const B = cross(T[i - 1], T[i]); if (Math.hypot(...B) > 1e-6) N = rotateAxis(N, norm(B), Math.acos(Math.min(1, Math.max(-1, dot(T[i - 1], T[i]))))); }
    frames.push([N, cross(T[i], N)]);
  }
  let len = 0;
  const perim = ring.reduce((s, p, i) => s + Math.hypot(p[0] - ring[(i + 1) % ring.length][0], p[1] - ring[(i + 1) % ring.length][1]), 0);
  for (let i = 0; i < n; i++) {
    if (i > 0) len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]);
    const s = rf(i / (n - 1)), [Nn, Bn] = frames[i];
    let u = 0;
    for (let k = 0; k <= ring.length; k++) {
      const q = ring[k % ring.length];
      if (k > 0) { const pq = ring[k - 1]; u += Math.hypot(q[0] - pq[0], q[1] - pq[1]); }
      const off = [Nn[0] * q[0] + Bn[0] * q[1], Nn[1] * q[0] + Bn[1] * q[1], Nn[2] * q[0] + Bn[2] * q[1]];
      m.addVertex([path[i][0] + off[0] * s, path[i][1] + off[1] * s, path[i][2] + off[2] * s], norm(off), [(u / perim) * perim * Math.max(s, 0.2), len]);
    }
  }
  const rl = ring.length + 1;
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < ring.length; k++) { const a = i * rl + k; m.addQuad(a, a + 1, a + rl + 1, a + rl); }
  if (caps) {
    for (const [i, dir] of [[0, -1], [n - 1, 1]]) {
      const c = m.addVertex(path[i], T[i].map((x) => x * dir), [0, 0]);
      for (let k = 0; k < ring.length; k++) dir > 0 ? m.addTri(c, i * rl + k, i * rl + k + 1) : m.addTri(c, i * rl + k + 1, i * rl + k);
    }
  }
  return m.computeNormals();
}

// ---------- helpers ----------
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function rotateAxis(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a), kv = cross(k, v), kd = dot(k, v);
  return [v[0] * c + kv[0] * s + k[0] * kd * (1 - c), v[1] * c + kv[1] * s + k[1] * kd * (1 - c), v[2] * c + kv[2] * s + k[2] * kd * (1 - c)];
}
function signedArea(poly) { let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
/** Ear clipping triangulation of a simple counter-clockwise polygon. Returns index triples. */
export function triangulate(poly) {
  const idx = poly.map((_, i) => i), tris = [];
  const isEar = (i0, i1, i2) => {
    const [a, b, c] = [poly[i0], poly[i1], poly[i2]];
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) <= 0) return false;
    for (const k of idx) {
      if (k === i0 || k === i1 || k === i2) continue;
      const p = poly[k];
      const d1 = (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]), d2 = (p[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (p[1] - c[1]), d3 = (p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1]);
      if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return false;
    }
    return true;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i + idx.length - 1) % idx.length], i1 = idx[i], i2 = idx[(i + 1) % idx.length];
      if (isEar(i0, i1, i2)) { tris.push([i0, i1, i2]); idx.splice(i, 1); cut = true; break; }
    }
    if (!cut) break;
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}
