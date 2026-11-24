// Skeletal animation runtime: a `skeleton` component (SkeletonAnimator) on every entity placed from an asset with a
// skeleton, and the system that updates them all (world order 50, after the game's systems). Per entity: layers of
// playing clips with cross-fades, 1D blend states with phase sync, additive layers and joint masks, root motion, a pose
// hook, IK goals (two-bone, look-at, ground adaptation), attachments, events; then the skin palette goes to the GPU.
// Update rate drops with on-screen size (animation LOD). docs/animation.md, "Skeletal animation".
import { m4, v3, sphereInFrustum } from '../core/math.js';
import { PS, Clip, blendPose, addPose, modelSpace, skinRows, qmul, qrot, sampleTrack } from './skeleton.js';
import { twoBone, lookAt, ground, toModel, toWorld } from './ik.js';
import { matrixOf } from '../render/batching.js';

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
    this.params = {};            // free values (blend parameters); scene.animate can tween 'skeleton.params.x'
    this.goals = {};             // IK goals by name (ik(), lookAt(), ground()); each has .weight
    this.speed = 1; this.paused = false;
    this.rootMotion = false;     // false | true ('xz') | 'xz' | 'xyz'; rootRotation: also apply yaw
    this.rootRotation = false; this.rootJoint = null; this.rootDelta = [0, 0, 0]; this.onRootMotion = null;
    this.onPose = null;          // fn(pose, animator, dt): edit local joint transforms after blending, before IK
    this.lod = true; this.rate = 1; this.acc = 0; this.updates = 0;
    this.handlers = new Map(); this.attachments = [];
    this.toWorld = new Float32Array(16); this.fromWorld = new Float32Array(16);
    this.bounds = { center: [0, 0, 0], radius: asset.bounds ? v3.dist(asset.bounds.min, asset.bounds.max) / 2 : 1 };
    this.base = this.engine.renderer.allocPalette(s.paletteCount);
    this.pending = true;
    this.layer('base');
  }

  // ---------------- clips and layers ----------------
  /** A clip by name (the asset's clips) or a Clip object; a code spec ({ tracks }) is turned into a Clip. */
  clip(c) {
    if (c instanceof Clip) return c;
    if (c && typeof c === 'object' && c.tracks) return Clip.from(c);
    const k = this.clips.get(c);
    if (!k) throw new Error(`no clip "${c}" on ${this.asset.name} (clips: ${[...this.clips.keys()].join(', ') || 'none'})`);
    return k;
  }
  /** Adds clips to this character (Clip objects or code specs). */
  addClips(...list) { this.clips = new Map(this.clips); for (const c of list.flat()) { const k = this.clip(c); this.clips.set(k.name, k); } return this; }
  /**
   * Gets or creates a layer. opts: weight (0..1), mask (joint name(s) whose subtrees it affects, a Float32Array, or
   * { joints, exclude, falloff }), additive (adds the difference from each clip's first frame on top of the layers below).
   * Layers apply in creation order; 'base' is first.
   */
  layer(name, opts = {}) {
    let L = this.layers[name];
    if (!L) { L = this.layers[name] = { name, weight: 1, mask: null, additive: false, states: [] }; this.order.push(L); }
    if (opts.weight !== undefined) L.weight = opts.weight;
    if (opts.additive !== undefined) L.additive = !!opts.additive;
    if (opts.mask !== undefined) L.mask = this.mask(opts.mask);
    this.pending = true;
    return L;
  }
  /** Joint weights for a mask: names (subtrees), a Float32Array, null, or { joints, exclude, falloff, weight }. */
  mask(m) {
    if (m == null || m instanceof Float32Array) return m;
    if (typeof m === 'string' || Array.isArray(m)) return this.skeleton.mask(m);
    return this.skeleton.mask(m.joints, m);
  }
  /**
   * Plays a clip (name, Clip or code spec) on a layer, cross-fading from what plays there. opts: layer ('base'), fade
   * (s, default 0.25 when something already plays there), loop (default: the clip's), speed, time (start, s), sync
   * (start at the current state's normalized time: keeps feet in step between walk and run), weight (target, default 1),
   * restart (replay a clip that is already playing), onEnd(state) for clips that do not loop. Returns the state
   * { clip, time, speed, weight, done } (then-able when it ends).
   */
  play(c, opts = {}) {
    const L = this.layer(opts.layer || 'base'), clip = this.clip(c);
    const cur = L.states.find((s) => s.target > 0 && !s.blend);
    if (cur && cur.clip === clip && !opts.restart) { if (opts.speed !== undefined) cur.speed = opts.speed; if (opts.loop !== undefined) cur.loop = opts.loop; if (opts.weight !== undefined) cur.target = opts.weight; return cur; }
    const st = this.newState({ clip, loop: opts.loop ?? clip.loop, speed: opts.speed ?? 1, time: opts.time ?? 0, onEnd: opts.onEnd });
    if (opts.sync && cur) st.time = (this.phase(cur) % 1) * clip.duration;
    return this.enter(L, st, opts);
  }
  /**
   * A 1D blend state: clips placed along a parameter (e.g. [['idle', 0], ['walk', 1.4], ['run', 4]]) mixed by
   * `params[param]` (or opts.value), with their cycles in phase (durations blended). opts as play (layer, fade, speed).
   */
  blend(points, opts = {}) {
    const L = this.layer(opts.layer || 'base');
    const pts = points.map(([c, at]) => ({ clip: this.clip(c), at })).sort((a, b) => a.at - b.at);
    const st = this.newState({ blend: pts, param: opts.param || 'speed', loop: true, speed: opts.speed ?? 1, phase: 0 });
    if (opts.value !== undefined) this.params[st.param] = opts.value;
    return this.enter(L, st, opts);
  }
  newState(s) {
    let resolve; const p = new Promise((r) => (resolve = r));
    return Object.assign({ time: 0, phase: 0, weight: 0, target: 1, rate: 0, done: false, resolve, then: p.then.bind(p) }, s);
  }
  enter(L, st, opts) {
    const fade = opts.fade ?? (L.states.some((s) => s.weight > 0) ? 0.25 : 0);
    st.target = opts.weight ?? 1;
    for (const s of L.states) { s.target = 0; s.rate = fade > 0 ? Math.max(s.weight, 1e-3) / fade : Infinity; }
    st.rate = fade > 0 ? st.target / fade : Infinity;
    if (fade <= 0) st.weight = st.target;
    L.states.push(st);
    this.pending = true;
    return st;
  }
  /** Fades a layer's clips out (default layer 'base'). */
  stop(layer = 'base', fade = 0.25) {
    const L = this.layers[layer]; if (!L) return;
    for (const s of L.states) { s.target = 0; s.rate = fade > 0 ? Math.max(s.weight, 1e-3) / fade : Infinity; }
    this.pending = true;
  }
  /** Normalized time (cycles) of a state. */
  phase(s) { if (s.blend) return s.phase; const d = s.clip.duration || 1; return s.time / d; }
  /** What plays: { layer: { weight, states: [{ clip, time, weight }] } }. */
  playing() {
    const o = {};
    for (const L of this.order) o[L.name] = { weight: L.weight, additive: L.additive, states: L.states.map((s) => ({ clip: s.blend ? 'blend(' + s.blend.map((b) => b.clip.name).join(',') + ')' : s.clip.name, time: +(s.blend ? s.phase : s.time).toFixed(3), weight: +s.weight.toFixed(3) })) };
    return o;
  }
  /** Calls fn(name, { clip, time, data, animator }) when a clip event fires ('*' for all). Returns an off() function. */
  on(name, fn) { if (!this.handlers.has(name)) this.handlers.set(name, new Set()); this.handlers.get(name).add(fn); return () => this.handlers.get(name).delete(fn); }
  emit(ev, clip, st) {
    for (const k of [ev.name, '*']) for (const fn of this.handlers.get(k) || []) fn(ev.name, { clip: clip.name, time: ev.time, data: ev.data, animator: this, state: st });
  }

  // ---------------- IK goals and attachments ----------------
  /**
   * Two-bone IK goal (name it to update or remove it): { chain: [root, mid, end] joint names, target: [x,y,z] world,
   * pole: [x,y,z] world (where the middle joint points), weight, keepEnd (default true) }. Returns the goal object (edit
   * target / weight live; scene.animate can tween 'skeleton.goals.<name>.weight').
   */
  ik(name, g) { return this.goal(name, { type: 'twoBone', weight: 1, ...g }); }
  /** Look-at goal: { joints: name or [names] (a chain sharing the turn, last one aims), target, axis (local forward, default [0,0,1]), limit (deg, 75), shares, weight }. */
  lookAt(name, g) { return this.goal(name, { type: 'lookAt', weight: 1, ...g }); }
  /**
   * Ground adaptation goal: { legs: [[root, mid, end] or { chain, pole }], pelvis, heightAt(x, z, aboveY) (default: the
   * engine floor: terrain and walkable colliders), maxDrop (0.4 m), maxRaise (0), align (1: feet follow the slope), smooth (0.08 s),
   * footHeight (0.05 m: feet lower than this above the origin are planted), weight }.
   */
  ground(name, g) {
    const e = this.engine;
    return this.goal(name, { type: 'ground', weight: 1, smooth: 0.08, heightAt: (x, z, y) => e.player.groundAt(x, z, y), ...g });
  }
  goal(name, g) {
    const s = this.skeleton, J = (n) => s.joint(n);
    if (g.type === 'twoBone') { [g.root, g.mid, g.end] = g.chain.map(J); }
    if (g.type === 'lookAt') g.ids = [].concat(g.joints).map(J);
    if (g.type === 'ground') { g.legsResolved = g.legs.map((l) => { const c = Array.isArray(l) ? l : l.chain; return { root: J(c[0]), mid: J(c[1]), end: J(c[2]), pole: l.pole }; }); if (g.pelvis !== undefined) g.pelvisId = J(g.pelvis); }
    this.goals[name] = g; this.pending = true;
    return g;
  }
  removeGoal(name) { delete this.goals[name]; this.pending = true; }
  /** Keeps another entity on a joint: its transform follows joint * offset ({ position, rotation (deg or quat), scale }). */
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

  // ---------------- queries ----------------
  /** World position of a joint (current pose). */
  jointPosition(name) { const o = this.skeleton.joint(name) * PS; return toWorld(this, [this.model[o], this.model[o + 1], this.model[o + 2]]); }
  /** World matrix of a joint. */
  jointMatrix(name) { const o = this.skeleton.joint(name) * PS, M = m4.trs([this.model[o], this.model[o + 1], this.model[o + 2]], [this.model[o + 3], this.model[o + 4], this.model[o + 5], this.model[o + 6]], [this.model[o + 7], this.model[o + 8], this.model[o + 9]]); return m4.mul(this.toWorld, M); }
  /** Local rotation (quaternion) of a joint in the current pose. */
  jointRotation(name) { const o = this.skeleton.joint(name) * PS; return Array.from(this.pose.subarray(o + 3, o + 7)); }

  // ---------------- update ----------------
  /** Advances time by dt (s) and recomputes the pose, IK, palette, bounds and attachments. */
  update(dt) {
    const w = this.engine.world, t = w.get(this.entity, 'transform');
    if (!t) return;
    const s = this.skeleton, n = s.count;
    dt = this.paused ? 0 : dt * this.speed;
    this.rootDelta[0] = this.rootDelta[1] = this.rootDelta[2] = 0;
    let yaw = 0;
    const rj = this.rootMotion ? this.rootJointIndex() : -1;
    // 1. advance states (time, fades, events, root motion)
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
    // 2. blend the layers into the local pose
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
    // 3. root motion: the root's travel leaves the pose and moves the entity
    if (rj >= 0) {
      const o = rj * PS;
      pose[o] = s.rest[o]; pose[o + 2] = s.rest[o + 2];
      if (this.rootMotion === 'xyz') pose[o + 1] = s.rest[o + 1];
      if (this.rootRotation) { pose[o + 3] = s.rest[o + 3]; pose[o + 4] = s.rest[o + 4]; pose[o + 5] = s.rest[o + 5]; pose[o + 6] = s.rest[o + 6]; }
      this.applyRootMotion(t, rj, yaw);
    }
    this.onPose?.(pose, this, dt);
    modelSpace(s, pose, this.model);
    // 4. world transform of the skeleton: entity * asset root
    const em = matrixOf(t);
    if (s.root) m4.mul(em, s.root, this.toWorld); else this.toWorld.set(em);
    this.fromWorld.set(m4.invert(this.toWorld));
    // 5. IK goals, in the order they were added
    for (const g of Object.values(this.goals)) {
      if (!(g.weight > 0)) continue;
      if (g.type === 'twoBone' && g.target) twoBone(this, { root: g.root, mid: g.mid, end: g.end, target: g.target, pole: g.pole, weight: g.weight, keepEnd: g.keepEnd !== false });
      else if (g.type === 'lookAt' && g.target) lookAt(this, { joints: g.ids, target: g.target, axis: g.axis, limit: g.limit, weight: g.weight, shares: g.shares });
      else if (g.type === 'ground') ground(this, { ...g, legs: g.legsResolved, pelvis: g.pelvisId, state: g.state || (g.state = { offset: 0 }) }, dt);
    }
    // 6. palette, bounds, attachments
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
    const pts = st.blend, x = this.params[st.param] ?? 0;
    let i = 0; while (i < pts.length - 2 && x > pts[i + 1].at) i++;
    const a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)], u = b === a ? 0 : Math.max(0, Math.min(1, (x - a.at) / (b.at - a.at)));
    st.cur = { a, b, u };
    const dur = (a.clip.duration || 1) * (1 - u) + (b.clip.duration || 1) * u;
    const p0 = st.phase; st.phase += (dt * st.speed) / dur;
    const loops = Math.floor(st.phase) - Math.floor(p0);
    const rj = this.rootMotion ? this.rootJointIndex() : -1;
    if (rj >= 0 && this.order[0].states.includes(st)) {
      for (const [k, wgt] of [[a, 1 - u], [b, u]]) if (wgt > 0) {
        const d = k.clip.duration || 1;
        this.rootMotionOf(k.clip, rj, (p0 % 1) * d, (st.phase % 1) * d, loops, st.weight * wgt);
      }
    }
    for (const [k, wgt] of [[a, 1 - u], [b, u]]) if (wgt >= 0.5 && k.clip.events.length) { const d = k.clip.duration || 1; this.fireEvents(st, (p0 % 1) * d, (st.phase % 1) * d, loops, d, k.clip); }
  }
  sampleState(st, out) {
    out.set(this.skeleton.rest);
    if (!st.blend) return st.clip.sample(this.skeleton, st.time, out);
    this.advanceBlend(st, 0); // the blend point follows params even while paused
    const { a, b, u } = st.cur, f = st.phase % 1;
    a.clip.sample(this.skeleton, f * a.clip.duration, out);
    if (u > 0 && b !== a) {
      const tmp = this.scratch; tmp.set(this.skeleton.rest);
      b.clip.sample(this.skeleton, f * b.clip.duration, tmp);
      blendPose(out, tmp, u, null, this.skeleton.count);
    }
    return out;
  }
  /** The first frame of a clip (reference of additive layers), cached per skeleton. */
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
    // default: the first joint (depth-first) that the clips move with a translation track
    let best = -1;
    for (const c of this.clips.values()) for (let i = 0; i < c.tracks.length; i++) { const j = c.bind(this.skeleton)[i]; if (j >= 0 && c.tracks[i].p === 0 && (best < 0 || j < best)) best = j; }
    return (this._autoRoot = best < 0 ? 0 : best);
  }
  /** Adds the root joint's travel from t0 to t1 (with whole loops) to rootDelta (local space of its parent). Returns yaw (rad). */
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
    // the root's local delta -> skeleton model space (its parent's rest rotation and scale) -> world (entity * root)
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
  /** Bounds in entity space: the joints' box (after the asset root) grown by the skin's reach from its joints. */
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
  /** True when nothing moves the pose: no clips playing, no goals, attachments or pose hook (the update can be skipped). */
  still() {
    if (this.onPose || this.attachments.length) return false;
    for (const k in this.goals) if (this.goals[k].weight > 0) return false;
    for (const L of this.order) if (L.weight > 0 && L.states.length) return false;
    return true;
  }
  /** Releases the palette (entity destroyed). */
  dispose() { this.engine.renderer.freePalette(this.base, this.skeleton.paletteCount); this.base = -1; }
}

/** Updates every skeleton once per frame; the update rate drops with on-screen size (animation LOD). */
export class SkeletalSystem {
  constructor(engine) {
    this.engine = engine; this.list = new Map(); this.refs = new Map(); this.frame = 0;
    // [minimum on-screen height in pixels, update every n frames]; off-screen characters use offscreenRate
    this.lod = true; this.rates = [[160, 1], [70, 2], [30, 4], [0, 8]]; this.offscreenRate = 8;
    this.stats = { characters: 0, updated: 0, ms: 0 };
    engine.world.addSystem((w, dt) => this.update(dt), 50);
    engine.world.onDestroy((id) => this.remove(id));
  }
  create(id, asset) {
    const a = new SkeletonAnimator(this, id, asset);
    this.list.set(id, a);
    this.engine.world.add(id, 'skeleton', a);
    a.update(0);
    return a;
  }
  remove(id) { const a = this.list.get(id); if (!a) return; a.dispose(); this.list.delete(id); }
  /** Update rate of one character from its on-screen size (1 = every frame). */
  rateOf(a) {
    if (!this.lod || !a.lod) return 1;
    const r = this.engine.renderer, t = this.engine.world.get(a.entity, 'transform');
    if (!t || !r.framePlanes) return 1;
    const c = m4.point(matrixOf(t), a.bounds.center), sc = t.scale === undefined ? 1 : typeof t.scale === 'number' ? t.scale : Math.max(...t.scale), rad = a.bounds.radius * sc;
    if (!sphereInFrustum(r.framePlanes, c, rad)) return this.offscreenRate;
    const d = Math.max(0.01, v3.dist(c, this.engine.camera.position) - rad), px = (2 * rad / d) * (r.h / 2) / Math.tan((r.fov || 1.05) / 2);
    for (const [min, rate] of this.rates) if (px >= min) return rate;
    return this.rates[this.rates.length - 1][1];
  }
  update(dt) {
    const t0 = performance.now(); let n = 0;
    this.frame++;
    for (const [id, a] of this.list) {
      a.acc += dt;
      if (!a.pending && a.still()) { a.acc = 0; continue; } // a posed character with nothing playing costs nothing
      if (a.rate <= 1 || (this.frame + id) % 4 === 0) a.rate = this.rateOf(a); // the rate is chosen every 4th frame
      if (a.pending || a.rate <= 1 || (this.frame + id) % a.rate === 0) { a.update(a.acc); a.acc = 0; n++; }
    }
    this.stats = { characters: this.list.size, updated: n, ms: +(performance.now() - t0).toFixed(3) };
  }
  /** Evaluates characters changed since the last update without advancing time (paused renders, screenshots). */
  flush() { for (const a of this.list.values()) if (a.pending) a.update(0); }
}

function quatEuler(r) { const D = Math.PI / 180, cy = Math.cos(r[1] * D / 2), sy = Math.sin(r[1] * D / 2), cx = Math.cos(r[0] * D / 2), sx = Math.sin(r[0] * D / 2), cz = Math.cos(r[2] * D / 2), sz = Math.sin(r[2] * D / 2);
  const a = [0, sy, 0, cy], b = [sx, 0, 0, cx], c = [0, 0, sz, cz], ab = [0, 0, 0, 1], out = [0, 0, 0, 1]; qmul(a, 0, b, 0, ab, 0); qmul(ab, 0, c, 0, out, 0); return out; }
/** Rotation quaternion of a matrix (scale removed). */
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
