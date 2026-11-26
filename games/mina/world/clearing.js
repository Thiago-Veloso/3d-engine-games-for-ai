const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export const CLEARING = {
  size: 56,
  quad: 0.8,
  pathWidth: 0.75,
  mounds: [
    { at: [-6.4, -2.2], r: 3.8, h: 1.4 },
    { at: [-7.6, 3.2], r: 3.0, h: 1.15 },
    { at: [-3.9, -6.2], r: 2.6, h: 1.2 },
    { at: [5.8, -1.8], r: 3.3, h: 1.35 },
    { at: [7.0, 3.8], r: 2.8, h: 1.05 },
    { at: [1.0, -11.0], r: 6.5, h: 2.2 },
    { at: [-10.5, -8], r: 5, h: 2.0 },
    { at: [10.5, -7.5], r: 5, h: 1.9 },
    { at: [-12, 4], r: 4.5, h: 1.6 },
    { at: [12, 5], r: 4.5, h: 1.5 },
    { at: [-4.5, 9.5], r: 3.4, h: 1.1 },
    { at: [5.5, 10], r: 3.6, h: 1.2 },
  ],
};

export function pathX(z) {
  return 0.25 + 0.45 * Math.sin(z * 0.42 + 0.6) + 0.15 * Math.sin(z * 1.1);
}

export function pathDistance(x, z) {
  return Math.abs(x - pathX(z)) / Math.sqrt(1 + Math.pow(0.42 * 0.45 * Math.cos(z * 0.42 + 0.6), 2));
}

export function makeClearing(noise) {
  const n2 = (x, z, f, s = 0) => noise.noise3(x * f + s, 0.37, z * f - s);
  const height = (x, z) => {
    let h = 0.12 * n2(x, z, 0.18) + 0.05 * n2(x, z, 0.6, 3);
    for (const m of CLEARING.mounds) {
      const d = Math.hypot(x - m.at[0], z - m.at[1]);
      const edge = m.r * (1 + 0.16 * n2(x, z, 0.5, m.at[0]));
      const body = 1 - smooth(edge * 0.74, edge, d);
      const crown = 1 - smooth(0, edge, d);
      h = Math.max(h, m.h * (0.8 * body + 0.2 * crown) * (1 + 0.1 * n2(x, z, 0.9, 7)));
    }
    const dp = pathDistance(x, z);
    const open = smooth(2.6, 3.6, dp);
    const inField = z < 12 && z > -8 ? open : 1;
    const rim = smooth(23, 27.5, Math.hypot(x, z));
    return (h * inField - 0.04 * (1 - smooth(0, CLEARING.pathWidth, dp)) * (z < 12 && z > -8 ? 1 : 0)) * (1 - rim) - 0.6 * rim;
  };
  const normal = (x, z) => {
    const e = 0.1, hx = height(x + e, z) - height(x - e, z), hz = height(x, z + e) - height(x, z - e);
    const n = [-hx, 2 * e, -hz], l = Math.hypot(...n);
    return n.map((v) => v / l);
  };
  const dirt = (x, z) => {
    if (z > 12 || z < -8.4) return 0;
    const dp = pathDistance(x, z) * (1 + 0.35 * n2(x, z, 1.4, 11));
    return 1 - smooth(CLEARING.pathWidth * 0.6, CLEARING.pathWidth * 1.25, dp);
  };
  const { size, quad } = CLEARING;
  const seg = Math.round(size / quad), half = size / 2;
  const grid = new Float32Array((seg + 1) * (seg + 1));
  for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) grid[j * (seg + 1) + i] = height(-half + i * quad, -half + j * quad);
  const at = (i, j) => grid[Math.min(seg, Math.max(0, j)) * (seg + 1) + Math.min(seg, Math.max(0, i))];
  const facet = (x, z) => {
    const fx = (x + half) / quad, fz = (z + half) / quad;
    const i = Math.min(seg - 1, Math.max(0, Math.floor(fx))), j = Math.min(seg - 1, Math.max(0, Math.floor(fz)));
    const u = fx - i, v = fz - j;
    const h00 = at(i, j), h10 = at(i + 1, j), h01 = at(i, j + 1), h11 = at(i + 1, j + 1);
    let y, dx, dz;
    if ((i + j) % 2 === 0) {
      if (u >= v) { y = h00 + (h10 - h00) * u + (h11 - h10) * v; dx = h10 - h00; dz = h11 - h10; }
      else { y = h00 + (h01 - h00) * v + (h11 - h01) * u; dx = h11 - h01; dz = h01 - h00; }
    } else if (u + v <= 1) { y = h00 + (h10 - h00) * u + (h01 - h00) * v; dx = h10 - h00; dz = h01 - h00; }
    else { y = h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v); dx = h11 - h01; dz = h11 - h10; }
    const n = [-dx / quad, 1, -dz / quad], l = Math.hypot(...n);
    return { y, n: n.map((c) => c / l) };
  };
  const lowest = (x, z, r) => {
    let m = facet(x, z).y;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; m = Math.min(m, facet(x + Math.cos(a) * r, z + Math.sin(a) * r).y); }
    return m;
  };
  const lane = (x, z) => (z > 12 || z < -8.6 ? 0 : 1 - smooth(1.6, 2.6, pathDistance(x, z)));
  return { height: (x, z) => facet(x, z).y, smoothHeight: height, normal: (x, z) => facet(x, z).n, facet, grid, seg, half, dirt, lane, lowest, n2 };
}
