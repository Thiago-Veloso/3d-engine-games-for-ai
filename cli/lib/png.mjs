// PNG decode/encode (8-bit, non-interlaced; grey, grey+alpha, RGB, RGBA, palette) and image comparison. node:zlib only.
import zlib from 'node:zlib';

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Buffer -> { width, height, data: Uint8Array RGBA }. */
export function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error('not a PNG');
  let off = 8, w = 0, h = 0, depth = 0, type = 0, interlace = 0, palette = null, trns = null;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), kind = buf.toString('ascii', off + 4, off + 8), body = buf.subarray(off + 8, off + 8 + len);
    if (kind === 'IHDR') { w = body.readUInt32BE(0); h = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12]; }
    else if (kind === 'PLTE') palette = body;
    else if (kind === 'tRNS') trns = body;
    else if (kind === 'IDAT') idat.push(body);
    else if (kind === 'IEND') break;
    off += 12 + len;
  }
  if (depth !== 8 || interlace) throw new Error(`unsupported PNG (bit depth ${depth}, interlace ${interlace}): only 8-bit non-interlaced`);
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!ch) throw new Error('unsupported PNG color type ' + type);
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * ch, px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), row = px.subarray(y * stride, (y + 1) * stride);
    const prev = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? row[i - ch] : 0, b = prev ? prev[i] : 0, c = prev && i >= ch ? prev[i - ch] : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      row[i] = (src[i] + p) & 255;
    }
  }
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const s = i * ch;
    if (type === 6) out.set(px.subarray(s, s + 4), i * 4);
    else if (type === 2) out.set([px[s], px[s + 1], px[s + 2], 255], i * 4);
    else if (type === 0) out.set([px[s], px[s], px[s], 255], i * 4);
    else if (type === 4) out.set([px[s], px[s], px[s], px[s + 1]], i * 4);
    else { const k = px[s]; out.set([palette[k * 3], palette[k * 3 + 1], palette[k * 3 + 2], trns && k < trns.length ? trns[k] : 255], i * 4); }
  }
  return { width: w, height: h, data: out };
}

/** { width, height, data: RGBA } -> PNG Buffer. */
export function encodePng({ width, height, data }) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  const chunk = (kind, body) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const kb = Buffer.from(kind, 'ascii'), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([kb, body])));
    return Buffer.concat([len, kb, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

let CRC;
function crc32(b) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Compares two RGBA images of the same size. tolerance: per-channel difference (0..255) under which a pixel counts as
 * unchanged. Returns { score (mean absolute difference, % of full range), psnr (dB, Infinity when identical),
 * changed (% of pixels over tolerance), maxDiff, image (diff picture: the second image dimmed, changes in red) }.
 */
export function compareImages(a, b, { tolerance = 4 } = {}) {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`sizes differ: ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  const n = a.width * a.height, out = new Uint8Array(n * 4);
  let sum = 0, sq = 0, changed = 0, maxDiff = 0;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let c = 0; c < 3; c++) { const d = Math.abs(a.data[i * 4 + c] - b.data[i * 4 + c]); sum += d; sq += d * d; if (d > m) m = d; }
    if (m > maxDiff) maxDiff = m;
    if (m > tolerance) changed++;
    const l = (b.data[i * 4] * 0.2126 + b.data[i * 4 + 1] * 0.7152 + b.data[i * 4 + 2] * 0.0722) * 0.3;
    const k = Math.min(1, m / 32);
    out.set([l + (255 - l) * k, l * (1 - k), l * (1 - k), 255], i * 4);
  }
  const mse = sq / (n * 3);
  return { score: +(sum / (n * 3) / 255 * 100).toFixed(4), psnr: mse ? +(10 * Math.log10(255 * 255 / mse)).toFixed(2) : Infinity, changed: +(changed / n * 100).toFixed(3), maxDiff,
    image: { width: a.width, height: a.height, data: out } };
}
