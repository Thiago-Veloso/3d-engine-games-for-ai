import { warn, reportError } from '../core/validate.js';

const TRACK = new Set(['add', 'instances', 'light', 'ambientVolume', 'water', 'terrain', 'addCollider', 'sound', 'view', 'grass', 'decal', 'navmesh', 'stream', 'reflectionProbe', 'irradianceVolume', 'system', 'asset', 'build', 'data', 'impostor']);
const LOADS = new Set(['asset', 'build', 'data']);

export class Level {
  constructor(manager, src, opts = {}) {
    this.manager = manager; this.engine = manager.engine; this.src = src; this.params = opts.params || {};
    this.name = opts.name || (typeof src === 'string' ? src : src?.name || 'level');
    this.entities = new Set(); this.assets = new Set(); this.handles = []; this.removers = []; this.colliders = [];
    this.total = 0; this.done = 0; this.state = 'loading'; this.listeners = []; this.terrain = false;
    this.times = { start: performance.now() };
    if (opts.onProgress) this.listeners.push(opts.onProgress);
    this.scene = this.proxy();
  }
  get progress() { return this.state === 'active' || this.state === 'ready' ? 1 : this.total ? Math.min(0.99, this.done / this.total) : 0; }
  onProgress(fn) { this.listeners.push(fn); return this; }
  emit() { const p = this.progress; for (const fn of this.listeners) { try { fn(p, this); } catch (e) { reportError(`level "${this.name}" progress: ${e.message || e}`); } } }
  job(p) {
    this.total++; this.emit();
    return Promise.resolve(p).finally(() => { this.done++; this.emit(); });
  }
  run(fn) {
    const w = this.engine.world, prev = w.owner;
    w.owner = this.entities;
    try { return fn(); } finally { w.owner = prev; }
  }

  proxy() {
    const scene = this.manager.scene, level = this, world = this.engine.world, ph = this.engine.physics, state = this.engine.state;
    const worldProxy = new Proxy(world, {
      get(t, k) { if (k === 'create') return (c) => level.run(() => t.create(c)); const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; },
      set(t, k, v) { t[k] = v; return true; },
    });
    const physProxy = new Proxy(ph, {
      get(t, k) {
        const v = t[k];
        if (typeof v !== 'function') return v;
        if (k === 'body' || k === 'collider' || k === 'character' || k === 'joint') return (...a) => { const r = v.apply(t, a); if (r) level.handles.push(() => (k === 'joint' ? t.removeJoint(r) : t.remove(r))); return r; };
        return v.bind(t);
      },
      set(t, k, v) { t[k] = v; return true; },
    });
    const stateProxy = new Proxy(state, {
      get(t, k) { const v = t[k]; if (k === 'register') return (...a) => { const off = v.apply(t, a); level.removers.push(off); return off; }; return typeof v === 'function' ? v.bind(t) : v; },
    });
    return new Proxy(scene, {
      get(t, k) {
        if (k === 'world') return worldProxy;
        if (k === 'physics') return physProxy;
        if (k === 'state') return stateProxy;
        if (k === 'level') return level;
        const v = t[k];
        if (typeof v !== 'function') return v;
        if (!TRACK.has(k)) return v.bind(t);
        return (...a) => {
          const r = level.run(() => v.apply(t, a));
          if (LOADS.has(k)) return level.job(r).then((x) => { if (x && typeof x === 'object' && x.parts) level.assets.add(x); return x; });
          if (k === 'impostor') return level.job(r);
          if (k === 'terrain') { level.terrain = true; return level.job(r).then((x) => { if (x) level.assets.add(x); return x; }); }
          if (k === 'addCollider') { if (a[2] === undefined) level.colliders.push(...(r || [])); return r; }
          if (k === 'system') { if (typeof r === 'function') level.removers.push(r); return r; }
          if (k === 'stream') { level.handles.push(() => { r.dispose?.(); const L = t.engine.streams, i = L.indexOf(r); if (i >= 0) L.splice(i, 1); }); return r; }
          if (k === 'navmesh') { level.handles.push(() => { const e = t.engine, i = e.navmeshes.indexOf(r); if (i >= 0) e.navmeshes.splice(i, 1); for (const c of [...(r.crowds || [])]) c.close?.(); r.dispose?.(); }); return r; }
          if (r && typeof r.remove === 'function') level.handles.push(() => r.remove());
          return r;
        };
      },
      set(t, k, v) { t[k] = v; return true; },
    });
  }

  async module() {
    const s = this.src;
    if (typeof s === 'function') return { setup: s };
    if (s && typeof s === 'object') return s;
    const path = s.startsWith('/') ? s : `/games/${this.engine.assets.game}/${s}`;
    return import(path.endsWith('.js') ? path : path + '.js');
  }

  async load() {
    try {
      this.mod = await this.job(this.module());
      if (!this.mod.setup && !this.mod.preload) throw new Error(`level "${this.name}" exports neither setup nor preload`);
      if (this.mod.preload) this.data = await this.job(this.mod.preload(this.scene, this.engine.kit || this.manager.scene.kit, this.params));
      await this.warm();
      this.state = 'ready'; this.times.ready = performance.now(); this.emit();
      return this;
    } catch (e) { this.state = 'failed'; this.error = e; reportError(`level "${this.name}": ${e.message || e}`); throw e; }
  }
  async warm() {
    const r = this.engine.renderer, mats = new Set();
    for (const a of this.assets) for (const p of a.parts || []) if (p.material) mats.add(p.material);
    if (!mats.size) return;
    const list = [...mats];
    for (const m of list) if (!r.prewarmList?.includes(m)) (r.prewarmList || (r.prewarmList = [])).push(m);
    await this.job(Promise.all([...list.map((m) => m.ready), r.prewarmAsync(list)]));
  }
  async activate() {
    if (this.state === 'loading') await this.ready;
    if (this.state !== 'ready') return this;
    this.state = 'activating';
    const t0 = performance.now();
    if (this.mod.setup) await this.mod.setup(this.scene, this.manager.scene.kit, this.params, this.data);
    await this.warm();
    this.state = 'active'; this.times.active = performance.now(); this.times.setupMs = this.times.active - t0; this.emit();
    return this;
  }

  async unload({ release = true } = {}) {
    if (this.state === 'unloaded') return this.report;
    const e = this.engine, w = e.world, t0 = performance.now(), before = this.manager.counts();
    this.state = 'unloading';
    try { if (this.mod?.teardown) await this.mod.teardown(this.scene, this.params, this.data); } catch (x) { reportError(`level "${this.name}" teardown: ${x.message || x}`); }
    for (const off of this.removers.splice(0)) off();
    for (const h of this.handles.splice(0).reverse()) { try { h(); } catch (x) { warn(`level "${this.name}": ${x.message || x}`); } }
    if (this.colliders.length) this.manager.scene.removeCollider(this.colliders.splice(0));
    let destroyed = 0;
    for (const id of this.entities) if (w.alive.has(id)) { w.destroy(id); destroyed++; }
    this.entities.clear();
    if (this.terrain) {
      e.heightAt = null; e.terrainData = null; e.renderer.occluder = null;
      if (e.physics.terrainCollider) { e.physics.removeCollider(e.physics.terrainCollider); e.physics.terrainCollider = null; }
      e.physics.groundPlane(0);
    }
    let released = 0;
    if (release) {
      const held = new Set();
      for (const L of this.manager.levels) if (L !== this && L.state !== 'unloaded') for (const a of L.assets) held.add(a);
      for (const name of ['model', 'instances']) for (const v of w.stores.get(name)?.values() || []) if (v.asset) held.add(v.asset);
      for (const a of this.assets) if (!held.has(a)) { e.assets.release(a); released++; }
    }
    this.assets.clear();
    this.state = 'unloaded';
    const i = this.manager.levels.indexOf(this);
    if (i >= 0) this.manager.levels.splice(i, 1);
    this.report = { destroyed, released, ms: +(performance.now() - t0).toFixed(2), before };
    return this.report;
  }
  info() {
    return { name: this.name, state: this.state, progress: +this.progress.toFixed(3), entities: this.entities.size, assets: this.assets.size, jobs: [this.done, this.total],
      loadMs: this.times.ready ? Math.round(this.times.ready - this.times.start) : null, setupMs: this.times.setupMs ? +this.times.setupMs.toFixed(1) : null, error: this.error ? String(this.error.message || this.error) : null };
  }
}

export class Levels {
  constructor(engine, scene) { this.engine = engine; this.scene = scene; this.levels = []; this.store = {}; }
  load(src, opts = {}) {
    const L = new Level(this, src, opts);
    this.levels.push(L);
    L.ready = L.load();
    L.ready.catch(() => {});
    L.active = opts.activate === false ? null : L.ready.then(() => L.activate());
    L.active?.catch(() => {});
    return L;
  }
  async switch(from, to, opts = {}) {
    const next = typeof to === 'object' && to instanceof Level ? to : this.load(to, { ...opts, activate: false });
    await next.ready;
    if (from) await (from instanceof Level ? from : this.levels.find((l) => l.name === from))?.unload();
    await next.activate();
    return next;
  }
  persist(id) { for (const L of this.levels) L.entities.delete(id); return id; }
  counts() {
    const e = this.engine, r = e.renderer, m = r.memory || {};
    return { entities: e.world.alive.size, meshes: m.meshes || 0, materials: m.materials || 0, textures: m.textures || 0, textureMB: +((m.textureBytes || 0) / 1048576).toFixed(2), meshMB: +((m.meshBytes || 0) / 1048576).toFixed(2),
      bodies: e.physics.bodies.size, colliders: e.physics.colliders.size, records: e.colliders.count?.() ?? null, lights: e.world.count('light'), systems: e.world.systems.length + e.clock.tickSystems.length };
  }
  info() { return this.levels.map((l) => l.info()); }
}
