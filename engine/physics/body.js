// Rigid body: pose, velocities, mass properties from its colliders, forces and impulses, sleeping. Created through
// PhysicsWorld.body(); 'dynamic' (simulated), 'kinematic' (moved by code or its entity, pushes dynamic bodies) or
// 'static' (never moves).
import { add, sub, scale, cross, dot, len, qrot, qinvrot, m3q, m3rot, m3inv, m3v, qof, qnorm } from './vec.js';

export class Body {
  constructor(world, o) {
    this.world = world;
    this.type = o.type || 'dynamic';
    this.dynamic = this.type === 'dynamic';
    this.entity = o.entity ?? null;
    this.name = o.name;
    this.p = (o.position || [0, 0, 0]).slice(); // origin (the entity transform position)
    this.q = qof(o.rotation);
    this.v = (o.velocity || [0, 0, 0]).slice();
    this.w = (o.angularVelocity || [0, 0, 0]).map((x) => x); // rad/s
    this.linearDamping = o.linearDamping ?? 0.05;
    this.angularDamping = o.angularDamping ?? 0.08;
    this.gravityScale = o.gravityScale ?? 1;
    this.canSleep = o.sleep !== false;
    this.lockRotation = !!o.lockRotation;
    this.bullet = !!o.bullet;
    this.colliders = [];
    this.massOverride = o.mass;
    this.invMass = 0; this.mass = 0;
    this.localCenter = [0, 0, 0];
    this.invI = [0, 0, 0, 0, 0, 0, 0, 0, 0]; this.invIw = this.invI.slice();
    this.c = this.p.slice();
    this.force = [0, 0, 0]; this.torque = [0, 0, 0];
    this.awake = true; this.sleepTime = 0; this.group = null;
    this.prevP = this.p.slice(); this.prevQ = this.q.slice();
    this.userData = o.userData;
    this.contactsCount = 0;
  }
  /** Origin position (where the entity is). */
  get position() { return this.p; }
  get rotation() { return this.q; }
  get velocity() { return this.v; }
  get angularVelocity() { return this.w; }

  /** Recomputes mass, center and inertia from the colliders (density per collider, or the body's total `mass`). */
  updateMass() {
    if (!this.dynamic) { this.invMass = 0; this.mass = 0; this.invI = [0, 0, 0, 0, 0, 0, 0, 0, 0]; this.localCenter = [0, 0, 0]; this.syncCenter(); return; }
    let m = 0; const com = [0, 0, 0], parts = [];
    for (const c of this.colliders) {
      if (c.trigger) continue;
      const mp = c.massProps(), mm = mp.volume * c.density;
      const cen = add(c.localP, qrot(c.localQ, mp.center));
      parts.push({ mm, cen, I: m3rot(m3q(c.localQ), mp.inertia.map((x) => x * c.density)) });
      m += mm; for (let k = 0; k < 3; k++) com[k] += cen[k] * mm;
    }
    if (m <= 0) { m = this.massOverride || 1; parts.length = 0; parts.push({ mm: m, cen: [0, 0, 0], I: [0.4 * m * 0.25, 0, 0, 0, 0.4 * m * 0.25, 0, 0, 0, 0.4 * m * 0.25] }); com[0] = com[1] = com[2] = 0; }
    else for (let k = 0; k < 3; k++) com[k] /= m;
    const I = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const p of parts) {
      const d = sub(p.cen, com), dd = dot(d, d);
      for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) I[r * 3 + q] += p.I[r * 3 + q] + p.mm * ((r === q ? dd : 0) - d[r] * d[q]);
    }
    const s = this.massOverride ? this.massOverride / m : 1;
    this.mass = m * s; this.invMass = 1 / this.mass;
    this.localCenter = com;
    this.invI = this.lockRotation ? [0, 0, 0, 0, 0, 0, 0, 0, 0] : m3inv(I.map((x) => x * s));
    this.syncCenter();
  }
  syncCenter() { this.c = add(this.p, qrot(this.q, this.localCenter)); this.invIw = m3rot(m3q(this.q), this.invI); }
  syncOrigin() { this.p = sub(this.c, qrot(this.q, this.localCenter)); }

  /** Moves the body there at once (no velocity change). rotation: Euler degrees or quaternion. */
  teleport(position, rotation) {
    if (position) this.p = position.slice();
    if (rotation) this.q = qof(rotation);
    this.syncCenter(); this.prevP = this.p.slice(); this.prevQ = this.q.slice();
    this.world.moved(this); this.wake();
  }
  /** Kinematic bodies: reach this pose at the next physics step (velocity follows from the move). */
  moveTo(position, rotation) { this.target = { p: position.slice(), q: rotation ? qof(rotation) : this.q.slice() }; this.wake(); }
  setVelocity(v, w) { if (v) this.v = v.slice(); if (w) this.w = w.slice(); this.wake(); }
  /** Impulse (N s) at a world point (default the center of mass). */
  applyImpulse(J, point) {
    if (!this.dynamic) return;
    this.v = add(this.v, scale(J, this.invMass));
    if (point) this.w = add(this.w, m3v(this.invIw, cross(sub(point, this.c), J)));
    this.wake();
  }
  /** Force (N) at a world point (default the center of mass), applied over the next step. */
  applyForce(F, point) {
    if (!this.dynamic) return;
    this.force = add(this.force, F);
    if (point) this.torque = add(this.torque, cross(sub(point, this.c), F));
    this.wake();
  }
  applyTorque(T) { if (this.dynamic) { this.torque = add(this.torque, T); this.wake(); } }
  /** Velocity of a world point of the body. */
  velocityAt(point) { return add(this.v, cross(this.w, sub(point, this.c))); }
  wake() {
    if (this.awake && !this.group) return;
    const g = this.group || [this];
    for (const b of g) { b.awake = true; b.sleepTime = 0; b.group = null; }
  }
  sleep() { this.awake = false; this.v = [0, 0, 0]; this.w = [0, 0, 0]; }
  /** World point of a local point (relative to the origin). */
  toWorld(local) { return add(this.p, qrot(this.q, local)); }
  toLocal(world) { return qinvrot(this.q, sub(world, this.p)); }
  get speed() { return len(this.v); }
  remove() { this.world.removeBody(this); }
  /** Interpolated pose between the last two steps (alpha 0..1). */
  normalize() { this.q = qnorm(this.q); }
}
