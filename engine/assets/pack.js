const MAGIC = 0x314b504d;
const TYPES = { Float32Array, Uint32Array, Uint16Array, Uint8Array, Int32Array, Int16Array, Int8Array, Float64Array, Uint8ClampedArray };

export function encodePack(value) {
  const blobs = [];
  let offset = 0;
  const blob = (bytes, ref) => { ref.$b = blobs.length; ref.$o = offset; blobs.push(bytes); offset += Math.ceil(bytes.byteLength / 16) * 16; return ref; };
  const walk = (v, mesh = null) => {
    if (v === null || typeof v !== 'object') return typeof v === 'function' || typeof v === 'symbol' ? undefined : v;
    if (ArrayBuffer.isView(v)) {
      if (mesh && v instanceof Float32Array && v.length % mesh.stride === 0) {
        const { data, cols } = encodeVertices(v, mesh.stride);
        return blob(shuffle(data, 1), { $t: 'Float32Array', $n: v.length, $v: { stride: mesh.stride, cols, n: data.length } });
      }
      const ints = v instanceof Uint32Array || v instanceof Int32Array || v instanceof Uint16Array || v instanceof Int16Array;
      if (ints) return blob(shuffle(zigzag(v), 1), { $t: v.constructor.name, $n: v.length, $z: 1 });
      const s = v.BYTES_PER_ELEMENT > 1 ? 1 : 0;
      return blob(s ? shuffle(v, 1) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength), { $t: v.constructor.name, $n: v.length, ...(s ? { $s: 1 } : {}) });
    }
    if (v instanceof ArrayBuffer) return walk(new Uint8Array(v));
    if (Array.isArray(v)) return v.map((x) => { const w = walk(x); return w === undefined ? null : w; });
    if (v instanceof Map) return { $map: [...v].map(([k, x]) => [k, walk(x)]) };
    const o = {}, isMesh = typeof v.stride === 'number' && v.vertices instanceof Float32Array;
    for (const k of Object.keys(v)) { const w = walk(v[k], isMesh && k === 'vertices' ? v : null); if (w !== undefined) o[k] = w; }
    return o;
  };
  const json = new TextEncoder().encode(JSON.stringify(walk(value)));
  const head = 16 + Math.ceil(json.byteLength / 16) * 16;
  const out = new Uint8Array(head + offset), dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true); dv.setUint32(4, json.byteLength, true); dv.setUint32(8, offset, true);
  out.set(json, 16);
  let at = head;
  for (const b of blobs) { out.set(b, at); at += Math.ceil(b.byteLength / 16) * 16; }
  return out;
}

export function decodePack(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('not a Motor pack');
  const n = dv.getUint32(4, true), head = 16 + Math.ceil(n / 16) * 16, base = bytes.byteOffset + head;
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(16, 16 + n)));
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(walk);
    if (v.$t !== undefined && v.$b !== undefined) {
      const T = TYPES[v.$t], at = base - bytes.byteOffset + v.$o;
      if (v.$v) return decodeVertices(unshuffle(bytes, at, Int32Array, v.$v.n, 1), v.$n, v.$v);
      if (v.$z) return unzigzag(unshuffle(bytes, at, T.BYTES_PER_ELEMENT === 4 ? Uint32Array : Uint16Array, v.$n, 1), T);
      return v.$s ? unshuffle(bytes, at, T, v.$n, v.$s) : new T(bytes.buffer, base + v.$o, v.$n);
    }
    if (v.$map) return new Map(v.$map.map(([k, x]) => [k, walk(x)]));
    const o = {};
    for (const k of Object.keys(v)) o[k] = walk(v[k]);
    return o;
  };
  return walk(json);
}

const STEP = { position: 1 / 16384, color: 1 / 4096, other: 1 / 65536 };

function encodeVertices(v, stride) {
  const rows = v.length / stride, cols = [], out = [];
  const unit = stride >= 6 && (() => { for (let r = 0; r < rows; r++) { const o = r * stride + 3, l = Math.hypot(v[o], v[o + 1], v[o + 2]); if (Math.abs(l - 1) > 1e-3) return false; } return true; })();
  for (let c = 0; c < stride; c++) {
    if (unit && c === 3) {
      const a = new Int32Array(rows), b = new Int32Array(rows);
      for (let r = 0; r < rows; r++) {
        const o = r * stride + 3, x = v[o], y = v[o + 1], z = v[o + 2], l = Math.abs(x) + Math.abs(y) + Math.abs(z);
        let u = x / l, w = y / l;
        if (z < 0) { const pu = u; u = (1 - Math.abs(w)) * (pu >= 0 ? 1 : -1); w = (1 - Math.abs(pu)) * (w >= 0 ? 1 : -1); }
        a[r] = Math.round(u * 32767); b[r] = Math.round(w * 32767);
      }
      cols.push('oct'); out.push(a, b); c += 2; continue;
    }
    const step = c < 3 ? STEP.position : c >= 8 && c < 12 ? STEP.color : STEP.other, q = new Int32Array(rows);
    let fits = true;
    for (let r = 0; r < rows && fits; r++) { const x = v[r * stride + c] / step; if (!(Math.abs(x) < 1073741823)) fits = false; else q[r] = Math.round(x); }
    if (!fits) { const bits = new Int32Array(rows), f = new Float32Array(1), i = new Int32Array(f.buffer); for (let r = 0; r < rows; r++) { f[0] = v[r * stride + c]; bits[r] = i[0]; } cols.push('raw'); out.push(bits); continue; }
    cols.push(step); out.push(q);
  }
  const data = new Int32Array(rows * out.length);
  out.forEach((col, k) => { let prev = 0; for (let r = 0; r < rows; r++) { const d = (col[r] - prev) | 0; data[k * rows + r] = (d << 1) ^ (d >> 31); prev = col[r]; } });
  return { data, cols };
}

function decodeVertices(data, count, { stride, cols }) {
  const rows = count / stride, v = new Float32Array(count), col = new Int32Array(rows), f = new Float32Array(1), fi = new Int32Array(f.buffer);
  let k = 0, c = 0;
  const read = () => { let prev = 0; for (let r = 0; r < rows; r++) { const z = data[k * rows + r]; prev = (prev + ((z >>> 1) ^ -(z & 1))) | 0; col[r] = prev; } k++; return col; };
  for (const kind of cols) {
    if (kind === 'oct') {
      const a = Int32Array.from(read()), b = read();
      for (let r = 0; r < rows; r++) {
        let x = a[r] / 32767, y = b[r] / 32767, z = 1 - Math.abs(x) - Math.abs(y);
        if (z < 0) { const px = x; x = (1 - Math.abs(y)) * (px >= 0 ? 1 : -1); y = (1 - Math.abs(px)) * (y >= 0 ? 1 : -1); }
        const l = Math.hypot(x, y, z), o = r * stride + c;
        v[o] = x / l; v[o + 1] = y / l; v[o + 2] = z / l;
      }
      c += 3; continue;
    }
    const q = read();
    if (kind === 'raw') for (let r = 0; r < rows; r++) { fi[0] = q[r]; v[r * stride + c] = f[0]; }
    else for (let r = 0; r < rows; r++) v[r * stride + c] = q[r] * kind;
    c++;
  }
  return v;
}

function zigzag(a) {
  const n = a.BYTES_PER_ELEMENT * 8, out = n === 32 ? new Uint32Array(a.length) : new Uint16Array(a.length);
  let prev = 0;
  for (let i = 0; i < a.length; i++) {
    const d = n === 32 ? (a[i] - prev) | 0 : ((a[i] - prev) << 16) >> 16;
    out[i] = n === 32 ? ((d << 1) ^ (d >> 31)) >>> 0 : ((d << 1) ^ (d >> 15)) & 0xffff;
    prev = a[i];
  }
  return out;
}

function unzigzag(z, T) {
  const out = new T(z.length), n = z.BYTES_PER_ELEMENT * 8;
  let prev = 0;
  for (let i = 0; i < z.length; i++) {
    const d = (z[i] >>> 1) ^ -(z[i] & 1);
    prev = n === 32 ? prev + d : (prev + d) & 0xffff;
    out[i] = prev;
  }
  return out;
}

function shuffle(a, s) {
  const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), n = a.BYTES_PER_ELEMENT, rows = a.length / s, out = new Uint8Array(b.length);
  let o = 0;
  for (let k = 0; k < n; k++) for (let c = 0; c < s; c++) {
    let prev = 0;
    for (let r = 0, i = c * n + k, step = s * n; r < rows; r++, i += step) { const v = b[i]; out[o++] = (v - prev) & 255; prev = v; }
  }
  return out;
}

function unshuffle(src, at, T, count, s) {
  const n = T.BYTES_PER_ELEMENT, rows = count / s, out = new Uint8Array(count * n);
  let o = at;
  for (let k = 0; k < n; k++) for (let c = 0; c < s; c++) {
    let prev = 0;
    for (let r = 0, i = c * n + k, step = s * n; r < rows; r++, i += step) { prev = (prev + src[o++]) & 255; out[i] = prev; }
  }
  return new T(out.buffer);
}

export class Pack {
  constructor(manifest = { files: [], keys: {} }, base = '') {
    this.manifest = manifest;
    this.base = base;
    this.files = new Map();
    this.entries = new Map();
    this.loaded = 0;
    this.total = manifest.files.reduce((s, f) => s + f.bytes, 0);
    this.listeners = new Set();
    this.misses = new Set();
  }
  has(kind, key) {
    const k = kind + '|' + key;
    if (this.manifest.keys[k] !== undefined) return true;
    if (this.misses.size < 200) this.misses.add(k);
    return false;
  }
  load(index) {
    if (!this.files.has(index)) {
      const f = this.manifest.files[index];
      const job = fetchBytes(this.base + f.url, f.bytes, (n) => { this.loaded += n; for (const fn of this.listeners) fn(this.loaded, this.total); }).then((buf) => {
        const items = decodePack(buf);
        for (const [k, v] of Object.entries(items)) this.entries.set(k, v);
      });
      this.files.set(index, job);
    }
    return this.files.get(index);
  }
  loadAll(priority) { return Promise.all(this.manifest.files.map((f, i) => (priority === undefined || f.priority === priority ? this.load(i) : null))); }
  async get(kind, key) {
    const k = kind + '|' + key, i = this.manifest.keys[k];
    if (i === undefined) return null;
    await this.load(i);
    return this.entries.get(k) ?? null;
  }
  peek(kind, key) { return this.entries.get(kind + '|' + key) ?? null; }
  onProgress(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
}

async function fetchBytes(url, expected, progress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`pack ${url}: HTTP ${res.status}`);
  if (!res.body || !expected) { const b = new Uint8Array(await res.arrayBuffer()); progress(b.byteLength); return b; }
  const out = new Uint8Array(expected), reader = res.body.getReader();
  let at = 0, grown = out;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.byteLength > grown.byteLength) { const g = new Uint8Array(Math.max(grown.byteLength * 2, at + value.byteLength)); g.set(grown.subarray(0, at)); grown = g; }
    grown.set(value, at); at += value.byteLength; progress(value.byteLength);
  }
  return grown.subarray(0, at);
}
