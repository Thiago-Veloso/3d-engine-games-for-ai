// Collider records ({ type: 'box' | 'cylinder', x, z, hx, hz | radius, yaw, bottom, top, walkable, enabled, name, surface })
// in a uniform XZ grid, so queries touch only nearby records. Each record may belong to an entity (`owner`): destroying
// the entity, or swapping its asset, removes its records. Iterable like the flat list it replaces (for..of, map, filter).
// Every record is mirrored in the physics world (engine.physics) through `hooks`, so the character controller, rays and
// rigid bodies see it; `enabled` is a live property that switches the mirror too.
const CELL = 8, MAX_CELLS = 256;

export class Colliders {
  constructor(hooks = null) {
    this.hooks = hooks; // { add(rec), remove(rec), update(rec), enabled(rec, on) }
    this.all = new Set();
    this.cells = new Map();   // "ix,iz" -> Set of records
    this.large = new Set();   // records covering more than MAX_CELLS cells: always candidates
    this.index = new WeakMap(); // record -> cell keys it is in (or 'large')
    this.owned = new Map();   // entity id -> Set of records
    this.stamp = 0; this.marks = new WeakMap();
  }
  get length() { return this.all.size; }
  [Symbol.iterator]() { return this.all.values(); }
  toArray() { return [...this.all]; }
  map(fn) { return this.toArray().map(fn); }
  filter(fn) { return this.toArray().filter(fn); }
  find(fn) { return this.toArray().find(fn); }
  some(fn) { return this.toArray().some(fn); }
  forEach(fn) { this.toArray().forEach(fn); }
  /** Adds records (compatibility with the old array). */
  push(...recs) { for (const r of recs) this.add(r); return this.all.size; }

  /** Adds a record, optionally owned by an entity. Returns the record. */
  add(rec, owner) {
    if (owner !== undefined) {
      rec.owner = owner;
      if (!this.owned.has(owner)) this.owned.set(owner, new Set());
      this.owned.get(owner).add(rec);
    }
    this.all.add(rec);
    this.insert(rec);
    if (this.hooks) {
      let on = rec.enabled !== false;
      const hooks = this.hooks;
      Object.defineProperty(rec, 'enabled', { get: () => on, set: (v) => { v = v !== false; if (v !== on) { on = v; hooks.enabled(rec, v); } }, enumerable: true, configurable: true });
      hooks.add(rec);
    }
    return rec;
  }
  /** Removes one record. */
  remove(rec) {
    if (!this.all.delete(rec)) return false;
    this.unindex(rec);
    this.hooks?.remove(rec);
    const set = rec.owner !== undefined && this.owned.get(rec.owner);
    if (set) { set.delete(rec); if (!set.size) this.owned.delete(rec.owner); }
    return true;
  }
  /** Removes every record an entity owns. */
  removeOwner(owner) {
    const set = this.owned.get(owner);
    if (!set) return 0;
    for (const rec of [...set]) this.remove(rec);
    return set.size;
  }
  clear() { if (this.hooks) for (const r of this.all) this.hooks.remove(r); this.all.clear(); this.cells.clear(); this.large.clear(); this.owned.clear(); this.index = new WeakMap(); }
  /** Re-indexes a record after its x, z or extents changed (a moved door, a sliding wall). */
  update(rec) { if (this.all.has(rec)) { this.unindex(rec); this.insert(rec); this.hooks?.update(rec); } return rec; }

  /** Records whose footprint may touch the circle (x, z, r). */
  near(x, z, r = 0) {
    const out = [], s = ++this.stamp;
    const visit = (rec) => { if (this.marks.get(rec) !== s) { this.marks.set(rec, s); out.push(rec); } };
    for (const rec of this.large) visit(rec);
    const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL), z0 = Math.floor((z - r) / CELL), z1 = Math.floor((z + r) / CELL);
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
      const c = this.cells.get(ix + ',' + iz);
      if (c) for (const rec of c) visit(rec);
    }
    return out;
  }
  /** Records whose cells a ray crosses on XZ (origin o, unit direction d, up to maxDist), nearest cells first. */
  alongRay(o, d, maxDist) {
    const out = [], s = ++this.stamp;
    const visit = (rec) => { if (this.marks.get(rec) !== s) { this.marks.set(rec, s); out.push(rec); } };
    for (const rec of this.large) visit(rec);
    const h = Math.hypot(d[0], d[2]);
    let ix = Math.floor(o[0] / CELL), iz = Math.floor(o[2] / CELL);
    const cellAt = () => { const c = this.cells.get(ix + ',' + iz); if (c) for (const rec of c) visit(rec); };
    if (h < 1e-9) { cellAt(); return out; } // vertical ray: one column
    const len = maxDist * h; // distance travelled on XZ
    const dx = d[0] / h, dz = d[2] / h;
    const sx = Math.sign(dx), sz = Math.sign(dz);
    const tdx = sx ? CELL / Math.abs(dx) : Infinity, tdz = sz ? CELL / Math.abs(dz) : Infinity;
    let tx = sx ? ((sx > 0 ? (ix + 1) * CELL - o[0] : o[0] - ix * CELL) / Math.abs(dx)) : Infinity;
    let tz = sz ? ((sz > 0 ? (iz + 1) * CELL - o[2] : o[2] - iz * CELL) / Math.abs(dz)) : Infinity;
    for (let n = 0; n < 100000; n++) {
      cellAt();
      if (Math.min(tx, tz) > len) break;
      if (tx < tz) { ix += sx; tx += tdx; } else { iz += sz; tz += tdz; }
    }
    return out;
  }

  insert(rec) {
    const r = rec.type === 'cylinder' ? rec.radius : Math.hypot(rec.hx || 0, rec.hz || 0);
    const x0 = Math.floor((rec.x - r) / CELL), x1 = Math.floor((rec.x + r) / CELL), z0 = Math.floor((rec.z - r) / CELL), z1 = Math.floor((rec.z + r) / CELL);
    if (!Number.isFinite(x0 + x1 + z0 + z1) || (x1 - x0 + 1) * (z1 - z0 + 1) > MAX_CELLS) { this.large.add(rec); this.index.set(rec, 'large'); return; }
    const keys = [];
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
      const k = ix + ',' + iz;
      if (!this.cells.has(k)) this.cells.set(k, new Set());
      this.cells.get(k).add(rec); keys.push(k);
    }
    this.index.set(rec, keys);
  }
  unindex(rec) {
    const keys = this.index.get(rec);
    if (keys === 'large') this.large.delete(rec);
    else if (keys) for (const k of keys) { const c = this.cells.get(k); if (c) { c.delete(rec); if (!c.size) this.cells.delete(k); } }
    this.index.delete(rec);
  }
}
