const area = (poly) => { let s = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; };
export const ccw = (poly) => (area(poly) < 0 ? poly.slice().reverse() : poly.slice());

export function fillet(poly, R, segPer90 = 3) {
  const n = poly.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = poly[i], a = poly[(i + n - 1) % n], b = poly[(i + 1) % n];
    const r = typeof R === 'function' ? R(p, i) : Array.isArray(R) ? R[i] : R;
    const u1 = [a[0] - p[0], a[1] - p[1]], u2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(...u1), l2 = Math.hypot(...u2);
    if (!r || l1 < 1e-9 || l2 < 1e-9) { out.push(p); continue; }
    u1[0] /= l1; u1[1] /= l1; u2[0] /= l2; u2[1] /= l2;
    const cosA = Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])), ang = Math.acos(cosA);
    if (ang > Math.PI - 1e-3) { out.push(p); continue; }
    const half = ang / 2;
    let t = r / Math.tan(half);
    const tMax = 0.49 * Math.min(l1, l2);
    const rr = t > tMax ? tMax * Math.tan(half) : r; t = Math.min(t, tMax);
    const bis = [u1[0] + u2[0], u1[1] + u2[1]], bl = Math.hypot(...bis);
    const c = [p[0] + bis[0] / bl * rr / Math.sin(half), p[1] + bis[1] / bl * rr / Math.sin(half)];
    const t1 = [p[0] + u1[0] * t, p[1] + u1[1] * t], t2 = [p[0] + u2[0] * t, p[1] + u2[1] * t];
    const a1 = Math.atan2(t1[1] - c[1], t1[0] - c[0]);
    let a2 = Math.atan2(t2[1] - c[1], t2[0] - c[0]), d = a2 - a1;
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const segs = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 2) * segPer90));
    for (let k = 0; k <= segs; k++) { const t3 = a1 + d * k / segs; out.push([c[0] + Math.cos(t3) * rr, c[1] + Math.sin(t3) * rr]); }
  }
  return out;
}

export function resample(poly, maxLen, closed = true) {
  const out = [], n = poly.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = poly[i], b = poly[(i + 1) % n], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxLen));
    for (let j = 0; j < k; j++) out.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]);
  }
  if (!closed) out.push(poly[n - 1]);
  return out;
}

const AXES = { xy: [0, 1, 2, 1], zy: [2, 1, 0, -1], xz: [0, 2, 1, -1], zx: [2, 0, 1, 1], yz: [1, 2, 0, 1], yx: [1, 0, 2, -1] };

export function prism(kit, poly, w0, w1, { r0 = 0.002, r1 = 0.002, segs = 3, levels = [], axes = 'xy', color = [1, 1, 1, 0] } = {}) {
  const [ia, ib, ic, s] = AXES[axes];
  poly = ccw(poly);
  const n = poly.length;
  const c0 = Math.min(s * w0, s * w1), c1 = Math.max(s * w0, s * w1);
  const flip = s < 0;
  const rA = (p) => Math.min(typeof (flip ? r1 : r0) === 'function' ? (flip ? r1 : r0)(p) : (flip ? r1 : r0), (c1 - c0) / 2 - 1e-5);
  const rB = (p) => Math.min(typeof (flip ? r0 : r1) === 'function' ? (flip ? r0 : r1)(p) : (flip ? r0 : r1), (c1 - c0) / 2 - 1e-5);
  const miter = poly.map((p, i) => {
    const a = poly[(i + n - 1) % n], b = poly[(i + 1) % n];
    const e1 = [p[0] - a[0], p[1] - a[1]], e2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(...e1) || 1, l2 = Math.hypot(...e2) || 1;
    const n1 = [e1[1] / l1, -e1[0] / l1], n2 = [e2[1] / l2, -e2[0] / l2];
    const m = [n1[0] + n2[0], n1[1] + n2[1]], ml = Math.hypot(...m) || 1;
    const mm = [m[0] / ml, m[1] / ml], k = 1 / Math.max(0.3, mm[0] * n1[0] + mm[1] * n1[1]);
    return { m: mm, k };
  });
  const ulen = [0]; for (let i = 1; i <= n; i++) ulen.push(ulen[i - 1] + Math.hypot(poly[i % n][0] - poly[i - 1][0], poly[i % n][1] - poly[i - 1][1]));
  const rings = [];
  const ring = (fn) => rings.push(poly.map((p, i) => fn(p, i)));
  const pt = (p, i, d, c, nrm) => ({ p: [p[0] - miter[i].m[0] * miter[i].k * d, p[1] - miter[i].m[1] * miter[i].k * d, c], n: nrm, u: ulen[i] });
  const sA = poly.some((p) => rA(p) > 0) ? segs : 0, sB = poly.some((p) => rB(p) > 0) ? segs : 0;
  for (let k = sA; k >= 0; k--) { const t = sA ? k / sA * Math.PI / 2 : 0; ring((p, i) => { const r = rA(p); return pt(p, i, r * (1 - Math.cos(t)), c0 + r - r * Math.sin(t), [miter[i].m[0] * Math.cos(t), miter[i].m[1] * Math.cos(t), -Math.sin(t)]); }); }
  for (const lv of levels.map((v) => s * v).filter((v) => v > c0 && v < c1).sort((x, y) => x - y)) ring((p, i) => pt(p, i, 0, Math.min(c1 - rB(p), Math.max(c0 + rA(p), lv)), [miter[i].m[0], miter[i].m[1], 0]));
  for (let k = 0; k <= sB; k++) { const t = sB ? k / sB * Math.PI / 2 : 0; ring((p, i) => { const r = rB(p); return pt(p, i, r * (1 - Math.cos(t)), c1 - r + r * Math.sin(t), [miter[i].m[0] * Math.cos(t), miter[i].m[1] * Math.cos(t), Math.sin(t)]); }); }
  const m = new kit.Mesh();
  const toW = (q) => { const w = [0, 0, 0]; w[ia] = q[0]; w[ib] = q[1]; w[ic] = s * q[2]; return w; };
  const ids = rings.map((rg) => { const row = rg.map((v) => m.addVertex(toW(v.p), toW(v.n), [v.u, v.p[2]], color)); const v0 = rg[0]; row.push(m.addVertex(toW(v0.p), toW(v0.n), [ulen[n], v0.p[2]], color)); return row; });
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < n; i++) m.addQuad(ids[j][i], ids[j][i + 1], ids[j + 1][i + 1], ids[j + 1][i]);
  for (const [rg, dir] of [[rings[0], -1], [rings[rings.length - 1], 1]]) {
    const flat = rg.map((v) => [v.p[0], v.p[1]]);
    const tris = triangulate(flat);
    const base = rg.map((v) => m.addVertex(toW(v.p), toW([0, 0, dir]), [dir * v.p[0], v.p[1]], color));
    for (const [a, b, c] of tris) dir > 0 ? m.addTri(base[a], base[b], base[c]) : m.addTri(base[a], base[c], base[b]);
  }
  return m;
}

const inv3T = (J) => {
  const [a, b, c, d, e, f, g, h, i] = J;
  return [e * i - f * h, -(d * i - f * g), d * h - e * g, -(b * i - c * h), a * i - c * g, -(a * h - b * g), b * f - c * e, -(a * f - c * d), a * e - b * d];
};
export function warp(mesh, fn, eps = 1e-5) {
  for (let v = 0; v < mesh.vertexCount; v++) {
    const p = [mesh.p[v * 3], mesh.p[v * 3 + 1], mesh.p[v * 3 + 2]], q = fn(p);
    const cols = [0, 1, 2].map((k) => { const pp = p.slice(); pp[k] += eps; const qq = fn(pp); return [(qq[0] - q[0]) / eps, (qq[1] - q[1]) / eps, (qq[2] - q[2]) / eps]; });
    const J = [cols[0][0], cols[1][0], cols[2][0], cols[0][1], cols[1][1], cols[2][1], cols[0][2], cols[1][2], cols[2][2]];
    const det = J[0] * (J[4] * J[8] - J[5] * J[7]) - J[1] * (J[3] * J[8] - J[5] * J[6]) + J[2] * (J[3] * J[7] - J[4] * J[6]);
    const C = inv3T(J).map((v) => v * Math.sign(det || 1)), nn = [mesh.n[v * 3], mesh.n[v * 3 + 1], mesh.n[v * 3 + 2]];
    const r = [C[0] * nn[0] + C[1] * nn[1] + C[2] * nn[2], C[3] * nn[0] + C[4] * nn[1] + C[5] * nn[2], C[6] * nn[0] + C[7] * nn[1] + C[8] * nn[2]];
    const l = Math.hypot(...r) || 1;
    mesh.p[v * 3] = q[0]; mesh.p[v * 3 + 1] = q[1]; mesh.p[v * 3 + 2] = q[2];
    mesh.n[v * 3] = r[0] / l; mesh.n[v * 3 + 1] = r[1] / l; mesh.n[v * 3 + 2] = r[2] / l;
  }
  return mesh;
}

export const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
export const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export function triangulate(poly) {
  const idx = poly.map((_, i) => i), tris = [];
  const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const ang = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - a[0], c[1] - a[1]]; return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v) || 1)))); };
  const quality = (a, b, c) => Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b));
  const scale = Math.max(...poly.map((p) => Math.abs(p[0]) + Math.abs(p[1]))) || 1, eps = 1e-12 * scale * scale;
  const valid = (j) => {
    const n = idx.length, i0 = idx[(j + n - 1) % n], i1 = idx[j], i2 = idx[(j + 1) % n];
    const a = poly[i0], b = poly[i1], c = poly[i2];
    if (cr(a, b, c) <= eps) return -1;
    for (const k of idx) {
      if (k === i0 || k === i1 || k === i2) continue;
      const p = poly[k];
      if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
      if (cr(a, b, p) >= -eps && cr(b, c, p) >= -eps && cr(c, a, p) >= -eps) return -1;
    }
    return quality(a, b, c);
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < 100000) {
    let best = -1, bq = -1;
    for (let j = 0; j < idx.length; j++) { const q = valid(j); if (q > bq) { bq = q; best = j; } }
    if (best < 0) break;
    const n = idx.length;
    tris.push([idx[(best + n - 1) % n], idx[best], idx[(best + 1) % n]]);
    idx.splice(best, 1);
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}
