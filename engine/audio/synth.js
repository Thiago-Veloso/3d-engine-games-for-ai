// Procedural sound synthesis: pure functions that render sounds into Float32Arrays. No Web Audio needed (they also run
// in Node and workers), deterministic for the same params. Recipes are the sound equivalent of texture recipes.
import { rng as makeRng } from '../../tools/noise.js';
import { COMMON_RECIPES } from './recipes-common.js';

export const SR = 32000; // sample rate of every generated sound (Web Audio resamples to the device rate)
const TAU = Math.PI * 2;

/** RBJ biquad filter as a per-sample function. type 'lowpass' | 'highpass' | 'bandpass' (0 dB peak). f.set(freq, q). */
export function biquad(type, freq, q = 0.707) {
  let b0, b1, b2, a1, a2, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const set = (fr, Q = q) => {
    const w = (TAU * Math.min(Math.max(fr, 10), SR * 0.45)) / SR, cw = Math.cos(w), al = Math.sin(w) / (2 * Q), a0 = 1 + al;
    if (type === 'lowpass') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; }
    else if (type === 'highpass') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; }
    else { b0 = al; b1 = 0; b2 = -al; }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 = (-2 * cw) / a0; a2 = (1 - al) / a0;
  };
  set(freq, q);
  const run = (x) => { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  run.set = set;
  return run;
}

/** Noise sources (per-sample functions) from a seeded rng: white, pink (-3 dB/oct), brown (-6 dB/oct). */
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
/** Smooth random control signal 0..1 changing about `hz` times per second: fn(tSeconds). */
export function slow(r, hz) {
  const k = [];
  return (t) => {
    const x = t * hz, i = Math.floor(x), f = x - i;
    while (k.length <= i + 1) k.push(r());
    const s = (1 - Math.cos(f * Math.PI)) / 2;
    return k[i] * (1 - s) + k[i + 1] * s;
  };
}
/** Makes a seamless loop of n samples from a buffer of n + x samples (equal-power crossfade of the tail into the head). */
export function loopify(buf, n, x) {
  const out = buf.slice(0, n);
  for (let i = 0; i < x; i++) { const u = (i / x) * Math.PI / 2; out[i] = buf[i] * Math.sin(u) + buf[n + i] * Math.cos(u); }
  return out;
}
export function peakOf(chs) { let p = 0; for (const c of chs) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i])); return p; }
export function rmsOf(chs) { let s = 0, n = 0; for (const c of chs) { for (let i = 0; i < c.length; i++) s += c[i] * c[i]; n += c.length; } return Math.sqrt(s / Math.max(1, n)); }
/** Scales all channels together to a peak (0..1) or an RMS level (never above peak 0.95). */
export function normalize(chs, { peak, rms } = {}) {
  const p = peakOf(chs); if (p === 0) return chs;
  let k = peak ? peak / p : rms / rmsOf(chs);
  if (p * k > 0.95) k = 0.95 / p;
  for (const c of chs) for (let i = 0; i < c.length; i++) c[i] *= k;
  return chs;
}
const scale = (buf, peak) => normalize([buf], { peak })[0];
const sec = (s) => Math.round(s * SR);

/** Rising-pitch decaying sine: the "plip" of a small air bubble in water. */
export function bubble(out, i0, f, decay, amp) {
  let ph = 0; const m = sec(decay * 6);
  for (let j = 0; j < m && i0 + j < out.length; j++) {
    const t = j / SR; ph += (TAU * f * (1 + (t / decay) * 0.35)) / SR;
    out[i0 + j] += Math.sin(ph) * amp * Math.exp(-t / decay) * Math.min(1, j / 24);
  }
}
/** Sine tone gliding from f0 to f1 (exponential) with a soft envelope, a little second harmonic and vibrato. */
export function tone(out, i0, dur, f0, f1, amp, vib = 0, vibHz = 6) {
  let ph = 0; const m = sec(dur);
  for (let j = 0; j < m && i0 + j < out.length; j++) {
    const u = j / m, f = f0 * Math.pow(f1 / f0, u) * (1 + vib * Math.sin((TAU * vibHz * j) / SR));
    ph += (TAU * f) / SR;
    out[i0 + j] += (Math.sin(ph) + 0.15 * Math.sin(2 * ph)) * amp * Math.pow(Math.sin(Math.PI * u), 0.7);
  }
}
/** Sum of resonant band-pass modes [freq, q, gain] driven by an excitation signal. */
function resonate(exc, modes) {
  const out = new Float32Array(exc.length), fs = modes.map(([f, q, g]) => [biquad('bandpass', f, q), g]);
  for (let i = 0; i < exc.length; i++) { let y = 0; for (const [fl, g] of fs) y += fl(exc[i]) * g; out[i] = y; }
  return out;
}
function mixInto(out, src, at = 0, gain = 1) { for (let i = 0; i < src.length && at + i < out.length; i++) out[at + i] += src[i] * gain; }

// ---------- recipes: render(p, r, ch) returns one channel (Float32Array); loop recipes return a seamless loop ----------

function lakeLapping(p, r) {
  const n = sec(p.seconds), x = sec(0.5), N = n + x, out = new Float32Array(N);
  const br = brown(r), lp = biquad('lowpass', 320, 0.7), mod = slow(r, 0.35);
  for (let i = 0; i < N; i++) out[i] = lp(br()) * (0.35 + 0.4 * mod(i / SR)) * p.bed;
  for (let t = r.range(0, 0.4); t < N / SR; t += r.range(0.45, 1.3) / Math.max(0.2, p.activity)) {
    const dur = r.range(0.35, 0.9), amp = r.range(0.45, 1), f0 = r.range(700, 1100), f1 = r.range(260, 420);
    const src = pink(r), bp = biquad('bandpass', f0, 1.1), i0 = sec(t), m = sec(dur);
    for (let j = 0; j < m && i0 + j < N; j++) {
      const u = j / m, env = u < 0.22 ? Math.sin((u / 0.22) * Math.PI / 2) ** 2 : Math.exp(-(u - 0.22) * 5.5);
      if ((j & 31) === 0) bp.set(f0 + (f1 - f0) * Math.sqrt(u), 1.1);
      out[i0 + j] += bp(src()) * env * amp * 2.2;
    }
    const nb = r.int(0, 3);
    for (let b = 0; b < nb; b++) bubble(out, sec(t + dur * r.range(0.1, 0.5)), r.range(500, 1400), r.range(0.012, 0.035), r.range(0.04, 0.12) * amp * p.bubbles);
  }
  return loopify(out, n, x);
}

function windTrees(p, r) {
  const n = sec(p.seconds), x = sec(1), N = n + x, out = new Float32Array(N);
  const gust = slow(r, 0.12 * p.gusts), gust2 = slow(r, 0.45), flutter = slow(r, 7);
  const body = pink(r), bp = biquad('bandpass', 300, 0.8), hi = white(r), hp = biquad('highpass', 2200, 0.7), lp = biquad('lowpass', 7500, 0.7);
  let g = 0, fl = 0;
  for (let i = 0; i < N; i++) {
    if ((i & 63) === 0) {
      const t = i / SR;
      g = 0.2 + 0.8 * Math.pow(gust(t) * 0.7 + gust2(t) * 0.3, 1.6);
      bp.set(170 + 420 * g, 0.8);
      fl = 0.55 + 0.45 * flutter(t);
    }
    out[i] = bp(body()) * g * 1.6 + lp(hp(hi())) * Math.pow(g, 1.8) * fl * 0.5 * p.leaves;
  }
  return loopify(out, n, x);
}

function birds(p, r) {
  const n = sec(p.seconds), out = new Float32Array(n);
  for (let t = r.range(0.3, 1.5); t < p.seconds - 1.6; t += r.range(1.2, 4.5) / Math.max(0.1, p.density)) {
    const amp = r.range(0.3, 1), kind = r.int(0, 2);
    let at = t;
    if (kind === 0) { // chirps
      for (let k = r.int(3, 6), f = r.range(4200, 5200); k > 0; k--) { const d = r.range(0.05, 0.09); tone(out, sec(at), d, f, f * r.range(0.62, 0.72), amp); at += d + r.range(0.07, 0.12); }
    } else if (kind === 1) { // trill
      const f = r.range(3500, 4200), rate = r.range(22, 30), d = r.range(0.5, 0.9);
      for (let u = 0; u < d; u += 1 / rate) tone(out, sec(at + u), 0.8 / rate, f * (1 - 0.08 * u), f * (1 - 0.08 * u) * 0.94, amp * (0.6 + 0.4 * Math.sin((Math.PI * u) / d)));
    } else { // two-note whistle
      const f = r.range(2700, 3100);
      tone(out, sec(at), 0.28, f, f * 0.97, amp, 0.006); tone(out, sec(at + 0.34), 0.32, f * 0.81, f * 0.79, amp * 0.9, 0.006);
    }
  }
  return out;
}

/** Latch click: a short noise tick through two metal resonances. */
function click(r, amp) {
  const exc = new Float32Array(sec(0.05)), w = white(r), m = sec(0.004);
  for (let i = 0; i < m; i++) exc[i] = w() * (1 - i / m);
  return scale(resonate(exc, [[2400, 3, 1], [1800 * r.range(0.95, 1.05), 30, 0.8], [4100, 20, 0.4]]), amp);
}
/** Hinge creak: stick-slip pulses (rate follows `rate(u)`, u = 0..1) through wood and metal resonances. */
function creak(p, r, dur, rate) {
  const n = sec(dur + 0.25), exc = new Float32Array(n), scr = white(r), scrF = biquad('bandpass', 1400 * p.pitch, 2), m = sec(dur);
  let next = 0;
  for (let i = 0; i < m; i++) {
    const t = i / SR, u = i / m, env = Math.min(1, u / 0.08) * Math.min(1, (1 - u) / 0.25);
    if (t >= next) { exc[i] = env * r.range(0.5, 1); next = t + (1 / rate(u)) * r.range(0.82, 1.18); }
    exc[i] += scrF(scr()) * env * 0.05;
  }
  const k = p.pitch;
  return scale(resonate(exc, [[520 * k * r.range(0.95, 1.05), 14, 1], [1150 * k, 18, 0.7], [1900 * k, 22, 0.5], [2950 * k, 25, 0.35]]), 0.8);
}
function doorOpen(p, r) {
  const out = new Float32Array(sec(p.seconds + 0.45));
  mixInto(out, click(r, 0.45), 0);
  mixInto(out, creak(p, r, p.seconds, (u) => 40 + 140 * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.1)), 1.5)), sec(0.12));
  return out;
}
function doorClose(p, r) {
  const out = new Float32Array(sec(p.seconds + 0.5)), cr = p.seconds - 0.25;
  mixInto(out, creak(p, r, cr, (u) => 150 - 100 * u), 0, 0.7);
  // thump of the door hitting the frame: two low modes and a dull noise burst
  const th = new Float32Array(sec(0.4)), w = white(r), lp = biquad('lowpass', 400, 0.7);
  for (let i = 0; i < th.length; i++) { const t = i / SR; th[i] = (Math.sin(TAU * 92 * t) + 0.6 * Math.sin(TAU * 141 * t)) * Math.exp(-t / 0.1) + lp(w()) * 3 * Math.exp(-t / 0.025); }
  mixInto(out, scale(th, 0.9), sec(cr + 0.05));
  mixInto(out, click(r, 0.5), sec(cr + 0.08));
  return out;
}

function stepWood(p, r) {
  const exc = new Float32Array(sec(0.35)), w = white(r), toe = sec(r.range(0.05, 0.08));
  for (const [at, a] of [[0, 1], [toe, r.range(0.4, 0.65)]]) for (let i = 0; i < sec(0.004); i++) exc[at + i] += w() * a * (1 - i / sec(0.004));
  const k = 1 + r.range(-0.07, 0.07) + (p.pitch - 1);
  const out = resonate(exc, [[165 * k, 20, 1], [380 * k, 18, 0.8], [810 * k, 14, 0.5], [1500 * k, 8, 0.3], [3200 * k, 2, 0.12]]);
  const hp = biquad('highpass', 1500, 0.7); // shoe scuff on the boards
  for (let i = 0; i < sec(0.06); i++) out[i] += hp(w()) * 0.004 * Math.exp(-i / sec(0.02));
  return out;
}
function stepGrass(p, r) {
  const out = new Float32Array(sec(0.32)), w = white(r), toe = r.range(0.07, 0.1);
  for (const [c0, cd, a, count] of [[0, 0.09, 1, 40], [toe, 0.12, 0.7, 35]]) {
    for (let g = 0; g < count; g++) {
      const at = sec(c0 + Math.abs(r.gauss()) * cd * 0.4), len = sec(r.range(0.0015, 0.005)), amp = r.range(0.2, 1) * a;
      for (let i = 0; i < len && at + i < out.length; i++) out[at + i] += w() * amp * Math.sin((Math.PI * i) / len);
    }
  }
  const hp = biquad('highpass', 1800 * p.pitch, 0.7), lp = biquad('lowpass', 7000, 0.7);
  for (let i = 0; i < out.length; i++) out[i] = lp(hp(out[i]));
  const thud = biquad('lowpass', 180, 0.7);
  for (let i = 0; i < sec(0.06); i++) out[i] += thud(w()) * 0.5 * Math.exp(-i / sec(0.02));
  return out;
}

/**
 * Built-in sound recipes. loop: plays continuously and is seamless; level: normalization target; defaults: params.
 * Every recipe also takes `seed` and `variant` (another take of the same sound) and `stereo` (two decorrelated channels).
 */
export const RECIPES = {
  'lake-lapping': { loop: true, level: { rms: 0.12 }, defaults: { seconds: 12, activity: 1, bed: 1, bubbles: 1 }, render: lakeLapping },
  'wind-trees': { loop: true, level: { rms: 0.1 }, defaults: { seconds: 16, gusts: 1, leaves: 1 }, render: windTrees },
  birds: { loop: true, level: { peak: 0.5 }, defaults: { seconds: 20, density: 1 }, render: birds },
  'door-creak-open': { level: { peak: 0.8 }, defaults: { seconds: 1.3, pitch: 1 }, render: doorOpen },
  'door-creak-close': { level: { peak: 0.85 }, defaults: { seconds: 0.85, pitch: 1 }, render: doorClose },
  'step-wood': { level: { peak: 0.7 }, defaults: { pitch: 1 }, render: stepWood },
  'step-grass': { level: { peak: 0.55 }, defaults: { pitch: 1 }, render: stepGrass },
  ...COMMON_RECIPES,
};

/** DSP helpers handed to custom recipes as their third argument. */
export const dsp = { SR, biquad, white, pink, brown, slow, loopify, bubble, tone, sec };

/** Renders a recipe: { channels: Float32Array[], loop, sampleRate, seconds, ms }. */
export function renderRecipe(recipe, params = {}) {
  const t0 = performance.now(), p = { seed: 1, variant: 0, stereo: false, ...recipe.defaults, ...params };
  const channels = [];
  for (let c = 0; c < (p.stereo ? 2 : 1); c++) {
    if (c === 1 && recipe.loop) { // a loop's second channel is the same loop half a cycle later: decorrelated and free
      const a = channels[0], h = a.length >> 1, b = new Float32Array(a.length);
      b.set(a.subarray(h)); b.set(a.subarray(0, h), a.length - h); channels.push(b); continue;
    }
    const out = recipe.render(p, makeRng(`${p.seed}:${p.variant}:${c}`), dsp);
    channels.push(out instanceof Float32Array ? out : Float32Array.from(out));
  }
  normalize(channels, recipe.level || { peak: 0.8 });
  return { channels, loop: !!recipe.loop, sampleRate: SR, seconds: channels[0].length / SR, ms: +(performance.now() - t0).toFixed(1) };
}
