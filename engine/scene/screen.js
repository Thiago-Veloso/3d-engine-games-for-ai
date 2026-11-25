import { m4 } from '../core/math.js';
import { matrixOf } from '../render/batching.js';

export function toScreen(e, target, { camera = e.camera, offset = null, margin = null, local = false } = {}) {
  let p = target;
  if (typeof target === 'number') {
    const t = e.world.get(target, 'transform');
    if (!t) return null;
    p = t.position;
    if (offset && local) { p = m4.point(matrixOf(t), offset); offset = null; }
  }
  if (offset) p = [p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]];
  const r = e.canvas.getBoundingClientRect(), [vx, vy, vw, vh] = camera.rect ? camera.rect(r.width, r.height) : [0, 0, r.width, r.height];
  const f = camera.forward(), u = camera.up ? camera.up() : [0, 1, 0], s = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
  const d = [p[0] - camera.position[0], p[1] - camera.position[1], p[2] - camera.position[2]];
  const depth = d[0] * f[0] + d[1] * f[1] + d[2] * f[2], ortho = camera.projection === 'orthographic';
  const q = camera.project(p, vw / vh), behind = !q || (!ortho && depth <= (camera.near || 0.1));
  const zoom = Math.max(1, camera.zoom || 1), fov = camera.viewFov ? camera.viewFov() : camera.fov;
  const ppm = ortho ? vh / (Math.max(1e-3, camera.orthoSize || 20) / zoom) : depth > 1e-6 ? vh / (2 * depth * Math.tan(fov / 2)) : Infinity;
  let x, y;
  if (!behind) { x = vx + (q[0] * 0.5 + 0.5) * vw; y = vy + (0.5 - q[1] * 0.5) * vh; }
  else { const sx = d[0] * s[0] + d[1] * s[1] + d[2] * s[2], sy = d[0] * u[0] + d[1] * u[1] + d[2] * u[2], l = Math.hypot(sx, sy) || 1; x = vx + vw / 2 + (sx / l) * vw * 4; y = vy + vh / 2 - (sy / l) * vh * 4; }
  const onScreen = !behind && x >= vx && x <= vx + vw && y >= vy && y <= vy + vh;
  const out = { x, y, clientX: r.left + x, clientY: r.top + y, depth, behind, onScreen, pixelsPerMeter: ppm, distance: Math.hypot(d[0], d[1], d[2]) };
  if (margin !== null && margin !== undefined) {
    const cx = vx + vw / 2, cy = vy + vh / 2, hx = Math.max(1, vw / 2 - margin), hy = Math.max(1, vh / 2 - margin), dx = x - cx, dy = y - cy;
    const k = Math.max(Math.abs(dx) / hx, Math.abs(dy) / hy, 1e-9), clamped = !onScreen || k > 1;
    out.edge = { x: clamped ? cx + dx / Math.max(1, k) : x, y: clamped ? cy + dy / Math.max(1, k) : y, clamped, angle: Math.atan2(dy, dx) };
  }
  return out;
}
