import { PS } from './skeleton.js';

const Q = new Float32Array(4), R = new Float32Array(3);

function rotvec(ax, ay, az, aw, bx, by, bz, bw, out) {
  let x = aw * -bx + ax * bw + ay * -bz - az * -by, y = aw * -by - ax * -bz + ay * bw + az * -bx, z = aw * -bz + ax * -by - ay * -bx + az * bw, w = aw * bw + ax * bx + ay * by + az * bz;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.hypot(x, y, z);
  if (s < 1e-9) { out[0] = out[1] = out[2] = 0; return out; }
  const ang = 2 * Math.atan2(s, w) / s;
  out[0] = x * ang; out[1] = y * ang; out[2] = z * ang; return out;
}

function quintic(x0, v0, t1, t) {
  if (t >= t1 || x0 <= 0) return 0;
  const a0 = (-8 * v0 * t1 - 20 * x0) / (t1 * t1);
  const A = -(a0 * t1 * t1 + 6 * v0 * t1 + 12 * x0) / (2 * t1 ** 5);
  const B = (3 * a0 * t1 * t1 + 16 * v0 * t1 + 30 * x0) / (2 * t1 ** 4);
  const C = -(3 * a0 * t1 * t1 + 12 * v0 * t1 + 20 * x0) / (2 * t1 ** 3);
  return Math.max(0, (((((A * t + B) * t + C) * t + a0 / 2) * t + v0) * t) + x0);
}

export class Inertializer {
  constructor(a) {
    const n = a.skeleton.count;
    this.a = a; this.n = n;
    this.out1 = new Float32Array(n * PS); this.out0 = new Float32Array(n * PS); this.dst0 = new Float32Array(n * PS);
    this.dir = new Float32Array(n * 9); this.x0 = new Float32Array(n * 3); this.v0 = new Float32Array(n * 3); this.t1 = new Float32Array(n * 3);
    this.has = 0; this.lastDt = 0; this.want = 0; this.duration = 0; this.t = 0; this.active = false; this.stage = 0;
  }
  save() { return { out1: this.out1.slice(), out0: this.out0.slice(), dst0: this.dst0.slice(), dir: this.dir.slice(), x0: this.x0.slice(), v0: this.v0.slice(), t1: this.t1.slice(), src: this.src && this.src.slice(), s: [this.has, this.lastDt, this.want, this.duration, this.t, this.active, this.stage] }; }
  load(d) { if (!d) { this.active = false; this.has = 0; return; } for (const k of ['out1', 'out0', 'dst0', 'dir', 'x0', 'v0', 't1']) this[k].set(d[k]); if (d.src) this.src = d.src.slice(); [this.has, this.lastDt, this.want, this.duration, this.t, this.active, this.stage] = d.s; }
  request(duration) { this.want = Math.max(this.want, duration); }
  apply(pose, dt) {
    if (this.want > 0 && this.has >= 1) this.start(pose, this.want, dt);
    this.want = 0;
    if (this.active) {
      if (this.stage === 1 && dt > 0) { this.velocities(pose, dt); this.t += dt; }
      else if (this.stage === 0) this.stage = 1;
      else if (dt > 0) this.t += dt;
      if (this.t >= this.duration) this.active = false;
      else this.offset(pose);
    }
    if (dt > 0) { this.out0.set(this.out1); this.out1.set(pose); this.lastDt = dt; this.has = Math.min(2, this.has + 1); }
    else if (this.has) this.out1.set(pose);
  }
  start(pose, duration, dt) {
    const n = this.n, D = this.dir, S = this.src || (this.src = new Float32Array(n * PS)), S1 = this.out1, S0 = this.out0, k0 = this.has >= 2 && this.lastDt > 0 ? dt / this.lastDt : 0;
    for (let i = 0; i < S.length; i++) S[i] = S1[i] + (S1[i] - S0[i]) * k0;
    for (let j = 0; j < n; j++) {
      const o = j * PS;
      if (k0 > 0) {
        rotvec(S1[o + 3], S1[o + 4], S1[o + 5], S1[o + 6], S0[o + 3], S0[o + 4], S0[o + 5], S0[o + 6], R);
        const m = Math.hypot(R[0], R[1], R[2]) * k0, h = m / 2, sn = m > 1e-9 ? Math.sin(h) / (m / k0) : 0;
        const qx = R[0] * sn, qy = R[1] * sn, qz = R[2] * sn, qw = Math.cos(h), bx = S1[o + 3], by = S1[o + 4], bz = S1[o + 5], bw = S1[o + 6];
        S[o + 3] = qw * bx + qx * bw + qy * bz - qz * by; S[o + 4] = qw * by - qx * bz + qy * bw + qz * bx; S[o + 5] = qw * bz + qx * by - qy * bx + qz * bw; S[o + 6] = qw * bw - qx * bx - qy * by - qz * bz;
      } else { S[o + 3] = S1[o + 3]; S[o + 4] = S1[o + 4]; S[o + 5] = S1[o + 5]; S[o + 6] = S1[o + 6]; }
    }
    this.dst0.set(pose);
    for (let j = 0; j < n; j++) {
      const o = j * PS;
      for (let c = 0; c < 3; c++) {
        let vx, vy, vz;
        if (c === 0) { vx = S[o] - pose[o]; vy = S[o + 1] - pose[o + 1]; vz = S[o + 2] - pose[o + 2]; }
        else if (c === 1) { rotvec(S[o + 3], S[o + 4], S[o + 5], S[o + 6], pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6], R); vx = R[0]; vy = R[1]; vz = R[2]; }
        else { vx = S[o + 7] - pose[o + 7]; vy = S[o + 8] - pose[o + 8]; vz = S[o + 9] - pose[o + 9]; }
        const m = Math.hypot(vx, vy, vz), k = j * 3 + c;
        this.x0[k] = m; this.v0[k] = 0; this.t1[k] = duration;
        if (m > 1e-7) { D[k * 3] = vx / m; D[k * 3 + 1] = vy / m; D[k * 3 + 2] = vz / m; } else { D[k * 3] = D[k * 3 + 1] = D[k * 3 + 2] = 0; this.x0[k] = 0; }
      }
    }
    this.duration = duration; this.t = 0; this.active = true; this.stage = 0;
  }
  velocities(pose, dt) {
    const n = this.n, S1 = this.out1, S0 = this.out0, P = this.dst0, D = this.dir, sdt = this.has >= 2 && this.lastDt > 0 ? this.lastDt : 0;
    for (let j = 0; j < n; j++) {
      const o = j * PS;
      for (let c = 0; c < 3; c++) {
        const k = j * 3 + c; if (this.x0[k] <= 0) continue;
        let sv = [0, 0, 0], dv;
        if (c === 1) {
          if (sdt) { rotvec(S1[o + 3], S1[o + 4], S1[o + 5], S1[o + 6], S0[o + 3], S0[o + 4], S0[o + 5], S0[o + 6], R); sv = [R[0] / sdt, R[1] / sdt, R[2] / sdt]; }
          rotvec(pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6], P[o + 3], P[o + 4], P[o + 5], P[o + 6], R); dv = [R[0] / dt, R[1] / dt, R[2] / dt];
        } else {
          const b = c === 0 ? o : o + 7;
          if (sdt) sv = [(S1[b] - S0[b]) / sdt, (S1[b + 1] - S0[b + 1]) / sdt, (S1[b + 2] - S0[b + 2]) / sdt];
          dv = [(pose[b] - P[b]) / dt, (pose[b + 1] - P[b + 1]) / dt, (pose[b + 2] - P[b + 2]) / dt];
        }
        let v = (sv[0] - dv[0]) * D[k * 3] + (sv[1] - dv[1]) * D[k * 3 + 1] + (sv[2] - dv[2]) * D[k * 3 + 2];
        if (v > 0) v = 0;
        this.v0[k] = v;
        if (v < 0) this.t1[k] = Math.min(this.duration, -5 * this.x0[k] / v);
      }
    }
    this.stage = 2;
  }
  offset(pose) {
    const n = this.n, D = this.dir, t = this.t;
    for (let j = 0; j < n; j++) {
      const o = j * PS;
      for (let c = 0; c < 3; c++) {
        const k = j * 3 + c; if (this.x0[k] <= 0) continue;
        const m = quintic(this.x0[k], this.v0[k], this.t1[k], t); if (m <= 0) continue;
        const dx = D[k * 3] * m, dy = D[k * 3 + 1] * m, dz = D[k * 3 + 2] * m;
        if (c === 0) { pose[o] += dx; pose[o + 1] += dy; pose[o + 2] += dz; }
        else if (c === 2) { pose[o + 7] += dx; pose[o + 8] += dy; pose[o + 9] += dz; }
        else {
          const h = m / 2, s = Math.sin(h) / m;
          Q[0] = dx * s; Q[1] = dy * s; Q[2] = dz * s; Q[3] = Math.cos(h);
          const bx = pose[o + 3], by = pose[o + 4], bz = pose[o + 5], bw = pose[o + 6];
          pose[o + 3] = Q[3] * bx + Q[0] * bw + Q[1] * bz - Q[2] * by; pose[o + 4] = Q[3] * by - Q[0] * bz + Q[1] * bw + Q[2] * bx;
          pose[o + 5] = Q[3] * bz + Q[0] * by - Q[1] * bx + Q[2] * bw; pose[o + 6] = Q[3] * bw - Q[0] * bx - Q[1] * by - Q[2] * bz;
        }
      }
    }
  }
}
