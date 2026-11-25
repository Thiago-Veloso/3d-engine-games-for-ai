import fs from 'node:fs';
import zlib from 'node:zlib';
import { encodePng } from './png.mjs';

let CRC;
function crc32(...parts) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  let c = 0xffffffff;
  for (const b of parts) for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(kind, body) {
  const head = Buffer.alloc(8); head.writeUInt32BE(body.length, 0); head.write(kind, 4, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(head.subarray(4), body));
  return Buffer.concat([head, body, crc]);
}

function paethRows(img, x0, y0, w, h) {
  const W = img.width, src = img.data, stride = w * 3, out = Buffer.alloc((stride + 1) * h);
  const row = new Uint8Array(stride), prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    let s = ((y0 + y) * W + x0) * 4;
    for (let i = 0; i < stride; i += 3, s += 4) { row[i] = src[s]; row[i + 1] = src[s + 1]; row[i + 2] = src[s + 2]; }
    const o = y * (stride + 1); out[o] = 4;
    for (let i = 0; i < stride; i++) {
      const a = i >= 3 ? row[i - 3] : 0, b = y ? prev[i] : 0, c = y && i >= 3 ? prev[i - 3] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      out[o + 1 + i] = (row[i] - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
    }
    prev.set(row);
  }
  return zlib.deflateSync(out, { level: 6 });
}

export class ApngWriter {
  constructor(file, fps) {
    this.file = file; this.fps = fps; this.fd = fs.openSync(file, 'w'); this.frames = 0; this.seq = 0; this.prev = null; this.bytes = 0;
  }
  write(buf) { fs.writeSync(this.fd, buf); this.bytes += buf.length; }
  actl(n) { const b = Buffer.alloc(8); b.writeUInt32BE(n, 0); b.writeUInt32BE(0, 4); return chunk('acTL', b); }
  add(img) {
    const { width: w, height: h, data } = img;
    let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;
    if (!this.prev) {
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
      this.write(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])); this.write(chunk('IHDR', ihdr)); this.write(this.actl(0));
    } else {
      const p = this.prev; x0 = w; y0 = h; x1 = -1; y1 = -1;
      for (let y = 0; y < h; y++) for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        if (data[i] !== p[i] || data[i + 1] !== p[i + 1] || data[i + 2] !== p[i + 2]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { x0 = y0 = x1 = y1 = 0; }
    }
    const fw = x1 - x0 + 1, fh = y1 - y0 + 1, fc = Buffer.alloc(26);
    fc.writeUInt32BE(this.seq++, 0); fc.writeUInt32BE(fw, 4); fc.writeUInt32BE(fh, 8); fc.writeUInt32BE(x0, 12); fc.writeUInt32BE(y0, 16);
    fc.writeUInt16BE(1, 20); fc.writeUInt16BE(this.fps, 22); fc[24] = 0; fc[25] = 0;
    this.write(chunk('fcTL', fc));
    const z = paethRows(img, x0, y0, fw, fh);
    if (!this.prev) this.write(chunk('IDAT', z));
    else { const s = Buffer.alloc(4); s.writeUInt32BE(this.seq++); this.write(chunk('fdAT', Buffer.concat([s, z]))); }
    this.prev = Uint8Array.from(data);
    this.frames++;
  }
  close() {
    this.write(chunk('IEND', Buffer.alloc(0)));
    fs.writeSync(this.fd, this.actl(this.frames), 0, 20, 33);
    fs.closeSync(this.fd);
    return { frames: this.frames, MB: +(this.bytes / 1048576).toFixed(1) };
  }
}

export function magnify(img, m) {
  if (m <= 1) return img;
  const { width: w, height: h, data } = img, W = w * m, H = h * m, out = new Uint8Array(W * H * 4), d32 = new Uint32Array(data.buffer, data.byteOffset, w * h), o32 = new Uint32Array(out.buffer);
  for (let y = 0; y < H; y++) { const sy = ((y / m) | 0) * w, oy = y * W; for (let x = 0; x < W; x++) o32[oy + x] = d32[sy + ((x / m) | 0)]; }
  return { width: W, height: H, data: out };
}

export function resize(img, W, H) {
  const { width: w, height: h, data } = img, out = new Uint8Array(W * H * 4), sx = w / W, sy = h / H;
  for (let y = 0; y < H; y++) {
    const ya = Math.floor(y * sy), yb = Math.max(ya + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < W; x++) {
      const xa = Math.floor(x * sx), xb = Math.max(xa + 1, Math.floor((x + 1) * sx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = ya; yy < yb && yy < h; yy++) for (let xx = xa, i = (yy * w + xa) * 4; xx < xb && xx < w; xx++, i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
      const o = (y * W + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { width: W, height: H, data: out };
}

const GLYPHS = {
  0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111',
  3: '11110000010000101110000010000111110', 4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110',
  6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000', 8: '01110100011000101110100011000101110',
  9: '01110100011000101111000010001001100', '.': '00000000000000000000000000110001100', s: '00000000000111110000011100000111110',
  '#': '01010010101111101010111110101001010', t: '01000010001110001000010000100100110', ' ': '00000000000000000000000000000000000',
  '%': '11001110010001000100010001001110011', x: '00000000001000101010001000101010001', '-': '00000000000000011111000000000000000',
};
export function label(img, text, x, y, scale = 2) {
  const { width: W, height: H, data } = img, cw = 6 * scale, bw = text.length * cw + 2 * scale + 4, bh = 7 * scale + 8;
  for (let yy = y; yy < Math.min(H, y + bh); yy++) for (let xx = x; xx < Math.min(W, x + bw); xx++) { const i = (yy * W + xx) * 4; data[i] >>= 2; data[i + 1] >>= 2; data[i + 2] >>= 2; }
  [...text].forEach((ch, k) => {
    const g = GLYPHS[ch] || GLYPHS[' '];
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (g[r * 5 + c] === '1')
      for (let a = 0; a < scale; a++) for (let b = 0; b < scale; b++) {
        const px = x + 4 + k * cw + c * scale + b, py = y + 4 + r * scale + a;
        if (px < W && py < H) { const i = (py * W + px) * 4; data[i] = data[i + 1] = data[i + 2] = 255; }
      }
  });
}

export class Sheet {
  constructor(total, count, frameW, frameH, { cols = 4, cellW = 640 } = {}) {
    this.count = Math.max(1, Math.min(count, total));
    this.picks = new Map();
    for (let k = 0; k < this.count; k++) this.picks.set(this.count === 1 ? 0 : Math.round(k * (total - 1) / (this.count - 1)), k);
    this.cols = Math.min(cols, this.count); this.cw = Math.min(cellW, frameW); this.ch = Math.round(frameH * this.cw / frameW);
    this.cells = [];
  }
  add(i, img, text) {
    if (!this.picks.has(i)) return;
    const c = img.width === this.cw ? { width: img.width, height: img.height, data: Uint8Array.from(img.data) } : resize(img, this.cw, this.ch);
    label(c, text, 0, 0); this.cells[this.picks.get(i)] = c;
  }
  image() {
    const rows = Math.ceil(this.count / this.cols), gap = 4, W = this.cols * this.cw + (this.cols - 1) * gap, H = rows * this.ch + (rows - 1) * gap, data = new Uint8Array(W * H * 4).fill(17);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    this.cells.forEach((c, k) => {
      if (!c) return;
      const ox = (k % this.cols) * (this.cw + gap), oy = Math.floor(k / this.cols) * (this.ch + gap);
      for (let y = 0; y < c.height; y++) data.set(c.data.subarray(y * c.width * 4, (y + 1) * c.width * 4), ((oy + y) * W + ox) * 4);
    });
    return { width: W, height: H, data };
  }
}

const luma = (img) => {
  const n = img.width * img.height, d = img.data, out = new Uint8Array(n);
  for (let i = 0, s = 0; i < n; i++, s += 4) out[i] = (54 * d[s] + 183 * d[s + 1] + 19 * d[s + 2]) >> 8;
  return out;
};
function quarter(L, w, h) {
  const W = w >> 2, H = h >> 2, o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let a = 0; a < 4; a++) { const r = (y * 4 + a) * w + x * 4; s += L[r] + L[r + 1] + L[r + 2] + L[r + 3]; }
    o[y * W + x] = s / 16;
  }
  return { o, W, H };
}
const T = 16;
function blockMotion(cur, prev, w, h, R = 8) {
  const c4 = quarter(cur, w, h), p4 = quarter(prev, w, h), W = c4.W, H = c4.H, tw = Math.ceil(w / T), th = Math.ceil(h / T);
  const vx = new Int16Array(tw * th), vy = new Int16Array(tw * th), cl = (v, n) => (v < 0 ? 0 : v >= n ? n - 1 : v);
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
    const x0 = tx * 4, y0 = ty * 4, x1 = Math.min(x0 + 4, W), y1 = Math.min(y0 + 4, H);
    let best = Infinity, bx = 0, by = 0;
    if (x0 < W && y0 < H) for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      let s = 0;
      for (let y = y0; y < y1; y++) { const pr = cl(y + dy, H) * W, cr = y * W; for (let x = x0; x < x1; x++) s += Math.abs(c4.o[cr + x] - p4.o[pr + cl(x + dx, W)]); }
      s += (Math.abs(dx) + Math.abs(dy)) * 0.01;
      if (s < best) { best = s; bx = dx; by = dy; }
    }
    const fx0 = tx * T, fy0 = ty * T, fx1 = Math.min(fx0 + T, w), fy1 = Math.min(fy0 + T, h);
    let rb = Infinity, rx = bx * 4, ry = by * 4;
    for (let dy = by * 4 - 3; dy <= by * 4 + 3; dy++) for (let dx = bx * 4 - 3; dx <= bx * 4 + 3; dx++) {
      let s = 0;
      for (let y = fy0; y < fy1; y += 2) { const pr = cl(y + dy, h) * w, cr = y * w; for (let x = fx0; x < fx1; x += 2) s += Math.abs(cur[cr + x] - prev[pr + cl(x + dx, w)]); }
      s += (Math.abs(dx) + Math.abs(dy)) * 0.01;
      if (s < rb) { rb = s; rx = dx; ry = dy; }
    }
    vx[ty * tw + tx] = rx; vy[ty * tw + tx] = ry;
  }
  return { vx, vy, tw, th };
}

export class Flicker {
  constructor({ motion = false, threshold = 2, full = 16 } = {}) {
    this.motion = motion; this.threshold = threshold; this.full = full; this.prev = null; this.sum = null; this.pairs = 0; this.perFrame = []; this.last = null;
  }
  add(img, mv = null) {
    const L = luma(img), w = img.width, h = img.height;
    if (this.prev) {
      if (!this.sum) { this.sum = new Float32Array(w * h); this.count = new Uint16Array(w * h); }
      const P = this.prev, S = this.sum, N = this.count;
      let tot = 0, seen = 0;
      if (mv) {
        for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
          const fx = x - mv[i * 2] / 8, fy = y - mv[i * 2 + 1] / 8, x0 = Math.floor(fx), y0 = Math.floor(fy);
          if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) continue;
          const r = y0 * w + x0, a = P[r], b = P[r + 1], c = P[r + w], dd = P[r + w + 1];
          const lo = Math.min(a, b, c, dd), hi = Math.max(a, b, c, dd), v = L[i], d = v > hi ? v - hi : v < lo ? lo - v : 0;
          S[i] += d; N[i]++; tot += d; seen++;
        }
        this.pairs++; this.perFrame.push(+(tot / Math.max(1, seen)).toFixed(3));
        this.prev = L; this.last = img; this.field = true;
        return;
      }
      if (!this.motion) for (let i = 0; i < L.length; i++) { const d = Math.abs(L[i] - P[i]); S[i] += d; tot += d; }
      else {
        const { vx, vy, tw, th } = blockMotion(L, P, w, h), cand = new Int32Array(12);
        for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
          let n = 0;
          for (const [ax, ay] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) { const qx = tx + ax, qy = ty + ay; if (qx < 0 || qy < 0 || qx >= tw || qy >= th) continue; cand[n++] = vx[qy * tw + qx]; cand[n++] = vy[qy * tw + qx]; }
          cand[n++] = 0; cand[n++] = 0;
          for (let y = ty * T; y < Math.min(h, ty * T + T); y++) for (let x = tx * T; x < Math.min(w, tx * T + T); x++) {
            const c = L[y * w + x]; let m = 255;
            for (let k = 0; k < n; k += 2) {
              const sx = x + cand[k], sy = y + cand[k + 1];
              const d = Math.abs(c - P[(sy < 0 ? 0 : sy >= h ? h - 1 : sy) * w + (sx < 0 ? 0 : sx >= w ? w - 1 : sx)]);
              if (d < m) m = d;
            }
            S[y * w + x] += m; tot += m;
          }
        }
      }
      this.pairs++; this.perFrame.push(+(tot / L.length).toFixed(3));
    }
    this.prev = L; this.last = img;
  }
  result({ toCss = (b) => b } = {}) {
    const img = this.last, w = img.width, h = img.height, n = w * h, S = this.sum, C = this.field ? this.count : null, k = 1 / Math.max(1, this.pairs);
    const mean = new Float32Array(n);
    let tot = 0, unstable = 0;
    for (let i = 0; i < n; i++) { const v = !S ? 0 : C ? (C[i] ? S[i] / C[i] : 0) : S[i] * k; mean[i] = v; tot += v; if (v >= this.threshold) unstable++; }
    const sorted = Float32Array.from(mean).sort(), p99 = sorted[Math.min(n - 1, Math.floor(n * 0.99))];
    const B = 32; let worst = { mean: -1 };
    for (let y = 0; y <= Math.max(0, h - B); y += B / 2) for (let x = 0; x <= Math.max(0, w - B); x += B / 2) {
      let s = 0, c = 0;
      for (let yy = y; yy < Math.min(h, y + B); yy++) for (let xx = x; xx < Math.min(w, x + B); xx++) { s += mean[yy * w + xx]; c++; }
      if (s / c > worst.mean) worst = { x, y, w: Math.min(B, w - x), h: Math.min(B, h - y), mean: s / c };
    }
    const map = { width: w, height: h, data: new Uint8Array(n * 4) }, md = map.data, src = img.data;
    const ramp = [[0, [90, 0, 10]], [0.35, [210, 30, 0]], [0.7, [255, 170, 0]], [1, [255, 255, 210]]];
    const col = (t) => { for (let j = 1; j < ramp.length; j++) if (t <= ramp[j][0]) { const [a, ca] = ramp[j - 1], [b, cb] = ramp[j], f = (t - a) / (b - a); return ca.map((v, q) => v + (cb[q] - v) * f); } return ramp[ramp.length - 1][1]; };
    const lo = this.threshold / this.full;
    for (let i = 0; i < n; i++) {
      const g = (54 * src[i * 4] + 183 * src[i * 4 + 1] + 19 * src[i * 4 + 2]) >> 8, base = g * 0.4, t = Math.min(1, mean[i] / this.full);
      const a = t < lo ? (t / lo) * 0.35 : Math.min(1, 0.35 + (t - lo) * 1.6), c = col(t);
      md[i * 4] = base + (c[0] - base) * a; md[i * 4 + 1] = base + (c[1] - base) * a; md[i * 4 + 2] = base + (c[2] - base) * a; md[i * 4 + 3] = 255;
    }
    if (worst.mean > 0) for (let q = 0; q < 2; q++) {
      const x0 = Math.max(0, worst.x - 2 - q), y0 = Math.max(0, worst.y - 2 - q), x1 = Math.min(w - 1, worst.x + worst.w + 1 + q), y1 = Math.min(h - 1, worst.y + worst.h + 1 + q);
      const put = (x, y) => { const i = (y * w + x) * 4; md[i] = 0; md[i + 1] = 230; md[i + 2] = 255; };
      for (let x = x0; x <= x1; x++) { put(x, y0); put(x, y1); }
      for (let y = y0; y <= y1; y++) { put(x0, y); put(x1, y); }
    }
    const pf = this.perFrame, med = [...pf].sort((a, b) => a - b)[pf.length >> 1] || 0;
    const spikes = pf.map((v, i) => [i + 1, v]).filter(([, v]) => v > med * 3 + 0.5).map(([i, v]) => ({ frame: i, meanChange: v }));
    return {
      map,
      stats: {
        stability: +(100 * (1 - unstable / n)).toFixed(2), meanChange: +(tot / n).toFixed(3), p99Change: +p99.toFixed(2), unstablePercent: +(100 * unstable / n).toFixed(2),
        threshold: this.threshold, scale: this.full, motionCompensated: this.field ? 'motion vectors' : this.motion ? 'block matching' : false, pairs: this.pairs,
        worst: { ...toCss({ x: worst.x, y: worst.y, w: worst.w, h: worst.h }), meanChange: +Math.max(0, worst.mean).toFixed(2) },
        spikes: spikes.slice(0, 20), perFrame: pf,
      },
    };
  }
}

export function writePng(file, img) { fs.writeFileSync(file, encodePng(img)); }
