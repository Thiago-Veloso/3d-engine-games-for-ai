export function encodeWav(channels, sampleRate, { bits = 24 } = {}) {
  const nc = channels.length, n = channels[0].length, bytes = bits / 8, float = bits === 32;
  const buf = new ArrayBuffer(44 + n * nc * bytes), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * nc * bytes, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, float ? 3 : 1, true); v.setUint16(22, nc, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nc * bytes, true); v.setUint16(32, nc * bytes, true); v.setUint16(34, bits, true);
  str(36, 'data'); v.setUint32(40, n * nc * bytes, true);
  let o = 44;
  const max = 2 ** (bits - 1) - 1;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nc; c++) {
      const x = Math.max(-1, Math.min(1, channels[c][i] || 0));
      if (float) v.setFloat32(o, channels[c][i] || 0, true);
      else if (bits === 16) v.setInt16(o, Math.round(x * max), true);
      else { const q = Math.round(x * max); v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); }
      o += bytes;
    }
  }
  return new Uint8Array(buf);
}

export function wavLoop(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u.length < 12) return null;
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength), tag = (o) => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let o = 12;
  while (o + 8 <= u.length) {
    const id = tag(o), size = v.getUint32(o + 4, true), d = o + 8;
    if (id === 'smpl' && size >= 36 && v.getUint32(d + 28, true) > 0 && d + 60 <= u.length) return { start: v.getUint32(d + 44, true), end: v.getUint32(d + 48, true) + 1 };
    o = d + size + (size & 1);
  }
  return null;
}

export function decodeWav(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const tag = (o) => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let o = 12, fmt = null;
  while (o + 8 <= u.length) {
    const id = tag(o), size = v.getUint32(o + 4, true), d = o + 8;
    if (id === 'fmt ') fmt = { format: v.getUint16(d, true), channels: v.getUint16(d + 2, true), sampleRate: v.getUint32(d + 4, true), bits: v.getUint16(d + 14, true) };
    if (id === 'fmt ' && fmt.format === 0xfffe && size >= 26) fmt.format = v.getUint16(d + 24, true);
    if (id === 'data') {
      if (!fmt) throw new Error('WAV data before fmt');
      const { channels: nc, bits } = fmt, bytes = bits / 8, n = Math.floor(size / (nc * bytes));
      const float = fmt.format === 3;
      const out = Array.from({ length: nc }, () => new Float32Array(n));
      let p = d;
      for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++, p += bytes) {
        out[c][i] = bits === 8 ? (u[p] - 128) / 128 : bits === 16 ? v.getInt16(p, true) / 32768
          : bits === 24 ? (((u[p] | (u[p + 1] << 8) | (u[p + 2] << 16)) << 8) >> 8) / 8388608
          : float ? v.getFloat32(p, true) : v.getInt32(p, true) / 2147483648;
      }
      return { channels: out, sampleRate: fmt.sampleRate, seconds: n / fmt.sampleRate };
    }
    o = d + size + (size & 1);
  }
  throw new Error('WAV has no data');
}
