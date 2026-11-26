import { lin, mix } from './stone.js';

export { lin, mix };

export const BEND_SLOTS = 3;

const bendTerm = (k) => `{ let b = mat.user[${k}]; let d = origin.xz + (wp.xz - origin.xz) * 0.3 - b.xz; let l = length(d); let f = (1.0 - smoothstep(0.0, mat.user[3].x, l)) * b.w; if (l > 0.001) { push += d / l * f; } }`;

export const BEND_SHADER = {
  vertex: `let h = clamp(local.y, 0.0, 1.6); var push = vec2f(0.0); ${[0, 1, 2].map(bendTerm).join(' ')} let pl = length(push); if (pl > 0.0001) { let m = min(pl * mat.user[3].y, 0.85) * h; let dir = push / pl; wp.x += dir.x * m; wp.z += dir.y * m; wp.y -= (h - sqrt(max(h * h - m * m, 0.0))) + m * mat.user[3].z * 0.3; }`,
};

export const BEND_DEFAULT = [0, -100, 0, 0, 0, -100, 0, 0, 0, -100, 0, 0, 0.8, 1.1, 0.4, 0];

export function plantMaterial(name, extra = {}) {
  return { name, color: '#ffffff', roughness: 0.72, specular: 0.35, wind: 1, params: [...BEND_DEFAULT], shader: BEND_SHADER, ...extra };
}

export function quatTo(n) {
  const c = Math.max(-1, Math.min(1, n[1]));
  const axis = [n[2], 0, -n[0]];
  const l = Math.hypot(axis[0], axis[2]);
  if (l < 1e-6) return c > 0 ? [0, 0, 0, 1] : [1, 0, 0, 0];
  const a = Math.acos(c), s = Math.sin(a / 2);
  return [axis[0] / l * s, 0, axis[2] / l * s, Math.cos(a / 2)];
}

export function blade(kit, { width, height, thick = 0.01, taper = 0.7, color0, color1, twist = 0, tilt = [0, 0], yaw = 0, at = [0, 0, 0] }) {
  const m = kit.box(width, height, thick).translate(0, height / 2, 0);
  m.deform(([x, y, z]) => [x * (1 - (1 - taper) * (y / height)), y, z]);
  return m
    .colorize((p) => { const t = Math.min(1, Math.max(0, p[1] / height)); const c = mix(color0, color1, Math.min(1, t * 2.2)); return [c[0], c[1], c[2], 0]; })
    .rotate(0, twist, 0)
    .rotate(tilt[0], 0, tilt[1])
    .rotate(0, yaw, 0)
    .translate(at[0], at[1], at[2]);
}

export function windWeights(mesh, height, strength = 1) {
  return mesh.wind((p) => strength * Math.pow(Math.min(1, Math.max(0, p[1] / height)), 1.6));
}
