import { biquad } from './filters.js';
import { rng as makeRng } from '../../tools/noise.js';

export const BANDS = [125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const C = 343;

function perBand(v, fallback) {
  if (v === undefined) return BANDS.map(() => fallback);
  if (typeof v === 'number') return BANDS.map(() => v);
  if (typeof v === 'function') return BANDS.map(v);
  const keys = Object.keys(v).map(Number).sort((a, b) => a - b);
  return BANDS.map((f) => {
    if (f <= keys[0]) return v[keys[0]];
    if (f >= keys[keys.length - 1]) return v[keys[keys.length - 1]];
    for (let i = 1; i < keys.length; i++) if (f <= keys[i]) { const u = Math.log(f / keys[i - 1]) / Math.log(keys[i] / keys[i - 1]); return v[keys[i - 1]] + (v[keys[i]] - v[keys[i - 1]]) * u; }
    return fallback;
  });
}

export function eyring(size, absorption, { air = true } = {}) {
  const [w, h, d] = size, V = w * h * d, S = 2 * (w * h + w * d + h * d), a = perBand(absorption, 0.2);
  const m = [0, 0, 0, 0.0009, 0.0024, 0.0064, 0.021, 0.07];
  const out = {};
  BANDS.forEach((f, i) => { out[f] = +((0.161 * V) / (-S * Math.log(1 - Math.min(0.99, a[i])) + (air ? 4 * m[i] * V : 0))).toFixed(3); });
  return out;
}

function tap(buf, at, g, lpState) {
  const i = Math.floor(at), u = at - i;
  for (let k = -3; k <= 4; k++) {
    const x = k - u, s = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x), w = 0.5 + 0.5 * Math.cos((Math.PI * x) / 4.5);
    if (i + k >= 0 && i + k < buf.length) buf[i + k] += g * s * w;
  }
}

export function tail({ rt60 = 1.2, seconds, sr = 48000, channels = 2, seed = 1, from = 0, fadeIn = 0.01, density = 1, level = 1 } = {}) {
  const r = makeRng(`tail:${seed}`), T = perBand(rt60, 1);
  const len = Math.round((seconds ?? Math.max(...T) * 1.1 + from) * sr);
  return Array.from({ length: channels }, (_, c) => {
    const out = new Float32Array(len);
    BANDS.forEach((f, b) => {
      if (f > sr * 0.45) return;
      const bp = b === BANDS.length - 1 ? biquad('highpass', f / 1.41, 0.7, 0, sr) : biquad('bandpass', f, 1.41, 0, sr), pink = Math.sqrt(1000 / f);
      const k = 6.907755 / Math.max(0.01, T[b]), start = Math.round(from * sr);
      for (let i = start; i < len; i++) {
        const t = (i - start) / sr, n = density >= 1 ? r() * 2 - 1 : r() < density ? (r() * 2 - 1) / Math.sqrt(density) : 0;
        const fade = fadeIn > 0 ? Math.min(1, t / fadeIn) : 1;
        out[i] += bp(n * Math.exp(-k * t) * fade) * level * 1.2 * pink;
      }
    });
    return out;
  });
}

export function room({ size = [5, 2.7, 4], absorption = 0.2, rt60, source = [1.5, 1.2, 1.5], listener = [3.2, 1.6, 2.6], order = 4, sr = 48000, seconds, seed = 1, earsDistance = 0.18, scatter = 0.25 } = {}) {
  const T = rt60 ?? eyring(size, absorption), Tb = perBand(T, 1), a = perBand(absorption, 0.2);
  const len = Math.round((seconds ?? Math.max(...Tb) * 1.1 + 0.05) * sr);
  const early = [new Float32Array(len), new Float32Array(len)];
  const refl = Math.sqrt(1 - a[3]), r = makeRng(`room:${seed}`);
  const [W, H, D] = size, V = W * H * D, mix = Math.min(0.12, Math.max(0.02, Math.sqrt(V) / 1000));
  const ears = [[-earsDistance / 2, 0], [earsDistance / 2, 0]];
  for (let i = -order; i <= order; i++) for (let j = -order; j <= order; j++) for (let k = -order; k <= order; k++) {
    const n = Math.abs(i) + Math.abs(j) + Math.abs(k);
    if (n > order) continue;
    const img = [i % 2 ? (i + 1) * W - source[0] : i * W + source[0], j % 2 ? (j + 1) * H - source[1] : j * H + source[1], k % 2 ? (k + 1) * D - source[2] : k * D + source[2]];
    const g = Math.pow(refl, n) * (n ? 1 - scatter * r() : 1);
    for (let e = 0; e < 2; e++) {
      const ex = listener[0] + ears[e][0], dx = img[0] - ex, dy = img[1] - listener[1], dz = img[2] - listener[2], dist = Math.max(0.3, Math.hypot(dx, dy, dz));
      const lateral = dx / dist, shadow = 0.5 + 0.5 * (e === 0 ? -lateral : lateral);
      const t = (dist / C) * sr;
      if (t < len) tap(early[e], t, (g / dist) * (0.55 + 0.45 * shadow));
    }
  }
  const late = tail({ rt60: T, sr, channels: 2, seed, from: mix * 0.5, fadeIn: mix, seconds: len / sr });
  const win = Math.round(0.006 * sr), at = Math.round(mix * sr);
  const rms = (b, a0) => { let s = 0; for (let i = Math.max(0, a0); i < a0 + win && i < b.length; i++) s += b[i] * b[i]; return Math.sqrt(s / win); };
  let eL = 0, lL = 0;
  for (let q = 0; q < 6; q++) { eL += rms(early[0], at - q * win) + rms(early[1], at - q * win); lL += rms(late[0], at + win) + rms(late[1], at + win); }
  const g = lL > 0 ? (eL / lL) * 0.9 : 1;
  return early.map((e, c) => {
    const o = new Float32Array(len);
    for (let i = 0; i < len; i++) o[i] = e[i] + (i >= at ? late[c][i] * g : late[c][i] * g * (i / at) * (i / at));
    return o;
  });
}

export function taps(list, { sr = 48000, seconds } = {}) {
  const len = Math.round((seconds ?? Math.max(...list.map((t) => t.delay)) + 0.1) * sr), out = [new Float32Array(len), new Float32Array(len)];
  for (const t of list) {
    const p = Math.max(-1, Math.min(1, t.pan ?? 0)), a = ((p + 1) * Math.PI) / 4, gl = Math.cos(a), gr = Math.sin(a);
    const lp = t.lowpass ? biquad('lowpass', t.lowpass, 0.707, 0, sr) : null, pulse = new Float32Array(Math.round(0.01 * sr));
    tap(pulse, 4, t.gain ?? 1);
    const at = Math.round(t.delay * sr) - 4;
    for (let i = 0; i < pulse.length; i++) { const y = lp ? lp(pulse[i]) : pulse[i]; if (at + i >= 0 && at + i < len) { out[0][at + i] += y * gl; out[1][at + i] += y * gr; } }
  }
  return out;
}
