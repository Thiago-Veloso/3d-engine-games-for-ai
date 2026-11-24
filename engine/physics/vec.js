// Small vector, quaternion and 3x3 matrix helpers for the physics code (plain arrays; mat3 is row-major, 9 numbers).
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const madd = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const len2 = (a) => a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
export const norm = (a) => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0]; };
export const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const neg = (a) => [-a[0], -a[1], -a[2]];

/** Two unit vectors perpendicular to n and to each other. */
export function basis(n) {
  const t = Math.abs(n[0]) > 0.57735 ? [n[1], -n[0], 0] : [0, n[2], -n[1]];
  const t1 = norm(t);
  return [t1, cross(n, t1)];
}

// ---------- quaternions [x, y, z, w] ----------
export const qid = () => [0, 0, 0, 1];
export function qmul(a, b) {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}
export const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];
export function qnorm(q) { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; }
export function qrot(q, v) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
export const qinvrot = (q, v) => qrot(qconj(q), v);
export function qaxis(axis, angle) { const s = Math.sin(angle / 2), n = norm(axis); return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)]; }
/** Euler degrees [x, y, z] applied Y, then X, then Z (the engine's transform.rotation convention). */
export function qeuler(r) {
  const D = Math.PI / 180;
  return qmul(qmul(qaxis([0, 1, 0], (r[1] || 0) * D), qaxis([1, 0, 0], (r[0] || 0) * D)), qaxis([0, 0, 1], (r[2] || 0) * D));
}
/** Inverse of qeuler: quaternion -> Euler degrees [x, y, z] (Y, then X, then Z). */
export function eulerOf(q) {
  const m = m3q(q), R = 180 / Math.PI;
  const sx = -m[5]; // m12
  const x = Math.asin(Math.max(-1, Math.min(1, sx)));
  let y, z;
  if (Math.abs(sx) < 0.99999) { y = Math.atan2(m[2], m[8]); z = Math.atan2(m[3], m[4]); }
  else { y = Math.atan2(-m[6], m[0]); z = 0; }
  return [x * R, y * R, z * R];
}
/** Rotation (as a quaternion) from a transform.rotation: Euler degrees [x, y, z] or a quaternion [x, y, z, w]. */
export const qof = (r) => (!r ? [0, 0, 0, 1] : r.length === 4 ? qnorm(r) : qeuler(r));
export function qslerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = 1;
  if (d < 0) { d = -d; s = -1; }
  if (d > 0.9995) return qnorm([a[0] + (s * b[0] - a[0]) * t, a[1] + (s * b[1] - a[1]) * t, a[2] + (s * b[2] - a[2]) * t, a[3] + (s * b[3] - a[3]) * t]);
  const th = Math.acos(d), sn = Math.sin(th), wa = Math.sin((1 - t) * th) / sn, wb = (s * Math.sin(t * th)) / sn;
  return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb, a[3] * wa + b[3] * wb];
}
/** Integrates angular velocity w over h seconds. */
export function qintegrate(q, w, h) {
  const hx = w[0] * h * 0.5, hy = w[1] * h * 0.5, hz = w[2] * h * 0.5;
  return qnorm([q[0] + hx * q[3] + hy * q[2] - hz * q[1], q[1] + hy * q[3] + hz * q[0] - hx * q[2], q[2] + hz * q[3] + hx * q[1] - hy * q[0], q[3] - hx * q[0] - hy * q[1] - hz * q[2]]);
}

// ---------- mat3 (row-major) ----------
/** Rotation matrix of a quaternion. */
export function m3q(q) {
  const [x, y, z, w] = q, x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [1 - (yy + zz), xy - wz, xz + wy, xy + wz, 1 - (xx + zz), yz - wx, xz - wy, yz + wx, 1 - (xx + yy)];
}
export const m3v = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
export function m3mul(a, b) {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}
export const m3t = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
/** R * M * R^T (a body-frame tensor to world). */
export const m3rot = (R, M) => m3mul(m3mul(R, M), m3t(R));
export function m3inv(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-30) return [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const s = 1 / det;
  return [A * s, -(b * i - c * h) * s, (b * f - c * e) * s, B * s, (a * i - c * g) * s, -(a * f - c * d) * s, C * s, -(a * h - b * g) * s, (a * e - b * d) * s];
}
export const m3add = (a, b) => a.map((v, k) => v + b[k]);
/** Skew matrix [r]x so that [r]x v = r x v. */
export const skew = (r) => [0, -r[2], r[1], r[2], 0, -r[0], -r[1], r[0], 0];
