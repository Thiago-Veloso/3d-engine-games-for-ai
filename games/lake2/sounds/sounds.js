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

/** A footstep: 'grass' (a soft swish and crunch), 'wood' (a hollow knock on boards), 'gravel'. variant: another take. */
export const step = { level: { peak: 0.7 }, defaults: { surface: 'grass', pitch: 1 }, render(p, r, d) {
  const w = d.white(r), k = p.pitch * r.range(0.92, 1.08);
  if (p.surface === 'wood') {
    const exc = new Float32Array(d.sec(0.3)), m = d.sec(0.006);
    for (let i = 0; i < m; i++) exc[i] = w() * (1 - i / m);
    const knock = d.resonate(exc, [[120 * k, 10, 1], [260 * k, 12, 0.7], [540 * k, 10, 0.35], [1200 * k, 6, 0.15]]);
    const scuff = new Float32Array(d.sec(0.12)), hp = d.biquad('highpass', 2500, 0.7);
    for (let i = 0; i < scuff.length; i++) scuff[i] = hp(w()) * 0.06 * (1 - i / scuff.length);
    d.mixInto(knock, scuff, 0);
    return knock;
  }
  const len = d.sec(r.range(0.16, 0.24)), out = new Float32Array(len), bp = d.biquad('bandpass', (p.surface === 'gravel' ? 2200 : 1300) * k, 0.8), lp = d.biquad('lowpass', 5000, 0.7);
  for (let i = 0; i < len; i++) {
    const u = i / len, env = Math.min(1, u * 25) * Math.pow(1 - u, 2.2);
    const grain = r() < (p.surface === 'gravel' ? 0.25 : 0.08) ? r.range(0.5, 1.5) : 0.35;
    out[i] = lp(bp(w())) * env * grain;
  }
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
