function roofModes(d, r) {
  const tiles = d.modes.damp(d.modes.cloud(r, { from: 700, to: 10000, count: 70, tilt: 0 }), d.lossFactor(0.03, { max: 0.05 }));
  const boards = d.modes.damp(d.modes.cloud(r, { from: 90, to: 900, count: 30, tilt: -4 }), d.lossFactor(0.08, { max: 0.08 }));
  return d.modes.radiate(d.modes.vary([...tiles, ...boards.map((m) => ({ ...m, gain: m.gain * 0.25 }))], r, { freq: 0, gain: 0, decay: 0.2, phase: 1 }), 900, 1);
}

export const rainOnRoof = {
  loop: true,
  level: { lufs: -24 },
  defaults: { seconds: 12, intensity: 1, drips: 1 },
  render(p, r, d) {
    const sr = d.SR, x = d.sec(1), n = d.sec(p.seconds) + x, out = [new Float32Array(n), new Float32Array(n)];
    const swell = d.slow(r, 0.07);
    for (let c = 0; c < 2; c++) {
      const hits = d.events(r, { seconds: n / sr, rateAt: (t) => 900 * p.intensity * (0.75 + 0.5 * swell(t)) }).map((t) => {
        const size = Math.exp(r.gauss() * 0.5);
        return { t, v: 0.03 * size * size * size, excitation: d.contact(0.00008 * size + r() * 0.00006) };
      });
      const roof = d.modal(roofModes(d, r), { hits, seconds: n / sr });
      const hp = d.biquad('highpass', 120, 0.7);
      for (let i = 0; i < n; i++) out[c][i] += hp(roof[i]) * 0.5;
      const splash = d.grains(new Float32Array(n), r, { times: hits.filter(() => r() < 0.5).map((h) => h.t + 0.002), length: [0.004, 0.015], gain: [0.08, 0.4], window: 'perc', sharp: 0.05 });
      const shp = d.biquad('highpass', 3500, 0.7);
      for (let i = 0; i < n; i++) out[c][i] += shp(splash[i]);
    }
    const bed = d.shapedNoise(r, n / sr, d.spectralSlope(-1, { lowCut: 400, highCut: 15000 }), { channels: 2, coherence: 0.1 });
    for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) out[c][i] += bed[c][i % bed[c].length] * 0.4 * p.intensity;
    if (p.drips) {
      const drip = d.modes.damp(d.modes.vary(d.modes.harmonic(r.range(1100, 1500), 4, { stretch: 0.02, slope: 1.2 }), r, { freq: 0.02 }), 0.06);
      const pan = r.range(0.2, 0.8);
      let t = r.range(0.1, 0.5);
      const times = [];
      while (t < n / sr) { times.push(t); t += r.range(0.35, 0.9) / p.drips; }
      for (const t0 of times) {
        const f = r.range(900, 1600), bub = new Float32Array(d.sec(0.12));
        d.bubble(bub, 0, f, r.range(0.01, 0.025), 0.12);
        const plink = d.modal(drip, { hits: [{ t: 0, v: 0.15, excitation: d.contact(0.0003) }], seconds: 0.12 });
        d.mixInto(out[0], plink, Math.round(t0 * sr), Math.cos((pan * Math.PI) / 2));
        d.mixInto(out[1], plink, Math.round(t0 * sr), Math.sin((pan * Math.PI) / 2));
        d.mixInto(out[0], bub, Math.round(t0 * sr) + 200, Math.cos((pan * Math.PI) / 2));
        d.mixInto(out[1], bub, Math.round(t0 * sr) + 200, Math.sin((pan * Math.PI) / 2));
      }
    }
    const m = d.sec(p.seconds);
    return [d.loopify(out[0], m, x), d.loopify(out[1], m, x)];
  },
};
