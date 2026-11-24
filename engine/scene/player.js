// Camera and first-person player controller (walk with gravity and collisions, or free fly).
import { DEG, clamp } from '../core/math.js';

export class Camera {
  constructor() { this.position = [0, 2, 5]; this.yaw = 0; this.pitch = 0; this.fov = 65 * DEG; this.near = 0.1; }
  /** yaw 0 looks towards -Z; positive yaw turns left. */
  forward() { const cp = Math.cos(this.pitch); return [-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp]; }
  lookAt(target) {
    const d = [target[0] - this.position[0], target[1] - this.position[1], target[2] - this.position[2]];
    this.yaw = Math.atan2(-d[0], -d[2]);
    this.pitch = Math.atan2(d[1], Math.hypot(d[0], d[2]));
  }
}

export class Input {
  constructor(el) {
    this.keys = new Set(); this.dx = 0; this.dy = 0; this.el = el; this.dragging = false;
    addEventListener('keydown', (e) => { this.keys.add(e.code); if (this.onKey) this.onKey(e); });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    el.addEventListener('click', () => { if (this.pointerLock !== false && document.pointerLockElement !== el) el.requestPointerLock?.()?.catch?.(() => {}); });
    el.addEventListener('mousedown', () => { this.dragging = true; });
    addEventListener('mouseup', () => { this.dragging = false; });
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === el || this.dragging) { this.dx += e.movementX; this.dy += e.movementY; }
    });
  }
  down(code) { return this.keys.has(code); }
  consumeMouse() { const r = [this.dx, this.dy]; this.dx = 0; this.dy = 0; return r; }
}

export class Player {
  constructor(engine) {
    this.engine = engine;
    this.mode = 'walk';
    this.eye = 1.7; this.radius = 0.35;
    this.stepHeight = 0.35; // highest ledge the player walks up (and snaps down) without jumping
    this.vel = [0, 0, 0]; this.grounded = false;
    this.walkSpeed = 4.2; this.runSpeed = 8.5; this.flySpeed = 14;
    this.jumpSpeed = 5.5; this.gravity = 18; this.mouseSensitivity = 0.0022;
    this.keys = { forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', up: 'KeyE', down: 'KeyQ', run: 'ShiftLeft', jump: 'Space' };
    this.enabled = true;
    this.smoothY = 0; // camera lag after a step up/down (visual only), decays to 0
    this.ground = null; // what the player stands on: null (terrain) or a collider record
  }
  terrainAt(x, z) { return this.engine.heightAt ? this.engine.heightAt(x, z) : 0; }
  /** Highest floor under x,z whose top is at most `maxY` (terrain or a walkable collider). pad: footprint radius. */
  groundAt(x, z, maxY = Infinity, pad = 0) { return this.floorAt(x, z, maxY, pad).y; }
  floorAt(x, z, maxY = Infinity, pad = 0) {
    let y = this.terrainAt(x, z), hit = null;
    for (const col of this.engine.colliders.near(x, z, pad)) {
      if (!col.walkable || col.enabled === false || col.top > maxY || col.top <= y) continue;
      if (inside(col, x, z, pad)) { y = col.top; hit = col; }
    }
    return { y, collider: hit };
  }
  place(x, z, yawDeg) {
    const c = this.engine.camera;
    c.position = [x, this.groundAt(x, z) + this.eye, z];
    if (yawDeg !== undefined) c.yaw = yawDeg * DEG;
    this.vel = [0, 0, 0]; this.smoothY = 0; this.start = { x, z, yaw: yawDeg };
  }
  /** Feet height (walk mode). */
  get feet() { return this.engine.camera.position[1] - this.eye - this.smoothY; }
  update(dt, input) {
    if (!this.enabled) return;
    const c = this.engine.camera;
    const [mx, my] = input.consumeMouse();
    c.yaw -= mx * this.mouseSensitivity; c.pitch = clamp(c.pitch - my * this.mouseSensitivity, -1.5, 1.5);
    const k = this.keys, dn = (code) => code && input.down(code);
    let f = 0, s = 0, u = 0;
    if (dn(k.forward) || input.down('ArrowUp')) f += 1;
    if (dn(k.back) || input.down('ArrowDown')) f -= 1;
    if (dn(k.right) || input.down('ArrowRight')) s += 1;
    if (dn(k.left) || input.down('ArrowLeft')) s -= 1;
    if (dn(k.up)) u += 1;
    if (dn(k.down)) u -= 1;
    const run = dn(k.run) || input.down('ShiftRight');
    const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
    const fwd = [-sy, 0, -cy], right = [cy, 0, -sy];
    if (this.mode === 'fly') {
      this.smoothY = 0;
      const sp = this.flySpeed * (run ? 3 : 1) * dt, fw = c.forward();
      for (let k = 0; k < 3; k++) c.position[k] += (fw[k] * f + right[k] * s) * sp;
      c.position[1] += u * sp;
      return;
    }
    const speed = run ? this.runSpeed : this.walkSpeed;
    let mvx = fwd[0] * f + right[0] * s, mvz = fwd[2] * f + right[2] * s;
    const l = Math.hypot(mvx, mvz); if (l > 0) { mvx /= l; mvz /= l; }
    const accel = this.grounded ? 14 : 3;
    this.vel[0] += (mvx * speed - this.vel[0]) * Math.min(1, accel * dt);
    this.vel[2] += (mvz * speed - this.vel[2]) * Math.min(1, accel * dt);
    const wasGrounded = this.grounded;
    if (this.grounded && input.down(this.keys.jump)) { this.vel[1] = this.jumpSpeed; this.grounded = false; }
    this.vel[1] -= this.gravity * dt;
    const feet0 = this.feet;
    let x = c.position[0] + this.vel[0] * dt, z = c.position[2] + this.vel[2] * dt;
    [x, z] = this.collide(x, z, feet0);
    let feet = feet0 + this.vel[1] * dt;
    // floors reachable from where the feet were: a step up, or anything below (never a deck above the head)
    // the whole footprint counts (like a capsule): steps narrower than the player still work, edges are left at one radius
    const floor = this.floorAt(x, z, feet0 + this.stepHeight, this.radius * 0.9);
    const g = floor.y;
    if (feet <= g) {
      if (wasGrounded && g > feet0) this.smoothY -= g - feet0; // stepped up: the camera follows smoothly
      feet = g; this.vel[1] = 0; this.grounded = true;
    } else if (wasGrounded && this.vel[1] <= 0 && feet0 - g <= this.stepHeight) {
      this.smoothY += feet0 - g; // stepped down: stick to the floor instead of hopping
      feet = g; this.vel[1] = 0; this.grounded = true;
    } else this.grounded = feet - g < 0.05;
    this.ground = this.grounded ? floor.collider : null;
    this.smoothY *= Math.exp(-dt * 14);
    if (Math.abs(this.smoothY) < 1e-4) this.smoothY = 0;
    c.position = [x, feet + this.eye + this.smoothY, z];
  }
  /** Pushes the player out of cylinder and box colliders on the XZ plane. Ledges up to stepHeight are walked onto. */
  collide(x, z, feet) {
    for (const col of this.engine.colliders.near(x, z, this.radius + 0.5)) {
      if (col.enabled === false || feet > col.top - this.stepHeight || feet + this.eye < col.bottom) continue;
      if (col.type === 'cylinder') {
        const dx = x - col.x, dz = z - col.z, d = Math.hypot(dx, dz), r = col.radius + this.radius;
        if (d < r && d > 1e-5) { x = col.x + (dx / d) * r; z = col.z + (dz / d) * r; }
      } else if (col.type === 'box') {
        // rotation about Y by yaw maps local (x,z) to world (x cos + z sin, -x sin + z cos)
        const c = Math.cos(col.yaw), s = Math.sin(col.yaw);
        const lx = (x - col.x) * c - (z - col.z) * s, lz = (x - col.x) * s + (z - col.z) * c;
        const hx = col.hx + this.radius, hz = col.hz + this.radius;
        if (Math.abs(lx) < hx && Math.abs(lz) < hz) {
          const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
          let nx = lx, nz = lz;
          if (px < pz) nx = Math.sign(lx || 1) * hx; else nz = Math.sign(lz || 1) * hz;
          x = col.x + nx * c + nz * s; z = col.z - nx * s + nz * c;
        }
      }
    }
    return [x, z];
  }
}

/** Is the point x,z inside the collider footprint grown by `pad`? */
export function inside(col, x, z, pad = 0) {
  if (col.type === 'cylinder') return Math.hypot(x - col.x, z - col.z) < col.radius + pad;
  const c = Math.cos(col.yaw), s = Math.sin(col.yaw);
  const lx = (x - col.x) * c - (z - col.z) * s, lz = (x - col.x) * s + (z - col.z) * c;
  return Math.abs(lx) <= col.hx + pad && Math.abs(lz) <= col.hz + pad;
}
