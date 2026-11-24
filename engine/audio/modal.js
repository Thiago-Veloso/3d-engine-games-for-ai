const TAU = Math.PI * 2;
const BAR = [4.730041, 7.853205, 10.995608, 14.137165, 17.278760];
const BESSEL = [[2.4048, 0], [3.8317, 1], [5.1356, 2], [5.5201, 0], [6.3802, 3], [7.0156, 1], [7.5883, 4], [8.4172, 2], [8.6537, 0], [8.7715, 5], [9.7610, 3], [9.9361, 6], [10.1735, 1], [11.0647, 4], [11.0864, 7], [11.6198, 2], [11.7915, 0], [12.2251, 8], [12.3386, 5], [13.0152, 3]];

export const modes = {
  bar(f0, n = 8) {
    const b = (i) => (i < BAR.length ? BAR[i] : ((2 * i + 3) * Math.PI) / 2);
    return Array.from({ length: n }, (_, i) => ({ f: f0 * (b(i) / BAR[0]) ** 2, gain: 1 }));
  },
  harmonic(f0, n = 12, { stretch = 0, slope = 0 } = {}) {
    return Array.from({ length: n }, (_, i) => ({ f: f0 * (i + 1) * Math.sqrt(1 + stretch * (i + 1) ** 2), gain: Math.pow(i + 1, -slope) }));
  },
  membrane(f0, n = 12) {
    return BESSEL.slice(0, n).map(([z, m]) => ({ f: (f0 * z) / BESSEL[0][0], gain: m === 0 ? 1 : 0.7 }));
  },
  plate(f0, { aspect = 1.4, n = 24 } = {}) {
    const out = [];
    for (let i = 1; i <= 12; i++) for (let j = 1; j <= 12; j++) out.push({ f: (i * i + (j * j) / (aspect * aspect)), gain: 1 / Math.sqrt(i * j) });
    out.sort((a, b) => a.f - b.f);
    const base = out[0].f;
    return out.slice(0, n).map((m) => ({ f: (f0 * m.f) / base, gain: m.gain }));
  },
  cloud(r, { from = 100, to = 4000, count = 40, tilt = -3 } = {}) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const u = (i + r()) / count, f = from * Math.pow(to / from, u);
      out.push({ f, gain: Math.pow(f / from, tilt / 6.0206) * (0.3 + 0.7 * r()) });
    }
    return out;
  },
  strike(list, position = 0.3) {
    return list.map((m, i) => ({ ...m, gain: (m.gain ?? 1) * Math.abs(Math.sin((i + 1) * Math.PI * position)) }));
  },
  vary(list, r, { freq = 0.01, gain = 0.3, decay = 0.1, phase = 0 } = {}) {
    return list.map((m) => ({ ...m, f: m.f * (1 + freq * (r() * 2 - 1)), gain: (m.gain ?? 1) * (1 + gain * (r() * 2 - 1)), t60: m.t60 && m.t60 * (1 + decay * (r() * 2 - 1)), phase: phase ? (r() * 2 - 1) * phase * Math.PI : m.phase }));
  },
  radiate(list, corner = 600, order = 1) {
    return list.map((m) => { const x = Math.pow(m.f / corner, order); return { ...m, gain: (m.gain ?? 1) * x / Math.sqrt(1 + x * x) }; });
  },
  damp(list, t60) {
    return list.map((m) => ({ ...m, t60: m.t60 ?? (typeof t60 === 'function' ? t60(m.f) : t60) }));
  },
};

export function lossFactor(eta, { min = 0.005, max = 30 } = {}) {
  return (f) => Math.min(max, Math.max(min, 2.2 / (eta * f)));
}

export function rayleigh([f1, t1], [f2, t2], { min = 0.002, max = 30 } = {}) {
  const b = (1 / t2 - 1 / t1) / (f2 * f2 - f1 * f1), a = Math.max(0, 1 / t1 - b * f1 * f1);
  return (f) => Math.min(max, Math.max(min, 1 / (a + b * f * f)));
}

export function contact(seconds = 0.001, { shape = 1.5, sr = 48000 } = {}) {
  const n = Math.max(1, Math.round(seconds * sr)), out = new Float32Array(n);
  let s = 0;
  for (let i = 0; i < n; i++) { out[i] = Math.pow(Math.sin((Math.PI * (i + 0.5)) / n), shape); s += out[i]; }
  for (let i = 0; i < n; i++) out[i] /= s;
  return out;
}

export function scrape(r, { seconds = 1, speed = 0.3, roughness = 1, grain = 0.0004, stick = 0, sr = 48000 } = {}) {
  const sp = typeof speed === 'function' ? speed : () => speed;
  const n = Math.round(seconds * sr), out = new Float32Array(n);
  let x = 0, dist = 0;
  for (let i = 0; i < n; i++) dist += Math.abs(sp(i / sr)) / sr;
  const cells = Math.ceil(dist / grain) + 4, prof = new Float32Array(cells);
  let a = 0, b = 0;
  for (let i = 0; i < cells; i++) { const w = r() * 2 - 1; a = 0.9 * a + w; b = 0.5 * b + w; prof[i] = (a * 0.25 + b * 0.75) * roughness; }
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(sp(i / sr));
    x += v / sr;
    const c = x / grain, k = Math.floor(c), u = c - k, h = prof[k] + (prof[k + 1] - prof[k]) * (u * u * (3 - 2 * u));
    out[i] = (h - prev) * sr * grain * 0.02;
    prev = h;
    if (stick && r() < (stick * v) / sr * 400) out[i] += (r() * 0.6 + 0.4) * v * 0.6;
  }
  return out;
}

export function bounces({ velocity = 3, restitution = 0.4, count = 6, gravity = 9.81, minVelocity = 0.05, at = 0 } = {}) {
  const out = [];
  let t = at, v = velocity;
  for (let i = 0; i < count && v > minVelocity; i++) { out.push({ t, v }); v *= restitution; t += (2 * v) / gravity; }
  return out;
}

export function modal(list, { excitation, hits, seconds, sr = 48000, gain = 1, out, phase: phaseAll = 'cos' } = {}) {
  const exc = excitation || Float32Array.of(1);
  const events = hits || [{ t: 0, v: 1 }];
  let maxT = 0;
  for (const m of list) maxT = Math.max(maxT, (m.t60 ?? 1) * 1.2);
  const end = events.reduce((e, h) => Math.max(e, h.t), 0);
  const n = out ? out.length : Math.round((seconds ?? end + maxT + exc.length / sr) * sr);
  const y = out || new Float32Array(n);
  const drive = new Float32Array(n);
  let last = 0;
  for (const h of events) {
    const at = Math.round(h.t * sr), e = h.excitation || exc, g = h.v ?? 1;
    for (let i = 0; i < e.length && at + i < n; i++) drive[at + i] += e[i] * g;
    last = Math.max(last, at + e.length);
  }
  for (const m of list) {
    if (m.f >= sr * 0.48 || m.f <= 0) continue;
    const w = (TAU * m.f) / sr, R = Math.exp(-6.907755 / (Math.max(1e-4, m.t60 ?? 1) * sr)), c1 = 2 * R * Math.cos(w), c2 = -R * R, b = (m.gain ?? 1) * gain, rc = R * Math.cos(w), sw = Math.sin(w), ph = typeof m.phase === 'number' ? m.phase : (m.phase ?? phaseAll) === 'sine' ? Math.PI / 2 : typeof phaseAll === 'number' ? phaseAll : 0, pc = Math.cos(ph), ps = Math.sin(ph);
    const stop = Math.min(n, last + Math.round((m.t60 ?? 1) * 1.3 * sr));
    let y1 = 0, y2 = 0;
    const first = events.length ? Math.max(0, Math.round(Math.min(...events.map((h) => h.t)) * sr)) : 0;
    for (let i = first; i < stop; i++) {
      const v = drive[i] * b + c1 * y1 + c2 * y2;
      y2 = y1; y1 = v;
      y[i] += pc * (v - rc * y2) + ps * v * sw;
    }
  }
  return y;
}
