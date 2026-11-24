// Lake2 water sound recipes (the engine's DSP as `d`): a body going in, swim strokes above and below the surface, the
// underwater room tone, exhaled bubbles, coming up for air. Exported for the audio worker (the loop renders there).
import { swish } from './sounds.js';

/** A body entering the water: an impact slap, a rush of water closing over, a cloud of bubbles. size 0 (sliding in) .. 1 (a jump). */
export const splash = { level: { peak: 0.75 }, defaults: { size: 0.5 }, render(p, r, d) {
  const z = Math.max(0, Math.min(1, p.size)), out = new Float32Array(d.sec(1.6));
  const w = d.white(r), m = d.sec(0.012 + 0.02 * z), exc = new Float32Array(d.sec(0.5));
  for (let i = 0; i < m; i++) exc[i] = w() * (1 - i / m);
  d.mixInto(out, d.resonate(exc, [[r.range(90, 140), 3, 1], [r.range(260, 340), 4, 0.6], [r.range(900, 1300), 3, 0.25 + 0.3 * z]]), 0, 0.4 + 0.6 * z);   // slap
  swish(out, r, d, 0.0, 0.25 + 0.4 * z, 6000, 2500, 0.6, 0.35 + 0.3 * z, 0.004);   // spray
  swish(out, r, d, 0.03, 0.5 + 0.6 * z, 1600, 350, 0.8, 0.55, 0.05);              // the rush of water closing over
  for (let j = 0; j < 20 + 40 * z; j++) d.bubble(out, d.sec(r.range(0.02, 0.6 + 0.6 * z)), r.range(250, 1600), r.range(0.01, 0.05), r.range(0.03, 0.12));
  for (let j = 0; j < 6 + 10 * z; j++) d.bubble(out, d.sec(r.range(0.4, 1.4)), r.range(900, 2400), r.range(0.006, 0.02), r.range(0.02, 0.06));   // drops falling back
  return out;
} };

/** One swim stroke: arms sweeping the water (a slosh, drips, a few bubbles). under: 1 below the surface (a muffled push). idle: treading water. */
export const stroke = { level: { peak: 0.6 }, defaults: { under: 0, idle: 0 }, render(p, r, d) {
  const out = new Float32Array(d.sec(1.1)), g = p.idle ? 0.5 : 1;
  if (p.under) {
    swish(out, r, d, 0, 0.7, 500, 180, 0.7, 0.7 * g, 0.12);
    for (let j = 0; j < 4; j++) d.bubble(out, d.sec(r.range(0.1, 0.6)), r.range(300, 700), r.range(0.02, 0.05), r.range(0.03, 0.08));
    const lp = d.biquad('lowpass', 900, 0.7); for (let i = 0; i < out.length; i++) out[i] = lp(out[i]);
    return out;
  }
  swish(out, r, d, 0, 0.45, r.range(1100, 1500), r.range(450, 600), 0.8, 0.6 * g, 0.08);   // the pull
  swish(out, r, d, 0.32, 0.35, r.range(2400, 3200), 1500, 0.7, 0.3 * g, 0.03);              // hands breaking the surface
  for (let j = 0; j < (p.idle ? 4 : 10); j++) d.bubble(out, d.sec(r.range(0.05, 0.8)), r.range(700, 2200), r.range(0.006, 0.025), r.range(0.03, 0.1));
  return out;
} };

/** The room tone under water: a low pressure rumble, the muffled surface far above, slow distant bubble plips. */
export const underwater = { loop: true, level: { rms: 0.09 }, defaults: { seconds: 12 }, render(p, r, d) {
  const n = d.sec(p.seconds), x = d.sec(1), out = new Float32Array(n + x), br = d.brown(r), pk = d.pink(r);
  const lp = d.biquad('lowpass', 160, 0.7), bp = d.biquad('bandpass', 420, 0.6), mod = d.slow(r, 0.25), mod2 = d.slow(r, 0.6);
  for (let i = 0; i < out.length; i++) { const t = i / d.SR; out[i] = lp(br()) * (0.6 + 0.4 * mod(t)) + bp(pk()) * 0.25 * mod2(t); }
  for (let t = r.range(0.3, 1); t < p.seconds; t += r.range(0.4, 1.8)) d.bubble(out, d.sec(t), r.range(250, 700), r.range(0.02, 0.06), r.range(0.02, 0.06));
  return d.loopify(out, n, x);
} };

/** Breath let out under water: a burble of bubbles rising and shrinking. */
export const bubbles = { level: { peak: 0.55 }, defaults: {}, render(p, r, d) {
  const out = new Float32Array(d.sec(1.4));
  for (let j = 0; j < 46; j++) { const t = r.range(0, 1.0) * r.range(0.4, 1); d.bubble(out, d.sec(t), r.range(220, 520) * (1 + t * 0.8), r.range(0.015, 0.05), r.range(0.05, 0.16) * (1 - t * 0.5)); }
  const lp = d.biquad('lowpass', 1400, 0.7); for (let i = 0; i < out.length; i++) out[i] = lp(out[i]);
  return out;
} };

/** Coming up for air: water streaming off the head and shoulders, drips. */
export const emerge = { level: { peak: 0.6 }, defaults: {}, render(p, r, d) {
  const out = new Float32Array(d.sec(1.3));
  swish(out, r, d, 0, 0.5, 900, 2600, 0.7, 0.5, 0.03);
  swish(out, r, d, 0.08, 0.7, 3400, 2200, 0.8, 0.25, 0.05);
  for (let j = 0; j < 24; j++) d.bubble(out, d.sec(r.range(0.1, 1.2)), r.range(1200, 2800), r.range(0.004, 0.014), r.range(0.02, 0.07));
  return out;
} };
