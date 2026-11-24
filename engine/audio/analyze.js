import { fft } from './fft.js';

const db = (x, floor = -120) => Math.max(floor, 10 * Math.log10(x + 1e-20));
const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;

function kFilter(sr) {
  let K = Math.tan((Math.PI * 1681.974450955533) / sr), Q = 0.7071752369554196;
  const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const s = [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  K = Math.tan((Math.PI * 38.13547087602444) / sr); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K;
  const h = [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  return (x) => {
    const y = Float64Array.from(x);
    for (const [b0, b1, b2, a1, a2] of [s, h]) {
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < y.length; i++) { const xi = y[i], yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = xi; y2 = y1; y1 = yi; y[i] = yi; }
    }
    return y;
  };
}

export function loudness(channels, sr) {
  const kf = kFilter(sr), w = channels.length > 2 ? [1, 1, 1, 1.41, 1.41] : [1, 1];
  const sq = channels.map((c) => { const y = kf(c); for (let i = 0; i < y.length; i++) y[i] *= y[i]; return y; });
  const n = channels[0].length;
  const blocks = (len, hop) => {
    const out = [];
    const L = Math.min(len, n);
    for (let at = 0; at + L <= n; at += hop) {
      let z = 0;
      for (let c = 0; c < sq.length; c++) { let s = 0; for (let i = at; i < at + L; i++) s += sq[c][i]; z += (w[c] ?? 1) * (s / L); }
      out.push(z);
      if (L < len) break;
    }
    return out;
  };
  const lufs = (z) => -0.691 + 10 * Math.log10(z + 1e-20);
  const mom = blocks(Math.round(0.4 * sr), Math.round(0.1 * sr)), st = blocks(Math.round(3 * sr), Math.round(0.1 * sr));
  const tr = blocks(Math.round(0.1 * sr), Math.round(0.025 * sr));
  const gated = mom.filter((z) => lufs(z) > -70);
  let integrated = -120;
  if (gated.length) {
    const rel = lufs(gated.reduce((a, b) => a + b, 0) / gated.length) - 10, g2 = gated.filter((z) => lufs(z) > rel);
    if (g2.length) integrated = lufs(g2.reduce((a, b) => a + b, 0) / g2.length);
  }
  let range = 0;
  const stg = st.filter((z) => lufs(z) > -70);
  if (stg.length > 1) {
    const rel = lufs(stg.reduce((a, b) => a + b, 0) / stg.length) - 20, v = stg.map(lufs).filter((l) => l > rel).sort((a, b) => a - b);
    if (v.length > 1) range = v[Math.round(0.95 * (v.length - 1))] - v[Math.round(0.1 * (v.length - 1))];
  }
  return { integrated: r1(Math.max(-120, integrated)), transientMax: r1(Math.max(-120, ...tr.map(lufs))), momentaryMax: r1(Math.max(-120, ...mom.map(lufs))), shortTermMax: r1(Math.max(-120, ...st.map(lufs))), range: r1(range) };
}

const SINC = (() => {
  const taps = 12, ph = 4, k = [];
  for (let p = 0; p < ph; p++) {
    const row = [];
    for (let t = -taps / 2 + 1; t <= taps / 2; t++) {
      const x = t - p / ph, s = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x), win = 0.5 + 0.5 * Math.cos((Math.PI * x) / (taps / 2));
      row.push(s * win);
    }
    k.push(row);
  }
  return k;
})();
export function truePeak(channels) {
  let peak = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) {
    peak = Math.max(peak, Math.abs(c[i]));
    for (let p = 1; p < 4; p++) {
      let s = 0;
      const row = SINC[p];
      for (let t = 0; t < row.length; t++) { const j = i + t - 5; if (j >= 0 && j < c.length) s += c[j] * row[t]; }
      if (Math.abs(s) > peak) peak = Math.abs(s);
    }
  }
  return peak;
}

function hann(n) { const w = new Float64Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); return w; }

export function powerSpectrum(c, size = 8192) {
  const n = Math.min(size, 1 << Math.floor(Math.log2(Math.max(64, c.length)))), win = hann(n), hop = n >> 1, p = new Float64Array(n / 2 + 1);
  let frames = 0, wsum = 0;
  for (let i = 0; i < n; i++) wsum += win[i] * win[i];
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let at = 0; at + n <= Math.max(n, c.length); at += hop) {
    for (let i = 0; i < n; i++) { re[i] = (c[at + i] || 0) * win[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k <= n / 2; k++) p[k] += ((re[k] * re[k] + im[k] * im[k]) * (k === 0 || k === n / 2 ? 1 : 2)) / (wsum * n);
    frames++;
  }
  for (let k = 0; k < p.length; k++) p[k] /= frames;
  return { power: p, size: n };
}

export const THIRD_OCTAVES = [25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000];

export function spectrum(channels, sr) {
  const mono = mix(channels), { power: p, size: n } = powerSpectrum(mono), hz = sr / n, total = p.reduce((a, b) => a + b, 0) || 1e-20;
  const bands = {};
  for (const f of THIRD_OCTAVES) {
    if (f > sr / 2) break;
    const lo = f / Math.pow(2, 1 / 6), hi = f * Math.pow(2, 1 / 6);
    let s = 0;
    for (let k = Math.ceil(lo / hz); k <= Math.min(p.length - 1, Math.floor(hi / hz)); k++) s += p[k];
    bands[f >= 1000 ? `${f / 1000}k` : String(f)] = Math.round(db(s));
  }
  let cen = 0, acc = 0, roll = 0, lg = 0, ar = 0, cnt = 0;
  for (let k = 1; k < p.length; k++) { cen += k * hz * p[k]; }
  for (let k = 1; k < p.length; k++) { acc += p[k]; if (!roll && acc >= 0.85 * total) roll = k * hz; }
  for (let k = Math.ceil(30 / hz); k < Math.min(p.length, 16000 / hz); k++) { lg += Math.log(p[k] + 1e-20); ar += p[k]; cnt++; }
  const split = (a, b) => { let s = 0; for (let k = Math.ceil(a / hz); k < Math.min(p.length, b / hz); k++) s += p[k]; return Math.round((100 * s) / total); };
  const peaks = [];
  for (let k = 2; k < p.length - 2; k++) {
    if (p[k] > p[k - 1] && p[k] >= p[k + 1] && p[k] > p[k - 2] && p[k] >= p[k + 2] && k * hz > 20) {
      const a = Math.log(p[k - 1] + 1e-30), b = Math.log(p[k] + 1e-30), c = Math.log(p[k + 1] + 1e-30), d = 0.5 * (a - c) / (a - 2 * b + c || 1e-9);
      peaks.push({ hz: Math.round((k + d) * hz), db: Math.round(db(p[k])) });
    }
  }
  peaks.sort((a, b) => b.db - a.db);
  const top = [];
  for (const pk of peaks) { if (top.length >= 8) break; if (top.every((t) => Math.abs(Math.log2(t.hz / pk.hz)) > 0.08)) top.push(pk); }
  return {
    centroidHz: Math.round(cen / total), rolloff85Hz: Math.round(roll), flatness: r3(Math.exp(lg / Math.max(1, cnt)) / (ar / Math.max(1, cnt) + 1e-20)),
    energy: { sub: split(0, 60), low: split(60, 250), lowMid: split(250, 1000), mid: split(1000, 4000), high: split(4000, 10000), air: split(10000, sr / 2) },
    peaks: top, bandsDb: bands,
  };
}

export function mix(channels) {
  if (channels.length === 1) return channels[0];
  const m = new Float32Array(channels[0].length);
  for (const c of channels) for (let i = 0; i < m.length; i++) m[i] += c[i] / channels.length;
  return m;
}

export function envelope(c, sr, step = 0.01) {
  const win = Math.max(1, Math.round(step * sr)), env = [];
  for (let i = 0; i < c.length; i += win) { let q = 0; const e = Math.min(c.length, i + win); for (let j = i; j < e; j++) q += c[j] * c[j]; env.push(db(q / (e - i))); }
  return env;
}

export function onsets(c, sr, { rise = 9, floor = -60 } = {}) {
  const step = 0.005, env = envelope(c, sr, step), out = [];
  const peak = Math.max(...env);
  for (let i = 0; i < env.length; i++) {
    const before = Math.min(env[i - 4] ?? -120, env[i - 3] ?? -120, env[i - 2] ?? -120);
    if (env[i] > floor && env[i] > peak - 50 && env[i] - before >= rise && (!out.length || i * step - out[out.length - 1].t > 0.04)) {
      let j = i; while (j + 1 < env.length && env[j + 1] > env[j]) j++;
      out.push({ t: r3(i * step), db: Math.round(env[j]) });
    }
  }
  return out;
}

function activeRms(env, top) {
  let s = 0, k = 0;
  for (const e of env) if (e > top - 40) { s += Math.pow(10, e / 10); k++; }
  return Math.sqrt(s / Math.max(1, k));
}

export function analyze(channels, sr, { loop = false, step = 0.05 } = {}) {
  const n = channels[0].length, seconds = n / sr, mono = mix(channels);
  let peak = 0, sq = 0, dc = 0, clipped = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > peak) peak = a; sq += c[i] * c[i]; dc += c[i]; if (a >= 0.999) clipped++; }
  const rms = Math.sqrt(sq / (n * channels.length));
  const env10 = envelope(mono, sr, 0.01), top = Math.max(...env10), at = env10.indexOf(top);
  const below = (d) => { for (let i = env10.length - 1; i > at; i--) if (env10[i] > top - d) return r3(((i + 1 - at) * 0.01)); return 0; };
  const firstAbove = env10.findIndex((e) => e > top - 40);
  const tp = truePeak(channels);
  const r = {
    seconds: r3(seconds), sampleRate: sr, channels: channels.length,
    peak: r3(peak), peakDb: r1(20 * Math.log10(peak + 1e-12)), truePeakDb: r1(20 * Math.log10(tp + 1e-12)), rmsDb: r1(20 * Math.log10(rms + 1e-12)),
    crestDb: r1(20 * Math.log10((peak + 1e-12) / (activeRms(env10, top) + 1e-12))), dcOffset: +(dc / (n * channels.length)).toExponential(1), clippedSamples: clipped,
    lufs: loudness(channels, sr),
    floorDb: (() => { const e = envelope(mono, sr, 0.05).slice(0, -1).sort((x, y) => x - y); return e.length ? Math.round(e[Math.floor(e.length * 0.05)]) : -120; })(),
    attack: { startS: r3(Math.max(0, firstAbove) * 0.01), peakS: r3(at * 0.01) },
    decay: { to20dbS: below(20), to40dbS: below(40), to60dbS: below(60), tailDb: Math.round(env10[env10.length - 1] - top) },
    onsets: onsets(mono, sr).slice(0, 32),
    ...spectrum(channels, sr),
    envelopeDb: envelope(mono, sr, step).map(Math.round),
  };
  if (channels.length === 2) {
    const [L, R] = channels;
    let lr = 0, ll = 0, rr = 0, ms = 0, ss = 0;
    for (let i = 0; i < n; i++) { lr += L[i] * R[i]; ll += L[i] * L[i]; rr += R[i] * R[i]; const m = L[i] + R[i], s = L[i] - R[i]; ms += m * m; ss += s * s; }
    r.stereo = { correlation: r3(lr / Math.sqrt(ll * rr + 1e-20)), widthDb: r1(Math.max(-60, 10 * Math.log10((ss + 1e-20) / (ms + 1e-20)))), balanceDb: r1(10 * Math.log10((rr + 1e-20) / (ll + 1e-20))) };
  }
  if (loop) {
    let diff = 0;
    for (let i = 1; i < n; i++) diff += Math.abs(mono[i] - mono[i - 1]);
    diff /= n;
    const w = Math.round(0.05 * sr), lv = (a) => { let q = 0; for (let i = a; i < a + w; i++) q += mono[i] * mono[i]; return db(q / w); };
    r.loop = { seamJump: r3(Math.abs(mono[n - 1] - mono[0]) / (diff + 1e-12)), seamLevelDb: r1(lv(0) - lv(n - w)) };
  }
  return r;
}

export function spectrogram(channels, sr, { columns = 900, rows = 240, fmin = 20, fmax = 20000, size = 2048 } = {}) {
  const c = mix(channels), n = c.length, win = hann(size), re = new Float64Array(size), im = new Float64Array(size);
  fmax = Math.min(fmax, sr / 2);
  const cols = Math.max(1, Math.min(columns, Math.ceil(n / 64))), data = new Float32Array(cols * rows), hz = sr / size;
  const lo = Math.log(fmin), hi = Math.log(fmax);
  let wsum = 0; for (let i = 0; i < size; i++) wsum += win[i] * win[i];
  for (let x = 0; x < cols; x++) {
    const center = Math.round(((x + 0.5) / cols) * n);
    for (let i = 0; i < size; i++) { re[i] = (c[center - size / 2 + i] || 0) * win[i]; im[i] = 0; }
    fft(re, im);
    for (let y = 0; y < rows; y++) {
      const f0 = Math.exp(lo + ((hi - lo) * y) / rows), f1 = Math.exp(lo + ((hi - lo) * (y + 1)) / rows);
      const k0 = Math.max(1, Math.floor(f0 / hz)), k1 = Math.max(k0, Math.min(size / 2, Math.floor(f1 / hz)));
      let s = 0;
      for (let k = k0; k <= k1; k++) s += re[k] * re[k] + im[k] * im[k];
      data[x * rows + y] = db((2 * s) / (k1 - k0 + 1) / (wsum * size) * Math.max(1, (f1 - f0) / hz));
    }
  }
  return { columns: cols, rows, fmin, fmax, data };
}
