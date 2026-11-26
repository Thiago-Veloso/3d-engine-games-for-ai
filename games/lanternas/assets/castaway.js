const TEX = '/games/lanternas/textures/castaway.js';
const ISLAND = '/games/lanternas/textures/island.js';
const DEG = Math.PI / 180;

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => mul(a, 1 / Math.hypot(...a));
const perp = (v, axis) => unit(sub(v, mul(axis, dot(v, axis))));
const sstep = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

const SHOULDER = [0.19, 1.44, -0.015], ELBOW_L = [0.24, 1.15, -0.04], WRIST_L = [0.3, 0.98, 0.15];
const ELBOW_R = [-0.235, 1.15, -0.035], WRIST_R = [-0.27, 0.89, 0.012];

function handFrame(wrist, elbow, side, fist) {
  const F = unit(sub(wrist, elbow));
  if (fist) {
    const T = unit(cross(F, [0, 1, 0]));
    return { W: wrist, F, T, P: unit(cross(F, T)) };
  }
  const P = perp([-side, 0, 0], F);
  let T = unit(cross(F, P));
  if (T[2] < 0) T = mul(T, -1);
  return { W: wrist, F, T, P };
}
const LH = handFrame(WRIST_L, ELBOW_L, 1, true), RH = handFrame(WRIST_R, ELBOW_R, -1, false);
const at = (h, f, t, n) => add(add(add(h.W, mul(h.F, f)), mul(h.T, t)), mul(h.P, n));
const GRIP = at(LH, 0.086, 0, 0.018);
const LANTERN_DROP = 0.167;

export const lanternHand = [GRIP[0], GRIP[1] - LANTERN_DROP, GRIP[2]];

export const joints = [
  { name: 'hips', at: [0, 0.95, 0] },
  { name: 'spine', parent: 'hips', at: [0, 1.1, -0.01] },
  { name: 'neck', parent: 'spine', at: [0, 1.47, -0.025] },
  { name: 'head', parent: 'neck', at: [0, 1.56, -0.015], tail: [0, 1.76, -0.01] },
  { name: 'thigh.L', parent: 'hips', at: [0.095, 0.91, 0] },
  { name: 'shin.L', parent: 'thigh.L', at: [0.1, 0.5, 0.012] },
  { name: 'foot.L', parent: 'shin.L', at: [0.105, 0.09, -0.012], tail: [0.12, 0.03, 0.15] },
  { name: 'thigh.R', parent: 'hips', at: [-0.095, 0.91, 0] },
  { name: 'shin.R', parent: 'thigh.R', at: [-0.1, 0.5, 0.012] },
  { name: 'foot.R', parent: 'shin.R', at: [-0.105, 0.09, -0.012], tail: [-0.12, 0.03, 0.15] },
  { name: 'arm.L', parent: 'spine', at: SHOULDER },
  { name: 'forearm.L', parent: 'arm.L', at: ELBOW_L },
  { name: 'hand.L', parent: 'forearm.L', at: WRIST_L, tail: at(LH, 0.095, 0, 0) },
  { name: 'lantern', parent: 'hand.L', at: GRIP, tail: lanternHand },
  { name: 'arm.R', parent: 'spine', at: [-SHOULDER[0], SHOULDER[1], SHOULDER[2]] },
  { name: 'forearm.R', parent: 'arm.R', at: ELBOW_R },
  { name: 'hand.R', parent: 'forearm.R', at: WRIST_R, tail: at(RH, 0.095, 0, 0) },
];
const J = Object.fromEntries(joints.map((j) => [j.name, j.at]));

const FOLDS = `
const ax = p.b[0] - p.a[0], ay = p.b[1] - p.a[1], az = p.b[2] - p.a[2];
const L = Math.hypot(ax, ay, az), ux = ax / L, uy = ay / L, uz = az / L;
const px = x - p.a[0], py = y - p.a[1], pz = z - p.a[2];
const s = px * ux + py * uy + pz * uz, t = s / L;
if (t < -0.35 || t > 1.35) return 0;
const qx = px - ux * s, qy = py - uy * s, qz = pz - uz * s;
const e = p.e, fx = uy * e[2] - uz * e[1], fy = uz * e[0] - ux * e[2], fz = ux * e[1] - uy * e[0];
const ang = Math.atan2(qx * fx + qy * fy + qz * fz, qx * e[0] + qy * e[1] + qz * e[2]);
let d = 0;
for (const r of p.rings) { const k = (t - r[0]) / r[1]; d -= r[2] * Math.exp(-k * k) * (1 - r[3] + r[3] * (0.5 + 0.5 * Math.cos(ang - r[4]))); }
if (p.spiral) {
  const sp = p.spiral, m = Math.min(Math.max((t - sp[3]) / 0.12, 0), 1) * Math.min(Math.max((sp[4] - t) / 0.12, 0), 1);
  d -= sp[0] * m * (Math.abs(Math.sin(s * sp[1] + ang * sp[2] + (Math.sin(x * 23.1 + y * 17.3 + p.seed) * Math.sin(z * 19.7 - y * 11.1 + p.seed * 1.3)) * 1.4)) - 0.35);
}
return d;`;

const SKIRT = `
const t = (p.top - y) / (p.top - p.hem);
const tc = Math.min(Math.max(t, 0), 1.2);
const rx = p.rx0 + (p.rx1 - p.rx0) * tc - p.inset, rz = p.rz0 + (p.rz1 - p.rz0) * tc - p.inset;
const zc = z - p.cz;
const a = Math.atan2(x, zc);
const w = Math.sin(a * 3 + y * 2.3 + p.seed) * 0.6 + Math.sin(a * 5.3 - y * 4.1 + p.seed * 2.1) * 0.4;
const v = Math.abs(Math.sin((a * p.n + w * 2.4 + p.ph) * 0.5));
const fold = p.amp * Math.pow(Math.max(tc, 0), 1.3) * (v - 0.62) * (1 - 0.45 * Math.max(Math.cos(a), 0));
const kx = x / rx, kz = zc / rz, k = Math.hypot(kx, kz) || 1e-6;
const gk = Math.hypot(kx / rx, kz / rz) / k;
let d = (k - 1) * k / (gk * k) - fold;
const hem = p.hem + p.hemDrop + 0.012 * (Math.sin(a * 3.1 + p.seed * 1.7) * 0.6 + Math.sin(a * 7.3 + p.seed) * 0.4) + 0.022 * Math.max(Math.cos(a), 0);
return Math.max(d, hem - y, y - p.top);`;

const SLIT = `
const w = p.w * Math.min(Math.max((p.top - y) / (p.top - p.hem), 0), 1.3);
return Math.max(Math.abs(x - p.x) - w * 0.5, y - p.top, p.side * (p.z - z));`;

const BRIM = `
const dx = x - p.c[0], dz = z - p.c[2];
const r = Math.hypot(dx, dz * p.e);
const th = Math.atan2(dx, dz);
const b = 0.5 - 0.5 * Math.cos(th);
const bb = b * b * (3 - 2 * b);
const W = p.wf + (p.wb - p.wf) * Math.pow(b, p.wp);
const s = p.sf + (p.sb - p.sf) * Math.pow(b, p.sp);
const y0 = p.yf + (p.yb - p.yf) * bb;
const u = r - p.r0, uc = Math.min(Math.max(u, 0), W);
const fl = p.flare * bb * bb;
const h = y0 - s * u + fl * uc * uc + p.wave * Math.sin(th * 5 + 0.7) * uc;
const sl = s - 2 * fl * uc + p.wave * Math.sin(th * 5 + 0.7);
const g = Math.sqrt(1 + sl * sl);
const t = p.t + p.bead * Math.min(Math.max(1 - (W - u) / 0.01, 0), 1);
const sheet = Math.abs(y - h) / g - t * 0.5;
const wv = p.wave * Math.sin(th * 5 + 0.7);
const hW = y0 - s * W + fl * W * W + wv * W, sW = s - 2 * fl * W + wv, gW = Math.sqrt(1 + sW * sW);
const e2 = Math.max(((u - W) - sW * (y - hW)) / gW, p.r0 * 0.5 - r);
return Math.hypot(Math.max(sheet, 0), Math.max(e2, 0)) + Math.min(Math.max(sheet, e2), 0);`;

const COAT_SHAPE = `
if (y < p.belt - 0.25 || y > 1.6) return 0;
const g = (y - p.belt) / 0.03, pin = Math.exp(-g * g);
const a = Math.atan2(x, z);
const gat = Math.exp(-(((y - p.belt) / 0.075) ** 2)) * (1 - pin * 0.8);
const back = Math.exp(-(((y - 1.22) / 0.12) ** 2)) * Math.max(-Math.cos(a), 0);
return p.pinch * pin - p.gather * gat * (Math.abs(Math.sin(a * 8 + (Math.sin(x * 21 + z * 13 + p.seed) * 0.6 + Math.sin(y * 9 - x * 17 + p.seed * 1.9) * 0.4) * 1.6)) - 0.4)
  - p.drape * back * (Math.abs(Math.sin(x * 38 + (Math.sin(y * 19 + z * 11 + p.seed) * 0.6 + Math.sin(x * 13 - y * 7 + p.seed * 2.3) * 0.4) * 1.5)) - 0.4);`;

const SEAMS = `
let d = 0;
const groove = (q, w, depth) => depth * Math.exp(-(q / w) * (q / w));
if (z < 0 && y > p.hem && y < 1.42) d += groove(x, 0.002, p.seam);
const ax = Math.abs(x);
if (ax > 0.1 && y < 1.3 && y > p.hem) d += groove(z + 0.005, 0.0022, p.seam);
if (y > 1.36 && ax > 0.06 && ax < 0.2) d += groove(z + 0.012, 0.002, p.seam);
for (const sh of p.arms) {
  const qx = x - sh[0], qy = y - sh[1], qz = z - sh[2], dist = Math.hypot(qx, qy, qz);
  if (dist < 0.14 && qx * Math.sign(sh[0]) > -0.01) d += groove(dist - 0.088, 0.002, p.seam);
}
for (const c of p.cuffs) {
  const q = (x - c[0]) * c[3] + (y - c[1]) * c[4] + (z - c[2]) * c[5];
  const rr = Math.hypot(x - c[0] - c[3] * q, y - c[1] - c[4] * q, z - c[2] - c[5] * q);
  if (rr < 0.09) { d += groove(q, 0.0018, p.seam * 0.8); d += groove(q + 0.012, 0.0012, p.seam * 0.5); }
}
if (y < p.hem + 0.1) { d += groove(y - p.hem - 0.028, 0.0015, p.seam * 0.7); d += groove(y - p.hem - 0.036, 0.0012, p.seam * 0.5); }
if (z > 0.05 && Math.abs(x - p.placket) < 0.03) d += groove(x - p.placket - 0.012, 0.0014, p.seam * 0.6);
return d;`;

const HAT_DETAIL = `
let d = 0;
const dx = x - p.c[0], dz = z - p.c[2];
const a = Math.atan2(dx, dz);
if (y > p.crownBase) {
  const s = Math.abs(Math.sin(a * 3));
  d += p.seam * Math.exp(-(((s * Math.hypot(dx, dz)) / 0.002) ** 2));
} else {
  const r = Math.hypot(dx, dz * p.e), b = 0.5 - 0.5 * Math.cos(a);
  const u = r - p.r0, W = p.wf + (p.wb - p.wf) * Math.pow(b, p.wp);
  for (const k of p.rows) { const q = W - k; if (q > 0.008) d += p.seam * 0.7 * Math.exp(-(((u - q) / 0.0016) ** 2)); }
}
const n = N3(x * 40, y * 40, z * 40, p.seed);
d += p.crk * Math.exp(-((n / 0.08) ** 2));
return d;`;

const KNIT = `
const n = N3(x * 18, y * 18, z * 18, p.seed);
const rib = Math.abs(Math.sin((x * p.ax[0] + y * p.ax[1] + z * p.ax[2]) * p.freq + n * 0.6));
return -p.amp * (rib - 0.5) + p.fuzz * N3(x * 260, y * 260, z * 260, p.seed + 1);`;

const STRANDS = `
const w = N3(x * 20, y * 20, z * 20, p.seed);
const s = Math.abs(Math.sin((x * p.ax[0] + z * p.ax[2]) * p.freq + w * 3 + y * p.twist));
return -p.amp * (s - 0.5) + p.fine * N3(x * 300, y * 120, z * 300, p.seed + 2);`;

function headShape(sdf) {
  const pl = (n, at) => { const l = Math.hypot(...n), u = n.map((c) => c / l); return sdf.plane(u, dot(u, at)); };
  const pair = (f) => f(1).union(f(-1));
  const cran = sdf.ellipsoid(0.08, 0.087, 0.1).move(0, 1.672, -0.014).intersect(sdf.plane([0, 1, 0], 1.734), 0.01).color('#fff2e6');
  const jaw = sdf.ellipsoid(0.064, 0.058, 0.072).move(0, 1.565, 0.01).color('#f6e2d6');
  const jawSides = pair((s) => sdf.ellipsoid(0.022, 0.03, 0.03).move(s * 0.052, 1.56, -0.012));
  const chin = sdf.ellipsoid(0.027, 0.022, 0.024).move(0, 1.522, 0.058);
  const midface = sdf.ellipsoid(0.061, 0.036, 0.031).move(0, 1.613, 0.054).color('#f8dccc');
  const cheekbones = pair((s) => sdf.ellipsoid(0.017, 0.0075, 0.011).rotate(0, s * 34, s * -14).move(s * 0.05, 1.629, 0.06)).color('#f4cfbf');
  const cheeks = pair((s) => sdf.ellipsoid(0.017, 0.014, 0.01).move(s * 0.04, 1.607, 0.071)).color('#eeb29e');
  const brows = pair((s) => sdf.roundCone([s * 0.009, 1.663, 0.089], [s * 0.053, 1.667, 0.068], 0.0088, 0.0056)).color('#f8e6da');
  const glabella = sdf.ellipsoid(0.012, 0.011, 0.008).move(0, 1.664, 0.089);
  const sockets = pair((s) => sdf.sphere(0.0158).move(s * 0.032, 1.6455, 0.0925));
  const bags = pair((s) => sdf.ellipsoid(0.0135, 0.0042, 0.006).rotate(0, 0, s * -9).move(s * 0.0325, 1.6322, 0.0738)).color('#dccdd0');
  const lid = (s) => {
    const c = [s * 0.032, 1.645, 0.068];
    return sdf.sphere(0.0151).move(...c).intersect(pl([0, -1, -0.3], [0, 1.6474, 0.08]))
      .union(sdf.sphere(0.015).move(...c).intersect(pl([0, 1, -0.2], [0, 1.6404, 0.08])));
  };
  const lids = pair(lid).color('#ecc8bc');
  const lidCrease = pair((s) => sdf.torus(0.0104, 0.0011).rotate(90, 0, 0).move(s * 0.032, 1.6448, 0.0792)
    .intersect(sdf.plane([0, -1, 0], -1.6515)));
  const bridge = sdf.box(0.03, 0.054, 0.05, { radius: 0.002 }).move(0, 1.626, 0.09)
    .intersect(pl([0, 0.4, 1], [0, 1.65, 0.0915]), pl([1, 0.085, 0], [0.0056, 1.65, 0]), pl([-1, 0.085, 0], [-0.0056, 1.65, 0]), 0.0025);
  const nose = bridge.union(sdf.ellipsoid(0.0102, 0.0088, 0.0092).move(0, 1.6035, 0.1035),
    sdf.ellipsoid(0.0085, 0.0068, 0.0078).move(0.0118, 1.5965, 0.0935), sdf.ellipsoid(0.0085, 0.0068, 0.0078).move(-0.0118, 1.5965, 0.0935), 0.005)
    .color('#efb6a2');
  const nostrils = pair((s) => sdf.sphere(0.003).move(s * 0.0063, 1.5905, 0.0985));
  const lips = sdf.capsule([-0.014, 1.5672, 0.0815], [0.014, 1.5672, 0.0815], 0.0044)
    .union(sdf.capsule([-0.0125, 1.5618, 0.0812], [0.0125, 1.5618, 0.0812], 0.0046), 0.003).color('#d99a88');
  const mouth = sdf.capsule([-0.0135, 1.5652, 0.0868], [0.0135, 1.5652, 0.0868], 0.0009);
  const ear = (s) => sdf.ellipsoid(0.012, 0.029, 0.019).rotate(0, s * 14, 0).move(s * 0.079, 1.635, -0.012)
    .subtract(sdf.ellipsoid(0.0055, 0.017, 0.011).move(s * 0.0915, 1.638, -0.009), 0.005).color('#f2c2b0');
  const neck = sdf.roundCone([0, 1.4, -0.025], [0, 1.575, -0.02], 0.053, 0.05);
  const base = cran.union(jaw, jawSides, chin, 0.035).union(midface, 0.022).union(neck, 0.035);
  const head = base.union(cheeks, 0.015).union(cheekbones, 0.01).union(brows, glabella, 0.012)
    .subtract(sockets, 0.009).union(bags, 0.007).union(lids, 0.0025).subtract(lidCrease, 0.0015)
    .union(nose, 0.006).union(lips, 0.004).subtract(mouth, 0.002).subtract(nostrils, 0.003)
    .union(ear(1), ear(-1), 0.006);
  return { head, base };
}

function eyeShapes(sdf) {
  const eye = (s) => {
    const ball = sdf.sphere(0.012).color('#b3a090');
    const iris = sdf.sphere(0.012).move(0, 0, 0.0003).intersect(sdf.plane([0, 0, -1], -0.0104)).color('#6a4a2c')
      .union(sdf.sphere(0.0122).move(0, 0, 0.0003).intersect(sdf.plane([0, 0, -1], -0.0112)).color('#3c2a1a'))
      .union(sdf.sphere(0.0124).move(0, 0, 0.0003).intersect(sdf.plane([0, 0, -1], -0.0122)).color('#0b0807'));
    return ball.union(iris.region('iris')).rotate(0, s * -3, 0).move(s * 0.032, 1.645, 0.068);
  };
  return eye(1).union(eye(-1));
}

function hairShapes(sdf, head, base) {
  const beardZone = sdf.ellipsoid(0.1, 0.078, 0.11).move(0, 1.548, 0.016)
    .union(sdf.ellipsoid(0.09, 0.03, 0.022).move(0, 1.598, 0.006), 0.015)
    .intersect(sdf.plane([0, 0, -1], 0.03))
    .subtract(sdf.ellipsoid(0.056, 0.03, 0.06).move(0, 1.63, 0.07), 0.015);
  const beardBase = base.round(0.0048).intersect(beardZone, 0.005)
    .subtract(sdf.ellipsoid(0.0115, 0.0032, 0.03).move(0, 1.5622, 0.09), 0.003);
  const droop = (s) => sdf.roundCone([s * 0.011, 1.5742, 0.0935], [s * 0.026, 1.5598, 0.0855], 0.0062, 0.0042);
  const moustache = sdf.capsule([-0.011, 1.5745, 0.0945], [0.011, 1.5745, 0.0945], 0.0064).union(droop(1), droop(-1), 0.007)
    .subtract(sdf.capsule([0, 1.5835, 0.104], [0, 1.578, 0.1], 0.0022), 0.002);
  const beard = beardBase.union(moustache, 0.006);
  const hair = head.round(0.005).intersect(sdf.ellipsoid(0.11, 0.045, 0.07).move(0, 1.64, -0.085), 0.012)
    .intersect(sdf.plane([0, 1, 0], 1.668));
  const brow = (s) => sdf.roundCone([s * 0.009, 1.6626, 0.0955], [s * 0.03, 1.6668, 0.0905], 0.0056, 0.0045)
    .union(sdf.roundCone([s * 0.03, 1.6668, 0.0905], [s * 0.055, 1.6655, 0.0725], 0.0045, 0.0022), 0.004);
  const eyebrows = head.round(0.0017).intersect(brow(1).union(brow(-1)), 0.003);
  return { beard, hair, eyebrows };
}

function handShape(sdf, h, fist) {
  const fingers = [
    { t: 0.027, L: 0.073, k: 0.094, r: 1 }, { t: 0.0085, L: 0.081, k: 0.098, r: 1.03 },
    { t: -0.01, L: 0.076, k: 0.095, r: 0.97 }, { t: -0.027, L: 0.061, k: 0.087, r: 0.87 },
  ];
  const curl = fist ? [[80, 102, 66], [84, 103, 66], [87, 104, 68], [90, 106, 70]] : [[10, 20, 12], [15, 24, 15], [21, 30, 18], [28, 36, 22]];
  const parts = [], meta = [];
  fingers.forEach((fg, i) => {
    const K = at(h, fg.k, fg.t, -0.003);
    meta.push(sdf.roundCone(at(h, 0.01, fg.t * 0.65, 0.001), K, 0.0155, 0.0118 * fg.r));
    let p0 = K, ang = 0;
    const len = [0.45, 0.3, 0.25].map((f) => f * fg.L), rad = [0.0104, 0.0094, 0.0085, 0.0077].map((r) => r * fg.r);
    for (let j = 0; j < 3; j++) {
      ang += curl[i][j] * DEG;
      const d = add(mul(h.F, Math.cos(ang)), mul(h.P, Math.sin(ang)));
      const p1 = add(p0, mul(d, len[j]));
      parts.push(sdf.roundCone(p0, p1, rad[j], rad[j + 1]));
      p0 = p1;
    }
  });
  const th = fist
    ? [at(h, 0.016, 0.027, 0.006), at(h, 0.05, 0.039, 0.028), at(h, 0.073, 0.024, 0.044), at(h, 0.086, 0.004, 0.049)]
    : [at(h, 0.016, 0.027, 0.006), at(h, 0.05, 0.043, 0.02), at(h, 0.078, 0.044, 0.03), at(h, 0.1, 0.038, 0.036)];
  const thumb = sdf.roundCone(th[0], th[1], 0.0135, 0.0118).union(sdf.roundCone(th[1], th[2], 0.0112, 0.0098), sdf.roundCone(th[2], th[3], 0.0095, 0.0085), 0.004);
  const pad = sdf.sphere(0.0165).move(...at(h, 0.036, 0.021, 0.01));
  const heel = sdf.sphere(0.016).move(...at(h, 0.03, -0.02, 0.008));
  const wrist = sdf.roundCone(at(h, -0.075, 0, 0), at(h, 0.012, 0, 0.001), 0.028, 0.024);
  const palm = sdf.union(...meta, 0.016).union(pad, heel, 0.012).union(wrist, 0.018);
  return palm.union(sdf.union(...parts, 0.003), 0.006).union(thumb, 0.012);
}

function sleeve(sdf, s, elbow, wrist, seed, bent) {
  const S = [s * 0.175, 1.43, -0.015], dir = unit(sub(wrist, elbow)), up = unit(sub(elbow, S));
  const end = add(wrist, mul(dir, 0.004));
  const upper = sdf.roundCone(S, elbow, 0.074, 0.066);
  const lower = sdf.roundCone(elbow, end, 0.065, 0.058);
  const cuff = sdf.roundCone(add(end, mul(dir, -0.055)), add(end, mul(dir, -0.006)), 0.0615, 0.0615);
  const inner = perp(mul(up, -1), dir);
  const foldsLow = { a: elbow, b: end, e: inner, seed, rings: bent
    ? [[0.08, 0.07, 0.007, 0.9, 0], [0.24, 0.08, 0.005, 0.7, 0.4], [0.42, 0.09, 0.003, 0.5, -0.5]]
    : [[0.1, 0.09, 0.004, 0.6, 0], [0.35, 0.1, 0.003, 0.4, 2]], spiral: [0.0025, 70, 1, 0.1, 0.8] };
  const foldsUp = { a: S, b: elbow, e: perp(mul(dir, 1), up), seed: seed + 5, rings: bent ? [[0.88, 0.07, 0.005, 0.9, 0]] : [[0.8, 0.1, 0.003, 0.6, 0]], spiral: [0.0022, 55, -1, 0.25, 0.85] };
  const body = upper.displace({ body: FOLDS, params: foldsUp, amount: 0.012 })
    .union(lower.displace({ body: FOLDS, params: foldsLow, amount: 0.012 }), 0.035)
    .union(cuff, 0.006);
  const open = sdf.roundCone(add(end, mul(dir, -0.07)), add(end, mul(dir, 0.05)), 0.043, 0.046);
  const n = dir, o = dot(n, end);
  return { shape: body.intersect(sdf.plane(n, o)).subtract(open, 0.004), S, end, dir };
}

function coatShapes(sdf, seed) {
  const belt = 1.0, hem = 0.53, top = 1.04;
  const chest = sdf.ellipsoid(0.172, 0.17, 0.122).move(0, 1.3, 0.004);
  const belly = sdf.ellipsoid(0.166, 0.16, 0.124).move(0, 1.1, 0.008);
  const shoulders = sdf.capsule([-0.168, 1.43, -0.018], [0.168, 1.43, -0.018], 0.066);
  const back = sdf.ellipsoid(0.158, 0.13, 0.112).move(0, 1.35, -0.026);
  const skirtP = { top, hem, rx0: 0.172, rx1: 0.232, rz0: 0.134, rz1: 0.186, cz: 0.004, n: 11, ph: 0.4, amp: 0.05, seed, inset: 0, hemDrop: 0 };
  const skirt = sdf.custom(SKIRT, { params: skirtP, bounds: [[-0.32, hem - 0.06, -0.3], [0.32, top + 0.02, 0.3]], lipschitz: 1.6 });
  const base = chest.union(belly, shoulders, back, 0.075).union(skirt, 0.05);
  const torso = base
    .displace({ body: COAT_SHAPE, params: { belt, pinch: 0.007, gather: 0.006, drape: 0.003, seed }, amount: 0.012 });
  const yoke = chest.union(shoulders, back, 0.075).round(0.0095).intersect(sdf.plane([0, -1, 0.55], -1.33 / Math.hypot(1, 0.55) * 1));
  const collar = sdf.cone(0.084, 0.09, 0.16).shell(0.014).move(0, 1.5, -0.02)
    .intersect(sdf.box(0.4, 0.13, 0.4).move(0, 1.495, -0.02))
    .intersect(sdf.plane([0, 1, 0.55], 1.52 / Math.hypot(1, 0.55)))
    .subtract(sdf.box(0.07, 0.3, 0.12).move(0, 1.5, 0.08), 0.01);
  const shell = torso.union(yoke, 0.004);
  const placketX = -0.012;
  const placket = base.round(0.0075).intersect(sdf.box(0.058, 1.0, 0.25).move(placketX + 0.029, 0.98, 0.15));
  const pocket = (s) => skirt.round(0.0085).intersect(sdf.box(0.12, 0.125, 0.25, { radius: 0.01 }).move(s * 0.125, 0.79, 0.15))
    .union(skirt.round(0.0145).intersect(sdf.box(0.132, 0.042, 0.25, { radius: 0.006 }).move(s * 0.125, 0.872, 0.15)));
  const L = sleeve(sdf, 1, ELBOW_L, WRIST_L, seed + 11, true), R = sleeve(sdf, -1, ELBOW_R, WRIST_R, seed + 23, false);
  const cavity = sdf.custom(SKIRT, { params: { ...skirtP, inset: 0.014, top: 0.95, hemDrop: -0.08 }, bounds: [[-0.32, hem - 0.15, -0.3], [0.32, 0.97, 0.3]], lipschitz: 1.6 });
  const split = sdf.custom(SLIT, { params: { x: placketX, w: 0.05, top: 0.76, hem, z: 0.0, side: 1 }, bounds: [[-0.1, hem - 0.1, -0.05], [0.1, 0.78, 0.3]], lipschitz: 1.2 });
  const vent = sdf.custom(SLIT, { params: { x: 0, w: 0.014, top: 0.72, hem, z: 0.0, side: -1 }, bounds: [[-0.05, hem - 0.1, -0.3], [0.05, 0.74, 0.05]], lipschitz: 1.2 });
  const outer = shell.union(placket, pocket(1), pocket(-1), 0.002).union(collar, 0.012);
  const coat = outer.union(L.shape, R.shape, 0.03).subtract(cavity).subtract(split, 0.003).subtract(vent, 0.002);
  const beltBand = base.round(0.0085).intersect(sdf.box(0.6, 0.042, 0.5, { radius: 0.004 }).move(0, belt, 0));
  const seams = {
    seed: seed + 41, crk: 0.00035, seam: 0.0016, hem, placket: placketX,
    arms: [[0.175, 1.43, -0.015], [-0.175, 1.43, -0.015]],
    cuffs: [L, R].map((s) => { const c = add(s.end, mul(s.dir, -0.052)); return [...c, ...s.dir]; }),
  };
  return { coat, detail: coat.displace({ body: SEAMS, params: seams, amount: 0.004 }), beltBand, sleeves: [L, R], torso: shell.union(collar), belt };
}

function legShapes(sdf, seed) {
  const pelvis = sdf.ellipsoid(0.152, 0.11, 0.118).move(0, 0.93, 0.0);
  const leg = (s) => {
    const hip = J[s > 0 ? 'thigh.L' : 'thigh.R'], knee = J[s > 0 ? 'shin.L' : 'shin.R'];
    const ank = [s * 0.104, 0.26, -0.006];
    const thigh = sdf.roundCone(hip, knee, 0.083, 0.061);
    const kneeCap = sdf.sphere(0.058).move(knee[0], knee[1], knee[2] + 0.008);
    const shin = sdf.roundCone(knee, ank, 0.058, 0.05).union(sdf.ellipsoid(0.05, 0.085, 0.048).move(s * 0.1, 0.39, -0.012), 0.04);
    const folds = { a: knee, b: ank, e: [0, 0, -1], seed: seed + (s > 0 ? 3 : 9), rings: [[0.02, 0.1, 0.004, 0.8, 0], [0.62, 0.05, 0.006, 0.3, 1], [0.74, 0.04, 0.007, 0.3, -2], [0.85, 0.035, 0.006, 0.2, 2.5]], spiral: [0.002, 60, 1, 0.1, 0.6] };
    const thighF = { a: hip, b: knee, e: [0, 0, 1], seed: seed + (s > 0 ? 4 : 10), rings: [[0.9, 0.08, 0.004, 0.8, 0]], spiral: [0.0018, 45, -1, 0.15, 0.85] };
    return thigh.displace({ body: FOLDS, params: thighF, amount: 0.01 }).union(kneeCap, 0.03).union(shin.displace({ body: FOLDS, params: folds, amount: 0.012 }), 0.03);
  };
  const trousers = pelvis.union(leg(1), leg(-1), 0.05);
  const boot = (s) => {
    const x = s * 0.105;
    const shaft = sdf.roundCone([x, 0.345, -0.012], [x, 0.12, -0.016], 0.0635, 0.052);
    const heel = sdf.ellipsoid(0.047, 0.056, 0.058).move(x, 0.062, -0.045);
    const vamp = sdf.roundCone([x, 0.085, 0.0], [x + s * 0.011, 0.047, 0.128], 0.05, 0.043);
    const toe = sdf.ellipsoid(0.044, 0.034, 0.05).move(x + s * 0.013, 0.041, 0.148);
    const upperRaw = shaft.union(heel, vamp, toe, 0.03);
    const folds = { a: [x, 0.08, 0.0], b: [x, 0.34, -0.012], e: [0, 0, 1], seed: seed + (s > 0 ? 31 : 37), rings: [[0.22, 0.09, 0.005, 0.8, 0], [0.38, 0.08, 0.004, 0.6, 0.3], [0.92, 0.05, 0.003, 0.2, 0]] };
    const top = sdf.torus(0.059, 0.0075).move(x, 0.343, -0.012);
    const strap = shaft.round(0.0035).intersect(sdf.box(0.3, 0.022, 0.3, { radius: 0.003 }).move(x, 0.3, -0.012));
    const upper = upperRaw.displace({ body: FOLDS, params: folds, amount: 0.008 }).union(top, 0.006).union(strap, 0.002)
      .subtract(sdf.cylinder(0.048, 0.08).move(x, 0.375, -0.012), 0.006)
      .intersect(sdf.plane([0, -1, 0], -0.017));
    const sole = upperRaw.round(0.006).intersect(sdf.box(0.3, 0.03, 0.5).move(x, 0.015, 0), sdf.plane([0, 1, -0.08], 0.0285 / Math.hypot(1, 0.08)))
      .union(upperRaw.round(0.004).intersect(sdf.box(0.3, 0.042, 0.09).move(x, 0.021, -0.05)), 0.002)
      .region('sole');
    return upper.union(sole).intersect(sdf.plane([0, -1, 0], 0));
  };
  return { trousers, boots: boot(1).union(boot(-1)) };
}

function scarfShape(sdf) {
  const ring = sdf.torus(0.07, 0.027).rotate(-14, 0, 0).move(0, 1.488, -0.012)
    .union(sdf.torus(0.066, 0.022).rotate(-6, 0, 0).move(0, 1.522, -0.02), 0.02);
  return ring;
}

function lanternShape(sdf) {
  const iron = sdf.revolve([[0, -0.272], [0.062, -0.272], [0.068, -0.258], [0.066, -0.238], [0.05, -0.222], [0.036, -0.219], [0.04, -0.214], [0.04, -0.21], [0, -0.21]])
    .union(sdf.revolve([[0, -0.124], [0.036, -0.124], [0.05, -0.118], [0.052, -0.11], [0.03, -0.092], [0.014, -0.082], [0.014, -0.074], [0, -0.07]]), 0.002)
    .union(sdf.torus(0.0395, 0.004).move(0, -0.216, 0), sdf.torus(0.036, 0.0035).move(0, -0.122, 0), 0.002)
    .subtract(sdf.cylinder(0.0045, 0.02).move(0, -0.098, 0.034).repeatPolar(8), 0.001);
  const tube = (s) => sdf.roundCone([s * 0.066, -0.243, 0], [s * 0.073, -0.17, 0], 0.0048, 0.0048)
    .union(sdf.roundCone([s * 0.073, -0.17, 0], [s * 0.058, -0.104, 0], 0.0048, 0.0045), 0.004);
  const guard = (a) => {
    const c = Math.cos(a), s = Math.sin(a), P = (r, y) => [c * r, y, s * r];
    return sdf.roundCone(P(0.042, -0.212), P(0.057, -0.167), 0.0022, 0.0022).union(sdf.roundCone(P(0.057, -0.167), P(0.041, -0.124), 0.0022, 0.0022), 0.003);
  };
  const guards = sdf.union(guard(Math.PI / 2), guard(-Math.PI / 2), guard(Math.PI / 4 + Math.PI / 2), guard(-Math.PI / 4 - Math.PI / 2), guard(Math.PI / 4), guard(-Math.PI / 4));
  const bail = sdf.torus(0.07, 0.0028).rotate(90, 0, 0).move(0, -0.07, 0).intersect(sdf.plane([0, -1, 0], 0.088));
  const ears = sdf.sphere(0.006).move(0.064, -0.096, 0).union(sdf.sphere(0.006).move(-0.064, -0.096, 0));
  const metal = iron.union(tube(1), tube(-1), 0.004).union(guards, 0.003).union(bail, ears, 0.003);
  const glass = sdf.revolve([[0, -0.212], [0.036, -0.212], [0.049, -0.19], [0.053, -0.167], [0.049, -0.145], [0.034, -0.124], [0, -0.124]]).shell(0.0042);
  const flame = sdf.revolve([[0, -0.2], [0.006, -0.197], [0.0075, -0.188], [0.005, -0.177], [0.0012, -0.166], [0, -0.164]])
    .union(sdf.cylinder(0.006, 0.012).move(0, -0.204, 0), 0.002);
  return { metal, glass, flame };
}

function weigh(skel, fn) {
  const ix = Object.fromEntries(skel.names.map((n, i) => [n, i]));
  return (mesh) => {
    for (let v = 0; v < mesh.vertexCount; v++) {
      const p = [mesh.p[v * 3], mesh.p[v * 3 + 1], mesh.p[v * 3 + 2]];
      const list = Object.entries(fn(p)).filter(([, w]) => w > 1e-3).sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = list.reduce((s, [, w]) => s + w, 0) || 1;
      const Jx = [0, 0, 0, 0], W = [0, 0, 0, 0];
      list.forEach(([n, w], k) => { Jx[k] = ix[n]; W[k] = w / sum; });
      if (!list.length) W[0] = 1;
      mesh.setAttribute(v, 'joints', Jx).setAttribute(v, 'weights', W);
    }
    return mesh;
  };
}

function segDist(p, a, b) {
  const ab = sub(b, a), t = Math.min(Math.max(dot(sub(p, a), ab) / dot(ab, ab), 0), 1);
  return { d: Math.hypot(...sub(p, add(a, mul(ab, t)))), t };
}

function armWeights(p, s) {
  const k = s > 0 ? '.L' : '.R';
  const S = J['arm' + k], E = J['forearm' + k], W = J['hand' + k];
  const u = segDist(p, S, E), l = segDist(p, E, W);
  const f = sstep(-0.03, 0.03, u.d - l.d);
  const sp = 0.6 * (1 - sstep(0.0, 0.32, u.t)) * (1 - f);
  return { spine: sp, ['arm' + k]: (1 - f) * (1 - sp), ['forearm' + k]: f };
}

function torsoWeights(p) {
  const [x, y] = p, ax = Math.abs(x), s = x >= 0 ? 1 : -1, k = s > 0 ? '.L' : '.R';
  const wn = sstep(1.42, 1.52, y), wsp = sstep(0.98, 1.18, y);
  const w = { neck: wn, spine: wsp * (1 - wn), hips: (1 - wsp) * (1 - wn) };
  const sh = J['arm' + k], ds = Math.hypot(...sub(p, sh));
  const wa = 0.5 * sstep(0.12, 0.2, ax) * (1 - sstep(0.05, 0.14, ds));
  const wt = 0.62 * sstep(0.95, 0.6, y), fl = sstep(-0.05, 0.05, x);
  const keep = (1 - wa) * (1 - wt);
  for (const n in w) w[n] *= keep;
  w['arm' + k] = (w['arm' + k] || 0) + wa;
  w['thigh.L'] = wt * fl; w['thigh.R'] = wt * (1 - fl);
  return w;
}

function legWeights(p) {
  const [x, y, z] = p, k = x >= 0 ? '.L' : '.R';
  const wh = sstep(0.86, 0.99, y) + (1 - sstep(0.0, 0.07, Math.abs(x))) * sstep(0.8, 0.9, y) * 0.5;
  const wk = sstep(0.55, 0.45, y);
  const wa = Math.max(sstep(0.15, 0.07, y), sstep(0.02, 0.07, z) * sstep(0.17, 0.1, y));
  const h = Math.min(wh, 1);
  return { hips: h, ['thigh' + k]: (1 - h) * (1 - wk), ['shin' + k]: (1 - h) * wk * (1 - wa), ['foot' + k]: (1 - h) * wk * wa };
}

function headWeights(p) {
  const wh = sstep(1.47, 1.56, p[1] + Math.max(p[2] - 0.0, 0) * 0.7);
  return { head: wh, neck: 1 - wh };
}

function handWeights(h, k) {
  return (p) => { const f = dot(sub(p, h.W), h.F); const w = sstep(-0.035, 0.01, f); return { ['hand' + k]: w, ['forearm' + k]: 1 - w }; };
}

function coatWeights(sdf, sleeves, torso) {
  const dT = sdf.compile(torso).dist, dL = sdf.compile(sleeves[0].shape).dist, dR = sdf.compile(sleeves[1].shape).dist;
  return (p) => {
    const t = dT(...p), l = dL(...p), r = dR(...p);
    if (l < t - 0.002 && l < r) return armWeights(p, 1);
    if (r < t - 0.002) return armWeights(p, -1);
    return torsoWeights(p);
  };
}

export async function body({ seed = 1, bake = true } = {}, kit) {
  const { sdf } = kit;
  const skel = kit.skeleton(joints);
  const tex = (name, params = {}) => kit.tex(name, params, { module: TEX, seed });
  const island = (name, params = {}) => kit.tex(name, params, { module: ISLAND, seed });

  const { head, base } = headShape(sdf);
  const { beard, hair, eyebrows } = hairShapes(sdf, head, base);
  const coat = coatShapes(sdf, seed);
  const legs = legShapes(sdf, seed);
  const scarf = scarfShape(sdf);
  const lantern = lanternShape(sdf);

  const hatC = [0, 0, -0.014];
  const crown = sdf.ellipsoid(0.095, 0.049, 0.105).elongate(0, 0.02, 0).move(0, 1.68, -0.014)
    .intersect(sdf.plane([0, -1, 0.168].map((c) => c / Math.hypot(1, 0.168)), -1.672 / Math.hypot(1, 0.168)))
    .displace({ amount: 0.0025, frequency: 7, octaves: 2, seed: seed + 51 });
  const brimP = { c: hatC, e: 0.92, r0: 0.095, wf: 0.038, wb: 0.122, wp: 2.6, sf: -0.4, sb: 0.78, sp: 1.1, yf: 1.69, yb: 1.655, flare: -6, wave: 0.006, t: 0.0065, bead: 0.0035 };
  const brim = sdf.custom(BRIM, { params: brimP, bounds: [[-0.3, 1.45, -0.34], [0.3, 1.78, 0.25]], lipschitz: 1.7 });
  const hat = crown.union(brim, 0.012);
  const hatDetail = hat.displace({ body: HAT_DETAIL, params: { c: hatC, e: 0.92, crownBase: 1.69, r0: brimP.r0, wf: brimP.wf, wb: brimP.wb, wp: brimP.wp, rows: [0.009, 0.019, 0.029, 0.039], seam: 0.0011, crk: 0.0003, seed: seed + 52 }, amount: 0.003 });

  const leftHand = handShape(sdf, LH, true), rightHand = handShape(sdf, RH, false);
  const handsShape = leftHand.union(rightHand);

  const trousersDetail = legs.trousers.displace({ amount: 0.0012, frequency: 70, octaves: 2, ridged: true, seed: seed + 71 });
  const bootsDetail = legs.boots.displace({ amount: 0.0009, frequency: 90, octaves: 2, ridged: true, seed: seed + 81 });
  const scarfDetail = scarf.displace({ body: KNIT, params: { ax: [0, 1, 0.2], freq: 260, amp: 0.0016, fuzz: 0.0004, seed: seed + 91 }, amount: 0.002 });
  const beardDetail = beard.displace({ body: STRANDS, params: { ax: [1, 0, 0.3], freq: 520, twist: 30, amp: 0.0006, fine: 0.0003, seed: seed + 101 }, amount: 0.0018 });
  const hairDetail = hair.displace({ body: STRANDS, params: { ax: [1, 0, 1], freq: 480, twist: 10, amp: 0.0006, fine: 0.0003, seed: seed + 111 }, amount: 0.0018 });

  const beardLow = beard.displace({ amount: 0.002, frequency: 45, octaves: 2, seed: seed + 102 });
  const hairLow = hair.displace({ amount: 0.0022, frequency: 60, octaves: 2, seed: seed + 112 });

  const buckle = sdf.box(0.056, 0.05, 0.007, { radius: 0.003 }).subtract(sdf.box(0.036, 0.03, 0.03, { radius: 0.002 }))
    .union(sdf.capsule([0.0, 1.0, 0.0], [0.016, 1.0, 0.0], 0.0028).move(0, -1.0, 0.004))
    .rotate(-6, 0, 0).move(-0.004, coat.belt, 0.147);
  const lanternAll = lantern.metal.union(lantern.glass.region('glass')).union(lantern.flame.region('flame')).move(GRIP[0], GRIP[1], GRIP[2]);

  const M = (shape, voxel, extra = {}) => kit.sdf.mesh(shape, { voxel, ...extra });
  const [coatM, beltM, trousersM, bootR, faceM, handsM, eyesR, beardM, hairM, browM, hatM, scarfM, buckleM, lanternR] = await Promise.all([
    M(coat.coat, 0.0052, { simplify: 0.0024, normals: 6, normalsSize: 8 }), M(coat.beltBand, 0.004), M(legs.trousers, 0.007, { simplify: 0.002, normals: 5 }), kit.sdf.regions(legs.boots, { voxel: 0.0045, simplify: 0.0018, normals: 6 }),
    M(head, 0.0017, { simplify: 0.0004 }), M(handsShape, 0.0026, { simplify: 0.0008, normals: 5 }), kit.sdf.regions(eyeShapes(sdf), { voxel: 0.0008, simplify: 0.0003 }), M(beardLow, 0.003, { simplify: 0.0011, normals: 5 }), M(hairLow, 0.003, { simplify: 0.0012, normals: 6 }), M(eyebrows, 0.0014, { simplify: 0.0004, normals: 8 }), M(hat, 0.0024, { simplify: 0.001, normals: 5 }), M(scarf, 0.004, { simplify: 0.0012 }), M(buckle, 0.0012), kit.sdf.regions(lanternAll, { voxel: 0.002, simplify: 0.0011, normals: 7, normalsSize: 8 }),
  ]);

  const atlas = async (mesh, resolution) => kit.unwrap(await kit.unwrap(mesh), { layout: 'atlas', target: 'uv2', resolution });
  const [coatU, trousersU, bootU, faceU, handsU, beardU, hairU, hatU, scarfU] = await Promise.all([
    atlas(coatM, 768), atlas(trousersM, 512), atlas(bootR.default, 512), atlas(faceM, 640), atlas(handsM, 384), atlas(beardM, 512), atlas(hairM, 256), atlas(hatM, 512), atlas(scarfM, 384),
  ]);
  const doBake = (low, high, opts) => (bake ? kit.bake(low, high, opts) : null);
  const [coatB, trousersB, bootB, faceB, handsB, beardB, hairB, hatB, scarfB] = await Promise.all([
    doBake(coatU, coat.detail, { size: 768, distance: 0.008, aoDistance: 0.05 }),
    doBake(trousersU, trousersDetail, { size: 512, distance: 0.006, aoDistance: 0.04 }),
    doBake(bootU, bootsDetail, { size: 512, distance: 0.005, aoDistance: 0.03 }),
    doBake(faceU, head.round(-0.0004), { size: 640, distance: 0.005, aoDistance: 0.012 }),
    doBake(handsU, handsShape, { size: 384, distance: 0.005, aoDistance: 0.012 }),
    doBake(beardU, beardDetail, { size: 512, distance: 0.006, aoDistance: 0.01 }),
    doBake(hairU, hairDetail, { size: 256, distance: 0.004, aoDistance: 0.01 }),
    doBake(hatU, hatDetail, { size: 512, distance: 0.004, aoDistance: 0.03 }),
    doBake(scarfU, scarfDetail, { size: 384, distance: 0.004, aoDistance: 0.02 }),
  ]);

  const W = (fn) => weigh(skel, fn);
  const leftW = handWeights(LH, '.L'), rightW = handWeights(RH, '.R');
  W(coatWeights(sdf, coat.sleeves, coat.torso))(coatU);
  const beltU = W(torsoWeights)(await kit.unwrap(beltM)), buckleU = W(() => ({ hips: 1 }))(await kit.unwrap(buckleM));
  W(legWeights)(trousersU); W(legWeights)(bootU);
  W(headWeights)(faceU); W((p) => (p[0] > 0 ? leftW(p) : rightW(p)))(handsU);
  const eyesM = W(() => ({ head: 1 }))(eyesR.default), irisM = W(() => ({ head: 1 }))(eyesR.iris); W(headWeights)(beardU); W(headWeights)(hairU); const browsU = W(() => ({ head: 1 }))(await kit.unwrap(browM)); W(() => ({ head: 1 }))(hatU);
  W((p) => { const w = sstep(1.43, 1.36, p[1]); return { neck: 1 - w, spine: w }; })(scarfU);
  const lanternMeshes = {};
  for (const k of ['default', 'glass', 'flame']) lanternMeshes[k] = W(() => ({ lantern: 1 }))(await kit.unwrap(lanternR[k]));
  const soleM = W(legWeights)(await kit.unwrap(bootR.sole));

  const baked = (b, extra = {}) => (b ? { bake: { ...b, uv: 'uv2' }, ...extra } : extra);
  const oil = tex('oilskin', { color: '#a9781f', fold: '#7a5416', worn: '#c9a457', crinkle: 0.6 });
  const T = 512;
  const skin = { name: 'castaway skin', texture: tex('skin'), textureSize: T, scale: 0.12, specular: 0.45, sheen: 0.15, sheenColor: '#ffd8c4' };
  const leather = tex('bootLeather'), hairTex = tex('hair', { color: '#5e412b', dark: '#33231a' });
  const parts = [
    { name: 'coat', mesh: coatU, material: { name: 'castaway oilskin coat', texture: oil, textureSize: T, scale: 0.32, ...baked(coatB), layers: [
      { color: '#8a7656', roughness: 1.2, blend: 'multiply', amount: 0.7, mask: { altitude: [0.68, 0.54], noise: { scale: 0.12, range: [0.3, 0.75] }, space: 'object' } },
    ] } },
    { name: 'belt', mesh: beltU, material: { name: 'castaway belt', texture: leather, textureSize: T, color: '#b0aaa4', scale: 0.2 } },
    { name: 'hat', mesh: hatU, material: { name: 'castaway sou\'wester', texture: oil, textureSize: T, color: '#e8e0d4', scale: 0.25, ...baked(hatB), doubleSided: false } },
    { name: 'scarf', mesh: scarfU, material: { name: 'castaway knit scarf', texture: tex('knit'), textureSize: T, scale: 0.12, sheen: 0.6, sheenColor: '#d08a70', sheenRoughness: 0.6, ...baked(scarfB) } },
    { name: 'trousers', mesh: trousersU, material: { name: 'castaway trousers', texture: tex('twill', { color: '#434c55', dark: '#2a3037', fade: '#69717a' }), textureSize: T, scale: 0.3, ...baked(trousersB), layers: [
      { color: '#7a6a58', roughness: 1.1, blend: 'multiply', mask: { altitude: [0.4, 0.3], noise: { scale: 0.06, range: [0.3, 0.6] }, space: 'object' } },
    ] } },
    { name: 'boots', mesh: bootU, material: { name: 'castaway boot leather', texture: leather, textureSize: T, scale: 0.18, ...baked(bootB), layers: [
      { color: '#cfc6b4', roughness: 1.3, blend: 'screen', amount: 0.3, mask: { altitude: [0.05, 0.02], noise: { scale: 0.03, range: [0.45, 0.7] }, space: 'object' } },
    ] } },
    { name: 'soles', mesh: soleM, material: { name: 'castaway soles', texture: leather, textureSize: T, color: '#5e5650', roughness: 1.15, scale: 0.15 } },
    { name: 'skin', mesh: faceU, material: { ...skin, ...baked(faceB) } },
    { name: 'hands', mesh: handsU, material: { ...skin, ...baked(handsB) } },
    { name: 'eyes', mesh: eyesM, material: { name: 'castaway eyes', color: '#ffffff', roughness: 0.07, specular: 0.7 } },
    { name: 'irises', mesh: irisM, material: { name: 'castaway irises', color: '#ffffff', roughness: 0.03, specular: 0.8 } },
    { name: 'beard', mesh: beardU, material: { name: 'castaway beard', texture: hairTex, textureSize: T, scale: 0.06, sheen: 0.4, sheenColor: '#a07a5a', ...baked(beardB) } },
    { name: 'eyebrows', mesh: browsU, material: { name: 'castaway eyebrows', texture: hairTex, textureSize: T, color: '#e4dcd6', scale: 0.03, sheen: 0.4, sheenColor: '#a07a5a' } },
    { name: 'hair', mesh: hairU, material: { name: 'castaway hair', texture: hairTex, textureSize: T, color: '#f4f0ec', scale: 0.06, sheen: 0.4, sheenColor: '#a07a5a', ...baked(hairB) } },
    { name: 'hand lantern', mesh: lanternMeshes.default, material: { name: 'hand lantern iron', texture: island('ironwork', { rustAmount: 0.4 }), textureSize: T, scale: 0.15 } },
    { name: 'belt buckle', mesh: buckleU, material: { name: 'hand lantern iron', texture: island('ironwork', { rustAmount: 0.4 }), textureSize: T, scale: 0.15 } },
    { name: 'hand lantern glass', mesh: lanternMeshes.glass, material: { name: 'hand lantern glass', texture: island('glass', { sootAmount: 0.35 }), textureSize: T, scale: 0.15, emissive: '#ff9a40', emissiveStrength: 0.0025, opacity: 0.55, roughness: 0.15, castShadow: false } },
    { name: 'hand lantern flame', mesh: lanternMeshes.flame, material: { name: 'hand lantern flame', color: '#ffd9a0', emissive: '#ffb050', emissiveStrength: 0.008, castShadow: false } },
  ];
  return {
    parts: parts.map((p) => ({ name: p.name, data: p.mesh.toData(), material: p.material })),
    collider: { type: 'cylinder', radius: 0.3, height: 1.7, walkable: false, name: 'castaway' },
  };
}

export const rig = (data, kit) => ({ ...data, skeleton: kit.skeleton(joints) });

export async function build(params = {}, kit) {
  return rig(await body(params, kit), kit);
}
