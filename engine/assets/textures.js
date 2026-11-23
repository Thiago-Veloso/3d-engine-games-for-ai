// Procedural texture generation pool (web workers) with a cache keyed by recipe + params + size.
export class TexturePool {
  constructor(workers = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1))) {
    this.workers = [];
    this.queue = [];
    this.cache = new Map();
    this.pending = 0;
    this.done = 0;
    this.nextId = 1;
    this.callbacks = new Map();
    for (let i = 0; i < workers; i++) {
      const w = new Worker(new URL('./texture-worker.js', import.meta.url), { type: 'module' });
      w.busy = false;
      w.onmessage = ({ data }) => {
        const cb = this.callbacks.get(data.id); this.callbacks.delete(data.id);
        w.busy = false; this.pending--; this.done++;
        data.error ? cb.reject(new Error(data.error)) : cb.resolve(data.baked);
        this.pump();
      };
      this.workers.push(w);
    }
  }
  /** spec: { recipe, params, module, seed }. Resolves to { size, albedo[], normal[], orm[] } (mip levels). */
  get(spec, size) {
    const key = JSON.stringify([spec.recipe, spec.module || '', spec.params || {}, spec.seed ?? 1, size]);
    if (!this.cache.has(key)) {
      this.pending++;
      const module = spec.module ? new URL(spec.module, location.origin + '/').href : undefined;
      this.cache.set(key, new Promise((resolve, reject) => {
        const id = this.nextId++;
        this.callbacks.set(id, { resolve, reject });
        this.queue.push({ id, recipe: spec.recipe, module, params: spec.params, size, seed: spec.seed ?? 1 });
        this.pump();
      }));
    }
    return this.cache.get(key);
  }
  pump() {
    for (const w of this.workers) {
      if (w.busy || !this.queue.length) continue;
      w.busy = true; w.postMessage(this.queue.shift());
    }
  }
  get busy() { return this.pending > 0; }
}
