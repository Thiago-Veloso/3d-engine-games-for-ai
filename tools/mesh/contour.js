// SDF to triangles (sdf.js shapes): dual contouring on a sparse grid. Space far from the surface is skipped by the
// distance bound (an octree of 8^3-cell blocks), edge crossings are found on the true surface (false position), each
// surface cell gets one vertex from its crossings' tangent planes (a QEF solved with a truncated eigen decomposition, so
// creases and corners stay sharp, smooth cells are projected onto the surface), quads join the four cells around every
// crossing edge. Normals come from the distance gradient, split where faces meet at more than `crease` degrees; colors and
// regions from the shape; then QEM simplification to an error tolerance makes the density adaptive (flat areas get large
// triangles) with region borders kept closed as seams. Pure: pages, workers and Node.
import { compile } from './sdf.js';
import { simplify } from './simplify.js';
import { improveTriangles } from './flip.js';

const B = 8; // cells per block side

/**
 * Meshes a shape. opts: voxel (cell size in meters; default the largest extent / 128), bounds ([[min], [max]]: overrides
 * the shape's own), sharp (default true: creases and corners kept; false: every vertex on the smooth surface), crease
 * (degrees, default 40: faces meeting at more get split normals), simplify (error tolerance in meters, default 0.25 voxel;
 * false keeps the raw contour), maxCells (per axis, default 1536).
 * Returns { regions: [{ name, data }] (mesh data per region, Mesh.toData() shape), stats }.
 */
export function contourShape(shape, opts = {}) {
  const t0 = now();
  const S = compile(shape), f = S.dist;
  const b = opts.bounds ? { min: opts.bounds[0], max: opts.bounds[1] } : S.bounds;
  if (!b || !b.min.every(Number.isFinite) || !b.max.every(Number.isFinite)) throw new Error('sdf: the shape is unbounded (a plane or custom without bounds): intersect it with a bounded shape or pass bounds');
  const ext = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
  if (ext.some((e) => !(e > 0))) throw new Error('sdf: the shape is empty (its bounds have no volume)');
  const h = opts.voxel || Math.max(...ext) / 128, pad = 2, maxCells = opts.maxCells || 1536;
  const N = ext.map((e) => Math.ceil(e / h) + 2 * pad + 1);
  if (N.some((n) => n > maxCells)) throw new Error(`sdf: voxel ${h} m gives ${N.join(' x ')} cells (more than ${maxCells} per axis): use a larger voxel`);
  // the grid is offset by an irrational fraction of a cell so flat faces never sit exactly on samples
  const O = [0, 1, 2].map((k) => b.min[k] - pad * h - [0.01371, 0.00713, 0.01129][k] * h);
  const L = S.lipschitz * 1.15;
  const NB = N.map((n) => Math.ceil(n / B)), SB = [NB[0], NB[0] * NB[1]];
  const SX = N[0] + 1, SXY = (N[0] + 1) * (N[1] + 1);
  const stats = { voxel: h, cells: N, lipschitz: +L.toFixed(3) };

  // 1. active blocks: an octree descent that skips any cube whose center is farther from the surface than its reach
  const blocks = new Map(), active = [];
  let evals = 0;
  const visit = (bx, by, bz, size) => {
    if (bx >= NB[0] || by >= NB[1] || bz >= NB[2]) return;
    const half = size * B * h / 2, d = f(O[0] + bx * B * h + half, O[1] + by * B * h + half, O[2] + bz * B * h + half); evals++;
    if (Math.abs(d) > L * half * Math.sqrt(3) + h) return;
    if (size === 1) { active.push(bx + by * SB[0] + bz * SB[1]); return; }
    const s = size / 2;
    for (let i = 0; i < 8; i++) visit(bx + (i & 1) * s, by + ((i >> 1) & 1) * s, bz + ((i >> 2) & 1) * s, s);
  };
  let root = 1; while (root < Math.max(...NB)) root *= 2;
  visit(0, 0, 0, root);
  // 2. samples of each active block ((B+1)^3 corners)
  const B1 = B + 1;
  // only the samples of sub-blocks (4^3 cells) the surface may cross are evaluated; the others stay NaN (no crossing)
  const H = B / 2, subReach = L * H * h * Math.sqrt(3) / 2 + h;
  const sampleBlock = (key) => {
    const bx = key % SB[0], by = Math.floor(key / SB[0]) % NB[1], bz = Math.floor(key / SB[1]);
    const a = new Float64Array(B1 * B1 * B1).fill(NaN), x0 = O[0] + bx * B * h, y0 = O[1] + by * B * h, z0 = O[2] + bz * B * h;
    for (let s = 0; s < 8; s++) {
      const si = (s & 1) * H, sj = ((s >> 1) & 1) * H, sk = ((s >> 2) & 1) * H;
      evals++;
      if (Math.abs(f(x0 + (si + H / 2) * h, y0 + (sj + H / 2) * h, z0 + (sk + H / 2) * h)) > subReach) continue;
      for (let k = sk; k <= sk + H; k++) for (let j = sj; j <= sj + H; j++) for (let i = si; i <= si + H; i++) {
        const o = i + j * B1 + k * B1 * B1;
        if (a[o] !== a[o]) { a[o] = f(x0 + i * h, y0 + j * h, z0 + k * h); evals++; }
      }
    }
    blocks.set(key, a);
    return a;
  };
  for (const key of active) sampleBlock(key);
  stats.blocks = active.length;
  const tSample = now();

  // 3. crossings (cached per grid edge) and one vertex per surface cell
  const P = [], VN = [], cellIndex = new Map(), crossCache = new Map(), cross = [];
  const tau = opts.sharp === false ? 2 : 0.02; // eigenvalues under tau * largest are dropped (2: never sharp)
  // gradient step well under the grid's offset from round positions (0.7 to 1.4% of a cell, below), so a crossing on a
  // face next to a crease of a shape whose sizes are whole cells does not read a normal blended across the crease
  const ge = h * 0.001;
  const grad = (x, y, z, out) => { // tetrahedral gradient (4 evaluations)
    const a = f(x + ge, y - ge, z - ge), c = f(x - ge, y - ge, z + ge), d = f(x - ge, y + ge, z - ge), e = f(x + ge, y + ge, z + ge);
    let gx = a - c - d + e, gy = -a - c + d + e, gz = -a + c - d + e; const l = Math.hypot(gx, gy, gz) || 1;
    out[0] = gx / l; out[1] = gy / l; out[2] = gz / l; evals += 4; return out;
  };
  const g3 = [0, 0, 0];
  const blockOf = (ci, cj, ck) => { const key = Math.floor(ci / B) + Math.floor(cj / B) * SB[0] + Math.floor(ck / B) * SB[1]; return blocks.get(key) || sampleBlock(key); };
  const crossing = (I, J, K, axis, v0, v1) => { // edge from sample (I, J, K) along axis: index into `cross` (x y z nx ny nz)
    const key = ((K * (N[1] + 1) + J) * SX + I) * 3 + axis;
    let c = crossCache.get(key);
    if (c !== undefined) return c;
    const x0 = O[0] + I * h, y0 = O[1] + J * h, z0 = O[2] + K * h, dx = axis === 0 ? h : 0, dy = axis === 1 ? h : 0, dz = axis === 2 ? h : 0;
    let a = 0, fa = v0, bb = 1, fb = v1, side = 0, t = fa / (fa - fb);
    for (let it = 0; it < 5; it++) { // false position (Illinois): the true crossing, not the linear guess
      const ft = f(x0 + dx * t, y0 + dy * t, z0 + dz * t); evals++;
      if (Math.abs(ft) < h * 1e-4) break;
      if ((ft < 0) === (fa < 0)) { a = t; fa = ft; if (side === -1) fb *= 0.5; side = -1; } else { bb = t; fb = ft; if (side === 1) fa *= 0.5; side = 1; }
      t = (a * fb - bb * fa) / (fb - fa);
    }
    const px = x0 + dx * t, py = y0 + dy * t, pz = z0 + dz * t;
    grad(px, py, pz, g3);
    c = cross.length; cross.push(px, py, pz, g3[0], g3[1], g3[2]);
    crossCache.set(key, c);
    return c;
  };
  const CORNER = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const EDGES = [[0, 1, 0], [2, 3, 0], [4, 5, 0], [6, 7, 0], [0, 2, 1], [1, 3, 1], [4, 6, 1], [5, 7, 1], [0, 4, 2], [1, 5, 2], [2, 6, 2], [3, 7, 2]];
  const cv = new Float64Array(8), ata = new Float64Array(6), atb = new Float64Array(3), q = new Float64Array(3);
  let sharpCells = 0;
  // a cell may hold more than one piece of surface (two sheets closer than a cell): its crossing edges are grouped into
  // patches the way marching cubes would join them (on a face with four crossings, the bilinear saddle decides, the same
  // from both cells), and each patch gets its own vertex, so the mesh stays manifold
  const FACES = [[4, 10, 6, 8, 0, 2, 6, 4], [5, 11, 7, 9, 1, 3, 7, 5], [0, 9, 2, 8, 0, 1, 5, 4], [1, 11, 3, 10, 2, 3, 7, 6], [0, 5, 1, 4, 0, 1, 3, 2], [2, 7, 3, 6, 4, 5, 7, 6]];
  const EDGE_AT = new Int8Array(24).fill(-1); EDGES.forEach(([e0, , axis], e) => { EDGE_AT[axis * 8 + e0] = e; });
  const uf = new Int8Array(12), find = (x) => { while (uf[x] !== x) x = uf[x] = uf[uf[x]]; return x; };
  const cellVerts = (ci, cj, ck) => {
    const key = ci + cj * N[0] + ck * N[0] * N[1];
    let ids = cellIndex.get(key);
    if (ids) return ids;
    const a = blockOf(ci, cj, ck), li = ci % B, lj = cj % B, lk = ck % B;
    for (let c = 0; c < 8; c++) {
      const o = (li + CORNER[c][0]) + (lj + CORNER[c][1]) * B1 + (lk + CORNER[c][2]) * B1 * B1;
      if (a[o] !== a[o]) { a[o] = f(O[0] + (ci + CORNER[c][0]) * h, O[1] + (cj + CORNER[c][1]) * h, O[2] + (ck + CORNER[c][2]) * h); evals++; } // a pruned sub-block
      cv[c] = a[o];
    }
    for (let e = 0; e < 12; e++) uf[e] = e;
    const crossesE = (e) => (cv[EDGES[e][0]] < 0) !== (cv[EDGES[e][1]] < 0);
    for (const F of FACES) {
      const [e01, e12, e23, e30, p0, p1, p2, p3] = F, x = [e01, e12, e23, e30].filter(crossesE);
      if (x.length === 2) uf[find(x[0])] = find(x[1]);
      else if (x.length === 4) {
        const A = cv[p0], Bv = cv[p1], C = cv[p3], D = cv[p2], den = A + D - Bv - C, saddle = den ? (A * D - Bv * C) / den : A;
        if ((saddle < 0) === (A < 0)) { uf[find(e01)] = find(e12); uf[find(e23)] = find(e30); } // p0 and p2 joined through the face
        else { uf[find(e30)] = find(e01); uf[find(e12)] = find(e23); }
      }
    }
    ids = new Int32Array(12).fill(-1);
    for (let root = 0; root < 12; root++) {
      if (!crossesE(root) || find(root) !== root) continue;
      ata.fill(0); atb.fill(0);
      let mx = 0, my = 0, mz = 0, nx = 0, ny = 0, nz = 0, count = 0;
      for (let e = 0; e < 12; e++) {
        if (!crossesE(e) || find(e) !== root) continue;
        const [e0, e1, axis] = EDGES[e];
        const c = crossing(ci + CORNER[e0][0], cj + CORNER[e0][1], ck + CORNER[e0][2], axis, cv[e0], cv[e1]);
        const px = cross[c], py = cross[c + 1], pz = cross[c + 2], ux = cross[c + 3], uy = cross[c + 4], uz = cross[c + 5], dd = ux * px + uy * py + uz * pz;
        ata[0] += ux * ux; ata[1] += ux * uy; ata[2] += ux * uz; ata[3] += uy * uy; ata[4] += uy * uz; ata[5] += uz * uz;
        atb[0] += ux * dd; atb[1] += uy * dd; atb[2] += uz * dd;
        mx += px; my += py; mz += pz; nx += ux; ny += uy; nz += uz; count++;
      }
      mx /= count; my /= count; mz /= count;
      const rank = solveQEF(ata, atb, mx, my, mz, tau, q);
      const x0 = O[0] + ci * h, y0 = O[1] + cj * h, z0 = O[2] + ck * h, m = h * 0.5;
      let x = q[0], y = q[1], z = q[2];
      if (rank >= 2 && x > x0 - m && x < x0 + h + m && y > y0 - m && y < y0 + h + m && z > z0 - m && z < z0 + h + m) sharpCells++;
      else { // smooth (or a solution that left the cell): the mass point projected onto the surface along the mean normal
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        x = rank >= 2 ? mx : x; y = rank >= 2 ? my : y; z = rank >= 2 ? mz : z;
        for (let it = 0; it < 2; it++) { const d = f(x, y, z); evals++; x -= d * nx; y -= d * ny; z -= d * nz; }
        x = Math.min(Math.max(x, x0 - m), x0 + h + m); y = Math.min(Math.max(y, y0 - m), y0 + h + m); z = Math.min(Math.max(z, z0 - m), z0 + h + m);
      }
      const v = P.length / 3; P.push(x, y, z);
      for (let e = 0; e < 12; e++) if (crossesE(e) && find(e) === root) ids[e] = v;
    }
    cellIndex.set(key, ids);
    return ids;
  };
  /** The vertex of cell (ci, cj, ck) on the grid edge from sample (I, J, K) along axis. */
  const cellVertex = (ci, cj, ck, I, J, K, axis) => cellVerts(ci, cj, ck)[EDGE_AT[axis * 8 + (I - ci) + 2 * (J - cj) + 4 * (K - ck)]];

  // 4. a quad around every crossing edge owned by an active block (edges on a block's upper faces belong to its neighbor)
  const T = [];
  const quad = [0, 0, 0, 0], tri = (a, b, c) => { T.push(a, b, c); };
  for (const key of active) {
    const a = blocks.get(key), bx = key % SB[0], by = Math.floor(key / SB[0]) % NB[1], bz = Math.floor(key / SB[1]);
    for (let lk = 0; lk < B; lk++) for (let lj = 0; lj < B; lj++) for (let li = 0; li < B; li++) {
      const I = bx * B + li, J = by * B + lj, K = bz * B + lk;
      if (I >= N[0] || J >= N[1] || K >= N[2]) continue;
      const o = li + lj * B1 + lk * B1 * B1, v0 = a[o], in0 = v0 < 0;
      if (v0 !== v0) continue; // pruned: no surface here
      for (let axis = 0; axis < 3; axis++) {
        const v1 = a[o + (axis === 0 ? 1 : axis === 1 ? B1 : B1 * B1)];
        if (v1 !== v1 || in0 === (v1 < 0)) continue;
        // the four cells around the edge, counter-clockwise seen from +axis
        const u = (axis + 1) % 3, w = (axis + 2) % 3, c = [I, J, K];
        if (c[u] === 0 || c[w] === 0 || c[u] >= N[u] || c[w] >= N[w]) continue; // touches the grid border (cannot happen with padding)
        for (let s = 0; s < 4; s++) {
          const cc = c.slice(); cc[u] -= s === 0 || s === 3 ? 1 : 0; cc[w] -= s < 2 ? 1 : 0;
          quad[s] = cellVertex(cc[0], cc[1], cc[2], I, J, K, axis);
        }
        let [q0, q1, q2, q3] = quad;
        if (!in0) [q1, q3] = [q3, q1]; // outward normal along -axis
        // split along the diagonal whose two triangles agree best (keeps creases)
        if (agree(P, q0, q1, q2, q0, q2, q3) >= agree(P, q0, q1, q3, q1, q2, q3)) { tri(q0, q1, q2); tri(q0, q2, q3); } else { tri(q0, q1, q3); tri(q1, q2, q3); }
      }
    }
  }
  // vertices of neighboring cells that a sharp feature put on (almost) the same point are merged, and the folds this
  // leaves (triangles with a repeated corner, pairs of opposite triangles on the same corners) are removed
  { const g = h * 1e-3, map = new Map(), remap = new Int32Array(P.length / 3);
    for (let i = 0; i < P.length / 3; i++) { const k = `${Math.round(P[i * 3] / g)},${Math.round(P[i * 3 + 1] / g)},${Math.round(P[i * 3 + 2] / g)}`; const j = map.get(k); remap[i] = j === undefined ? (map.set(k, i), i) : j; }
    const seen = new Map(), keep = [];
    for (let t = 0; t < T.length; t += 3) {
      const a = remap[T[t]], b = remap[T[t + 1]], c = remap[T[t + 2]];
      if (a === b || b === c || a === c) continue;
      const key = [a, b, c].sort((x, y) => x - y).join(',');
      const prev = seen.get(key);
      if (prev !== undefined && prev >= 0) { keep[prev] = null; seen.set(key, -1); continue; } // a fold: both go
      if (prev === -1) continue;
      seen.set(key, keep.length); keep.push([a, b, c]);
    }
    T.length = 0; for (const k of keep) if (k) T.push(k[0], k[1], k[2]); }
  stats.rawTriangles = T.length / 3; stats.sharpCells = sharpCells;
  const tContour = now();

  // 5. normals (gradient, split at creases), regions and colors
  const out = shade(P, T, f, S, grad, opts.crease ?? 40);
  evals += out.evals;
  const tShade = now();

  // 6. adaptive density: QEM to the error tolerance, region borders kept as uv seams
  let data = out.data;
  const tol = opts.simplify === false ? 0 : (opts.simplify ?? h * 0.25);
  if (tol > 0 && data.triangles > 0) {
    const s = simplify(data, { triangles: 0, error: tol, measure: false });
    data = { vertices: s.vertices, indices: s.indices, triangles: s.triangles, stride: 12, attributes: [], bounds: s.bounds || data.bounds };
    stats.flips = improveTriangles(data, { planar: 2 });
  }
  const regions = splitRegions(data, S.regions);
  const tEnd = now();
  Object.assign(stats, { evals, triangles: regions.reduce((s, r) => s + r.data.triangles, 0), ms: { sample: Math.round(tSample - t0), contour: Math.round(tContour - tSample), shade: Math.round(tShade - tContour), simplify: Math.round(tEnd - tShade), total: Math.round(tEnd - t0) } });
  return { regions, stats };
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** How well two triangles agree: dot of their unit normals (-1..1); degenerate triangles agree least. */
function agree(P, a, b, c, d, e, g) {
  const n1 = triNormal(P, a, b, c), n2 = triNormal(P, d, e, g);
  return n1 && n2 ? n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2] : -2;
}
function triNormal(P, a, b, c) {
  const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
  const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
  return l > 1e-20 ? [x / l, y / l, z / l, l / 2] : null;
}

/**
 * Minimizes |A x - b|^2 around the mass point m: x = m + V diag(1/l) V^T (A^T b - A^T A m), eigenvalues under tau times the
 * largest dropped (directions the planes do not constrain stay at the mass point). Writes x into out; returns the rank.
 */
function solveQEF(ata, atb, mx, my, mz, tau, out) {
  const a = [[ata[0], ata[1], ata[2]], [ata[1], ata[3], ata[4]], [ata[2], ata[4], ata[5]]], V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 6; sweep++) { // cyclic Jacobi
    const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
    if (off < 1e-20) break;
    for (const [p, r] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][r]) < 1e-14) continue;
      const theta = (a[r][r] - a[p][p]) / (2 * a[p][r]), t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const akp = a[k][p], akr = a[k][r]; a[k][p] = c * akp - s * akr; a[k][r] = s * akp + c * akr; }
      for (let k = 0; k < 3; k++) { const apk = a[p][k], ark = a[r][k]; a[p][k] = c * apk - s * ark; a[r][k] = s * apk + c * ark; }
      for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkr = V[k][r]; V[k][p] = c * vkp - s * vkr; V[k][r] = s * vkp + c * vkr; }
    }
  }
  const l = [a[0][0], a[1][1], a[2][2]], lmax = Math.max(...l.map(Math.abs));
  const r0 = atb[0] - (ata[0] * mx + ata[1] * my + ata[2] * mz), r1 = atb[1] - (ata[1] * mx + ata[3] * my + ata[4] * mz), r2 = atb[2] - (ata[2] * mx + ata[4] * my + ata[5] * mz);
  let x = mx, y = my, z = mz, rank = 0;
  for (let k = 0; k < 3; k++) {
    if (!(Math.abs(l[k]) > tau * lmax) || lmax <= 0) continue;
    rank++;
    const s = (V[0][k] * r0 + V[1][k] * r1 + V[2][k] * r2) / l[k];
    x += V[0][k] * s; y += V[1][k] * s; z += V[2][k] * s;
  }
  out[0] = x; out[1] = y; out[2] = z;
  return rank;
}

/**
 * Normals, regions and colors. Each vertex's faces are grouped by region, then by normal (faces within `crease` degrees of
 * the group share a vertex); a vertex whose faces all agree with the distance gradient takes the gradient as its normal.
 * Returns { data (stride 12: pos, normal, uv = region * 16 (a seam for the simplifier), color), evals }.
 */
function shade(P, T, f, S, grad, crease) {
  const nv = P.length / 3, nt = T.length / 3, cosC = Math.cos(crease * Math.PI / 180);
  let evals = 0;
  const FN = new Float64Array(nt * 3), FA = new Float64Array(nt);
  const keep = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) {
    const n = triNormal(P, T[t * 3], T[t * 3 + 1], T[t * 3 + 2]);
    if (!n) continue;
    keep[t] = 1; FN[t * 3] = n[0]; FN[t * 3 + 1] = n[1]; FN[t * 3 + 2] = n[2]; FA[t] = n[3];
  }
  // face regions and colors from the full evaluation at each centroid
  const full = [0, 0, 0, 0, 0], FR = new Uint16Array(nt), FC = new Float32Array(nt * 3);
  let colored = false;
  for (let t = 0; t < nt; t++) {
    if (!keep[t]) continue;
    const a = T[t * 3], b = T[t * 3 + 1], c = T[t * 3 + 2];
    S.full((P[a * 3] + P[b * 3] + P[c * 3]) / 3, (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3, (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3, full); evals++;
    FR[t] = full[4]; FC[t * 3] = full[1]; FC[t * 3 + 1] = full[2]; FC[t * 3 + 2] = full[3];
    if (full[1] !== 1 || full[2] !== 1 || full[3] !== 1) colored = true;
  }
  // vertex -> faces (CSR)
  const start = new Int32Array(nv + 1);
  for (let t = 0; t < nt; t++) if (keep[t]) for (let k = 0; k < 3; k++) start[T[t * 3 + k] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const fill = start.slice(0, nv), faces = new Int32Array(start[nv]);
  for (let t = 0; t < nt; t++) if (keep[t]) for (let k = 0; k < 3; k++) faces[fill[T[t * 3 + k]]++] = t;
  const V = [], I = new Int32Array(nt * 3).fill(-1), g = [0, 0, 0];
  const corner = (t, v) => (T[t * 3] === v ? 0 : T[t * 3 + 1] === v ? 1 : 2);
  for (let v = 0; v < nv; v++) {
    const s = start[v], e = start[v + 1];
    if (s === e) continue;
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    grad(x, y, z, g); evals += 4;
    let vColor = null;
    if (colored) { S.full(x, y, z, full); evals++; vColor = [full[1], full[2], full[3], full[4]]; }
    // groups: { region, n (sum), faces }
    const groups = [];
    const order = Array.from(faces.subarray(s, e)).sort((a, b) => FA[b] - FA[a]);
    for (const t of order) {
      const fx = FN[t * 3], fy = FN[t * 3 + 1], fz = FN[t * 3 + 2];
      let grp = null;
      for (const G of groups) {
        if (G.region !== FR[t]) continue;
        const l = Math.hypot(G.n[0], G.n[1], G.n[2]) || 1;
        if ((G.n[0] * fx + G.n[1] * fy + G.n[2] * fz) / l >= cosC) { grp = G; break; }
      }
      if (!grp) { grp = { region: FR[t], n: [0, 0, 0], faces: [], smooth: true }; groups.push(grp); }
      const w = FA[t]; grp.n[0] += fx * w; grp.n[1] += fy * w; grp.n[2] += fz * w; grp.faces.push(t);
      if (fx * g[0] + fy * g[1] + fz * g[2] < cosC) grp.smooth = false;
    }
    const sameRegionGroups = (r) => groups.filter((G) => G.region === r).length;
    for (const G of groups) {
      let n;
      if (G.smooth && sameRegionGroups(G.region) === 1) n = [g[0], g[1], g[2]];
      else { const l = Math.hypot(G.n[0], G.n[1], G.n[2]) || 1; n = [G.n[0] / l, G.n[1] / l, G.n[2] / l]; }
      let col = [1, 1, 1];
      if (colored) {
        if (vColor && vColor[3] === G.region) col = vColor.slice(0, 3);
        else { col = [0, 0, 0]; for (const t of G.faces) for (let k = 0; k < 3; k++) col[k] += FC[t * 3 + k] / G.faces.length; }
      }
      const id = V.length / 12;
      V.push(x, y, z, n[0], n[1], n[2], G.region * 16, 0, col[0], col[1], col[2], 0);
      for (const t of G.faces) I[t * 3 + corner(t, v)] = id;
    }
  }
  const idx = [];
  for (let t = 0; t < nt; t++) if (keep[t] && I[t * 3] >= 0 && I[t * 3 + 1] >= 0 && I[t * 3 + 2] >= 0) idx.push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2]);
  const vertices = new Float32Array(V);
  return { data: { vertices, indices: new Uint32Array(idx), triangles: idx.length / 3, stride: 12, attributes: [], bounds: boundsOf(vertices, 12) }, evals };
}

/** One mesh data per region (uv.x / 16 is the region index); uvs reset to 0. */
function splitRegions(data, names) {
  const S = data.stride, v = data.vertices, idx = data.indices, out = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const r = Math.round(v[idx[t] * S + 6] / 16);
    if (!out.has(r)) out.set(r, { map: new Map(), V: [], I: [] });
    const o = out.get(r);
    for (let k = 0; k < 3; k++) {
      const i = idx[t + k];
      let j = o.map.get(i);
      if (j === undefined) { j = o.V.length / S; o.map.set(i, j); for (let c = 0; c < S; c++) o.V.push(v[i * S + c]); o.V[j * S + 6] = 0; o.V[j * S + 7] = 0; }
      o.I.push(j);
    }
  }
  return [...out.entries()].sort((a, b) => a[0] - b[0]).map(([r, o]) => {
    const vertices = new Float32Array(o.V);
    return { name: names[r] || 'default', data: { vertices, indices: new Uint32Array(o.I), triangles: o.I.length / 3, stride: S, attributes: [], bounds: boundsOf(vertices, S) } };
  });
}

export function boundsOf(v, S) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let o = 0; o < v.length; o += S) for (let k = 0; k < 3; k++) { if (v[o + k] < min[k]) min[k] = v[o + k]; if (v[o + k] > max[k]) max[k] = v[o + k]; }
  if (!(v.length)) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], radius: 0 };
  const center = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
  let r = 0; for (let o = 0; o < v.length; o += S) r = Math.max(r, Math.hypot(v[o] - center[0], v[o + 1] - center[1], v[o + 2] - center[2]));
  return { min, max, center, radius: r };
}
