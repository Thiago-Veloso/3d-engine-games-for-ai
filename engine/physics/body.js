import { add, sub, scale, cross, dot, len, qrot, qinvrot, m3q, m3rot, m3inv, m3v, qof, qnorm, m3qTo, m3rotTo } from './vec.js';

export class Body {
  constructor(world, o) {
    this.world = world;
    this.type = o.type || 'dynamic';
    this.dynamic = this.type === 'dynamic';
    this.entity = o.entity ?? null;
    this.name = o.name;
    this.p = (o.position || [0, 0, 0]).slice();
    this.q = qof(o.rotation);
    this.v = (o.velocity || [0, 0, 0]).slice();
    this.w = (o.angularVelocity || [0, 0, 0]).map((x) => x);
    this.linearDamping = o.linearDamping ?? 0.05;
    this.angularDamping = o.angularDamping ?? 0.08;
    this.gravityScale = o.gravityScale ?? 1;
    this.canSleep = o.sleep !== false;
    this.lockRotation = !!o.lockRotation;
    this.ccd = !!(o.ccd ?? o.bullet); this.ccdHit = null;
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
    this.R = [1, 0, 0, 0, 1, 0, 0, 0, 1]; this.version = 0; this.extent = undefined;
    this.moving = false; this.target = null; this.kinTarget = null; this.follow = false; this.opts = null; this.maxPush = undefined;
    this.island = -1; this.islandStep = -1; this.forced = false; this.slot = 0; this.slotStep = -1;
  }
  get position() { return this.p; }
  get rotation() { return this.q; }
  get velocity() { return this.v; }
  get angularVelocity() { return this.w; }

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
    this.extent = undefined;
    this.invI = this.lockRotation ? [0, 0, 0, 0, 0, 0, 0, 0, 0] : m3inv(I.map((x) => x * s));
    this.syncCenter();
  }
  syncCenter() {
    const r = qrot(this.q, this.localCenter), c = this.c, p = this.p;
    c[0] = p[0] + r[0]; c[1] = p[1] + r[1]; c[2] = p[2] + r[2];
    m3rotTo(this.invIw, m3qTo(this.R || (this.R = [1, 0, 0, 0, 1, 0, 0, 0, 1]), this.q), this.invI);
  }
  syncOrigin() { const r = qrot(this.q, this.localCenter), c = this.c, p = this.p; p[0] = c[0] - r[0]; p[1] = c[1] - r[1]; p[2] = c[2] - r[2]; }

  teleport(position, rotation) {
    if (position) this.p = position.slice();
    if (rotation) this.q = qof(rotation);
    this.syncCenter(); this.prevP = this.p.slice(); this.prevQ = this.q.slice();
    this.world.moved(this); this.wake();
  }
  moveTo(position, rotation) { this.target = { p: position.slice(), q: rotation ? qof(rotation) : this.q.slice() }; this.wake(); }
  setVelocity(v, w) { if (v) this.v = v.slice(); if (w) this.w = w.slice(); this.wake(); }
  applyImpulse(J, point) {
    if (!this.dynamic) return;
    this.v = add(this.v, scale(J, this.invMass));
    if (point) this.w = add(this.w, m3v(this.invIw, cross(sub(point, this.c), J)));
    this.wake();
  }
  applyForce(F, point) {
    if (!this.dynamic) return;
    this.force = add(this.force, F);
    if (point) this.torque = add(this.torque, cross(sub(point, this.c), F));
    this.wake();
  }
  applyTorque(T) { if (this.dynamic) { this.torque = add(this.torque, T); this.wake(); } }
  velocityAt(point) { return add(this.v, cross(this.w, sub(point, this.c))); }
  wake() {
    if (this.awake && !this.group) return;
    const g = this.group || [this];
    for (const b of g) { b.awake = true; b.sleepTime = 0; b.group = null; this.world.touch?.(b); }
  }
  sleep() { this.awake = false; this.v = [0, 0, 0]; this.w = [0, 0, 0]; }
  toWorld(local) { return add(this.p, qrot(this.q, local)); }
  toLocal(world) { return qinvrot(this.q, sub(world, this.p)); }
  get speed() { return len(this.v); }
  get bullet() { return this.ccd; }
  set bullet(v) { this.ccd = !!v; }
  remove() { this.world.removeBody(this); }
  normalize() { this.q = qnorm(this.q); }
}
