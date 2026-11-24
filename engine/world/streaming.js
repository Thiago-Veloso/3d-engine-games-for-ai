// World streaming (docs/streaming.md): the cells of a grid are loaded and unloaded around a focus (the camera by default)
// by distance, with hysteresis and optional levels (coarser content farther away); cells are built off the main thread
// through the worker pool and placed within a time budget per frame, so streaming never hitches. The game decides what a
// cell contains (its build and load functions); the engine streams, batches each cell as its own region and releases
// everything the cell made when it unloads (entities, colliders, heightfields, occluder tiles, lights, sounds, GPU meshes).

const now = () => performance.now();

export class Streamer {
  /**
   * opts: cellSize (m), radius (m: cells whose nearest point is this close load) or levels ([radius of level 0, of level 1,
   * ...]: level i where the distance is within levels[i]), hysteresis (m: a cell unloads, or changes level, only that far
   * past its radius), focus () => [x, y, z], bounds { min: [x, z], max: [x, z] }, build (cell, params, kit) => data on the
   * main thread or { module, export, params } in a worker, load (cell, data, ctx), unload (cell, ctx), builds (worker
   * builds at once), budget (ms per frame for loading and unloading), lookAhead (0..1: cells in front of the camera first).
   */
  constructor(engine, opts = {}) {
    if (typeof opts.load !== 'function') throw new Error('scene.stream: load(cell, data, ctx) is required (it places the cell\'s content)');
    this.engine = engine;
    this.cellSize = opts.cellSize ?? 256;
    this.levels = opts.levels ? [...opts.levels] : null;
    this.radius = this.levels ? this.levels[this.levels.length - 1] : opts.radius ?? this.cellSize * 3;
    this.hysteresis = opts.hysteresis ?? this.cellSize / 2;
    this.focus = opts.focus || (() => engine.camera.position);
    this.bounds = opts.bounds || null;
    this.buildFn = opts.build || null;
    this.loadFn = opts.load; this.unloadFn = opts.unload || null;
    this.maxBuilds = opts.builds ?? 2;
    this.budget = opts.budget ?? 2;
    this.lookAhead = opts.lookAhead ?? 0.35;
    this.name = opts.name || 'stream';
    this.cells = new Map(); // region key -> cell (every version being built, loaded or unloading)
    this.queue = []; // cells waiting for a build slot
    this.toPlace = []; // built cells waiting to be placed
    this.building = 0;
    this.waiters = []; this.frameWaiters = []; this.want = new Map(); this.pendingUnloads = [];
    this.settled = false;
    this.enabled = true;
    this.stats = { loaded: 0, building: 0, queued: 0, waiting: 0, loads: 0, unloads: 0, cancelled: 0, buildMs: { last: 0, max: 0, total: 0 }, loadMs: { last: 0, max: 0, total: 0 }, frameMs: 0, frameMaxMs: 0 };
    // terrain tiles placed by cells answer heights for culling (terrain occlusion) and, without a game height function, heightAt
    this.occluder = { tiles: new Map(), cellSize: this.cellSize, sample: (x, z) => this.sampleHeight(x, z) };
    if (opts.heightAt) engine.heightAt = opts.heightAt;
  }

  gridKey(ix, iz) { return ix + ',' + iz; }
  /** Distance on the ground from (x, z) to the nearest point of a cell. */
  distance(ix, iz, x, z) {
    const s = this.cellSize, dx = Math.max(ix * s - x, 0, x - (ix + 1) * s), dz = Math.max(iz * s - z, 0, z - (iz + 1) * s);
    return Math.hypot(dx, dz);
  }
  /** The level a cell should have at distance d (-1: none), keeping `current` while it is within the hysteresis. */
  levelFor(d, current) {
    const H = this.hysteresis;
    if (!this.levels) return d <= this.radius || (current === 0 && d <= this.radius + H) ? 0 : -1;
    const L = this.levels;
    if (current >= 0 && d <= L[current] + H && (current === 0 || d > L[current - 1] - H)) return current;
    for (let i = 0; i < L.length; i++) if (d <= L[i]) return i;
    return -1;
  }

  /** One step: decide what each cell should be, start builds, place built cells and unload others within the budget. */
  update() {
    if (!this.enabled) return;
    const t0 = now(), p = this.focus();
    this.lastUpdate = t0;
    // the decision is redone when the focus moved a sixteenth of a cell, or a cell changed state
    const lf = this.lastFocus, moved = !lf || Math.hypot(p[0] - lf[0], p[2] - lf[2]) > this.cellSize / 16;
    let unloads = [];
    if (moved || this.dirty) { unloads = this.decide(p); this.lastFocus = [p[0], p[1], p[2]]; this.dirty = false; }
    // builds: nearest (and in view) first
    if (this.queue.length > 1) this.queue.sort((a, c) => a.priority - c.priority);
    while (this.building < this.maxBuilds && this.queue.length) this.startBuild(this.queue.shift());
    // placing, then unloading, within the budget: at least one action per frame so progress never stops; unloads wait for
    // a quieter frame unless many are due
    if (this.toPlace.length > 1) this.toPlace.sort((a, c) => a.priority - c.priority);
    let did = 0;
    while (this.toPlace.length && (did === 0 || now() - t0 < this.budget)) { this.startLoad(this.toPlace.shift()); did++; }
    this.pendingUnloads = unloads.length ? unloads : (this.pendingUnloads || []).filter((c) => c.state === 'loaded' && this.cells.has(c.key));
    let forced = this.pendingUnloads.length > 32 ? 1 : 0;
    while (this.pendingUnloads.length) {
      if (did > 0 && now() - t0 > this.budget && forced-- <= 0) break;
      this.unloadCell(this.pendingUnloads.shift()); did++;
    }
    // bookkeeping
    const st = this.stats;
    st.loaded = 0; st.building = this.building; st.queued = this.queue.length; st.waiting = this.toPlace.length;
    for (const c of this.cells.values()) if (c.state === 'loaded') st.loaded++;
    let missing = false;
    for (const w of this.want.values()) if (!w.cell || w.cell.state !== 'loaded' || !this.cells.has(w.cell.key)) { missing = true; break; }
    this.settled = !missing && !this.building && !this.toPlace.length;
    if (this.settled && this.waiters.length) { const ws = this.waiters; this.waiters = []; ws.forEach((r) => r()); }
    const fw = this.frameWaiters; this.frameWaiters = []; fw.forEach((r) => r());
    st.frameMs = now() - t0; st.frameMaxMs = Math.max(st.frameMaxMs, st.frameMs);
  }
  /** What each grid cell around the focus should be (its level, or none): queues new versions, stops or lists the rest to unload. */
  decide(p) {
    const s = this.cellSize, R = this.radius + this.hysteresis;
    const fwd = this.engine.camera.forward(), fl = Math.hypot(fwd[0], fwd[2]) || 1, fx = fwd[0] / fl, fz = fwd[2] / fl;
    const want = new Map(), byGrid = new Map();
    for (const c of this.cells.values()) { const l = byGrid.get(c.grid); if (l) l.push(c); else byGrid.set(c.grid, [c]); }
    const b = this.bounds;
    const ix0 = Math.floor((p[0] - R) / s), ix1 = Math.floor((p[0] + R) / s), iz0 = Math.floor((p[2] - R) / s), iz1 = Math.floor((p[2] + R) / s);
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      if (b && ((ix + 1) * s <= b.min[0] || ix * s >= b.max[0] || (iz + 1) * s <= b.min[1] || iz * s >= b.max[1])) continue;
      const g = this.gridKey(ix, iz), d = this.distance(ix, iz, p[0], p[2]), list = byGrid.get(g);
      const loaded = list?.find((c) => c.state === 'loaded');
      const lvl = this.levelFor(d, loaded ? loaded.level : -1);
      if (lvl < 0) continue;
      const cx = (ix + 0.5) * s - p[0], cz = (iz + 0.5) * s - p[2], cl = Math.hypot(cx, cz) || 1;
      const priority = d * (1 - this.lookAhead * Math.max(0, (cx * fx + cz * fz) / cl));
      // the version to have: one at that level already on its way, or a new one
      let c = list?.find((x) => x.level === lvl && x.state !== 'unloading');
      if (!c) { c = this.newCell(ix, iz, lvl); this.queue.push(c); }
      c.priority = priority; c.cancel = false; // wanted again before its build or load finished
      want.set(g, { level: lvl, cell: c });
    }
    this.want = want;
    // versions nobody wants any more stop (queued or built) or unload once their replacement is in
    const unloads = [];
    for (const c of [...this.cells.values()]) {
      const w = want.get(c.grid);
      if (w && w.level === c.level) continue;
      if (c.state === 'queued' || c.state === 'built') { this.drop(c); continue; }
      if (c.state === 'building' || c.state === 'loading') { c.cancel = true; continue; }
      if (c.state !== 'loaded') continue;
      if (w && w.cell.state !== 'loaded') continue; // a cell changing level keeps its old version until the new one is in
      unloads.push(c);
    }
    unloads.sort((a, c) => (c.priority ?? 0) - (a.priority ?? 0)); // farthest first
    return unloads;
  }

  newCell(ix, iz, level) {
    const s = this.cellSize, grid = this.gridKey(ix, iz), key = this.name + ':' + grid + (this.levels ? '@' + level : '');
    const c = { key, grid, ix, iz, level, size: s, x0: ix * s, z0: iz * s, center: [(ix + 0.5) * s, (iz + 0.5) * s], state: 'queued', priority: 0 };
    this.cells.set(key, c);
    return c;
  }
  /** What the game's build and load functions see of a cell (plain data, safe to send to a worker). */
  info(c) { return { key: c.key, ix: c.ix, iz: c.iz, level: c.level, size: c.size, x0: c.x0, z0: c.z0, center: c.center.slice() }; }
  drop(c) { c.state = 'dropped'; this.cells.delete(c.key); this.queue = this.queue.filter((x) => x !== c); this.toPlace = this.toPlace.filter((x) => x !== c); this.stats.cancelled++; }

  async startBuild(c) {
    c.state = 'building'; this.building++;
    const t0 = now(), f = this.buildFn;
    try {
      if (!f) c.data = null;
      else if (typeof f === 'function') c.data = await f(this.info(c), undefined, this.engine.scene.kit);
      else {
        const pool = this.engine.renderer.textures, module = new URL(f.module, location.href).href;
        c.data = await pool.run({ type: 'call', module, export: f.export || 'default', args: [this.info(c), f.params ?? null] });
      }
    } catch (err) {
      console.error(`[motor] stream: building cell ${c.key} failed:`, err);
      c.error = String(err.message || err); c.data = null;
    }
    this.building--;
    const ms = now() - t0, B = this.stats.buildMs; B.last = ms; B.max = Math.max(B.max, ms); B.total += ms;
    if (c.cancel || c.state === 'dropped') { this.cells.delete(c.key); this.stats.cancelled++; this.dirty = true; return; }
    c.state = 'built'; this.toPlace.push(c);
  }
  async startLoad(c) {
    c.state = 'loading';
    c.ctx = new CellContext(this, c);
    const t0 = now();
    try {
      const r = this.loadFn(this.info(c), c.data, c.ctx);
      const sync = now() - t0, L = this.stats.loadMs; L.last = sync; L.max = Math.max(L.max, sync); L.total += sync;
      if (r && typeof r.then === 'function') await r;
    } catch (err) {
      console.error(`[motor] stream: loading cell ${c.key} failed:`, err);
      c.error = String(err.message || err);
    }
    c.data = null; // what the cell made is in the world now
    this.stats.loads++;
    if (c.cancel) { c.state = 'loaded'; this.unloadCell(c); return; }
    c.state = 'loaded'; this.dirty = true;
    // a version at another level of the same ground is replaced now that this one is in
    for (const o of [...this.cells.values()]) if (o !== c && o.grid === c.grid && o.state === 'loaded') this.unloadCell(o);
  }
  unloadCell(c) {
    c.state = 'unloading';
    try { if (this.unloadFn) this.unloadFn(this.info(c), c.ctx); } catch (err) { console.error(`[motor] stream: unload of ${c.key} failed:`, err); }
    c.ctx?.dispose();
    this.cells.delete(c.key);
    this.stats.unloads++;
  }

  /** Height of the loaded terrain tiles at a world x, z (bilinear on their heightmaps); -Infinity where none is loaded. */
  sampleHeight(x, z) {
    const s = this.cellSize, hm = this.occluder.tiles.get(this.gridKey(Math.floor(x / s), Math.floor(z / s)));
    if (!hm) return -Infinity;
    const res = hm.res, size = hm.size, c = hm.center || [0, 0], data = hm.data;
    const fx = (((x - c[0]) / size) + 0.5) * (res - 1), fz = (((z - c[1]) / size) + 0.5) * (res - 1);
    if (fx < 0 || fz < 0 || fx > res - 1 || fz > res - 1) return -Infinity;
    const ix = Math.min(res - 2, Math.floor(fx)), iz = Math.min(res - 2, Math.floor(fz)), tx = fx - ix, tz = fz - iz, i = iz * res + ix;
    return (data[i] * (1 - tx) + data[i + 1] * tx) * (1 - tz) + (data[i + res] * (1 - tx) + data[i + res + 1] * tx) * tz;
  }
  /**
   * Resolves when every cell the focus wants is loaded (now, if it already is). Works before the frame loop runs (in a
   * game's setup: place the player once the ground under it exists): it steps the streamer itself while no frame does.
   */
  whenReady() {
    if (this.settled || !this.enabled) return Promise.resolve(); // a stopped or disabled streamer has nothing to wait for
    return new Promise((r) => { this.waiters.push(r); this.pump(); });
  }
  pump() {
    if (this.pumping) return;
    this.pumping = true;
    const tick = () => {
      if (this.settled || !this.enabled) { this.pumping = false; if (!this.enabled) this.releaseWaiters(); return; }
      if (now() - (this.lastUpdate || 0) > 40) this.update();
      setTimeout(tick, 8);
    };
    tick();
  }
  /** Unloads every cell and stops. */
  stop() { this.enabled = false; for (const c of [...this.cells.values()]) { if (c.state === 'loaded') this.unloadCell(c); else { c.cancel = true; this.cells.delete(c.key); } } this.queue = []; this.toPlace = []; this.releaseWaiters(); }
  /** Resolves whenReady() promises and pending ctx.frame() calls (on stop: nothing more will load). */
  releaseWaiters() { const ws = [...this.waiters, ...this.frameWaiters]; this.waiters = []; this.frameWaiters = []; ws.forEach((r) => r()); }
  /** A JSON summary for tools. */
  summary() {
    const st = this.stats, round = (v) => +v.toFixed(2), byState = {};
    for (const c of this.cells.values()) byState[c.state] = (byState[c.state] || 0) + 1;
    return { name: this.name, cellSize: this.cellSize, radius: this.radius, levels: this.levels, settled: this.settled, cells: byState, loads: st.loads, unloads: st.unloads, cancelled: st.cancelled,
      buildMs: { last: round(st.buildMs.last), max: round(st.buildMs.max), mean: round(st.buildMs.total / Math.max(1, st.loads + st.cancelled)) },
      loadMs: { last: round(st.loadMs.last), max: round(st.loadMs.max), mean: round(st.loadMs.total / Math.max(1, st.loads)) }, frameMs: round(st.frameMs), frameMaxMs: round(st.frameMaxMs) };
  }
}

/**
 * What a cell's load function places things with: the scene's own calls, with everything tagged with the cell's region and
 * removed when the cell unloads. Shared assets (ctx.asset) stay; meshes made for this cell (ctx.mesh, ctx.terrain) are freed.
 */
export class CellContext {
  constructor(streamer, cell) {
    this.streamer = streamer; this.engine = streamer.engine; this.cell = cell; this.region = cell.key;
    this.ids = []; this.assets = []; this.sounds = []; this.unloaders = []; this.tile = null; this.anchorId = undefined;
  }
  get scene() { return this.engine.scene; }
  get kit() { return this.engine.scene.kit; }
  /** An entity of this cell that owns its loose colliders (made on first use). */
  anchor() { if (this.anchorId === undefined) { this.anchorId = this.engine.world.create({ region: this.region, name: 'cell ' + this.cell.key }); this.ids.push(this.anchorId); } return this.anchorId; }
  /** A shared asset (games/<g>/assets/<name>.js, cached): it stays when the cell unloads. */
  asset(name, params) { return this.scene.asset(name, params); }
  /** An asset made only for this cell from built parts ({ parts: [{ mesh | data, material }], collider } or one part): freed with the cell. */
  mesh(res) {
    const parts = (res.parts || [res]).map((p) => (p.mesh?.meshData ? { ...p, mesh: undefined, data: p.mesh } : p.meshData ? { data: p, material: res.material } : p));
    const asset = this.engine.assets.fromParts({ ...res, parts, transient: true }, res.name || 'cell ' + this.cell.key);
    this.assets.push(asset);
    return asset;
  }
  add(asset, opts = {}) { const id = this.scene.add(asset, { ...opts, region: this.region }); this.ids.push(id); return id; }
  instances(asset, list, opts = {}) { const id = this.scene.instances(asset, list, { ...opts, region: this.region }); this.ids.push(id); return id; }
  light(opts) { const id = this.scene.light(opts); this.ids.push(id); return id; }
  ambientVolume(opts) { const id = this.scene.ambientVolume(opts); this.ids.push(id); return id; }
  create(components) { const id = this.engine.world.create({ ...components, region: this.region }); this.ids.push(id); return id; }
  addCollider(c, t) { return this.scene.addCollider(c, t, this.anchor()); }
  sound(name, opts) { const h = this.scene.sound(name, opts); this.sounds.push(h); return h; }
  /** Runs fn(cell, ctx) when the cell unloads (after the game's unload, before the engine frees what the cell made). */
  onUnload(fn) { this.unloaders.push(fn); }
  /** Resolves on the next streaming step: split a heavy load over frames (await ctx.frame() between pieces). */
  frame() { return new Promise((r) => this.streamer.frameWaiters.push(r)); }
  /**
   * A terrain tile (kit.terrain with center: the cell's), built here or in a worker: its chunks drawn as this cell's
   * region, an exact heightfield collider, and its heightmap for terrain occlusion and heights. Returns the entity id.
   */
  terrain(tile, material, { name = 'terrain', collider = true } = {}) {
    const asset = this.mesh({ parts: tile.chunks.map((m) => (m.meshData ? { data: m, material } : { mesh: m, material })), noLod: true, name: name + ' ' + this.cell.key });
    const c = tile.center || [0, 0];
    const id = this.add(asset, { position: [c[0], 0, c[1]], name, collider: false });
    const e = this.engine, s = this.streamer;
    if (collider && tile.grid) e.physics.terrainTile(tile, id);
    if (tile.heightmap) {
      this.tile = { grid: this.cell.grid, hm: tile.heightmap };
      s.occluder.tiles.set(this.cell.grid, tile.heightmap);
      if (!e.renderer.occluder || e.renderer.occluder === s.occluder) e.renderer.occluder = s.occluder;
      if (!e.heightAt) e.heightAt = (x, z) => { const h = s.sampleHeight(x, z); return h === -Infinity ? 0 : h; };
    }
    return id;
  }
  dispose() {
    for (const fn of this.unloaders) { try { fn(this.streamer.info(this.cell), this); } catch (err) { console.error(err); } }
    const w = this.engine.world;
    for (const id of this.ids) w.destroy(id);
    for (const h of this.sounds) h.remove?.();
    for (const a of this.assets) this.engine.assets.release(a, this.region);
    if (this.tile && this.streamer.occluder.tiles.get(this.tile.grid) === this.tile.hm) this.streamer.occluder.tiles.delete(this.tile.grid);
    this.ids = []; this.assets = []; this.sounds = [];
  }
}
