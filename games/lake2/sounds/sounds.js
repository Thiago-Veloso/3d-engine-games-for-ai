// Lake2 sound recipes, written with the engine's DSP (passed as `d`). Each: { loop, level, defaults, render(p, r, d) }.
// Exported so the audio worker can import them (long loops render there). Every recipe also takes seed and variant.

/** Wind in the trees: band-passed pink noise following slow gusts, with a high leafy rustle that rises with them. */
export const wind = { loop: true, level: { rms: 0.09 }, defaults: { seconds: 14 }, render(p, r, d) {
  const n = d.sec(p.seconds), x = d.sec(1.2), out = new Float32Array(n + x);
  const gust = d.slow(r, 0.1), flutter = d.slow(r, 2.5), body = d.pink(r), hiss = d.white(r);
  const bp = d.biquad('bandpass', 260, 0.7), hp = d.biquad('highpass', 2800, 0.6), lp = d.biquad('lowpass', 7000, 0.6);
  let g = 0;
  for (let i = 0; i < out.length; i++) {
    if ((i & 63) === 0) { g = 0.25 + 0.75 * Math.pow(gust(i / d.SR), 1.5); bp.set(150 + 380 * g, 0.7); }
    const leaves = lp(hp(hiss())) * Math.pow(g, 2) * (0.6 + 0.4 * flutter(i / d.SR));
    out[i] = bp(body()) * g * 1.4 + leaves * 0.5;
  }
  return d.loopify(out, n, x);
} };

/** Small waves lapping at a shore or around pier posts: a low wash and irregular soft slaps. */
export const lapping = { loop: true, level: { rms: 0.1 }, defaults: { seconds: 10 }, render(p, r, d) {
  const n = d.sec(p.seconds), x = d.sec(0.6), out = new Float32Array(n + x), br = d.brown(r), lp = d.biquad('lowpass', 420, 0.7), wash = d.slow(r, 0.4);
  for (let i = 0; i < out.length; i++) out[i] = lp(br()) * (0.25 + 0.35 * wash(i / d.SR));
  const w = d.white(r);
  for (let t = 0.3; t < p.seconds; t += r.range(0.7, 1.8)) {           // a slap: a short noise burst through a hollow body
    const len = d.sec(r.range(0.12, 0.3)), exc = new Float32Array(len), a = r.range(0.25, 0.6);
    for (let i = 0; i < len; i++) { const u = i / len; exc[i] = w() * Math.pow(1 - u, 3) * a; }
    d.mixInto(out, d.resonate(exc, [[r.range(260, 420), 3, 1], [r.range(700, 1100), 4, 0.5], [r.range(1600, 2400), 5, 0.25]]), d.sec(t));
    for (let k = 0; k < 3; k++) d.bubble(out, d.sec(t + r.range(0.05, 0.3)), r.range(600, 1500), r.range(0.01, 0.03), r.range(0.04, 0.1));
  }
  return d.loopify(out, n, x);
} };

/** Birds far in the forest: a few species of chirps and short warbles, sparse. */
export const birds = { loop: true, level: { rms: 0.05 }, defaults: { seconds: 16 }, render(p, r, d) {
  const n = d.sec(p.seconds), x = d.sec(0.5), out = new Float32Array(n + x);
  for (let t = r.range(0.2, 1.5); t < p.seconds - 1.5; t += r.range(1.2, 3.5)) {
    const kind = r.int(0, 2), base = r.range(2400, 4200), at = d.sec(t);
    if (kind === 0) for (let k = 0; k < r.int(2, 5); k++) d.tone(out, at + d.sec(k * 0.13), 0.08, base * 1.2, base * 0.8, 0.3);          // chirp series
    else if (kind === 1) { d.tone(out, at, 0.35, base * 0.7, base * 1.1, 0.25, 0.08, 28); d.tone(out, at + d.sec(0.4), 0.25, base, base * 0.75, 0.2, 0.06, 24); } // warble
    else d.tone(out, at, 0.5, base * 0.55, base * 0.55, 0.2, 0.02, 5);                                                            // a whistle
  }
  return d.loopify(out, n, x);
} };

/** Fire in a stove: a low roar with crackles and snaps. */
export const fire = { loop: true, level: { rms: 0.08 }, defaults: { seconds: 8 }, render(p, r, d) {
  const n = d.sec(p.seconds), x = d.sec(0.5), out = new Float32Array(n + x), br = d.brown(r), lp = d.biquad('lowpass', 200, 0.7), mod = d.slow(r, 0.8), w = d.white(r);
  for (let i = 0; i < out.length; i++) out[i] = lp(br()) * (0.4 + 0.3 * mod(i / d.SR));
  for (let t = 0.05; t < p.seconds; t += r.range(0.03, 0.35)) {
    const len = d.sec(r.range(0.002, 0.012)), exc = new Float32Array(len * 4), a = r.range(0.1, r() < 0.1 ? 1 : 0.4);
    for (let i = 0; i < len; i++) exc[i] = w() * a;
    d.mixInto(out, d.resonate(exc, [[r.range(1500, 4000), 6, 1], [r.range(500, 900), 4, 0.4]]), d.sec(t));
  }
  return d.loopify(out, n, x);
} };

/** Shared footstep pieces: an envelope (attack, decay in seconds) and sparse grains (crunch) between two times. */
const env = (i, sr, a, dcy) => { const t = i / sr; return t < a ? t / a : Math.exp(-(t - a) / dcy); };
export function grains(out, r, d, at, len, rate, f, q, amp) {     // short filtered clicks: grit, leaf litter, sand
  const w = d.white(r), bp = d.biquad('bandpass', f, q), n = Math.round(rate * len);
  for (let k = 0; k < n; k++) {
    const t = at + r() * len * r(), m = d.sec(r.range(0.0008, 0.003)), a = amp * r.range(0.3, 1) * Math.exp(-(t - at) / (len * 0.6));
    const g = new Float32Array(m * 6);
    for (let i = 0; i < m; i++) g[i] = w() * a * (1 - i / m);
    for (let i = 0; i < g.length; i++) g[i] = bp(g[i]);
    d.mixInto(out, g, d.sec(t));
  }
}
export function swish(out, r, d, at, len, f0, f1, q, amp, attack) { // filtered noise sweeping f0 -> f1: grass blades, a scuff, water
  const w = d.white(r), bp = d.biquad('bandpass', f0, q), m = d.sec(len), i0 = d.sec(at);
  for (let i = 0; i < m && i0 + i < out.length; i++) {
    if ((i & 31) === 0) bp.set(f0 * Math.pow(f1 / f0, i / m), q);
    out[i0 + i] += bp(w()) * amp * env(i, d.SR, attack, len * 0.3);
  }
}
function thump(out, r, d, at, f, amp) {                             // the weight of the body landing: a low muffled knock
  const exc = new Float32Array(d.sec(0.18)), w = d.white(r), m = d.sec(0.008);
  for (let i = 0; i < m; i++) exc[i] = w() * (1 - i / m);
  d.mixInto(out, d.resonate(exc, [[f, 2.5, 1], [f * 2.1, 3, 0.35]]), d.sec(at), amp);
}

/**
 * A footstep as two contacts, heel then toe (one heavy contact when landing). surface: grass | forest (leaf litter, twigs)
 * | dirt (the worn path, the yard) | sand (the wet shore) | wood (porch, pier, floor: hollow boards) | water (wading; depth
 * 0 ankle .. 1 waist). run: a shorter roll, a harder heel. land: after a jump or a fall. variant: another take.
 */
export const step = { level: { peak: 0.7 }, defaults: { surface: 'grass', depth: 0, run: 0, land: 0 }, render(p, r, d) {
  const s = p.surface, out = new Float32Array(d.sec(s === 'water' ? 0.75 : 0.42)), k = r.range(0.9, 1.1);
  const toe = p.land ? r.range(0.02, 0.035) : (p.run ? r.range(0.05, 0.075) : r.range(0.08, 0.12));
  const heel = p.land ? 1.6 : p.run ? 1.25 : 1, toeG = p.land ? 0.7 : r.range(0.4, 0.6);
  if (s === 'wood') {
    for (const [at, g, f] of [[0, heel, 1], [toe, toeG, r.range(1.05, 1.2)]]) {
      const exc = new Float32Array(d.sec(0.32)), w = d.white(r), m = d.sec(r.range(0.003, 0.006));
      for (let i = 0; i < m; i++) exc[i] = w() * (1 - i / m);
      const b = r.range(95, 125) * k * f;
      d.mixInto(out, d.resonate(exc, [[b, 9, 1], [b * r.range(2.1, 2.4), 11, 0.6], [b * r.range(4.6, 5.4), 10, 0.3], [b * r.range(10, 12), 6, 0.12]]), d.sec(at), g);
    }
    swish(out, r, d, toe * 0.5, 0.12, 3800, 2600, 0.8, 0.05, 0.01);                   // the sole scuffing the grain
    if (p.variant % 4 === 1) {                                                         // a board that gives a little
      const n = d.sec(0.2), exc = new Float32Array(n); let next = d.sec(toe);
      for (let i = next; i < n; i++) if (i >= next) { exc[i] = r.range(0.4, 1) * Math.sin(Math.PI * (i / n)); next = i + Math.round(d.SR / r.range(45, 70)); }
      d.mixInto(out, d.resonate(exc, [[r.range(380, 460), 14, 1], [r.range(850, 1000), 14, 0.5]]), 0, 0.25);
    }
    return out;
  }
  if (s === 'water') {
    const dp = Math.max(0, Math.min(1, p.depth));
    swish(out, r, d, 0, 0.3 + dp * 0.3, 1400 - dp * 700, 600 - dp * 250, 0.9, 0.5, 0.02 + dp * 0.06);   // the slosh of the leg
    swish(out, r, d, 0.01, 0.12, 5200, 3800, 0.7, 0.25 * (1 - dp), 0.005);                              // spray at the ankles
    const exc = new Float32Array(d.sec(0.4)), w = d.white(r), m = d.sec(0.03);
    for (let i = 0; i < m; i++) exc[i] = w() * Math.sin(Math.PI * i / m);
    d.mixInto(out, d.resonate(exc, [[r.range(140, 220) * (1 - dp * 0.3), 4, 1], [r.range(380, 520), 5, 0.4]]), d.sec(0.02 + dp * 0.04), 0.5 + dp * 0.4); // gloop
    for (let j = 0; j < 6 + 8 * dp; j++) d.bubble(out, d.sec(r.range(0.03, 0.35 + dp * 0.25)), r.range(500, 1900) * (1 - dp * 0.35), r.range(0.008, 0.03), r.range(0.04, 0.14));
    return out;
  }
  // soft ground: a thump of weight, then the surface's own texture at heel and toe
  const T = { grass: [0.55, 78], forest: [0.6, 82], dirt: [0.8, 92], sand: [0.45, 70] }[s] || [0.6, 80];
  thump(out, r, d, 0, T[1] * k, T[0] * heel);
  thump(out, r, d, toe, T[1] * k * 1.15, T[0] * toeG * 0.5);
  for (const [at, g] of [[0, heel], [toe, toeG]]) {
    if (s === 'grass') { swish(out, r, d, at, 0.2, r.range(2600, 3600), r.range(1500, 2100), 0.7, 0.32 * g, 0.018); grains(out, r, d, at, 0.12, 70, 2600, 1.2, 0.35 * g); }
    else if (s === 'forest') { swish(out, r, d, at, 0.16, 2400, 1500, 0.8, 0.2 * g, 0.012); grains(out, r, d, at, 0.14, 160, 2200, 1.1, 0.5 * g); }
    else if (s === 'dirt') { grains(out, r, d, at, 0.09, 380, 1500, 0.9, 0.42 * g); swish(out, r, d, at, 0.1, 1800, 1200, 0.8, 0.12 * g, 0.006); }
    else { swish(out, r, d, at, 0.18, 900, 600, 0.7, 0.3 * g, 0.025); grains(out, r, d, at, 0.12, 200, 4200, 1.4, 0.12 * g); }
  }
  if (s === 'forest' && p.variant % 5 === 2) {                                         // a twig snaps underfoot
    const exc = new Float32Array(d.sec(0.06)), w = d.white(r); for (let i = 0; i < 40; i++) exc[i] = w() * (1 - i / 40);
    d.mixInto(out, d.resonate(exc, [[r.range(1700, 2600), 12, 1], [r.range(3800, 5200), 10, 0.5]]), d.sec(toe * 0.6), 0.5);
  }
  const lp = d.biquad('lowpass', s === 'sand' ? 3500 : 7000, 0.7);
  for (let i = 0; i < out.length; i++) out[i] = lp(out[i]);
  return out;
} };

/** Door hinge creak: stick-slip pulses at a wandering rate through the door's wooden modes. */
export const creak = { level: { peak: 0.6 }, defaults: { seconds: 1.1, pitch: 1 }, render(p, r, d) {
  const n = d.sec(p.seconds), exc = new Float32Array(n), wander = d.slow(r, 3);
  let next = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n, env = Math.sin(Math.PI * Math.min(1, u * 1.2)) * (1 - u * 0.4);
    if (i >= next) { exc[i] = env * r.range(0.6, 1); next = i + Math.round(d.SR / ((38 + 50 * wander(i / d.SR)) * p.pitch)); }
  }
  return d.resonate(exc, [[310 * p.pitch, 14, 1], [720 * p.pitch, 16, 0.8], [1250 * p.pitch, 12, 0.5], [2300 * p.pitch, 10, 0.25]]);
} };

/** Door shutting against its frame: a low thud with a latch click. */
export const thud = { level: { peak: 0.8 }, defaults: { pitch: 1 }, render(p, r, d) {
  const exc = new Float32Array(d.sec(0.5)), w = d.white(r), m = d.sec(0.01);
  for (let i = 0; i < m; i++) exc[i] = w() * (1 - i / m);
  const out = d.resonate(exc, [[85 * p.pitch, 8, 1], [170 * p.pitch, 10, 0.6], [410 * p.pitch, 12, 0.3]]);
  const click = new Float32Array(d.sec(0.03)); for (let i = 0; i < 40; i++) click[i] = w() * (1 - i / 40) * 0.6;
  d.mixInto(out, d.resonate(click, [[3200, 20, 1], [5400, 20, 0.5]]), d.sec(0.04), 0.5);
  return out;
} };
