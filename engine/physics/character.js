// Capsule character controller (a tool, not a camera): moves a capsule through the physics world by a displacement the
// game computes (input, gravity, root motion), sliding along walls, walking up steps and walkable slopes, snapping down
// stairs and slopes, pushing out of overlaps, carried by moving platforms and pushing dynamic bodies. Its kinematic
// capsule is in the world, so rays, triggers and bodies see it. Any camera or game code can drive it.
import { add, sub, scale, dot, len, norm } from './vec.js';

const UP = [0, 1, 0];

export class CharacterController {
  /**
   * o: position (feet) [x, y, z], radius (0.35), height (total, 1.8), stepHeight (0.35), maxSlope (deg, 50), skin
   * (0.02), snap (ground snapping distance, default stepHeight), mass (kg, 80) and push (the most force it pushes
   * dynamic bodies with, newtons, 400; 0: it does not push), layer ('character'), mask, collidable (true: a kinematic capsule others hit), entity (its transform.position
   * follows the feet), name.
   */
  constructor(world, o = {}) {
    this.world = world;
    this.radius = o.radius ?? 0.35; this.height = o.height ?? 1.8;
    this.stepHeight = o.stepHeight ?? 0.35; this.maxSlope = o.maxSlope ?? 50; this.skin = o.skin ?? 0.02;
    this.snap = o.snap ?? this.stepHeight; this.mass = o.mass ?? 80; this.push = o.push ?? 400;
    this.mask = world.maskOf(o.mask);
    this.entity = o.entity ?? null; this.name = o.name || 'character';
    this.position = (o.position || [0, 0, 0]).slice();
    this.grounded = false; this.groundNormal = [0, 1, 0]; this.groundCollider = null; this.groundPoint = null;
    this.velocity = [0, 0, 0]; this.hits = []; this.ceiling = false; this.stepped = 0;
    this.body = world.body({ type: 'kinematic', position: this.center, sleep: false, name: this.name, entity: null,
      shapes: [{ type: 'capsule', radius: this.radius, height: this.height, layer: o.layer ?? 'character', mask: o.mask, name: this.name }] });
    this.body.maxPush = this.push; // in the solver too, the capsule pushes bodies with at most `push` newtons
    this.collider = this.body.colliders[0];
    this.collider.character = this;
    this.exclude = { exclude: [this.collider], mask: this.mask };
    if (o.collidable === false) this.collider.enabled = false;
    world.characters.add(this);
    this._enabled = true;
  }
  get half() { return Math.max(0, this.height / 2 - this.radius); }
  /** Capsule center: the capsule floats `skin` above the feet, so the feet touch what it stands on. */
  get center() { return [this.position[0], this.position[1] + this.height / 2 + this.skin, this.position[2]]; }
  get cosSlope() { return Math.cos((this.maxSlope * Math.PI) / 180); }
  /** Off: the capsule leaves the world (others no longer hit it); move() still works. */
  get enabled() { return this._enabled; }
  set enabled(v) { this._enabled = !!v; this.collider.enabled = !!v; }
  proxy(c) { const h = this.half; return { kind: 'core', v: [[c[0], c[1] - h, c[2]], [c[0], c[1] + h, c[2]]], r: this.radius, aabb: [c[0] - this.radius, c[1] - h - this.radius, c[2] - this.radius, c[0] + this.radius, c[1] + h + this.radius, c[2] + this.radius] }; }
  sweep(c, d) { return len(d) < 1e-9 ? null : this.world.castProxy(this.proxy(c), d, { ...this.exclude, target: this.skin }); }

  /** Puts the feet there at once. */
  teleport(position) {
    this.position = position.slice(); this.velocity = [0, 0, 0]; this.grounded = false;
    this.body.teleport(this.center); this.follow();
  }

  /**
   * Moves by `delta` [dx, dy, dz] (meters this frame) over dt seconds. Returns { grounded, ground, normal, hits,
   * ceiling, stepped, moved }: ground is the collider stood on, hits the colliders touched on the way (with normals).
   */
  move(delta, dt = 1 / 60) {
    const w = this.world;
    // carried by what we stand on (a moving platform, a body)
    const gb = this.grounded && this.groundCollider?.body;
    if (gb && (gb.type === 'kinematic' || gb.dynamic) && this.groundPoint) delta = add(delta, scale(gb.velocityAt(this.groundPoint), dt));
    const start = this.position.slice();
    let c = this.depenetrate(this.center);
    const wasGrounded = this.grounded;
    const hor = [delta[0], 0, delta[2]], dy = delta[1];
    const canStep = wasGrounded && len(hor) > 1e-6 && this.stepHeight > 0;
    this.hits = []; this.ceiling = false;
    let r = this.attempt(c, hor, dy, canStep ? this.stepHeight : 0, wasGrounded);
    if (canStep && !r.valid) r = this.attempt(c, hor, dy, 0, wasGrounded);
    c = r.c;
    this.hits = r.hits; this.ceiling = r.ceiling;
    this.grounded = !!r.ground; this.groundCollider = r.ground?.collider || null; this.groundNormal = r.ground?.normal || [0, 1, 0]; this.groundPoint = r.ground?.point || null;
    this.stepped = r.stepped;
    // still: make sure about the ground under us
    if (!this.grounded && dy <= 0) { const g = this.probe(c, this.skin * 2 + 0.01); if (g) { this.grounded = true; this.groundCollider = g.collider; this.groundNormal = g.normal; this.groundPoint = g.point; } }
    this.position = [c[0], c[1] - this.height / 2 - this.skin, c[2]];
    this.velocity = scale(sub(this.position, start), 1 / Math.max(dt, 1e-6));
    this.pushBodies(r.hits, delta, dt);
    this.body.moveTo(c);
    this.follow();
    return { grounded: this.grounded, ground: this.groundCollider, normal: this.groundNormal, hits: this.hits, ceiling: this.ceiling, stepped: this.stepped, moved: sub(this.position, start) };
  }
  follow() {
    if (this.entity == null || !this.world.ecs) return;
    const t = this.world.ecs.get(this.entity, 'transform');
    if (t) { t.position[0] = this.position[0]; t.position[1] = this.position[1]; t.position[2] = this.position[2]; }
  }
  /** One try of up (step), side (slide) and down (land, snap) passes. */
  attempt(c0, hor, dy, step, wasGrounded) {
    let c = c0.slice(), ceiling = false;
    const up = Math.max(dy, 0) + step;
    let lifted = 0;
    if (up > 0) {
      const h = this.sweep(c, [0, up, 0]);
      const got = h ? up * h.fraction : up;
      if (h && h.normal[1] < -0.3) ceiling = true;
      c[1] += got;
      lifted = Math.max(0, got - Math.max(dy, 0));
    }
    const { c: c2, hits } = this.slide(c, hor, step > 0);
    c = c2;
    const base = lifted + Math.max(-dy, 0), extra = wasGrounded && dy <= 0 ? this.snap : 0;
    let ground = null, valid = true;
    if (base + extra > 0) {
      const h = this.sweep(c, [0, -(base + extra), 0]);
      if (h) {
        const dist = (base + extra) * h.fraction, walk = this.walkable(h, c);
        if (walk) { c[1] -= dist; ground = { collider: h.collider, normal: walk.normal, point: h.point }; }
        else if (dist <= base + 1e-6) {
          // falling onto something too steep to stand on (a slope, an edge we hang over): slide down along it
          c[1] -= dist;
          hits.push({ collider: h.collider, normal: h.normal, point: h.point });
          const rest = base - dist;
          if (rest > 1e-6 && step === 0) { const n = h.normal, r = sub([0, -rest, 0], scale(n, -rest * n[1])); c = this.slide(c, r, false, true).c; }
        } else c[1] -= base;
        if (step > 0 && !walk && lifted > 0) valid = false; // stepped onto something we cannot stand on
        if (step > 0 && walk && walk.y - (c0[1] - this.height / 2 - this.skin) > this.stepHeight + 0.01) valid = false; // too high a step
      } else {
        c[1] -= base;
        if (step > 0 && lifted > 0) valid = false; // nothing to step onto
      }
    }
    if (step > 0 && ground && c[1] - c0[1] < 1e-4 && len(sub([c[0], 0, c[2]], [c0[0], 0, c0[2]])) < len(hor) * 0.1 && len(hor) > 1e-4) valid = false;
    return { c, hits, ceiling, ground, valid, stepped: step > 0 && valid ? c[1] - c0[1] - Math.max(dy, 0) : 0 };
  }
  /** Collide and slide horizontally (walls, steep slopes, other characters, bodies). */
  slide(c, move, climbing, falling = false) {
    const hits = [];
    let rem = move.slice();
    const cosS = this.cosSlope;
    for (let i = 0; i < 4 && len(rem) > 1e-7; i++) {
      const h = this.sweep(c, rem);
      if (!h) { c = add(c, rem); break; }
      c = add(c, scale(rem, h.fraction));
      hits.push({ collider: h.collider, normal: h.normal, point: h.point });
      let n = h.normal;
      // steep slopes, walls, ceilings and bodies (they move and tilt as we push them) block horizontally: never climb them
      if (!falling && (n[1] < cosS || climbing || h.collider.walkable === false || h.collider.body?.dynamic)) { const f = [n[0], 0, n[2]], l = len(f); n = l > 1e-6 ? scale(f, 1 / l) : n; }
      let r = scale(rem, 1 - h.fraction);
      r = sub(r, scale(n, dot(r, n)));
      if (dot(r, move) <= 0) break;
      rem = r;
    }
    return { c, hits };
  }
  /** Can we stand on this hit? The normal decides; at a step edge the surface just inside the contact decides. */
  walkable(h, c) {
    if (h.collider.walkable === false) return null;
    const cosS = this.cosSlope;
    if (h.normal[1] >= cosS) return { normal: h.normal, y: h.point[1] };
    if (h.normal[1] <= 0.05) return null;
    // touching an edge from outside: the top of what we touch lies beyond the contact, away from our axis
    const out = norm([h.point[0] - c[0], 0, h.point[2] - c[2]]);
    const o = [h.point[0] + out[0] * 0.02, h.point[1] + 0.06, h.point[2] + out[2] * 0.02];
    const r = this.world.raycast(o, [0, -1, 0], 0.12, this.exclude);
    if (r && r.normal[1] >= cosS && Math.abs(r.point[1] - h.point[1]) < 0.06) return { normal: r.normal, y: r.point[1] };
    return null;
  }
  probe(c, dist) {
    const h = this.sweep(c, [0, -dist, 0]);
    if (!h) return null;
    const w = this.walkable(h, c);
    return w ? { collider: h.collider, normal: w.normal, point: h.point } : null;
  }
  /** Pushes the capsule out of what it overlaps (static and kinematic geometry; bodies are pushed by the solver). */
  depenetrate(c) {
    c = c.slice();
    for (let i = 0; i < 4; i++) {
      const cs = this.world.contactsProxy(this.proxy(c), { ...this.exclude, filter: (col) => !col.body?.dynamic });
      let worst = null;
      for (const k of cs) if (k.sep < -1e-4 && (!worst || k.sep < worst.sep)) worst = k;
      if (!worst) break;
      c = sub(c, scale(worst.n, -worst.sep + 1e-4)); // n points from the capsule to the obstacle
    }
    return c;
  }
  pushBodies(hits, delta, dt) {
    if (!this.push) return;
    const v = scale([delta[0], 0, delta[2]], 1 / Math.max(dt, 1e-6));
    for (const h of hits) {
      const b = h.collider.body;
      if (!b || !b.dynamic) continue;
      const n = norm([h.normal[0], 0, h.normal[2]]); // from the body toward us
      const rel = -dot(sub(v, b.velocityAt(h.point)), n);
      if (rel <= 0) continue;
      // bring it to our speed, but never with more than `push` newtons (a heavy or loaded thing resists)
      const J = Math.min(rel * Math.min(this.mass, b.mass), this.push * dt);
      b.applyImpulse(scale(n, -J), h.point);
    }
  }
  /** Removes the controller and its capsule. */
  remove() { this.world.removeBody(this.body); this.world.characters.delete(this); }
}
