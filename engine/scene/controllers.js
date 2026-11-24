// Input helpers and screen picking for the game's own controllers. The engine runs one active controller: the built-in
// first-person walker / fly camera (player.js) or the game's object with update(dt, input, engine) (scene.controller).
import { m4, v3 } from '../core/math.js';

/** Mouse wheel accumulator (positive = scroll down / away). */
export class Wheel {
  constructor(el) { this.v = 0; el.addEventListener('wheel', (e) => { this.v += e.deltaY; e.preventDefault(); }, { passive: false }); }
  take() { const v = this.v; this.v = 0; return v; }
}

/** Mouse buttons, cursor position and drag deltas while a button is held. */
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
/** Nearest collider record hit by a screen ray. */
export function pickCollider(e, clientX, clientY, maxDist = 1000) {
  const { origin: o, dir: d } = screenRay(e, clientX, clientY);
  let best = null, bestT = maxDist;
  for (const c of e.colliders.alongRay(o, d, maxDist)) {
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
