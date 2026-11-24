import { events } from './generators.js';

const pick = (r, v) => (Array.isArray(v) ? v[0] + (v[1] - v[0]) * r() : typeof v === 'function' ? v(r) : v);

export function grainWindow(kind, u, sharp = 0.1) {
  if (kind === 'hann') return 0.5 - 0.5 * Math.cos(2 * Math.PI * u);
  if (kind === 'tukey') { const a = sharp; return u < a / 2 ? 0.5 - 0.5 * Math.cos((2 * Math.PI * u) / a) : u > 1 - a / 2 ? 0.5 - 0.5 * Math.cos((2 * Math.PI * (1 - u)) / a) : 1; }
  if (kind === 'perc') { const a = Math.max(1e-3, sharp); return u < a ? u / a : Math.exp(-6 * (u - a) / (1 - a)); }
  if (kind === 'gauss') return Math.exp(-0.5 * ((u - 0.5) / 0.15) ** 2);
  return 1;
}

export function grains(out, r, { at = 0, seconds, times, density = 50, rateAt, length = 0.05, source, position = [0, 1], pitch = 1, gain = 1, gainAt, window = 'hann', sharp = 0.1, pan = 0, sr = 48000, filter } = {}) {
  const outs = Array.isArray(out) ? out : [out];
  const n = outs[0].length;
  const ts = times || events(r, { at, seconds: seconds ?? n / sr - at, rate: density, rateAt });
  for (let gi = 0; gi < ts.length; gi++) {
    const t = ts[gi], len = Math.max(8, Math.round(pick(r, length) * sr)), i0 = Math.round(t * sr);
    if (i0 >= n) continue;
    let g = pick(r, gain) * (gainAt ? gainAt(t) : 1);
    if (!g) continue;
    let body;
    if (typeof source === 'function') body = source(len, r, gi, t);
    else if (source) {
      const rate = pick(r, pitch), start = pick(r, position) * Math.max(0, source.length - len * rate - 2);
      body = new Float32Array(len);
      for (let j = 0; j < len; j++) { const x = start + j * rate, k = Math.floor(x), u = x - k; body[j] = (source[k] || 0) + ((source[k + 1] || 0) - (source[k] || 0)) * u; }
    } else { body = new Float32Array(len); for (let j = 0; j < len; j++) body[j] = r() * 2 - 1; }
    if (filter) body = filter(body, r, gi, t) || body;
    const p = Math.max(-1, Math.min(1, pick(r, pan))), ang = ((p + 1) * Math.PI) / 4;
    const gl = outs.length === 2 ? Math.cos(ang) : 1, gr = outs.length === 2 ? Math.sin(ang) : 1;
    const m = body.length;
    for (let j = 0; j < m && i0 + j < n; j++) {
      if (i0 + j < 0) continue;
      const w = window === 'none' ? 1 : grainWindow(window, j / m, sharp), v = body[j] * w * g;
      outs[0][i0 + j] += v * gl;
      if (outs.length === 2) outs[1][i0 + j] += v * gr;
    }
  }
  return out;
}
