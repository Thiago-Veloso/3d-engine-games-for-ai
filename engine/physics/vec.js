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

export function basis(n) {
  const t = Math.abs(n[0]) > 0.57735 ? [n[1], -n[0], 0] : [0, n[2], -n[1]];
  const t1 = norm(t);
  return [t1, cross(n, t1)];
}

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
export function qeuler(r) {
  const D = Math.PI / 180;
  return qmul(qmul(qaxis([0, 1, 0], (r[1] || 0) * D), qaxis([1, 0, 0], (r[0] || 0) * D)), qaxis([0, 0, 1], (r[2] || 0) * D));
}
export function eulerOf(q) {
  const m = m3q(q), R = 180 / Math.PI;
  const sx = -m[5];
  const x = Math.asin(Math.max(-1, Math.min(1, sx)));
  let y, z;
  if (Math.abs(sx) < 0.99999) { y = Math.atan2(m[2], m[8]); z = Math.atan2(m[3], m[4]); }
  else { y = Math.atan2(-m[6], m[0]); z = 0; }
  return [x * R, y * R, z * R];
}
export const qof = (r) => (!r ? [0, 0, 0, 1] : r.length === 4 ? qnorm(r) : qeuler(r));
export function qslerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = 1;
  if (d < 0) { d = -d; s = -1; }
  if (d > 0.9995) return qnorm([a[0] + (s * b[0] - a[0]) * t, a[1] + (s * b[1] - a[1]) * t, a[2] + (s * b[2] - a[2]) * t, a[3] + (s * b[3] - a[3]) * t]);
  const th = Math.acos(d), sn = Math.sin(th), wa = Math.sin((1 - t) * th) / sn, wb = (s * Math.sin(t * th)) / sn;
  return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb, a[3] * wa + b[3] * wb];
}
export function qintegrate(q, w, h) {
  const hx = w[0] * h * 0.5, hy = w[1] * h * 0.5, hz = w[2] * h * 0.5;
  return qnorm([q[0] + hx * q[3] + hy * q[2] - hz * q[1], q[1] + hy * q[3] + hz * q[0] - hx * q[2], q[2] + hz * q[3] + hx * q[1] - hy * q[0], q[3] - hx * q[0] - hy * q[1] - hz * q[2]]);
}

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
export const m3rot = (R, M) => m3mul(m3mul(R, M), m3t(R));
export function m3inv(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-30) return [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const s = 1 / det;
  return [A * s, -(b * i - c * h) * s, (b * f - c * e) * s, B * s, (a * i - c * g) * s, -(a * f - c * d) * s, C * s, -(a * h - b * g) * s, (a * e - b * d) * s];
}
export const m3add = (a, b) => a.map((v, k) => v + b[k]);
export const skew = (r) => [0, -r[2], r[1], r[2], 0, -r[0], -r[1], r[0], 0];

export function qstep(q, w, h) {
  const hx = w[0] * h * 0.5, hy = w[1] * h * 0.5, hz = w[2] * h * 0.5, x = q[0], y = q[1], z = q[2], s = q[3];
  const a = x + hx * s + hy * z - hz * y, b = y + hy * s + hz * x - hx * z, c = z + hz * s + hx * y - hy * x, d = s - hx * x - hy * y - hz * z;
  const l = 1 / (Math.sqrt(a * a + b * b + c * c + d * d) || 1);
  q[0] = a * l; q[1] = b * l; q[2] = c * l; q[3] = d * l;
}
export function m3qTo(m, q) {
  const x = q[0], y = q[1], z = q[2], w = q[3], x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  m[0] = 1 - (yy + zz); m[1] = xy - wz; m[2] = xz + wy; m[3] = xy + wz; m[4] = 1 - (xx + zz); m[5] = yz - wx; m[6] = xz - wy; m[7] = yz + wx; m[8] = 1 - (xx + yy);
  return m;
}
export function m3rotTo(o, R, M) {
  const r0 = R[0], r1 = R[1], r2 = R[2], r3 = R[3], r4 = R[4], r5 = R[5], r6 = R[6], r7 = R[7], r8 = R[8];
  const a0 = r0 * M[0] + r1 * M[3] + r2 * M[6], a1 = r0 * M[1] + r1 * M[4] + r2 * M[7], a2 = r0 * M[2] + r1 * M[5] + r2 * M[8];
  const a3 = r3 * M[0] + r4 * M[3] + r5 * M[6], a4 = r3 * M[1] + r4 * M[4] + r5 * M[7], a5 = r3 * M[2] + r4 * M[5] + r5 * M[8];
  const a6 = r6 * M[0] + r7 * M[3] + r8 * M[6], a7 = r6 * M[1] + r7 * M[4] + r8 * M[7], a8 = r6 * M[2] + r7 * M[5] + r8 * M[8];
  o[0] = a0 * r0 + a1 * r1 + a2 * r2; o[1] = a0 * r3 + a1 * r4 + a2 * r5; o[2] = a0 * r6 + a1 * r7 + a2 * r8;
  o[3] = a3 * r0 + a4 * r1 + a5 * r2; o[4] = a3 * r3 + a4 * r4 + a5 * r5; o[5] = a3 * r6 + a4 * r7 + a5 * r8;
  o[6] = a6 * r0 + a7 * r1 + a8 * r2; o[7] = a6 * r3 + a7 * r4 + a8 * r5; o[8] = a6 * r6 + a7 * r7 + a8 * r8;
  return o;
}
