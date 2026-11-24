const TAU = Math.PI * 2;

export function biquadCoefficients(type, freq, q = 0.707, gain = 0, sr = 48000) {
  const w = (TAU * Math.min(Math.max(freq, 1), sr * 0.4999)) / sr, cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * Math.max(q, 1e-4)), A = Math.pow(10, gain / 40), sA = 2 * Math.sqrt(A) * al;
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'lowpass': b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case 'highpass': b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case 'bandpass': b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case 'notch': b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case 'allpass': b0 = 1 - al; b1 = -2 * cw; b2 = 1 + al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case 'peaking': b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; break;
    case 'lowshelf': b0 = A * (A + 1 - (A - 1) * cw + sA); b1 = 2 * A * (A - 1 - (A + 1) * cw); b2 = A * (A + 1 - (A - 1) * cw - sA); a0 = A + 1 + (A - 1) * cw + sA; a1 = -2 * (A - 1 + (A + 1) * cw); a2 = A + 1 + (A - 1) * cw - sA; break;
    case 'highshelf': b0 = A * (A + 1 + (A - 1) * cw + sA); b1 = -2 * A * (A - 1 + (A + 1) * cw); b2 = A * (A + 1 + (A - 1) * cw - sA); a0 = A + 1 - (A - 1) * cw + sA; a1 = 2 * (A - 1 - (A + 1) * cw); a2 = A + 1 - (A - 1) * cw - sA; break;
    default: throw new Error(`biquad type "${type}": lowpass, highpass, bandpass, notch, allpass, peaking, lowshelf, highshelf`);
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

export function biquad(type, freq, q = 0.707, gain = 0, sr = 48000) {
  let b0, b1, b2, a1, a2, x1 = 0, x2 = 0, y1 = 0, y2 = 0, cur = { freq, q, gain };
  const set = (f = cur.freq, Q = cur.q, g = cur.gain) => { cur = { freq: f, q: Q, gain: g }; [b0, b1, b2, a1, a2] = biquadCoefficients(type, f, Q, g, sr); return run; };
  const run = (x) => { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  run.set = set;
  run.process = (buf) => { for (let i = 0; i < buf.length; i++) buf[i] = run(buf[i]); return buf; };
  run.reset = () => { x1 = x2 = y1 = y2 = 0; return run; };
  set(freq, q, gain);
  return run;
}

export function svf(mode = 'lowpass', freq = 1000, q = 0.707, sr = 48000) {
  let ic1 = 0, ic2 = 0, g, k, a1, a2, a3, f0 = freq, q0 = q;
  const set = (f = f0, Q = q0) => { f0 = f; q0 = Q; g = Math.tan((Math.PI * Math.min(Math.max(f, 1), sr * 0.49)) / sr); k = 1 / Math.max(Q, 1e-3); a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2; return run; };
  const out = { lp: 0, bp: 0, hp: 0, notch: 0, peak: 0 };
  const run = (x) => {
    const v3 = x - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    out.lp = v2; out.bp = v1; out.hp = x - k * v1 - v2; out.notch = x - k * v1; out.peak = v2 - out.hp;
    return mode === 'lowpass' ? v2 : mode === 'bandpass' ? v1 * k : mode === 'highpass' ? out.hp : mode === 'notch' ? out.notch : mode === 'peak' ? out.peak : v2;
  };
  run.set = set; run.out = out;
  run.process = (buf) => { for (let i = 0; i < buf.length; i++) buf[i] = run(buf[i]); return buf; };
  set(freq, q);
  return run;
}

export function onePole(mode = 'lowpass', freq = 1000, sr = 48000) {
  let z = 0, a = 0;
  const set = (f) => { a = Math.exp((-TAU * Math.min(Math.max(f, 0.01), sr * 0.49)) / sr); return run; };
  const run = (x) => { z = x + a * (z - x); return mode === 'highpass' ? x - z : z; };
  run.set = set;
  run.process = (buf) => { for (let i = 0; i < buf.length; i++) buf[i] = run(buf[i]); return buf; };
  set(freq);
  return run;
}

export function dcBlock(freq = 15, sr = 48000) {
  const R = Math.exp((-TAU * freq) / sr);
  let x1 = 0, y1 = 0;
  const run = (x) => { const y = x - x1 + R * y1; x1 = x; y1 = y; return y; };
  run.process = (buf) => { for (let i = 0; i < buf.length; i++) buf[i] = run(buf[i]); return buf; };
  return run;
}

export function smoother(seconds = 0.01, sr = 48000) {
  const a = Math.exp(-1 / Math.max(1, seconds * sr));
  let z = null;
  return (x) => { z = z === null ? x : x + a * (z - x); return z; };
}

export function filterBank(bands, sr = 48000) {
  const fs = bands.map(([type, f, q, g]) => biquad(type, f, q, g, sr));
  const run = (x) => { for (const f of fs) x = f(x); return x; };
  run.process = (buf) => { for (let i = 0; i < buf.length; i++) buf[i] = run(buf[i]); return buf; };
  return run;
}
