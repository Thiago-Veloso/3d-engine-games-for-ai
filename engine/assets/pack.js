const MAGIC = 0x314b504d;
const TYPES = { Float32Array, Uint32Array, Uint16Array, Uint8Array, Int32Array, Int16Array, Int8Array, Float64Array, Uint8ClampedArray };

export function encodePack(value) {
  const blobs = [];
  let offset = 0;
  const walk = (v, stride = 1) => {
    if (v === null || typeof v !== 'object') return typeof v === 'function' || typeof v === 'symbol' ? undefined : v;
    if (ArrayBuffer.isView(v)) {
      const s = v.BYTES_PER_ELEMENT > 1 && v.length % stride === 0 ? stride : 0;
      const bytes = s ? shuffle(v, s) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
      const ref = { $b: blobs.length, $t: v.constructor.name, $o: offset, $n: v.length, ...(s ? { $s: s } : {}) };
      blobs.push(bytes); offset += Math.ceil(bytes.byteLength / 16) * 16;
      return ref;
    }
    if (v instanceof ArrayBuffer) return walk(new Uint8Array(v));
    if (Array.isArray(v)) return v.map((x) => { const w = walk(x); return w === undefined ? null : w; });
    if (v instanceof Map) return { $map: [...v].map(([k, x]) => [k, walk(x)]) };
    const o = {}, vs = typeof v.stride === 'number' && ArrayBuffer.isView(v.vertices) ? v.stride : 1;
    for (const k of Object.keys(v)) { const w = walk(v[k], k === 'vertices' ? vs : 1); if (w !== undefined) o[k] = w; }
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
    if (v.$t !== undefined && v.$b !== undefined) { const T = TYPES[v.$t]; return v.$s ? unshuffle(bytes, base - bytes.byteOffset + v.$o, T, v.$n, v.$s) : new T(bytes.buffer, base + v.$o, v.$n); }
    if (v.$map) return new Map(v.$map.map(([k, x]) => [k, walk(x)]));
    const o = {};
    for (const k of Object.keys(v)) o[k] = walk(v[k]);
    return o;
  };
  return walk(json);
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
