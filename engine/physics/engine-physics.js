// The physics world as the engine uses it (scene.physics): wired to the entity world (bodies on entities, poses written
// back with interpolation, kinematic bodies following their entity), the collider records of placed assets mirrored as
// static colliders, the terrain as a heightfield, a default ground plane, character controllers, cleanup on destroy.
import { PhysicsWorld, Collider } from './world.js';
import { CharacterController } from './character.js';
import { makeShape } from './shapes.js';
import { add, qaxis, qof, qmul, qrot } from './vec.js';

export class EnginePhysics extends PhysicsWorld {
  constructor(engine) {
    super();
    this.engine = engine; this.ecs = engine.world;
    this.owned = new Map(); // entity -> Set of bodies, colliders and characters made for it
    this.groundPlane(0);
  }

  /** Infinite ground plane at height y (the floor of games without a terrain, default 0), or false for none. */
  groundPlane(y) {
    if (this.groundCollider) { this.removeCollider(this.groundCollider); this.groundCollider = null; }
    if (y === false || y === null) return null;
    this.groundCollider = this.collider({ type: 'plane', name: 'ground' }, { position: [0, y, 0] });
    this.groundCollider.terrain = true;
    return this.groundCollider;
  }
  /** The terrain as an exact heightfield (kit.terrain's grid, or its heightmap); replaces the ground plane. */
  terrain(t) {
    this.groundPlane(false);
    if (this.terrainCollider) this.removeCollider(this.terrainCollider);
    let spec;
    if (t.grid) {
      const g = t.grid, per = g.chunkCells;
      spec = { type: 'heightfield', heights: g.heights, columns: g.columns, rows: g.rows, cellSize: g.cellSize, origin: g.origin, diagonal: per ? (i, j) => ((i % per) + (j % per)) % 2 === 1 : undefined };
    } else if (t.heightmap) {
      const hm = t.heightmap;
      spec = { type: 'heightfield', heights: hm.data, columns: hm.res, rows: hm.res, cellSize: hm.size / (hm.res - 1), origin: [-hm.size / 2, -hm.size / 2] };
    } else return null;
    this.terrainCollider = this.collider({ ...spec, name: 'terrain' }, {});
    this.terrainCollider.terrain = true;
    return this.terrainCollider;
  }

  /**
   * One tile of a larger terrain (kit.terrain with a center: a streamed cell) as an exact heightfield of its own; the
   * ground plane goes away. With `owner` (an entity id) it is removed with that entity.
   */
  terrainTile(t, owner) {
    if (this.groundCollider) this.groundPlane(false);
    const g = t.grid, per = g.chunkCells;
    // a safety floor 50 m under the lowest tile so far: a body or character over a cell that is not loaded yet (a teleport,
    // a fast flight, past the stream's bounds) stops there instead of falling forever (hold the player until whenReady())
    let low = Infinity; for (let i = 0; i < g.heights.length; i++) if (g.heights[i] < low) low = g.heights[i];
    if (Number.isFinite(low) && !(this.safetyY <= low - 50)) {
      if (this.safetyCollider) this.removeCollider(this.safetyCollider);
      this.safetyY = low - 50;
      this.safetyCollider = this.collider({ type: 'plane', name: 'safety floor' }, { position: [0, this.safetyY, 0] });
      this.safetyCollider.terrain = true;
    }
    const c = this.collider({ type: 'heightfield', heights: g.heights, columns: g.columns, rows: g.rows, cellSize: g.cellSize, origin: g.origin, name: 'terrain',
      diagonal: per ? (i, j) => ((i % per) + (j % per)) % 2 === 1 : undefined }, {});
    c.terrain = true;
    if (owner !== undefined) { c.entity = owner; this.own(owner, c); }
    return c;
  }

  /**
   * body(entity, opts) puts a body on a placed entity (shapes from opts.shapes, else the asset's colliders, else its
   * bounds; the entity's static colliders are replaced by the body's). body(opts) makes a free body. See docs/physics.md.
   */
  body(a, b) {
    if (typeof a !== 'number') return super.body(a);
    const id = a, o = b || {}, ecs = this.ecs, t = ecs.get(id, 'transform');
    if (!t) throw new Error(`physics.body: entity ${id} has no transform`);
    const model = ecs.get(id, 'model'), asset = model?.asset;
    let specs = o.shapes || (asset?.collider ? [].concat(asset.collider) : null);
    if (!specs && asset?.bounds) { const { min, max } = asset.bounds; specs = [{ type: 'box', size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]], center: [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2] }]; }
    if (!specs) throw new Error(`physics.body: entity ${id} needs shapes (opts.shapes, or an asset with a collider)`);
    const type = o.type || 'dynamic';
    const old = ecs.get(id, 'colliders');
    if (old) this.engine.scene.removeCollider(old);
    const body = super.body({ ...o, type, shapes: specs.map((s) => bodyShape(s, t.scale ?? 1)), position: t.position, rotation: t.rotation, entity: id });
    body.follow = type === 'kinematic' && o.follow !== false;
    body.opts = { ...o }; // what made it (setAsset rebuilds the body from the new asset with them)
    for (const c of body.colliders) c.entity = id;
    ecs.add(id, 'colliders', body.colliders);
    ecs.add(id, 'body', body);
    if (type === 'dynamic' && model && model.static !== false) { model.static = false; ecs.touchRender(id); }
    this.own(id, body);
    return body;
  }
  /** The body on an entity (or undefined). */
  bodyOf(entity) { return this.ecs.get(entity, 'body'); }
  /** A character controller (character.js). With `entity`, its transform follows the feet and it goes with the entity. */
  character(o = {}) {
    const ch = new CharacterController(this, o);
    if (o.entity != null) this.own(o.entity, ch);
    return ch;
  }
  /** Static collider from an asset-style spec placed by a transform { position, rotation, scale } (sphere, capsule, hull, mesh, ...). */
  placeCollider(spec, t = {}, owner) {
    const local = bodyShape(spec, t.scale ?? 1), qt = qof(t.rotation);
    const p = add(t.position || [0, 0, 0], qrot(qt, local.position || [0, 0, 0]));
    const c = this.collider(local, { position: p, rotation: qmul(qt, qof(local.rotation)), entity: owner });
    if (owner !== undefined) this.own(owner, c);
    return c;
  }
  own(id, thing) { if (!this.owned.has(id)) this.owned.set(id, new Set()); this.owned.get(id).add(thing); }
  /** Removes what was made for a destroyed entity. */
  entityDestroyed(id) {
    const set = this.owned.get(id);
    if (!set) return;
    this.owned.delete(id);
    for (const x of set) {
      if (x instanceof CharacterController) x.remove();
      else if (x instanceof Collider) this.removeCollider(x);
      else this.removeBody(x);
    }
  }
  /** Removes anything made by this world (a body, collider or character). */
  remove(x) { if (x instanceof CharacterController) x.remove(); else if (x instanceof Collider) this.removeCollider(x); else if (x) this.removeBody(x); }

  /** Hooks for engine.colliders: each box or cylinder record becomes a static collider (its shape built on first use). */
  recordHooks() {
    return {
      add: (rec) => this.mirror(rec),
      remove: (rec) => { if (rec.physics) { this.removeCollider(rec.physics); rec.physics = null; } },
      update: (rec) => { if (rec.physics) this.removeCollider(rec.physics); this.mirror(rec); },
      enabled: (rec, on) => { if (rec.physics) rec.physics.enabled = on; },
    };
  }
  mirror(rec) {
    const h = rec.top - rec.bottom, y = (rec.bottom + rec.top) / 2, yaw = rec.yaw || 0;
    let spec, aabb;
    if (rec.type === 'cylinder') {
      spec = { type: 'cylinder', radius: rec.radius, height: h };
      aabb = [rec.x - rec.radius, rec.bottom, rec.z - rec.radius, rec.x + rec.radius, rec.top, rec.z + rec.radius];
    } else {
      const cs = Math.abs(Math.cos(yaw)), sn = Math.abs(Math.sin(yaw)), ex = cs * rec.hx + sn * rec.hz, ez = sn * rec.hx + cs * rec.hz;
      spec = { type: 'box', size: [rec.hx * 2, h, rec.hz * 2] };
      aabb = [rec.x - ex, rec.bottom, rec.z - ez, rec.x + ex, rec.top, rec.z + ez];
    }
    const c = new Collider(this, { make: () => makeShape(spec), spec, position: [rec.x, y, rec.z], rotation: qaxis([0, 1, 0], yaw), aabb,
      record: rec, name: rec.name, surface: rec.surface, walkable: rec.walkable, entity: rec.owner ?? null, enabled: rec.enabled !== false });
    Object.defineProperty(rec, 'physics', { value: c, writable: true, configurable: true, enumerable: false });
    this.insert(c);
  }
}

/**
 * A collider spec in an asset's or a body's local space -> a shape spec with its local position and rotation, scaled.
 * box and cylinder stand on center[1] (their base, like asset colliders always did); sphere, capsule, hull and mesh are
 * centered on `center` (or their own coordinates). rotation: degrees [x, y, z] (box also takes yaw).
 */
export function bodyShape(spec, scale = 1) {
  const s = typeof scale === 'number' ? [scale, scale, scale] : scale, mx = Math.max(s[0], s[2]), m = Math.max(s[0], s[1], s[2]);
  const c = spec.center || [0, 0, 0], rotation = spec.rotation || (spec.yaw ? [0, spec.yaw, 0] : undefined);
  const { type, size, center, yaw, base, radius, height, points, mesh, positions, indices, ...rest } = spec;
  void center; void yaw;
  switch (type) {
    case 'box': {
      const z = size || [1, 1, 1];
      return { ...rest, type, size: [z[0] * s[0], z[1] * s[1], z[2] * s[2]], position: [c[0] * s[0], (c[1] + z[1] / 2) * s[1], c[2] * s[2]], rotation };
    }
    case 'cylinder': {
      const hh = height ?? 1, b = base ?? c[1];
      return { ...rest, type, radius: (radius ?? 0.5) * mx, height: hh * s[1], position: [c[0] * s[0], (b + hh / 2) * s[1], c[2] * s[2]], rotation };
    }
    case 'sphere': return { ...rest, type, radius: (radius ?? 0.5) * m, position: [c[0] * s[0], c[1] * s[1], c[2] * s[2]] };
    case 'capsule': return { ...rest, type, radius: (radius ?? 0.3) * mx, height: (height ?? 1.8) * s[1], position: [c[0] * s[0], c[1] * s[1], c[2] * s[2]], rotation };
    case 'hull': case 'mesh': {
      const P = points ? points.flat() : mesh ? (mesh.p || mesh.positions) : positions;
      const scaled = Array.from(P, (v, i) => v * s[i % 3]);
      const I = mesh ? (mesh.idx || mesh.indices) : indices;
      return type === 'hull' ? { ...rest, type, points: scaled, position: [c[0] * s[0], c[1] * s[1], c[2] * s[2]], rotation } : { ...rest, type, positions: scaled, indices: I, position: [c[0] * s[0], c[1] * s[1], c[2] * s[2]], rotation };
    }
    default: return { ...spec, position: c, rotation };
  }
}
