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
  const hash = (i, j, k) => { const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
  const px = new Float32Array((seg + 1) * (seg + 1) * 3);
  const vi = (i, j) => (j * (seg + 1) + i) * 3;
  for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) {
    const edge = i === 0 || j === 0 || i === seg || j === seg;
    const x = -half + i * quad + (edge ? 0 : (hash(i, j, 1) - 0.5) * quad * 0.62);
    const z = -half + j * quad + (edge ? 0 : (hash(i, j, 2) - 0.5) * quad * 0.62);
    const k = vi(i, j); px[k] = x; px[k + 1] = height(x, z); px[k + 2] = z;
  }
  const V = (i, j) => { const k = vi(i, j); return [px[k], px[k + 1], px[k + 2]]; };
  const fine = (x, z) => {
    if (pathDistance(x, z) < 2.2 && z > laneMin - 1 && z < laneMax + 1) return true;
    for (const y of layout.yards || []) if (Math.hypot(x - y.at[0], z - y.at[1]) < y.r + 1.6) return true;
    return false;
  };
  const cells = new Array(seg * seg);
  const tris = [];
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
    const a = V(i, j), b = V(i + 1, j), c = V(i, j + 1), d = V(i + 1, j + 1);
    const list = [];
    const cx = (a[0] + b[0] + c[0] + d[0]) / 4, cz = (a[2] + b[2] + c[2] + d[2]) / 4;
    if (fine(cx, cz)) {
      const mx = cx + (hash(i, j, 3) - 0.5) * quad * 0.2, mz = cz + (hash(i, j, 4) - 0.5) * quad * 0.2;
      const m = [mx, height(mx, mz), mz];
      list.push([a, b, m], [b, d, m], [d, c, m], [c, a, m]);
    } else {
      const ad = Math.hypot(a[0] - d[0], a[2] - d[2]), bc = Math.hypot(b[0] - c[0], b[2] - c[2]);
      if (ad < bc) list.push([a, b, d], [a, d, c]); else list.push([a, b, c], [b, d, c]);
    }
    cells[j * seg + i] = list;
    tris.push(...list);
  }
  const inTri = (t, x, z) => {
    const [a, b, c] = t;
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
    const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
    const w = 1 - u - v;
    return u >= -1e-6 && v >= -1e-6 && w >= -1e-6 ? [u, v, w] : null;
  };
  const triNormal = ([a, b, c]) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n); n = n.map((q) => q / l);
    return n[1] < 0 ? n.map((q) => -q) : n;
  };
  const facet = (x, z) => {
    const i = Math.floor((x + half) / quad), j = Math.floor((z + half) / quad);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ci = i + di, cj = j + dj;
      if (ci < 0 || cj < 0 || ci >= seg || cj >= seg) continue;
      for (const t of cells[cj * seg + ci]) {
        const w = inTri(t, x, z);
        if (w) return { y: t[0][1] * w[0] + t[1][1] * w[1] + t[2][1] * w[2], n: triNormal(t) };
      }
    }
    return { y: height(x, z), n: normal(x, z) };
  };
  const lowest = (x, z, r) => {
    let m = facet(x, z).y;
    for (let k = 0; k < 2; k++) for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + k * 0.4, rr = r * (k ? 1 : 0.55); m = Math.min(m, facet(x + Math.cos(a) * rr, z + Math.sin(a) * rr).y); }
    return m;
  };
  const along = (x, z, yaw, length) => {
    const a = (yaw * Math.PI) / 180, dx = Math.cos(a) * length / 2, dz = -Math.sin(a) * length / 2;
    const h1 = facet(x + dx, z + dz).y, h0 = facet(x - dx, z - dz).y;
    let mid = Infinity;
    for (let t = -0.5; t <= 0.5; t += 0.125) mid = Math.min(mid, facet(x + dx * 2 * t, z + dz * 2 * t).y - ((h0 + h1) / 2 + (h1 - h0) * t));
    return { y: (h0 + h1) / 2 + Math.min(0, mid), tilt: (Math.atan2(h1 - h0, length) * 180) / Math.PI };
  };
  const lane = (x, z) => (z > laneMax || z < laneMin - 0.2 ? 0 : 1 - smooth(1.6, 2.6, pathDistance(x, z)));
  return { laneRange: layout.lane, pathDistance, path: layout.path, height: (x, z) => facet(x, z).y, smoothHeight: height, normal: (x, z) => facet(x, z).n, facet, tris, along, seg, half, dirt, lane, lowest, n2 };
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
  size: 76,
  quad: 0.6,
  pathWidth: 0.7,
  lane: [-8.2, 32],
  ring: { at: [0.5, -1.5], r: [14.5, 15], power: 3 },
  tilt: [0, 0],
  rim: [33, 37],
  path: (z) => 0.4 + 1.3 * Math.sin(z * 0.2 + 0.5) + 0.35 * Math.sin(z * 0.55),
  mine: { at: [0.6, -17.2], face: -14.6 },
  yard: { at: [0.6, -10.6], r: 4.6 },
  cabin: { at: [-5.6, -12.2], size: [5.2, 4.4] },
  yards: [{ at: [0.6, -10.6], r: 4.6 }],
  flats: [{ at: [0.6, -10.6], size: [10, 8], blend: 2.2 }, { at: [-5.6, -12.2], size: [6.4, 5.6], blend: 1.8 }, { at: [0.6, -17.8], size: [2.4, 7], blend: 0.6 }],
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
