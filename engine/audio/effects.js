import { biquad, dcBlock } from './filters.js';
import { dynamics, shaper } from './dynamics.js';
import { convolve } from './fft.js';

const dbToGain = (db) => Math.pow(10, db / 20);

const OS_TAPS = (() => {
  const n = 47, k = new Float64Array(n), fc = 0.23;
  let s = 0;
  for (let i = 0; i < n; i++) { const x = i - (n - 1) / 2, h = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x), w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (n - 1)); k[i] = h * w; s += k[i]; }
  for (let i = 0; i < n; i++) k[i] /= s;
  return k;
})();

function fir(x, k) {
  const y = new Float32Array(x.length), h = (k.length - 1) / 2;
  for (let i = 0; i < x.length; i++) { let s = 0; for (let j = 0; j < k.length; j++) { const t = i + j - h; if (t >= 0 && t < x.length) s += x[t] * k[j]; } y[i] = s; }
  return y;
}

export function oversampled(c, f, factor = 4) {
  const up = new Float32Array(c.length * factor);
  for (let i = 0; i < c.length; i++) up[i * factor] = c[i] * factor;
  let y = fir(up, OS_TAPS);
  for (let i = 0; i < y.length; i++) y[i] = f(y[i]);
  y = fir(y, OS_TAPS);
  const out = new Float32Array(c.length);
  for (let i = 0; i < c.length; i++) out[i] = y[i * factor];
  return out;
}

export const fx = {
  gain(chs, { db = 0 } = {}) { const g = dbToGain(db); for (const c of chs) for (let i = 0; i < c.length; i++) c[i] *= g; return chs; },
  eq(chs, { bands = [] } = {}, sr = 48000) {
    for (const c of chs) for (const [type, f, q = 0.707, g = 0] of bands) biquad(type, f, q, g, sr).process(c);
    return chs;
  },
  compressor(chs, opts = {}, sr = 48000, side = null) { dynamics({ ...opts, channels: chs.length }, sr).process(chs, side); return chs; },
  limiter(chs, { ceiling = -1, release = 0.08, lookahead = 0.003 } = {}, sr = 48000) {
    dynamics({ ceiling, attack: lookahead / 3 || 0.0005, release, lookahead, channels: chs.length }, sr).process(chs);
    const cap = dbToGain(ceiling);
    for (const c of chs) for (let i = 0; i < c.length; i++) c[i] = Math.max(-cap, Math.min(cap, c[i]));
    return chs;
  },
  saturate(chs, { curve = 'tanh', drive = 6, bias = 0, mix = 1, oversample = 4 } = {}) {
    const s = shaper(curve, drive, bias), f = (x) => { x = Math.max(-1, Math.min(1, x)); return s(x) * mix + x * (1 - mix); };
    return chs.map((c) => {
      const wet = oversample > 1 ? oversampled(c, f, oversample) : c.map(f), dc = dcBlock(8);
      for (let i = 0; i < c.length; i++) wet[i] = dc(wet[i]);
      return wet;
    });
  },
  delay(chs, { time = 0.25, feedback = 0.35, tone = 6000, mix = 0.3 } = {}, sr = 48000) {
    const d = Math.max(1, Math.round(time * sr)), n = chs[0].length, lines = chs.map(() => new Float32Array(d)), lps = chs.map(() => biquad('lowpass', tone, 0.707, 0, sr));
    let w = 0;
    for (let i = 0; i < n; i++) {
      const taps = lines.map((l) => l[w]);
      for (let c = 0; c < chs.length; c++) {
        lines[c][w] = chs[c][i] + lps[c](taps[c]) * feedback;
        chs[c][i] += taps[c] * mix;
      }
      w = (w + 1) % d;
    }
    return chs;
  },
  reverb(chs, { ir, wet = 0.3, dry = 1, predelay = 0 } = {}, sr = 48000) {
    if (!ir) throw new Error('reverb needs an ir (channels from dsp.ir.room or a decoded file)');
    const irs = Array.isArray(ir) ? ir : [ir], pd = Math.round(predelay * sr), n = chs[0].length;
    const out = Array.from({ length: Math.max(chs.length, irs.length) }, (_, c) => {
      const src = chs[Math.min(c, chs.length - 1)], h = irs[Math.min(c, irs.length - 1)];
      const y = convolve(src, h, n), o = new Float32Array(n);
      for (let i = 0; i < n; i++) o[i] = src[i] * dry + (i >= pd ? y[i - pd] * wet : 0);
      return o;
    });
    return out;
  },
};

export function processChain(channels, chain = [], sr = 48000, { side } = {}) {
  let chs = channels.map((c) => Float32Array.from(c));
  for (const e of chain) {
    const f = fx[e.type];
    if (!f) throw new Error(`unknown effect "${e.type}": ${Object.keys(fx).join(', ')}`);
    chs = f(chs, e, sr, side) || chs;
  }
  return chs;
}

export function tail(channels, seconds, sr = 48000) {
  return channels.map((c) => { const o = new Float32Array(c.length + Math.round(seconds * sr)); o.set(c); return o; });
}
