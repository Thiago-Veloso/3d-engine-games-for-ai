const tables = new Map();

function table(n) {
  let t = tables.get(n);
  if (t) return t;
  const rev = new Uint32Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  const bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = -Math.sin((2 * Math.PI * i) / n); }
  t = { rev, cos, sin };
  tables.set(n, t);
  return t;
}

export function fft(re, im, inverse = false) {
  const n = re.length;
  if (n & (n - 1)) throw new Error(`fft size ${n} is not a power of two`);
  const { rev, cos, sin } = table(n), s = inverse ? -1 : 1;
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = cos[k], wi = s * sin[k], a = i + j, b = a + half;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

export const nextPow2 = (n) => 1 << Math.ceil(Math.log2(Math.max(1, n)));

export function convolve(x, h, outLength = x.length + h.length - 1) {
  if (!x.length || !h.length) return new Float32Array(outLength);
  const out = new Float32Array(outLength);
  if (h.length < 64 || x.length < 64) {
    for (let i = 0; i < x.length; i++) { const v = x[i]; if (v === 0) continue; for (let j = 0; j < h.length && i + j < outLength; j++) out[i + j] += v * h[j]; }
    return out;
  }
  const block = Math.min(nextPow2(h.length), 1 << 16), n = nextPow2(block + h.length), seg = n - h.length + 1;
  const hr = new Float64Array(n), hi = new Float64Array(n);
  for (let i = 0; i < h.length; i++) hr[i] = h[i];
  fft(hr, hi);
  const xr = new Float64Array(n), xi = new Float64Array(n);
  for (let at = 0; at < x.length && at < outLength; at += seg) {
    xr.fill(0); xi.fill(0);
    const m = Math.min(seg, x.length - at);
    for (let i = 0; i < m; i++) xr[i] = x[at + i];
    fft(xr, xi);
    for (let i = 0; i < n; i++) { const r = xr[i] * hr[i] - xi[i] * hi[i]; xi[i] = xr[i] * hi[i] + xi[i] * hr[i]; xr[i] = r; }
    fft(xr, xi, true);
    const e = Math.min(n, outLength - at);
    for (let i = 0; i < e; i++) out[at + i] += xr[i];
  }
  return out;
}
