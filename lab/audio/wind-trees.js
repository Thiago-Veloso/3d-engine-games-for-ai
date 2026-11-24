function leafGrain(d, r, len) {
  const out = new Float32Array(len), bp = d.svf('bandpass', Math.exp(r.range(Math.log(700), Math.log(6500))), r.range(0.8, 2.5)), w = d.white(r);
  const clicks = 1 + Math.floor(r() * 4);
  for (let c = 0; c < clicks; c++) {
    const at = Math.floor(r() * len * 0.8), m = Math.floor(r.range(30, 160));
    for (let i = 0; i < m && at + i < len; i++) out[at + i] += w() * Math.exp(-i / (m * 0.3));
  }
  for (let i = 0; i < len; i++) out[i] = bp(out[i] + w() * 0.15);
  return out;
}

export const windInTrees = {
  loop: true,
  level: { lufs: -24 },
  defaults: { seconds: 16, wind: 6, gustiness: 1, leaves: 1, whistle: 1 },
  render(p, r, d) {
    const sr = d.SR, x = d.sec(1.5), n = d.sec(p.seconds) + x, L = new Float32Array(n), R = new Float32Array(n);
    const gustA = d.slow(r, 0.09 * p.gustiness), gustB = d.slow(r, 0.31 * p.gustiness), flutter = d.slow(r, 2.2);
    const speed = new Float32Array(n);
    for (let i = 0; i < n; i++) { const t = i / sr; speed[i] = p.wind * (0.18 + 1.1 * Math.pow(gustA(t), 2.2) + 0.3 * Math.pow(gustB(t), 2) + 0.06 * flutter(t)); }
    const sp = (t) => speed[Math.min(n - 1, Math.max(0, Math.round(t * sr)))];

    for (const [pan, lag] of [[-0.6, 0], [0.6, 0.35]]) {
      const local = (t) => sp(Math.max(0, t - lag));
      d.grains([L, R], r, { seconds: n / sr, rateAt: (t) => 15 + 1100 * p.leaves * Math.pow(local(t) / p.wind, 2.6), length: [0.006, 0.03], source: (len) => leafGrain(d, r, len),
        gain: [0.06, 0.4], gainAt: (t) => Math.pow(local(t) / p.wind, 1.5), window: 'none', pan: [pan - 0.35, pan + 0.35] });
    }

    const bed = d.shapedNoise(r, n / sr, d.spectralSlope(-4.5, { lowCut: 45, highCut: 9000 }), { channels: 2, coherence: 0.2 });
    const lpL = d.svf('lowpass', 500, 0.6), lpR = d.svf('lowpass', 500, 0.6);
    for (let i = 0; i < n; i++) {
      const s = speed[i] / p.wind;
      if ((i & 31) === 0) { lpL.set(180 + 1300 * s * s, 0.6); lpR.set(200 + 1250 * s * s, 0.6); }
      L[i] += lpL(bed[0][i % bed[0].length]) * 0.3 * s * s * s;
      R[i] += lpR(bed[1][i % bed[1].length]) * 0.3 * s * s * s;
    }

    if (p.whistle) {
      const branches = Array.from({ length: 3 }, () => ({ dia: r.range(0.004, 0.012), pan: r.range(-0.8, 0.8), q: r.range(18, 40), f: d.svf('bandpass', 800, 25), w: d.pink(r), z: 0 }));
      for (const b of branches) {
        const gl = Math.cos(((b.pan + 1) * Math.PI) / 4), gr = Math.sin(((b.pan + 1) * Math.PI) / 4);
        for (let i = 0; i < n; i++) {
          const v = speed[i], f = (0.2 * v) / b.dia;
          if ((i & 15) === 0) b.f.set(Math.min(6000, f), b.q);
          const on = Math.max(0, v / p.wind - 0.75);
          b.z += (on - b.z) * 0.0004;
          const y = b.f(b.w()) * b.z * 0.25 * p.whistle;
          L[i] += y * gl; R[i] += y * gr;
        }
      }
    }
    const hp = [d.biquad('highpass', 30, 0.7), d.biquad('highpass', 30, 0.7)];
    for (let i = 0; i < n; i++) { L[i] = hp[0](L[i]); R[i] = hp[1](R[i]); }
    const m = d.sec(p.seconds);
    return [d.loopify(L, m, x), d.loopify(R, m, x)];
  },
};
