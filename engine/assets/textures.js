import { openCache, cacheGet, cachePut, trimCache, clearCache, moduleGraphHash, cacheEnabled } from './cache-db.js';
const DB = 'motor-textures', STORE = 'sets', BUILTIN = ['/tools/texture/recipes.js', '/tools/texture/canvas.js', '/tools/noise.js'];
export const CACHES = [[DB, STORE, 512 << 20], ['motor-lods', 'lods', 256 << 20], ['motor-meshes', 'lods', 256 << 20]];
const MEMORY_SETS = 48;

export class TexturePool {
  constructor(workers = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1))) {
    this.workers = [];
    this.queue = [];
    this.cache = new Map();
    this.pending = 0;
    this.done = 0;
    this.cacheHits = 0;
    this.nextId = 1;
    this.callbacks = new Map();
    this.hashes = new Map();
    this.db = openCache(DB, STORE);
    setTimeout(() => { for (const [name, store, cap] of CACHES) trimCache(name, store, cap); }, 3000);
    for (let i = 0; i < workers; i++) this.workers.push(this.spawn());
  }
  spawn() {
    const w = new Worker(new URL('./texture-worker.js' + (cacheEnabled ? '' : '?cache=0'), import.meta.url), { type: 'module' });
    w.busy = false; w.jobId = 0;
    w.onmessage = ({ data }) => {
      const cb = this.callbacks.get(data.id); this.callbacks.delete(data.id);
      w.busy = false; w.jobId = 0;
      if (cb) data.error ? cb.reject(new Error(data.error)) : cb.resolve(data.baked);
      this.pump();
    };
    const died = (e) => {
      const cb = this.callbacks.get(w.jobId); this.callbacks.delete(w.jobId);
      cb?.reject(new Error('asset worker failed: ' + (e?.message || 'it stopped (out of memory or a module that did not load)')));
      if (e?.preventDefault) e.preventDefault();
      w.terminate();
      const i = this.workers.indexOf(w);
      if (i >= 0 && (this.respawns = (this.respawns || 0) + 1) <= 16) this.workers[i] = this.spawn();
      else if (i >= 0) this.workers.splice(i, 1);
      if (!this.workers.length) for (const j of this.queue.splice(0)) { const c = this.callbacks.get(j.msg.id); this.callbacks.delete(j.msg.id); c?.reject(new Error('asset workers cannot start')); }
      this.pump();
    };
    w.onerror = died; w.onmessageerror = died;
    return w;
  }
  get(spec, size, { preview = false } = {}) {
    const key = JSON.stringify([spec.recipe, spec.module || '', spec.params || {}, spec.seed ?? 1, size]);
    if (this.cache.has(key)) { const job = this.cache.get(key); this.cache.delete(key); this.cache.set(key, job); }
    else {
      this.pending++;
      if (preview) this.previewPending = (this.previewPending || 0) + 1;
      const module = spec.module ? new URL(spec.module, location.origin + '/').href : undefined;
      const job = (async () => {
        const packed = this.pack?.has('tex', key) ? await this.pack.get('tex', key) : null;
        if (packed) return this.run({ type: 'mips', size: packed.size, albedo: packed.albedo.slice(), normal: packed.normal.slice(), orm: packed.orm.slice() }, [], preview);
        const dbKey = key + '#' + (await this.sourceHash(module));
        const hit = await cacheGet(this.db, STORE, dbKey);
        if (hit) {
          this.cacheHits++;
          this.recorder?.put('tex', key, hit);
          return this.run({ type: 'mips', size: hit.size, albedo: hit.albedo, normal: hit.normal, orm: hit.orm }, [hit.albedo.buffer, hit.normal.buffer, hit.orm.buffer], preview);
        }
        const t0 = performance.now(), baked = await this.run({ recipe: spec.recipe, module, params: spec.params, size, seed: spec.seed ?? 1 }, [], preview);
        this.recorder?.put('tex', key, { size: baked.size, albedo: baked.albedo[0], normal: baked.normal[0], orm: baked.orm[0] }, { ms: Math.round(performance.now() - t0) });
        cachePut(this.db, STORE, dbKey, { size: baked.size, albedo: baked.albedo[0].slice(), normal: baked.normal[0].slice(), orm: baked.orm[0].slice() });
        return baked;
      })();
      job.finally(() => { this.pending--; this.done++; if (preview) this.previewPending--; }).catch(() => {});
      job.catch(() => { if (this.cache.get(key) === job) this.cache.delete(key); });
      this.cache.set(key, job);
      for (const k of this.cache.keys()) { if (this.cache.size <= MEMORY_SETS) break; this.cache.delete(k); }
    }
    return this.cache.get(key);
  }
  run(msg, transfer = [], urgent = false) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.callbacks.set(id, { resolve, reject });
      const job = { msg: { ...msg, id }, transfer };
      if (urgent) this.queue.splice(this.queue.findIndex((j) => !j.urgent) >>> 0, 0, Object.assign(job, { urgent: true }));
      else this.queue.push(job);
      this.pump();
    });
  }
  pump() {
    for (const w of this.workers) {
      if (w.busy || !this.queue.length) continue;
      const { msg, transfer } = this.queue.shift();
      w.busy = true; w.jobId = msg.id; w.postMessage(msg, transfer);
    }
  }
  sourceHash(module) {
    const k = module || 'builtin';
    if (!this.hashes.has(k)) this.hashes.set(k, moduleGraphHash(module ? [module, ...BUILTIN.slice(1)] : BUILTIN));
    return this.hashes.get(k);
  }
  async clearCaches() {
    this.cache.clear();
    await Promise.all(CACHES.map(([name, store]) => clearCache(name, store)));
  }
  get busy() { return this.pending > 0; }
  get loading() { return (this.previewPending || 0) > 0; }
}

