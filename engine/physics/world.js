import { AABBTree } from './tree.js';
import { contacts as narrow, overlaps } from './collide.js';
import { cast as gjkCast } from './gjk.js';
import { makeShape, massOf, worldProxy, rayProxy } from './shapes.js';
import { Body } from './body.js';
import { Joint, makeSoft } from './joints.js';
import { add, sub, scale, dot, cross, norm, len, basis, qrot, qmul, qof, qid, qintegrate, qconj, qslerp, m3v, m3q, m3rot, eulerOf, qeuler, qstep, m3qTo, m3rotTo } from './vec.js';

const ALL = 0xffffffff;
const RANK = { core: 0, poly: 0, plane: 1, tris: 1 };

export class Collider {
  constructor(world, o) {
    this.world = world; this.id = ++world.nextId;
    this._shape = o.shape || null; this.make = o.make || null;
    this.spec = o.spec || null;
    this.body = o.body || null;
    this.localP = o.localPosition || [0, 0, 0]; this.localQ = o.localRotation || qid();
    this.p = o.position || [0, 0, 0]; this.q = o.rotation || qid();
    this.layer = o.layer ?? 1; this.mask = o.mask ?? ALL;
    this.friction = o.friction ?? 0.6; this.restitution = o.restitution ?? 0; this.density = o.density ?? 1000;
    this.trigger = !!o.trigger;
    this._enabled = o.enabled !== false;
    this.name = o.name; this.surface = o.surface; this.walkable = o.walkable;
    this.entity = o.entity ?? null; this.record = o.record || null; this.userData = o.userData;
    this.onEnter = o.onEnter || null; this.onExit = o.onExit || null;
    this.boxOf = o.aabb || null;
    this.proxyId = -1; this.tree = null; this.fat = null;
    this.version = -1; this._proxy = null; this._mass = null;
    this.contacts = new Set();
    this.staticVersion = 0; this.proxyKind = null; this.terrain = false; this.character = null;
  }
  get shape() { if (!this._shape) { this._shape = this.make(); this.make = null; } return this._shape; }
  get type() { return this.spec?.type || this.shape.type; }
  get enabled() { return this._enabled; }
  set enabled(v) { this.world.setEnabled(this, !!v); }
  massProps() { return this._mass || (this._mass = massOf(this.shape)); }
  pose() {
    if (!this.body) return [this.p, this.q];
    return [add(this.body.p, qrot(this.body.q, this.localP)), qmul(this.body.q, this.localQ)];
  }
  proxy() {
    const v = this.body ? this.body.version : this.staticVersion || 0;
    if (this._proxy && this.version === v) return this._proxy;
    const [p, q] = this.pose();
    this.p = p; this.q = q;
    this._proxy = worldProxy(this.shape, p, q); this.version = v;
    return this._proxy;
  }
  aabb() { return !this._shape && this.boxOf && !this.body ? this.boxOf : this.proxy().aabb; }
  setPose(position, rotation) { this.p = position.slice(); if (rotation) this.q = qof(rotation); this.staticVersion = (this.staticVersion || 0) + 1; this.boxOf = null; this.world.refit(this); }
  remove() { this.world.removeCollider(this); }
}

class Contact {
  constructor(a, b, key) { this.a = a; this.b = b; this.key = key; this.points = []; this.trigger = a.trigger || b.trigger; this.inside = false; this.touching = false; this.snap = null; }
}

const byKey = (a, b) => a.key - b.key;
const JOINT_STATE = ['lambda', 'angLambda', 'lower', 'upper', 'motorL', 'springL', 'angL', 'dl', 'dLower', 'dUpper', 'dSpring'];

export class PhysicsWorld {
  constructor(o = {}) {
    this.gravity = o.gravity || [0, -9.81, 0];
    this.rate = o.rate || 60; this.substeps = o.substeps || 4; this.maxSteps = o.maxSteps || 4; this.budgetMs = o.budgetMs ?? 8; this.interval = 1 / 60;
    this.contactHertz = 30; this.contactDamping = 10; this.jointHertz = 60; this.jointDamping = 2;
    this.pushMax = 3; this.restitutionThreshold = 1; this.margin = 0.04; this.fatMargin = 0.1;
    this.sleepVelocity = 0.05; this.sleepTime = 0.5; this.maxSpeed = 400; this.maxSpin = 100;
    this.interpolate = true; this.ordered = false; this.ccdSlop = 0.005;
    this.static = new AABBTree(1024); this.dynamic = new AABBTree(64);
    this.colliders = new Set(); this.bodies = new Set(); this.joints = new Set(); this.characters = new Set();
    this.pairs = new Map(); this.fresh = new Set(); this.qc = null;
    this.visit = (o) => { if (o !== this.qc) this.pair(this.qc, o); };
    this.layers = { default: 1, character: 2 }; this.nextBit = 4;
    this.nextId = 0; this.acc = 0; this.alpha = 0; this.time = 0; this.steps = 0;
    this.listeners = []; this.staticListeners = [];
    this.stats = { steps: 0, frameSteps: 0, frameMs: 0, dropped: 0, ms: 0, broadMs: 0, narrowMs: 0, solveMs: 0, islandsMs: 0, bodies: 0, awake: 0, contacts: 0, points: 0, pairs: 0, colliders: 0, joints: 0 };
    this.list = []; this.dyn = []; this.kin = []; this.cts = []; this.jlist = []; this.slots = [null]; this.cpts = []; this.CF = null; this.CI = null; this.BV = null; this.BP = null; this.BM = null;
    this.anchor = new Body(this, { type: 'static' }); this.anchor.awake = false;
    this.ecs = null;
  }

  layer(name) {
    if (typeof name === 'number') return name;
    if (!(name in this.layers)) { if (this.nextBit === 0) throw new Error('physics: more than 32 layers'); this.layers[name] = this.nextBit; this.nextBit = (this.nextBit << 1) >>> 0; }
    return this.layers[name];
  }
  maskOf(m) { if (m === undefined || m === null) return ALL; if (typeof m === 'number') return m >>> 0; return [].concat(m).reduce((b, n) => (b | this.layer(n)) >>> 0, 0); }

  collider(spec, pose = {}) {
    const c = new Collider(this, { ...this.common(spec), shape: makeShape(spec), spec, position: (pose.position || [0, 0, 0]).slice(), rotation: qof(pose.rotation), entity: pose.entity });
    this.insert(c);
    return c;
  }
  common(spec) {
    const o = { friction: spec.friction, restitution: spec.restitution, density: spec.density, trigger: spec.trigger, name: spec.name, surface: spec.surface, walkable: spec.walkable, onEnter: spec.onEnter, onExit: spec.onExit, userData: spec.userData, enabled: spec.enabled };
    if (spec.layer !== undefined) o.layer = this.layer(spec.layer);
    if (spec.mask !== undefined) o.mask = this.maskOf(spec.mask);
    return o;
  }
  insert(c) {
    this.colliders.add(c);
    const box = c.aabb(), m = c.body ? this.fatMargin : 0;
    c.fat = [box[0] - m, box[1] - m, box[2] - m, box[3] + m, box[4] + m, box[5] + m];
    c.tree = c.body ? this.dynamic : this.static;
    c.proxyId = c.tree.create(c.fat, c);
    this.fresh.add(c);
    if (c.trigger || !c.body) this.wakeIn(c.fat);
    if (!c.body && !c.trigger) this.staticChanged(c.fat, c);
  }
  removeCollider(c) {
    if (!this.colliders.delete(c)) return;
    c.tree.destroy(c.proxyId); c.proxyId = -1; this.fresh.delete(c);
    this.dropAll(c);
    if (c.body) { c.body.colliders = c.body.colliders.filter((x) => x !== c); c.body.updateMass(); c.body.wake(); }
    else { this.wakeIn(c.fat); if (!c.trigger) this.staticChanged(c.fat, c); }
  }
  setEnabled(c, v) {
    if (c._enabled === v) return;
    c._enabled = v;
    if (!v) this.dropAll(c); else this.fresh.add(c);
    if (c.body) c.body.wake(); else { this.wakeIn(c.fat); if (!c.trigger) this.staticChanged(c.fat, c); }
  }
  refit(c) {
    if (c.proxyId < 0) return;
    this.dropAll(c);
    this.wakeIn(c.fat);
    if (!c.body && !c.trigger) this.staticChanged(c.fat, c);
    const box = c.aabb();
    c.fat = box.slice(); c.tree.move(c.proxyId, c.fat); this.fresh.add(c);
    this.wakeIn(c.fat);
    if (!c.body && !c.trigger) this.staticChanged(c.fat, c);
  }
  staticChanged(box, c) { for (let i = 0; i < this.staticListeners.length; i++) this.staticListeners[i](box, c); }
  dropPair(ct) { this.endPair(ct); this.pairs.delete(ct.key); ct.a.contacts.delete(ct); ct.b.contacts.delete(ct); }
  dropAll(c) { for (const ct of [...c.contacts]) this.dropPair(ct); }
  wakeIn(box) { if (!box) return; this.dynamic.query(box, (o) => { if (o.body && o.body.dynamic) o.body.wake(); }); }

  body(o = {}) {
    const b = new Body(this, o);
    b.version = 0;
    for (const s of o.shapes || []) this.attach(b, s);
    b.updateMass();
    this.bodies.add(b); this.list = [];
    return b;
  }
  attach(b, spec) {
    const c = new Collider(this, { ...this.common(spec), shape: spec.shape || makeShape(spec), spec, body: b, localPosition: (spec.position || [0, 0, 0]).slice(), localRotation: qof(spec.rotation), entity: b.entity });
    b.colliders.push(c);
    this.insert(c);
    if (this.bodies.has(b)) { b.updateMass(); b.wake(); }
    return c;
  }
  removeBody(b) {
    if (!this.bodies.delete(b)) return;
    this.list = [];
    for (const c of b.colliders.slice()) {
      for (const ct of [...c.contacts]) { const o = ct.a === c ? ct.b.body : ct.a.body; if (o && o !== b) o.wake(); this.dropPair(ct); }
      this.colliders.delete(c); c.tree.destroy(c.proxyId); c.proxyId = -1; this.fresh.delete(c);
    }
    for (const j of [...this.joints]) if (j.a === b || j.b === b) this.removeJoint(j);
    if (b.group) for (const o of b.group) if (o !== b) o.wake();
  }
  moved(b) { b.version++; }
  readd(b) {
    if (this.bodies.has(b)) return true;
    this.bodies.add(b); this.list = [];
    for (const c of b.colliders) if (!this.colliders.has(c)) this.insert(c);
    return true;
  }

  joint(type, opts) {
    for (const bb of [opts.a, opts.b]) if (bb) { bb.syncCenter(); bb.wake(); }
    const j = new Joint(this, type, opts);
    this.joints.add(j);
    if (!j.collide) for (const c of opts.a.colliders) for (const ct of [...c.contacts]) if (this.jointed(ct.a.body, ct.b.body)) this.dropPair(ct);
    return j;
  }
  removeJoint(j) { if (this.joints.delete(j)) { for (const b of [j.a, j.b]) if (b) { b.wake(); this.touch(b); } } }
  touch(b) { for (const c of b.colliders) this.fresh.add(c); }
  jointed(a, b) { if (!a || !b) return false; for (const j of this.joints) if (!j.collide && ((j.a === a && j.b === b) || (j.a === b && j.b === a))) return true; return false; }

  onTrigger(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((f) => f !== fn); }; }
  endPair(ct) { if (ct.trigger && ct.inside) { ct.inside = false; this.fire('exit', ct); } }
  fire(type, ct) {
    const T = ct.a.trigger ? ct.a : ct.b, O = T === ct.a ? ct.b : ct.a;
    const ev = { type, trigger: T, other: O };
    try { (type === 'enter' ? T.onEnter : T.onExit)?.(O, T); for (const f of this.listeners) f(ev); } catch (err) { console.error(err); }
  }

  update(dt) {
    if (!this.bodies.size) return 0;
    const h = 1 / this.rate, t0 = performance.now(), st = this.stats;
    this.acc += dt;
    this.interval += (Math.min(dt, 0.1) - this.interval) * 0.1;
    const budget = Math.max(this.budgetMs, this.interval * 500);
    let n = 0;
    while (this.acc >= h - 1e-9 && n < this.maxSteps) {
      this.step(h); this.acc -= h; n++;
      const spent = performance.now() - t0;
      if (spent + spent / n > budget) break;
    }
    if (this.acc > h) { st.dropped += this.acc - h; this.acc = h; }
    if (this.acc < 0) this.acc = 0;
    st.frameSteps = n; st.frameMs = performance.now() - t0;
    this.alpha = this.interpolate ? this.acc / h : 1;
    this.syncEntities();
    return n;
  }

  tick(h) {
    const t0 = performance.now();
    this.step(h);
    const st = this.stats; st.frameSteps = (st.frameSteps || 0) + 1; st.frameMs = (st.frameMs || 0) + performance.now() - t0;
  }
  follow(alpha) {
    this.alpha = this.interpolate ? Math.max(0, Math.min(1, alpha)) : 1;
    this.syncEntities();
  }
  step(h) {
    const t0 = performance.now();
    this.steps++; this.time += h;
    const bodies = this.list.length === this.bodies.size ? this.list : (this.list = [...this.bodies]);
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i], pp = b.prevP, pq = b.prevQ, p = b.p, q = b.q;
      pp[0] = p[0]; pp[1] = p[1]; pp[2] = p[2]; pq[0] = q[0]; pq[1] = q[1]; pq[2] = q[2]; pq[3] = q[3];
      if (b.type !== 'kinematic') continue;
      if (b.follow && b.entity != null && this.ecs) {
        const t = this.ecs.get(b.entity, 'transform');
        if (t) { const tq = qof(t.rotation); if (len(sub(t.position, b.p)) > 1e-7 || Math.abs(dot4(tq, b.q)) < 1 - 1e-10) b.target = { p: t.position.slice(), q: tq }; }
      }
      if (b.target) {
        const tc = add(b.target.p, qrot(b.target.q, b.localCenter));
        b.v = scale(sub(tc, b.c), 1 / h);
        let dq = qmul(b.target.q, qconj(b.q)); if (dq[3] < 0) dq = dq.map((x) => -x);
        const s = Math.hypot(dq[0], dq[1], dq[2]), ang = 2 * Math.atan2(s, dq[3]);
        b.w = s > 1e-12 ? [(dq[0] / s) * ang / h, (dq[1] / s) * ang / h, (dq[2] / s) * ang / h] : [0, 0, 0];
        b.awake = true; b.kinTarget = b.target; b.target = null;
      } else if (b.kinTarget) { b.v = [0, 0, 0]; b.w = [0, 0, 0]; b.kinTarget = null; }
      b.moving = len(b.v) > 1e-6 || len(b.w) > 1e-6;
    }
    for (const b of bodies) {
      if (!b.awake && !b.moving) continue;
      for (const c of b.colliders) {
        const box = c.proxy().aabb, f = c.fat;
        if (box[0] < f[0] || box[1] < f[1] || box[2] < f[2] || box[3] > f[3] || box[4] > f[4] || box[5] > f[5]) {
          const m = this.fatMargin, e = [Math.abs(b.v[0]) * h, Math.abs(b.v[1]) * h, Math.abs(b.v[2]) * h];
          c.fat = [box[0] - m - e[0], box[1] - m - e[1], box[2] - m - e[2], box[3] + m + e[0], box[4] + m + e[1], box[5] + m + e[2]];
          this.dynamic.move(c.proxyId, c.fat);
          this.fresh.add(c);
        }
      }
    }
    for (const c of this.fresh) {
      if (c.proxyId < 0 || !c._enabled) continue;
      this.qc = c;
      if (c.body) this.static.query(c.fat, this.visit);
      this.dynamic.query(c.fat, this.visit);
    }
    this.fresh.clear(); this.qc = null;
    let points = 0;
    const t1 = performance.now();
    for (const ct of this.pairs.values()) {
      const A = ct.a, B = ct.b, ba = A.body, bb = B.body;
      if (!A._enabled || !B._enabled || !boxOverlap(A.fat, B.fat)) { this.dropPair(ct); continue; }
      const live = (ba && (ba.awake || ba.moving)) || (bb && (bb.awake || bb.moving));
      if (!live) continue;
      if (ct.trigger) {
        const inside = overlaps(A.proxy(), B.proxy());
        if (inside !== ct.inside) { ct.inside = inside; this.fire(inside ? 'enter' : 'exit', ct); }
        continue;
      }
      if (ct.snap) { if (still(ba, ct.snap, 0) && still(bb, ct.snap, 7)) { points += ct.points.length; continue; } }
      else ct.snap = new Float64Array(14);
      snap(ba, ct.snap, 0); snap(bb, ct.snap, 7);
      const old = ct.points, cs = narrow(A.proxy(), B.proxy(), this.margin), pts = [];
      let touching = false;
      for (let k = 0; k < cs.length; k++) {
        const c = cs[k], pa = c.pA, pb = c.pB, n = c.n;
        const p = { mid: [(pa[0] + pb[0]) * 0.5, (pa[1] + pb[1]) * 0.5, (pa[2] + pb[2]) * 0.5], n, sep: c.sep, ni: 0, t1i: 0, t2i: 0 };
        let best = null, bd = 0.05 * 0.05;
        for (let m = 0; m < old.length; m++) { const o = old[m], dd = dist2(o.mid, p.mid); if (dd < bd && dot(o.n, n) > 0.9) { bd = dd; best = o; } }
        if (best) { p.ni = best.ni; p.t1i = best.t1i; p.t2i = best.t2i; }
        if (c.sep < 0.01) touching = true;
        pts.push(p);
      }
      ct.points = pts;
      points += pts.length;
      ct.touching = touching;
      if (touching && ba && bb) {
        const aLive = ba.awake && (ba.dynamic || ba.moving), bLive = bb.awake && (bb.dynamic || bb.moving);
        if (aLive && !bb.awake && bb.dynamic) bb.wake();
        if (bLive && !ba.awake && ba.dynamic) ba.wake();
      }
    }
    const t2 = performance.now();
    const dyn = this.dyn, kin = this.kin, cts = this.cts, joints = this.jlist;
    dyn.length = kin.length = cts.length = joints.length = 0;
    for (let i = 0; i < bodies.length; i++) { const b = bodies[i]; if (b.dynamic) { if (b.awake) dyn.push(b); } else if (b.moving && b.type === 'kinematic') kin.push(b); }
    for (const ct of this.pairs.values()) {
      if (ct.trigger || !ct.points.length) continue;
      const ba = ct.a.body, bb = ct.b.body;
      if ((ba && ba.dynamic && ba.awake) || (bb && bb.dynamic && bb.awake)) cts.push(ct);
    }
    if (this.ordered) cts.sort(byKey);
    for (const j of this.joints) if ((j.a.dynamic && j.a.awake) || (j.b && j.b.dynamic && j.b.awake)) joints.push(j);
    const sh = h / this.substeps;
    for (const b of dyn) b.syncCenter();
    const soft = makeSoft(this.contactHertz, this.contactDamping, sh), hard = makeSoft(2 * this.contactHertz, this.contactDamping, sh);
    const nc = this.prepareContacts(cts, soft, hard, sh), J = joints.length > 0;
    for (const j of joints) j.prepare(sh);
    for (let s = 0; s < this.substeps; s++) {
      this.integrateVelocities(dyn, sh);
      if (J) for (const j of joints) j.warmStart();
      this.load(true);
      this.warmStart(nc);
      if (J) { this.store(); for (const j of joints) j.solve(true); this.load(false); }
      this.solveContacts(nc, sh, true);
      this.store();
      this.integratePositions(dyn, sh); this.integratePositions(kin, sh);
      if (J) for (const j of joints) j.solve(false);
      this.load(true);
      this.solveContacts(nc, sh, false);
      this.store();
    }
    this.load(false);
    this.restitution(nc);
    this.store();
    const CF = this.CF, pts = this.cpts;
    for (let i = 0, o = 0; i < nc; i++, o += CS) { const p = pts[i]; p.ni = CF[o + 33]; p.t1i = CF[o + 34]; p.t2i = CF[o + 35]; }
    for (const b of dyn) { b.syncOrigin(); b.force[0] = b.force[1] = b.force[2] = 0; b.torque[0] = b.torque[1] = b.torque[2] = 0; b.version++; }
    this.continuous(dyn);
    for (const b of kin) {
      if (b.kinTarget) { b.p = b.kinTarget.p.slice(); b.q = b.kinTarget.q.slice(); b.syncCenter(); } else b.syncOrigin();
      b.version++;
    }
    const t3 = performance.now();
    this.sleepIslands(dyn, cts, joints, h);
    const t4 = performance.now(), st = this.stats;
    st.steps = this.steps; st.ms = t4 - t0; st.broadMs = t1 - t0; st.narrowMs = t2 - t1; st.solveMs = t3 - t2; st.islandsMs = t4 - t3;
    st.bodies = this.bodies.size; st.awake = dyn.length; st.contacts = cts.length; st.points = points; st.pairs = this.pairs.size; st.colliders = this.colliders.size; st.joints = this.joints.size;
  }
  pair(c, o) {
    if (!o._enabled || (c.body && o.body === c.body)) return;
    if (!(c.layer & o.mask) || !(o.layer & c.mask)) return;
    if (c.trigger && o.trigger) return;
    if (!c.body && !o.body) return;
    if (!c.trigger && !o.trigger && !c.body?.dynamic && !o.body?.dynamic) return;
    let a = c, b = o;
    const ra = RANK[c.proxyKind || (c.proxyKind = kindOf(c))], rb = RANK[o.proxyKind || (o.proxyKind = kindOf(o))];
    if (ra === 1 && rb === 1) return;
    if (ra > rb || (ra === rb && c.id > o.id)) { a = o; b = c; }
    const key = a.id * 4194304 + b.id;
    if (this.pairs.has(key)) return;
    if (!boxOverlap(a.fat, b.fat)) return;
    if (this.jointed(a.body, b.body)) return;
    const ct = new Contact(a, b, key);
    this.pairs.set(key, ct); a.contacts.add(ct); b.contacts.add(ct);
  }

  saveState() {
    const cp = (v) => (Array.isArray(v) ? v.slice() : v && typeof v === 'object' && v.p ? { p: v.p.slice(), q: v.q.slice() } : v);
    const bodies = [], joints = [], chars = [], pairs = [], fats = [];
    for (const b of this.bodies) bodies.push([b, b.p.slice(), b.q.slice(), b.v.slice(), b.w.slice(), b.c.slice(), b.prevP.slice(), b.prevQ.slice(), b.force.slice(), b.torque.slice(), b.awake, b.sleepTime, b.group ? b.group.slice() : null, b.moving, cp(b.target), cp(b.kinTarget)]);
    for (const j of this.joints) { const o = { j }; for (const k of JOINT_STATE) if (j[k] !== undefined) o[k] = cp(j[k]); joints.push(o); }
    for (const c of this.characters) chars.push([c, c.position.slice(), c.velocity.slice(), c.grounded, c.groundNormal.slice(), c.groundCollider, c.groundPoint ? c.groundPoint.slice() : null, c.ceiling, c.stepped, c._enabled]);
    for (const ct of this.pairs.values()) pairs.push([ct.key, ct.a, ct.b, ct.points.map((p) => ({ mid: p.mid.slice(), n: p.n.slice(), sep: p.sep, ni: p.ni, t1i: p.t1i, t2i: p.t2i })), ct.touching, ct.inside, ct.snap ? Array.from(ct.snap) : null]);
    for (const c of this.colliders) if (c.body && c.fat) fats.push([c, c.fat.slice()]);
    return { bodies, joints, chars, pairs, fats, acc: this.acc, alpha: this.alpha, time: this.time, steps: this.steps, gravity: this.gravity.slice() };
  }
  loadState(s) {
    const cp = (v) => (Array.isArray(v) ? v.slice() : v && typeof v === 'object' && v.p ? { p: v.p.slice(), q: v.q.slice() } : v);
    const keep = new Set(s.bodies.map((r) => r[0])), missing = [];
    const ck = new Set(s.chars.map((r) => r[0]));
    for (const c of [...this.characters]) if (!ck.has(c)) c.remove();
    for (const b of [...this.bodies]) if (!keep.has(b)) this.removeBody(b);
    for (const r of s.bodies) {
      const b = r[0];
      if (!this.bodies.has(b)) { if (!this.readd || !this.readd(b)) { missing.push(b); continue; } }
      b.p = r[1].slice(); b.q = r[2].slice(); b.v = r[3].slice(); b.w = r[4].slice(); b.c = r[5].slice(); b.prevP = r[6].slice(); b.prevQ = r[7].slice();
      b.force = r[8].slice(); b.torque = r[9].slice(); b.awake = r[10]; b.sleepTime = r[11]; b.group = r[12] ? r[12].slice() : null; b.moving = r[13]; b.target = cp(r[14]); b.kinTarget = cp(r[15]);
      b.syncCenter(); b.c = r[5].slice(); b.version++;
    }
    const order = new Set(s.bodies.map((r) => r[0]).filter((b) => this.bodies.has(b)));
    for (const b of this.bodies) order.add(b);
    this.bodies = order; this.list = [];
    const jk = new Set(s.joints.map((o) => o.j));
    for (const j of [...this.joints]) if (!jk.has(j)) this.joints.delete(j);
    for (const o of s.joints) { if (this.bodies.has(o.j.a) && (!o.j.b || this.bodies.has(o.j.b))) this.joints.add(o.j); for (const k of JOINT_STATE) if (o[k] !== undefined) o.j[k] = cp(o[k]); }
    for (const r of s.chars) {
      const c = r[0];
      if (!this.characters.has(c)) continue;
      c.position = r[1].slice(); c.velocity = r[2].slice(); c.grounded = r[3]; c.groundNormal = r[4].slice(); c.groundCollider = r[5]; c.groundPoint = r[6] ? r[6].slice() : null; c.ceiling = r[7]; c.stepped = r[8];
      if (c._enabled !== r[9]) c.enabled = r[9];
    }
    for (const [c, fat] of s.fats) if (this.colliders.has(c) && c.proxyId >= 0) { c.fat = fat.slice(); this.dynamic.move(c.proxyId, c.fat); }
    const old = this.pairs;
    this.pairs = new Map();
    for (const [key, a, b, points, touching, inside, snapArr] of s.pairs) {
      if (!this.colliders.has(a) || !this.colliders.has(b)) continue;
      let ct = old.get(key);
      if (ct) old.delete(key); else ct = new Contact(a, b, key);
      ct.points = points.map((p) => ({ mid: p.mid.slice(), n: p.n.slice(), sep: p.sep, ni: p.ni, t1i: p.t1i, t2i: p.t2i })); ct.touching = touching; ct.inside = inside; ct.snap = snapArr ? Float64Array.from(snapArr) : null;
      this.pairs.set(key, ct); a.contacts.add(ct); b.contacts.add(ct);
    }
    for (const ct of old.values()) { ct.a.contacts.delete(ct); ct.b.contacts.delete(ct); }
    this.fresh.clear();
    this.acc = s.acc; this.alpha = s.alpha; this.time = s.time; this.steps = s.steps; this.gravity = s.gravity.slice();
    this.syncEntities();
    return missing;
  }
  hashState() {
    let h = 2166136261 >>> 0;
    const f = new Float64Array(1), u = new Uint32Array(f.buffer);
    const mix = (x) => { f[0] = x; h = Math.imul(h ^ u[0], 16777619) >>> 0; h = Math.imul(h ^ u[1], 16777619) >>> 0; };
    for (const b of this.bodies) { for (let k = 0; k < 3; k++) { mix(b.p[k]); mix(b.v[k]); mix(b.w[k]); } for (let k = 0; k < 4; k++) mix(b.q[k]); }
    return h.toString(16).padStart(8, '0');
  }

  slot(b) {
    if (b.slotStep === this.steps) return b.slot;
    const k = this.slots.length; this.slots.push(b); b.slot = k; b.slotStep = this.steps;
    return k;
  }
  load(all) {
    const L = this.slots, V = this.BV, P = this.BP, M = this.BM;
    for (let k = 1; k < L.length; k++) {
      const b = L[k], v = b.v, w = b.w, o = k * 6;
      V[o] = v[0]; V[o + 1] = v[1]; V[o + 2] = v[2]; V[o + 3] = w[0]; V[o + 4] = w[1]; V[o + 5] = w[2];
      if (!all) continue;
      const c = b.c, R = b.R, I = b.invIw, q = k * 12, m = k * 10;
      P[q] = c[0]; P[q + 1] = c[1]; P[q + 2] = c[2];
      for (let i = 0; i < 9; i++) { P[q + 3 + i] = R[i]; M[m + 1 + i] = I[i]; }
      M[m] = b.invMass;
    }
  }
  store() {
    const L = this.slots, V = this.BV;
    for (let k = 1; k < L.length; k++) {
      const b = L[k];
      if (!b.dynamic) continue;
      const v = b.v, w = b.w, o = k * 6;
      v[0] = V[o]; v[1] = V[o + 1]; v[2] = V[o + 2]; w[0] = V[o + 3]; w[1] = V[o + 4]; w[2] = V[o + 5];
    }
  }
  prepareContacts(cts, soft, hard, h) {
    const L = this.slots; L.length = 1;
    let n = 0;
    for (let i = 0; i < cts.length; i++) n += cts[i].points.length;
    if (!this.CF || this.CF.length < n * CS) { this.CF = new Float64Array(Math.max(256, n * 2) * CS); this.CI = new Int32Array(Math.max(256, n * 2) * 2); }
    const CF = this.CF, CI = this.CI, pts = this.cpts; pts.length = n;
    n = 0;
    for (let i = 0; i < cts.length; i++) {
      const ct = cts[i], A = ct.a.body || this.anchor, B = ct.b.body || this.anchor;
      if (A !== this.anchor) m3qTo(A.R, A.q); if (B !== this.anchor) m3qTo(B.R, B.q);
      const sa = A === this.anchor ? 0 : this.slot(A), sb = B === this.anchor ? 0 : this.slot(B);
      const friction = Math.sqrt(ct.a.friction * ct.b.friction), rest = Math.max(ct.a.restitution, ct.b.restitution);
      const sf = !A.dynamic || !B.dynamic ? hard : soft;
      const maxN = Math.min(A.maxPush ?? Infinity, B.maxPush ?? Infinity) * h;
      const qa = A.q, qb = B.q, IA = A.invIw, IB = B.invIw, mAB = A.invMass + B.invMass;
      for (const p of ct.points) {
        const o = n * CS;
        const mid = p.mid, nn = p.n, nx = nn[0], ny = nn[1], nz = nn[2];
        const rax = mid[0] - A.c[0], ray = mid[1] - A.c[1], raz = mid[2] - A.c[2], rbx = mid[0] - B.c[0], rby = mid[1] - B.c[1], rbz = mid[2] - B.c[2];
        let tx, ty, tz;
        if (Math.abs(nx) > 0.57735) { tx = ny; ty = -nx; tz = 0; } else { tx = 0; ty = nz; tz = -ny; }
        const tl = 1 / Math.sqrt(tx * tx + ty * ty + tz * tz); tx *= tl; ty *= tl; tz *= tl;
        const ux = ny * tz - nz * ty, uy = nz * tx - nx * tz, uz = nx * ty - ny * tx;
        CF[o] = nx; CF[o + 1] = ny; CF[o + 2] = nz; CF[o + 3] = tx; CF[o + 4] = ty; CF[o + 5] = tz; CF[o + 6] = ux; CF[o + 7] = uy; CF[o + 8] = uz;
        CF[o + 9] = rax; CF[o + 10] = ray; CF[o + 11] = raz; CF[o + 12] = rbx; CF[o + 13] = rby; CF[o + 14] = rbz;
        invRot(qa, rax, ray, raz, CF, o + 15); invRot(qb, rbx, rby, rbz, CF, o + 18);
        CF[o + 21] = effMass(mAB, IA, IB, rax, ray, raz, rbx, rby, rbz, nx, ny, nz);
        CF[o + 22] = effMass(mAB, IA, IB, rax, ray, raz, rbx, rby, rbz, tx, ty, tz);
        CF[o + 23] = effMass(mAB, IA, IB, rax, ray, raz, rbx, rby, rbz, ux, uy, uz);
        CF[o + 24] = p.sep; CF[o + 26] = 0; CF[o + 27] = maxN;
        CF[o + 28] = friction; CF[o + 29] = rest; CF[o + 30] = sf.biasRate; CF[o + 31] = sf.massScale; CF[o + 32] = sf.impulseScale;
        CF[o + 33] = p.ni; CF[o + 34] = p.t1i; CF[o + 35] = p.t2i;
        const va = A.v, wa = A.w, vb = B.v, wb = B.w;
        CF[o + 25] = (vb[0] + wb[1] * rbz - wb[2] * rby - va[0] - wa[1] * raz + wa[2] * ray) * nx + (vb[1] + wb[2] * rbx - wb[0] * rbz - va[1] - wa[2] * rax + wa[0] * raz) * ny + (vb[2] + wb[0] * rby - wb[1] * rbx - va[2] - wa[0] * ray + wa[1] * rax) * nz;
        CI[n * 2] = sa; CI[n * 2 + 1] = sb; pts[n] = p;
        n++;
      }
    }
    const k = L.length;
    if (!this.BV || this.BV.length < k * 6) { this.BV = new Float64Array(k * 12); this.BP = new Float64Array(k * 24); this.BM = new Float64Array(k * 20); }
    return n;
  }
  warmStart(n) {
    const CF = this.CF, CI = this.CI, V = this.BV, M = this.BM;
    for (let i = 0, o = 0; i < n; i++, o += CS) {
      const ni = CF[o + 33], a = CF[o + 34], b = CF[o + 35];
      const jx = CF[o] * ni + CF[o + 3] * a + CF[o + 6] * b, jy = CF[o + 1] * ni + CF[o + 4] * a + CF[o + 7] * b, jz = CF[o + 2] * ni + CF[o + 5] * a + CF[o + 8] * b;
      kick(V, M, CI[i * 2], jx, jy, jz, CF[o + 9], CF[o + 10], CF[o + 11], -1); kick(V, M, CI[i * 2 + 1], jx, jy, jz, CF[o + 12], CF[o + 13], CF[o + 14], 1);
    }
  }
  solveContacts(n, h, useBias) {
    const inv = 1 / h, maxPush = this.pushMax, CF = this.CF, CI = this.CI, V = this.BV, P = this.BP, M = this.BM;
    for (let i = 0, o = 0; i < n; i++, o += CS) {
      const ka = CI[i * 2], kb = CI[i * 2 + 1], pa = ka * 12, pb = kb * 12, va = ka * 6, vb = kb * 6;
      const lax = CF[o + 15], lay = CF[o + 16], laz = CF[o + 17], lbx = CF[o + 18], lby = CF[o + 19], lbz = CF[o + 20];
      const nx = CF[o], ny = CF[o + 1], nz = CF[o + 2];
      let sep = CF[o + 24];
      if (ka) sep -= (P[pa] + P[pa + 3] * lax + P[pa + 4] * lay + P[pa + 5] * laz) * nx + (P[pa + 1] + P[pa + 6] * lax + P[pa + 7] * lay + P[pa + 8] * laz) * ny + (P[pa + 2] + P[pa + 9] * lax + P[pa + 10] * lay + P[pa + 11] * laz) * nz;
      else sep -= lax * nx + lay * ny + laz * nz;
      if (kb) sep += (P[pb] + P[pb + 3] * lbx + P[pb + 4] * lby + P[pb + 5] * lbz) * nx + (P[pb + 1] + P[pb + 6] * lbx + P[pb + 7] * lby + P[pb + 8] * lbz) * ny + (P[pb + 2] + P[pb + 9] * lbx + P[pb + 10] * lby + P[pb + 11] * lbz) * nz;
      else sep += lbx * nx + lby * ny + lbz * nz;
      let bias = 0, ms = 1, is = 0;
      if (sep > 0) bias = sep * inv;
      else if (useBias) { bias = Math.max(CF[o + 30] * sep, -maxPush); ms = CF[o + 31]; is = CF[o + 32]; }
      const rax = CF[o + 9], ray = CF[o + 10], raz = CF[o + 11], rbx = CF[o + 12], rby = CF[o + 13], rbz = CF[o + 14];
      let dx = V[vb] + V[vb + 4] * rbz - V[vb + 5] * rby - V[va] - V[va + 4] * raz + V[va + 5] * ray;
      let dy = V[vb + 1] + V[vb + 5] * rbx - V[vb + 3] * rbz - V[va + 1] - V[va + 5] * rax + V[va + 3] * raz;
      let dz = V[vb + 2] + V[vb + 3] * rby - V[vb + 4] * rbx - V[va + 2] - V[va + 3] * ray + V[va + 4] * rax;
      const vn = dx * nx + dy * ny + dz * nz, old = CF[o + 33];
      let imp = -CF[o + 21] * ms * (vn + bias) - is * old;
      const ni = Math.min(Math.max(old + imp, 0), CF[o + 27]); imp = ni - old; CF[o + 33] = ni; if (imp > CF[o + 26]) CF[o + 26] = imp;
      if (imp !== 0) { kick(V, M, ka, nx * imp, ny * imp, nz * imp, rax, ray, raz, -1); kick(V, M, kb, nx * imp, ny * imp, nz * imp, rbx, rby, rbz, 1); }
      dx = V[vb] + V[vb + 4] * rbz - V[vb + 5] * rby - V[va] - V[va + 4] * raz + V[va + 5] * ray;
      dy = V[vb + 1] + V[vb + 5] * rbx - V[vb + 3] * rbz - V[va + 1] - V[va + 5] * rax + V[va + 3] * raz;
      dz = V[vb + 2] + V[vb + 3] * rby - V[vb + 4] * rbx - V[va + 2] - V[va + 3] * ray + V[va + 4] * rax;
      const ax = CF[o + 3], ay = CF[o + 4], az = CF[o + 5], bx = CF[o + 6], by = CF[o + 7], bz = CF[o + 8];
      const t1 = CF[o + 34], t2 = CF[o + 35], maxF = CF[o + 28] * ni;
      let f1 = t1 - CF[o + 22] * (dx * ax + dy * ay + dz * az), f2 = t2 - CF[o + 23] * (dx * bx + dy * by + dz * bz);
      const fl = Math.sqrt(f1 * f1 + f2 * f2);
      if (fl > maxF) { const k = fl > 0 ? maxF / fl : 0; f1 *= k; f2 *= k; }
      const d1 = f1 - t1, d2 = f2 - t2; CF[o + 34] = f1; CF[o + 35] = f2;
      if (d1 !== 0 || d2 !== 0) {
        const jx = ax * d1 + bx * d2, jy = ay * d1 + by * d2, jz = az * d1 + bz * d2;
        kick(V, M, ka, jx, jy, jz, rax, ray, raz, -1); kick(V, M, kb, jx, jy, jz, rbx, rby, rbz, 1);
      }
    }
  }
  restitution(n) {
    const th = this.restitutionThreshold, CF = this.CF, CI = this.CI, V = this.BV, M = this.BM;
    for (let i = 0, o = 0; i < n; i++, o += CS) {
      const rel = CF[o + 25];
      if (CF[o + 29] === 0 || rel > -th || CF[o + 26] === 0) continue;
      const ka = CI[i * 2], kb = CI[i * 2 + 1], va = ka * 6, vb = kb * 6, nx = CF[o], ny = CF[o + 1], nz = CF[o + 2];
      const rax = CF[o + 9], ray = CF[o + 10], raz = CF[o + 11], rbx = CF[o + 12], rby = CF[o + 13], rbz = CF[o + 14];
      const vn = (V[vb] + V[vb + 4] * rbz - V[vb + 5] * rby - V[va] - V[va + 4] * raz + V[va + 5] * ray) * nx + (V[vb + 1] + V[vb + 5] * rbx - V[vb + 3] * rbz - V[va + 1] - V[va + 5] * rax + V[va + 3] * raz) * ny + (V[vb + 2] + V[vb + 3] * rby - V[vb + 4] * rbx - V[va + 2] - V[va + 3] * ray + V[va + 4] * rax) * nz;
      let imp = -CF[o + 21] * (vn + CF[o + 29] * rel);
      const old = CF[o + 33], ni = Math.min(Math.max(old + imp, 0), CF[o + 27]); imp = ni - old; CF[o + 33] = ni;
      if (imp !== 0) { kick(V, M, ka, nx * imp, ny * imp, nz * imp, rax, ray, raz, -1); kick(V, M, kb, nx * imp, ny * imp, nz * imp, rbx, rby, rbz, 1); }
    }
  }
  integrateVelocities(dyn, h) {
    const g = this.gravity, ms = this.maxSpeed, mw = this.maxSpin;
    for (const b of dyn) {
      const gs = b.gravityScale, im = b.invMass;
      b.v[0] += h * (g[0] * gs + b.force[0] * im); b.v[1] += h * (g[1] * gs + b.force[1] * im); b.v[2] += h * (g[2] * gs + b.force[2] * im);
      const T = b.torque, I = b.invIw;
      if (T[0] || T[1] || T[2]) { b.w[0] += h * (I[0] * T[0] + I[1] * T[1] + I[2] * T[2]); b.w[1] += h * (I[3] * T[0] + I[4] * T[1] + I[5] * T[2]); b.w[2] += h * (I[6] * T[0] + I[7] * T[1] + I[8] * T[2]); }
      const ld = 1 / (1 + h * b.linearDamping), ad = 1 / (1 + h * b.angularDamping);
      for (let k = 0; k < 3; k++) { b.v[k] *= ld; b.w[k] *= ad; }
      const sv = len(b.v); if (sv > ms) { const k = ms / sv; b.v[0] *= k; b.v[1] *= k; b.v[2] *= k; }
      const sw = len(b.w); if (sw > mw) { const k = mw / sw; b.w[0] *= k; b.w[1] *= k; b.w[2] *= k; }
    }
  }
  continuous(dyn) {
    const st = this.stats;
    st.ccdBodies = 0; st.ccdHits = 0; st.ccdMs = 0;
    let t0 = 0;
    for (const b of dyn) {
      if (!b.ccd) continue;
      if (!t0) t0 = performance.now();
      st.ccdBodies++; b.ccdHit = null;
      const d = sub(b.p, b.prevP), dist = len(d);
      let size = Infinity;
      for (const c of b.colliders) { if (c.trigger) continue; const a = c.proxy().aabb; size = Math.min(size, a[3] - a[0], a[4] - a[1], a[5] - a[2]); }
      if (!Number.isFinite(size) || dist < size * 0.25) continue;
      let best = 1, hit = null;
      for (const c of b.colliders) {
        if (c.trigger) continue;
        const P = worldProxy(c.shape, add(b.prevP, qrot(b.prevQ, c.localP)), qmul(b.prevQ, c.localQ));
        const r = this.castProxy(P, d, { exclude: [b], filter: (o) => (o.layer & c.mask) !== 0 && (c.layer & o.mask) !== 0 && !(o.body && o.body.ccd && o.body.dynamic) && !o.character, target: this.ccdSlop });
        if (r && !r.initial && r.fraction < best) { best = r.fraction; hit = r; }
      }
      if (!hit) continue;
      st.ccdHits++;
      b.p = add(b.prevP, scale(d, best)); b.q = qslerp(b.prevQ, b.q, best);
      b.syncCenter(); b.version++;
      b.ccdHit = hit;
    }
    if (t0) st.ccdMs = performance.now() - t0;
  }
  integratePositions(list, h) {
    for (const b of list) {
      const c = b.c, v = b.v, w = b.w;
      c[0] += v[0] * h; c[1] += v[1] * h; c[2] += v[2] * h;
      if (w[0] || w[1] || w[2]) { qstep(b.q, w, h); b.R = m3qTo(b.R || [], b.q); if (b.dynamic) m3rotTo(b.invIw, b.R, b.invI); }
    }
  }
  sleepIslands(dyn, cts, joints, h) {
    const n = dyn.length;
    if (!n) return;
    if (!this.parent || this.parent.length < n) { this.parent = new Int32Array(n * 2); this.isl = new Int32Array(n * 2); }
    const parent = this.parent, isl = this.isl;
    for (let i = 0; i < n; i++) { parent[i] = i; dyn[i].island = i; dyn[i].islandStep = this.steps; dyn[i].forced = false; }
    const at = (b) => (b && b.dynamic && b.islandStep === this.steps ? b.island : -1);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const join = (a, b) => { const ia = at(a), ib = at(b); if (ia < 0 || ib < 0) return; const ra = find(ia), rb = find(ib); if (ra !== rb) parent[ra] = rb; };
    for (let i = 0; i < cts.length; i++) {
      const ct = cts[i];
      if (!ct.touching) continue;
      const a = ct.a.body, b = ct.b.body;
      if (a && b) {
        join(a, b);
        if (a.type === 'kinematic' && a.moving && at(b) >= 0) b.forced = true;
        if (b.type === 'kinematic' && b.moving && at(a) >= 0) a.forced = true;
      }
    }
    for (let i = 0; i < joints.length; i++) { const j = joints[i]; if (j.b) join(j.a, j.b); }
    for (let i = 0; i < n; i++) {
      const b = dyn[i];
      if (b.extent === undefined) { let ext = 0; for (const c of b.colliders) ext = Math.max(ext, len(sub(c.localP, b.localCenter)) + (c.shape.radius || 0) + (c.shape.half || 0)); b.extent = Math.max(ext, 0.1); }
      const v = b.v, w = b.w, sp = Math.max(Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]), Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]) * b.extent);
      b.sleepTime = !b.canSleep || sp > this.sleepVelocity || b.forced ? 0 : b.sleepTime + h;
    }
    for (let i = 0; i < n; i++) isl[i] = 0;
    for (let i = 0; i < n; i++) if (dyn[i].sleepTime < this.sleepTime) isl[find(i)] = 1;
    let groups = null;
    for (let i = 0; i < n; i++) {
      const r = find(i);
      if (isl[r]) continue;
      groups ||= new Map();
      let g = groups.get(r); if (!g) groups.set(r, (g = []));
      g.push(dyn[i]);
    }
    if (groups) for (const g of groups.values()) for (const b of g) { b.sleep(); b.group = g; }
  }

  syncEntities() {
    if (!this.ecs) return;
    const a = this.alpha;
    for (const b of this.bodies) {
      if (b.entity == null || !b.dynamic) continue;
      const t = this.ecs.get(b.entity, 'transform');
      if (!t) continue;
      const p = a >= 1 ? b.p : [b.prevP[0] + (b.p[0] - b.prevP[0]) * a, b.prevP[1] + (b.p[1] - b.prevP[1]) * a, b.prevP[2] + (b.p[2] - b.prevP[2]) * a];
      const q = a >= 1 ? b.q : qslerp(b.prevQ, b.q, a);
      if (!t.position) t.position = [0, 0, 0];
      t.position[0] = p[0]; t.position[1] = p[1]; t.position[2] = p[2];
      if (t.rotation && t.rotation.length === 4) { t.rotation[0] = q[0]; t.rotation[1] = q[1]; t.rotation[2] = q[2]; t.rotation[3] = q[3]; }
      else t.rotation = eulerOf(q);
    }
  }

  filterOf(o = {}) {
    const mask = this.maskOf(o.mask), triggers = !!o.triggers, f = o.filter;
    const ex = new Set();
    for (const x of [].concat(o.exclude ?? [])) {
      if (x instanceof Collider) ex.add(x);
      else if (x instanceof Body) for (const c of x.colliders) ex.add(c);
      else if (x && x.body instanceof Body) for (const c of x.body.colliders) ex.add(c);
      else if (typeof x === 'number') for (const c of this.colliders) if (c.entity === x) ex.add(c);
    }
    return (c) => c._enabled && (c.layer & mask) && (triggers || !c.trigger) && !ex.has(c) && (!f || f(c));
  }
  raycast(origin, dir, maxDist = 1e4, o = {}) {
    const d = norm(dir), ok = this.filterOf(o), hits = [];
    let maxT = maxDist;
    const visit = (c, m) => {
      if (!ok(c)) return m;
      const h = rayProxy(c.proxy(), c.shape, origin, d, o.all ? maxDist : m);
      if (!h) return m;
      const hit = { collider: c, body: c.body, entity: c.entity, record: c.record, point: add(origin, scale(d, h.t)), normal: h.normal, distance: h.t, surface: c.surface, name: c.name, triangle: h.tri };
      if (o.all) { hits.push(hit); return m; }
      hits[0] = hit; return h.t;
    };
    this.static.raycast(origin, d, maxT, visit);
    maxT = hits[0] ? hits[0].distance : maxDist;
    this.dynamic.raycast(origin, d, maxT, visit);
    if (o.all) return hits.sort((a, b) => a.distance - b.distance);
    return hits[0] || null;
  }
  castShape(shape, pose, delta, o = {}) {
    const S = shape.isShape ? shape : makeShape(shape);
    return this.castProxy(worldProxy(S, pose.position, qof(pose.rotation)), delta, o);
  }
  castProxy(P, delta, o = {}) {
    const ok = this.filterOf(o), target = o.target || 0, dl = len(delta);
    if (dl < 1e-12) return null;
    const box = P.aabb, pad = target + 1e-3;
    const sw = [Math.min(box[0], box[0] + delta[0]) - pad, Math.min(box[1], box[1] + delta[1]) - pad, Math.min(box[2], box[2] + delta[2]) - pad,
      Math.max(box[3], box[3] + delta[0]) + pad, Math.max(box[4], box[4] + delta[1]) + pad, Math.max(box[5], box[5] + delta[2]) + pad];
    let best = null;
    const consider = (c, r) => { if (r && (!best || r.t < best.t)) best = { ...r, collider: c }; };
    const visit = (c) => {
      if (!ok(c)) return;
      const B = c.proxy();
      if (B.kind === 'tris') B.each(sw, 0, (T) => { const r = gjkCast(P, delta, T, target); if (r && !(T.tri.oneSided && dot(r.normal, T.tri.n) < -0.5)) consider(c, r); });
      else if (B.kind === 'plane') consider(c, castPlane(P, delta, B, target));
      else consider(c, gjkCast(P, delta, B, target));
    };
    this.static.query(sw, visit);
    this.dynamic.query(sw, visit);
    if (!best) return null;
    const c = best.collider;
    return { collider: c, body: c.body, entity: c.entity, record: c.record, point: best.point, normal: best.normal, fraction: best.t, distance: best.t * dl, initial: !!best.initial, surface: c.surface, name: c.name };
  }
  overlap(shape, pose, o = {}) {
    const S = shape.isShape ? shape : makeShape(shape);
    const P = worldProxy(S, pose.position, qof(pose.rotation)), ok = this.filterOf(o), out = [];
    const visit = (c) => { if (ok(c) && overlaps(P, c.proxy())) out.push(c); };
    this.static.query(P.aabb, visit); this.dynamic.query(P.aabb, visit);
    return out;
  }
  contactsProxy(P, o = {}) {
    const ok = this.filterOf(o), out = [], margin = o.margin ?? 0;
    const visit = (c) => { if (!ok(c)) return; for (const k of narrow(P, c.proxy(), margin)) out.push({ ...k, collider: c }); };
    const b = P.aabb, box = [b[0] - margin, b[1] - margin, b[2] - margin, b[3] + margin, b[4] + margin, b[5] + margin];
    this.static.query(box, visit); this.dynamic.query(box, visit);
    return out;
  }
  topY() {
    let y = -Infinity;
    for (const t of [this.static, this.dynamic]) { t.flush(); if (t.root >= 0) y = Math.max(y, t.box[t.root * 6 + 4]); }
    return Number.isFinite(y) && y < 1e6 ? y : 0;
  }
  summary() {
    return {
      ...this.stats, rate: this.rate, substeps: this.substeps, gravity: this.gravity, staticColliders: this.static.count, bodyColliders: this.dynamic.count,
      sleeping: [...this.bodies].filter((b) => b.dynamic && !b.awake).length, layers: { ...this.layers }, characters: this.characters.size,
    };
  }
}

function kindOf(c) { const t = c.spec?.type || c._shape?.type || (c.make && 'hull'); return t === 'sphere' || t === 'capsule' ? 'core' : t === 'mesh' || t === 'heightfield' ? 'tris' : t === 'plane' ? 'plane' : 'poly'; }
function still(b, s, o) {
  if (!b) return true;
  const p = b.p, q = b.q;
  return Math.abs(p[0] - s[o]) + Math.abs(p[1] - s[o + 1]) + Math.abs(p[2] - s[o + 2]) < 1e-3 && Math.abs(q[0] * s[o + 3] + q[1] * s[o + 4] + q[2] * s[o + 5] + q[3] * s[o + 6]) > 1 - 2e-6;
}
function snap(b, s, o) { if (!b) return; const p = b.p, q = b.q; s[o] = p[0]; s[o + 1] = p[1]; s[o + 2] = p[2]; s[o + 3] = q[0]; s[o + 4] = q[1]; s[o + 5] = q[2]; s[o + 6] = q[3]; }
const dot4 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const boxOverlap = (a, b) => !(a[0] > b[3] || a[3] < b[0] || a[1] > b[4] || a[4] < b[1] || a[2] > b[5] || a[5] < b[2]);
const CS = 36;
function kick(V, M, k, jx, jy, jz, rx, ry, rz, s) {
  if (k === 0) return;
  const m = k * 10, im = M[m] * s, o = k * 6;
  V[o] += jx * im; V[o + 1] += jy * im; V[o + 2] += jz * im;
  const tx = ry * jz - rz * jy, ty = rz * jx - rx * jz, tz = rx * jy - ry * jx;
  V[o + 3] += s * (M[m + 1] * tx + M[m + 2] * ty + M[m + 3] * tz); V[o + 4] += s * (M[m + 4] * tx + M[m + 5] * ty + M[m + 6] * tz); V[o + 5] += s * (M[m + 7] * tx + M[m + 8] * ty + M[m + 9] * tz);
}
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function invRot(q, vx, vy, vz, out, o) {
  const x = -q[0], y = -q[1], z = -q[2], w = q[3];
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  const rx = vx + w * tx + (y * tz - z * ty), ry = vy + w * ty + (z * tx - x * tz), rz = vz + w * tz + (x * ty - y * tx);
  out[o] = rx; out[o + 1] = ry; out[o + 2] = rz;
}
function effMass(m, IA, IB, rax, ray, raz, rbx, rby, rbz, dx, dy, dz) {
  const ax = ray * dz - raz * dy, ay = raz * dx - rax * dz, az = rax * dy - ray * dx;
  const bx = rby * dz - rbz * dy, by = rbz * dx - rbx * dz, bz = rbx * dy - rby * dx;
  const v = m + ax * (IA[0] * ax + IA[1] * ay + IA[2] * az) + ay * (IA[3] * ax + IA[4] * ay + IA[5] * az) + az * (IA[6] * ax + IA[7] * ay + IA[8] * az)
    + bx * (IB[0] * bx + IB[1] * by + IB[2] * bz) + by * (IB[3] * bx + IB[4] * by + IB[5] * bz) + bz * (IB[6] * bx + IB[7] * by + IB[8] * bz);
  return v > 0 ? 1 / v : 0;
}
function castPlane(P, delta, B, target) {
  let mn = Infinity, best = null;
  for (const v of P.v) { const s = dot(B.n, v); if (s < mn) { mn = s; best = v; } }
  const dist = mn - (P.r || 0) - B.d - target, closing = -dot(delta, B.n);
  if (dist <= 1e-4) { if (closing <= 1e-4 * len(delta)) return null; return { t: 0, normal: B.n, point: sub(best, scale(B.n, (P.r || 0) + dist + target)), initial: dist < -1e-4 }; }
  if (closing <= 1e-12) return null;
  const t = dist / closing; if (t > 1) return null;
  return { t, normal: B.n, point: add(sub(best, scale(B.n, P.r || 0)), scale(delta, t)) };
}
export { qeuler, ALL };
