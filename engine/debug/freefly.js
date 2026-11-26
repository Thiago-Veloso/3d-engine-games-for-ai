const HINT = 'voo livre: WASD, Q/E, arraste p/ olhar, Shift rápido';

export class FreeFly {
  constructor(e) {
    this.e = e; this.speed = 3; this.fast = 8 / 3; this.accel = 6; this.lookDamp = 18; this.turnRate = 1.6; this.sens = 0.0035;
    this.vel = [0, 0, 0]; this.yaw = null; this.pitch = 0; this.dx = 0; this.dy = 0; this.drag = false;
    const c = e.canvas;
    c.addEventListener('mousedown', (ev) => { if (ev.button === 0) this.drag = true; });
    addEventListener('mouseup', (ev) => { if (ev.button === 0) this.drag = false; });
    addEventListener('blur', () => { this.drag = false; });
    addEventListener('mousemove', (ev) => { if (this.drag) { this.dx += ev.movementX; this.dy += ev.movementY; } });
    c.addEventListener('wheel', (ev) => { this.speed = Math.min(40, Math.max(0.5, this.speed * (ev.deltaY < 0 ? 1.15 : 1 / 1.15))); this.note(this.speed.toFixed(1) + ' m/s'); }, { passive: true });
    if (e.debugKeys) e.debugKeys = { ...e.debugKeys, fly: null, record: null };
    this.hint = document.createElement('div');
    this.hint.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:50;font:12px system-ui,sans-serif;color:#fff;background:rgba(0,0,0,.45);padding:4px 8px;border-radius:4px;pointer-events:none;transition:opacity 1.2s';
    document.body.appendChild(this.hint);
    this.note(HINT, 6000);
  }

  note(text, ms = 1500) {
    this.hint.textContent = text; this.hint.style.opacity = '1';
    clearTimeout(this.timer); this.timer = setTimeout(() => { this.hint.style.opacity = '0'; }, ms);
  }

  update(dt) {
    const e = this.e, c = e.camera, k = (code) => e.input.down(code);
    e.input.pointerLock = false;
    if (document.pointerLockElement) document.exitPointerLock();
    if (e.player.ctrl) e.player.ctrl.enabled = false;
    if (this.yaw === null) { this.yaw = c.yaw; this.pitch = c.pitch; }
    dt = Math.min(dt, 0.1);
    const turn = this.turnRate * dt;
    this.yaw += (k('ArrowLeft') - k('ArrowRight')) * turn - this.dx * this.sens;
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + (k('ArrowUp') - k('ArrowDown')) * turn - this.dy * this.sens));
    this.dx = 0; this.dy = 0;
    const a = 1 - Math.exp(-this.lookDamp * dt);
    c.yaw += (this.yaw - c.yaw) * a; c.pitch += (this.pitch - c.pitch) * a;
    const f = c.forward(), r = [Math.cos(c.yaw), 0, -Math.sin(c.yaw)];
    const mf = k('KeyW') - k('KeyS'), mr = k('KeyD') - k('KeyA'), mu = (k('KeyE') || k('Space')) - (k('KeyQ') || k('KeyC'));
    const sp = this.speed * (k('ShiftLeft') || k('ShiftRight') ? this.fast : 1);
    const want = [0, 1, 2].map((i) => (f[i] * mf + r[i] * mr + (i === 1 ? mu : 0)));
    const len = Math.hypot(...want) || 1;
    const b = 1 - Math.exp(-this.accel * dt);
    for (let i = 0; i < 3; i++) { this.vel[i] += ((want[i] / len) * sp - this.vel[i]) * b; c.position[i] += this.vel[i] * dt; }
  }
}
