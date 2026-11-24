// Joints between two bodies (or a body and the world), solved with soft constraints in the substepped solver:
// 'point' (ball and socket), 'hinge' (point + axis, with limits, motor and spring), 'fixed' (point + orientation) and
// 'distance' (rigid, min/max range, or a spring). Anchors and axes are given in world space at creation.
import { add, sub, scale, dot, cross, norm, len, basis, qrot, qinvrot, qmul, qconj, m3v, m3inv, m3add, skew, m3mul } from './vec.js';

export function makeSoft(hertz, zeta, h) {
  if (hertz === 0) return { biasRate: 0, massScale: 1, impulseScale: 0 };
  const omega = 2 * Math.PI * hertz, a1 = 2 * zeta + h * omega, a2 = h * omega * a1, a3 = 1 / (1 + a2);
  return { biasRate: omega / a1, massScale: a2 * a3, impulseScale: a3 };
}

/** Applies a linear impulse P at offset r (from the center of mass) to a solver body. */
export function applyImpulse(b, P, r, sign) {
  if (b.invMass > 0 || b.dynamic) {
    b.v[0] += sign * P[0] * b.invMass; b.v[1] += sign * P[1] * b.invMass; b.v[2] += sign * P[2] * b.invMass;
    const t = cross(r, P), dw = m3v(b.invIw, t);
    b.w[0] += sign * dw[0]; b.w[1] += sign * dw[1]; b.w[2] += sign * dw[2];
  }
}
function applyAngular(b, L, sign) { if (b.dynamic) { const dw = m3v(b.invIw, L); b.w[0] += sign * dw[0]; b.w[1] += sign * dw[1]; b.w[2] += sign * dw[2]; } }
const velAt = (b, r) => add(b.v, cross(b.w, r));
/** Point mass matrix K for a point constraint with offsets rA, rB. */
function pointK(A, B, rA, rB) {
  const m = A.invMass + B.invMass, sA = skew(rA), sB = skew(rB);
  const KA = m3mul(m3mul(sA, A.invIw), sA), KB = m3mul(m3mul(sB, B.invIw), sB);
  return [m - KA[0] - KB[0], -KA[1] - KB[1], -KA[2] - KB[2], -KA[3] - KB[3], m - KA[4] - KB[4], -KA[5] - KB[5], -KA[6] - KB[6], -KA[7] - KB[7], m - KA[8] - KB[8]];
}

export class Joint {
  /**
   * type 'point' | 'hinge' | 'fixed' | 'distance'. opts: a, b (bodies; b null = the world), anchor [x,y,z] (world),
   * axis (hinge, world), limits [lo, hi] degrees (hinge) or [min, max] meters (distance), motor { speed (deg/s),
   * maxTorque }, spring { angle (deg) | length, hertz, damping }, anchorB (distance: the second point), collide
   * (let the two bodies collide, default false).
   */
  constructor(world, type, opts) {
    this.world = world; this.type = type;
    this.a = opts.a; this.b = opts.b || null;
    this.collide = !!opts.collide;
    const A = this.a, B = this.b || world.anchor;
    const anchor = opts.anchor || A.position;
    this.localA = qinvrot(A.q, sub(anchor, A.c));
    const anchorB = opts.anchorB || anchor;
    this.localB = qinvrot(B.q, sub(anchorB, B.c));
    this.lambda = [0, 0, 0];
    if (type === 'hinge') {
      const ax = norm(opts.axis || [0, 1, 0]);
      this.axisA = qinvrot(A.q, ax); this.axisB = qinvrot(B.q, ax);
      const ref = basis(ax)[0];
      this.refA = qinvrot(A.q, ref); this.refB = qinvrot(B.q, ref);
      this.limits = opts.limits ? opts.limits.map((d) => (d * Math.PI) / 180) : null;
      this.motor = opts.motor ? { speed: ((opts.motor.speed || 0) * Math.PI) / 180, maxTorque: opts.motor.maxTorque ?? Infinity } : null;
      this.spring = opts.spring ? { angle: ((opts.spring.angle || 0) * Math.PI) / 180, hertz: opts.spring.hertz ?? 2, damping: opts.spring.damping ?? 0.5 } : null;
      this.angLambda = [0, 0]; this.lower = 0; this.upper = 0; this.motorL = 0; this.springL = 0;
    } else if (type === 'fixed') {
      this.qRel = qmul(qconj(A.q), B.q);
      this.angL = [0, 0, 0];
    } else if (type === 'distance') {
      const pa = add(A.c, qrot(A.q, this.localA)), pb = add(B.c, qrot(B.q, this.localB));
      const L = len(sub(pb, pa));
      this.length = opts.length ?? L;
      this.range = opts.limits || [this.length, this.length];
      this.spring = opts.spring ? { length: opts.spring.length ?? this.length, hertz: opts.spring.hertz ?? 2, damping: opts.spring.damping ?? 0.5 } : null;
      this.dl = 0; this.dLower = 0; this.dUpper = 0; this.dSpring = 0;
    }
  }
  get bodyB() { return this.b || this.world.anchor; }
  /** Current hinge angle in degrees (B relative to A about the axis). */
  get angle() { return this.type === 'hinge' ? (this.hingeAngle() * 180) / Math.PI : 0; }
  hingeAngle() {
    const A = this.a, B = this.bodyB, ax = qrot(A.q, this.axisA), ra = qrot(A.q, this.refA), rb = qrot(B.q, this.refB);
    return Math.atan2(dot(cross(ra, rb), ax), dot(ra, rb));
  }

  prepare(h) {
    const A = this.a, B = this.bodyB, w = this.world;
    this.soft = makeSoft(w.jointHertz, w.jointDamping, h);
    this.h = h;
    if (this.type === 'hinge') {
      const ax = qrot(A.q, this.axisA), k = dot(ax, m3v(A.invIw, ax)) + dot(ax, m3v(B.invIw, ax));
      this.axialMass = k > 0 ? 1 / k : 0;
      if (this.spring) this.springSoft = makeSoft(this.spring.hertz, this.spring.damping, h);
    }
    if (this.type === 'distance' && this.spring) this.springSoft = makeSoft(this.spring.hertz, this.spring.damping, h);
  }
  warmStart() {
    const A = this.a, B = this.bodyB;
    const rA = qrot(A.q, this.localA), rB = qrot(B.q, this.localB);
    if (this.type !== 'distance') { applyImpulse(A, this.lambda, rA, -1); applyImpulse(B, this.lambda, rB, 1); }
    if (this.type === 'hinge') {
      const a1 = qrot(A.q, this.axisA), a2 = qrot(B.q, this.axisB), [b1, c1] = basis(a1);
      const u1 = cross(b1, a2), u2 = cross(c1, a2);
      const L = add(scale(u1, this.angLambda[0]), scale(u2, this.angLambda[1]));
      applyAngular(A, L, 1); applyAngular(B, L, -1);
      const axial = this.motorL + this.lower - this.upper + this.springL;
      applyAngular(A, scale(a1, axial), -1); applyAngular(B, scale(a1, axial), 1);
    } else if (this.type === 'fixed') { applyAngular(A, this.angL, -1); applyAngular(B, this.angL, 1); }
    else if (this.type === 'distance') {
      const pa = add(A.c, rA), pb = add(B.c, rB), u = norm(sub(pb, pa)), P = scale(u, this.dl + this.dLower - this.dUpper + this.dSpring);
      applyImpulse(A, P, rA, -1); applyImpulse(B, P, rB, 1);
    }
  }
  solve(useBias) {
    const A = this.a, B = this.bodyB, s = this.soft, h = this.h;
    const rA = qrot(A.q, this.localA), rB = qrot(B.q, this.localB);
    if (this.type === 'hinge') this.solveHinge(A, B, useBias);
    if (this.type === 'fixed') {
      const qe = qmul(B.q, qconj(qmul(A.q, this.qRel)));
      const sg = qe[3] < 0 ? -2 : 2, C = [qe[0] * sg, qe[1] * sg, qe[2] * sg];
      const K = m3inv(m3add(A.invIw, B.invIw)), cdot = sub(B.w, A.w);
      const bias = useBias ? scale(C, s.biasRate) : [0, 0, 0], ms = useBias ? s.massScale : 1, is = useBias ? s.impulseScale : 0;
      const imp = sub(scale(m3v(K, add(cdot, bias)), -ms), scale(this.angL, is));
      this.angL = add(this.angL, imp);
      applyAngular(A, imp, -1); applyAngular(B, imp, 1);
    }
    if (this.type === 'distance') { this.solveDistance(A, B, rA, rB, useBias); return; }
    // point constraint (point, hinge, fixed)
    const C = sub(add(B.c, rB), add(A.c, rA)), cdot = sub(velAt(B, rB), velAt(A, rA));
    const K = m3inv(pointK(A, B, rA, rB));
    const bias = useBias ? scale(C, s.biasRate) : [0, 0, 0], ms = useBias ? s.massScale : 1, is = useBias ? s.impulseScale : 0;
    const imp = sub(scale(m3v(K, add(cdot, bias)), -ms), scale(this.lambda, is));
    this.lambda = add(this.lambda, imp);
    applyImpulse(A, imp, rA, -1); applyImpulse(B, imp, rB, 1);
    void h;
  }
  solveHinge(A, B, useBias) {
    const s = this.soft, h = this.h;
    const a1 = qrot(A.q, this.axisA), a2 = qrot(B.q, this.axisB);
    const wRel = () => dot(sub(B.w, A.w), a1);
    // spring toward a target angle
    if (this.spring && this.spring.hertz > 0) {
      const C = this.hingeAngle() - this.spring.angle, sp = this.springSoft;
      const imp = -this.axialMass * sp.massScale * (wRel() + sp.biasRate * C) - sp.impulseScale * this.springL;
      this.springL += imp; applyAngular(A, scale(a1, imp), -1); applyAngular(B, scale(a1, imp), 1);
    }
    if (this.motor) {
      const maxI = this.motor.maxTorque * h, old = this.motorL;
      this.motorL = Math.max(-maxI, Math.min(maxI, old - this.axialMass * (wRel() - this.motor.speed)));
      const imp = this.motorL - old; applyAngular(A, scale(a1, imp), -1); applyAngular(B, scale(a1, imp), 1);
    }
    if (this.limits) {
      const th = this.hingeAngle();
      for (const side of [0, 1]) {
        const C = side === 0 ? th - this.limits[0] : this.limits[1] - th;
        let bias = 0, ms = 1, is = 0;
        if (C > 0) bias = C / h; else if (useBias) { bias = Math.max(s.biasRate * C, -4); ms = s.massScale; is = s.impulseScale; }
        const cd = side === 0 ? wRel() : -wRel(), key = side === 0 ? 'lower' : 'upper';
        const old = this[key], imp = -this.axialMass * ms * (cd + bias) - is * old;
        this[key] = Math.max(0, old + imp);
        const d = (this[key] - old) * (side === 0 ? 1 : -1);
        applyAngular(A, scale(a1, d), -1); applyAngular(B, scale(a1, d), 1);
      }
    }
    // keep the axes aligned: two angular constraints perpendicular to the axis
    const [b1, c1] = basis(a1);
    for (let k = 0; k < 2; k++) {
      const e = k === 0 ? b1 : c1, u = cross(e, a2), C = dot(e, a2);
      const kk = dot(u, m3v(A.invIw, u)) + dot(u, m3v(B.invIw, u)); if (kk <= 1e-12) continue;
      const cdot = dot(u, A.w) - dot(u, B.w);
      const bias = useBias ? s.biasRate * C : 0, ms = useBias ? s.massScale : 1, is = useBias ? s.impulseScale : 0;
      const imp = (-ms * (cdot + bias)) / kk - is * this.angLambda[k];
      this.angLambda[k] += imp;
      applyAngular(A, scale(u, imp), 1); applyAngular(B, scale(u, imp), -1);
    }
  }
  solveDistance(A, B, rA, rB, useBias) {
    const s = this.soft, h = this.h;
    const pa = add(A.c, rA), pb = add(B.c, rB), d = sub(pb, pa), L = len(d);
    if (L < 1e-9) return;
    const u = scale(d, 1 / L), crA = cross(rA, u), crB = cross(rB, u);
    const k = A.invMass + B.invMass + dot(crA, m3v(A.invIw, crA)) + dot(crB, m3v(B.invIw, crB));
    if (k <= 0) return;
    const mass = 1 / k;
    const cdot = () => dot(u, sub(velAt(B, rB), velAt(A, rA)));
    const apply = (imp) => { const P = scale(u, imp); applyImpulse(A, P, rA, -1); applyImpulse(B, P, rB, 1); };
    if (this.spring && this.spring.hertz > 0) {
      const sp = this.springSoft, C = L - this.spring.length;
      const imp = -mass * sp.massScale * (cdot() + sp.biasRate * C) - sp.impulseScale * this.dSpring;
      this.dSpring += imp; apply(imp);
    }
    const [lo, hi] = this.range;
    if (!this.spring && Math.abs(hi - lo) < 1e-6) {
      const C = L - lo, bias = useBias ? s.biasRate * C : 0, ms = useBias ? s.massScale : 1, is = useBias ? s.impulseScale : 0;
      const imp = -mass * ms * (cdot() + bias) - is * this.dl;
      this.dl += imp; apply(imp);
      return;
    }
    for (const side of [0, 1]) {
      const C = side === 0 ? L - lo : hi - L;
      if (side === 0 && lo <= 0) continue;
      if (side === 1 && !(hi < Infinity)) continue;
      let bias = 0, ms = 1, is = 0;
      if (C > 0) bias = C / h; else if (useBias) { bias = s.biasRate * C; ms = s.massScale; is = s.impulseScale; }
      const key = side === 0 ? 'dLower' : 'dUpper', old = this[key];
      const cd = side === 0 ? cdot() : -cdot();
      const imp = -mass * ms * (cd + bias) - is * old;
      this[key] = Math.max(0, old + imp);
      apply((this[key] - old) * (side === 0 ? 1 : -1));
    }
  }
  /** Removes the joint. */
  remove() { this.world.removeJoint(this); }
}
