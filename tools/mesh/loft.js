import { Mesh, hexLinear } from './mesh.js';
import { triangulate } from './outline.js';
import { compile, Shape } from './sdf.js';

const DEG = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

export function ngon(n = 8, { phase = 0 } = {}) {
  return Array.from({ length: n }, (_, i) => { const a = (phase + (360 * i) / n) * DEG; return [Math.cos(a), Math.sin(a)]; });
}
export function rect(w = 1, h = 1, { bevel = 0 } = {}) {
  const x = w / 2, y = h / 2, b = Math.min(bevel, x * 0.999, y * 0.999);
  if (!b) return [[x, -y], [x, y], [-x, y], [-x, -y]];
  return [[x, -y + b], [x, y - b], [x - b, y], [-x + b, y], [-x, y - b], [-x, -y + b], [-x + b, -y], [x - b, -y]];
}
export function arc(n = 5, { from = -90, to = 90 } = {}) {
  return Array.from({ length: n }, (_, i) => { const a = (from + ((to - from) * i) / (n - 1)) * DEG; return [Math.cos(a), Math.sin(a)]; });
}

function frames(rings, side0) {
  const n = rings.length, P = rings.map((r) => r.at), T = [];
  for (let i = 0; i < n; i++) {
    if (rings[i].normal) { T.push(norm(rings[i].normal)); continue; }
    const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
    let t = norm(sub(b, a));
    if (!t[0] && !t[1] && !t[2]) t = i ? T[i - 1] : [0, 1, 0];
    T.push(t);
  }
  const X = [];
  for (let i = 0; i < n; i++) {
    let s = rings[i].side || (i ? X[i - 1] : side0);
    let x = sub(s, mul(T[i], dot(s, T[i])));
    if (Math.hypot(...x) < 1e-3) { s = Math.abs(T[i][2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]; x = sub(s, mul(T[i], dot(s, T[i]))); }
    X.push(norm(x));
  }
  return T.map((t, i) => ({ T: t, X: X[i], Y: norm(cross(X[i], t)) }));
}

function ringPoints(ring, shape0, F) {
  const shape = typeof ring.shape === 'number' ? ngon(ring.shape) : ring.shape || shape0;
  const sc = ring.scale ?? 1, [sx, sy] = Array.isArray(sc) ? sc : [sc, sc], a = (ring.rotate || 0) * DEG, c = Math.cos(a), s = Math.sin(a);
  const [ox, oy] = ring.offset || [0, 0], radii = ring.radii;
  return shape.map(([px, py], j) => {
    const k = radii ? radii[j] ?? 1 : 1, x = px * sx * k, y = py * sy * k, u = x * c - y * s + ox, v = x * s + y * c + oy;
    return add(ring.at, add(mul(F.X, u), mul(F.Y, v)));
  });
}

function signedArea2(poly) { let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; }

export function polyMirror(pm, axis = 0, eps = 1e-4) {
  const n = pm.positions.length, map = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const p = pm.positions[i];
    if (Math.abs(p[axis]) <= eps) { p[axis] = 0; map[i] = i; continue; }
    const q = p.slice(); q[axis] = -q[axis];
    map[i] = pm.positions.length; pm.positions.push(q); pm.colors.push(pm.colors[i].slice());
  }
  const faces = pm.faces.length;
  for (let f = 0; f < faces; f++) { pm.faces.push(pm.faces[f].map((v) => map[v]).reverse()); if (pm.faceColors) pm.faceColors.push(pm.faceColors[f]); }
  return pm;
}

export function catmullClark(pm) {
  const P = pm.positions, C = pm.colors, F = pm.faces, nv = P.length;
  const fp = F.map((f) => mul(f.reduce((s, v) => add(s, P[v]), [0, 0, 0]), 1 / f.length));
  const fc = F.map((f) => mul(f.reduce((s, v) => add(s, C[v]), [0, 0, 0]), 1 / f.length));
  const edges = new Map(), key = (a, b) => (a < b ? a * nv + b : b * nv + a);
  F.forEach((f, fi) => f.forEach((a, k) => { const b = f[(k + 1) % f.length], e = key(a, b); let E = edges.get(e); if (!E) edges.set(e, E = { a, b, faces: [] }); E.faces.push(fi); }));
  const out = { positions: P.map((p) => p.slice()), colors: C.map((c) => c.slice()), faces: [], faceColors: pm.faceColors ? [] : null }, eid = new Map();
  const vFaces = Array.from({ length: nv }, () => []), vEdges = Array.from({ length: nv }, () => []);
  F.forEach((f, fi) => f.forEach((v) => vFaces[v].push(fi)));
  for (const [k, E] of edges) {
    vEdges[E.a].push(E); vEdges[E.b].push(E);
    const mid = mul(add(P[E.a], P[E.b]), 0.5), midC = mul(add(C[E.a], C[E.b]), 0.5);
    const pos = E.faces.length === 2 ? mul(add(add(P[E.a], P[E.b]), add(fp[E.faces[0]], fp[E.faces[1]])), 0.25) : mid;
    eid.set(k, out.positions.length); out.positions.push(pos); out.colors.push(E.faces.length === 2 ? mul(add(add(C[E.a], C[E.b]), add(fc[E.faces[0]], fc[E.faces[1]])), 0.25) : midC);
  }
  for (let v = 0; v < nv; v++) {
    const es = vEdges[v], border = es.filter((E) => E.faces.length !== 2);
    if (!es.length) continue;
    if (border.length) {
      if (border.length !== 2) continue;
      const o = border.map((E) => P[E.a === v ? E.b : E.a]);
      out.positions[v] = add(mul(P[v], 0.75), mul(add(o[0], o[1]), 0.125));
      continue;
    }
    const n = vFaces[v].length, Fa = mul(vFaces[v].reduce((s, f) => add(s, fp[f]), [0, 0, 0]), 1 / n);
    const R = mul(es.reduce((s, E) => add(s, mul(add(P[E.a], P[E.b]), 0.5)), [0, 0, 0]), 1 / es.length);
    out.positions[v] = mul(add(add(Fa, mul(R, 2)), mul(P[v], n - 3)), 1 / n);
  }
  F.forEach((f, fi) => {
    const c = out.positions.length; out.positions.push(fp[fi]); out.colors.push(fc[fi]);
    f.forEach((v, k) => { const nx = f[(k + 1) % f.length], pv = f[(k + f.length - 1) % f.length]; out.faces.push([v, eid.get(key(v, nx)), c, eid.get(key(pv, v))]); if (out.faceColors) out.faceColors.push(pm.faceColors[fi]); });
  });
  return out;
}

function snapTo(pm, snap) {
  const shape = snap.shape || snap.sdf || snap, node = shape instanceof Shape ? shape.node : shape, S = compile(node), amount = snap.amount ?? 1, it = snap.iterations ?? 6;
  const colored = snap.color !== false && JSON.stringify(node).includes('"t":"color"'), out = [0, 0, 0, 0, 0];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of pm.positions) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  const h = Math.max(1e-6, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 1e-4), max = snap.max ?? Infinity;
  pm.positions.forEach((p0, i) => {
    let p = p0.slice();
    for (let k = 0; k < it; k++) {
      const d = S.dist(p[0], p[1], p[2]);
      const g = [S.dist(p[0] + h, p[1], p[2]) - S.dist(p[0] - h, p[1], p[2]), S.dist(p[0], p[1] + h, p[2]) - S.dist(p[0], p[1] - h, p[2]), S.dist(p[0], p[1], p[2] + h) - S.dist(p[0], p[1], p[2] - h)];
      const gl = Math.hypot(...g) / (2 * h); if (gl < 1e-6) break;
      const step = mul(norm(g), -d);
      p = add(p, step);
      if (Math.abs(d) < h) break;
    }
    const move = sub(p, p0), ml = Math.hypot(...move);
    const q = add(p0, mul(move, amount * (ml > max ? max / ml : 1)));
    pm.positions[i] = q;
    if (colored) { S.full(q[0], q[1], q[2], out); pm.colors[i] = [out[1], out[2], out[3]]; }
  });
  if (colored) pm.faceColors = null;
}

export function polyToMesh(pm, { shading = 'flat', crease = 40 } = {}) {
  const m = new Mesh(), P = pm.positions;
  for (let i = 0; i < P.length; i++) m.addVertex(P[i], [0, 1, 0], [0, 0], [...pm.colors[i], 0]);
  const tf = [];
  for (const [fi, f] of pm.faces.entries()) {
    const t0 = m.triangleCount;
    addFace(f);
    for (let t = t0; t < m.triangleCount; t++) tf.push(fi);
  }
  function addFace(f) {
    if (f.length === 3) { m.addTri(f[0], f[1], f[2]); return; }
    if (f.length === 4) {
      const d02 = Math.hypot(...sub(P[f[0]], P[f[2]])), d13 = Math.hypot(...sub(P[f[1]], P[f[3]]));
      if (d02 <= d13) m.addTri(f[0], f[1], f[2]).addTri(f[0], f[2], f[3]); else m.addTri(f[1], f[2], f[3]).addTri(f[1], f[3], f[0]);
      return;
    }
    let n = [0, 0, 0];
    for (let k = 0; k < f.length; k++) n = add(n, cross(P[f[k]], P[f[(k + 1) % f.length]]));
    n = norm(n);
    const u = norm(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0])), v = cross(n, u);
    const tris = triangulate(f.map((i) => [dot(P[i], u), dot(P[i], v)]));
    for (const [a, b, c] of tris) m.addTri(f[a], f[b], f[c]);
  }
  if (pm.faceColors) m.paintFaces((c, n, t) => pm.faceColors[tf[t]]);
  if (shading === 'smooth' && !pm.faceColors) m.computeNormals();
  else if (shading === 'smooth' || shading === 'crease') m.autoSmooth(shading === 'smooth' ? 180 : crease);
  else m.computeNormals({ flat: true });
  return m;
}

export function loft(spec) {
  const o = Array.isArray(spec) ? { rings: spec } : spec;
  const rings = o.rings || [];
  if (rings.length < 2) throw new Error('loft: give at least two rings ({ at, scale, shape })');
  const shape0 = typeof o.shape === 'number' ? ngon(o.shape, { phase: o.phase || 0 }) : o.shape || ngon(o.sides || 8, { phase: o.phase || 0 });
  const F = frames(rings, o.side || [1, 0, 0]), pts = rings.map((r, i) => ringPoints(r, shape0, F[i])), m = pts[0].length, open = !!o.open;
  if (pts.some((r) => r.length !== m)) throw new Error(`loft: every ring needs the same number of points (${pts.map((r) => r.length).join(', ')})`);
  const pm = { positions: pts.flat(), colors: [], faces: [], faceColors: o.colors === 'blend' ? null : [] };
  const band = (i) => (rings[i].color ? hexLinear(rings[i].color) : o.color ? hexLinear(o.color) : [1, 1, 1]);
  for (const r of rings) { const c = r.color ? hexLinear(r.color) : o.color ? hexLinear(o.color) : [1, 1, 1]; for (let j = 0; j < m; j++) pm.colors.push(c.slice()); }
  const sh = typeof rings[0].shape === 'number' ? ngon(rings[0].shape) : rings[0].shape || shape0, ccw = signedArea2(sh) >= 0;
  const id = (i, j) => i * m + j;
  for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < (open ? m - 1 : m); j++) {
    const a = id(i, j), b = id(i, (j + 1) % m), c = id(i + 1, (j + 1) % m), d = id(i + 1, j);
    pm.faces.push(ccw ? [a, d, c, b] : [a, b, c, d]); pm.faceColors?.push(band(i));
  }
  const caps = o.caps === undefined ? true : o.caps, capOf = (end) => (caps && typeof caps === 'object' ? caps[end] : caps);
  for (const [end, i, dir] of [['start', 0, -1], ['end', rings.length - 1, 1]]) {
    const cap = capOf(end); if (!cap) continue;
    const want = mul(F[i].T, dir), ring = Array.from({ length: m }, (_, j) => id(i, j));
    if (cap === true || cap === 'flat') {
      let n = [0, 0, 0]; const P = pm.positions;
      for (let k = 0; k < m; k++) n = add(n, cross(P[ring[k]], P[ring[(k + 1) % m]]));
      pm.faces.push(dot(n, want) >= 0 ? ring : ring.slice().reverse()); pm.faceColors?.push(band(i));
      continue;
    }
    const len = typeof cap === 'number' ? cap : cap.length ?? 0, center = rings[i].offset ? ringPoints({ ...rings[i], shape: [[0, 0]], radii: null }, shape0, F[i])[0] : rings[i].at;
    const tip = add(center, mul(want, len)), t = pm.positions.length; pm.positions.push(tip); pm.colors.push(pm.colors[ring[0]].slice());
    for (let k = 0; k < (open ? m - 1 : m); k++) {
      const a = ring[k], b = ring[(k + 1) % m], P = pm.positions, n = cross(sub(P[b], P[a]), sub(tip, P[a])), out = sub(mul(add(P[a], P[b]), 0.5), center);
      pm.faces.push(dot(n, add(out, want)) >= 0 ? [a, b, t] : [b, a, t]); pm.faceColors?.push(band(i));
    }
  }
  const mirror = o.mirror ? { x: 0, y: 1, z: 2 }[o.mirror] : null;
  if (o.mirror && mirror === undefined) throw new Error(`loft: mirror "${o.mirror}" (use x, y or z)`);
  if (mirror !== null) polyMirror(pm, mirror, o.seam ?? 1e-3);
  let res = pm;
  for (let k = 0; k < (o.subdivide || 0); k++) res = catmullClark(res);
  if (o.snap) snapTo(res, o.snap);
  const mesh = polyToMesh(res, { shading: o.shading || 'flat', crease: o.crease ?? 40 });
  if (o.name) mesh.named(o.name);
  mesh.cage = { positions: res.positions.length, faces: res.faces.length };
  return mesh;
}
loft.ngon = ngon;
loft.rect = rect;
loft.arc = arc;
