const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export const CLEARING = {
  size: 56,
  quad: 0.5,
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

CLEARING.path = (z) => 0.25 + 0.45 * Math.sin(z * 0.42 + 0.6) + 0.15 * Math.sin(z * 1.1);
CLEARING.lane = [-8.4, 12];
CLEARING.tilt = [0, 0];
CLEARING.rim = [23, 27.5];

const distanceTo = (layout) => (x, z) => {
  const px = layout.path(z), d = (layout.path(z + 0.05) - layout.path(z - 0.05)) / 0.1;
  return Math.abs(x - px) / Math.sqrt(1 + d * d);
};

export const pathX = (z) => CLEARING.path(z);
export const pathDistance = distanceTo(CLEARING);

export function makeClearing(noise, layout = CLEARING) {
  const pathDistance = distanceTo(layout);
  const [laneMin, laneMax] = layout.lane;
  const n2 = (x, z, f, s = 0) => noise.noise3(x * f + s, 0.37, z * f - s);
  const height = (x, z) => {
    let h = 0.12 * n2(x, z, 0.18) + 0.05 * n2(x, z, 0.6, 3);
    const base = layout.tilt[0] * x + layout.tilt[1] * z;
    for (const m of layout.mounds) {
      const d = Math.hypot(x - m.at[0], z - m.at[1]);
      const edge = m.r * (1 + 0.16 * n2(x, z, 0.5, m.at[0]));
      const t = Math.min(1, d / edge);
      const dome = 1 - smooth(0.25, 1, t);
      const top = 1 - smooth(0, edge * 0.35, d);
      h = Math.max(h, m.h * (0.85 * dome + 0.15 * top) * (1 + 0.1 * n2(x, z, 0.9, 7)));
    }
    const dp = pathDistance(x, z);
    const open = smooth(2.6, 3.6, dp);
    const inLane = z < laneMax && z > laneMin;
    const inField = inLane ? open : 1;
    const rim = smooth(layout.rim[0], layout.rim[1], Math.hypot(x, z));
    for (const p of layout.flats || []) { const dx = Math.max(0, Math.abs(x - p.at[0]) - p.size[0] / 2), dz = Math.max(0, Math.abs(z - p.at[1]) - p.size[1] / 2); h *= smooth(0, p.blend ?? 2, Math.hypot(dx, dz)); }
    return (base + h * inField - 0.04 * (1 - smooth(0, layout.pathWidth, dp)) * (inLane ? 1 : 0)) * (1 - rim) - 0.6 * rim;
  };
  const normal = (x, z) => {
    const e = 0.1, hx = height(x + e, z) - height(x - e, z), hz = height(x, z + e) - height(x, z - e);
    const n = [-hx, 2 * e, -hz], l = Math.hypot(...n);
    return n.map((v) => v / l);
  };
  const dirt = (x, z) => {
    let yard = 0;
    for (const y of layout.yards || []) yard = Math.max(yard, 1 - smooth(y.r - 1.2, y.r + 0.9, Math.hypot(x - y.at[0], z - y.at[1]) * (1 + 0.12 * n2(x, z, 0.8, 19))));
    if (z > laneMax || z < laneMin) return yard;
    const dp = pathDistance(x, z) * (1 + 0.35 * n2(x, z, 1.4, 11));
    return Math.max(yard, 1 - smooth(layout.pathWidth * 0.3, layout.pathWidth * 1.9, dp));
  };
  const { size, quad } = layout;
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
  const lane = (x, z) => (z > laneMax || z < laneMin - 0.2 ? 0 : 1 - smooth(1.6, 2.6, pathDistance(x, z)));
  return { laneRange: layout.lane, pathDistance, path: layout.path, height: (x, z) => facet(x, z).y, smoothHeight: height, normal: (x, z) => facet(x, z).n, facet, grid, seg, half, dirt, lane, lowest, n2 };
}

export const REPLICA = {
  size: 70,
  quad: 0.5,
  pathWidth: 0.6,
  lane: [-6, 5.5],
  tilt: [-0.07, -0.17],
  rim: [40, 44],
  path: (z) => -1.2 - 0.38 * z + 0.25 * Math.sin(z * 0.9),
  mounds: [
    { at: [0.8, -9.2], r: 4.6, h: 3.0 },
    { at: [-6.5, -1], r: 3.6, h: 1.6 },
    { at: [-6, 5], r: 3, h: 1.2 },
    { at: [6.2, -3.5], r: 3.2, h: 1.8 },
    { at: [6.8, -0.5], r: 3.0, h: 1.6 },
    { at: [7.0, 2.5], r: 3.0, h: 1.4 },
    { at: [7.2, 5.2], r: 2.8, h: 1.1 },
    { at: [-4, -9], r: 4, h: 2.0 },
    { at: [5, -9.5], r: 4.2, h: 2.2 },
  ],
};

export const MAP = {
  size: 64,
  quad: 0.5,
  pathWidth: 0.7,
  lane: [-8.2, 6],
  tilt: [0, 0],
  rim: [27, 31],
  path: (z) => 0.4 + 1.3 * Math.sin(z * 0.2 + 0.5) + 0.35 * Math.sin(z * 0.55),
  mine: { at: [0.6, -17.2], face: -14.6 },
  yard: { at: [0.6, -10.6], r: 4.6 },
  cabin: { at: [-5.6, -12.2], size: [5.2, 4.4] },
  yards: [{ at: [0.6, -10.6], r: 4.6 }],
  flats: [{ at: [0.6, -10.6], size: [10, 8], blend: 2.2 }, { at: [-5.6, -12.2], size: [6.4, 5.6], blend: 1.8 }],
  mounds: [
    { at: [-7.5, -3], r: 3.6, h: 1.5 },
    { at: [-9.5, 3.5], r: 3.2, h: 1.3 },
    { at: [-6.5, -9.5], r: 3.0, h: 1.6 },
    { at: [6.8, -5.5], r: 3.4, h: 1.5 },
    { at: [8.5, 1.5], r: 3.2, h: 1.3 },
    { at: [7.0, -11.5], r: 3.0, h: 1.7 },
    { at: [-6.5, -16.5], r: 5, h: 3.2 },
    { at: [7.5, -16.5], r: 5, h: 3.2 },
    { at: [0.6, -21], r: 6, h: 4.2 },
    { at: [-14, -6], r: 5.5, h: 2.4 },
    { at: [14, -6], r: 5.5, h: 2.4 },
    { at: [-14.5, 6.5], r: 5, h: 2.0 },
    { at: [13.5, 7.5], r: 5, h: 2.0 },
    { at: [-6, 16], r: 5, h: 1.8 },
    { at: [5.5, 16.5], r: 5, h: 1.8 },
  ],
};
