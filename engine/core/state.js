import { warn } from './validate.js';

export const REF = Symbol.for('motor.ref');
const REF_COMPONENTS = new Set(['model', 'instances', 'body', 'skeleton', 'lightIds']);
const isPlain = (v) => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };

export function copyData(v, depth = 0) {
  if (v === null || typeof v !== 'object') return v;
  if (depth > 32) return v;
  if (Array.isArray(v)) { const out = new Array(v.length); for (let i = 0; i < v.length; i++) out[i] = copyData(v[i], depth + 1); return out; }
  if (ArrayBuffer.isView(v)) return v.slice();
  if (v[REF] || !isPlain(v)) return v;
  const out = {};
  for (const k of Object.keys(v)) out[k] = copyData(v[k], depth + 1);
  return out;
}

function assignInto(target, src, depth = 0) {
  if (Array.isArray(target) && Array.isArray(src)) {
    target.length = src.length;
    for (let i = 0; i < src.length; i++) target[i] = mergeValue(target[i], src[i], depth);
    return target;
  }
  for (const k of Object.keys(target)) if (!(k in src)) delete target[k];
  for (const k of Object.keys(src)) target[k] = mergeValue(target[k], src[k], depth);
  return target;
}
function mergeValue(cur, v, depth) {
  if (depth < 32 && cur && v && typeof cur === 'object' && typeof v === 'object') {
    if (ArrayBuffer.isView(cur) && ArrayBuffer.isView(v) && cur.length === v.length && cur.constructor === v.constructor) { cur.set(v); return cur; }
    if ((Array.isArray(cur) && Array.isArray(v)) || (!Array.isArray(cur) && !Array.isArray(v) && !ArrayBuffer.isView(v) && isPlain(cur) && isPlain(v) && !cur[REF] && !v[REF])) return assignInto(cur, v, depth + 1);
  }
  return copyData(v);
}

const CAMERA_KEYS = ['yaw', 'pitch', 'roll', 'fov', 'zoom', 'near', 'far', 'projection', 'orthoSize'];

export class StateStore {
  constructor(engine) { this.engine = engine; this.providers = new Map(); this.stats = { snapshotMs: 0, restoreMs: 0 }; }

  register(name, provider) {
    if (!provider || typeof provider.save !== 'function' || typeof provider.load !== 'function') { warn(`state.register("${name}"): give { save() => data, load(data) }`); return () => {}; }
    this.providers.set(name, provider);
    return () => this.providers.delete(name);
  }

  snapshot({ entities = true, filter = null, physics = true, animation = true, camera = true } = {}) {
    const t0 = performance.now(), e = this.engine, w = e.world;
    const snap = { format: 'motor.snapshot', version: 1, frame: e.frames, tick: e.clock.tick, nextId: w.nextId };
    if (entities) {
      const ids = [], comps = [];
      for (const id of w.alive) if (!filter || filter(id)) ids.push(id);
      for (const [name, store] of w.stores) {
        const list = [];
        for (const id of ids) if (store.has(id)) list.push([id, REF_COMPONENTS.has(name) ? store.get(id) : copyData(store.get(id))]);
        if (list.length) comps.push([name, list]);
      }
      snap.entities = { ids, comps, filter };
    }
    snap.clock = e.clock.save(); snap.renderTime = e.renderer.time; snap.env = copyData(e.env);
    if (camera) { const c = e.camera; snap.camera = { position: c.position.slice(), viewport: c.viewport ? c.viewport.slice() : null }; for (const k of CAMERA_KEYS) snap.camera[k] = c[k]; snap.player = { mode: e.player.mode, vel: e.player.vel.slice(), smoothY: e.player.smoothY }; }
    if (physics) { snap.physics = e.physics.saveState(); snap.physicsNextId = e.physics.nextId; }
    if (animation) { snap.tweens = e.animator.saveState(); snap.skeletal = e.skeletal.saveState(); }
    if (this.providers.size) { snap.providers = {}; for (const [k, p] of this.providers) snap.providers[k] = p.save(); }
    this.stats.snapshotMs = performance.now() - t0;
    return snap;
  }

  restore(snap) {
    if (!snap || snap.format !== 'motor.snapshot') throw new Error('restore: not a snapshot (scene.snapshot() makes one)');
    const t0 = performance.now(), e = this.engine, w = e.world, out = { recreated: [], destroyed: 0, missingBodies: 0 };
    if (snap.entities) {
      const live = snap.json ? this.decodeEntities(snap) : snap.entities, { ids, comps } = live, filter = snap.entities.filter, keep = new Set(ids);
      for (const id of [...w.alive]) if (!keep.has(id) && (!filter || filter(id))) { w.destroy(id); out.destroyed++; }
      for (const id of ids) if (!w.alive.has(id)) { w.alive.add(id); out.recreated.push(id); }
      const named = new Map();
      for (const [name, list] of comps) {
        const has = new Set();
        for (const [id, v] of list) {
          has.add(id);
          const cur = w.get(id, name);
          if (REF_COMPONENTS.has(name)) { if (cur !== v && v && !(snap.json && cur) && ((name !== 'model' && name !== 'instances') || v.asset)) w.add(id, name, v); }
          else if (cur && typeof cur === 'object' && v && typeof v === 'object' && !ArrayBuffer.isView(v) && Array.isArray(cur) === Array.isArray(v) && (Array.isArray(v) || (isPlain(cur) && isPlain(v)))) assignInto(cur, v);
          else w.add(id, name, copyData(v));
        }
        named.set(name, has);
      }
      for (const [name, store] of w.stores) {
        const has = named.get(name);
        if (live.keepRefs?.has(name)) continue;
        for (const id of ids) if (store.has(id) && (!has || !has.has(id))) w.remove(id, name);
      }
      w.nextId = Math.max(snap.nextId, ...[...w.alive].map((id) => id + 1), 1);
      if (out.recreated.length) w.version = w.version + 1;
    }
    if (snap.physics) { out.missingBodies = e.physics.loadState(snap.json ? this.decodePhysics(snap) : snap.physics).length; let maxId = snap.physicsNextId || 0; for (const c of e.physics.colliders) if (c.id > maxId) maxId = c.id; e.physics.nextId = maxId; }
    if (snap.tweens) e.animator.loadState(snap.tweens);
    if (snap.skeletal) e.skeletal.loadState(snap.skeletal);
    if (snap.clock) e.clock.load(snap.clock);
    if (snap.renderTime !== undefined) e.renderer.time = snap.renderTime;
    if (snap.env) assignInto(e.env, snap.env);
    if (snap.camera) { const c = e.camera; c.position = snap.camera.position.slice(); c.viewport = snap.camera.viewport ? snap.camera.viewport.slice() : null; for (const k of CAMERA_KEYS) if (snap.camera[k] !== undefined) c[k] = snap.camera[k]; }
    if (snap.player) { e.player.mode = snap.player.mode; e.player.vel = snap.player.vel.slice(); e.player.smoothY = snap.player.smoothY; }
    const providers = snap.json && snap.providers ? this.decoder()(snap.providers) : snap.providers;
    if (providers) for (const [k, d] of Object.entries(providers)) { const p = this.providers.get(k); if (p) p.load(d); else warn(`restore: no state provider "${k}" (state.register it before restoring)`); }
    this.stats.restoreMs = performance.now() - t0;
    return out;
  }

  serialize(snap) {
    const e = this.engine, ph = e.physics, skipped = new Set();
    const loose = new Map([...ph.bodies].filter((b) => b.entity == null).map((b, i) => [b, i])), joints = new Map([...ph.joints].map((j, i) => [j, i])), chars = new Map([...ph.characters].map((c, i) => [c, i]));
    const bodyRef = (b) => ({ $ref: 'body', entity: b.entity ?? null, i: b.entity == null ? loose.get(b) ?? -1 : -1, type: b.type, opts: b.opts ? enc(b.opts, 'body') : null, ids: b.colliders.map((c) => c.id) });
    const enc = (v, path) => {
      if (v === null || v === undefined || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return typeof v === 'number' && !Number.isFinite(v) ? { $num: String(v) } : v;
      if (typeof v === 'function') { skipped.add(path); return undefined; }
      if (Array.isArray(v)) return v.map((x) => enc(x, path));
      if (ArrayBuffer.isView(v)) return { $typed: v.constructor.name, data: Array.from(v) };
      if (v.world === ph && v.colliders && 'invMass' in v) return bodyRef(v);
      if (joints.has(v)) return { $ref: 'joint', i: joints.get(v) };
      if (chars.has(v)) return { $ref: 'character', i: chars.get(v) };
      if (v.world === ph && typeof v.id === 'number' && v.contacts) return v.body ? { $ref: 'collider', body: bodyRef(v.body), k: v.body.colliders.indexOf(v) } : { $ref: 'collider', id: v.id };
      if (v[REF] && v.cached?.key) return { $ref: 'asset', key: v.cached.key };
      if (!isPlain(v) || v[REF]) { skipped.add(path); return undefined; }
      const o = {};
      for (const k of Object.keys(v)) { const x = enc(v[k], path); if (x !== undefined) o[k] = x; }
      return o;
    };
    const { tweens, skeletal, entities, providers, physics, ...rest } = snap;
    if (tweens?.length) skipped.add('tweens');
    if (skeletal?.length) skipped.add('skeletal');
    const data = { ...rest, entities: entities ? { ids: entities.ids, comps: entities.comps.map(([name, list]) => [name, list.map(([id, v]) => [id, enc(v, name)])]) } : undefined };
    if (physics) data.physics = enc(physics, 'physics');
    if (providers) data.providers = enc(providers, 'providers');
    data.skipped = [...skipped];
    data.json = true;
    return JSON.stringify(data);
  }

  deserialize(json) {
    const d = typeof json === 'string' ? JSON.parse(json) : json;
    if (d.format !== 'motor.snapshot') throw new Error('deserialize: not a serialized snapshot');
    return { ...d, json: true };
  }

  decoder() {
    const e = this.engine, ph = e.physics;
    const loose = [...ph.bodies].filter((b) => b.entity == null), joints = [...ph.joints], chars = [...ph.characters], colliders = new Map([...ph.colliders].map((c) => [c.id, c]));
    const assets = new Map();
    for (const name of ['model', 'instances']) for (const v of e.world.stores.get(name)?.values() || []) if (v.asset?.cached?.key) assets.set(v.asset.cached.key, v.asset);
    for (const a of e.assets.info || []) if (a.asset?.cached?.key) assets.set(a.asset.cached.key, a.asset);
    const body = (r) => {
      if (r.entity == null) return loose[r.i];
      const b = e.world.get(r.entity, 'body');
      if (b) return b;
      if (!e.world.alive.has(r.entity) || !e.world.get(r.entity, 'transform')) return undefined;
      let nb;
      try { nb = ph.body(r.entity, { ...(r.opts ? dec(r.opts) : {}), type: r.type }); } catch { return undefined; }
      if (r.ids) nb.colliders.forEach((c, k) => { const id = r.ids[k]; if (id !== undefined && !colliders.has(id)) { colliders.delete(c.id); c.id = id; colliders.set(id, c); } });
      return nb;
    };
    const dec = (v) => {
      if (v === null || typeof v !== 'object') return v;
      if (Array.isArray(v)) return v.map(dec);
      if (v.$num) return Number(v.$num);
      if (v.$typed) return new globalThis[v.$typed](v.data);
      if (v.$ref === 'body') return body(v);
      if (v.$ref === 'joint') return joints[v.i];
      if (v.$ref === 'character') return chars[v.i];
      if (v.$ref === 'collider') { if (v.body) { const b = body(v.body); return b ? b.colliders[v.k] : undefined; } return colliders.get(v.id); }
      if (v.$ref === 'asset') return assets.get(v.key);
      const o = {};
      for (const k of Object.keys(v)) o[k] = dec(v[k]);
      return o;
    };
    return dec;
  }
  decodeEntities(snap) {
    const dec = this.decoder(), L = (name) => name === 'body' || name === 'colliders';
    return { ids: snap.entities.ids, comps: snap.entities.comps.filter(([name]) => !L(name)).map(([name, list]) => [name, list.map(([id, v]) => [id, dec(v)])]), keepRefs: new Set(['body', 'colliders']) };
  }
  decodePhysics(snap) {
    const p = this.decoder()(snap.physics);
    p.bodies = p.bodies.filter((r) => r[0]); p.joints = p.joints.filter((o) => o.j); p.chars = p.chars.filter((r) => r[0]);
    p.pairs = p.pairs.filter((r) => r[1] && r[2]); p.fats = p.fats.filter((r) => r[0]);
    return p;
  }
}
