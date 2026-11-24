import { rng as makeRng } from '../../tools/noise.js';
import { biquad, biquadCoefficients, svf, onePole, dcBlock, smoother, filterBank } from './filters.js';
import { osc, wavetable, operator, velvet, dust, events, shapedNoise, spectralSlope } from './generators.js';
import { envelope, adsr, decay, follower } from './envelopes.js';
import { modes, lossFactor, rayleigh, contact, scrape, bounces, modal } from './modal.js';
import { grains, grainWindow } from './granular.js';
import { fft, convolve } from './fft.js';
import { loudness } from './analyze.js';
import { fx, processChain, tail as pad, oversampled } from './effects.js';
import { dynamics, shaper, shaperCurve } from './dynamics.js';
import * as ir from './ir.js';

export { biquad };

export const SR = 48000;
const TAU = Math.PI * 2;

export const white = (r) => () => r() * 2 - 1;
export function pink(r) {
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  return () => {
    const w = r() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    const o = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
    return o * 0.11;
  };
}
export function brown(r) { let y = 0; return () => { y = (y + 0.02 * (r() * 2 - 1)) / 1.02; return y * 3.5; }; }
export function slow(r, hz) {
  const k = [];
  return (t) => {
    const x = t * hz, i = Math.floor(x), f = x - i;
    while (k.length <= i + 1) k.push(r());
    const s = (1 - Math.cos(f * Math.PI)) / 2;
    return k[i] * (1 - s) + k[i + 1] * s;
  };
}
export function loopify(buf, n, x) {
  const out = buf.slice(0, n);
  for (let i = 0; i < x; i++) { const u = (i / x) * Math.PI / 2; out[i] = buf[i] * Math.sin(u) + buf[n + i] * Math.cos(u); }
  return out;
}
export function peakOf(chs) { let p = 0; for (const c of chs) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i])); return p; }
export function rmsOf(chs) { let s = 0, n = 0; for (const c of chs) { for (let i = 0; i < c.length; i++) s += c[i] * c[i]; n += c.length; } return Math.sqrt(s / Math.max(1, n)); }
export function normalize(chs, { peak, rms } = {}) {
  const p = peakOf(chs); if (p === 0) return chs;
  let k = peak ? peak / p : rms / rmsOf(chs);
  if (p * k > 0.95) k = 0.95 / p;
  for (const c of chs) for (let i = 0; i < c.length; i++) c[i] *= k;
  return chs;
}
const sec = (s) => Math.round(s * SR);

export function bubble(out, i0, f, decay, amp) {
  let ph = 0; const m = sec(decay * 6);
  for (let j = 0; j < m && i0 + j < out.length; j++) {
    const t = j / SR; ph += (TAU * f * (1 + (t / decay) * 0.35)) / SR;
    out[i0 + j] += Math.sin(ph) * amp * Math.exp(-t / decay) * Math.min(1, j / 24);
  }
}
export function tone(out, i0, dur, f0, f1, amp, vib = 0, vibHz = 6) {
  let ph = 0; const m = sec(dur);
  for (let j = 0; j < m && i0 + j < out.length; j++) {
    const u = j / m, f = f0 * Math.pow(f1 / f0, u) * (1 + vib * Math.sin((TAU * vibHz * j) / SR));
    ph += (TAU * f) / SR;
    out[i0 + j] += (Math.sin(ph) + 0.15 * Math.sin(2 * ph)) * amp * Math.pow(Math.sin(Math.PI * u), 0.7);
  }
}
export function resonate(exc, modes) {
  const out = new Float32Array(exc.length), fs = modes.map(([f, q, g]) => [biquad('bandpass', f, q), g]);
  for (let i = 0; i < exc.length; i++) { let y = 0; for (const [fl, g] of fs) y += fl(exc[i]) * g; out[i] = y; }
  return out;
}
export function mixInto(out, src, at = 0, gain = 1) { for (let i = 0; i < src.length && at + i < out.length; i++) out[at + i] += src[i] * gain; }

export const dsp = {
  SR, sec, biquad, biquadCoefficients, svf, onePole, dcBlock, smoother, filterBank,
  white, pink, brown, slow, velvet, dust, events, shapedNoise, spectralSlope,
  osc, wavetable, operator, envelope, adsr, decay, follower,
  modes, lossFactor, rayleigh, contact, scrape, bounces, modal, grains, grainWindow,
  fx, chain: processChain, pad, oversampled, dynamics, shaper, shaperCurve, ir,
  fft, convolve, loopify, bubble, tone, resonate, mixInto, normalize, peakOf, rmsOf,
};

export function renderRecipe(recipe, params = {}) {
  const t0 = performance.now(), p = { seed: 1, variant: 0, stereo: false, ...recipe.defaults, ...params };
  const channels = [];
  for (let c = 0; c < (p.stereo ? 2 : 1); c++) {
    if (c === 1 && recipe.loop) {
      const a = channels[0], h = a.length >> 1, b = new Float32Array(a.length);
      b.set(a.subarray(h)); b.set(a.subarray(0, h), a.length - h); channels.push(b); continue;
    }
    const out = recipe.render(p, makeRng(`${p.seed}:${p.variant}:${c}`), dsp);
    if (Array.isArray(out) && out[0] && typeof out[0] !== 'number') { channels.push(...out.map((x) => (x instanceof Float32Array ? x : Float32Array.from(x)))); break; }
    channels.push(out instanceof Float32Array ? out : Float32Array.from(out));
  }
  const level = recipe.level || { peak: 0.8 };
  let leveled = null;
  if (level.lufs !== undefined) {
    const ceilDb = level.ceiling ?? -1, ceil = Math.pow(10, ceilDb / 20), limit = level.limit ?? (recipe.loop ? 0 : 6), release = level.release ?? 0.012;
    const by = level.measure ?? (recipe.loop ? 'integrated' : 'transient'), key = by === 'transient' ? 'transientMax' : by === 'momentary' ? 'momentaryMax' : 'integrated';
    const measure = (chs) => loudness(chs, SR)[key];
    const tp0 = peakOf(channels), fit = ceil / tp0, k0 = Math.pow(10, (level.lufs - measure(channels)) / 20);
    const scaled = (g) => channels.map((c) => c.map((x) => x * g));
    let best = { g: Math.min(k0, fit), chs: scaled(Math.min(k0, fit)), limited: 0 };
    if (k0 > fit && limit > 0) {
      let lo = fit, hi = Math.min(k0 * 4, fit * Math.pow(10, limit / 20));
      for (let it = 0; it < 7; it++) {
        const g = Math.sqrt(lo * hi), chs = fx.limiter(scaled(g), { ceiling: ceilDb, lookahead: 0.0015, release }, SR), m = measure(chs);
        if (m <= level.lufs) { best = { g, chs, limited: 20 * Math.log10(g / fit) }; lo = g; } else hi = g;
      }
    }
    for (let c = 0; c < channels.length; c++) channels[c] = best.chs[c];
    leveled = { lufs: +measure(channels).toFixed(1), measure: by, target: level.lufs, limitedDb: +best.limited.toFixed(1) };
  } else normalize(channels, level);
  return { channels, loop: !!recipe.loop, sampleRate: SR, seconds: channels[0].length / SR, ms: +(performance.now() - t0).toFixed(1), level: leveled };
}
