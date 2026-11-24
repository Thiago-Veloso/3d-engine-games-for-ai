import { fft, nextPow2 } from './fft.js';

const TAU = Math.PI * 2;

function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

export function osc(type = 'sine', { freq = 440, phase = 0, width = 0.5, sr = 48000 } = {}) {
  let t = phase % 1, tri = 0, f = freq;
  const run = (fr = f, pw = width) => {
    f = fr;
    const dt = Math.min(0.49, Math.abs(fr) / sr);
    let y;
    if (type === 'sine') y = Math.sin(TAU * t);
    else if (type === 'saw') y = 2 * t - 1 - blep(t, dt);
    else {
      y = (t < pw ? 1 : -1) + blep(t, dt) - blep((t - pw + 1) % 1, dt);
      if (type === 'triangle') { tri = dt * 4 * y + (1 - dt * 0.05) * tri; y = tri; }
    }
    t += dt; if (t >= 1) t -= 1;
    return y;
  };
  run.reset = (p = 0) => { t = p % 1; tri = 0; return run; };
  return run;
}

export function wavetable(harmonics, { sr = 48000, size = 2048 } = {}) {
  const amps = typeof harmonics === 'function' ? Array.from({ length: size / 2 - 1 }, (_, i) => harmonics(i + 1)) : harmonics;
  const levels = [];
  for (let top = size / 2 - 1; top >= 1; top = Math.floor(top / 2)) {
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let h = 1; h <= Math.min(top, amps.length); h++) {
      const a = amps[h - 1];
      const [m, p] = Array.isArray(a) ? a : [a, 0];
      re[h] = (m * Math.cos(p)) * size / 2; im[h] = -(m * Math.sin(p)) * size / 2;
      re[size - h] = re[h]; im[size - h] = -im[h];
    }
    fft(re, im, true);
    let peak = 0; for (const x of re) peak = Math.max(peak, Math.abs(x));
    levels.push({ top, data: Float32Array.from(re, (x) => x / (peak || 1)) });
    if (top === 1) break;
  }
  return ({ freq = 440, phase = 0 } = {}) => {
    let t = phase % 1;
    return (fr = freq) => {
      const maxH = (sr / 2) / Math.max(1, Math.abs(fr));
      let L = levels[levels.length - 1];
      for (const l of levels) if (l.top <= maxH) { L = l; break; }
      const x = t * size, i = Math.floor(x), u = x - i, d = L.data, y = d[i] + (d[(i + 1) % size] - d[i]) * u;
      t += fr / sr; t -= Math.floor(t);
      return y;
    };
  };
}

export function operator({ freq = 440, phase = 0, sr = 48000 } = {}) {
  let t = phase;
  const run = (fr = freq, pm = 0) => { const y = Math.sin(TAU * t + pm); t += fr / sr; t -= Math.floor(t); return y; };
  return run;
}

export function velvet(r, density = 2000, sr = 48000) {
  const period = sr / density;
  let next = 0, i = 0, pos = Math.floor(r() * period), sign = r() < 0.5 ? -1 : 1;
  return () => {
    let y = 0;
    if (i === next + pos) { y = sign; }
    i++;
    if (i >= next + period) { next += period; pos = Math.floor(r() * period); sign = r() < 0.5 ? -1 : 1; }
    return y;
  };
}

export function dust(r, rate = 10, sr = 48000) {
  return (rt = rate) => (r() < rt / sr ? (r() * 2 - 1) : 0);
}

export function events(r, { seconds, rate = 10, at = 0, regular = 0, cluster = 0, clusterSize = 3, clusterSpread = 0.03, rateAt } = {}) {
  const out = [], end = at + seconds;
  let peak = rate;
  if (rateAt) { peak = 0; for (let k = 0; k <= 400; k++) peak = Math.max(peak, rateAt(at + (seconds * k) / 400)); peak *= 1.05; }
  if (!(peak > 0)) return out;
  let t = at;
  while (true) {
    t += (1 - regular) * (-Math.log(1 - r() * 0.9999) / peak) + regular / peak;
    if (t >= end) break;
    if (rateAt && r() * peak > rateAt(t)) continue;
    out.push(t);
    if (cluster && r() < cluster) { const k = 1 + Math.floor(r() * clusterSize); for (let j = 0; j < k; j++) { const u = t + r() * clusterSpread; if (u < end) out.push(u); } }
  }
  return out.sort((a, b) => a - b);
}

export function shapedNoise(r, seconds, shape, { sr = 48000, channels = 1, coherence = 0 } = {}) {
  const n = nextPow2(Math.round(seconds * sr)), hz = sr / n, mag = new Float64Array(n / 2 + 1);
  for (let k = 1; k < n / 2; k++) mag[k] = Math.max(0, shape(k * hz));
  const base = Array.from({ length: n / 2 + 1 }, () => r() * TAU);
  const outs = [];
  for (let c = 0; c < channels; c++) {
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let k = 1; k < n / 2; k++) {
      const ph = c === 0 ? base[k] : base[k] * coherence + r() * TAU * (1 - coherence), a = mag[k] * (0.5 + r());
      re[k] = a * Math.cos(ph); im[k] = a * Math.sin(ph); re[n - k] = re[k]; im[n - k] = -im[k];
    }
    fft(re, im, true);
    let s = 0; for (let i = 0; i < n; i++) s += re[i] * re[i];
    const g = 0.25 / Math.sqrt(s / n + 1e-30);
    outs.push(Float32Array.from(re, (x) => x * g));
  }
  return channels === 1 ? outs[0] : outs;
}

export function spectralSlope(dbPerOctave, { from = 20, to = 20000, ref = 1000, lowCut = 0, highCut = 0 } = {}) {
  return (f) => {
    if (f < from || f > to) return 0;
    let a = Math.pow(f / ref, dbPerOctave / 6.0206);
    if (lowCut) a *= 1 / Math.sqrt(1 + Math.pow(lowCut / f, 4));
    if (highCut) a *= 1 / Math.sqrt(1 + Math.pow(f / highCut, 4));
    return a;
  };
}
