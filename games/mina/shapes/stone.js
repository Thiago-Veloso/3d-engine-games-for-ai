export const lin = (hex) => {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
};
export const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);

export const STONE_LIT = lin('#a3aa9c');
export const STONE_MID = lin('#8a9184');
export const STONE_SHADE = lin('#6e766c');
export const STONE_WARM = lin('#979a8c');
export const LEAF_DARK = lin('#4e8a2e');
export const LEAF_MID = lin('#74ad3c');
export const LEAF_LIGHT = lin('#9ad04a');

const support = (n, w, h, d) => Math.abs(n[0]) * w / 2 + Math.abs(n[1]) * h / 2 + Math.abs(n[2]) * d / 2;
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

export function cutBlock(kit, r, { w, h, d, cuts = 6, depth = [0.72, 0.9], up = [-0.1, 0.75], chamfer = 0.04 }) {
  const { sdf } = kit;
  const planes = [
    sdf.plane([1, 0, 0], w / 2), sdf.plane([-1, 0, 0], w / 2),
    sdf.plane([0, 1, 0], h / 2), sdf.plane([0, -1, 0], h / 2),
    sdf.plane([0, 0, 1], d / 2), sdf.plane([0, 0, -1], d / 2),
  ];
  for (let i = 0; i < cuts; i++) {
    const a = r.range(0, Math.PI * 2);
    const n = norm([Math.cos(a), r.range(up[0], up[1]), Math.sin(a)]);
    planes.push(sdf.plane(n, support(n, w, h, d) * r.range(depth[0], depth[1])));
  }
  return sdf.intersect(...planes, { blend: chamfer, chamfer: true }).intersect(sdf.box(w * 1.2, h * 1.2, d * 1.2));
}

export async function meshStone(kit, shape, voxel) {
  const mesh = await kit.sdf.mesh(shape, { voxel, normals: false });
  return mesh.computeNormals({ flat: true });
}

export function paintStone(kit, mesh, seed, { tint = 0, ground = 0 } = {}) {
  const r = kit.noise.rng(seed);
  const ox = r.range(-50, 50), oz = r.range(-50, 50);
  const base = mix(STONE_MID, STONE_WARM, tint);
  return mesh.colorize((p, n) => {
    const big = kit.noise.noise3(p[0] * 0.9 + ox, p[1] * 0.9, p[2] * 0.9 + oz) * 0.5 + 0.5;
    const fine = kit.noise.noise3(p[0] * 3.1 + oz, p[1] * 3.1, p[2] * 3.1 + ox) * 0.5 + 0.5;
    let c = mix(mix(STONE_SHADE, base, 0.6 + 0.4 * big), STONE_LIT, Math.max(0, n[1]) * 0.3 + fine * 0.08);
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

export function mossCover(kit, mesh, seed, { patches = 3, radius = 0.5, leaf = 0.07, density = 1, strands = [1, 3], strandLength = 1, minY = 0.05 } = {}) {
  const r = kit.noise.rng(seed);
  const b = mesh.bounds();
  const topY = b.max[1];
  const tops = surfaceSamples(mesh, (n, A) => n[1] > 0.55 && A[1] > minY);
  const sides = surfaceSamples(mesh, (n, A) => n[1] <= 0.55 && n[1] > -0.3 && A[1] > minY);
  if (!tops.tris.length) return null;
  const leaves = [];
  const spots = [];
  const gap = leaf * 0.58;
  const place = (s, tone) => {
    if (spots.some((q) => Math.abs(q[0] - s.p[0]) < gap && Math.abs(q[1] - s.p[1]) < gap && Math.abs(q[2] - s.p[2]) < gap)) return false;
    spots.push(s.p);
    const size = leaf * r.range(0.8, 1.2);
    const col = tone < 0.33 ? mix(LEAF_DARK, LEAF_MID, r.range(0, 0.4)) : tone < 0.7 ? mix(LEAF_MID, LEAF_DARK, r.range(0, 0.3)) : mix(LEAF_LIGHT, LEAF_MID, r.range(0, 0.35));
    const lift = 0.008;
    leaves.push(kit.plane(size, size)
      .rotate(0, r.range(0, 90), 0)
      .transform({ rotation: quatTo(s.n) })
      .translate(s.p[0] + s.n[0] * lift, s.p[1] + s.n[1] * lift, s.p[2] + s.n[2] * lift)
      .colorize(() => [col[0], col[1], col[2], 0]));
    return true;
  };
  for (let k = 0; k < patches; k++) {
    const c = pick(tops, r).p;
    const pr = radius * r.range(0.6, 1.2);
    const want = Math.round(density * (pr * pr * Math.PI) / (leaf * leaf) * 0.9);
    let placed = 0;
    for (let tries = 0; tries < want * 25 && placed < want; tries++) {
      const s = pick(tops, r);
      const dist = Math.hypot(s.p[0] - c[0], s.p[2] - c[2]);
      const edge = pr * (0.6 + 0.4 * (kit.noise.noise3(s.p[0] * 2.7 + k * 7, s.p[1] * 2.7, s.p[2] * 2.7) * 0.5 + 0.5));
      if (dist > edge || Math.abs(s.p[1] - c[1]) > pr) continue;
      if (place(s, r.range(0.3, 1) - (dist / edge) * 0.3)) placed++;
    }
    const nStrands = Math.round(r.range(strands[0], strands[1]));
    for (let j = 0; j < nStrands; j++) {
      const theta = r.range(0, Math.PI * 2);
      const len = strandLength * r.range(0.5, 1.1);
      const width = leaf * r.range(1.6, 2.6);
      let count = 0;
      for (let tries = 0; tries < 4000 && count < len / leaf * 3; tries++) {
        const s = pick(sides, r);
        const dx = s.p[0] - c[0], dz = s.p[2] - c[2];
        const hd = Math.hypot(dx, dz);
        if (hd < 0.05) continue;
        const ang = Math.atan2(dz, dx) - theta;
        const off = Math.abs(Math.sin(ang)) * hd;
        if (Math.cos(ang) < 0) continue;
        const drop = c[1] - s.p[1];
        if (drop < -0.05 || drop > len) continue;
        if (off > width * (1 - 0.7 * Math.max(0, drop) / len)) continue;
        if (place(s, r.range(0, 0.7))) count++;
      }
    }
  }
  return leaves.length ? kit.Mesh.merge(...leaves) : null;
}

export const STONE_MATERIAL = { name: 'stone', color: '#ffffff', roughness: 0.88, specular: 0.4 };
export const LEAF_MATERIAL = { name: 'moss leaves', color: '#ffffff', roughness: 0.75, specular: 0.35, doubleSided: true, castShadow: false };

export function scatterOnSurface(kit, mesh, seed, count, accept) {
  const r = kit.noise.rng(seed);
  const set = surfaceSamples(mesh, accept);
  if (!set.tris.length) return [];
  return Array.from({ length: count }, () => pick(set, r));
}
