// Entity-component store. Entities are integer ids; components are plain objects stored per name.
// Systems are functions (world, dt, time) run in order on every update.
export class World {
  constructor() {
    this.nextId = 1;
    this.stores = new Map();
    this.alive = new Set();
    this.systems = [];
    this._version = 0; // bumped on every structural change
    // bumped only when what the renderer batches changes (renderComponents added or removed, or the transform of an
    // entity that has one), so lights, particles, sounds and game components never rebuild the static batches
    this.renderVersion = 0;
    this.renderComponents = new Set(['model', 'instances']);
    this.destroyHooks = []; // fn(id) called before an entity's components are dropped (engine-owned data cleanup)
    // regions: entities with a `region` component (a streamed cell) are batched per region, so adding or removing one
    // region's content rebuilds only that region (renderDirty), never the whole static world
    this.regions = new Map(); // region key -> Set of entity ids
    this.renderDirty = new Set(); // regions whose renderable content changed since the renderer last batched them
  }
  /** Structural version. Setting it (`world.version++`) also tells the renderer to rebuild its batches. */
  get version() { return this._version; }
  set version(v) { this._version = v; this.renderVersion++; for (const r of this.regions.keys()) this.renderDirty.add(r); }
  /** True when an entity has a component the renderer batches. */
  renderable(id) { for (const c of this.renderComponents) if (this.stores.get(c)?.has(id)) return true; return false; }
  touches(id, name) { return this.renderComponents.has(name) || (name === 'transform' && this.renderable(id)); }
  /** Tells the renderer an entity's batched look changed (its region only, or the whole static world). */
  touchRender(id) {
    const r = this.stores.get('region')?.get(id);
    if (r === undefined) this.renderVersion++; else this.renderDirty.add(r);
  }
  create(components = {}) {
    const id = this.nextId++;
    this.alive.add(id);
    if (components.region !== undefined) this.add(id, 'region', components.region); // first, so the rest marks only its region
    for (const [name, data] of Object.entries(components)) if (name !== 'region') this.add(id, name, data);
    this._version++;
    return id;
  }
  add(id, name, data) {
    if (!this.stores.has(name)) this.stores.set(name, new Map());
    const store = this.stores.get(name), had = store.has(id);
    if (name === 'region') {
      if (had) { this.regions.get(store.get(id))?.delete(id); if (this.renderable(id)) this.renderDirty.add(store.get(id)); }
      if (!this.regions.has(data)) this.regions.set(data, new Set());
      this.regions.get(data).add(id);
      if (this.renderable(id)) { this.renderDirty.add(data); if (!had) this.renderVersion++; } // it leaves the base batches
    }
    store.set(id, data);
    if (name !== 'region' && this.touches(id, name)) this.touchRender(id);
    this._version++;
    return data;
  }
  get(id, name) { return this.stores.get(name)?.get(id); }
  has(id, name) { return !!this.stores.get(name)?.has(id); }
  remove(id, name) {
    if (!this.has(id, name)) return;
    if (name === 'region') {
      const r = this.stores.get('region').get(id);
      this.regions.get(r)?.delete(id);
      if (this.renderable(id)) { this.renderDirty.add(r); this.renderVersion++; }
    } else if (this.touches(id, name)) this.touchRender(id);
    this.stores.get(name).delete(id); this._version++;
  }
  destroy(id) {
    if (!this.alive.has(id)) return;
    for (const fn of this.destroyHooks) fn(id);
    if (this.renderable(id)) this.touchRender(id);
    const r = this.stores.get('region')?.get(id);
    if (r !== undefined) { const set = this.regions.get(r); set?.delete(id); if (set && !set.size) this.regions.delete(r); }
    for (const s of this.stores.values()) s.delete(id);
    this.alive.delete(id);
    this._version++;
  }
  clear() { for (const id of [...this.alive]) for (const fn of this.destroyHooks) fn(id); for (const r of this.regions.keys()) this.renderDirty.add(r); this.regions.clear(); this.stores.clear(); this.alive.clear(); this._version++; this.renderVersion++; }
  /** Calls fn(id) whenever an entity is destroyed, before its components are dropped. */
  onDestroy(fn) { this.destroyHooks.push(fn); }
  /** Iterates entities that have every listed component: yields [id, compA, compB, ...]. */
  *query(...names) {
    const stores = names.map((n) => this.stores.get(n));
    if (stores.some((s) => !s)) return;
    const [first, ...rest] = stores.slice().sort((a, b) => a.size - b.size);
    for (const id of first.keys()) {
      if (rest.every((s) => s.has(id))) yield [id, ...stores.map((s) => s.get(id))];
    }
  }
  count(name) { return this.stores.get(name)?.size || 0; }
  addSystem(fn, order = 0) { this.systems.push({ fn, order }); this.systems.sort((a, b) => a.order - b.order); }
  update(dt, time) { for (const s of this.systems) s.fn(this, dt, time); }
}
