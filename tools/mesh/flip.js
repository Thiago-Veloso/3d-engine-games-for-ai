// Triangle quality on flat areas: simplification and booleans leave long thin triangles where many collapses met on a
// plane. Flipping the shared edge of two coplanar triangles (when the quad is convex and the smallest angle grows, the
// Delaunay criterion) changes nothing visible and gives physics, LOD and lighting better triangles. Vertices are not
// welded: edges across uv or normal seams are never flipped. Pure: pages, workers and Node.

/** In place on mesh data; planar: largest angle between the two faces in degrees (default 0.5). Returns flips made. */
export function improveTriangles(d, { planar = 0.5, passes = 8 } = {}) {
  const S = d.stride || 12, V = d.vertices, I = d.indices, nt = I.length / 3, cosP = Math.cos(planar * Math.PI / 180);
  const P = (i, k) => V[i * S + k];
  const normal = (a, b, c) => {
    const ux = P(b, 0) - P(a, 0), uy = P(b, 1) - P(a, 1), uz = P(b, 2) - P(a, 2), vx = P(c, 0) - P(a, 0), vy = P(c, 1) - P(a, 1), vz = P(c, 2) - P(a, 2);
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  };
  const minAngle = (a, b, c) => {
    let m = Math.PI;
    for (const [o, p, q] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const ux = P(p, 0) - P(o, 0), uy = P(p, 1) - P(o, 1), uz = P(p, 2) - P(o, 2), vx = P(q, 0) - P(o, 0), vy = P(q, 1) - P(o, 1), vz = P(q, 2) - P(o, 2);
      const l = Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz); if (!l) return 0;
      m = Math.min(m, Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / l))));
    }
    return m;
  };
  let flips = 0;
  for (let pass = 0; pass < passes; pass++) {
    const edges = new Map(), E = (a, b) => (a < b ? a * 4294967296 + b : b * 4294967296 + a);
    for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const key = E(I[t * 3 + k], I[t * 3 + (k + 1) % 3]); const e = edges.get(key); if (e) e.push(t); else edges.set(key, [t]); }
    const touched = new Uint8Array(nt); let made = 0;
    for (const [key, ts] of edges) {
      if (ts.length !== 2 || touched[ts[0]] || touched[ts[1]]) continue;
      const [t1, t2] = ts, a = Math.floor(key / 4294967296), b = key % 4294967296;
      const tri1 = [I[t1 * 3], I[t1 * 3 + 1], I[t1 * 3 + 2]], tri2 = [I[t2 * 3], I[t2 * 3 + 1], I[t2 * 3 + 2]];
      const c = tri1.find((x) => x !== a && x !== b), dd = tri2.find((x) => x !== a && x !== b);
      if (c === undefined || dd === undefined || c === dd || edges.has(E(c, dd))) continue;
      // orient: t1 = (p, q, c) with edge p -> q, t2 has q -> p
      const k1 = tri1.indexOf(c), p = tri1[(k1 + 1) % 3], q = tri1[(k1 + 2) % 3];
      const n1 = normal(p, q, c), n2 = normal(q, p, dd), l1 = Math.hypot(...n1), l2 = Math.hypot(...n2);
      if (!l1 || !l2 || (n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]) / (l1 * l2) < cosP) continue;
      // new triangles (c, p, dd) and (dd, q, c): both must keep the orientation (convex quad)
      const m1 = normal(c, p, dd), m2 = normal(dd, q, c);
      if ((m1[0] * n1[0] + m1[1] * n1[1] + m1[2] * n1[2]) <= 0 || (m2[0] * n1[0] + m2[1] * n1[1] + m2[2] * n1[2]) <= 0) continue;
      if (Math.min(minAngle(c, p, dd), minAngle(dd, q, c)) <= Math.min(minAngle(p, q, c), minAngle(q, p, dd)) + 1e-6) continue;
      I[t1 * 3] = c; I[t1 * 3 + 1] = p; I[t1 * 3 + 2] = dd;
      I[t2 * 3] = dd; I[t2 * 3 + 1] = q; I[t2 * 3 + 2] = c;
      touched[t1] = touched[t2] = 1; made++;
    }
    flips += made;
    if (!made) break;
  }
  return flips;
}
