import { m4, v3, sphereInFrustum } from '../core/math.js';
import { PS, Clip, blendPose, addPose, modelSpace, skinRows, qmul, qrot, sampleTrack } from './skeleton.js';
import { twoBone, lookAt, toModel, toWorld } from './ik.js';
import { matrixOf } from '../render/batching.js';
import { blendWeights, StateMachine } from './blendspace.js';
import { Inertializer } from './inertial.js';
import { footLockGoal } from './contacts.js';
import { springGoal } from './spring.js';
import { gaitGoal } from './gait.js';
import { footPlacementGoal } from './feet.js';

const T3 = new Float32Array(4), T4 = new Float32Array(4), T5 = new Float32Array(4);

export class SkeletonAnimator {
  constructor(system, entity, asset) {
    const s = asset.skeleton;
    this.system = system; this.engine = system.engine; this.entity = entity; this.asset = asset; this.skeleton = s;
    this.clips = asset.clips || new Map();
    const n = s.count * PS;
    this.pose = s.rest.slice(); this.model = s.restModel.slice();
    this.scratch = new Float32Array(n); this.scratch2 = new Float32Array(n); this.layerPose = new Float32Array(n);
    this.layers = {}; this.order = [];
    this.params = {};
    this.goals = {};
    this.speed = 1; this.paused = false;
    this.machines = []; this.inertial = null;
    this.rootMotion = false;
    this.rootRotation = false; this.rootJoint = null; this.rootDelta = [0, 0, 0]; this.onRootMotion = null;
    this.onPose = null;
    this.lod = true; this.rate = 1; this.acc = 0; this.updates = 0;
    this.handlers = new Map(); this.attachments = [];
    this.toWorld = new Float32Array(16); this.fromWorld = new Float32Array(16);
    this.bounds = { center: [0, 0, 0], radius: asset.bounds ? v3.dist(asset.bounds.min, asset.bounds.max) / 2 : 1 };
    this.base = this.engine.renderer.allocPalette(s.paletteCount);
    this.pending = true;
    this.layer('base');
  }

  clip(c) {
    if (c instanceof Clip) return c;
    if (c && typeof c === 'object' && c.tracks) return Clip.from(c);
    const k = this.clips.get(c);
    if (!k) throw new Error(`no clip "${c}" on ${this.asset.name} (clips: ${[...this.clips.keys()].join(', ') || 'none'})`);
    return k;
  }
  addClips(...list) { this.clips = new Map(this.clips); for (const c of list.flat()) { const k = this.clip(c); this.clips.set(k.name, k); } return this; }
  layer(name, opts = {}) {
    let L = this.layers[name];
    if (!L) { L = this.layers[name] = { name, weight: 1, mask: null, additive: false, states: [] }; this.order.push(L); }
    if (opts.weight !== undefined) L.weight = opts.weight;
    if (opts.additive !== undefined) L.additive = !!opts.additive;
    if (opts.mask !== undefined) L.mask = this.mask(opts.mask);
    this.pending = true;
    return L;
  }
  mask(m) {
    if (m == null || m instanceof Float32Array) return m;
    if (typeof m === 'string' || Array.isArray(m)) return this.skeleton.mask(m);
    return this.skeleton.mask(m.joints, m);
  }
  play(c, opts = {}) {
    const L = this.layer(opts.layer || 'base'), clip = this.clip(c);
    const cur = L.states.find((s) => s.target > 0 && !s.blend);
    if (cur && cur.clip === clip && !opts.restart) { if (opts.speed !== undefined) cur.speed = opts.speed; if (opts.loop !== undefined) cur.loop = opts.loop; if (opts.weight !== undefined) cur.target = opts.weight; return cur; }
    const st = this.newState({ clip, loop: opts.loop ?? clip.loop, speed: opts.speed ?? 1, time: opts.time ?? 0, onEnd: opts.onEnd });
    if (opts.sync && cur) st.time = (this.phase(cur) % 1) * clip.duration;
    return this.enter(L, st, opts);
  }
  blend(points, opts = {}) {
    const L = this.layer(opts.layer || 'base');
    const pts = points.map(([c, at]) => ({ clip: this.clip(c), at })).sort((a, b) => a.at - b.at);
    const st = this.newState({ blend: pts, param: opts.param || 'speed', loop: true, speed: opts.speed ?? 1, phase: 0 });
    if (opts.value !== undefined) this.params[st.param] = opts.value;
    return this.enter(L, st, opts);
  }
  blend2d(points, opts = {}) {
    const L = this.layer(opts.layer || 'base');
    const pts = points.map(([c, x, y]) => ({ clip: this.clip(c), at: [x, y] }));
    const st = this.newState({ blend: pts, param: opts.params || ['x', 'y'], loop: true, speed: opts.speed ?? 1, phase: 0 });
    if (opts.value) { this.params[st.param[0]] = opts.value[0]; this.params[st.param[1]] = opts.value[1]; }
    return this.enter(L, st, opts);
  }
  machine(opts) { const m = new StateMachine(this, opts); this.machines.push(m); this.pending = true; return m; }
  newState(s) {
    let resolve; const p = new Promise((r) => (resolve = r));
    return Object.assign({ time: 0, phase: 0, weight: 0, target: 1, rate: 0, done: false, resolve, then: p.then.bind(p) }, s);
  }
  enter(L, st, opts) {
    const inert = opts.inertialize > 0 && L.states.some((s) => s.weight > 0);
    if (inert) (this.inertial || (this.inertial = new Inertializer(this))).request(opts.inertialize);
    const fade = inert ? 0 : opts.fade ?? (L.states.some((s) => s.weight > 0) ? 0.25 : 0);
    st.target = opts.weight ?? 1;
    for (const s of L.states) { s.target = 0; s.rate = fade > 0 ? Math.max(s.weight, 1e-3) / fade : Infinity; }
    st.rate = fade > 0 ? st.target / fade : Infinity;
    if (fade <= 0) st.weight = st.target;
    L.states.push(st);
    this.pending = true;
    return st;
  }
  stop(layer = 'base', fade = 0.25) {
    const L = this.layers[layer]; if (!L) return;
    for (const s of L.states) { s.target = 0; s.rate = fade > 0 ? Math.max(s.weight, 1e-3) / fade : Infinity; }
    this.pending = true;
  }
  phase(s) { if (s.blend) return s.phase; const d = s.clip.duration || 1; return s.time / d; }
  contact(joint) {
    const name = typeof joint === 'number' ? this.skeleton.names[joint] : joint;
    let sum = 0, total = 0;
    for (const L of this.order) {
      if (L.additive || L.weight <= 0) continue;
      for (const st of L.states) {
        if (st.weight <= 0) continue;
        const w = st.weight * L.weight;
        if (st.blend) { const f = st.phase % 1; for (const p of blendWeights(this, st)) { const c = p.clip.contactAt(name, f * p.clip.duration); if (c >= 0) { sum += c * w * p.w; total += w * p.w; } } }
        else { const c = st.clip.contactAt(name, st.time); if (c >= 0) { sum += c * w; total += w; } }
      }
    }
    if (total > 0) return sum / total;
    for (const k in this.goals) { const c = this.goals[k].contactOf?.(name); if (c != null) return c; }
    return null;
  }
  playing() {
    const o = {};
    for (const L of this.order) o[L.name] = { weight: L.weight, additive: L.additive, states: L.states.map((s) => ({ clip: s.blend ? 'blend(' + s.blend.map((b) => b.clip.name).join(',') + ')' : s.clip.name, time: +(s.blend ? s.phase : s.time).toFixed(3), weight: +s.weight.toFixed(3) })) };
    return o;
  }
  on(name, fn) { if (!this.handlers.has(name)) this.handlers.set(name, new Set()); this.handlers.get(name).add(fn); return () => this.handlers.get(name).delete(fn); }
  emit(ev, clip, st) {
    for (const k of [ev.name, '*']) for (const fn of this.handlers.get(k) || []) fn(ev.name, { clip: clip.name, time: ev.time, data: ev.data, animator: this, state: st });
  }

  ik(name, g) { return this.goal(name, { type: 'twoBone', weight: 1, ...g }); }
  lookAt(name, g) { return this.goal(name, { type: 'lookAt', weight: 1, ...g }); }
  ground(name, g) {
    const goal = footPlacementGoal(this, g);
    if (this.goals.footPlacement?.auto) this.removeGoal('footPlacement');
    return this.goal(name, goal);
  }
  footPlacement(g = {}) {
    if (g === false) { this.removeGoal('footPlacement'); return null; }
    const goal = footPlacementGoal(this, g === true ? {} : g);
    if (!goal) { this.removeGoal('footPlacement'); return null; }
    return this.goal('footPlacement', goal);
  }
  goal(name, g) {
    const s = this.skeleton, J = (n) => s.joint(n);
    if (g.type === 'twoBone') { [g.root, g.mid, g.end] = g.chain.map(J); }
    if (g.type === 'lookAt') g.ids = [].concat(g.joints).map(J);
    this.goals[name] = g; this.pending = true;
    return g;
  }
  removeGoal(name) { delete this.goals[name]; this.pending = true; }
  footLock(name, g) { return this.goal(name, footLockGoal(this, g)); }
  spring(name, g) { return this.goal(name, springGoal(this, g)); }
  gait(name, g) { return this.goal(name, gaitGoal(this, g)); }
  attach(entity, joint, offset = {}) {
    const w = this.engine.world, m = w.get(entity, 'model');
    if (m && m.static !== false) { m.static = false; w.touchRender(entity); }
    const r = offset.rotation ? (offset.rotation.length === 4 ? offset.rotation : null) : null;
    const off = m4.trs(offset.position || [0, 0, 0], r || (offset.rotation ? quatEuler(offset.rotation) : undefined), offset.scale ?? 1);
    this.detach(entity);
    this.attachments.push({ entity, joint: this.skeleton.joint(joint), off });
    this.pending = true;
  }
  detach(entity) { this.attachments = this.attachments.filter((a) => a.entity !== entity); }

  jointPosition(name) { const o = this.skeleton.joint(name) * PS; return toWorld(this, [this.model[o], this.model[o + 1], this.model[o + 2]]); }
  jointMatrix(name) { const o = this.skeleton.joint(name) * PS, M = m4.trs([this.model[o], this.model[o + 1], this.model[o + 2]], [this.model[o + 3], this.model[o + 4], this.model[o + 5], this.model[o + 6]], [this.model[o + 7], this.model[o + 8], this.model[o + 9]]); return m4.mul(this.toWorld, M); }
  jointRotation(name) { const o = this.skeleton.joint(name) * PS; return Array.from(this.pose.subarray(o + 3, o + 7)); }

  update(dt) {
    const w = this.engine.world, t = w.get(this.entity, 'transform');
    if (!t) return;
    const s = this.skeleton, n = s.count;
    dt = this.paused ? 0 : dt * this.speed;
    this.rootDelta[0] = this.rootDelta[1] = this.rootDelta[2] = 0;
    let yaw = 0;
    const rj = this.rootMotion ? this.rootJointIndex() : -1;
    if (dt > 0) for (const m of this.machines) m.update(dt);
    for (const L of this.order) {
      for (const st of L.states) {
        if (st.rate === Infinity) st.weight = st.target;
        else if (st.weight < st.target) st.weight = Math.min(st.target, st.weight + st.rate * dt);
        else if (st.weight > st.target) st.weight = Math.max(st.target, st.weight - st.rate * dt);
        if (dt <= 0) continue;
        if (st.blend) { this.advanceBlend(st, dt); continue; }
        const d = st.clip.duration || 1e-6, t0 = st.time;
        let t1 = t0 + dt * st.speed, loops = 0;
        if (!st.loop && t1 >= d) { t1 = d; if (!st.done) { st.done = true; st.onEnd?.(st); st.resolve(st); } }
        if (st.loop) { loops = Math.floor(t1 / d); t1 -= loops * d; }
        st.time = t1;
        if (st.clip.events.length && (st.target > 0 || st.weight >= 0.5)) this.fireEvents(st, t0, t1, loops, d);
        if (rj >= 0 && L === this.order[0] && st.weight > 0) yaw += this.rootMotionOf(st.clip, rj, t0, t1, loops, st.weight);
      }
      L.states = L.states.filter((st) => st.target > 0 || st.weight > 0);
    }
    const pose = this.pose; pose.set(s.rest);
    for (const L of this.order) {
      if (L.weight <= 0) continue;
      if (L.additive) {
        for (const st of L.states) {
          if (st.weight <= 0) continue;
          this.sampleState(st, this.layerPose);
          addPose(pose, this.layerPose, this.refPose(st.clip || st.blend[0].clip), L.weight * st.weight, L.mask, n);
        }
        continue;
      }
      let total = 0;
      for (const st of L.states) {
        if (st.weight <= 0) continue;
        if (total === 0) this.sampleState(st, this.layerPose);
        else { this.sampleState(st, this.scratch2); blendPose(this.layerPose, this.scratch2, st.weight / (total + st.weight), null, n); }
        total += st.weight;
      }
      if (total > 0) blendPose(pose, this.layerPose, L.weight * Math.min(1, total), L.mask, n);
    }
    if (rj >= 0) {
      const o = rj * PS;
      pose[o] = s.rest[o]; pose[o + 2] = s.rest[o + 2];
      if (this.rootMotion === 'xyz') pose[o + 1] = s.rest[o + 1];
      if (this.rootRotation) { pose[o + 3] = s.rest[o + 3]; pose[o + 4] = s.rest[o + 4]; pose[o + 5] = s.rest[o + 5]; pose[o + 6] = s.rest[o + 6]; }
      this.applyRootMotion(t, rj, yaw);
    }
    if (this.inertial) this.inertial.apply(pose, dt);
    this.onPose?.(pose, this, dt);
    modelSpace(s, pose, this.model);
    const em = matrixOf(t);
    if (s.root) m4.mul(em, s.root, this.toWorld); else this.toWorld.set(em);
    this.fromWorld.set(m4.invert(this.toWorld));
    for (const g of Object.values(this.goals)) {
      if (!(g.weight > 0)) continue;
      if (g.type === 'twoBone' && g.target) twoBone(this, { root: g.root, mid: g.mid, end: g.end, target: g.target, pole: g.pole, weight: g.weight, keepEnd: g.keepEnd !== false });
      else if (g.type === 'lookAt' && g.target) lookAt(this, { joints: g.ids, target: g.target, axis: g.axis, limit: g.limit, weight: g.weight, shares: g.shares });
      else if (g.solve) g.solve(this, g, dt);
    }
    const r = this.engine.renderer;
    skinRows(s, this.model, r.paletteData, this.base);
    r.markPalette(this.base, s.paletteCount);
    this.updateBounds();
    for (const a of this.attachments) {
      const at = w.get(a.entity, 'transform'); if (!at) continue;
      const o = a.joint * PS, J = m4.trs([this.model[o], this.model[o + 1], this.model[o + 2]], [this.model[o + 3], this.model[o + 4], this.model[o + 5], this.model[o + 6]], [this.model[o + 7], this.model[o + 8], this.model[o + 9]]);
      const M = m4.mul(m4.mul(this.toWorld, J), a.off);
      at.position = [M[12], M[13], M[14]];
      at.rotation = quatOfMatrix(M); at.scale = Math.hypot(M[0], M[1], M[2]);
    }
    this.pending = false; this.updates++;
  }
  advanceBlend(st, dt) {
    const parts = blendWeights(this, st);
    let dur = 0, top = parts[0];
    for (const p of parts) { dur += (p.clip.duration || 1) * p.w; if (p.w > top.w) top = p; }
    const p0 = st.phase; st.phase += (dt * st.speed) / (dur || 1);
    const loops = Math.floor(st.phase) - Math.floor(p0);
    const rj = this.rootMotion ? this.rootJointIndex() : -1;
    if (rj >= 0 && this.order[0].states.includes(st)) {
      for (const p of parts) { const d = p.clip.duration || 1; this.rootMotionOf(p.clip, rj, (p0 % 1) * d, (st.phase % 1) * d, loops, st.weight * p.w); }
    }
    if (top.clip.events.length) { const d = top.clip.duration || 1; this.fireEvents(st, (p0 % 1) * d, (st.phase % 1) * d, loops, d, top.clip); }
  }
  sampleState(st, out) {
    out.set(this.skeleton.rest);
    if (!st.blend) return st.clip.sample(this.skeleton, st.time, out);
    const parts = blendWeights(this, st), f = st.phase % 1;
    parts[0].clip.sample(this.skeleton, f * parts[0].clip.duration, out);
    let acc = parts[0].w;
    for (let i = 1; i < parts.length; i++) {
      const p = parts[i], tmp = this.scratch; tmp.set(this.skeleton.rest);
      p.clip.sample(this.skeleton, f * p.clip.duration, tmp);
      acc += p.w; blendPose(out, tmp, p.w / acc, null, this.skeleton.count);
    }
    return out;
  }
  refPose(clip) {
    const cache = this.system.refs, key = clip;
    let m = cache.get(key); if (!m) cache.set(key, (m = new Map()));
    let p = m.get(this.skeleton);
    if (!p) { p = this.skeleton.rest.slice(); clip.sample(this.skeleton, 0, p); m.set(this.skeleton, p); }
    return p;
  }
  fireEvents(st, t0, t1, loops, d, clip = st.clip) {
    for (const ev of clip.events) {
      const hit = loops > 0 ? (ev.time > t0 || ev.time <= t1) : ev.time > t0 && ev.time <= t1;
      if (hit) this.emit(ev, clip, st);
    }
  }
  rootJointIndex() {
    if (this.rootJoint != null) return this.skeleton.joint(this.rootJoint);
    if (this._autoRoot !== undefined) return this._autoRoot;
    let best = -1;
    for (const c of this.clips.values()) for (let i = 0; i < c.tracks.length; i++) { const j = c.bind(this.skeleton)[i]; if (j >= 0 && c.tracks[i].p === 0 && (best < 0 || j < best)) best = j; }
    return (this._autoRoot = best < 0 ? 0 : best);
  }
  rootMotionOf(clip, rj, t0, t1, loops, w) {
    const ti = clip.translationTrack(this.skeleton, rj); let yaw = 0;
    if (ti >= 0) {
      const a = clip.trackAt(ti, t0, T3), x0 = a[0], y0 = a[1], z0 = a[2], b = clip.trackAt(ti, t1, T3), x1 = b[0], y1 = b[1], z1 = b[2];
      let dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
      if (loops) { const e = clip.trackAt(ti, clip.duration - 1e-6, T4), sx = e[0], sy = e[1], sz = e[2], f = clip.trackAt(ti, 0, T4); dx += loops * (sx - f[0]); dy += loops * (sy - f[1]); dz += loops * (sz - f[2]); }
      this.rootDelta[0] += dx * w; this.rootDelta[1] += dy * w; this.rootDelta[2] += dz * w;
    }
    if (this.rootRotation) {
      const ri = clip.rotationTrack(this.skeleton, rj);
      if (ri >= 0) {
        const yawOf = (q) => Math.atan2(2 * (q[3] * q[1] + q[0] * q[2]), 1 - 2 * (q[1] * q[1] + q[0] * q[0]));
        let d = yawOf(clip.trackAt(ri, t1, T5)) - yawOf(clip.trackAt(ri, t0, T5));
        if (loops) d += loops * (yawOf(clip.trackAt(ri, clip.duration - 1e-6, T5)) - yawOf(clip.trackAt(ri, 0, T5)));
        yaw = d * w;
      }
    }
    return yaw;
  }
  applyRootMotion(t, rj, yaw) {
    const s = this.skeleton, p = s.parents[rj], d = this.rootDelta;
    if (this.rootMotion !== 'xyz') d[1] = 0;
    const m = [0, 0, 0];
    if (p >= 0) { const o = p * PS; const v = [d[0] * s.restModel[o + 7], d[1] * s.restModel[o + 8], d[2] * s.restModel[o + 9]]; qrot(s.restModel, o + 3, v, 0, m, 0); } else m.splice(0, 3, ...d);
    const em = matrixOf(t), M = s.root ? m4.mul(em, s.root) : em;
    const wd = [M[0] * m[0] + M[4] * m[1] + M[8] * m[2], M[1] * m[0] + M[5] * m[1] + M[9] * m[2], M[2] * m[0] + M[6] * m[1] + M[10] * m[2]];
    if (this.onRootMotion && this.onRootMotion(wd, yaw * 180 / Math.PI, this) === false) return;
    t.position = [t.position[0] + wd[0], t.position[1] + wd[1], t.position[2] + wd[2]];
    if (yaw) {
      if (t.rotation?.length === 4) { const q = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], out = [0, 0, 0, 1]; qmul(q, 0, t.rotation, 0, out, 0); t.rotation = out; }
      else { const r = t.rotation || [0, 0, 0]; t.rotation = [r[0], r[1] + yaw * 180 / Math.PI, r[2]]; }
    }
  }
  updateBounds() {
    const s = this.skeleton, M = this.model, R = s.root;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < s.paletteCount; k++) {
      const o = s.paletteJoints[k] * PS;
      let x = M[o], y = M[o + 1], z = M[o + 2];
      if (R) { const px = R[0] * x + R[4] * y + R[8] * z + R[12], py = R[1] * x + R[5] * y + R[9] * z + R[13], pz = R[2] * x + R[6] * y + R[10] * z + R[14]; x = px; y = py; z = pz; }
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const rs = R ? Math.hypot(R[0], R[1], R[2]) : 1;
    this.bounds.center = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    this.bounds.radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + s.pad * rs;
  }
  still() {
    if (this.onPose || this.attachments.length || this.machines.length) return false;
    for (const k in this.goals) if (this.goals[k].weight > 0 && !this.goals[k].auto) return false;
    for (const L of this.order) if (L.weight > 0 && L.states.length) return false;
    return true;
  }
  dispose() { this.engine.renderer.freePalette(this.base, this.skeleton.paletteCount); this.base = -1; }
}

export class SkeletalSystem {
  constructor(engine) {
    this.engine = engine; this.list = new Map(); this.refs = new Map(); this.frame = 0;
    this.lod = true; this.rates = [[160, 1], [70, 2], [30, 4], [0, 8]]; this.offscreenRate = 8;
    this.footPlacement = true;
    this.stats = { characters: 0, updated: 0, ms: 0 };
    engine.world.addSystem((w, dt) => this.update(dt), 50, 'animation');
    engine.world.onDestroy((id) => this.remove(id));
  }
  create(id, asset) {
    const a = new SkeletonAnimator(this, id, asset);
    this.list.set(id, a);
    this.engine.world.add(id, 'skeleton', a);
    const fp = this.footPlacement;
    if (fp) { const g = footPlacementGoal(a, typeof fp === 'object' ? fp : {}); if (g) a.goal('footPlacement', Object.assign(g, { auto: true })); }
    a.update(0);
    return a;
  }
  remove(id) { const a = this.list.get(id); if (!a) return; a.dispose(); this.list.delete(id); }
  saveState() {
    const out = [];
    for (const a of this.list.values()) out.push({ a, speed: a.speed, paused: a.paused, acc: a.acc, params: { ...a.params }, pose: a.pose.slice(), model: a.model.slice(), rootDelta: a.rootDelta.slice(), goals: Object.entries(a.goals).filter(([, g]) => g.save).map(([k, g]) => [k, g, g.save()]), inertial: a.inertial ? a.inertial.save() : null, machines: a.machines.map((m) => [m, m.state, m.time, m.playing]),
      layers: a.order.map((L) => ({ L, weight: L.weight, states: L.states.map((st) => ({ st, time: st.time, phase: st.phase, weight: st.weight, target: st.target, rate: st.rate, done: st.done, speed: st.speed, loop: st.loop })) })) });
    return out;
  }
  loadState(list) {
    for (const r of list) {
      const a = r.a;
      if (this.list.get(a.entity) !== a) continue;
      a.speed = r.speed; a.paused = r.paused; a.acc = r.acc; a.params = { ...r.params }; a.pose.set(r.pose); a.model.set(r.model); a.rootDelta = r.rootDelta.slice();
      for (const [k, g, d] of r.goals || []) if (a.goals[k] === g) g.load(d);
      if (a.inertial) a.inertial.load(r.inertial);
      for (const [m, state, time, playing] of r.machines || []) Object.assign(m, { state, time, playing });
      const seen = new Set(r.layers.map((x) => x.L));
      for (const x of r.layers) { x.L.weight = x.weight; x.L.states = x.states.map((y) => Object.assign(y.st, { time: y.time, phase: y.phase, weight: y.weight, target: y.target, rate: y.rate, done: y.done, speed: y.speed, loop: y.loop })); }
      for (const L of a.order) if (!seen.has(L)) L.states = [];
      a.pending = true;
    }
  }
  rateOf(a) {
    if (!this.lod || !a.lod) return 1;
    const r = this.engine.renderer, t = this.engine.world.get(a.entity, 'transform');
    if (!t || !r.framePlanes) return 1;
    const c = m4.point(matrixOf(t), a.bounds.center), sc = t.scale === undefined ? 1 : typeof t.scale === 'number' ? t.scale : Math.max(...t.scale), rad = a.bounds.radius * sc;
    a.offscreen = !sphereInFrustum(r.framePlanes, c, rad);
    if (a.offscreen) return this.offscreenRate;
    const d = Math.max(0.01, v3.dist(c, this.engine.camera.position) - rad), px = (2 * rad / d) * (r.h / 2) / Math.tan((r.fov || 1.05) / 2);
    for (const [min, rate] of this.rates) if (px >= min) return rate;
    return this.rates[this.rates.length - 1][1];
  }
  update(dt) {
    const t0 = performance.now(); let n = 0;
    this.frame++;
    for (const [id, a] of this.list) {
      a.acc += dt;
      if (!a.pending && a.still()) { a.acc = 0; continue; }
      if (a.rate <= 1 || (this.frame + id) % 4 === 0) a.rate = this.rateOf(a);
      if (a.pending || a.rate <= 1 || (this.frame + id) % a.rate === 0) { a.update(a.acc); a.acc = 0; n++; }
    }
    this.stats = { characters: this.list.size, updated: n, ms: +(performance.now() - t0).toFixed(3) };
  }
  flush() { for (const a of this.list.values()) if (a.pending) a.update(0); }
}

function quatEuler(r) { const D = Math.PI / 180, cy = Math.cos(r[1] * D / 2), sy = Math.sin(r[1] * D / 2), cx = Math.cos(r[0] * D / 2), sx = Math.sin(r[0] * D / 2), cz = Math.cos(r[2] * D / 2), sz = Math.sin(r[2] * D / 2);
  const a = [0, sy, 0, cy], b = [sx, 0, 0, cx], c = [0, 0, sz, cz], ab = [0, 0, 0, 1], out = [0, 0, 0, 1]; qmul(a, 0, b, 0, ab, 0); qmul(ab, 0, c, 0, out, 0); return out; }
export function quatOfMatrix(m) {
  const sx = Math.hypot(m[0], m[1], m[2]) || 1, sy = Math.hypot(m[4], m[5], m[6]) || 1, sz = Math.hypot(m[8], m[9], m[10]) || 1;
  const a = m[0] / sx, b = m[4] / sy, c = m[8] / sz, d = m[1] / sx, e = m[5] / sy, f = m[9] / sz, g = m[2] / sx, h = m[6] / sy, i = m[10] / sz;
  const tr = a + e + i; let x, y, z, w;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; w = 0.25 * s; x = (h - f) / s; y = (c - g) / s; z = (d - b) / s; }
  else if (a > e && a > i) { const s = Math.sqrt(1 + a - e - i) * 2; w = (h - f) / s; x = 0.25 * s; y = (b + d) / s; z = (c + g) / s; }
  else if (e > i) { const s = Math.sqrt(1 + e - a - i) * 2; w = (c - g) / s; x = (b + d) / s; y = 0.25 * s; z = (f + h) / s; }
  else { const s = Math.sqrt(1 + i - a - e) * 2; w = (d - b) / s; x = (c + g) / s; y = (f + h) / s; z = 0.25 * s; }
  return [x, y, z, w];
}
export { sampleTrack, toModel };
