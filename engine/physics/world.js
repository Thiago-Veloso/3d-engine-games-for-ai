// The physics world: static colliders and bodies in two AABB trees (broad phase), contact pairs with persistent
// manifolds (narrow phase in collide.js), a substepped soft-constraint solver with warm starting, relax and
// restitution (Box2D v3 style, in 3D), joints, islands and sleeping, triggers as overlap events, layers and masks,
// queries (ray, shape cast, overlap, contacts), a fixed timestep with interpolation, and character controllers.
import { AABBTree } from './tree.js';
import { contacts as narrow, overlaps } from './collide.js';
import { cast as gjkCast } from './gjk.js';
import { makeShape, massOf, worldProxy, rayProxy } from './shapes.js';
import { Body } from './body.js';
import { Joint, makeSoft } from './joints.js';
import { add, sub, scale, dot, cross, norm, len, basis, qrot, qmul, qof, qid, qintegrate, qconj, qslerp, m3v, m3q, m3rot, eulerOf, qeuler } from './vec.js';

const ALL = 0xffffffff;
const RANK = { core: 0, poly: 0, plane: 1, tris: 1 };

export class Collider {
  constructor(world, o) {
    this.world = world; this.id = ++world.nextId;
    this._shape = o.shape || null; this.make = o.make || null; // lazy shape (thousands of static records)
    this.spec = o.spec || null;
    this.body = o.body || null;
    this.localP = o.localPosition || [0, 0, 0]; this.localQ = o.localRotation || qid();
    this.p = o.position || [0, 0, 0]; this.q = o.rotation || qid(); // world pose (statics; bodies update it)
    this.layer = o.layer ?? 1; this.mask = o.mask ?? ALL;
    this.friction = o.friction ?? 0.6; this.restitution = o.restitution ?? 0; this.density = o.density ?? 1000;
    this.trigger = !!o.trigger;
    this._enabled = o.enabled !== false;
    this.name = o.name; this.surface = o.surface; this.walkable = o.walkable;
    this.entity = o.entity ?? null; this.record = o.record || null; this.userData = o.userData;
    this.onEnter = o.onEnter || null; this.onExit = o.onExit || null;
    this.boxOf = o.aabb || null; // a cheap box before the shape exists
    this.proxyId = -1; this.tree = null; this.fat = null;
    this.version = -1; this._proxy = null; this._mass = null;
    this.contacts = new Set(); // pairs this collider is in
  }
  get shape() { if (!this._shape) { this._shape = this.make(); this.make = null; } return this._shape; }
  get type() { return this.spec?.type || this.shape.type; }
  get enabled() { return this._enabled; }
  set enabled(v) { this.world.setEnabled(this, !!v); }
  massProps() { return this._mass || (this._mass = massOf(this.shape)); }
  /** World pose of the shape. */
  pose() {
    if (!this.body) return [this.p, this.q];
    return [add(this.body.p, qrot(this.body.q, this.localP)), qmul(this.body.q, this.localQ)];
  }
  /** World-space proxy (cached per pose). */
  proxy() {
    const v = this.body ? this.body.version : this.staticVersion || 0;
    if (this._proxy && this.version === v) return this._proxy;
    const [p, q] = this.pose();
    this.p = p; this.q = q;
    this._proxy = worldProxy(this.shape, p, q); this.version = v;
    return this._proxy;
  }
  aabb() { return !this._shape && this.boxOf && !this.body ? this.boxOf : this.proxy().aabb; }
  /** Changes a static collider's pose. */
  setPose(position, rotation) { this.p = position.slice(); if (rotation) this.q = qof(rotation); this.staticVersion = (this.staticVersion || 0) + 1; this.boxOf = null; this.world.refit(this); }
  remove() { this.world.removeCollider(this); }
}

class Contact {
  constructor(a, b, key) { this.a = a; this.b = b; this.key = key; this.points = []; this.trigger = a.trigger || b.trigger; this.inside = false; this.touching = false; }
}

export class PhysicsWorld {
  constructor(o = {}) {
    this.gravity = o.gravity || [0, -9.81, 0];
    this.rate = o.rate || 60; this.substeps = o.substeps || 4; this.maxSteps = o.maxSteps || 4;
    this.contactHertz = 30; this.contactDamping = 10; this.jointHertz = 60; this.jointDamping = 2;
    this.pushMax = 3; this.restitutionThreshold = 1; this.margin = 0.04; this.fatMargin = 0.1;
    this.sleepVelocity = 0.05; this.sleepTime = 0.5; this.maxSpeed = 400; this.maxSpin = 100;
    this.interpolate = true;
    this.static = new AABBTree(1024); this.dynamic = new AABBTree(64);
    this.colliders = new Set(); this.bodies = new Set(); this.joints = new Set(); this.characters = new Set();
    this.pairs = new Map();
    this.layers = { default: 1, character: 2 }; this.nextBit = 4;
    this.nextId = 0; this.acc = 0; this.alpha = 0; this.time = 0; this.steps = 0;
    this.listeners = [];
    this.stats = { steps: 0, ms: 0, bodies: 0, awake: 0, contacts: 0, points: 0, pairs: 0 };
    // the world as a body: joints to it, contacts with statics (the world as a body)
    this.anchor = { dynamic: false, invMass: 0, invIw: [0, 0, 0, 0, 0, 0, 0, 0, 0], v: [0, 0, 0], w: [0, 0, 0], c: [0, 0, 0], q: [0, 0, 0, 1], p: [0, 0, 0], awake: false, version: 0 };
    this.ecs = null; // the engine's entity world (set by the engine)
  }

  // ---------- layers ----------
  /** Bit of a named layer (allocated on first use, 32 at most). */
  layer(name) {
    if (typeof name === 'number') return name;
    if (!(name in this.layers)) { if (this.nextBit === 0) throw new Error('physics: more than 32 layers'); this.layers[name] = this.nextBit; this.nextBit = (this.nextBit << 1) >>> 0; }
    return this.layers[name];
  }
  /** Mask from a list of layer names or bits (or a number). */
  maskOf(m) { if (m === undefined || m === null) return ALL; if (typeof m === 'number') return m >>> 0; return [].concat(m).reduce((b, n) => (b | this.layer(n)) >>> 0, 0); }

  // ---------- colliders ----------
  /**
   * A static collider in world space. spec: shape spec (shapes.js makeShape) plus friction, restitution, layer, mask,
   * trigger, name, surface, walkable, onEnter, onExit, userData. pose: { position, rotation (deg or quat) }.
   */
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
    if (c.trigger || !c.body) this.wakeIn(c.fat);
  }
  removeCollider(c) {
    if (!this.colliders.delete(c)) return;
    c.tree.destroy(c.proxyId); c.proxyId = -1;
    this.dropAll(c);
    if (c.body) { c.body.colliders = c.body.colliders.filter((x) => x !== c); c.body.updateMass(); c.body.wake(); }
    else this.wakeIn(c.fat);
  }
  setEnabled(c, v) {
    if (c._enabled === v) return;
    c._enabled = v;
    if (!v) this.dropAll(c);
    if (c.body) c.body.wake(); else this.wakeIn(c.fat);
  }
  /** A static collider changed pose or size: move it in the tree and wake what was resting on it. */
  refit(c) {
    if (c.proxyId < 0) return;
    this.dropAll(c); // its manifolds are stale
    this.wakeIn(c.fat);
    const box = c.aabb();
    c.fat = box.slice(); c.tree.move(c.proxyId, c.fat);
    this.wakeIn(c.fat);
  }
  dropPair(ct) { this.endPair(ct); this.pairs.delete(ct.key); ct.a.contacts.delete(ct); ct.b.contacts.delete(ct); }
  dropAll(c) { for (const ct of [...c.contacts]) this.dropPair(ct); }
  wakeIn(box) { if (!box) return; this.dynamic.query(box, (o) => { if (o.body && o.body.dynamic) o.body.wake(); }); }

  // ---------- bodies ----------
  /**
   * A body. o: type 'dynamic' | 'kinematic' | 'static', position, rotation, velocity, angularVelocity (rad/s), mass
   * (total; otherwise from densities), shapes: [spec + { position, rotation } local to the body, friction, ...],
   * linearDamping, angularDamping, gravityScale, sleep (false: never sleeps), lockRotation, entity, name.
   */
  body(o = {}) {
    const b = new Body(this, o);
    b.version = 0;
    for (const s of o.shapes || []) this.attach(b, s);
    b.updateMass();
    this.bodies.add(b);
    return b;
  }
  /** Adds a collider to a body. spec: shape spec + local position, rotation, material and filter fields. */
  attach(b, spec) {
    const c = new Collider(this, { ...this.common(spec), shape: spec.shape || makeShape(spec), spec, body: b, localPosition: (spec.position || [0, 0, 0]).slice(), localRotation: qof(spec.rotation), entity: b.entity });
    b.colliders.push(c);
    this.insert(c);
    if (this.bodies.has(b)) { b.updateMass(); b.wake(); }
    return c;
  }
  removeBody(b) {
    if (!this.bodies.delete(b)) return;
    for (const c of b.colliders.slice()) {
      for (const ct of [...c.contacts]) { const o = ct.a === c ? ct.b.body : ct.a.body; if (o && o !== b) o.wake(); this.dropPair(ct); }
      this.colliders.delete(c); c.tree.destroy(c.proxyId); c.proxyId = -1;
    }
    for (const j of [...this.joints]) if (j.a === b || j.b === b) this.removeJoint(j);
    if (b.group) for (const o of b.group) if (o !== b) o.wake();
  }
  moved(b) { b.version++; }

  // ---------- joints ----------
  /** A joint: type 'point' | 'hinge' | 'fixed' | 'distance', opts { a, b, anchor, axis, limits, motor, spring, ... } (joints.js). */
  joint(type, opts) {
    for (const bb of [opts.a, opts.b]) if (bb) { bb.syncCenter(); bb.wake(); }
    const j = new Joint(this, type, opts);
    this.joints.add(j);
    if (!j.collide) for (const c of opts.a.colliders) for (const ct of [...c.contacts]) if (this.jointed(ct.a.body, ct.b.body)) this.dropPair(ct);
    return j;
  }
  removeJoint(j) { if (this.joints.delete(j)) { j.a.wake(); if (j.b) j.b.wake(); } }
  jointed(a, b) { if (!a || !b) return false; for (const j of this.joints) if (!j.collide && ((j.a === a && j.b === b) || (j.a === b && j.b === a))) return true; return false; }

  // ---------- events ----------
  /** Calls fn({ type: 'enter' | 'exit', trigger, other }) for every trigger event. Returns a function that unsubscribes. */
  onTrigger(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((f) => f !== fn); }; }
  endPair(ct) { if (ct.trigger && ct.inside) { ct.inside = false; this.fire('exit', ct); } }
  fire(type, ct) {
    const T = ct.a.trigger ? ct.a : ct.b, O = T === ct.a ? ct.b : ct.a;
    const ev = { type, trigger: T, other: O };
    try { (type === 'enter' ? T.onEnter : T.onExit)?.(O, T); for (const f of this.listeners) f(ev); } catch (err) { console.error(err); }
  }

  // ---------- time ----------
  /** Advances by dt seconds in fixed steps of 1/rate (at most maxSteps per call), then interpolates entity poses. */
  update(dt) {
    if (!this.bodies.size) return 0;
    const h = 1 / this.rate;
    this.acc += dt;
    let n = 0;
    while (this.acc >= h - 1e-9 && n < this.maxSteps) { this.step(h); this.acc -= h; n++; }
    if (this.acc > h) this.acc = h; // dropped time (too slow a frame)
    if (this.acc < 0) this.acc = 0;
    this.alpha = this.interpolate ? this.acc / h : 1;
    this.syncEntities();
    return n;
  }

  /** One fixed step of h seconds. */
  step(h) {
    const t0 = performance.now();
    this.steps++; this.time += h;
    const bodies = [...this.bodies];
    // kinematic targets: from code (moveTo) or from the entity the body follows
    for (const b of bodies) {
      b.prevP = b.p.slice(); b.prevQ = b.q.slice();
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
    // broad phase: refit moving colliders, find new pairs
    for (const b of bodies) {
      if (!b.awake && !b.moving) continue;
      for (const c of b.colliders) {
        const box = c.proxy().aabb, f = c.fat;
        if (box[0] < f[0] || box[1] < f[1] || box[2] < f[2] || box[3] > f[3] || box[4] > f[4] || box[5] > f[5]) {
          const m = this.fatMargin, e = [Math.abs(b.v[0]) * h, Math.abs(b.v[1]) * h, Math.abs(b.v[2]) * h];
          c.fat = [box[0] - m - e[0], box[1] - m - e[1], box[2] - m - e[2], box[3] + m + e[0], box[4] + m + e[1], box[5] + m + e[2]];
          this.dynamic.move(c.proxyId, c.fat);
        }
      }
    }
    for (const b of bodies) {
      if (!b.awake && !b.moving) continue;
      for (const c of b.colliders) {
        if (!c._enabled) continue;
        const visit = (o) => { if (o !== c) this.pair(c, o); };
        this.static.query(c.fat, visit);
        this.dynamic.query(c.fat, visit);
      }
    }
    // narrow phase
    let points = 0;
    for (const ct of [...this.pairs.values()]) {
      const A = ct.a, B = ct.b, ba = A.body, bb = B.body;
      if (!A._enabled || !B._enabled || !boxOverlap(A.fat, B.fat)) { this.dropPair(ct); continue; }
      const live = (ba && (ba.awake || ba.moving)) || (bb && (bb.awake || bb.moving));
      if (!live) continue;
      if (ct.trigger) {
        const inside = overlaps(A.proxy(), B.proxy());
        if (inside !== ct.inside) { ct.inside = inside; this.fire(inside ? 'enter' : 'exit', ct); }
        continue;
      }
      // a pair whose bodies have not moved (1 mm, ~0.1 deg) since its manifold was made keeps it: the solver measures the
      // separation from the current poses anyway (resting piles cost a fraction)
      if (ct.snap && still(ba, ct.snap[0]) && still(bb, ct.snap[1])) { points += ct.points.length; continue; }
      ct.snap = [ba ? [...ba.p, ...ba.q] : null, bb ? [...bb.p, ...bb.q] : null];
      const old = ct.points, cs = narrow(A.proxy(), B.proxy(), this.margin);
      ct.points = cs.map((c) => {
        const mid = scale(add(c.pA, c.pB), 0.5);
        const p = { mid, n: c.n, sep: c.sep, ni: 0, t1i: 0, t2i: 0 };
        // warm start from the old point nearest to this one with a similar normal
        let best = null, bd = 0.05 * 0.05;
        for (const o of old) { const dd = dist2(o.mid, mid); if (dd < bd && dot(o.n, c.n) > 0.9) { bd = dd; best = o; } }
        if (best) { p.ni = best.ni; p.t1i = best.t1i; p.t2i = best.t2i; }
        return p;
      });
      points += ct.points.length;
      const touching = ct.points.some((p) => p.sep < 0.01);
      ct.touching = touching;
      if (touching && ba && bb) {
        // an awake body touching a sleeping one wakes it
        const aLive = ba.awake && (ba.dynamic || ba.moving), bLive = bb.awake && (bb.dynamic || bb.moving);
        if (aLive && !bb.awake && bb.dynamic) bb.wake();
        if (bLive && !ba.awake && ba.dynamic) ba.wake();
      }
    }
    // the bodies and constraints that move this step
    const dyn = bodies.filter((b) => b.dynamic && b.awake);
    const kin = bodies.filter((b) => b.type === 'kinematic' && b.moving);
    const cts = [];
    for (const ct of this.pairs.values()) {
      if (ct.trigger || !ct.points.length) continue;
      const ba = ct.a.body, bb = ct.b.body;
      if ((ba && ba.dynamic && ba.awake) || (bb && bb.dynamic && bb.awake)) cts.push(ct);
    }
    const joints = [...this.joints].filter((j) => (j.a.dynamic && j.a.awake) || (j.b && j.b.dynamic && j.b.awake));
    const sh = h / this.substeps;
    for (const b of dyn) b.syncCenter();
    const soft = makeSoft(this.contactHertz, this.contactDamping, sh), hard = makeSoft(2 * this.contactHertz, this.contactDamping, sh);
    const prepared = this.prepareContacts(cts, soft, hard, sh);
    for (const j of joints) j.prepare(sh);
    for (let s = 0; s < this.substeps; s++) {
      this.integrateVelocities(dyn, sh);
      for (const j of joints) j.warmStart();
      this.warmStart(prepared);
      for (const j of joints) j.solve(true);
      this.solveContacts(prepared, sh, true);
      this.integratePositions(dyn, sh); this.integratePositions(kin, sh);
      for (const j of joints) j.solve(false);
      this.solveContacts(prepared, sh, false);
    }
    this.restitution(prepared);
    for (const b of dyn) { b.syncOrigin(); b.force = [0, 0, 0]; b.torque = [0, 0, 0]; b.version++; }
    for (const b of kin) {
      if (b.kinTarget) { b.p = b.kinTarget.p.slice(); b.q = b.kinTarget.q.slice(); b.syncCenter(); } else b.syncOrigin();
      b.version++;
    }
    this.sleepIslands(dyn, cts, joints, h);
    this.stats = { steps: this.steps, ms: performance.now() - t0, bodies: this.bodies.size, awake: dyn.length, contacts: cts.length, points, pairs: this.pairs.size, colliders: this.colliders.size, joints: this.joints.size };
  }
  pair(c, o) {
    if (!o._enabled || (c.body && o.body === c.body)) return;
    if (!(c.layer & o.mask) || !(o.layer & c.mask)) return;
    if (c.trigger && o.trigger) return;
    if (!c.body && !o.body) return;
    if (!c.trigger && !o.trigger && !c.body?.dynamic && !o.body?.dynamic) return; // nothing to solve
    let a = c, b = o;
    const ra = RANK[c.proxyKind || (c.proxyKind = kindOf(c))], rb = RANK[o.proxyKind || (o.proxyKind = kindOf(o))];
    if (ra === 1 && rb === 1) return; // plane, mesh, heightfield never touch each other
    if (ra > rb || (ra === rb && c.id > o.id)) { a = o; b = c; }
    const key = a.id * 4194304 + b.id;
    if (this.pairs.has(key)) return;
    if (!boxOverlap(a.fat, b.fat)) return;
    if (this.jointed(a.body, b.body)) return;
    const ct = new Contact(a, b, key);
    this.pairs.set(key, ct); a.contacts.add(ct); b.contacts.add(ct);
  }

  // ---------- solver ----------
  prepareContacts(cts, soft, hard, h) {
    const out = [];
    for (const ct of cts) {
      const A = ct.a.body || this.anchor, B = ct.b.body || this.anchor;
      if (A !== this.anchor) A.R = m3q(A.q); if (B !== this.anchor) B.R = m3q(B.q);
      const friction = Math.sqrt(ct.a.friction * ct.b.friction), rest = Math.max(ct.a.restitution, ct.b.restitution);
      const sf = !A.dynamic || !B.dynamic ? hard : soft;
      // a body with maxPush (a character's capsule) pushes with at most that force: things resting on it or shoved by it
      const maxN = Math.min(A.maxPush ?? Infinity, B.maxPush ?? Infinity) * h;
      for (const p of ct.points) {
        const rA = sub(p.mid, A.c), rB = sub(p.mid, B.c), n = p.n, [t1, t2] = basis(n);
        const k = (dir) => {
          const ca = cross(rA, dir), cb = cross(rB, dir);
          const v = A.invMass + B.invMass + dot(ca, m3v(A.invIw, ca)) + dot(cb, m3v(B.invIw, cb));
          return v > 0 ? 1 / v : 0;
        };
        const la = qrot(qconj(A.q), rA), lb = qrot(qconj(B.q), rB);
        const c = {
          A, B, p, friction, rest, br: sf.biasRate, ms: sf.massScale, is: sf.impulseScale,
          nx: n[0], ny: n[1], nz: n[2], ax: t1[0], ay: t1[1], az: t1[2], bx: t2[0], by: t2[1], bz: t2[2],
          rax: rA[0], ray: rA[1], raz: rA[2], rbx: rB[0], rby: rB[1], rbz: rB[2],
          lax: la[0], lay: la[1], laz: la[2], lbx: lb[0], lby: lb[1], lbz: lb[2],
          nm: k(n), tm1: k(t1), tm2: k(t2), base: p.sep, rel: 0, maxNi: 0, maxN,
        };
        c.rel = this.vn(c);
        out.push(c);
      }
    }
    return out;
  }
  /** Relative normal velocity at a prepared contact. */
  vn(c) {
    const A = c.A, B = c.B, va = A.v, wa = A.w, vb = B.v, wb = B.w;
    const dx = vb[0] + wb[1] * c.rbz - wb[2] * c.rby - va[0] - wa[1] * c.raz + wa[2] * c.ray;
    const dy = vb[1] + wb[2] * c.rbx - wb[0] * c.rbz - va[1] - wa[2] * c.rax + wa[0] * c.raz;
    const dz = vb[2] + wb[0] * c.rby - wb[1] * c.rbx - va[2] - wa[0] * c.ray + wa[1] * c.rax;
    return dx * c.nx + dy * c.ny + dz * c.nz;
  }
  warmStart(P) {
    for (const c of P) {
      const pp = c.p, n = pp.ni, a = pp.t1i, b = pp.t2i;
      const jx = c.nx * n + c.ax * a + c.bx * b, jy = c.ny * n + c.ay * a + c.by * b, jz = c.nz * n + c.az * a + c.bz * b;
      kick(c.A, jx, jy, jz, c.rax, c.ray, c.raz, -1); kick(c.B, jx, jy, jz, c.rbx, c.rby, c.rbz, 1);
    }
  }
  solveContacts(P, h, useBias) {
    const inv = 1 / h, maxPush = this.pushMax;
    for (const c of P) {
      const A = c.A, B = c.B, pp = c.p;
      // current separation from the bodies' poses (anchors fixed in each body; R: rotation matrix of the substep)
      const Ra = A.R || I3, Rb = B.R || I3, lax = c.lax, lay = c.lay, laz = c.laz, lbx = c.lbx, lby = c.lby, lbz = c.lbz;
      const pax = A.c[0] + Ra[0] * lax + Ra[1] * lay + Ra[2] * laz, pay = A.c[1] + Ra[3] * lax + Ra[4] * lay + Ra[5] * laz, paz = A.c[2] + Ra[6] * lax + Ra[7] * lay + Ra[8] * laz;
      const pbx = B.c[0] + Rb[0] * lbx + Rb[1] * lby + Rb[2] * lbz, pby = B.c[1] + Rb[3] * lbx + Rb[4] * lby + Rb[5] * lbz, pbz = B.c[2] + Rb[6] * lbx + Rb[7] * lby + Rb[8] * lbz;
      const s = (pbx - pax) * c.nx + (pby - pay) * c.ny + (pbz - paz) * c.nz + c.base;
      let bias = 0, ms = 1, is = 0;
      if (s > 0) bias = s * inv;
      else if (useBias) { bias = Math.max(c.br * s, -maxPush); ms = c.ms; is = c.is; }
      const va = A.v, wa = A.w, vb = B.v, wb = B.w;
      let dx = vb[0] + wb[1] * c.rbz - wb[2] * c.rby - va[0] - wa[1] * c.raz + wa[2] * c.ray;
      let dy = vb[1] + wb[2] * c.rbx - wb[0] * c.rbz - va[1] - wa[2] * c.rax + wa[0] * c.raz;
      let dz = vb[2] + wb[0] * c.rby - wb[1] * c.rbx - va[2] - wa[0] * c.ray + wa[1] * c.rax;
      const vn = dx * c.nx + dy * c.ny + dz * c.nz;
      let imp = -c.nm * ms * (vn + bias) - is * pp.ni;
      const ni = Math.min(Math.max(pp.ni + imp, 0), c.maxN); imp = ni - pp.ni; pp.ni = ni; if (imp > c.maxNi) c.maxNi = imp;
      if (imp !== 0) { kick(A, c.nx * imp, c.ny * imp, c.nz * imp, c.rax, c.ray, c.raz, -1); kick(B, c.nx * imp, c.ny * imp, c.nz * imp, c.rbx, c.rby, c.rbz, 1); }
      // friction: a circle of radius friction x normal impulse
      dx = vb[0] + wb[1] * c.rbz - wb[2] * c.rby - va[0] - wa[1] * c.raz + wa[2] * c.ray;
      dy = vb[1] + wb[2] * c.rbx - wb[0] * c.rbz - va[1] - wa[2] * c.rax + wa[0] * c.raz;
      dz = vb[2] + wb[0] * c.rby - wb[1] * c.rbx - va[2] - wa[0] * c.ray + wa[1] * c.rax;
      const maxF = c.friction * pp.ni;
      let f1 = pp.t1i - c.tm1 * (dx * c.ax + dy * c.ay + dz * c.az), f2 = pp.t2i - c.tm2 * (dx * c.bx + dy * c.by + dz * c.bz);
      const fl = Math.sqrt(f1 * f1 + f2 * f2);
      if (fl > maxF) { const k = fl > 0 ? maxF / fl : 0; f1 *= k; f2 *= k; }
      const d1 = f1 - pp.t1i, d2 = f2 - pp.t2i; pp.t1i = f1; pp.t2i = f2;
      if (d1 !== 0 || d2 !== 0) {
        const jx = c.ax * d1 + c.bx * d2, jy = c.ay * d1 + c.by * d2, jz = c.az * d1 + c.bz * d2;
        kick(A, jx, jy, jz, c.rax, c.ray, c.raz, -1); kick(B, jx, jy, jz, c.rbx, c.rby, c.rbz, 1);
      }
    }
  }
  restitution(P) {
    const th = this.restitutionThreshold;
    for (const c of P) {
      if (c.rest === 0 || c.rel > -th || c.maxNi === 0) continue;
      let imp = -c.nm * (this.vn(c) + c.rest * c.rel);
      const ni = Math.min(Math.max(c.p.ni + imp, 0), c.maxN); imp = ni - c.p.ni; c.p.ni = ni;
      if (imp !== 0) { kick(c.A, c.nx * imp, c.ny * imp, c.nz * imp, c.rax, c.ray, c.raz, -1); kick(c.B, c.nx * imp, c.ny * imp, c.nz * imp, c.rbx, c.rby, c.rbz, 1); }
    }
  }
  integrateVelocities(dyn, h) {
    const g = this.gravity, ms = this.maxSpeed, mw = this.maxSpin;
    for (const b of dyn) {
      const gs = b.gravityScale, im = b.invMass;
      b.v[0] += h * (g[0] * gs + b.force[0] * im); b.v[1] += h * (g[1] * gs + b.force[1] * im); b.v[2] += h * (g[2] * gs + b.force[2] * im);
      if (b.torque[0] || b.torque[1] || b.torque[2]) { const dw = m3v(b.invIw, b.torque); b.w[0] += h * dw[0]; b.w[1] += h * dw[1]; b.w[2] += h * dw[2]; }
      const ld = 1 / (1 + h * b.linearDamping), ad = 1 / (1 + h * b.angularDamping);
      for (let k = 0; k < 3; k++) { b.v[k] *= ld; b.w[k] *= ad; }
      const sv = len(b.v); if (sv > ms) b.v = scale(b.v, ms / sv);
      const sw = len(b.w); if (sw > mw) b.w = scale(b.w, mw / sw);
    }
  }
  integratePositions(list, h) {
    for (const b of list) {
      b.c = [b.c[0] + b.v[0] * h, b.c[1] + b.v[1] * h, b.c[2] + b.v[2] * h];
      if (b.w[0] || b.w[1] || b.w[2]) { b.q = qintegrate(b.q, b.w, h); b.R = m3q(b.q); if (b.dynamic) b.invIw = m3rot(b.R, b.invI); }
    }
  }
  sleepIslands(dyn, cts, joints, h) {
    if (!dyn.length) return;
    const idx = new Map(dyn.map((b, i) => [b, i])), parent = dyn.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const join = (a, b) => { const ia = idx.get(a), ib = idx.get(b); if (ia === undefined || ib === undefined) return; const ra = find(ia), rb = find(ib); if (ra !== rb) parent[ra] = rb; };
    const forced = new Set();
    for (const ct of cts) {
      if (!ct.touching) continue;
      const a = ct.a.body, b = ct.b.body;
      if (a && b) {
        join(a, b);
        if (a.type === 'kinematic' && a.moving && idx.has(b)) forced.add(b);
        if (b.type === 'kinematic' && b.moving && idx.has(a)) forced.add(a);
      }
    }
    for (const j of joints) if (j.b) join(j.a, j.b);
    for (const b of dyn) {
      let ext = 0; for (const c of b.colliders) ext = Math.max(ext, len(sub(c.localP, b.localCenter)) + (c.shape.radius || 0) + (c.shape.half || 0));
      const sp = Math.max(len(b.v), len(b.w) * Math.max(ext, 0.1));
      b.sleepTime = !b.canSleep || sp > this.sleepVelocity || forced.has(b) ? 0 : b.sleepTime + h;
    }
    const islands = new Map();
    dyn.forEach((b, i) => { const r = find(i); if (!islands.has(r)) islands.set(r, []); islands.get(r).push(b); });
    for (const g of islands.values()) {
      if (g.some((b) => b.sleepTime < this.sleepTime)) continue;
      for (const b of g) { b.sleep(); b.group = g; }
    }
  }

  /** Writes body poses (interpolated between the last two steps) into the transforms of their entities. */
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

  // ---------- queries ----------
  filterOf(o = {}) {
    const mask = this.maskOf(o.mask), triggers = !!o.triggers, f = o.filter;
    const ex = new Set();
    for (const x of [].concat(o.exclude ?? [])) {
      if (x instanceof Collider) ex.add(x);
      else if (x instanceof Body) for (const c of x.colliders) ex.add(c);
      else if (x && x.body instanceof Body) for (const c of x.body.colliders) ex.add(c); // a character
      else if (typeof x === 'number') for (const c of this.colliders) if (c.entity === x) ex.add(c);
    }
    return (c) => c._enabled && (c.layer & mask) && (triggers || !c.trigger) && !ex.has(c) && (!f || f(c));
  }
  /**
   * Nearest hit of a ray: { collider, body, entity, point, normal, distance, surface, name } or null. dir need not be
   * unit. o: mask (layers the ray hits), exclude (colliders, bodies, characters or entity ids), triggers, filter(c), all
   * (every hit, nearest first, instead of the nearest).
   */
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
  /**
   * Sweeps a shape from a pose along `delta`: first hit { collider, body, entity, point, normal (from the obstacle
   * toward the shape), fraction (0..1), distance, initial (started overlapping) } or null. shape: a spec or a shape;
   * pose { position, rotation }. o: as raycast, plus target (stop this far from the surface).
   */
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
  /** Colliders overlapping a shape at a pose. o: mask, exclude, triggers, filter. */
  overlap(shape, pose, o = {}) {
    const S = shape.isShape ? shape : makeShape(shape);
    const P = worldProxy(S, pose.position, qof(pose.rotation)), ok = this.filterOf(o), out = [];
    const visit = (c) => { if (ok(c) && overlaps(P, c.proxy())) out.push(c); };
    this.static.query(P.aabb, visit); this.dynamic.query(P.aabb, visit);
    return out;
  }
  /** Contacts of a world proxy with the world (n from the proxy toward the obstacle, sep < 0 when penetrating). */
  contactsProxy(P, o = {}) {
    const ok = this.filterOf(o), out = [], margin = o.margin ?? 0;
    const visit = (c) => { if (!ok(c)) return; for (const k of narrow(P, c.proxy(), margin)) out.push({ ...k, collider: c }); };
    const b = P.aabb, box = [b[0] - margin, b[1] - margin, b[2] - margin, b[3] + margin, b[4] + margin, b[5] + margin];
    this.static.query(box, visit); this.dynamic.query(box, visit);
    return out;
  }
  /** Highest point of anything in the world (0 when empty). */
  topY() {
    let y = -Infinity;
    for (const t of [this.static, this.dynamic]) { t.flush(); if (t.root >= 0) y = Math.max(y, t.box[t.root * 6 + 4]); }
    return Number.isFinite(y) && y < 1e6 ? y : 0;
  }
  /** Bodies and colliders in a list for the debug API. */
  summary() {
    return {
      ...this.stats, rate: this.rate, substeps: this.substeps, gravity: this.gravity, staticColliders: this.static.count, bodyColliders: this.dynamic.count,
      sleeping: [...this.bodies].filter((b) => b.dynamic && !b.awake).length, layers: { ...this.layers }, characters: this.characters.size,
    };
  }
}

function kindOf(c) { const t = c.spec?.type || c._shape?.type || (c.make && 'hull'); return t === 'sphere' || t === 'capsule' ? 'core' : t === 'mesh' || t === 'heightfield' ? 'tris' : t === 'plane' ? 'plane' : 'poly'; }
function still(b, s) {
  if (!b || !s) return true;
  const p = b.p, q = b.q;
  return Math.abs(p[0] - s[0]) + Math.abs(p[1] - s[1]) + Math.abs(p[2] - s[2]) < 1e-3 && Math.abs(q[0] * s[3] + q[1] * s[4] + q[2] * s[5] + q[3] * s[6]) > 1 - 2e-6;
}
const dot4 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const boxOverlap = (a, b) => !(a[0] > b[3] || a[3] < b[0] || a[1] > b[4] || a[4] < b[1] || a[2] > b[5] || a[5] < b[2]);
/** Applies impulse (jx, jy, jz) at offset r to a body (sign -1 for A, 1 for B); static and kinematic bodies ignore it. */
function kick(b, jx, jy, jz, rx, ry, rz, s) {
  if (!b.dynamic) return;
  const im = b.invMass * s, v = b.v, w = b.w, I = b.invIw;
  v[0] += jx * im; v[1] += jy * im; v[2] += jz * im;
  const tx = ry * jz - rz * jy, ty = rz * jx - rx * jz, tz = rx * jy - ry * jx;
  w[0] += s * (I[0] * tx + I[1] * ty + I[2] * tz); w[1] += s * (I[3] * tx + I[4] * ty + I[5] * tz); w[2] += s * (I[6] * tx + I[7] * ty + I[8] * tz);
}
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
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
