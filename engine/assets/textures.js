// Procedural texture generation pool (web workers) with two caches:
// - in memory, per page;
// - persistent (IndexedDB), keyed by recipe + params + size + a hash of the recipe source code,
//   so a second visit loads instantly and any change to a recipe regenerates only what it affects.
const DB = 'motor-textures', STORE = 'sets', BUILTIN = ['/tools/texture/recipes.js', '/tools/texture/canvas.js', '/tools/noise.js'];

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
    this.db = openDb();
    for (let i = 0; i < workers; i++) {
      const w = new Worker(new URL('./texture-worker.js', import.meta.url), { type: 'module' });
      w.busy = false;
      w.onmessage = ({ data }) => {
        const cb = this.callbacks.get(data.id); this.callbacks.delete(data.id);
        w.busy = false;
        data.error ? cb.reject(new Error(data.error)) : cb.resolve(data.baked);
        this.pump();
      };
      this.workers.push(w);
    }
  }
  /** spec: { recipe, params, module, seed }. Resolves to { size, albedo[], normal[], orm[] } (mip levels). */
  /** preview: a small, fast version used while the full one is generated (jumps the queue). */
  get(spec, size, { preview = false } = {}) {
    const key = JSON.stringify([spec.recipe, spec.module || '', spec.params || {}, spec.seed ?? 1, size]);
    if (!this.cache.has(key)) {
      this.pending++;
      if (preview) this.previewPending = (this.previewPending || 0) + 1;
      const module = spec.module ? new URL(spec.module, location.origin + '/').href : undefined;
      const job = (async () => {
        const dbKey = key + '#' + (await this.sourceHash(module));
        const hit = await dbGet(this.db, dbKey);
        if (hit) {
          this.cacheHits++;
          return this.run({ type: 'mips', size: hit.size, albedo: hit.albedo, normal: hit.normal, orm: hit.orm }, [hit.albedo.buffer, hit.normal.buffer, hit.orm.buffer], preview);
        }
        const baked = await this.run({ recipe: spec.recipe, module, params: spec.params, size, seed: spec.seed ?? 1 }, [], preview);
        dbPut(this.db, dbKey, { size: baked.size, albedo: baked.albedo[0].slice(), normal: baked.normal[0].slice(), orm: baked.orm[0].slice() });
        return baked;
      })();
      job.finally(() => { this.pending--; this.done++; if (preview) this.previewPending--; }).catch(() => {});
      this.cache.set(key, job);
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
      w.busy = true; w.postMessage(msg, transfer);
    }
  }
  /** Hash of the source code a recipe depends on (built-in files, or the game's recipe module). */
  sourceHash(module) {
    const k = module || 'builtin';
    if (!this.hashes.has(k)) {
      const urls = module ? [module, ...BUILTIN.slice(1)] : BUILTIN;
      this.hashes.set(k, Promise.all(urls.map((u) => fetch(u).then((r) => r.text()).catch(() => '')))
        .then((texts) => fnv(texts.join('\n'))));
    }
    return this.hashes.get(k);
  }
  get busy() { return this.pending > 0; }
  /** True while the first (preview) textures are still being made: the scene is not presentable yet. */
  get loading() { return (this.previewPending || 0) > 0; }
}

function fnv(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function openDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
async function dbGet(dbp, key) {
  const db = await dbp; if (!db) return null;
  return new Promise((resolve) => {
    try { const r = db.transaction(STORE).objectStore(STORE).get(key); r.onsuccess = () => resolve(r.result || null); r.onerror = () => resolve(null); }
    catch { resolve(null); }
  });
}
async function dbPut(dbp, key, value) {
  const db = await dbp; if (!db) return;
  try { db.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key); } catch { /* storage full or blocked: cache is optional */ }
}
