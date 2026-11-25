const RING = 8;

export class TriangleSink {
  constructor() { this.v = new Float32Array(9 * 1024); this.a = new Uint8Array(1024); this.n = 0; this.ymin = Infinity; this.ymax = -Infinity; this.patches = []; this.cells = 0; }
  reset() { this.n = 0; this.ymin = Infinity; this.ymax = -Infinity; this.patches = []; this.cells = 0; }
  heights(S, p, box, area) {
    const i0 = Math.max(0, Math.floor((box[0] - p[0] - S.x0) / S.step)), i1 = Math.min(S.nx - 2, Math.floor((box[3] - p[0] - S.x0) / S.step));
    const j0 = Math.max(0, Math.floor((box[2] - p[2] - S.z0) / S.step)), j1 = Math.min(S.nz - 2, Math.floor((box[5] - p[2] - S.z0) / S.step));
    if (i1 < i0 || j1 < j0) return;
    const w = i1 - i0 + 2, d = j1 - j0 + 2, h = new Float32Array(w * d), diag = new Uint8Array((w - 1) * (d - 1)), src = S.h, nx = S.nx, y0 = p[1];
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j < d; j++) { const row = (j0 + j) * nx + i0, o = j * w; for (let i = 0; i < w; i++) { const y = y0 + src[row + i]; h[o + i] = y; if (y < lo) lo = y; if (y > hi) hi = y; } }
    for (let j = 0; j < d - 1; j++) for (let i = 0; i < w - 1; i++) diag[j * (w - 1) + i] = S.diag(i0 + i, j0 + j) ? 1 : 0;
    this.patches.push({ x0: p[0] + S.x0 + i0 * S.step, z0: p[2] + S.z0 + j0 * S.step, step: S.step, w, d, h, diag, area });
    this.cells += (w - 1) * (d - 1);
    if (lo < this.ymin) this.ymin = lo; if (hi > this.ymax) this.ymax = hi;
  }
  grow() { const v = new Float32Array(this.v.length * 2); v.set(this.v); this.v = v; const a = new Uint8Array(this.a.length * 2); a.set(this.a); this.a = a; }
  tri(a, b, c, area, twoSided) {
    if (this.n * 9 + 9 > this.v.length) this.grow();
    let p = b, q = c;
    if (twoSided) {
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      if (ny < 0) { p = c; q = b; }
    }
    const o = this.n * 9, V = this.v;
    V[o] = a[0]; V[o + 1] = a[1]; V[o + 2] = a[2]; V[o + 3] = p[0]; V[o + 4] = p[1]; V[o + 5] = p[2]; V[o + 6] = q[0]; V[o + 7] = q[1]; V[o + 8] = q[2];
    this.a[this.n++] = area;
    const lo = Math.min(a[1], b[1], c[1]), hi = Math.max(a[1], b[1], c[1]);
    if (lo < this.ymin) this.ymin = lo; if (hi > this.ymax) this.ymax = hi;
  }
  take() { return { tris: this.v.slice(0, this.n * 9), areas: this.a.slice(0, this.n), heights: this.patches }; }
  get empty() { return !this.n && !this.patches.length; }
}

function polyTris(sink, P, area) {
  for (const f of P.faces) {
    if (f.skip) continue;
    const v = f.v, n = f.n;
    for (let i = 1; i < v.length - 1; i++) {
      const a = P.v[v[0]], b = P.v[v[i]], c = P.v[v[i + 1]];
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
      const cx = uy * wz - uz * wy, cz = ux * wy - uy * wx;
      const dotn = cx * n[0] + ny * n[1] + cz * n[2];
      if (dotn >= 0) sink.tri(a, b, c, area, false); else sink.tri(a, c, b, area, false);
    }
  }
}

function coreTris(sink, P, area) {
  const r = P.r, a = P.v[0], b = P.v[1] || P.v[0];
  const rings = [];
  for (let k = 0; k <= RING / 2; k++) {
    const phi = (k / (RING / 2)) * Math.PI - Math.PI / 2, y = Math.sin(phi) * r, rr = Math.cos(phi) * r, base = phi < 0 ? (a[1] < b[1] ? a : b) : (a[1] < b[1] ? b : a);
    const ring = [];
    for (let i = 0; i < RING; i++) { const t = (i / RING) * Math.PI * 2; ring.push([base[0] + Math.cos(t) * rr, base[1] + y, base[2] + Math.sin(t) * rr]); }
    rings.push(ring);
    if (Math.abs(phi) < 1e-9 && b !== a) { const ring2 = ring.map((p) => [p[0] - base[0] + (base === a ? b : a)[0], p[1] - base[1] + (base === a ? b : a)[1], p[2] - base[2] + (base === a ? b : a)[2]]); rings.push(ring2); }
  }
  rings.sort((p, q) => p[0][1] - q[0][1]);
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < RING; i++) {
    const j = (i + 1) % RING, p0 = rings[k][i], p1 = rings[k][j], p2 = rings[k + 1][j], p3 = rings[k + 1][i];
    sink.tri(p0, p2, p1, area, true); sink.tri(p0, p3, p2, area, true);
  }
}

export function gatherTile(physics, box, opts, sink) {
  sink.reset();
  let colliders = 0;
  const visit = (c) => {
    if (!c._enabled || c.trigger || c.character) return;
    if (c === physics.safetyCollider) return;
    if (c.body && c.body.type !== 'static' && !(opts.kinematic && c.body.type === 'kinematic')) return;
    if (opts.mask !== undefined && !(c.layer & opts.mask)) return;
    if (opts.include && !opts.include(c)) return;
    const area = opts.areaOf(c);
    if (area < 0) return;
    const P = c.proxy();
    colliders++;
    if (P.kind === 'tris' && c.shape?.type === 'heightfield' && c.p) { sink.heights(c.shape, c.p, box, area); return; }
    if (P.kind === 'poly') polyTris(sink, P, area);
    else if (P.kind === 'core') coreTris(sink, P, area);
    else if (P.kind === 'tris') P.each(box, 0, (T) => sink.tri(T.v[0], T.v[1], T.v[2], area, !T.tri.oneSided));
    else if (P.kind === 'plane') {
      if (P.n[1] < 0.999) return;
      const y = P.d / P.n[1];
      if (y < box[1] || y > box[4]) return;
      sink.tri([box[0], y, box[2]], [box[0], y, box[5]], [box[3], y, box[5]], area, false);
      sink.tri([box[0], y, box[2]], [box[3], y, box[5]], [box[3], y, box[2]], area, false);
    }
  };
  physics.static.query(box, visit);
  if (opts.bodies !== false) physics.dynamic.query(box, (c) => { if (c.body && (c.body.type === 'static' || (opts.kinematic && c.body.type === 'kinematic'))) visit(c); });
  return colliders;
}

export function expandHeights(input) {
  const H = input.heights;
  if (!H || !H.length) return input;
  let cells = 0;
  for (const P of H) cells += (P.w - 1) * (P.d - 1);
  const n0 = input.tris.length / 9, tris = new Float32Array((n0 + cells * 2) * 9), areas = new Uint8Array(n0 + cells * 2);
  tris.set(input.tris); areas.set(input.areas);
  let o = n0 * 9, t = n0;
  for (const P of H) {
    const { w, d, h, diag, step, x0, z0, area } = P;
    const put = (i, j) => { tris[o++] = x0 + i * step; tris[o++] = h[j * w + i]; tris[o++] = z0 + j * step; };
    for (let j = 0; j < d - 1; j++) for (let i = 0; i < w - 1; i++) {
      if (diag[j * (w - 1) + i]) { put(i, j); put(i, j + 1); put(i + 1, j + 1); put(i, j); put(i + 1, j + 1); put(i + 1, j); }
      else { put(i, j); put(i, j + 1); put(i + 1, j); put(i + 1, j); put(i, j + 1); put(i + 1, j + 1); }
      areas[t++] = area; areas[t++] = area;
    }
  }
  input.tris = tris; input.areas = areas; input.heights = null;
  return input;
}
