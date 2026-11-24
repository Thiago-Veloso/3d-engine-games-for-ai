function oakRail(d, r, f1, eta) {
  return d.modes.damp(d.modes.vary(d.modes.strike(d.modes.bar(f1, 7), r.range(0.08, 0.2)), r, { freq: 0.03, gain: 0.4 }), d.lossFactor(eta));
}

function frame(d, r) {
  const rails = [oakRail(d, r, r.range(140, 165), 0.045), oakRail(d, r, r.range(205, 240), 0.05), oakRail(d, r, r.range(300, 340), 0.055)];
  const joints = d.modes.damp(d.modes.cloud(r, { from: 180, to: 5200, count: 90, tilt: -3 }), d.lossFactor(0.06));
  return d.modes.radiate(d.modes.vary([...rails.flat(), ...joints.map((m) => ({ ...m, gain: m.gain * 1.4 }))], r, { freq: 0, gain: 0, decay: 0, phase: 0.5 }), 700, 1);
}

function floorModes(d, r) {
  const boards = d.modes.damp(d.modes.cloud(r, { from: 75, to: 1400, count: 45, tilt: -6 }), d.lossFactor(0.09));
  const joist = [{ f: r.range(52, 64), t60: 0.1, gain: 0.5 }, { f: r.range(88, 104), t60: 0.08, gain: 0.45 }];
  return d.modes.radiate(d.modes.vary([...boards, ...joist], r, { freq: 0, gain: 0, decay: 0, phase: 0.5 }), 150, 1);
}

export const chairFall = {
  level: { lufs: -16 },
  defaults: { seconds: 2.2, tip: 0.55, restitution: 0.32 },
  render(p, r, d) {
    const sr = d.SR, n = d.sec(p.seconds), out = new Float32Array(n);
    const chair = frame(d, r), floor = floorModes(d, r);
    const tip = p.tip + r.range(-0.05, 0.05);

    const creak = d.scrape(r, { seconds: tip, speed: (t) => 0.02 + 0.25 * (t / tip) ** 2, roughness: 1, grain: 0.0003, stick: 0.6 });
    const legs = d.modes.damp(d.modes.cloud(r, { from: 600, to: 4000, count: 18, tilt: -2 }), d.lossFactor(0.04));
    d.mixInto(out, d.modal(legs, { excitation: creak, seconds: tip + 0.15 }), d.sec(0.02), 0.035);
    d.mixInto(out, d.modal(chair, { excitation: d.contact(0.0008), hits: [{ t: 0, v: 0.05 }], seconds: 0.3 }), d.sec(0.05), 0.8);

    const v = 3.1 + r.range(-0.3, 0.3);
    const main = d.bounces({ velocity: v, restitution: p.restitution + r.range(-0.05, 0.05), count: 4, at: tip });
    const hits = [];
    for (const [k, b] of main.entries()) {
      hits.push({ t: b.t, v: b.v, excitation: d.contact(r.range(0.00035, 0.0006)) });
      const lag = r.range(0.012, 0.03) * (k === 0 ? 1 : 0.6);
      hits.push({ t: b.t + lag, v: b.v * r.range(0.5, 0.8), excitation: d.contact(r.range(0.0005, 0.0009)) });
      if (k === 0) for (let j = 0; j < 4; j++) hits.push({ t: b.t + r.range(0.03, 0.11), v: b.v * r.range(0.04, 0.12), excitation: d.contact(0.0003) });
    }
    const body = d.modal(chair, { hits, seconds: p.seconds });
    const hp = d.biquad('highpass', 90, 0.6);
    for (let i = 0; i < n; i++) out[i] += hp(body[i]) * 2;

    const floorHits = hits.filter((h) => h.v > 0.3).map((h) => ({ ...h, excitation: d.contact(0.0025) }));
    const fl = d.modal(floor, { hits: floorHits, seconds: p.seconds });
    for (let i = 0; i < n; i++) out[i] += fl[i] * 0.45;

    const thump = d.contact(0.006);
    const lp = d.biquad('lowpass', 180, 0.7);
    for (const h of floorHits) {
      const at = Math.round(h.t * sr);
      for (let i = 0; i < 2400 && at + i < n; i++) out[at + i] += lp(i < thump.length ? thump[i] * h.v * 10 : 0) * 1;
    }

    const dirt = d.white(r), dhp = d.biquad('highpass', 2500, 0.7);
    for (const h of hits) {
      const at = Math.round(h.t * sr), len = Math.round(sr * 0.006);
      for (let i = 0; i < len && at + i < n; i++) out[at + i] += dhp(dirt()) * h.v * 0.25 * Math.exp(-i / (len * 0.2));
    }
    return d.dcBlock().process(out);
  },
};
