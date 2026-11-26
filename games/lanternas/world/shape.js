export const island = { rx: 82, rz: 72, south: 58, north: -38, peak: 27, shore: 1, grid: 200, cell: 1 };

const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

function catmull(points, step) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
    const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(points[points.length - 1].slice());
  return out;
}

export function trailPoints(route, sway = 5) {
  const d = route.lighthouse.door;
  const stops = [route.start.position, ...route.lanterns.map((l) => l.position), [d[0], 0, d[2] + 3.5]];
  const pts = [];
  for (let i = 0; i < stops.length; i++) {
    const a = stops[i];
    pts.push([a[0], a[2]]);
    if (i === stops.length - 1) break;
    const b = stops[i + 1], dx = b[0] - a[0], dz = b[2] - a[2], len = Math.hypot(dx, dz), nx = -dz / len, nz = dx / len;
    const side = i % 2 ? 1 : -1;
    for (const [t, s] of [[0.33, sway], [0.66, -sway]]) pts.push([a[0] + dx * t + nx * s * side, a[2] + dz * t + nz * s * side]);
  }
  return catmull(pts, 1);
}

export const coast = (noise) => (x, z) => {
  const a = Math.atan2(z / island.rz, x / island.rx);
  const wob = noise.fbm2(Math.cos(a) * 1.8 + 7, Math.sin(a) * 1.8 + 7, { octaves: 3, seed: 11 }) * 0.09;
  return Math.hypot(x / island.rx, z / island.rz) / (1 + wob);
};

export function makeShape(noise, route) {
  const I = island;
  const coastQ = coast(noise);
  const lh = route.lighthouse.position;
  const base = (x, z) => {
    const q = coastQ(x, z);
    const t = Math.max(0, Math.min(1, (I.south - z) / (I.south - I.north)));
    const plateau = sstep(14, 9, Math.hypot(x - lh[0], z - lh[2]));
    const roll = noise.fbm2(x / 24, z / 24, { octaves: 3, seed: 3 }) * 2.2 * sstep(0.97, 0.75, q) * (1 - plateau) * sstep(0, 0.15, t);
    const knobs = Math.max(0, noise.fbm2(x / 11 + 40, z / 11, { octaves: 2, seed: 5 }) - 0.25) * 5 * sstep(0.9, 0.7, q) * (1 - plateau);
    const land = I.shore + I.peak * Math.pow(t, 1.5) + roll + knobs;
    return land * sstep(1.0, 0.8, q) - 7 * sstep(0.98, 1.14, q) - 18 * sstep(1.12, 1.3, q);
  };
  const trail = trailPoints(route);
  const raw = trail.map(([x, z]) => base(x, z));
  const level = raw.map((_, i) => {
    let s = 0, n = 0;
    for (let k = -8; k <= 8; k++) { const j = Math.max(0, Math.min(raw.length - 1, i + k)); s += raw[j]; n++; }
    return s / n;
  });
  const nearest = (x, z) => {
    let best = Infinity, hb = 0;
    for (let i = 0; i < trail.length - 1; i++) {
      const [ax, az] = trail[i], [bx, bz] = trail[i + 1], ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
      const d = (x - ax - ex * t) ** 2 + (z - az - ez * t) ** 2;
      if (d < best) { best = d; hb = lerp(level[i], level[i + 1], t); }
    }
    return [Math.sqrt(best), hb];
  };
  const pads = route.lanterns.map((l) => [l.position[0], l.position[2], 2.6, nearest(l.position[0], l.position[2])[1]]);
  const N = I.grid / I.cell + 1, half = I.grid / 2;
  const heights = new Float32Array(N * N), dist = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -half + i * I.cell, z = -half + j * I.cell;
    let h = base(x, z);
    const [d, hp] = nearest(x, z);
    h = lerp(hp, h, sstep(2.2, 6, d));
    for (const [px, pz, r, hp2] of pads) h = lerp(hp2, h, sstep(r, r + 2.5, Math.hypot(x - px, z - pz)));
    const dl = Math.hypot(x - lh[0], z - lh[2]);
    h = lerp(I.shore + I.peak, h, sstep(9, 12, dl));
    heights[j * N + i] = h; dist[j * N + i] = d;
  }
  return { heights, dist, trail, level, height: sampler(heights), trailDistance: sampler(dist), coastQ };
}

export function sampler(arr) {
  const N = island.grid / island.cell + 1, half = island.grid / 2;
  return (x, z) => {
    const fx = Math.max(0, Math.min(N - 1.001, (x + half) / island.cell)), fz = Math.max(0, Math.min(N - 1.001, (z + half) / island.cell));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * N + i;
    return lerp(lerp(arr[k], arr[k + 1], u), lerp(arr[k + N], arr[k + N + 1], u), v);
  };
}
