// Deterministic random numbers and noise. Pure functions, usable in pages, workers and Node.

/** Seeded RNG (mulberry32). rng() -> [0,1). Helpers: range(a,b), int(a,b), pick(arr), sign(). */
export function rng(seed = 1) {
  let s = (hashString(String(seed)) ^ 0x9e3779b9) >>> 0;
  const r = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (a, b) => a + (b - a) * r();
  r.int = (a, b) => Math.floor(a + (b - a + 1) * r());
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.sign = () => (r() < 0.5 ? -1 : 1);
  r.gauss = () => { let u = 0; for (let i = 0; i < 4; i++) u += r(); return (u - 2) / 0.577; };
  return r;
}

export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function hash3(x, y, z, seed) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(seed, 144665)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const mod = (a, n) => ((a % n) + n) % n;

const G2 = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];
/** 2D gradient noise in about [-1,1]. `period` (integer or [px,py], optional) makes it tile. */
export function noise2(x, y, seed = 0, period = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const px = Array.isArray(period) ? period[0] : period, py = Array.isArray(period) ? period[1] : period;
  const g = (ix, iy, dx, dy) => { const gr = G2[hash3(px ? mod(ix, px) : ix, py ? mod(iy, py) : iy, 0, seed) & 7]; return gr[0] * dx + gr[1] * dy; };
  const u = fade(xf), v = fade(yf);
  const a = g(xi, yi, xf, yf), b = g(xi + 1, yi, xf - 1, yf), c = g(xi, yi + 1, xf, yf - 1), d = g(xi + 1, yi + 1, xf - 1, yf - 1);
  return 1.41 * ((a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v);
}

const G3 = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
/** 3D gradient noise in about [-1,1]. */
export function noise3(x, y, z, seed = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const g = (ix, iy, iz, dx, dy, dz) => { const gr = G3[hash3(ix, iy, iz, seed) % 12]; return gr[0] * dx + gr[1] * dy + gr[2] * dz; };
  const u = fade(xf), v = fade(yf), w = fade(zf);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(g(xi, yi, zi, xf, yf, zf), g(xi + 1, yi, zi, xf - 1, yf, zf), u), l(g(xi, yi + 1, zi, xf, yf - 1, zf), g(xi + 1, yi + 1, zi, xf - 1, yf - 1, zf), u), v),
    l(l(g(xi, yi, zi + 1, xf, yf, zf - 1), g(xi + 1, yi, zi + 1, xf - 1, yf, zf - 1), u), l(g(xi, yi + 1, zi + 1, xf, yf - 1, zf - 1), g(xi + 1, yi + 1, zi + 1, xf - 1, yf - 1, zf - 1), u), v),
    w);
}

const scaleP = (p, f) => (!p ? 0 : Array.isArray(p) ? [p[0] * f, p[1] * f] : p * f);

/** Fractal sum of noise2. opts: octaves, lacunarity, gain, period (tiling at base frequency). */
export function fbm2(x, y, { octaves = 5, lacunarity = 2, gain = 0.5, seed = 0, period = 0 } = {}) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x * freq, y * freq, seed + i * 31, scaleP(period, freq));
    norm += amp; amp *= gain; freq *= lacunarity;
  }
  return sum / norm;
}
export function fbm3(x, y, z, { octaves = 5, lacunarity = 2, gain = 0.5, seed = 0 } = {}) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) { sum += amp * noise3(x * freq, y * freq, z * freq, seed + i * 31); norm += amp; amp *= gain; freq *= lacunarity; }
  return sum / norm;
}
/** Ridged fractal noise in [0,1]: sharp crests, good for rock and mountains. */
export function ridged2(x, y, { octaves = 5, lacunarity = 2, gain = 0.5, seed = 0, period = 0 } = {}) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2(x * freq, y * freq, seed + i * 31, scaleP(period, freq)));
    sum += amp * n * n; norm += amp; amp *= gain; freq *= lacunarity;
  }
  return sum / norm;
}
/** Cellular noise. Returns { f1, f2, id } distances to the nearest and second nearest feature points. */
export function worley2(x, y, { seed = 0, period = 0, jitter = 1 } = {}) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const PX = Array.isArray(period) ? period[0] : period, PY = Array.isArray(period) ? period[1] : period;
  let f1 = 9, f2 = 9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j;
    const wx = PX ? mod(cx, PX) : cx, wy = PY ? mod(cy, PY) : cy;
    const h = hash3(wx, wy, 7, seed);
    const px = cx + 0.5 + jitter * (((h & 1023) / 1023) - 0.5), py = cy + 0.5 + jitter * ((((h >>> 10) & 1023) / 1023) - 0.5);
    const d = Math.hypot(px - x, py - y);
    if (d < f1) { f2 = f1; f1 = d; id = h; } else if (d < f2) f2 = d;
  }
  return { f1, f2, id: (id & 0xffff) / 0xffff };
}
