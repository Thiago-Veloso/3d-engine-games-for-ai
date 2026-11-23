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
    this.vel = [0, 0, 0]; this.grounded = false;
    this.walkSpeed = 4.2; this.runSpeed = 8.5; this.flySpeed = 14;
    this.enabled = true;
  }
  groundAt(x, z) { return this.engine.heightAt ? this.engine.heightAt(x, z) : 0; }
  place(x, z, yawDeg) {
    const c = this.engine.camera;
    c.position = [x, this.groundAt(x, z) + this.eye, z];
    if (yawDeg !== undefined) c.yaw = yawDeg * DEG;
  }
  update(dt, input) {
    if (!this.enabled) return;
    const c = this.engine.camera;
    const [mx, my] = input.consumeMouse();
    c.yaw -= mx * 0.0022; c.pitch = clamp(c.pitch - my * 0.0022, -1.5, 1.5);
    let f = 0, s = 0, u = 0;
    if (input.down('KeyW') || input.down('ArrowUp')) f += 1;
    if (input.down('KeyS') || input.down('ArrowDown')) f -= 1;
    if (input.down('KeyD') || input.down('ArrowRight')) s += 1;
    if (input.down('KeyA') || input.down('ArrowLeft')) s -= 1;
    if (input.down('KeyE')) u += 1;
    if (input.down('KeyQ')) u -= 1;
    const run = input.down('ShiftLeft') || input.down('ShiftRight');
    const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
    const fwd = [-sy, 0, -cy], right = [cy, 0, -sy];
    if (this.mode === 'fly') {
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
    if (this.grounded && input.down('Space')) { this.vel[1] = 5.5; this.grounded = false; }
    this.vel[1] -= 18 * dt;
    let feet = c.position[1] - this.eye;
    let x = c.position[0] + this.vel[0] * dt, z = c.position[2] + this.vel[2] * dt;
    [x, z] = this.collide(x, z, feet);
    feet += this.vel[1] * dt;
    const g = this.groundAt(x, z);
    if (feet <= g) { feet = g; this.vel[1] = 0; this.grounded = true; } else this.grounded = feet - g < 0.05;
    c.position = [x, feet + this.eye, z];
  }
  /** Pushes the player out of cylinder and box colliders on the XZ plane. */
  collide(x, z, feet) {
    for (const col of this.engine.colliders) {
      if (feet > col.top - 0.3 || feet + this.eye < col.bottom) continue;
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
