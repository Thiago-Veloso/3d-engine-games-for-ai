import { m4, v3 } from '../core/math.js';

export class Wheel {
  constructor(el) { this.v = 0; el.addEventListener('wheel', (e) => { this.v += e.deltaY; e.preventDefault(); }, { passive: false }); }
  take() { const v = this.v; this.v = 0; return v; }
}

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

export function screenRay(e, clientX, clientY) {
  const r = e.canvas.getBoundingClientRect();
  const nx = ((clientX - r.left) / r.width) * 2 - 1, ny = 1 - ((clientY - r.top) / r.height) * 2;
  const c = e.camera, aspect = r.width / r.height;
  const view = m4.lookAt([0, 0, 0], c.forward());
  const inv = m4.invert(m4.mul(m4.perspective(c.viewFov ? c.viewFov() : c.fov, aspect, c.near, 5000), view));
  const near = m4.point(inv, [nx, ny, 0]), far = m4.point(inv, [nx, ny, 1]);
  return { origin: v3.add(c.position, near), dir: v3.norm(v3.sub(far, near)) };
}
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
export function pickCollider(e, clientX, clientY, maxDist = 1000) {
  const { origin, dir } = screenRay(e, clientX, clientY);
  const own = e.player?.ctrl?.collider;
  const h = e.physics.raycast(origin, dir, maxDist, { filter: (c) => !c.terrain && c !== own });
  return h ? { collider: h.collider.record || h.collider, point: h.point, distance: h.distance, normal: h.normal, body: h.body, entity: h.entity } : null;
}
