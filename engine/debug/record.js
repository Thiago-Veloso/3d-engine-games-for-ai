import { encodePack } from '../assets/pack.js';

const impure = (v, at = 'result', seen = new Set()) => {
  if (v === null || typeof v !== 'object') return typeof v === 'function' || typeof v === 'symbol' ? at : null;
  if (ArrayBuffer.isView(v)) return null;
  if (seen.has(v)) return at + ' (circular)';
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== Array.prototype && proto !== null) return at + ' (' + (v.constructor?.name || 'class') + ')';
  seen.add(v);
  for (const [k, x] of Object.entries(v)) { const r = impure(x, at + '.' + k, seen); if (r) { seen.delete(v); return r; } }
  seen.delete(v);
  return null;
};

const meshless = (c) => (c?.mesh && typeof c.mesh.toData === 'function' ? { ...c, mesh: { positions: Float64Array.from(c.mesh.p), indices: Uint32Array.from(c.mesh.idx) } } : c);

export class Recorder {
  constructor(engine, url = '/__record') {
    this.e = engine;
    this.url = url;
    this.seen = new Set();
    this.queue = Promise.resolve();
    this.pending = 0;
    this.sent = 0;
    this.bytes = 0;
    this.errors = [];
    this.t0 = performance.now();
  }
  phase() { return this.e.ready ? 'later' : 'first'; }
  put(kind, key, value, meta = {}) {
    const k = kind + '|' + key;
    if (this.seen.has(k)) return;
    this.seen.add(k);
    let body;
    try { body = encodePack({ kind, key, phase: this.phase(), at: Math.round(performance.now() - this.t0), meta, value }); } catch (err) { this.errors.push(k + ': ' + err.message); return; }
    this.pending++; this.bytes += body.byteLength;
    this.queue = this.queue.then(() => fetch(this.url, { method: 'POST', body })).then((r) => { if (!r.ok) this.errors.push(k + ': HTTP ' + r.status); this.sent++; },
      (err) => this.errors.push(k + ': ' + err.message)).finally(() => this.pending--);
  }
  asset(key, res, { name, runtime, ms }) {
    const why = runtime ? 'marked runtime' : res?.skeleton ? 'skeleton and clips are built at runtime' : null;
    const parts = (res?.parts || [res]).filter((p) => (p?.mesh && p.mesh.vertexCount > 0) || (p?.data && p.data.indices.length > 0));
    const out = { parts: parts.map((p) => ({ data: p.data || p.mesh.toData(), material: p.material || {}, ...(p.name ? { name: p.name } : {}) })) };
    for (const k of ['collider', 'lights', 'noLod', 'compress', 'transient']) if (res?.[k] !== undefined) out[k] = res[k];
    if (out.collider) out.collider = Array.isArray(out.collider) ? out.collider.map(meshless) : meshless(out.collider);
    const bad = why ? null : impure(out), reason = why || (bad ? 'its result holds a function or class instance at ' + bad : null);
    if (reason) return this.put('runtime', key, { name, reason, ms: Math.round(ms) });
    this.put('asset', key, out, { name, ms: Math.round(ms) });
  }
  data(key, value, ms) {
    const bad = impure(value);
    if (bad) return this.put('runtime', 'data:' + key, { name: key.split('|')[0], reason: 'scene.data result holds a function or class instance at ' + bad, ms });
    this.put('data', key, value, { name: key.split('|')[0], ms });
  }
  async flush() { while (this.pending) await this.queue; return { sent: this.sent, bytes: this.bytes, errors: this.errors }; }
}
