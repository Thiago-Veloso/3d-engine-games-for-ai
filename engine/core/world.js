export class World {
  constructor() {
    this.nextId = 1;
    this.stores = new Map();
    this.alive = new Set();
    this.systems = [];
    this._version = 0;
    this.renderVersion = 0;
    this.renderComponents = new Set(['model', 'instances']);
    this.destroyHooks = [];
    this.regions = new Map();
    this.renderDirty = new Set();
  }
  get version() { return this._version; }
  set version(v) { this._version = v; this.renderVersion++; for (const r of this.regions.keys()) this.renderDirty.add(r); }
  renderable(id) { for (const c of this.renderComponents) if (this.stores.get(c)?.has(id)) return true; return false; }
  touches(id, name) { return this.renderComponents.has(name) || (name === 'transform' && this.renderable(id)); }
  touchRender(id) {
    const r = this.stores.get('region')?.get(id);
    if (r === undefined) this.renderVersion++; else this.renderDirty.add(r);
  }
  create(components = {}) {
    const id = this.nextId++;
    this.alive.add(id);
    if (this.owner) this.owner.add(id);
    if (components.region !== undefined) this.add(id, 'region', components.region);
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
      if (this.renderable(id)) { this.renderDirty.add(data); if (!had) this.renderVersion++; }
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
  onDestroy(fn) { this.destroyHooks.push(fn); }
  *query(...names) {
    const stores = names.map((n) => this.stores.get(n));
    if (stores.some((s) => !s)) return;
    const [first, ...rest] = stores.slice().sort((a, b) => a.size - b.size);
    for (const id of first.keys()) {
      if (rest.every((s) => s.has(id))) yield [id, ...stores.map((s) => s.get(id))];
    }
  }
  count(name) { return this.stores.get(name)?.size || 0; }
  addSystem(fn, order = 0, group = 'game') {
    const s = { fn, order, group }; this.systems.push(s); this.systems.sort((a, b) => a.order - b.order);
    return () => { const i = this.systems.indexOf(s); if (i >= 0) this.systems.splice(i, 1); };
  }
  update(dt, time, clock) {
    if (!clock) { for (const s of this.systems) s.fn(this, dt, time); return; }
    for (const s of this.systems) s.fn(this, s.group === 'real' ? dt : clock.dtFor(s.group, dt), time);
  }
}
