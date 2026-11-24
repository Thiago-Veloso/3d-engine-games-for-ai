import { processChain, fx } from './effects.js';
import { biquad } from './filters.js';
import { renderRecipe } from './synth.js';
import { resample } from './live.js';
import { spatialize } from './spatial.js';

function order(buses) {
  const names = Object.keys(buses), deps = new Map(names.map((n) => [n, new Set()]));
  for (const [n, b] of Object.entries(buses)) {
    if (n !== 'master') deps.get(b.parent || 'master').add(n);
    for (const to of Object.keys(b.sends || {})) deps.get(to)?.add(n);
    if (b.duck) deps.get(n).add(b.duck.by);
  }
  const out = [], seen = new Set(), visiting = new Set();
  const visit = (n) => {
    if (seen.has(n)) return;
    if (visiting.has(n)) throw new Error(`audio buses form a loop at "${n}"`);
    visiting.add(n);
    for (const d of deps.get(n) || []) visit(d);
    visiting.delete(n); seen.add(n); out.push(n);
  };
  names.forEach(visit);
  return out;
}

export function sourceOf(e, sr) {
  if (e.channels) return e.sampleRate && e.sampleRate !== sr ? e.channels.map((c) => resample(c, e.sampleRate, sr)) : e.channels;
  const s = renderRecipe(e.sound, e.params || {});
  return s.sampleRate !== sr ? s.channels.map((c) => resample(c, s.sampleRate, sr)) : s.channels;
}

export function renderMix({ buses = {}, events = [], seconds, sr = 48000, safety = true, listener = { position: [0, 1.7, 0], yaw: 0, pitch: 0 }, place } = {}) {
  const all = { master: {}, ...buses };
  const n = Math.round(seconds * sr), input = {}, faded = {};
  for (const name of Object.keys(all)) input[name] = [new Float32Array(n), new Float32Array(n)];
  for (const e of events) {
    let src = sourceOf(e, sr);
    if (src.length === 1) src = [src[0], src[0]];
    let chs = [Float32Array.from(src[0]), Float32Array.from(src[1])];
    const at = Math.round((e.at || 0) * sr), vol = e.volume ?? 1;
    if (place && e.position) chs = place(chs, e, sr);
    else if (e.position) {
      const t0 = e.at || 0, pos = typeof e.position === 'function' ? (t) => e.position(t + t0) : e.position, lis = typeof listener === 'function' ? (t) => listener(t + t0) : listener;
      const occ = typeof e.occlusion === 'function' ? (t) => e.occlusion(t + t0) : e.occlusion;
      chs = spatialize(chs[0], { ...e, volume: 1, sr, listener: lis, position: pos, occlusion: occ });
    }
    else if (e.pan !== undefined) { const a = ((Math.max(-1, Math.min(1, e.pan)) + 1) * Math.PI) / 4; chs = [chs[0].map((x) => x * Math.cos(a)), chs[1].map((x) => x * Math.sin(a))]; }
    if (e.effects?.length) chs = processChain(chs, e.effects, sr);
    const add = (dst, g) => { for (let c = 0; c < 2; c++) for (let i = 0; i < chs[c].length && at + i < n; i++) if (at + i >= 0) dst[c][at + i] += chs[c][i] * g; };
    add(input[e.bus || 'master'], vol);
    for (const [to, g] of Object.entries(e.sends || {})) add(input[to], vol * g);
  }
  for (const name of order(all)) {
    const b = all[name], fxs = [...(b.effects || [])];
    let chs = input[name];
    if (b.duck) chs = processChain(chs, fxs, sr), chs = fx.compressor(chs, { threshold: b.duck.threshold ?? -36, ratio: b.duck.ratio ?? 8, attack: b.duck.attack ?? 0.01, release: b.duck.release ?? 0.35, knee: b.duck.knee ?? 6, detector: 'rms', rms: 0.02 }, sr, faded[b.duck.by]);
    else chs = processChain(chs, fxs, sr);
    for (const c of chs) {
      if (b.highpass) biquad('highpass', b.highpass, 0.707, 0, sr).process(c);
      if (b.lowpass) biquad('lowpass', b.lowpass, 0.707, 0, sr).process(c);
      const g = b.mute ? 0 : b.volume ?? 1;
      for (let i = 0; i < c.length; i++) c[i] *= g;
    }
    faded[name] = chs;
    if (name !== 'master') { const p = input[b.parent || 'master']; for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) p[c][i] += chs[c][i]; }
    for (const [to, g] of Object.entries(b.sends || {})) for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) input[to][c][i] += chs[c][i] * g;
  }
  const out = faded.master;
  return { channels: safety ? fx.limiter(out, { ceiling: -1 }, sr) : out, sampleRate: sr, buses: faded };
}
