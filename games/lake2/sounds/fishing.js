// Lake2 fishing sound recipes (the engine's DSP as `d`): the cast, the float landing, nibbles and the bite, the reel's
// ratchet, the line under strain, a hooked fish thrashing, the fish lifted out, the rod picked up, a soft plucked note
// when a goal is met. Exported for the audio worker (the strain loop renders there).
import { swish } from './sounds.js';

/** The cast: the rod whipping through the air, then the line running off the spool. */
export const cast = { level: { peak: 0.6 }, defaults: {}, render(p, r, d) {
  const out = new Float32Array(d.sec(1.0));
  swish(out, r, d, 0, 0.22, 500, 2600, 1.4, 0.8, 0.12);                              // whip
  const w = d.white(r), hp = d.biquad('bandpass', 5200, 1.2);
  for (let i = d.sec(0.15); i < out.length; i++) { const u = (i - d.sec(0.15)) / (out.length - d.sec(0.15)); out[i] += hp(w()) * 0.12 * Math.pow(1 - u, 1.5); }   // line off the spool
  for (let t = 0.18, gap = 0.012; t < 0.95; t += gap, gap *= 1.07) {                  // the spool spinning down
    const exc = new Float32Array(d.sec(0.02)); for (let i = 0; i < 10; i++) exc[i] = w() * (1 - i / 10);
    d.mixInto(out, d.resonate(exc, [[r.range(3800, 4300), 18, 1]]), d.sec(t), 0.05);
  }
  return out;
} };

/** The float landing: a small plop and a ring of droplets. size 0..1 (the float, a lure, a weight). */
export const plop = { level: { peak: 0.6 }, defaults: { size: 0.4 }, render(p, r, d) {
  const out = new Float32Array(d.sec(0.6)), z = p.size;
  d.bubble(out, 0, r.range(700, 900) * (1.2 - z * 0.5), 0.03 + z * 0.03, 0.6);
  swish(out, r, d, 0, 0.12, 4000, 2500, 0.8, 0.25, 0.003);
  for (let j = 0; j < 8; j++) d.bubble(out, d.sec(r.range(0.04, 0.35)), r.range(1400, 3000), r.range(0.004, 0.012), r.range(0.03, 0.09));
  return out;
} };

/** A fish testing the bait: a tiny plip at the float. */
export const nibble = { level: { peak: 0.45 }, defaults: {}, render(p, r, d) {
  const out = new Float32Array(d.sec(0.3));
  d.bubble(out, 0, r.range(1300, 1900), r.range(0.008, 0.016), 0.5);
  d.bubble(out, d.sec(r.range(0.04, 0.09)), r.range(1800, 2600), 0.006, 0.25);
  return out;
} };

/** The bite: the float pulled under with a deep plunk and a slosh. */
export const bite = { level: { peak: 0.75 }, defaults: {}, render(p, r, d) {
  const out = new Float32Array(d.sec(0.9));
  d.bubble(out, 0, r.range(380, 480), 0.06, 0.8);
  swish(out, r, d, 0.01, 0.35, 1800, 700, 0.8, 0.45, 0.01);
  for (let j = 0; j < 10; j++) d.bubble(out, d.sec(r.range(0.05, 0.5)), r.range(600, 1600), r.range(0.008, 0.02), r.range(0.05, 0.15));
  return out;
} };

/** One tooth of the reel's ratchet: a small hard click in a hollow spool. */
export const click = { level: { peak: 0.5 }, defaults: {}, render(p, r, d) {
  const exc = new Float32Array(d.sec(0.05)), w = d.white(r);
  for (let i = 0; i < 24; i++) exc[i] = w() * (1 - i / 24);
  const out = d.resonate(exc, [[r.range(2900, 3400), 14, 1], [r.range(5600, 6400), 12, 0.5], [r.range(900, 1100), 6, 0.2]]);
  return out;
} };

/** The line and rod under load: a thin stick-slip creak and a singing whine (the game sets its volume and rate by tension). */
export const strain = { loop: true, level: { rms: 0.07 }, defaults: { seconds: 4 }, render(p, r, d) {
  const n = d.sec(p.seconds), x = d.sec(0.3), out = new Float32Array(n + x), wander = d.slow(r, 2);
  let next = 0;
  const exc = new Float32Array(n + x);
  for (let i = 0; i < out.length; i++) if (i >= next) { exc[i] = r.range(0.3, 1); next = i + Math.round(d.SR / (60 + 90 * wander(i / d.SR))); }
  d.mixInto(out, d.resonate(exc, [[r.range(700, 800), 16, 1], [r.range(1500, 1700), 16, 0.6], [r.range(3100, 3400), 12, 0.3]]), 0, 0.6);
  const w = d.white(r), bp = d.biquad('bandpass', 2400, 8);
  for (let i = 0; i < out.length; i++) out[i] += bp(w()) * 0.25;
  return d.loopify(out, n, x);
} };

/** A hooked fish breaking the surface: a quick flurry of slaps and spray. size 0..1. */
export const thrash = { level: { peak: 0.7 }, defaults: { size: 0.5 }, render(p, r, d) {
  const out = new Float32Array(d.sec(0.9)), w = d.white(r);
  for (let k = 0, t = 0; k < 3 + p.size * 4; k++, t += r.range(0.06, 0.14)) {
    const m = d.sec(0.006), exc = new Float32Array(d.sec(0.2));
    for (let i = 0; i < m; i++) exc[i] = w() * (1 - i / m);
    d.mixInto(out, d.resonate(exc, [[r.range(300, 500), 4, 1], [r.range(1200, 1800), 4, 0.5]]), d.sec(t), r.range(0.4, 1));
    swish(out, r, d, t, 0.15, 5000, 3000, 0.7, 0.2, 0.004);
  }
  for (let j = 0; j < 14; j++) d.bubble(out, d.sec(r.range(0.05, 0.7)), r.range(900, 2600), r.range(0.005, 0.015), r.range(0.03, 0.09));
  return out;
} };

/** The fish lifted out: water streaming off it, a couple of wet flops. */
export const landed = { level: { peak: 0.65 }, defaults: {}, render(p, r, d) {
  const out = new Float32Array(d.sec(1.4)), w = d.white(r);
  swish(out, r, d, 0, 0.35, 1200, 3000, 0.7, 0.45, 0.02);
  for (let j = 0; j < 30; j++) d.bubble(out, d.sec(r.range(0.05, 1.1)), r.range(1300, 3000), r.range(0.004, 0.012), r.range(0.02, 0.07));
  for (const t of [0.45, 0.8]) {
    const m = d.sec(0.01), exc = new Float32Array(d.sec(0.25)); for (let i = 0; i < m; i++) exc[i] = w() * (1 - i / m);
    d.mixInto(out, d.resonate(exc, [[r.range(160, 220), 3, 1], [r.range(600, 800), 3, 0.5], [r.range(2000, 2600), 2, 0.3]]), d.sec(t + r.range(-0.05, 0.05)), r.range(0.5, 0.8));
  }
  return out;
} };

/** The rod taken up: a light knock of wood and a tick of the reel. */
export const pickup = { level: { peak: 0.55 }, defaults: {}, render(p, r, d) {
  const exc = new Float32Array(d.sec(0.4)), w = d.white(r);
  for (let i = 0; i < 90; i++) exc[i] = w() * (1 - i / 90);
  const out = d.resonate(exc, [[r.range(380, 440), 10, 1], [r.range(900, 1100), 10, 0.5], [r.range(2100, 2500), 8, 0.2]]);
  const c = new Float32Array(d.sec(0.05)); for (let i = 0; i < 20; i++) c[i] = w() * (1 - i / 20);
  d.mixInto(out, d.resonate(c, [[3200, 16, 1]]), d.sec(0.16), 0.3);
  return out;
} };

/** A soft plucked note (plucked string, Karplus-Strong): note 0, 1, 2 rise a third each. A quiet reward, no fanfare. */
export const pluck = { level: { peak: 0.5 }, defaults: { note: 0 }, render(p, r, d) {
  const f = 196 * Math.pow(2, [0, 4, 7, 12][p.note | 0] / 12), n = d.sec(2.2), out = new Float32Array(n);
  const L = Math.round(d.SR / f), buf = new Float32Array(L);
  for (let i = 0; i < L; i++) buf[i] = (r() * 2 - 1) * 0.8;
  let lp = 0;
  for (let i = 0; i < n; i++) { const j = i % L, nx = buf[(i + 1) % L]; const v = 0.4985 * (buf[j] + nx); buf[j] = v; lp += (v - lp) * 0.5; out[i] = lp * Math.min(1, i / 40); }
  return out;
} };
