// Sandbox sound recipes, written with the engine's DSP helpers (passed as `dsp`; engine/audio/synth.js). Each recipe:
// { loop, level, defaults, render(params, rng, dsp) => Float32Array }. Exported so the audio worker can import them.

/** Gusting wind: band-passed pink noise whose centre and level follow slow random gusts. Seamless loop. */
export const wind = { loop: true, level: { rms: 0.1 }, defaults: { seconds: 12, gusts: 1 }, render(p, r, d) {
  const n = d.sec(p.seconds), x = d.sec(1), out = new Float32Array(n + x);
  const gust = d.slow(r, 0.12 * p.gusts), body = d.pink(r), bp = d.biquad('bandpass', 300, 0.8);
  let g = 0;
  for (let i = 0; i < out.length; i++) {
    if ((i & 63) === 0) { g = 0.2 + 0.8 * Math.pow(gust(i / d.SR), 1.6); bp.set(170 + 420 * g, 0.8); }
    out[i] = bp(body()) * g * 1.6;
  }
  return d.loopify(out, n, x);
} };

/** Small water movement: low brown-noise bed plus occasional bubbles. Seamless loop. */
export const water = { loop: true, level: { rms: 0.12 }, defaults: { seconds: 8 }, render(p, r, d) {
  const n = d.sec(p.seconds), x = d.sec(0.5), out = new Float32Array(n + x), br = d.brown(r), lp = d.biquad('lowpass', 320, 0.7), mod = d.slow(r, 0.35);
  for (let i = 0; i < out.length; i++) out[i] = lp(br()) * (0.35 + 0.4 * mod(i / d.SR));
  for (let t = 0.2; t < p.seconds; t += r.range(0.3, 0.9)) d.bubble(out, d.sec(t), r.range(500, 1400), r.range(0.012, 0.035), r.range(0.05, 0.15));
  return d.loopify(out, n, x);
} };

/** Knock on wood: a noise tick through a few resonant modes. */
export const knock = { level: { peak: 0.8 }, defaults: { pitch: 1 }, render(p, r, d) {
  const exc = new Float32Array(d.sec(0.35)), w = d.white(r), m = d.sec(0.004);
  for (let i = 0; i < m; i++) exc[i] = w() * (1 - i / m);
  const k = p.pitch;
  return d.resonate(exc, [[165 * k, 20, 1], [380 * k, 18, 0.8], [810 * k, 14, 0.5], [1500 * k, 8, 0.3]]);
} };
