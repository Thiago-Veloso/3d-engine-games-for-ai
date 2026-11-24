import { footstepWood } from './footsteps.js';
import { rainOnRoof } from './rain-roof.js';

export const knock = {
  level: { lufs: -20 },
  render(p, r, d) {
    const m = d.modes.radiate(d.modes.damp(d.modes.vary([...d.modes.bar(r.range(380, 420), 5), ...d.modes.cloud(r, { from: 600, to: 6000, count: 30, tilt: -3 })], r, { phase: 0.5 }), d.lossFactor(0.05)), 500, 1);
    return d.modal(m, { hits: [{ t: 0.005, v: 1, excitation: d.contact(0.0005) }, { t: 0.13, v: 0.8, excitation: d.contact(0.0006) }], seconds: 0.5 });
  },
};

export const cart = {
  level: { lufs: -18 },
  defaults: { seconds: 6 },
  render(p, r, d) {
    const n = d.sec(p.seconds), out = new Float32Array(n), axle = d.osc('saw', { freq: 38 }), creak = d.svf('bandpass', 900, 6), w = d.pink(r), lp = d.svf('lowpass', 700, 0.8), wob = d.slow(r, 3);
    const stones = d.events(r, { seconds: p.seconds, rate: 14 });
    let k = 0;
    for (let i = 0; i < n; i++) {
      const t = i / d.SR, rough = 0.6 + 0.4 * wob(t);
      let x = lp(axle(38 * (1 + 0.03 * Math.sin(t * 6))) * 0.5 + w() * 0.8) * rough + creak(w()) * 0.08 * Math.max(0, Math.sin(t * 5.2)) ** 6;
      while (k < stones.length && stones[k] <= t) { x += (r() * 2 - 1) * 0.5; k++; }
      out[i] = x;
    }
    return out;
  },
};

export async function spatialScene(dsp, { renderMix }) {
  const events = [], marks = [];
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    events.push({ at: 0.3 + k * 0.6, sound: knock, params: { variant: k }, position: [Math.sin(a) * 2, 1.6, -Math.cos(a) * 2], refDistance: 1 });
  }
  marks.push({ t: 0.3, label: 'around the head' });
  events.push({ at: 5.4, sound: cart, params: { seconds: 5 }, position: (t) => [-40 + (t - 5.4) * 16, 0.6, -5], refDistance: 3, maxDistance: 80, doppler: 1 });
  marks.push({ t: 5.4, label: 'cart passing, doppler' });
  events.push({ at: 10.6, sound: rainOnRoof, params: { seconds: 6, stereo: true }, volume: 0.12 });
  events.push({ at: 10.6, sound: footstepWood, params: { variant: 1 }, position: [3, 0, -4], refDistance: 1 });
  events.push({ at: 11.4, sound: knock, params: { variant: 9 }, position: [2.5, 1.5, -3], refDistance: 1.5, occlusion: 0 });
  events.push({ at: 12.6, sound: knock, params: { variant: 10 }, position: [2.5, 1.5, -3], refDistance: 1.5, occlusion: 1 });
  marks.push({ t: 11.4, label: 'clear, then behind a wall' });
  return { ...renderMix({ events, seconds: 15 }), marks };
}
