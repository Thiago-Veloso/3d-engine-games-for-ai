const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

function tick(out, i0, len, amp, rng, tau) {
  for (let k = 0; k < len && i0 + k < out.length; k++) if (i0 + k >= 0) out[i0 + k] += (rng() * 2 - 1) * amp * Math.exp(-k / tau);
}

function filtered(buf, dsp, bands) {
  for (const [type, f, q = 0.707, g = 0] of bands) dsp.biquad(type, f, q, g).process(buf);
  return buf;
}

function partials(n, dsp, { freq, harmonics, env, detune = 0, vibrato = 0, vibratoHz = 4.5, rng, phaseJitter = true }) {
  const out = new Float32Array(n), SR = dsp.SR, ph = harmonics.map(() => (phaseJitter ? rng() * TAU : 0));
  let base = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR, f = freq(t) * (1 + vibrato * Math.sin(TAU * vibratoHz * t) + detune);
    base += f / SR;
    const e = env(t);
    if (e <= 1e-5) continue;
    let s = 0;
    for (let h = 0; h < harmonics.length; h++) {
      const fh = f * (h + 1);
      if (fh > SR * 0.45) break;
      s += harmonics[h] * Math.sin(TAU * base * (h + 1) + ph[h]);
    }
    out[i] = s * e;
  }
  return out;
}

const GROUND = {
  sand: { gap: [0.08, 0.13], thud: 120, thudT: 0.06, thudGain: 0.22, contact: 0.009, grain: [[700, 0.6], [3800, 0.7]], rate: 2600, grainSec: 0.2, grainGain: 1, brush: 0.25 },
  grass: { gap: [0.07, 0.11], thud: 140, thudT: 0.05, thudGain: 0.22, contact: 0.007, grain: [[1300, 0.6], [4600, 0.7]], rate: 1400, grainSec: 0.15, grainGain: 0.9, brush: 0.5 },
  dirt: { gap: [0.06, 0.1], thud: 170, thudT: 0.045, thudGain: 0.4, contact: 0.004, grain: [[1000, 0.7], [6000, 0.7]], rate: 500, grainSec: 0.1, grainGain: 1, brush: 0.12 },
};

function footstep(p, rng, dsp) {
  const g = GROUND[p.surface] || GROUND.grass, SR = dsp.SR, n = dsp.sec(0.5);
  const grit = new Float32Array(n);
  const heel = 0.004 + rng() * 0.012, toe = heel + lerp(g.gap[0], g.gap[1], rng());
  const toeV = 0.45 + rng() * 0.3, scuff = rng() * 0.5;
  const parts = [[heel, 1, 1], [toe, toeV, 0.75 + scuff * 0.4]];
  const body = dsp.modal(dsp.modes.vary([
    { f: g.thud, t60: g.thudT, gain: 1 },
    { f: g.thud * 1.83, t60: g.thudT * 0.6, gain: 0.45 },
    { f: g.thud * 3.1, t60: g.thudT * 0.35, gain: 0.2 },
  ], rng, { freq: 0.08, gain: 0.2, decay: 0.2 }), { excitation: dsp.contact(g.contact * lerp(0.8, 1.25, rng())), hits: parts.map(([t, v]) => ({ t, v })), seconds: 0.5 });
  for (const [at, , gv] of parts) {
    const span = g.grainSec * lerp(0.8, 1.2, rng());
    const times = dsp.events(rng, { at, seconds: span, rate: g.rate, rateAt: (t) => g.rate * Math.exp(-(t - at) / (span * 0.3)) });
    for (const t of times) {
      const len = dsp.sec(0.0005 + rng() * 0.0025), a = gv * (0.15 + rng() ** 2 * 0.85);
      tick(grit, Math.round(t * SR), len, a, rng, len * 0.35);
    }
    const i0 = Math.round(at * SR), bl = dsp.sec(span);
    for (let k = 0; k < bl && i0 + k < n; k++) { const u = k / bl; grit[i0 + k] += (rng() * 2 - 1) * g.brush * gv * 0.12 * Math.sin(Math.PI * Math.min(1, u * 6)) * Math.exp(-u * 4); }
  }
  filtered(grit, dsp, [['highpass', g.grain[0][0], g.grain[0][1]], ['lowpass', g.grain[1][0], g.grain[1][1]]]);
  const bodyPeak = dsp.peakOf([body]) || 1, gritPeak = dsp.peakOf([grit]) || 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = body[i] / bodyPeak * g.thudGain + grit[i] / gritPeak * g.grainGain;
  filtered(out, dsp, [['highpass', 45, 0.7], ['highshelf', 5000, 0.7, -4]]);
  return out;
}

const stepRecipe = (surface) => ({ level: { lufs: -24, ceiling: -3 }, defaults: { surface }, variation: { variants: 8, pitch: 0.7, volume: 1.5 }, render: footstep });
export const stepSand = stepRecipe('sand');
export const stepGrass = stepRecipe('grass');
export const stepDirt = stepRecipe('dirt');

export const waves = {
  loop: true, level: { lufs: -27 }, defaults: { seconds: 28 },
  render(p, rng, dsp) {
    const SR = dsp.SR, n = dsp.sec(p.seconds), x = dsp.sec(4), L = n + x;
    const ch = [new Float32Array(L), new Float32Array(L)];
    const swells = [];
    for (let t = 0.4; t < p.seconds + 4; t += lerp(5.5, 9, rng())) swells.push({ t, pan: lerp(-0.7, 0.7, rng()), size: lerp(0.55, 1, rng()), rise: lerp(1.1, 1.8, rng()), fall: lerp(3.2, 5, rng()), bright: lerp(0.8, 1.25, rng()) });
    const envAt = (t) => {
      let lo = 0, hi = 0, foam = 0, panL = 0, panR = 0;
      for (const s of swells) {
        const u = t - s.t;
        if (u < -s.rise || u > s.fall * 2.5) continue;
        const end = 1 - smooth(s.fall, s.fall * 2.5, u);
        const crash = (u < 0 ? Math.pow(1 + u / s.rise, 2.2) : Math.exp(-u / (s.fall * 0.35))) * end;
        const wash = u < 0 ? 0 : smooth(0, 0.5, u) * Math.exp(-u / (s.fall * 0.55)) * end;
        const a = (s.pan + 1) * Math.PI / 4, gl = Math.cos(a), gr = Math.sin(a);
        lo += crash * s.size; hi += crash * s.size * s.bright; foam += wash * s.size;
        panL += (crash + wash) * s.size * gl; panR += (crash + wash) * s.size * gr;
      }
      const tot = Math.max(1e-6, panL + panR);
      return { lo, hi, foam, l: lerp(0.5, panL / tot * 2 * 0.5, 0.6) * 2, r: lerp(0.5, panR / tot * 2 * 0.5, 0.6) * 2 };
    };
    for (let c = 0; c < 2; c++) {
      const pk = dsp.pink(rng), br = dsp.brown(rng), w = dsp.white(rng), drift = dsp.slow(rng, 0.08);
      const rumble = dsp.biquad('lowpass', 220, 0.6), body = dsp.svf('bandpass', 700, 0.6), fizz = dsp.biquad('highpass', 2600, 0.6), fizzLp = dsp.biquad('lowpass', 9000, 0.6), bed = dsp.biquad('lowpass', 650, 0.5);
      const out = ch[c];
      for (let i = 0; i < L; i++) {
        const t = i / SR, e = envAt(t), side = c === 0 ? e.l : e.r;
        const bpv = body.set(380 + 1100 * Math.min(1.2, e.hi))(pk());
        const v = rumble(br()) * (0.08 + 0.25 * e.lo) + bpv * 2.2 * e.hi + fizzLp(fizz(w())) * (0.3 * e.foam + 0.035) * (0.6 + 0.8 * Math.abs(Math.sin(t * 23 + drift(t) * 9))) + bed(pk()) * (0.5 + 0.25 * drift(t));
        out[i] = v * (0.55 + 0.45 * side);
      }
    }
    return ch.map((c) => dsp.loopify(filtered(c, dsp, [['highpass', 55, 0.7]]), n, x));
  },
};

function windRender(p, rng, dsp) {
  const SR = dsp.SR, n = dsp.sec(p.seconds), x = dsp.sec(3), L = n + x, out = new Float32Array(L);
  const pk = dsp.pink(rng), w = dsp.white(rng), gA = dsp.slow(rng, 0.07), gB = dsp.slow(rng, 0.23), flutter = dsp.slow(rng, 2.5), moanDrift = dsp.slow(rng, 0.05);
  const body = dsp.svf('bandpass', 400, 0.7), leaves = dsp.biquad('highpass', p.night ? 1600 : 2400, 0.6), leavesLp = dsp.biquad('lowpass', p.night ? 4500 : 7500, 0.6);
  const moan = dsp.svf('bandpass', 300, 9), low = dsp.biquad('lowpass', 160, 0.6);
  for (let i = 0; i < L; i++) {
    const t = i / SR, gust = clamp01(0.55 * gA(t) + 0.45 * gB(t));
    const g = gust * gust * (3 - 2 * gust);
    const f = p.night ? lerp(160, 420, g) : lerp(260, 900, g);
    let v = body.set(f)(pk()) * lerp(0.35, 1, g) + low(pk()) * (p.night ? 0.9 : 0.5) * lerp(0.5, 1, g);
    v += leavesLp(leaves(w())) * (p.night ? 0.05 : 0.11) * g * g * (0.5 + flutter(t));
    if (p.night) v += moan.set(lerp(260, 380, moanDrift(t)) * (1 + 0.04 * g))(pk()) * 0.35 * smooth(0.35, 0.85, g);
    out[i] = v;
  }
  return dsp.loopify(filtered(out, dsp, [['highpass', 40, 0.7]]), n, x);
}

export const wind = { loop: true, level: { lufs: -31 }, defaults: { seconds: 24, night: 0 }, render: windRender };
export const windNight = { loop: true, level: { lufs: -31 }, defaults: { seconds: 26, night: 1 }, render: windRender };

export const crackle = {
  loop: true, level: { lufs: -30 }, defaults: { seconds: 11 },
  render(p, rng, dsp) {
    const SR = dsp.SR, n = dsp.sec(p.seconds), x = dsp.sec(1), L = n + x;
    const breath = new Float32Array(L), pops = new Float32Array(L);
    const br = dsp.brown(rng), lift = dsp.slow(rng, 1.3), wave = dsp.slow(rng, 0.2), lp = dsp.biquad('lowpass', 380, 0.6), hp = dsp.biquad('highpass', 70, 0.7);
    for (let i = 0; i < L; i++) { const t = i / SR; breath[i] = hp(lp(br())) * (0.55 + 0.45 * lift(t)) * (0.7 + 0.3 * wave(t)); }
    const times = dsp.events(rng, { seconds: (L / SR) - 0.05, rate: 9, cluster: 0.35, clusterSize: 3, clusterSpread: 0.05 });
    for (const t of times) {
      const big = rng() < 0.1, len = dsp.sec(big ? 0.002 + rng() * 0.002 : 0.0006 + rng() * 0.0015), a = big ? 0.5 + rng() * 0.2 : 0.2 + rng() * 0.3;
      tick(pops, Math.round(t * SR), len, a, rng, len * 0.3);
    }
    filtered(pops, dsp, [['highpass', 700, 0.6], ['peaking', 2000, 0.9, 2], ['lowpass', 4500, 0.6]]);
    const bp = dsp.rmsOf([breath]) || 1, pp = dsp.rmsOf([pops]) || 1, out = new Float32Array(L);
    for (let i = 0; i < L; i++) out[i] = breath[i] / bp * 0.05 + Math.tanh(pops[i] / pp * 0.04) / 0.04 * 0.025;
    return dsp.loopify(out, n, x);
  },
};

export const ignite = {
  level: { lufs: -21, ceiling: -2 }, variation: { variants: 4, pitch: 0.6, volume: 1 },
  render(p, rng, dsp) {
    const SR = dsp.SR, n = dsp.sec(1.9), out = new Float32Array(n);
    const pk = dsp.pink(rng), br = dsp.brown(rng), sweep = dsp.svf('bandpass', 300, 1.1), fwump = dsp.biquad('lowpass', 210, 0.7);
    const rise = lerp(0.1, 0.16, rng());
    const air = dsp.envelope([[0, 0], [rise, 1, -2], [rise + 0.18, 0.55, 2], [1.2, 0, 3]]);
    const body = dsp.envelope([[0, 0], [rise * 0.8, 0, 0], [rise + 0.05, 1, -2], [0.9, 0, 4]]);
    for (let i = 0; i < n; i++) {
      const t = i / SR, f = t < rise ? lerp(260, 1500, (t / rise) ** 1.5) : lerp(1500, 520, smooth(rise, 0.8, t));
      out[i] = sweep.set(f)(pk()) * air(t) * 3 + fwump(br()) * body(t) * 0.5;
    }
    const pops = new Float32Array(n);
    const times = dsp.events(rng, { at: rise, seconds: 1.4, rate: 14, rateAt: (t) => 16 * Math.exp(-(t - rise) / 0.45) });
    for (const t of times) { const len = dsp.sec(0.0008 + rng() * 0.003); tick(pops, Math.round(t * SR), len, 0.2 + rng() ** 2 * 0.8, rng, len * 0.3); }
    filtered(pops, dsp, [['highpass', 1000, 0.6], ['lowpass', 5500, 0.6]]);
    const op = dsp.peakOf([out]) || 1, pp = dsp.peakOf([pops]) || 1;
    for (let i = 0; i < n; i++) out[i] = out[i] / op + pops[i] / pp * 0.35;
    return filtered(out, dsp, [['highpass', 50, 0.7]]);
  },
};

export const hum = {
  loop: true, level: { lufs: -23 }, defaults: { seconds: 12 },
  render(p, rng, dsp) {
    const SR = dsp.SR, n = dsp.sec(p.seconds), x = dsp.sec(2), L = n + x, out = new Float32Array(L);
    const pk = dsp.pink(rng), f1 = dsp.svf('bandpass', 380, 2.2), f2 = dsp.svf('bandpass', 950, 3), wob = dsp.slow(rng, 0.4), drift = dsp.slow(rng, 0.11);
    const breaths = [];
    for (let t = -2; t < L / SR + 4; t += lerp(2.2, 3.2, rng())) breaths.push({ t, len: lerp(2.4, 3.4, rng()), a: lerp(0.6, 1, rng()), shift: lerp(0.85, 1.15, rng()) });
    const breathAt = (t) => { let a = 0.22, s = 0, w = 1e-6; for (const b of breaths) { const u = (t - b.t) / b.len; if (u >= 0 && u < 1) { const k = b.a * Math.pow(Math.sin(Math.PI * u), 1.6); a += k; s += k * b.shift * lerp(1.1, 0.85, u); w += k; } } return { a, s: w > 0.01 ? s / w : 1 }; };
    const ph = [0, 0, 0, 0], amps = [0.6, 0.7, 0.45, 0.25];
    for (let i = 0; i < L; i++) {
      const t = i / SR, b = breathAt(t), base = 73 * (1 + 0.012 * (drift(t) - 0.5)) * (1 + 0.004 * Math.sin(TAU * 0.33 * t));
      let tone = 0;
      for (let h = 0; h < 4; h++) { ph[h] += base * (h + 1) * (h === 1 ? 1.004 : 1) / SR; tone += amps[h] * Math.sin(TAU * ph[h]); }
      const s = pk();
      const v1 = f1.set(380 * b.s)(s), v2 = f2.set(950 * b.s)(s);
      out[i] = tone * 0.08 * (0.5 + 0.5 * wob(t)) + (v1 + v2 * 0.6) * b.a * 2.2;
    }
    return dsp.loopify(filtered(out, dsp, [['highpass', 38, 0.7], ['lowpass', 2600, 0.6]]), n, x);
  },
};

export const dissolve = {
  level: { lufs: -25, ceiling: -3 }, variation: { variants: 5, pitch: 1.5, volume: 1.5 },
  render(p, rng, dsp) {
    const SR = dsp.SR, len = lerp(0.75, 1, rng()), n = dsp.sec(len + 0.1), out = new Float32Array(n);
    const pk = dsp.pink(rng), w = dsp.white(rng), sweep = dsp.svf('bandpass', 900, 1.6), fizz = dsp.biquad('highpass', 3200, 0.6), fizzLp = dsp.biquad('lowpass', 8000, 0.6);
    const top = lerp(1500, 2000, rng()), bottom = lerp(320, 420, rng());
    const env = dsp.envelope([[0, 0], [0.05, 1, -2], [len, 0, 2.5]]), sizzle = dsp.envelope([[0, 0], [0.12, 1, -1], [len * 0.8, 0, 2]]);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR, u = clamp01(t / len);
      const sw = sweep.set(lerp(top, bottom, Math.pow(u, 0.7)))(pk());
      ph += lerp(120, 58, u) / SR;
      out[i] = sw * env(t) * 2.5 + fizzLp(fizz(w())) * sizzle(t) * 0.1 + Math.sin(TAU * ph) * env(t) * 0.08;
    }
    return filtered(out, dsp, [['highpass', 45, 0.7]]);
  },
};

export const hit = {
  level: { lufs: -19, ceiling: -1.5 }, variation: { variants: 4, pitch: 0.8, volume: 1 },
  render(p, rng, dsp) {
    const SR = dsp.SR, n = dsp.sec(1.4), out = new Float32Array(n);
    const pk = dsp.pink(rng), sweep = dsp.svf('bandpass', 700, 1.3);
    const thump = dsp.envelope([[0, 0], [0.006, 1, -3], [0.35, 0, 3]]), rush = dsp.envelope([[0, 0], [0.03, 1, -2], [0.6, 0, 2.5]]);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      ph += lerp(170, 70, smooth(0, 0.25, t)) / SR;
      out[i] = (Math.sin(TAU * ph) + 0.3 * Math.sin(2 * TAU * ph)) * thump(t) * 0.6 + sweep.set(lerp(1300, 260, smooth(0, 0.5, t)))(pk()) * rush(t) * 5;
    }
    const metal = dsp.modes.radiate(dsp.modes.damp(dsp.modes.vary([
      { f: 1180, gain: 1 }, { f: 1730, gain: 0.7 }, { f: 2490, gain: 0.5 }, { f: 3320, gain: 0.3 }, { f: 4570, gain: 0.15 },
    ], rng, { freq: 0.04, gain: 0.3 }), dsp.lossFactor(0.004)), 1500);
    const clink = dsp.modal(metal, { excitation: dsp.contact(0.0012), hits: [{ t: 0.012, v: 1 }, { t: 0.012 + lerp(0.06, 0.1, rng()), v: 0.4 }], seconds: 1.4 });
    const cp = dsp.peakOf([clink]) || 1, op = dsp.peakOf([out]) || 1;
    for (let i = 0; i < n; i++) out[i] = out[i] / op + clink[i] / cp * 0.16;
    return filtered(out, dsp, [['highpass', 40, 0.7], ['lowpass', 7000, 0.6]]);
  },
};

const F = { F2: hz(41), C3: hz(48), F3: hz(53), A3: hz(57), C4: hz(60), F4: hz(65), A4: hz(69), C5: hz(72), F5: hz(77), G5: hz(79), A5: hz(81), Ab2: hz(44), Db3: hz(49), E2: hz(40) };

function pad(n, dsp, rng, notes, { attack, hold, release, slope = 1.6, detune = 0.003, bend = () => 1, vib = 0.002 }) {
  const out = new Float32Array(n), env = dsp.envelope([[0, 0], [attack, 1, -2], [attack + hold, 0.85, 0], [attack + hold + release, 0, 3]]);
  const harmonics = Array.from({ length: 10 }, (_, h) => Math.pow(h + 1, -slope));
  for (const [f, g] of notes) for (const d of [-detune, detune]) {
    const v = partials(n, dsp, { freq: (t) => f * bend(t), harmonics, env: (t) => env(t) * g, detune: d, vibrato: vib, vibratoHz: lerp(3.5, 5.5, rng()), rng });
    for (let i = 0; i < n; i++) out[i] += v[i];
  }
  return out;
}

function pluck(n, dsp, rng, f, at, v) {
  const list = dsp.modes.damp(dsp.modes.vary(dsp.modes.harmonic(f, 12, { stretch: 0.0004, slope: 0.85 }), rng, { freq: 0.002, gain: 0.2 }), (fr) => Math.min(3.2, 2.2 / (0.0009 * fr)));
  return dsp.modal(dsp.modes.strike(list, 0.18), { excitation: dsp.contact(0.0012), hits: [{ t: at, v }], seconds: n / dsp.SR });
}

function airy(chs, dsp, rt60, wet, seed) {
  return dsp.chain(dsp.pad(chs, rt60 * 0.6), [{ type: 'reverb', ir: dsp.ir.tail({ rt60: { 125: rt60 * 1.1, 1000: rt60, 4000: rt60 * 0.6, 8000: rt60 * 0.4 }, seed, fadeIn: 0.03 }), wet, dry: 1, predelay: 0.02 }]);
}

export const beam = {
  level: { lufs: -18, ceiling: -1.5, limit: 3 },
  render(p, rng, dsp) {
    const SR = dsp.SR, n = dsp.sec(5), dry = new Float32Array(n);
    const pk = dsp.pink(rng), br = dsp.brown(rng), sweep = dsp.svf('bandpass', 200, 0.9), boomLp = dsp.biquad('lowpass', 120, 0.7);
    const rush = dsp.envelope([[0, 0], [0.35, 1, -2], [0.6, 0.6, 2], [2.4, 0, 3]]), boom = dsp.envelope([[0, 0], [0.3, 0, 0], [0.38, 1, -3], [2.2, 0, 3]]);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const sw = sweep.set(t < 0.35 ? lerp(180, 1600, (t / 0.35) ** 1.4) : lerp(1600, 500, smooth(0.35, 1.8, t)))(pk());
      ph += lerp(70, 44, smooth(0.3, 1.5, t)) / SR;
      dry[i] = sw * rush(t) * 3 + (Math.sin(TAU * ph) * 0.5 + boomLp(br()) * 0.4) * boom(t);
    }
    const bloom = pad(n, dsp, rng, [[F.F2, 0.25], [F.C3, 0.4], [F.F3, 0.45], [F.A3, 0.35], [F.C4, 0.3], [F.F4, 0.15]], { attack: 0.9, hold: 1.2, release: 2.4, slope: 1.2, bend: (t) => lerp(0.985, 1, smooth(0.3, 1.1, t)) });
    const clunk = dsp.modal(dsp.modes.radiate(dsp.modes.damp(dsp.modes.vary(dsp.modes.bar(180, 6), rng, { freq: 0.03 }), dsp.lossFactor(0.006)), 400), { excitation: dsp.contact(0.003), hits: [{ t: 0.3, v: 1 }], seconds: 5 });
    const a = dsp.peakOf([dry]) || 1, b = dsp.peakOf([bloom]) || 1, c = dsp.peakOf([clunk]) || 1;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = dry[i] / a * 0.7 + bloom[i] / b * 0.8 + clunk[i] / c * 0.3;
    filtered(out, dsp, [['highpass', 35, 0.7], ['lowpass', 6500, 0.6]]);
    return airy([out, Float32Array.from(out)], dsp, 2.6, 0.32, 3);
  },
};

export const horn = {
  level: { lufs: -19, ceiling: -1.5, limit: 2 },
  render(p, rng, dsp) {
    const SR = dsp.SR, n = dsp.sec(6.2), out = new Float32Array(n);
    const env = dsp.envelope([[0, 0], [0.45, 1, -2], [3.6, 0.9, 0], [4.4, 0, 2]]);
    const harmonics = Array.from({ length: 36 }, (_, h) => Math.pow(h + 1, -0.7) * (h % 2 ? 0.8 : 1));
    for (const [f, g] of [[F.F2, 1], [F.C3, 0.7]]) {
      const v = partials(n, dsp, { freq: (t) => f * Math.pow(2, lerp(-0.6, 0, smooth(0, 0.35, t)) / 12) * (1 + 0.0015 * Math.sin(TAU * 0.7 * t)), harmonics, env: (t) => env(t) * g, rng });
      for (let i = 0; i < n; i++) out[i] += v[i];
    }
    filtered(out, dsp, [['lowpass', 1700, 0.6], ['lowpass', 2600, 0.6], ['highpass', 60, 0.7], ['lowshelf', 160, 0.7, -4], ['peaking', 500, 0.8, 3]]);
    const st = [out, Float32Array.from(out)];
    const echoes = dsp.chain(dsp.pad(st, 3), [{ type: 'reverb', ir: dsp.ir.taps([{ delay: 0.42, gain: 0.32, pan: -0.5, lowpass: 900 }, { delay: 0.95, gain: 0.22, pan: 0.6, lowpass: 700 }, { delay: 1.7, gain: 0.12, pan: -0.2, lowpass: 500 }]), wet: 1, dry: 1 }]);
    return airy(echoes, dsp, 3, 0.25, 5);
  },
};

export const win = {
  level: { lufs: -20, ceiling: -1.5, limit: 2 },
  render(p, rng, dsp) {
    const SR = dsp.SR, n = dsp.sec(6), padded = pad(n, dsp, rng, [[F.F3, 0.5], [F.C4, 0.4], [F.A4, 0.25]], { attack: 1.2, hold: 1.6, release: 2.8, slope: 1.5, detune: 0.0025 });
    const notes = [[F.C4, 0], [F.F4, 0.2], [F.A4, 0.4], [F.C5, 0.6], [F.F5, 0.85], [F.G5, 1.25], [F.A5, 1.55]];
    const harp = new Float32Array(n);
    for (const [f, at] of notes) { const v = pluck(n, dsp, rng, f, at + rng() * 0.02, lerp(0.8, 1, rng())); for (let i = 0; i < n; i++) harp[i] += v[i]; }
    filtered(harp, dsp, [['lowpass', 5200, 0.6]]);
    const a = dsp.peakOf([padded]) || 1, b = dsp.peakOf([harp]) || 1, L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) { L[i] = padded[i] / a * 0.35 + harp[i] / b * 0.8; R[i] = padded[i] / a * 0.35 + harp[i] / b * 0.7; }
    return airy([L, R], dsp, 2.8, 0.35, 7);
  },
};

export const lose = {
  level: { lufs: -21, ceiling: -2, limit: 2 },
  render(p, rng, dsp) {
    const SR = dsp.SR, n = dsp.sec(6);
    const low = pad(n, dsp, rng, [[F.F2, 0.6], [F.C3, 0.45], [F.Ab2 * 2, 0.3], [F.Db3, 0.18]], { attack: 0.6, hold: 1.8, release: 3, slope: 1.1, bend: (t) => Math.pow(2, -1.2 * smooth(0.6, 4.5, t) / 12) });
    const cut = dsp.svf('lowpass', 1200, 0.8), pk = dsp.pink(rng), wash = dsp.svf('bandpass', 500, 0.9), out = new Float32Array(n);
    const rush = dsp.envelope([[0, 0], [0.8, 1, -1], [3.5, 0, 2]]);
    const lp = dsp.peakOf([low]) || 1;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      out[i] = cut.set(lerp(2200, 220, smooth(0.2, 4.6, t)))(low[i] / lp) + wash.set(lerp(900, 250, smooth(0, 3, t)))(pk()) * rush(t) * 2;
    }
    filtered(out, dsp, [['highpass', 38, 0.7]]);
    return airy([out, Float32Array.from(out)], dsp, 3, 0.3, 9);
  },
};
