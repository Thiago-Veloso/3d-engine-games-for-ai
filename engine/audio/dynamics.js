export function dynamics({ threshold = -18, ratio = 4, knee = 6, attack = 0.005, release = 0.12, makeup = 0, lookahead = 0, detector = 'peak', rms = 0.01, ceiling = null, channels = 2 } = {}, sr = 48000) {
  const limit = ceiling !== null;
  const T = limit ? ceiling : threshold, R = limit ? 1e9 : ratio, K = limit ? 0 : knee;
  const ga = Math.exp(-1 / Math.max(1, attack * sr)), gr = Math.exp(-1 / Math.max(1, release * sr)), gm = Math.exp(-1 / Math.max(1, rms * sr));
  const la = Math.round(lookahead * sr), buf = Array.from({ length: channels }, () => new Float32Array(la + 1));
  let w = 0, ms = 0, red = 0, hold = 0, held = 0;
  const holdN = la;
  const curve = (x) => {
    if (K > 0 && 2 * (x - T) >= -K && 2 * (x - T) <= K) return x + ((1 / R - 1) * (x - T + K / 2) ** 2) / (2 * K);
    return x > T ? T + (x - T) / R : x;
  };
  const state = { reduction: 0 };
  const step = (level) => {
    let lv;
    if (detector === 'rms') { ms = level * level + gm * (ms - level * level); lv = Math.sqrt(ms); } else lv = level;
    const xdb = 20 * Math.log10(lv + 1e-12), want = xdb - curve(xdb);
    let target = want;
    if (holdN) { if (want >= held) { held = want; hold = holdN; } else if (hold > 0) { hold--; target = held; } else held = want; target = Math.max(target, held); }
    red = target > red ? target + ga * (red - target) : target + gr * (red - target);
    state.reduction = red;
    return Math.pow(10, (makeup - red) / 20);
  };
  const frame = (ins, outs, i, side) => {
    let lv = 0;
    const src = side || ins;
    for (let c = 0; c < src.length; c++) { const a = Math.abs(src[c][i]); if (a > lv) lv = a; }
    const g = step(lv);
    for (let c = 0; c < ins.length; c++) {
      if (la) { const b = buf[c]; const y = b[w]; b[w] = ins[c][i]; outs[c][i] = y * g; } else outs[c][i] = ins[c][i] * g;
    }
    if (la) w = (w + 1) % (la + 1);
  };
  const process = (chs, side = null) => { for (let i = 0; i < chs[0].length; i++) frame(chs, chs, i, side); return chs; };
  return { frame, process, state, step };
}

export function shaper(kind = 'tanh', drive = 1, bias = 0) {
  const g = Math.pow(10, drive / 20), off = (x) => x;
  if (typeof kind === 'function') return (x) => kind(x * g);
  const f = kind === 'tanh' ? (x) => Math.tanh(x)
    : kind === 'soft' ? (x) => (Math.abs(x) < 1 ? x - (x * x * x) / 3 : Math.sign(x) * (2 / 3)) * 1.5
    : kind === 'tape' ? (x) => Math.tanh(x + 0.1 * x * x)
    : kind === 'fold' ? (x) => Math.sin(x)
    : kind === 'hard' ? (x) => Math.max(-1, Math.min(1, x)) : off;
  const b = f(bias * g);
  return (x) => (f((x + bias) * g) - b) / Math.max(1, Math.min(g, 4) * 0.8);
}

export function shaperCurve(kind, drive, bias = 0, n = 4096, mix = 1) {
  const s = shaper(kind, drive, bias), c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = s(x) * mix + x * (1 - mix); }
  return c;
}
