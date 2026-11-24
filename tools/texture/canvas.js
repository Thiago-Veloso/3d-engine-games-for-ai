// Procedural texture canvas. A recipe fills per-pixel surface data; bake() turns it into GPU-ready maps.
// All noise helpers tile seamlessly when `freq` is an integer.
import { noise2, fbm2, ridged2, worley2, rng } from '../noise.js';

const srgbToLin = (x) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
const linToSrgb = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);

export class TexCanvas {
  constructor(size, seed = 1) {
    this.size = size;
    this.seed = seed;
    this.rng = rng(seed);
    const n = size * size;
    this.height = new Float32Array(n);
    this.albedo = new Float32Array(n * 3).fill(0.5);
    this.rough = new Float32Array(n).fill(0.8);
    this.ao = new Float32Array(n).fill(1);
    this.metal = new Float32Array(n);
    this.alpha = new Float32Array(n).fill(1);
    this.normalStrength = 1;
  }
  /** '#rrggbb' -> linear [r,g,b]. */
  color(hex) { const v = parseInt(hex.replace('#', ''), 16); return [srgbToLin(((v >> 16) & 255) / 255), srgbToLin(((v >> 8) & 255) / 255), srgbToLin((v & 255) / 255)]; }
  mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  /** Piecewise color ramp: stops [[t, '#hex'], ...] sorted by t. */
  ramp(stops, t) {
    const s = stops.map(([p, c]) => [p, typeof c === 'string' ? this.color(c) : c]);
    if (t <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; i++) if (t <= s[i][0]) return this.mix(s[i - 1][1], s[i][1], (t - s[i - 1][0]) / (s[i][0] - s[i - 1][0]));
    return s[s.length - 1][1];
  }
  // tileable noise in u,v (0..1)
  // freq: integer or [fu, fv] (different integers stretch the pattern and still tile)
  noise(u, v, { freq = 4, seed = 0 } = {}) { const [a, b] = fr(freq); return noise2(u * a, v * b, this.seed * 7 + seed, [a, b]); }
  fbm(u, v, { freq = 4, octaves = 5, gain = 0.5, seed = 0 } = {}) { const [a, b] = fr(freq); return fbm2(u * a, v * b, { octaves, gain, seed: this.seed * 7 + seed, period: [a, b] }); }
  ridged(u, v, { freq = 4, octaves = 5, gain = 0.5, seed = 0 } = {}) { const [a, b] = fr(freq); return ridged2(u * a, v * b, { octaves, gain, seed: this.seed * 7 + seed, period: [a, b] }); }
  worley(u, v, { freq = 6, seed = 0, jitter = 1 } = {}) { const [a, b] = fr(freq); return worley2(u * a, v * b, { seed: this.seed * 7 + seed, period: [a, b], jitter }); }
  /** Domain warp: returns displaced [u, v]. */
  warp(u, v, { freq = 3, amount = 0.05, seed = 0 } = {}) { return [u + amount * this.fbm(u, v, { freq, octaves: 3, seed: seed + 11 }), v + amount * this.fbm(u, v, { freq, octaves: 3, seed: seed + 23 })]; }

  /**
   * Runs fn(u, v, x, y) for every pixel. fn returns any of:
   * { color:[r,g,b] linear, height 0..1, rough 0..1, ao 0..1, metal 0..1, alpha 0..1 }.
   */
  each(fn) {
    const S = this.size;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x, o = fn((x + 0.5) / S, (y + 0.5) / S, x, y);
      if (!o) continue;
      if (o.color) { this.albedo[i * 3] = o.color[0]; this.albedo[i * 3 + 1] = o.color[1]; this.albedo[i * 3 + 2] = o.color[2]; }
      if (o.height !== undefined) this.height[i] = o.height;
      if (o.rough !== undefined) this.rough[i] = o.rough;
      if (o.ao !== undefined) this.ao[i] = o.ao;
      if (o.metal !== undefined) this.metal[i] = o.metal;
      if (o.alpha !== undefined) this.alpha[i] = o.alpha;
    }
    return this;
  }
  /** Cavity AO from the height field: crevices get darker. */
  autoAO(strength = 1, radius = 3) {
    const S = this.size, h = this.height, out = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      let sum = 0, cnt = 0;
      for (let dy = -radius; dy <= radius; dy += radius) for (let dx = -radius; dx <= radius; dx += radius) {
        sum += h[((y + dy + S) % S) * S + ((x + dx + S) % S)]; cnt++;
      }
      out[y * S + x] = Math.max(0, Math.min(1, 1 - strength * Math.max(0, sum / cnt - h[y * S + x]) * 4));
    }
    for (let i = 0; i < out.length; i++) this.ao[i] *= out[i];
    return this;
  }

  /** Bakes maps: albedo (sRGB RGBA8, alpha in A), normal (RGBA8), orm (R=ao G=rough B=metal A=height). With CPU mip chains. */
  bake({ mips = true } = {}) {
    const S = this.size, n = S * S, h = this.height, k = this.normalStrength * S / 256;
    const albedo = new Uint8Array(n * 4), normal = new Uint8Array(n * 4), orm = new Uint8Array(n * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const l = h[y * S + ((x - 1 + S) % S)], r = h[y * S + ((x + 1) % S)], u = h[((y - 1 + S) % S) * S + x], d = h[((y + 1) % S) * S + x];
      let nx = (l - r) * k, ny = (u - d) * k, nz = 1; const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
      normal.set([(nx * 0.5 + 0.5) * 255, (ny * 0.5 + 0.5) * 255, (nz * 0.5 + 0.5) * 255, 255], i * 4);
      albedo.set([linToSrgb(clamp01(this.albedo[i * 3])) * 255, linToSrgb(clamp01(this.albedo[i * 3 + 1])) * 255, linToSrgb(clamp01(this.albedo[i * 3 + 2])) * 255, clamp01(this.alpha[i]) * 255], i * 4);
      orm.set([clamp01(this.ao[i]) * 255, clamp01(this.rough[i]) * 255, clamp01(this.metal[i]) * 255, clamp01(h[i]) * 255], i * 4); // a: height (layered materials blend by it)
    }
    return {
      size: S,
      albedo: mips ? mipChain(albedo, S, 'srgb') : [albedo],
      normal: mips ? mipChain(normal, S, 'normal') : [normal],
      orm: mips ? mipChain(orm, S, 'linear') : [orm],
    };
  }
}
const fr = (f) => (Array.isArray(f) ? f : [f, f]);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Box-filtered mip chain. mode: 'srgb' filters in linear space, 'normal' renormalizes, alpha is kept with coverage. */
export function mipChain(data, size, mode) {
  const levels = [data];
  let src = data, s = size;
  const toLin = new Float32Array(256); for (let i = 0; i < 256; i++) toLin[i] = srgbToLin(i / 255);
  while (s > 1) {
    const d = s >> 1, out = new Uint8Array(d * d * 4);
    for (let y = 0; y < d; y++) for (let x = 0; x < d; x++) {
      const idx = [((y * 2) * s + x * 2) * 4, ((y * 2) * s + x * 2 + 1) * 4, ((y * 2 + 1) * s + x * 2) * 4, ((y * 2 + 1) * s + x * 2 + 1) * 4];
      const o = (y * d + x) * 4;
      for (let c = 0; c < 4; c++) {
        if (mode === 'srgb' && c < 3) { let a = 0; for (const k of idx) a += toLin[src[k + c]]; out[o + c] = linToSrgb(a / 4) * 255 + 0.5; }
        else if (mode === 'srgb' && c === 3) { let m = 0; for (const k of idx) m += src[k + 3]; out[o + 3] = Math.min(255, (m / 4) * 1.15); } // keeps foliage from thinning out at distance
        else { let a = 0; for (const k of idx) a += src[k + c]; out[o + c] = a / 4 + 0.5; }
      }
      if (mode === 'normal') {
        let nx = out[o] / 127.5 - 1, ny = out[o + 1] / 127.5 - 1, nz = out[o + 2] / 127.5 - 1; const l = Math.hypot(nx, ny, nz) || 1;
        out[o] = (nx / l * 0.5 + 0.5) * 255; out[o + 1] = (ny / l * 0.5 + 0.5) * 255; out[o + 2] = (nz / l * 0.5 + 0.5) * 255;
      }
    }
    levels.push(out); src = out; s = d;
  }
  return levels;
}
