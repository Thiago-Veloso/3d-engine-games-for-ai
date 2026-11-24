import { Mesh, faceNormal } from './mesh.js';
import { triangulate, fillet, resample, ccw } from './outline.js';
export { triangulate };

export function box(w = 1, h = 1, d = 1, { radius = 0, segments = 3, base = false } = {}) {
  const m = new Mesh(), hx = w / 2, hy = h / 2, hz = d / 2;
  radius = Math.min(radius, hx, hy, hz);
  const axisCoords = (half) => {
    if (radius <= 0) return [-half, half];
    const inner = half - radius, out = [];
    for (let i = segments; i >= 0; i--) out.push(-inner - radius * Math.tan((i / segments) * Math.PI / 4));
    for (let i = inner > 1e-6 ? 0 : 1; i <= segments; i++) out.push(inner + radius * Math.tan((i / segments) * Math.PI / 4));
    return out;
  };
  const inner = [hx - radius, hy - radius, hz - radius];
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
      const pa = m.p.slice(a * 3, a * 3 + 3), pb = m.p.slice(b * 3, b * 3 + 3), pc = m.p.slice(c * 3, c * 3 + 3);
      const fn = faceNormal(pa, pb, pc);
      if (fn[ax] * sg >= 0) m.addQuad(a, b, c, dd); else m.addQuad(a, dd, c, b);
    }
  }
  m.uvBox(1);
  if (base) m.translate(0, hy, 0);
  return m;
}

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

export function extrude(shape, depth = 1, { caps = true, bevel = 0, bevelSegments = 3, bevelShape = 'round', corners = 0, cornerSegments = 3, maxEdge = 0, levels = [], crease = 40, color = [1, 1, 1, 0] } = {}) {
  let poly = ccw(shape);
  if (corners) poly = fillet(poly, corners, { segments: cornerSegments });
  if (maxEdge > 0) poly = resample(poly, maxEdge);
  const n = poly.length, m = new Mesh();
  const edgeN = poly.map((a, i) => { const b = poly[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; });
  const cosCrease = Math.cos(crease * Math.PI / 180);
  const corner = poly.map((p, i) => {
    const n1 = edgeN[(i + n - 1) % n], n2 = edgeN[i], s = [n1[0] + n2[0], n1[1] + n2[1]], sl = Math.hypot(s[0], s[1]) || 1, mm = [s[0] / sl, s[1] / sl];
    return { m: mm, k: 1 / Math.max(0.25, mm[0] * n1[0] + mm[1] * n1[1]), smooth: n1[0] * n2[0] + n1[1] * n2[1] >= cosCrease };
  });
  const side = (b) => (b && typeof b === 'object' && !Array.isArray(b) ? b : { front: b, back: b });
  const { front = 0, back = 0 } = side(bevel), lim = depth / 2 * (1 - 1e-4);
  const rOf = (R) => poly.map((p, i) => Math.max(0, Math.min(lim, (typeof R === 'function' ? R(p, i) : Array.isArray(R) ? R[i] : R) || 0)));
  const rB = rOf(back), rF = rOf(front), hasB = rB.some((r) => r > 0), hasF = rF.some((r) => r > 0);
  const chamfer = bevelShape === 'chamfer', segs = chamfer ? 1 : Math.max(1, bevelSegments);
  const ring = (fn) => { const rg = poly.map((p, i) => fn(i)); for (const q of rg) q.ring = rg; return rg; };
  const strips = [];
  const wall = [];
  const backRings = [], frontRings = [];
  if (hasB) for (let k = segs; k >= 0; k--) { const t = k / segs * Math.PI / 2; backRings.push(ring((i) => ({ d: rB[i] * (1 - Math.cos(t)), z: rB[i] * (1 - Math.sin(t)), no: Math.cos(t), nz: -Math.sin(t) }))); }
  if (hasF) for (let k = 0; k <= segs; k++) { const t = k / segs * Math.PI / 2; frontRings.push(ring((i) => ({ d: rF[i] * (1 - Math.cos(t)), z: depth - rF[i] * (1 - Math.sin(t)), no: Math.cos(t), nz: Math.sin(t) }))); }
  const z0 = (i) => (hasB ? rB[i] : 0), z1 = (i) => depth - (hasF ? rF[i] : 0);
  wall.push(ring((i) => ({ d: 0, z: z0(i), no: 1, nz: 0 })));
  for (const lv of [...levels].sort((a, b) => a - b)) if (lv > 0 && lv < depth) wall.push(ring((i) => ({ d: 0, z: Math.min(z1(i), Math.max(z0(i), lv)), no: 1, nz: 0 })));
  wall.push(ring((i) => ({ d: 0, z: z1(i), no: 1, nz: 0 })));
  if (chamfer) {
    const flat = (rs, sz) => rs.map((rg) => ring((i) => { const r = sz < 0 ? rB[i] : rF[i]; return { ...rg[i], no: r > 0 ? Math.SQRT1_2 : 1, nz: r > 0 ? sz * Math.SQRT1_2 : 0 }; }));
    if (hasB) strips.push(flat(backRings, -1));
    strips.push(wall);
    if (hasF) strips.push(flat(frontRings, 1));
  } else strips.push([...backRings.slice(0, -1), ...wall, ...frontRings.slice(1)]);
  const ulen = [0];
  for (let i = 1; i <= n; i++) ulen.push(ulen[i - 1] + Math.hypot(poly[i % n][0] - poly[i - 1][0], poly[i % n][1] - poly[i - 1][1]));
  const insets = new Map();
  const at = (i, q) => {
    const rg = q.ring;
    if (!insets.has(rg)) insets.set(rg, insetOutline(poly, edgeN, corner, rg.map((x) => x.d)));
    return insets.get(rg)[i];
  };
  const vpos = poly.map(() => 0);
  for (const strip of strips) {
    const ids = new Map(), v = strip.map(() => poly.map(() => 0));
    for (let j = 1; j < strip.length; j++) for (let i = 0; i < n; i++) v[j][i] = v[j - 1][i] + Math.hypot(strip[j][i].d - strip[j - 1][i].d, strip[j][i].z - strip[j - 1][i].z);
    for (let i = 0; i < n; i++) for (let j = 0; j < strip.length; j++) v[j][i] += vpos[i];
    const vid = (j, i, e, end) => {
      const c = corner[i], key = j + ',' + i + ',' + (c.smooth ? 's' : e) + (end ? 'u' : '');
      if (ids.has(key)) return ids.get(key);
      const q = strip[j][i], o = c.smooth ? c.m : edgeN[e], xy = at(i, q), nl = Math.hypot(o[0] * q.no, o[1] * q.no, q.nz) || 1;
      const du = c.smooth ? 0 : (xy[0] - poly[i][0]) * -o[1] + (xy[1] - poly[i][1]) * o[0];
      const id = m.addVertex([xy[0], xy[1], q.z], [o[0] * q.no / nl, o[1] * q.no / nl, q.nz / nl], [(end ? ulen[n] : ulen[i]) + du, v[j][i]], color);
      ids.set(key, id); return id;
    };
    for (let j = 0; j < strip.length - 1; j++) for (let e = 0; e < n; e++) {
      const i2 = (e + 1) % n, end = i2 === 0;
      m.addQuad(vid(j, e, e, false), vid(j, i2, e, end), vid(j + 1, i2, e, end), vid(j + 1, e, e, false));
    }
    for (let i = 0; i < n; i++) vpos[i] = v[strip.length - 1][i];
  }
  if (caps) {
    const bottom = strips[0][0], top = strips[strips.length - 1][strips[strips.length - 1].length - 1];
    for (const [rg, nz] of [[bottom, -1], [top, 1]]) {
      const pts = rg.map((q, i) => at(i, q)), tris = triangulate(pts), base = m.vertexCount;
      rg.forEach((q, i) => m.addVertex([pts[i][0], pts[i][1], q.z], [0, 0, nz], [nz * pts[i][0], pts[i][1]], color));
      for (const [a, b, c] of tris) nz > 0 ? m.addTri(base + a, base + b, base + c) : m.addTri(base + a, base + c, base + b);
    }
  }
  if (hasB || hasF) dropDegenerate(m);
  return m;
}

function dropDegenerate(m) {
  const P = m.p, idx = [], b = m.bounds(), e = (b.radius || 1) * 1e-7;
  for (let i = 0; i < m.idx.length; i += 3) {
    const [a, c, d] = [m.idx[i] * 3, m.idx[i + 1] * 3, m.idx[i + 2] * 3];
    const u = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]], v = [P[d] - P[a], P[d + 1] - P[a + 1], P[d + 2] - P[a + 2]];
    if (Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) > e * e) idx.push(m.idx[i], m.idx[i + 1], m.idx[i + 2]);
  }
  m.idx = idx;
}

function insetOutline(poly, edgeN, corner, ds) {
  const n = poly.length, pts = poly.map((p, i) => [p[0] - corner[i].m[0] * corner[i].k * ds[i], p[1] - corner[i].m[1] * corner[i].k * ds[i]]);
  if (!ds.some((d) => d > 0)) return pts;
  const dead = new Uint8Array(n);
  let alive = n;
  for (let guard = 0; guard < n && alive > 3; guard++) {
    let e = -1;
    for (let k = 0; k < n; k++) {
      if (dead[k]) continue;
      const a = k, b = (k + 1) % n, t = [-edgeN[k][1], edgeN[k][0]];
      if ((pts[b][0] - pts[a][0]) * t[0] + (pts[b][1] - pts[a][1]) * t[1] <= 0) { e = k; break; }
    }
    if (e < 0) break;
    dead[e] = 1; alive--;
    let p = (e + n - 1) % n; while (dead[p] && p !== e) p = (p + n - 1) % n;
    let q = (e + 1) % n; while (dead[q] && q !== e) q = (q + 1) % n;
    const line = (k) => { const d = (ds[k] + ds[(k + 1) % n]) / 2, o = poly[k]; return { o: [o[0] - edgeN[k][0] * d, o[1] - edgeN[k][1] * d], t: [-edgeN[k][1], edgeN[k][0]] }; };
    const A = line(p), B = line(q), den = A.t[0] * B.t[1] - A.t[1] * B.t[0];
    const a = (e + 0) % n, b = (e + 1) % n;
    let X = [(pts[a][0] + pts[b][0]) / 2, (pts[a][1] + pts[b][1]) / 2];
    if (Math.abs(den) > 1e-9) { const s = ((B.o[0] - A.o[0]) * B.t[1] - (B.o[1] - A.o[1]) * B.t[0]) / den; X = [A.o[0] + A.t[0] * s, A.o[1] + A.t[1] * s]; }
    for (let k = (p + 1) % n; ; k = (k + 1) % n) { pts[k] = X.slice(); if (k === q) break; }
  }
  return pts;
}

export function sweep(path, { profile = 0.1, radius = 1, segments = 8, caps = false } = {}) {
  const ring = typeof profile === 'number'
    ? Array.from({ length: segments }, (_, i) => { const a = (i / segments) * Math.PI * 2; return [Math.cos(a) * profile, Math.sin(a) * profile]; })
    : profile;
  const rf = typeof radius === 'function' ? radius : () => radius;
  const m = new Mesh();
  const n = path.length;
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

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
function rotateAxis(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a), kv = cross(k, v), kd = dot(k, v);
  return [v[0] * c + kv[0] * s + k[0] * kd * (1 - c), v[1] * c + kv[1] * s + k[1] * kd * (1 - c), v[2] * c + kv[2] * s + k[2] * kd * (1 - c)];
}
function signedArea(poly) { let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
