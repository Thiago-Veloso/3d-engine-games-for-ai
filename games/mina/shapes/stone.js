export const lin = (hex) => {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
};
export const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);

export const STONE_LIT = lin('#919f88');
export const STONE_MID = lin('#768572');
export const STONE_SHADE = lin('#5d6b5e');
export const STONE_WARM = lin('#82897a');
export const LEAF_DARK = lin('#5a9a30');
export const LEAF_LIGHT = lin('#8ac040');

const support = (n, w, h, d) => Math.abs(n[0]) * w / 2 + Math.abs(n[1]) * h / 2 + Math.abs(n[2]) * d / 2;
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

export function cutBlock(kit, r, { w, h, d, cuts = 6, depth = [0.72, 0.9], up = [-0.1, 0.75], round = 0.04, blend = 0.05 }) {
  const { sdf } = kit;
  const planes = [];
  for (let i = 0; i < cuts; i++) {
    const a = r.range(0, Math.PI * 2);
    const n = norm([Math.cos(a), r.range(up[0], up[1]), Math.sin(a)]);
    planes.push(sdf.plane(n, support(n, w, h, d) * r.range(depth[0], depth[1])));
  }
  return sdf.box(w, h, d, { radius: round }).intersect(...planes, blend);
}

export function paintStone(kit, mesh, seed, { tint = 0, ground = 0 } = {}) {
  const r = kit.noise.rng(seed);
  const ox = r.range(-50, 50), oz = r.range(-50, 50);
  const base = mix(STONE_MID, STONE_WARM, tint);
  return mesh.colorize((p, n) => {
    const big = kit.noise.noise3(p[0] * 0.9 + ox, p[1] * 0.9, p[2] * 0.9 + oz) * 0.5 + 0.5;
    const fine = kit.noise.noise3(p[0] * 3.1 + oz, p[1] * 3.1, p[2] * 3.1 + ox) * 0.5 + 0.5;
    let c = mix(mix(STONE_SHADE, base, 0.55 + 0.45 * big), STONE_LIT, Math.max(0, n[1]) * 0.35 + fine * 0.12);
    const low = Math.min(1, Math.max(0, (p[1] - ground) / 0.25));
    c = c.map((x) => x * (0.72 + 0.28 * low));
    return [c[0], c[1], c[2], 0];
  });
}

function quatTo(n) {
  const c = Math.max(-1, Math.min(1, n[1]));
  const axis = [n[2], 0, -n[0]];
  const l = Math.hypot(axis[0], axis[2]);
  if (l < 1e-6) return c > 0 ? [0, 0, 0, 1] : [1, 0, 0, 0];
  const a = Math.acos(c), s = Math.sin(a / 2);
  return [axis[0] / l * s, 0, axis[2] / l * s, Math.cos(a / 2)];
}

function surfaceSamples(mesh, accept) {
  const tris = [];
  let total = 0;
  const P = mesh.p, I = mesh.idx;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const A = [P[a], P[a + 1], P[a + 2]], B = [P[b], P[b + 1], P[b + 2]], C = [P[c], P[c + 1], P[c + 2]];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const area = Math.hypot(...cr) / 2;
    if (area < 1e-6) continue;
    const n = cr.map((x) => x / (area * 2));
    if (!accept(n, A, B, C)) continue;
    total += area;
    tris.push({ A, u, v, n, cum: total });
  }
  return { tris, total };
}

function pick(set, r) {
  const x = r.range(0, set.total);
  let lo = 0, hi = set.tris.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (set.tris[m].cum < x) lo = m + 1; else hi = m; }
  const t = set.tris[lo];
  let a = r.range(0, 1), b = r.range(0, 1);
  if (a + b > 1) { a = 1 - a; b = 1 - b; }
  return { p: [t.A[0] + t.u[0] * a + t.v[0] * b, t.A[1] + t.u[1] * a + t.v[1] * b, t.A[2] + t.u[2] * a + t.v[2] * b], n: t.n };
}

export function mossCover(kit, mesh, seed, { patches = 3, radius = 0.5, leaf = 0.15, density = 60, spill = 0.5, minY = 0.05 } = {}) {
  const r = kit.noise.rng(seed);
  const b = mesh.bounds();
  const topY = b.max[1];
  const tops = surfaceSamples(mesh, (n, A) => n[1] > 0.45 && A[1] > minY);
  const sides = surfaceSamples(mesh, (n, A) => n[1] > -0.35 && A[1] > Math.max(minY, topY - spill - radius));
  if (!tops.tris.length) return null;
  const leaves = [];
  const spots = [];
  for (let k = 0; k < patches; k++) {
    const c = pick(tops, r).p;
    const pr = radius * r.range(0.6, 1.25);
    const count = Math.round(density * (pr / radius) ** 2);
    let placed = 0;
    for (let tries = 0; tries < count * 30 && placed < count; tries++) {
      const s = pick(sides, r);
      const dx = s.p[0] - c[0], dy = (s.p[1] - c[1]) * 0.6, dz = s.p[2] - c[2];
      const dist = Math.hypot(dx, dy, dz);
      const edge = pr * (0.55 + 0.45 * (kit.noise.noise3(s.p[0] * 2.3 + k * 7, s.p[1] * 2.3, s.p[2] * 2.3) * 0.5 + 0.5));
      if (dist > edge) continue;
      if (s.n[1] < 0.45 && s.p[1] < c[1] - spill * (1 - dist / edge)) continue;
      const size = leaf * r.range(0.75, 1.2);
      if (spots.some((q) => Math.hypot(q[0] - s.p[0], q[1] - s.p[1], q[2] - s.p[2]) < leaf * 0.62)) continue;
      spots.push(s.p);
      const fall = Math.max(0, 1 - s.n[1]);
      const tone = Math.min(1, Math.max(0, r.range(0.2, 1) - fall * 0.35 - (dist / edge) * 0.2));
      const col = mix(LEAF_DARK, LEAF_LIGHT, tone);
      const q = quatTo(s.n);
      const lift = 0.01 + r.range(0, 0.008);
      const m = kit.box(size, 0.014, size)
        .rotate(r.range(-6, 6), r.range(0, 90), r.range(-6, 6))
        .transform({ rotation: q })
        .translate(s.p[0] + s.n[0] * lift, s.p[1] + s.n[1] * lift, s.p[2] + s.n[2] * lift)
        .colorize(() => [col[0], col[1], col[2], 0]);
      leaves.push(m);
      placed++;
    }
  }
  return leaves.length ? kit.Mesh.merge(...leaves) : null;
}

export const STONE_MATERIAL = { name: 'stone', color: '#ffffff', roughness: 0.88, specular: 0.4 };
export const LEAF_MATERIAL = { name: 'moss leaves', color: '#ffffff', roughness: 0.75, specular: 0.35, translucency: 0.3, translucencyColor: '#d8f08a' };

export function scatterOnSurface(kit, mesh, seed, count, accept) {
  const r = kit.noise.rng(seed);
  const set = surfaceSamples(mesh, accept);
  if (!set.tris.length) return [];
  return Array.from({ length: count }, () => pick(set, r));
}
