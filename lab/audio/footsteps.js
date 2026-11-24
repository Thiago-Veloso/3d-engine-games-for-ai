function plankModes(d, r) {
  const plank = d.modes.damp(d.modes.vary(d.modes.strike(d.modes.bar(r.range(210, 270), 6), r.range(0.15, 0.45)), r, { freq: 0.04, gain: 0.3, phase: 0.4 }), d.lossFactor(0.06));
  const floor = d.modes.damp(d.modes.cloud(r, { from: 70, to: 2500, count: 60, tilt: -3 }), d.lossFactor(0.06, { max: 0.12 }));
  const joist = [{ f: r.range(55, 70), t60: 0.07, gain: 0.5 }, { f: r.range(95, 120), t60: 0.05, gain: 0.4 }];
  return d.modes.radiate(d.modes.vary([...plank, ...floor, ...joist], r, { freq: 0, gain: 0, decay: 0.1, phase: 0.5 }), 220, 1);
}

export const footstepWood = {
  level: { lufs: -28 },
  defaults: { weight: 1, pace: 1 },
  render(p, r, d) {
    const n = d.sec(0.5), out = new Float32Array(n), w = p.weight * r.range(0.85, 1.1);
    const heel = 0.01, toe = heel + r.range(0.07, 0.11) / p.pace;
    const hits = [
      { t: heel, v: 0.6 * w, excitation: d.contact(r.range(0.0018, 0.0028), { shape: 2 }) },
      { t: heel + r.range(0.0005, 0.002), v: 0.9 * w, excitation: d.contact(r.range(0.0002, 0.0004)) },
      { t: heel + r.range(0.004, 0.009), v: 0.15 * w, excitation: d.contact(0.0012) },
      { t: toe, v: r.range(0.25, 0.4) * w, excitation: d.contact(r.range(0.003, 0.005), { shape: 2 }) },
    ];
    const floor = plankModes(d, r);
    d.mixInto(out, d.modal(floor, { hits, seconds: 0.5 }), 0, 1);
    const sole = d.scrape(r, { seconds: toe - heel + 0.03, speed: (t) => 0.4 * Math.exp(-t * 25) + 0.05, roughness: 1, grain: 0.00025 });
    const shp = d.biquad('highpass', 1800, 0.7), slp = d.biquad('lowpass', 9000, 0.7);
    for (let i = 0; i < sole.length; i++) out[d.sec(heel) + i] += slp(shp(sole[i])) * 0.04 * w;
    if (r() < 0.35) {
      const creak = d.scrape(r, { seconds: r.range(0.08, 0.16), speed: 0.03, roughness: 0.3, grain: 0.0002, stick: 2.5 });
      const nail = d.modes.damp(d.modes.cloud(r, { from: 500, to: 2600, count: 10, tilt: -3 }), 0.04);
      d.mixInto(out, d.modal(nail, { excitation: creak, seconds: 0.3 }), d.sec(toe - 0.02), 0.02 * w * r.range(0.5, 1));
    }
    const lp = d.biquad('lowpass', 160, 0.7), thud = d.contact(0.012);
    for (let i = 0; i < d.sec(0.08); i++) out[d.sec(heel) + i] += lp(i < thud.length ? thud[i] * 12 * w : 0);
    return d.dcBlock().process(out);
  },
};

function pebble(d, r, len) {
  const f = Math.exp(r.range(Math.log(700), Math.log(7000))), q = r.range(4, 14), bp = d.biquad('bandpass', f, q), out = new Float32Array(len);
  const c = d.contact(r.range(0.00005, 0.0002));
  for (let i = 0; i < len; i++) out[i] = bp(i < c.length ? c[i] * 30 : 0) * Math.sqrt(q);
  return out;
}

export const footstepGravel = {
  level: { lufs: -25 },
  defaults: { weight: 1, pace: 1, loose: 1 },
  render(p, r, d) {
    const n = d.sec(0.55), out = new Float32Array(n), w = p.weight * r.range(0.85, 1.1);
    const heel = 0.01, toe = heel + r.range(0.08, 0.12) / p.pace;
    const burst = (t0, len, peak, amount) => (t) => {
      const u = (t - t0) / len;
      return u < 0 || u > 1 ? 0 : amount * Math.pow(u / peak, 1.5) * Math.exp(1.5 * (1 - u / peak));
    };
    const rate = (t) => (burst(heel, r.range(0.12, 0.18), 0.18, 2600 * w)(t) + burst(toe, r.range(0.14, 0.22), 0.25, 1700 * w)(t) + 120 * p.loose) * p.loose;
    d.grains(out, r, { at: 0, seconds: 0.5, rateAt: rate, length: [0.004, 0.012], source: (len) => pebble(d, r, len), gain: [0.05, 0.4], window: 'perc', sharp: 0.02 });
    const grind = d.pink(r), bp = d.svf('bandpass', 900, 0.8), env = (t) => burst(heel, 0.16, 0.2, 1)(t) + 0.6 * burst(toe, 0.18, 0.25, 1)(t);
    const jag = d.slow(r, 90);
    for (let i = 0; i < n; i++) { const t = i / d.SR, e = env(t); if (e > 0.001) { bp.set(600 + 1400 * jag(t), 0.9); out[i] += bp(grind()) * e * 0.12 * w * (0.4 + jag(t)); } }
    const lp = d.biquad('lowpass', 220, 0.7), thud = d.contact(0.018);
    for (let i = 0; i < d.sec(0.1); i++) out[d.sec(heel) + i] += lp(i < thud.length ? thud[i] * 140 * w : 0);
    return d.dcBlock().process(out);
  },
};

export async function walk(dsp, { renderRecipe }) {
  const sr = dsp.SR, seconds = 9, L = new Float32Array(seconds * sr), R = new Float32Array(seconds * sr), r = (await import('../../tools/noise.js')).rng('walk');
  const marks = [];
  let t = 0.3;
  for (let k = 0; k < 14; k++) {
    const gravel = k >= 7, rec = gravel ? footstepGravel : footstepWood;
    const s = renderRecipe(rec, { seed: 3, variant: k, weight: k % 2 ? 0.92 : 1 });
    const side = k % 2 ? 0.58 : 0.42, g = Math.pow(10, -2 / 20);
    dsp.mixInto(L, s.channels[0], Math.round(t * sr), g * Math.cos((side * Math.PI) / 2));
    dsp.mixInto(R, s.channels[0], Math.round(t * sr), g * Math.sin((side * Math.PI) / 2));
    if (k === 0 || k === 7) marks.push({ t, label: gravel ? 'gravel' : 'wood' });
    t += 0.54 + r.range(-0.03, 0.03) + (k === 6 ? 0.4 : 0);
  }
  return { channels: [L, R], sampleRate: sr, marks };
}
