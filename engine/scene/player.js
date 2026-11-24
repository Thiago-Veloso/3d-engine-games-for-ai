// Camera and the built-in first-person player (walk: a capsule character controller in the physics world, with
// gravity, steps, slopes and jumps; or free fly). It reads its controls through the input action layer
// (engine/input/input.js), in its own context 'engine.player': keys from `keys`, arrows, and any gamepad.
import { DEG, clamp } from '../core/math.js';
export { Input } from '../input/input.js';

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

export class Player {
  constructor(engine) {
    this.engine = engine;
    this.mode = 'walk';
    this.eye = 1.7; this.radius = 0.35;
    this.stepHeight = 0.35; // highest ledge the player walks up (and snaps down) without jumping
    this.maxSlope = 50; // steepest walkable slope (degrees)
    this.vel = [0, 0, 0]; this.grounded = false;
    this.walkSpeed = 4.2; this.runSpeed = 8.5; this.flySpeed = 14;
    this.jumpSpeed = 5.5; this.gravity = 18; this.mouseSensitivity = 0.0022;
    this.padLookSpeed = 2.6; // radians per second at full right-stick deflection
    this.keys = { forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', up: 'KeyE', down: 'KeyQ', run: 'ShiftLeft', jump: 'Space' };
    this.enabled = true;
    this.smoothY = 0; // camera lag after a step up/down (visual only), decays to 0
    this.ground = null; // what the player stands on: null (terrain, ground plane) or a collider (a record of a placed asset, or a physics collider)
    this.ctrl = null; // the capsule character controller (engine/physics/character.js), made on first walk
  }
  terrainAt(x, z) { return this.engine.heightAt ? this.engine.heightAt(x, z) : 0; }
  /** Height of the highest floor under x,z at most `maxY` (terrain, ground plane or the top of any collider). */
  groundAt(x, z, maxY = Infinity) { return this.floorAt(x, z, maxY).y; }
  /** { y, collider } of the first surface a ray going down from maxY (default: above everything) meets at x,z. */
  floorAt(x, z, maxY = Infinity) {
    const ph = this.engine.physics;
    const top = Number.isFinite(maxY) ? maxY + 1e-4 : Math.max(this.terrainAt(x, z), ph.topY()) + 1;
    const h = ph.raycast([x, top, z], [0, -1, 0], top + 1e4, { exclude: this.ctrl ? [this.ctrl.collider] : [], filter: (c) => !c.body?.dynamic && !c.character });
    if (!h) return { y: this.terrainAt(x, z), collider: null };
    return { y: h.point[1], collider: groundOf(h.collider) };
  }
  place(x, z, yawDeg) {
    const c = this.engine.camera;
    c.position = [x, this.groundAt(x, z) + this.eye, z];
    if (yawDeg !== undefined) c.yaw = yawDeg * DEG;
    this.vel = [0, 0, 0]; this.smoothY = 0; this.start = { x, z, yaw: yawDeg };
  }
  /** Feet height (walk mode). */
  get feet() { return this.engine.camera.position[1] - this.eye - this.smoothY; }
  /** The capsule controller, rebuilt when radius, eye height or step height changed. */
  controller() {
    const h = this.eye + 0.1, c = this.ctrl;
    if (c && c.radius === this.radius && c.height === h && c.stepHeight === this.stepHeight) { c.maxSlope = this.maxSlope; return c; }
    if (c) c.remove();
    const p = this.engine.camera.position;
    this.ctrl = this.engine.physics.character({ position: [p[0], p[1] - this.eye - this.smoothY, p[2]], radius: this.radius, height: h, stepHeight: this.stepHeight, maxSlope: this.maxSlope, name: 'player' });
    return this.ctrl;
  }
  /**
   * The walker's actions in the input context 'engine.player' (bottom of the stack, so a game context that blocks takes
   * them away): rebuilt when `keys` change. Keyboard as before (keys, arrows, right Shift), plus any gamepad.
   */
  actionsOf(input) {
    const k = this.keys, sig = JSON.stringify(k);
    if (this.actionSig !== sig || !input.contexts.has('engine.player')) {
      this.ctx = input.context('engine.player', {
        move: { type: 'vector', bindings: [{ up: [k.forward, 'ArrowUp'], down: [k.back, 'ArrowDown'], left: [k.left, 'ArrowLeft'], right: [k.right, 'ArrowRight'], normalize: false }, 'pad.leftStick'] },
        rise: { type: 'axis', bindings: [{ positive: k.up, negative: k.down }, { positive: 'pad.rightShoulder', negative: 'pad.leftShoulder' }] },
        run: { bindings: [k.run, 'ShiftRight', 'pad.leftStickPress'] },
        jump: { bindings: [k.jump, 'pad.south'] },
        look: { type: 'vector', bindings: ['pad.rightStick'] },
      });
      if (!input.stack.includes('engine.player')) input.stack.unshift('engine.player');
      this.actionSig = sig;
      input.evaluate(0); // states for this frame (the context was just made)
    }
    const a = this.ctx.actions, st = (n) => a.get(n).state;
    return { move: st('move').vector, rise: st('rise').value, run: st('run').down, jump: st('jump').down, look: st('look').vector };
  }
  update(dt, input) {
    if (!this.enabled) return;
    const c = this.engine.camera;
    let [mx, my] = input.consumeMouse(); // drained every frame, so a menu's mouse moves do not turn the camera after it closes
    const act = this.actionsOf(input);
    if (input.blocked('engine.player')) mx = my = 0; // a blocking context above (a menu) takes mouse look too
    c.yaw -= mx * this.mouseSensitivity + act.look[0] * this.padLookSpeed * dt;
    c.pitch = clamp(c.pitch - my * this.mouseSensitivity + act.look[1] * this.padLookSpeed * dt, -1.5, 1.5);
    const f = act.move[1], s = act.move[0], u = act.rise, run = act.run;
    const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
    const fwd = [-sy, 0, -cy], right = [cy, 0, -sy];
    if (this.mode === 'fly') {
      this.smoothY = 0;
      if (this.ctrl) this.ctrl.enabled = false; // the fly camera is not in the world
      const sp = this.flySpeed * (run ? 3 : 1) * dt, fw = c.forward();
      for (let k = 0; k < 3; k++) c.position[k] += (fw[k] * f + right[k] * s) * sp;
      c.position[1] += u * sp;
      return;
    }
    const ctrl = this.controller();
    ctrl.enabled = true;
    // the camera was moved from outside (place, setCamera, a cut): the capsule follows
    const want = [c.position[0], c.position[1] - this.eye - this.smoothY, c.position[2]], at = ctrl.position;
    if (Math.abs(want[0] - at[0]) + Math.abs(want[1] - at[1]) + Math.abs(want[2] - at[2]) > 1e-4) ctrl.teleport(want);
    const speed = run ? this.runSpeed : this.walkSpeed;
    let mvx = fwd[0] * f + right[0] * s, mvz = fwd[2] * f + right[2] * s;
    const l = Math.hypot(mvx, mvz), mag = Math.min(1, Math.hypot(f, s)); // keys: full speed; a stick: as far as it is pushed
    if (l > 0) { mvx *= mag / l; mvz *= mag / l; }
    const accel = this.grounded ? 14 : 3;
    this.vel[0] += (mvx * speed - this.vel[0]) * Math.min(1, accel * dt);
    this.vel[2] += (mvz * speed - this.vel[2]) * Math.min(1, accel * dt);
    const wasGrounded = this.grounded;
    if (this.grounded && act.jump) { this.vel[1] = this.jumpSpeed; this.grounded = false; ctrl.grounded = false; }
    this.vel[1] -= this.gravity * dt;
    const feet0 = ctrl.position[1], wantDy = this.vel[1] * dt;
    const r = ctrl.move([this.vel[0] * dt, wantDy, this.vel[2] * dt], dt);
    if (r.grounded && this.vel[1] <= 0) this.vel[1] = 0;
    if (r.ceiling && this.vel[1] > 0) this.vel[1] = 0;
    this.grounded = r.grounded;
    this.ground = r.grounded ? groundOf(r.ground) : null;
    // steps up and down move the camera smoothly (visual only)
    const rise = ctrl.position[1] - feet0 - wantDy;
    if (wasGrounded && r.grounded && Math.abs(rise) > 0.05) this.smoothY -= rise;
    this.smoothY *= Math.exp(-dt * 14);
    if (Math.abs(this.smoothY) < 1e-4) this.smoothY = 0;
    const p = ctrl.position;
    c.position = [p[0], p[1] + this.eye + this.smoothY, p[2]];
  }
  /** Pushes x,z out of box and cylinder collider records on the XZ plane (a simple helper; the capsule controller is the full tool). */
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

/** What a game sees as "the ground": the record of a placed asset's collider, a physics collider, or null for terrain. */
function groundOf(col) { return !col || col.terrain ? null : col.record || col; }

/** Is the point x,z inside the collider footprint grown by `pad`? */
export function inside(col, x, z, pad = 0) {
  if (col.type === 'cylinder') return Math.hypot(x - col.x, z - col.z) < col.radius + pad;
  const c = Math.cos(col.yaw), s = Math.sin(col.yaw);
  const lx = (x - col.x) * c - (z - col.z) * s, lz = (x - col.x) * s + (z - col.z) * c;
  return Math.abs(lx) <= col.hx + pad && Math.abs(lz) <= col.hz + pad;
}
