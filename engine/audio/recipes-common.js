// General-purpose sound recipes for any game: impacts, pickups, UI, fire, rain, water, footsteps on several surfaces.
// Each render(p, rng, dsp) returns a Float32Array at dsp.SR. Every recipe takes `pitch` and a `seed`/`variant` for variety.
// They only use the dsp helpers passed in, so they run in workers and in Node.

const len = (dsp, s) => Math.round(s * dsp.SR);
const env = (t, a, d) => (t < a ? t / a : Math.exp(-(t - a) / d));

/** Short resonant knock: wood (low, warm) or stone/metal (bright). hardness 0..1, body: low thump amount. */
function impact(p, r, dsp, { f = 520, q = 6, dec = 0.09, thump = 0.6, thumpF = 110, click = 0.7 }) {
  const n = len(dsp, p.seconds), out = new Float32Array(n), w = dsp.white(r);
  const bp = dsp.biquad('bandpass', f * p.pitch, q), bp2 = dsp.biquad('bandpass', f * 1.9 * p.pitch, q * 0.8), lp = dsp.biquad('lowpass', 4000);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / dsp.SR, x = w();
    const ring = (bp(x) * 6 + bp2(x) * 3) * env(t, 0.001, dec * p.hardness + 0.02);
    const cl = lp(x) * env(t, 0.0003, 0.006) * click;
    ph += (2 * Math.PI * thumpF * p.pitch * (1 - t * 2)) / dsp.SR;
    const th = Math.sin(ph) * env(t, 0.002, 0.05) * thump;
    out[i] = ring + cl + th;
  }
  return out;
}

function footstep(p, r, dsp, { lowF, highF, grit, dur, crunch = 0 }) {
  const n = len(dsp, dur), out = new Float32Array(n), w = dsp.white(r), bp = dsp.biquad('bandpass', lowF * p.pitch, 1.2), hp = dsp.biquad('highpass', highF * p.pitch);
  const grains = Math.floor(grit * (6 + r() * 6));
  for (let i = 0; i < n; i++) { const t = i / dsp.SR; out[i] = bp(w()) * 3 * env(t, 0.004, dur * 0.25); }
  for (let g = 0; g < grains; g++) {
    const at = Math.floor(r() * n * 0.6), m = len(dsp, 0.004 + r() * 0.01), a = 0.3 + r() * 0.6;
    for (let j = 0; j < m && at + j < n; j++) out[at + j] += hp(w()) * a * Math.exp(-j / (m * 0.3));
  }
  if (crunch) for (let i = 0; i < n; i++) { const t = i / dsp.SR; out[i] += hp(w()) * crunch * (0.5 + 0.5 * Math.sin(t * 900)) * env(t, 0.01, dur * 0.35); }
  return out;
}

export const COMMON_RECIPES = {
  'hit-wood': { level: { peak: 0.85 }, defaults: { seconds: 0.35, pitch: 1, hardness: 0.6 }, render: (p, r, d) => impact(p, r, d, { f: 480, q: 5, dec: 0.12, thump: 0.8, thumpF: 95 }) },
  'hit-stone': { level: { peak: 0.8 }, defaults: { seconds: 0.25, pitch: 1, hardness: 0.4 }, render: (p, r, d) => impact(p, r, d, { f: 1900, q: 9, dec: 0.05, thump: 0.25, thumpF: 160, click: 1 }) },
  'hit-metal': { level: { peak: 0.75 }, defaults: { seconds: 0.9, pitch: 1, hardness: 1 }, render: (p, r, d) => impact(p, r, d, { f: 2600, q: 40, dec: 0.5, thump: 0.1, thumpF: 200, click: 0.6 }) },
  thud: { level: { peak: 0.9 }, defaults: { seconds: 0.8, pitch: 1, weight: 1 }, render(p, r, d) {
    const n = len(d, p.seconds), out = new Float32Array(n), b = d.brown(r), lp = d.biquad('lowpass', 220 * p.pitch); let ph = 0;
    for (let i = 0; i < n; i++) { const t = i / d.SR; ph += (2 * Math.PI * 48 * p.pitch) / d.SR; out[i] = (lp(b()) * 2 + Math.sin(ph) * 0.8) * env(t, 0.004, 0.12 * p.weight); }
    return out; } },
  whoosh: { level: { peak: 0.6 }, defaults: { seconds: 0.35, pitch: 1 }, render(p, r, d) {
    const n = len(d, p.seconds), out = new Float32Array(n), w = d.pink(r), bp = d.biquad('bandpass', 400, 1.5);
    for (let i = 0; i < n; i++) { const u = i / n; bp.set((300 + 2200 * Math.sin(Math.PI * u)) * p.pitch, 1.5); out[i] = bp(w()) * Math.sin(Math.PI * u) ** 2 * 4; }
    return out; } },
  pickup: { level: { peak: 0.6 }, defaults: { seconds: 0.25, pitch: 1 }, render(p, r, d) {
    const out = new Float32Array(len(d, p.seconds)); d.tone(out, 0, 0.09, 660 * p.pitch, 880 * p.pitch, 0.6); d.tone(out, len(d, 0.07), 0.14, 990 * p.pitch, 1320 * p.pitch, 0.5); return out; } },
  'ui-click': { level: { peak: 0.5 }, defaults: { seconds: 0.05, pitch: 1 }, render(p, r, d) {
    const n = len(d, p.seconds), out = new Float32Array(n), w = d.white(r), bp = d.biquad('bandpass', 3000 * p.pitch, 3);
    for (let i = 0; i < n; i++) out[i] = bp(w()) * 4 * Math.exp(-i / (n * 0.15)); return out; } },
  'ui-confirm': { level: { peak: 0.5 }, defaults: { seconds: 0.3, pitch: 1 }, render(p, r, d) {
    const out = new Float32Array(len(d, p.seconds)); d.tone(out, 0, 0.12, 523 * p.pitch, 523 * p.pitch, 0.5); d.tone(out, len(d, 0.1), 0.18, 784 * p.pitch, 784 * p.pitch, 0.5); return out; } },
  'fire-crackle': { loop: true, level: { rms: 0.1 }, defaults: { seconds: 8, pitch: 1, pops: 1 }, render(p, r, d) {
    const n = len(d, p.seconds) + len(d, 0.5), out = new Float32Array(n), b = d.brown(r), lp = d.biquad('lowpass', 600), w = d.white(r), hp = d.biquad('highpass', 1800 * p.pitch);
    const flick = d.slow(r, 3);
    for (let i = 0; i < n; i++) out[i] = lp(b()) * (0.6 + 0.6 * flick(i / d.SR));
    const pops = Math.floor(p.seconds * 14 * p.pops);
    for (let k = 0; k < pops; k++) { const at = Math.floor(r() * n), m = len(d, 0.002 + r() * 0.012), a = 0.5 + r() * 1.5; for (let j = 0; j < m && at + j < n; j++) out[at + j] += hp(w()) * a * Math.exp(-j / (m * 0.25)); }
    return d.loopify(out, len(d, p.seconds), len(d, 0.5)); } },
  rain: { loop: true, level: { rms: 0.12 }, defaults: { seconds: 10, pitch: 1, intensity: 1 }, render(p, r, d) {
    const n = len(d, p.seconds) + len(d, 0.5), out = new Float32Array(n), w = d.pink(r), hp = d.biquad('highpass', 900), lp = d.biquad('lowpass', 7000);
    for (let i = 0; i < n; i++) out[i] = lp(hp(w())) * 1.5 * p.intensity;
    const drops = Math.floor(p.seconds * 60 * p.intensity);
    for (let k = 0; k < drops; k++) d.bubble(out, Math.floor(r() * n), (2500 + r() * 3000) * p.pitch, 0.002 + r() * 0.003, 0.15 + r() * 0.3);
    return d.loopify(out, len(d, p.seconds), len(d, 0.5)); } },
  splash: { level: { peak: 0.8 }, defaults: { seconds: 0.9, pitch: 1, size: 1 }, render(p, r, d) {
    const n = len(d, p.seconds), out = new Float32Array(n), w = d.white(r), lp = d.biquad('lowpass', 3000 * p.pitch);
    for (let i = 0; i < n; i++) { const t = i / d.SR; out[i] = lp(w()) * env(t, 0.005, 0.12 * p.size) * 2; }
    for (let k = 0; k < 18 * p.size; k++) d.bubble(out, Math.floor(len(d, 0.05) + r() * n * 0.7), (500 + r() * 1500) * p.pitch, 0.006 + r() * 0.01, 0.3 + r() * 0.4);
    return out; } },
  'step-dirt': { level: { peak: 0.55 }, defaults: { pitch: 1 }, render: (p, r, d) => footstep(p, r, d, { lowF: 180, highF: 2500, grit: 1, dur: 0.18 }) },
  'step-stone': { level: { peak: 0.6 }, defaults: { pitch: 1 }, render: (p, r, d) => footstep(p, r, d, { lowF: 320, highF: 4000, grit: 0.4, dur: 0.12 }) },
  'step-snow': { level: { peak: 0.55 }, defaults: { pitch: 1 }, render: (p, r, d) => footstep(p, r, d, { lowF: 220, highF: 3000, grit: 0.6, dur: 0.28, crunch: 0.8 }) },
};
