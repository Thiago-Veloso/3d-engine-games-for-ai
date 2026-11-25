import { navConfig, bakeTile } from './bake.js';
import { TriangleSink, gatherTile } from './gather.js';

const NULL_IDX = 0xffff, PORTAL = 0x8000, TILE_POLYS = 4096;
const SIDE_DX = [-1, 0, 1, 0], SIDE_DZ = [0, 1, 0, -1];
const now = () => performance.now();

export class NavWorkers {
  constructor(count) {
    this.workers = []; this.next = 1; this.waiting = new Map();
    if (typeof Worker === 'undefined' || count <= 0) return;
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL('./nav-worker.js', import.meta.url), { type: 'module' });
      w.onmessage = ({ data }) => { const cb = this.waiting.get(data.id); this.waiting.delete(data.id); w.jobs--; if (cb) data.error ? cb.reject(new Error(data.error)) : cb.resolve(data); };
      w.onerror = (e) => { console.error('[motor] nav worker failed:', e.message || e); e.preventDefault?.(); };
      w.jobs = 0;
      this.workers.push(w);
    }
  }
  get size() { return this.workers.length; }
  run(slot, msg, transfer) {
    const w = this.workers[slot % this.workers.length], id = this.next++;
    w.jobs++;
    return new Promise((resolve, reject) => { this.waiting.set(id, { resolve, reject }); w.postMessage({ ...msg, id }, transfer); });
  }
  close() { for (const w of this.workers) w.terminate(); this.workers = []; }
}

export class NavMesh {
  constructor(engine, opts = {}) {
    this.engine = engine;
    this.opts = opts;
    this.name = opts.name || 'navmesh';
    this.cfg = navConfig(opts);
    this.bounds = opts.bounds || null;
    this.around = opts.around ? { radius: 160, hysteresis: 32, focus: () => engine.camera.position, ...opts.around } : null;
    this.budget = opts.budget ?? 2; this.carveInterval = opts.carveInterval ?? 0.25; this.lastBuilt = new Map();
    this.areaNames = [null, 'walkable']; this.areaIds = { walkable: 1 };
    this.costs = new Float32Array(64).fill(1);
    for (const [name, a] of Object.entries(opts.areas || {})) this.defineArea(name, a);
    this.areaOfFn = opts.areaOf || null;
    this.gatherOpts = { mask: opts.mask !== undefined ? engine.physics.maskOf(opts.mask) : undefined, include: opts.include || null, kinematic: !!opts.kinematic, areaOf: (c) => this.areaOfCollider(c) };
    this.tiles = new Map(); this.byId = new Map(); this.nextTileId = 0;
    this.dirty = new Set(); this.geomDirty = new Set(); this.geomVersion = new Map(); this.cached = new Map(); this.carving = new Set(); this.pending = new Map(); this.done = [];
    this.wanted = null; this.lastFocus = null;
    this.volumes = new Set(); this.obstacles = new Set(); this.links = new Set(); this.nextLinkId = 1; this.linkById = new Map();
    this.sink = new TriangleSink();
    this.workers = new NavWorkers(opts.workers ?? Math.max(1, Math.min(3, (globalThis.navigator?.hardwareConcurrency || 4) - 2)));
    this.inflightMax = Math.max(1, this.workers.size) * 2;
    this.waiters = [];
    this.listeners = [];
    this.version = 0;
    this.debug = opts.debug === false ? false : typeof opts.debug === 'object' ? opts.debug : true;
    this.stats = { tiles: 0, polys: 0, building: 0, queued: 0, builds: 0, bakeMs: { last: 0, max: 0, total: 0 }, workMs: { last: 0, max: 0, total: 0 }, carveMs: { last: 0, max: 0, total: 0 }, misses: 0, gatherMs: { last: 0, max: 0 }, applyMs: { last: 0, max: 0 }, frameMs: 0, frameMaxMs: 0, triangles: 0 };
    this.onStatic = (box, c) => { if (!(c && c.terrain && c.name === 'safety floor')) this.markBox(box); };
    engine.physics.staticListeners.push(this.onStatic);
    if (opts.auto !== false) this.markAll();
  }

  defineArea(name, a = {}) {
    if (!(name in this.areaIds)) {
      if (this.areaNames.length >= 64) throw new Error('navmesh: more than 63 areas');
      this.areaIds[name] = this.areaNames.length; this.areaNames.push(name);
    }
    this.costs[this.areaIds[name]] = a.cost ?? 1;
    return this.areaIds[name];
  }
  area(name) {
    if (typeof name === 'number') return name;
    if (name === null || name === undefined) return 1;
    const id = this.areaIds[name];
    if (id === undefined) throw new Error(`navmesh: unknown area "${name}" (define it in areas: { ${name}: { cost } })`);
    return id;
  }
  areaOfCollider(c) {
    if (this.areaOfFn) {
      const r = this.areaOfFn(c);
      if (r === false) return 0;
      if (r !== undefined && r !== null) return this.area(r);
    }
    if (c.surface && this.areaIds[c.surface] !== undefined) return this.areaIds[c.surface];
    return 1;
  }

  tileKey(tx, tz) { return tx + ',' + tz; }
  tileRange(box, pad = 0) {
    const s = this.cfg.tileSize;
    return [Math.floor((box[0] - pad) / s), Math.floor((box[3] + pad) / s), Math.floor((box[2] - pad) / s), Math.floor((box[5] + pad) / s)];
  }
  inBounds(tx, tz) {
    const b = this.bounds; if (!b) return true;
    const s = this.cfg.tileSize;
    return (tx + 1) * s > b.min[0] && tx * s < b.max[0] && (tz + 1) * s > b.min[2] && tz * s < b.max[2];
  }
  isWanted(tx, tz) { return this.inBounds(tx, tz) && (!this.wanted || this.wanted.has(this.tileKey(tx, tz))); }
  markBox(box, geometry = true) {
    if (!this.bounds && !this.around && (box[3] - box[0] > 1e5 || box[5] - box[2] > 1e5)) { this.boundless = true; return; }
    const pad = (this.cfg.border + 1) * this.cfg.cs;
    let [x0, x1, z0, z1] = this.tileRange(box, pad);
    if (this.bounds) {
      const r = this.tileRange([this.bounds.min[0], 0, this.bounds.min[2], this.bounds.max[0] - 1e-6, 0, this.bounds.max[2] - 1e-6]);
      x0 = Math.max(x0, r[0]); x1 = Math.min(x1, r[1]); z0 = Math.max(z0, r[2]); z1 = Math.min(z1, r[3]);
    }
    const mark = (k) => { this.dirty.add(k); if (geometry) { this.geomDirty.add(k); this.geomVersion.set(k, (this.geomVersion.get(k) || 0) + 1); } };
    if (this.wanted) {
      if ((x1 - x0 + 1) * (z1 - z0 + 1) <= this.wanted.size) { for (let tz = z0; tz <= z1; tz++) for (let tx = x0; tx <= x1; tx++) { const k = this.tileKey(tx, tz); if (this.wanted.has(k)) mark(k); } }
      else for (const k of this.wanted) { const [tx, tz] = k.split(',').map(Number); if (tx >= x0 && tx <= x1 && tz >= z0 && tz <= z1) mark(k); }
      return;
    }
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 1e5) return;
    for (let tz = z0; tz <= z1; tz++) for (let tx = x0; tx <= x1; tx++) mark(this.tileKey(tx, tz));
  }
  markAll() {
    if (this.around) { this.wanted = null; this.lastFocus = null; return; }
    let b = this.bounds;
    if (!b) {
      const ph = this.engine.physics, box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (const c of ph.colliders) {
        if (c.body || c.trigger || c === ph.safetyCollider) continue;
        const a = c.aabb(); if (a[3] - a[0] > 1e5 || a[5] - a[2] > 1e5) continue;
        for (let k = 0; k < 3; k++) { box[k] = Math.min(box[k], a[k]); box[k + 3] = Math.max(box[k + 3], a[k + 3]); }
      }
      if (box[0] > box[3]) return;
      b = { min: box.slice(0, 3), max: box.slice(3) };
    }
    this.markBox([b.min[0], b.min[1] ?? -1e9, b.min[2], b.max[0] - 1e-6, b.max[1] ?? 1e9, b.max[2] - 1e-6]);
  }
  rebuild(box) { if (box) this.markBox(box.min ? [box.min[0], 0, box.min[2], box.max[0], 0, box.max[2]] : box); else this.markAll(); return this.whenReady(); }

  updateWanted() {
    const A = this.around, p = A.focus(), s = this.cfg.tileSize;
    if (this.lastFocus && Math.hypot(p[0] - this.lastFocus[0], p[2] - this.lastFocus[2]) < s / 4 && this.wanted) return;
    this.lastFocus = [p[0], p[1], p[2]];
    const R = A.radius, H = A.radius + A.hysteresis, want = new Set();
    const x0 = Math.floor((p[0] - R) / s), x1 = Math.floor((p[0] + R) / s), z0 = Math.floor((p[2] - R) / s), z1 = Math.floor((p[2] + R) / s);
    const dist = (tx, tz) => Math.hypot(Math.max(tx * s - p[0], 0, p[0] - (tx + 1) * s), Math.max(tz * s - p[2], 0, p[2] - (tz + 1) * s));
    for (let tz = z0; tz <= z1; tz++) for (let tx = x0; tx <= x1; tx++) if (this.inBounds(tx, tz) && dist(tx, tz) <= R) want.add(this.tileKey(tx, tz));
    for (const [k, t] of this.tiles) if (!want.has(k) && dist(t.tx, t.tz) <= H) want.add(k);
    for (const k of want) if (!this.tiles.has(k) && !this.pending.has(k)) this.dirty.add(k);
    for (const k of [...this.tiles.keys()]) if (!want.has(k)) { this.removeTile(this.tiles.get(k)); this.cached.delete(k); this.carving.delete(k); }
    for (const k of [...this.dirty]) if (!want.has(k)) { this.dirty.delete(k); this.cached.delete(k); }
    this.wanted = want;
  }

  update() {
    const t0 = now(), st = this.stats;
    this.lastUpdate = t0;
    if (this.around) this.updateWanted();
    if (this.obstacles.size) this.updateFollowers();
    while (this.done.length && (now() - t0 < this.budget || !st.applied)) { st.applied = true; this.apply(this.done.shift()); }
    st.applied = false;
    let dispatched = 0;
    if (this.dirty.size) {
      const order = this.dirtyOrder();
      for (const key of order) {
        if (this.pending.size >= this.inflightMax) break;
        if (dispatched && now() - t0 > this.budget) break;
        if (this.pending.has(key)) continue;
        if (!this.geomDirty.has(key) && this.cached.has(key) && t0 - (this.lastBuilt.get(key) || -1e9) < this.carveInterval * 1000) continue;
        this.dirty.delete(key);
        this.dispatch(key); dispatched++;
      }
    }
    st.tiles = this.tiles.size; st.building = this.pending.size; st.queued = this.dirty.size;
    st.frameMs = now() - t0; st.frameMaxMs = Math.max(st.frameMaxMs, st.frameMs);
    if (!this.dirty.size && !this.pending.size && !this.done.length && this.waiters.length) { const w = this.waiters; this.waiters = []; w.forEach((r) => r()); }
  }
  dirtyOrder() {
    const keys = [...this.dirty];
    if (keys.length < 2) return keys;
    const p = this.around ? this.around.focus() : this.engine.camera.position, s = this.cfg.tileSize;
    const d = (k) => { const [tx, tz] = k.split(',').map(Number); return Math.hypot((tx + 0.5) * s - p[0], (tz + 0.5) * s - p[2]); };
    return keys.map((k) => [d(k), k]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }
  get ready() { return !this.dirty.size && !this.pending.size && !this.done.length && (!this.around || !!this.wanted); }
  whenReady() {
    if (this.ready) return Promise.resolve(this);
    return new Promise((r) => { this.waiters.push(() => r(this)); this.pump(); });
  }
  pump() {
    if (this.pumping) return;
    this.pumping = true;
    const tick = () => {
      if (this.closed || this.ready) { this.pumping = false; if (this.ready) this.update(); return; }
      if (now() - (this.lastUpdate || 0) > 40) this.update();
      setTimeout(tick, 8);
    };
    tick();
  }

  shapesFor(box) {
    const over = (sh) => sh.bounds[0] <= box[3] && sh.bounds[2] >= box[0] && sh.bounds[1] <= box[5] && sh.bounds[3] >= box[2];
    const volumes = [], obstacles = [];
    for (const v of this.volumes) if (over(v)) volumes.push(v.shape);
    for (const o of this.obstacles) if (o.enabled && over(o)) obstacles.push(o.shape);
    return { volumes, obstacles };
  }
  tileBox(key) {
    const [tx, tz] = key.split(',').map(Number), c = this.cfg, s = c.tileSize, pad = (c.border + 1) * c.cs;
    const bmin = [tx * s, this.bounds?.min[1] ?? -1e9, tz * s], bmax = [(tx + 1) * s, this.bounds?.max[1] ?? 1e9, (tz + 1) * s];
    return { tx, tz, bmin, bmax, box: [bmin[0] - pad, bmin[1], bmin[2] - pad, bmax[0] + pad, bmax[1], bmax[2] + pad] };
  }
  tileInput(key) {
    const { tx, tz, box } = this.tileBox(key), c = this.cfg;
    let { bmin, bmax } = this.tileBox(key);
    const t0 = now();
    const n = gatherTile(this.engine.physics, box, this.gatherOpts, this.sink);
    const ms = now() - t0; this.stats.gatherMs.last = ms; this.stats.gatherMs.max = Math.max(this.stats.gatherMs.max, ms);
    if (this.sink.empty) return null;
    bmin = [bmin[0], Math.max(bmin[1], this.sink.ymin - 1), bmin[2]]; bmax = [bmax[0], Math.min(bmax[1], this.sink.ymax + c.height + 1), bmax[2]];
    const { tris, areas, heights } = this.sink.take();
    return { key, tx, tz, bmin, bmax, tris, areas, heights, ...this.shapesFor(box), colliders: n };
  }
  dispatch(key) {
    const geom = this.geomDirty.has(key) || !this.cached.has(key);
    this.geomDirty.delete(key);
    const version = this.geomVersion.get(key) || 0, { box } = this.tileBox(key);
    let input;
    if (geom) {
      input = this.tileInput(key);
      if (!input) { this.cached.delete(key); const t = this.tiles.get(key); if (t) this.removeTile(t); return; }
      this.stats.triangles = input.tris.length / 9 + this.sink.cells * 2;
      this.cached.set(key, { bmin: input.bmin, bmax: input.bmax, version });
    } else {
      const c = this.cached.get(key);
      input = { key, tx: Number(key.split(',')[0]), tz: Number(key.split(',')[1]), bmin: c.bmin, bmax: c.bmax, reuse: true, ...this.shapesFor(box) };
    }
    input.version = version;
    input.keep = this.carving.has(key) || input.obstacles.length > 0;
    if (input.keep) this.carving.add(key);
    const job = { key, started: now(), reuse: !geom };
    this.lastBuilt.set(key, job.started);
    this.pending.set(key, job);
    const cfg = this.cfg;
    const run = this.workers.size
      ? this.workers.run(hash(key), { op: 'bake', input, cfg }, geom ? [input.tris.buffer, input.areas.buffer, ...input.heights.flatMap((P) => [P.h.buffer, P.diag.buffer])] : [])
      : Promise.resolve().then(() => this.bakeHere(input, cfg));
    run.then((d) => {
      if (this.pending.get(key) !== job) return;
      this.pending.delete(key);
      if (d.miss) { this.cached.delete(key); this.dirty.add(key); this.stats.misses++; return; }
      const tile = d.tile;
      const ms = now() - job.started, B = this.stats.bakeMs; B.last = ms; B.max = Math.max(B.max, ms); B.total += ms; this.stats.builds++;
      const wms = tile.stats.ms.total, W = job.reuse ? this.stats.carveMs : this.stats.workMs; W.last = wms; W.max = Math.max(W.max, wms); W.total += wms; W.count = (W.count || 0) + 1;
      if (!this.isWanted(tile.tx, tile.tz) || this.closed) return;
      this.done.push(tile);
    }, (err) => {
      if (this.pending.get(key) === job) this.pending.delete(key);
      console.error(`[motor] navmesh ${this.name}: tile ${key} failed:`, err);
    });
  }
  bakeHere(input, cfg) {
    const c = this.localCache || (this.localCache = new Map());
    let cached = null;
    if (input.reuse) { const e = c.get(input.key); if (!e || e.version !== input.version) return { miss: true }; cached = e.cf; }
    const tile = bakeTile(input, cfg, cached);
    if (input.keep) { c.delete(input.key); c.set(input.key, { version: input.version, cf: tile.compact }); while (c.size > 32) c.delete(c.keys().next().value); }
    delete tile.compact;
    return { tile };
  }

  obstacle(o) {
    const nav = this, follow = o.body || o.entity !== undefined ? o : null;
    const ob = {
      shape: null, bounds: null, _enabled: o.enabled !== false, threshold: o.threshold ?? Math.max(0.1, this.cfg.cs * 2), follow, last: null, userData: o.userData,
      get enabled() { return this._enabled; }, set enabled(v) { v = !!v; if (v === this._enabled) return; this._enabled = v; nav.markBox(boxOf(this), false); },
      move(position, yaw) {
        const old = boxOf(this);
        const spec = { ...this.spec, position: position ? position.slice() : this.spec.position, ...(yaw !== undefined ? { yaw } : {}) };
        this.setSpec(spec);
        if (this._enabled) { nav.markBox(old, false); nav.markBox(boxOf(this), false); }
        return this;
      },
      setSpec(spec) { this.spec = spec; this.shape = shapeOf(spec, 0); this.bounds = boundsOf(this.shape); this.last = [spec.position[0], spec.position[1], spec.position[2], spec.yaw ?? 0]; },
      remove() { nav.obstacles.delete(this); if (this._enabled) nav.markBox(boxOf(this), false); },
    };
    ob.setSpec(follow ? this.followSpec(o) : o);
    this.obstacles.add(ob);
    if (ob._enabled) this.markBox(boxOf(ob), false);
    return ob;
  }
  followSpec(o) {
    const pad = o.padding ?? 0;
    if (o.body) {
      const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (const c of o.body.colliders) { const a = c.aabb(); for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], a[k]); b[k + 3] = Math.max(b[k + 3], a[k + 3]); } }
      return { position: [(b[0] + b[3]) / 2, b[1], (b[2] + b[5]) / 2], size: [b[3] - b[0] + pad * 2, b[4] - b[1], b[5] - b[2] + pad * 2], ymin: b[1] - 0.5, ymax: b[4] };
    }
    const t = this.engine.world.get(o.entity, 'transform');
    const p = t ? t.position : [0, 0, 0], yaw = t?.rotation ? t.rotation[1] : 0;
    return o.radius !== undefined ? { position: p.slice(), radius: o.radius + pad, height: o.height ?? 2 } : { position: p.slice(), size: (o.size || [1, 2, 1]).map((v, i) => (i === 1 ? v : v + pad * 2)), yaw };
  }
  updateFollowers() {
    for (const ob of this.obstacles) {
      if (!ob.follow) continue;
      if (ob.follow.body && !this.engine.physics.bodies.has(ob.follow.body)) { ob.remove(); continue; }
      const spec = this.followSpec(ob.follow), L = ob.last;
      const moved = Math.hypot(spec.position[0] - L[0], spec.position[2] - L[2]) > ob.threshold || Math.abs(spec.position[1] - L[1]) > ob.threshold * 2 || Math.abs(((spec.yaw ?? 0) - L[3] + 540) % 360 - 180) > 10;
      if (moved || (spec.size && ob.spec.size && Math.abs(spec.size[0] - ob.spec.size[0]) + Math.abs(spec.size[2] - ob.spec.size[2]) > ob.threshold)) {
        const old = boxOf(ob); ob.setSpec(spec);
        if (ob._enabled) { this.markBox(old, false); this.markBox(boxOf(ob), false); }
      }
    }
  }

  apply(data) {
    const t0 = now();
    const old = this.tiles.get(data.key);
    if (old) this.removeTile(old, true);
    if (!data.npolys) { this.stats.applyMs.last = now() - t0; this.changed(); return; }
    if (data.npolys >= TILE_POLYS) console.warn(`[motor] navmesh ${this.name}: tile ${data.key} has ${data.npolys} polygons (limit ${TILE_POLYS - 1}); use a smaller tileSize`);
    const t = makeTile(++this.nextTileId, data);
    this.tiles.set(t.key, t); this.byId.set(t.id, t);
    for (let side = 0; side < 4; side++) {
      const o = this.tiles.get(this.tileKey(t.tx + SIDE_DX[side], t.tz + SIDE_DZ[side]));
      if (o) this.connect(t, o, side);
    }
    this.stats.polys += t.npolys;
    for (const l of this.links) if (!l.attached || l.near(t)) this.attachLink(l);
    const ms = now() - t0; this.stats.applyMs.last = ms; this.stats.applyMs.max = Math.max(this.stats.applyMs.max, ms);
    this.changed(t);
  }
  removeTile(t, replacing = false) {
    if (this.tiles.get(t.key) !== t) return;
    this.tiles.delete(t.key); this.byId.delete(t.id);
    this.stats.polys -= t.npolys;
    for (let side = 0; side < 4; side++) {
      const o = this.tiles.get(this.tileKey(t.tx + SIDE_DX[side], t.tz + SIDE_DZ[side]));
      if (!o) continue;
      for (let p = 0; p < o.npolys; p++) { const L = o.links[p]; for (let i = L.length - 1; i >= 0; i--) if (L[i].tile === t.id) L.splice(i, 1); }
    }
    for (const l of this.links) if (l.tiles.has(t.id)) this.detachLink(l);
    t.removed = true;
    if (!replacing) this.changed();
  }
  changed(tile) { this.version++; for (const f of this.listeners) f(tile); }
  onChange(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((f) => f !== fn); }; }

  connect(a, b, side) {
    const opp = (side + 2) & 3, axis = side & 1 ? 2 : 0, along = axis === 0 ? 2 : 0, eps = this.cfg.cs * 0.25, climb = this.cfg.climb + this.cfg.ch * 2;
    const nvp = a.nvp;
    for (let p = 0; p < a.npolys; p++) for (let j = 0; j < nvp; j++) {
      const va = a.polys[p * nvp + j]; if (va === NULL_IDX) break;
      if (a.neis[p * nvp + j] !== (PORTAL | side)) continue;
      const vb = a.polys[p * nvp + (j + 1 < nvp && a.polys[p * nvp + j + 1] !== NULL_IDX ? j + 1 : 0)];
      const A0 = a.verts[va * 3 + along], A1 = a.verts[vb * 3 + along], Ay0 = a.verts[va * 3 + 1], Ay1 = a.verts[vb * 3 + 1], Ac = a.verts[va * 3 + axis];
      for (let q = 0; q < b.npolys; q++) for (let k = 0; k < nvp; k++) {
        const wa = b.polys[q * nvp + k]; if (wa === NULL_IDX) break;
        if (b.neis[q * nvp + k] !== (PORTAL | opp)) continue;
        const wb = b.polys[q * nvp + (k + 1 < nvp && b.polys[q * nvp + k + 1] !== NULL_IDX ? k + 1 : 0)];
        if (Math.abs(b.verts[wa * 3 + axis] - Ac) > eps) continue;
        const B0 = b.verts[wa * 3 + along], B1 = b.verts[wb * 3 + along];
        const lo = Math.max(Math.min(A0, A1), Math.min(B0, B1)), hi = Math.min(Math.max(A0, A1), Math.max(B0, B1));
        if (hi - lo < eps) continue;
        const ya = (x) => Ay0 + (Ay1 - Ay0) * ((x - A0) / (A1 - A0 || 1)), yb = (x) => b.verts[wa * 3 + 1] + (b.verts[wb * 3 + 1] - b.verts[wa * 3 + 1]) * ((x - B0) / (B1 - B0 || 1));
        if (Math.abs(ya(lo) - yb(lo)) > climb || Math.abs(ya(hi) - yb(hi)) > climb) continue;
        const ta0 = (lo - A0) / (A1 - A0), ta1 = (hi - A0) / (A1 - A0), tb0 = (lo - B0) / (B1 - B0), tb1 = (hi - B0) / (B1 - B0);
        a.links[p].push({ ref: b.id * TILE_POLYS + q, tile: b.id, edge: j, tmin: Math.min(ta0, ta1), tmax: Math.max(ta0, ta1) });
        b.links[q].push({ ref: a.id * TILE_POLYS + p, tile: a.id, edge: k, tmin: Math.min(tb0, tb1), tmax: Math.max(tb0, tb1) });
      }
    }
  }

  tileOf(ref) { return ref > 0 ? this.byId.get(Math.floor(ref / TILE_POLYS)) || null : null; }
  polyOf(ref) { return ref % TILE_POLYS; }
  valid(ref) {
    if (ref < 0) { const l = this.linkById.get(-ref); return !!(l && l.attached && l.enabled); }
    const t = this.tileOf(ref); return !!t && this.polyOf(ref) < t.npolys;
  }
  areaOf(ref) { if (ref < 0) { const l = this.linkById.get(-ref); return l ? l.areaId : 0; } const t = this.tileOf(ref); return t ? t.areas[this.polyOf(ref)] : 0; }
  areaName(ref) { return this.areaNames[this.areaOf(ref)] || null; }

  polyVerts(t, p, out) {
    let n = 0;
    for (let j = 0; j < t.nvp; j++) {
      const v = t.polys[p * t.nvp + j]; if (v === NULL_IDX) break;
      out[n * 3] = t.verts[v * 3]; out[n * 3 + 1] = t.verts[v * 3 + 1]; out[n * 3 + 2] = t.verts[v * 3 + 2]; n++;
    }
    return n;
  }
  polyHeight(t, p, x, z) {
    const d = t.detail, o = p * 5;
    if (d && d.offsets[o] >= 0) {
      const ds = d.spacing, gx0 = d.offsets[o + 1], gz0 = d.offsets[o + 2], nx = d.offsets[o + 3], nz = d.offsets[o + 4], base = d.offsets[o];
      const fx = Math.max(0, Math.min(nx - 1.0001, x / ds - gx0)), fz = Math.max(0, Math.min(nz - 1.0001, z / ds - gz0));
      const ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz, S = d.samples, i0 = base + iz * nx + ix;
      return (S[i0] * (1 - u) + S[i0 + 1] * u) * (1 - v) + (S[i0 + nx] * (1 - u) + S[i0 + nx + 1] * u) * v;
    }
    const V = SCRATCH, n = this.polyVerts(t, p, V);
    for (let i = 1; i < n - 1; i++) {
      const h = triHeight(V[0], V[1], V[2], V[i * 3], V[i * 3 + 1], V[i * 3 + 2], V[i * 3 + 3], V[i * 3 + 4], V[i * 3 + 5], x, z);
      if (h !== null) return h;
    }
    let best = V[1], bd = Infinity;
    for (let i = 0; i < n; i++) { const dd = (V[i * 3] - x) ** 2 + (V[i * 3 + 2] - z) ** 2; if (dd < bd) { bd = dd; best = V[i * 3 + 1]; } }
    return best;
  }
  closestOnPoly(ref, p, out = [0, 0, 0]) {
    const t = this.tileOf(ref); if (!t) return null;
    const poly = this.polyOf(ref), V = SCRATCH2, n = this.polyVerts(t, poly, V);
    if (insidePoly(V, n, p[0], p[2])) { out[0] = p[0]; out[2] = p[2]; out[1] = this.polyHeight(t, poly, p[0], p[2]); out.inside = true; return out; }
    let bd = Infinity, bx = 0, bz = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = V[j * 3], az = V[j * 3 + 2], ex = V[i * 3] - ax, ez = V[i * 3 + 2] - az, l = ex * ex + ez * ez;
      let s = l > 0 ? ((p[0] - ax) * ex + (p[2] - az) * ez) / l : 0; s = Math.max(0, Math.min(1, s));
      const qx = ax + ex * s, qz = az + ez * s, dd = (qx - p[0]) ** 2 + (qz - p[2]) ** 2;
      if (dd < bd) { bd = dd; bx = qx; bz = qz; }
    }
    out[0] = bx; out[2] = bz; out[1] = this.polyHeight(t, poly, bx, bz); out.inside = false;
    return out;
  }
  nearest(p, opts = {}) {
    const ext = opts.extents || [this.cfg.radius * 4 + 1, this.cfg.height + this.cfg.climb * 2, this.cfg.radius * 4 + 1];
    const box = [p[0] - ext[0], p[1] - ext[1], p[2] - ext[2], p[0] + ext[0], p[1] + ext[1], p[2] + ext[2]];
    const filter = opts.filter ? this.filter(opts.filter) : null;
    const [x0, x1, z0, z1] = this.tileRange(box);
    let best = null, bd = Infinity;
    const q = [0, 0, 0];
    for (let tz = z0; tz <= z1; tz++) for (let tx = x0; tx <= x1; tx++) {
      const t = this.tiles.get(this.tileKey(tx, tz)); if (!t) continue;
      const B = t.boxes;
      for (let i = 0; i < t.npolys; i++) {
        const o = i * 6;
        if (B[o] > box[3] || B[o + 3] < box[0] || B[o + 2] > box[5] || B[o + 5] < box[2] || B[o + 1] > box[4] || B[o + 4] < box[1]) continue;
        const ref = t.id * TILE_POLYS + i;
        if (filter && !filter.pass(t.areas[i])) continue;
        this.closestOnPoly(ref, p, q);
        if (Math.abs(q[1] - p[1]) > ext[1]) continue;
        const dy = q[1] - p[1], d = (q[0] - p[0]) ** 2 + (q[2] - p[2]) ** 2 + (q.inside ? Math.max(0, Math.abs(dy) - this.cfg.climb) ** 2 : dy * dy);
        if (d < bd) { bd = d; best = { ref, point: [q[0], q[1], q[2]], distance: 0, inside: q.inside }; }
      }
    }
    if (best) best.distance = Math.hypot(best.point[0] - p[0], best.point[1] - p[1], best.point[2] - p[2]);
    return best;
  }
  heightAt(x, z, y) {
    const r = this.nearest([x, y ?? 0, z], { extents: [0.01, y === undefined ? 1e5 : this.cfg.height, 0.01] });
    return r && r.inside ? r.point[1] : null;
  }

  filter(f) {
    if (f && f.pass) return f;
    const costs = this.costs.slice(), allowed = new Uint8Array(64).fill(1);
    allowed[0] = 0;
    if (f) {
      for (const [name, c] of Object.entries(f.costs || {})) costs[this.area(name)] = c;
      for (const name of f.exclude || []) allowed[this.area(name)] = 0;
      if (f.include) { allowed.fill(0); for (const name of f.include) allowed[this.area(name)] = 1; }
    }
    return { costs, allowed, pass: (a) => allowed[a] === 1, links: f?.links || null };
  }

  link(o) {
    const id = this.nextLinkId++, nav = this, cfg = this.cfg;
    const l = {
      id, ref: -id, start: o.start.slice(), end: o.end.slice(), bidirectional: o.bidirectional !== false, radius: o.radius ?? cfg.radius * 2 + cfg.cs * 2,
      area: o.area ?? null, areaId: o.area ? this.area(o.area) : 1, cost: o.cost ?? 0, kind: o.kind ?? null, userData: o.userData, _enabled: o.enabled !== false,
      attached: false, startRef: 0, endRef: 0, startPoint: null, endPoint: null, tiles: new Set(),
      get enabled() { return this._enabled; }, set enabled(v) { this._enabled = !!v; nav.changed(); },
      near(t) { const s = cfg.tileSize, pad = this.radius + cfg.cs * 4; return [this.start, this.end].some((p) => p[0] >= t.tx * s - pad && p[0] <= (t.tx + 1) * s + pad && p[2] >= t.tz * s - pad && p[2] <= (t.tz + 1) * s + pad); },
      remove() { nav.detachLink(this); nav.links.delete(this); nav.linkById.delete(this.id); nav.changed(); },
      move(start, end) { nav.detachLink(this); if (start) this.start = start.slice(); if (end) this.end = end.slice(); nav.attachLink(this); nav.changed(); },
    };
    this.links.add(l); this.linkById.set(id, l);
    this.attachLink(l);
    return l;
  }
  attachLink(l) {
    this.detachLink(l);
    const ext = [l.radius, this.cfg.climb * 2 + this.cfg.ch * 4, l.radius];
    const a = this.nearest(l.start, { extents: ext }), b = this.nearest(l.end, { extents: ext });
    if (!a || !b) return false;
    l.startRef = a.ref; l.endRef = b.ref; l.startPoint = a.point; l.endPoint = b.point;
    const ta = this.tileOf(a.ref), tb = this.tileOf(b.ref);
    ta.links[this.polyOf(a.ref)].push({ ref: l.ref, tile: ta.id, edge: -1, off: l, side: 0 });
    if (l.bidirectional) tb.links[this.polyOf(b.ref)].push({ ref: l.ref, tile: tb.id, edge: -1, off: l, side: 1 });
    l.tiles = new Set([ta.id, tb.id]);
    l.attached = true;
    return true;
  }
  detachLink(l) {
    if (!l.attached) return;
    for (const id of l.tiles) {
      const t = this.byId.get(id); if (!t) continue;
      for (let p = 0; p < t.npolys; p++) { const L = t.links[p]; for (let i = L.length - 1; i >= 0; i--) if (L[i].ref === l.ref) L.splice(i, 1); }
    }
    l.tiles = new Set(); l.attached = false; l.startRef = l.endRef = 0;
  }

  volume(o) {
    const nav = this, v = { shape: shapeOf(o, this.area(o.area ?? 'walkable')), bounds: null, remove() { nav.volumes.delete(v); nav.markBox(boxOf(v), false); } };
    v.bounds = boundsOf(v.shape);
    this.volumes.add(v); this.markBox(boxOf(v), false);
    return v;
  }

  summary() {
    const s = this.stats;
    return {
      name: this.name, tiles: this.tiles.size, polys: s.polys, building: this.pending.size, queued: this.dirty.size, ready: this.ready, builds: s.builds,
      bakeMs: { last: +s.bakeMs.last.toFixed(1), max: +s.bakeMs.max.toFixed(1), mean: s.builds ? +(s.bakeMs.total / s.builds).toFixed(1) : 0 },
      workMs: { last: +s.workMs.last.toFixed(1), max: +s.workMs.max.toFixed(1), mean: s.workMs.count ? +(s.workMs.total / s.workMs.count).toFixed(1) : 0, total: +s.workMs.total.toFixed(0), count: s.workMs.count || 0 },
      carveMs: { last: +s.carveMs.last.toFixed(1), max: +s.carveMs.max.toFixed(1), mean: s.carveMs.count ? +(s.carveMs.total / s.carveMs.count).toFixed(1) : 0, count: s.carveMs.count || 0 }, misses: s.misses,
      gatherMs: { last: +s.gatherMs.last.toFixed(2), max: +s.gatherMs.max.toFixed(2) }, applyMs: { last: +s.applyMs.last.toFixed(2), max: +s.applyMs.max.toFixed(2) },
      frameMs: +s.frameMs.toFixed(2), frameMaxMs: +s.frameMaxMs.toFixed(2), links: this.links.size, volumes: this.volumes.size, obstacles: this.obstacles.size,
      cell: [+this.cfg.cs.toFixed(3), +this.cfg.ch.toFixed(3)], tileSize: +this.cfg.tileSize.toFixed(2), areas: this.areaNames.slice(1),
    };
  }
  close() {
    this.closed = true;
    this.workers.close();
    const L = this.engine.physics.staticListeners, i = L.indexOf(this.onStatic); if (i >= 0) L.splice(i, 1);
    const N = this.engine.navmeshes, j = N.indexOf(this); if (j >= 0) N.splice(j, 1);
  }
}

const SCRATCH = new Float64Array(64), SCRATCH2 = new Float64Array(64);
function hash(key) { let h = 0; for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0; return Math.abs(h); }
function triHeight(ax, ay, az, bx, by, bz, cx, cy, cz, x, z) {
  const v0x = cx - ax, v0z = cz - az, v1x = bx - ax, v1z = bz - az, v2x = x - ax, v2z = z - az;
  const d00 = v0x * v0x + v0z * v0z, d01 = v0x * v1x + v0z * v1z, d02 = v0x * v2x + v0z * v2z, d11 = v1x * v1x + v1z * v1z, d12 = v1x * v2x + v1z * v2z;
  const den = d00 * d11 - d01 * d01; if (Math.abs(den) < 1e-12) return null;
  const u = (d11 * d02 - d01 * d12) / den, v = (d00 * d12 - d01 * d02) / den, e = 1e-4;
  return u >= -e && v >= -e && u + v <= 1 + e ? ay + (cy - ay) * u + (by - ay) * v : null;
}
export function insidePoly(V, n, x, z) {
  let pos = false, neg = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const c = (V[i * 3] - V[j * 3]) * (z - V[j * 3 + 2]) - (V[i * 3 + 2] - V[j * 3 + 2]) * (x - V[j * 3]);
    if (c > 1e-9) pos = true; else if (c < -1e-9) neg = true;
    if (pos && neg) return false;
  }
  return true;
}
function makeTile(id, d) {
  const n = d.npolys, nvp = d.nvp, boxes = new Float32Array(n * 6), links = new Array(n);
  for (let p = 0; p < n; p++) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let j = 0; j < nvp; j++) {
      const v = d.polys[p * nvp + j]; if (v === NULL_IDX) break;
      const x = d.verts[v * 3], y = d.verts[v * 3 + 1], z = d.verts[v * 3 + 2];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    const o = d.detail.offsets[p * 5];
    if (o >= 0) { const cnt = d.detail.offsets[p * 5 + 3] * d.detail.offsets[p * 5 + 4]; for (let k = 0; k < cnt; k++) { const yy = d.detail.samples[o + k]; y0 = Math.min(y0, yy); y1 = Math.max(y1, yy); } }
    boxes.set([x0, y0, z0, x1, y1, z1], p * 6);
    const L = [];
    for (let j = 0; j < nvp; j++) {
      if (d.polys[p * nvp + j] === NULL_IDX) break;
      const nb = d.neis[p * nvp + j];
      if (nb && !(nb & PORTAL)) L.push({ ref: id * TILE_POLYS + nb - 1, tile: id, edge: j, tmin: 0, tmax: 1 });
    }
    links[p] = L;
  }
  return { ...d, id, links, boxes, removed: false };
}
function shapeOf(o, area) {
  const ymin = o.ymin ?? (o.position ? o.position[1] - 1 : -Infinity), ymax = o.ymax ?? (o.position && o.height !== undefined ? o.position[1] + o.height : Infinity);
  if (o.points) return { type: 'poly', points: o.points.flat().length === o.points.length * 2 ? o.points.flat() : o.points.map((p) => [p[0], p[p.length - 1]]).flat(), ymin, ymax, area };
  if (o.radius !== undefined) return { type: 'cylinder', x: o.position[0], z: o.position[2], radius: o.radius, ymin, ymax, area };
  const s = o.size || [1, 1, 1];
  return { type: 'box', x: o.position[0], z: o.position[2], hx: s[0] / 2, hz: s[2] / 2, yaw: ((o.yaw ?? 0) * Math.PI) / 180, ymin: o.ymin ?? o.position[1] - 0.5, ymax: o.ymax ?? o.position[1] + s[1], area };
}
export function boundsOf(s) {
  if (s.type === 'cylinder') return [s.x - s.radius, s.z - s.radius, s.x + s.radius, s.z + s.radius];
  if (s.type === 'box') { const c = Math.abs(Math.cos(s.yaw)), n = Math.abs(Math.sin(s.yaw)), ex = c * s.hx + n * s.hz, ez = n * s.hx + c * s.hz; return [s.x - ex, s.z - ez, s.x + ex, s.z + ez]; }
  const P = s.points; let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < P.length; i += 2) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); z0 = Math.min(z0, P[i + 1]); z1 = Math.max(z1, P[i + 1]); }
  return [x0, z0, x1, z1];
}
export function boxOf(v) { const b = v.bounds; return [b[0], v.shape.ymin === -Infinity ? -1e9 : v.shape.ymin, b[1], b[2], v.shape.ymax === Infinity ? 1e9 : v.shape.ymax, b[3]]; }
export { TILE_POLYS, NULL_IDX, PORTAL };
