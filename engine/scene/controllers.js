// Camera and character controllers. The engine runs exactly one active controller (or none); games pick a built-in,
// tune every value, or pass their own object with update(dt, input, engine).
// Built-ins: 'first-person' (the walker in player.js), 'third-person', 'top-down', 'orbit', 'path', 'none'.
import { DEG, clamp, m4, v3 } from '../core/math.js';

const lerpA = (a, b, k) => a + (b - a) * k;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

/** Mouse wheel accumulator shared by controllers (positive = zoom out). */
export class Wheel {
  constructor(el) { this.v = 0; el.addEventListener('wheel', (e) => { this.v += e.deltaY; e.preventDefault(); }, { passive: false }); }
  take() { const v = this.v; this.v = 0; return v; }
}

/** Mouse buttons and drag deltas while a button is held (for strategy and orbit cameras). */
export class Pointer {
  constructor(el) {
    this.buttons = 0; this.dx = 0; this.dy = 0; this.x = 0; this.y = 0;
    el.addEventListener('mousedown', (e) => { this.buttons = e.buttons; });
    addEventListener('mouseup', (e) => { this.buttons = e.buttons; });
    addEventListener('mousemove', (e) => { this.x = e.clientX; this.y = e.clientY; if (this.buttons) { this.dx += e.movementX; this.dy += e.movementY; } });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  take() { const r = [this.dx, this.dy]; this.dx = 0; this.dy = 0; return r; }
}

/**
 * Third person: the camera orbits a target entity (a `transform`), and optionally moves it as a character.
 * opts: target (entity id), distance, minDistance, maxDistance, height (look-at height), shoulder (side offset),
 * pitch, minPitch, maxPitch (deg), sensitivity, smooth, move (WASD moves the target), speed, run, jump, gravity,
 * turn (how fast the character faces its motion), fly (no gravity, Space/C up/down), keys { forward, back, left, right, run, jump, down }.
 */
export class ThirdPersonController {
  constructor(engine, opts = {}) {
    this.engine = engine;
    Object.assign(this, { distance: 5, minDistance: 1.5, maxDistance: 14, height: 1.6, shoulder: 0, pitch: -15, minPitch: -70, maxPitch: 35,
      sensitivity: 0.0025, smooth: 12, move: true, speed: 4.5, run: 9, jump: 5.5, gravity: 18, turn: 10, fly: false, yaw: 0, vy: 0,
      keys: { forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', run: 'ShiftLeft', jump: 'Space', down: 'KeyC' } }, opts);
    this.keys = { forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', run: 'ShiftLeft', jump: 'Space', down: 'KeyC', ...(opts.keys || {}) };
    this.camPos = null;
  }
  update(dt, input, e) {
    const t = e.world.get(this.target, 'transform');
    if (!t) return;
    const [mx, my] = input.consumeMouse();
    this.yaw -= mx * this.sensitivity; this.pitch = clamp(this.pitch - my * this.sensitivity / DEG, this.minPitch, this.maxPitch);
    const w = e.wheel?.take() || 0;
    this.distance = clamp(this.distance * Math.exp(w * 0.001), this.minDistance, this.maxDistance);
    if (this.move && e.player.enabled !== false) this.moveTarget(dt, input, e, t);
    const pivot = v3.add(t.position, [0, this.height, 0]);
    const cp = Math.cos(this.pitch * DEG), fwd = [-Math.sin(this.yaw) * cp, Math.sin(this.pitch * DEG), -Math.cos(this.yaw) * cp];
    const right = [Math.cos(this.yaw), 0, -Math.sin(this.yaw)];
    let want = v3.add(v3.sub(pivot, v3.scale(fwd, this.distance)), v3.scale(right, this.shoulder));
    const ground = (e.heightAt ? e.heightAt(want[0], want[2]) : -Infinity) + 0.3;
    if (want[1] < ground) want[1] = ground;
    this.camPos = this.camPos ? v3.lerp(this.camPos, want, damp(this.smooth, dt)) : want;
    e.camera.position = this.camPos.slice();
    e.camera.lookAt(v3.add(pivot, v3.scale(right, this.shoulder)));
  }
  moveTarget(dt, input, e, t) {
    const k = this.keys, f = (input.down(k.forward) ? 1 : 0) - (input.down(k.back) ? 1 : 0), s = (input.down(k.right) ? 1 : 0) - (input.down(k.left) ? 1 : 0);
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let dx = -sy * f + cy * s, dz = -cy * f - sy * s;
    const len = Math.hypot(dx, dz);
    const sp = input.down(k.run) ? this.run : this.speed;
    const p = t.position.slice();
    if (len > 0) {
      dx /= len; dz /= len;
      p[0] += dx * sp * dt; p[2] += dz * sp * dt;
      const face = Math.atan2(-dx, -dz) / DEG;
      const cur = (t.rotation && t.rotation[1]) || 0;
      let d = ((face - cur + 540) % 360) - 180;
      t.rotation = [0, cur + d * damp(this.turn, dt), 0];
    }
    if (this.fly) {
      p[1] += ((input.down(k.jump) ? 1 : 0) - (input.down(k.down) ? 1 : 0)) * sp * dt;
    } else {
      const pl = e.player;
      if (pl?.collide) [p[0], p[2]] = pl.collide(p[0], p[2], p[1]);
      const floor = pl?.floorAt ? pl.floorAt(p[0], p[2], p[1] + 0.4).y : (e.heightAt ? e.heightAt(p[0], p[2]) : 0);
      if (this.grounded && input.down(k.jump)) { this.vy = this.jump; this.grounded = false; }
      this.vy -= this.gravity * dt; p[1] += this.vy * dt;
      if (p[1] <= floor) { p[1] = floor; this.vy = 0; this.grounded = true; } else this.grounded = p[1] - floor < 0.05;
    }
    t.position = p;
    this.speedNow = len > 0 ? sp : 0;
  }
}

/**
 * Top-down / strategy camera: looks at a focus point on the ground from an angle.
 * opts: focus [x,y,z], distance, minDistance, maxDistance, pitch (deg, negative looks down), yaw (deg), panSpeed,
 * rotateSpeed, dragPan (left drag pans), dragRotate (right drag rotates), edgePan (px from the edge, 0 off), bounds { x: [a,b], z: [a,b] },
 * keys { forward, back, left, right, rotateLeft, rotateRight }.
 */
export class TopDownController {
  constructor(engine, opts = {}) {
    Object.assign(this, { focus: [0, 0, 0], distance: 40, minDistance: 8, maxDistance: 200, pitch: -55, yaw: 0, panSpeed: 1, rotateSpeed: 90,
      dragPan: true, dragRotate: true, edgePan: 0, bounds: null, smooth: 10 }, opts);
    this.keys = { forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', rotateLeft: 'KeyQ', rotateRight: 'KeyE', ...(opts.keys || {}) };
    this.cur = null;
  }
  update(dt, input, e) {
    input.consumeMouse();
    const k = this.keys, ys = Math.sin(this.yaw * DEG), yc = Math.cos(this.yaw * DEG);
    let f = (input.down(k.forward) ? 1 : 0) - (input.down(k.back) ? 1 : 0), s = (input.down(k.right) ? 1 : 0) - (input.down(k.left) ? 1 : 0);
    const ptr = e.pointer;
    if (ptr && this.edgePan) {
      const W = innerWidth, H = innerHeight;
      if (ptr.x < this.edgePan) s -= 1; if (ptr.x > W - this.edgePan) s += 1; if (ptr.y < this.edgePan) f += 1; if (ptr.y > H - this.edgePan) f -= 1;
    }
    const sp = this.panSpeed * this.distance * dt;
    this.focus[0] += (-ys * f + yc * s) * sp; this.focus[2] += (-yc * f - ys * s) * sp;
    this.yaw += ((input.down(k.rotateRight) ? 1 : 0) - (input.down(k.rotateLeft) ? 1 : 0)) * this.rotateSpeed * dt;
    if (ptr) {
      const [dx, dy] = ptr.take();
      if (ptr.buttons & 1 && this.dragPan) { const m = this.distance * 0.0016; this.focus[0] -= (yc * dx - ys * dy) * m; this.focus[2] -= (-ys * dx - yc * dy) * m; }
      if (ptr.buttons & 2 && this.dragRotate) { this.yaw -= dx * 0.3; this.pitch = clamp(this.pitch - dy * 0.2, -89, -10); }
    }
    const w = e.wheel?.take() || 0;
    this.distance = clamp(this.distance * Math.exp(w * 0.001), this.minDistance, this.maxDistance);
    if (this.bounds) { this.focus[0] = clamp(this.focus[0], ...this.bounds.x); this.focus[2] = clamp(this.focus[2], ...this.bounds.z); }
    if (e.heightAt) this.focus[1] = e.heightAt(this.focus[0], this.focus[2]);
    const cp = Math.cos(this.pitch * DEG), fwd = [-Math.sin(this.yaw * DEG) * cp, Math.sin(this.pitch * DEG), -Math.cos(this.yaw * DEG) * cp];
    const want = v3.sub(this.focus, v3.scale(fwd, this.distance));
    this.cur = this.cur ? v3.lerp(this.cur, want, damp(this.smooth, dt)) : want;
    e.camera.position = this.cur.slice();
    e.camera.yaw = this.yaw * DEG; e.camera.pitch = this.pitch * DEG;
  }
}

/** Orbit around a point (inspection, menus, photo mode). opts: target, distance, yaw, pitch, autoRotate (deg/s), drag with any button. */
export class OrbitController {
  constructor(engine, opts = {}) { Object.assign(this, { target: [0, 1, 0], distance: 6, yaw: 30, pitch: -15, autoRotate: 0, minDistance: 1, maxDistance: 100 }, opts); }
  update(dt, input, e) {
    const [mx, my] = input.consumeMouse();
    const [dx, dy] = e.pointer ? e.pointer.take() : [0, 0];
    this.yaw -= (mx + dx) * 0.3; this.pitch = clamp(this.pitch - (my + dy) * 0.2, -89, 89);
    this.yaw += this.autoRotate * dt;
    this.distance = clamp(this.distance * Math.exp((e.wheel?.take() || 0) * 0.001), this.minDistance, this.maxDistance);
    const cp = Math.cos(this.pitch * DEG), fwd = [-Math.sin(this.yaw * DEG) * cp, Math.sin(this.pitch * DEG), -Math.cos(this.yaw * DEG) * cp];
    e.camera.position = v3.sub(this.target, v3.scale(fwd, this.distance));
    e.camera.lookAt(this.target);
  }
}

/** Camera along keyframes (cinematics, intros). opts: keys [{ time, position, target }], loop, onEnd. */
export class PathController {
  constructor(engine, opts = {}) { Object.assign(this, { keys: [], loop: false, t: 0 }, opts); }
  update(dt, input, e) {
    input.consumeMouse();
    const ks = this.keys; if (ks.length < 2) return;
    const end = ks[ks.length - 1].time;
    this.t += dt;
    if (this.t > end) { if (this.loop) this.t %= end; else { this.t = end; if (!this.ended) { this.ended = true; this.onEnd?.(); } } }
    let i = 0; while (i < ks.length - 2 && ks[i + 1].time < this.t) i++;
    const a = ks[i], b = ks[i + 1], u = clamp((this.t - a.time) / (b.time - a.time), 0, 1), s = u * u * (3 - 2 * u);
    e.camera.position = v3.lerp(a.position, b.position, s);
    e.camera.lookAt(v3.lerp(a.target, b.target, s));
  }
}

/** Ray from the camera through a screen point (client pixels). Returns { origin, dir }. */
export function screenRay(e, clientX, clientY) {
  const r = e.canvas.getBoundingClientRect();
  const nx = ((clientX - r.left) / r.width) * 2 - 1, ny = 1 - ((clientY - r.top) / r.height) * 2;
  const c = e.camera, aspect = r.width / r.height;
  const view = m4.lookAt(c.position, v3.add(c.position, c.forward()));
  const inv = m4.invert(m4.mul(m4.perspective(c.fov, aspect, c.near, 5000), view));
  const near = m4.point(inv, [nx, ny, 0]), far = m4.point(inv, [nx, ny, 1]);
  return { origin: near, dir: v3.norm(v3.sub(far, near)) };
}
/** Point where a screen ray hits the terrain (or the plane y = 0 without terrain). null if it misses within maxDist. */
export function pickGround(e, clientX, clientY, maxDist = 2000) {
  const { origin, dir } = screenRay(e, clientX, clientY);
  const h = (x, z) => (e.heightAt ? e.heightAt(x, z) : 0);
  let prev = 0, step = 0.5;
  for (let t = step; t < maxDist; t += step) {
    const p = v3.add(origin, v3.scale(dir, t));
    if (p[1] <= h(p[0], p[2])) {
      let a = prev, b = t;
      for (let k = 0; k < 20; k++) { const m = (a + b) / 2, q = v3.add(origin, v3.scale(dir, m)); if (q[1] <= h(q[0], q[2])) b = m; else a = m; }
      return v3.add(origin, v3.scale(dir, b));
    }
    prev = t; step = Math.min(8, step * 1.05);
  }
  return null;
}
/** Nearest collider record hit by a screen ray (selection in strategy and management games). */
export function pickCollider(e, clientX, clientY, maxDist = 1000) {
  const { origin: o, dir: d } = screenRay(e, clientX, clientY);
  let best = null, bestT = maxDist;
  for (const c of e.colliders) {
    if (c.enabled === false) continue;
    let t = null;
    if (c.type === 'cylinder') {
      const ox = o[0] - c.x, oz = o[2] - c.z, a = d[0] * d[0] + d[2] * d[2], b = 2 * (ox * d[0] + oz * d[2]), cc = ox * ox + oz * oz - c.radius * c.radius;
      const disc = b * b - 4 * a * cc;
      if (disc >= 0 && a > 1e-9) { const t0 = (-b - Math.sqrt(disc)) / (2 * a), y = o[1] + d[1] * t0; if (t0 > 0 && y >= c.bottom && y <= c.top) t = t0; }
    } else if (c.type === 'box') {
      const cs = Math.cos(c.yaw || 0), sn = Math.sin(c.yaw || 0);
      const lx = (o[0] - c.x) * cs - (o[2] - c.z) * sn, lz = (o[0] - c.x) * sn + (o[2] - c.z) * cs;
      const dx = d[0] * cs - d[2] * sn, dz = d[0] * sn + d[2] * cs;
      const lo = [-c.hx, c.bottom, -c.hz], hi = [c.hx, c.top, c.hz], O = [lx, o[1], lz], D = [dx, d[1], dz];
      let tmin = 0, tmax = maxDist;
      for (let k = 0; k < 3; k++) {
        if (Math.abs(D[k]) < 1e-9) { if (O[k] < lo[k] || O[k] > hi[k]) { tmin = Infinity; break; } continue; }
        let t1 = (lo[k] - O[k]) / D[k], t2 = (hi[k] - O[k]) / D[k]; if (t1 > t2) [t1, t2] = [t2, t1];
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      }
      if (tmin <= tmax && tmin < maxDist) t = tmin;
    }
    if (t !== null && t < bestT) { bestT = t; best = c; }
  }
  return best ? { collider: best, distance: bestT, point: v3.add(o, v3.scale(d, bestT)) } : null;
}
