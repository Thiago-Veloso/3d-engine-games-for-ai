// Entity-component store. Entities are integer ids; components are plain objects stored per name.
// Systems are functions (world, dt, time) run in order on every update.
export class World {
  constructor() {
    this.nextId = 1;
    this.stores = new Map();
    this.alive = new Set();
    this.systems = [];
    this.version = 0; // bumped on structural changes, lets caches know when to rebuild
    this.destroyHooks = []; // fn(id) called before an entity's components are dropped (engine-owned data cleanup)
  }
  create(components = {}) {
    const id = this.nextId++;
    this.alive.add(id);
    for (const [name, data] of Object.entries(components)) this.add(id, name, data);
    this.version++;
    return id;
  }
  add(id, name, data) {
    if (!this.stores.has(name)) this.stores.set(name, new Map());
    this.stores.get(name).set(id, data);
    this.version++;
    return data;
  }
  get(id, name) { return this.stores.get(name)?.get(id); }
  has(id, name) { return !!this.stores.get(name)?.has(id); }
  remove(id, name) { this.stores.get(name)?.delete(id); this.version++; }
  destroy(id) {
    if (!this.alive.has(id)) return;
    for (const fn of this.destroyHooks) fn(id);
    for (const s of this.stores.values()) s.delete(id);
    this.alive.delete(id);
    this.version++;
  }
  clear() { for (const id of [...this.alive]) for (const fn of this.destroyHooks) fn(id); this.stores.clear(); this.alive.clear(); this.version++; }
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
