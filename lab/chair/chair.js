import { prism, fillet, resample, warp, rect, smooth, ccw } from './lib.js';

export async function build({ seed = 3, wear = 1, color = '#b4a690', parts: split = false, voxel = 0.0025 } = {}, kit) {
  const rng = kit.noise.rng(seed), J = (a) => rng.range(-a, a);
  const pieces = [];
  const add = (name, mesh) => { pieces.push({ name, mesh }); return mesh; };

  const lerp = (a, b, t) => a + (b - a) * t;
  const sL = 0.029 / 0.36, sU = -0.15625;
  const zcL = (y) => -0.226 + sL * y, zcU = (y) => -0.2 + sU * (y - 0.5);
  const zc = (y) => {
    if (y <= 0.36) return zcL(y);
    if (y >= 0.5) return zcU(y);
    const h = 0.14, t = (y - 0.36) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * zcL(0.36) + (t3 - 2 * t2 + t) * h * sL + (-2 * t3 + 3 * t2) * zcU(0.5) + (t3 - t2) * h * sU;
  };
  const lw = (y) => (y < 0.34 ? lerp(0.033, 0.04, smooth(y / 0.34)) : y < 0.47 ? 0.04 : lerp(0.04, 0.034, (y - 0.47) / 0.51));
  const zFront = (y) => zc(y) + lw(y) / 2, zBack = (y) => zc(y) - lw(y) / 2;
  const zBackSlope = (y) => (zBack(y + 1e-4) - zBack(y - 1e-4)) / 2e-4;

  const legTop = 0.98, rlX0 = 0.17, rlX1 = 0.205;
  const flX = 0.216, flZ = 0.221, flH = 0.019;
  const k = 0.02 / 0.378, yTop = (z) => 0.435 - (0.202 - z) * k;
  const xOuter = (z) => lerp(0.201, 0.231, (z + 0.177) / (0.202 + 0.177));
  const xc = (z) => lerp(0.1875, flX, (z - zFront(0.155)) / (0.202 - zFront(0.155)));

  for (const sx of [1, -1]) {
    const side = sx > 0 ? 'right' : 'left';
    const ys = [0, 0.18, 0.32, 0.37, 0.41, 0.45, 0.49, 0.54, 0.66, 0.82, legTop];
    const outline = [...ys.map((y) => [zFront(y), y]), ...ys.slice().reverse().map((y) => [zBack(y), y])];
    const filleted = fillet(outline, (p) => (p[1] > 0.9 ? 0.0075 + 0.002 * wear : 0.0042), 3);
    const grip = (p) => (p[1] > legTop - 0.03 ? 0.0045 + 0.0015 * wear : p[1] < 0.02 ? 0.0035 : 0.0025 + J(0.0002));
    const leg = prism(kit, filleted, rlX0, rlX1, { axes: 'zy', r0: grip, r1: grip, segs: 3 });
    if (sx < 0) { leg.scale(-1, 1, 1); for (let i = 0; i < leg.uv.length; i += 2) leg.uv[i] = -leg.uv[i]; }
    add(`rear leg ${side}`, leg);

    const fsq = fillet(rect(-flH, -flH, flH, flH), 0.0038, 3).map(([a, b]) => [a + flX * sx, b + flZ]);
    const fl = prism(kit, fsq, 0, 0.435, { axes: 'xz', r0: 0.0035, r1: 0.0012, segs: 3, levels: [0.3, 0.16] });
    const taper = 0.008 / 0.038;
    warp(fl, ([x, y, z]) => {
      const s = y < 0.3 ? 1 - taper * (1 - y / 0.3) : 1;
      const dx = (x - flX * sx) * sx, dz = z - flZ;
      return [flX * sx + sx * (flH - (flH - dx) * s), y, flZ + flH - (flH - dz) * s];
    });
    add(`front leg ${side}`, fl);

    const rTop = (z) => yTop(z), zr = -0.177;
    const zEndR = (y) => zFront(y);
    const yb0 = rTop(0.202) - 0.075, yb1 = rTop(zr) - 0.075;
    const sr = [[0.202, yb0], [0.202, rTop(0.202)], [zEndR(rTop(zr)), rTop(zr)], [zEndR(yb1), yb1]];
    const srm = prism(kit, fillet(resample(sr, 0.05), 0.0022, 2), -0.022, 0, { axes: 'zy', r0: 0.002, r1: 0.002, segs: 2 });
    warp(srm, ([x, y, z]) => [sx * (x + xOuter(z)), y, z]);
    if (sx < 0) srm.scale(1, 1, 1);
    add(`side rail ${side}`, fixWinding(srm, sx));

    const yS = 0.155, hS = 0.015, zfS = (y) => zFront(y);
    const st = [[0.202, yS - hS], [0.202, yS + hS], [zfS(yS + hS), yS + hS], [zfS(yS - hS), yS - hS]];
    const stm = prism(kit, fillet(resample(st, 0.05), 0.0027, 2), -0.011, 0.011, { axes: 'zy', r0: 0.0025, r1: 0.0025, segs: 2 });
    warp(stm, ([x, y, z]) => [sx * (x + xc(z)), y, z]);
    add(`side stretcher ${side}`, fixWinding(stm, sx));
    const proud = 0.0015 + J(0.0004);
    const tf = [[0.18, yS - 0.009], [0.24 + proud, yS - 0.009], [0.24 + proud, yS + 0.009], [0.18, yS + 0.009]];
    const tfm = prism(kit, fillet(tf, (p) => (p[0] > 0.2 ? 0.0012 : 0), 1), -0.005, 0.005, { axes: 'zy', r0: 0.0012, r1: 0.0012, segs: 1 });
    warp(tfm, ([x, y, z]) => [sx * (x + xc(z)), y, z]);
    add(`stretcher tenon front ${side}`, fixWinding(tfm, sx));
    const tb = [[-0.18, yS - 0.009], [-0.18, yS + 0.009], [zBack(yS + 0.009) - proud, yS + 0.009], [zBack(yS - 0.009) - proud, yS - 0.009]];
    const tbm = prism(kit, fillet(tb, (p) => (p[0] < -0.2 ? 0.0012 : 0), 1), -0.005, 0.005, { axes: 'zy', r0: 0.0012, r1: 0.0012, segs: 1 });
    warp(tbm, ([x, y, z]) => [sx * (x + xc(z)), y, z]);
    add(`stretcher tenon back ${side}`, fixWinding(tbm, sx));
  }

  const frontRail = [];
  const fx = 0.197, arch = 0.012;
  for (let i = 0; i <= 10; i++) { const x = -fx + (2 * fx * i) / 10; frontRail.push([x, 0.36 + arch * Math.pow(Math.cos((x / fx) * Math.PI / 2), 1.5)]); }
  const frm = prism(kit, fillet([...frontRail, [fx, 0.435], [-fx, 0.435]], 0.0022, 2), 0.214, 0.236, { axes: 'xy', r0: 0.002, r1: 0.002, segs: 2 });
  add('front rail', frm);

  const brY = yTop(-0.177);
  const brZ = zc(0.38);
  add('back rail', prism(kit, fillet(rect(-rlX0, brY - 0.065, rlX0, brY), 0.0022, 2), brZ - 0.007, brZ + 0.015, { axes: 'xy', r0: 0.002, r1: 0.002, segs: 2 }));

  const zH = 0.02, yH = 0.156, xH = xc(zH) - 0.011, slopeP = (flX - 0.1875) / (0.202 - zFront(0.155));
  const hs = [[-xH, yH - 0.014], [xH, yH - 0.014], ...resample([[xH, yH + 0.014], [-xH, yH + 0.014]], 0.025, false)];
  const hm = prism(kit, fillet(hs, 0.0027, 2), zH - 0.011, zH + 0.011, { axes: 'xy', r0: 0.0025, r1: 0.0025, segs: 2 });
  warp(hm, ([x, y, z]) => [x + (x / xH) * (z - zH) * slopeP, y - wear * 0.0016 * Math.exp(-(((x - 0.03) / 0.06) ** 2)) * smooth((y - yH + 0.014) / 0.028), z]);
  add('middle stretcher', hm);

  const sag = 0.018, bandZ = (x) => -sag * (1 - (x / rlX0) ** 2);
  const backRail = (name, y0, y1, archUp, topR) => {
    const xs = []; for (let i = 0; i <= 12; i++) xs.push(-rlX0 + (2 * rlX0 * i) / 12);
    const band = [...xs.map((x) => [x, bandZ(x) + 0.011]), ...xs.slice().reverse().map((x) => [x, bandZ(x) - 0.011])];
    const m = prism(kit, fillet(band, 0.0038, 2), y0, y1, { axes: 'xz', r0: 0.0025, r1: topR, segs: 3 });
    const yRef = (y0 + y1) / 2;
    warp(m, ([x, y, z]) => {
      const yy = y + archUp * (1 - (x / rlX0) ** 2) * ((y - y0) / (y1 - y0));
      return [x, yy, z + zc(yy)];
    });
    add(name, m);
  };
  backRail('crest rail', 0.865, 0.945, 0.012, (p) => 0.0035 + 0.002 * wear * Math.exp(-((p[0] / 0.07) ** 2)));
  backRail('lower back rail', 0.6, 0.645, 0, 0.0025);

  for (let i = 0; i < 3; i++) {
    const x0 = (i - 1) * 0.095 + J(0.0012), ang = Math.atan2(-2 * sag * x0 / (rlX0 * rlX0) * -1, 1), tw = J(0.004);
    const c = Math.cos(ang + tw), s = Math.sin(ang + tw);
    const r = fillet(rect(-0.028, -0.006, 0.028, 0.006), 0.0028, 3).map(([a, b]) => [x0 + a * c - b * s, bandZ(x0) + a * s + b * c]);
    const m = prism(kit, r, 0.635, 0.875, { axes: 'xz', r0: 0.001, r1: 0.001, segs: 1, levels: [0.645, 0.865] });
    warp(m, ([x, y, z]) => [x, y, z + zc(y)]);
    add(`back slat ${i + 1}`, m);
  }

  const peg = (name, pos, dir, spin = 0) => {
    const sq = fillet(rect(-0.0043, -0.0043, 0.0043, 0.0043), 0.0012, 1);
    const pr = 0.001 + J(0.0003);
    const m = prism(kit, sq, -0.006, pr, { axes: 'xy', r0: 0, r1: 0.0009, segs: 1 });
    const a = spin + J(0.06);
    warp(m, ([x, y, z]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z]);
    const d = dir, l = Math.hypot(...d), w = [d[0] / l, d[1] / l, d[2] / l];
    const up = Math.abs(w[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(up, w)), v = cross(w, u);
    warp(m, ([x, y, z]) => [pos[0] + u[0] * x + v[0] * y + w[0] * z, pos[1] + u[1] * x + v[1] * y + w[1] * z, pos[2] + u[2] * x + v[2] * y + w[2] * z]);
    add(name, m);
  };
  for (const sx of [1, -1]) {
    for (const y of [0.388, 0.418]) peg('peg', [sx * 0.207, y, 0.24], [0, 0, 1]);
    for (const y of [0.372, 0.402]) peg('peg', [sx * 0.235, y, 0.212], [sx, 0, 0]);
    for (const y of [0.372, 0.402]) peg('peg', [sx * 0.205, y, zFront(y) - 0.012], [sx, 0, 0]);
    for (const y of [0.37, 0.398, 0.622, 0.885, 0.925]) peg('peg', [sx * 0.183, y, zBack(y)], [0, zBackSlope(y), -1]);
  }

  const block = (poly, depth) => {
    const zs = poly.map((p) => p[1]), zm = (Math.min(...zs) + Math.max(...zs)) / 2, yt = yTop(zm) - 0.0004;
    const m = prism(kit, fillet(poly, 0.0023, 2), yt - depth, yt, { axes: 'xz', r0: 0.002, r1: 0.0008, segs: 2 });
    warp(m, ([x, y, z]) => [x, y + yTop(z) - yTop(zm), z]);
    return m;
  };
  for (const sx of [1, -1]) {
    const xi = (z) => xOuter(z) - 0.0222;
    const fb = [[0.125, 0.2138], [0.1955, 0.2138], [0.1955, 0.2005], [xi(0.2005), 0.2005], [xi(0.13), 0.13]].map(([x, z]) => [sx * x, z]);
    add('corner block front', block(ccw(fb), 0.045));
    const bz = brZ + 0.0152;
    const rb = [[0.11, bz], [xi(-0.12), -0.12], [xi(-0.1755), -0.1755], [0.168, -0.1755], [0.168, bz]].map(([x, z]) => [sx * x, z]);
    add('corner block back', block(ccw(rb), 0.04));
  }

  const seatTs = 0.026, nx = 0.1695, sz = zFront(0.43) + 0.0005;
  const plan = [[-0.245, 0.255], [0.245, 0.255], [0.212, sz], [nx, sz], [nx, -0.205], [-nx, -0.205], [-nx, sz], [-0.212, sz]];
  const planR = fillet(plan, (p, i) => (i < 2 ? 0.035 : i === 2 || i === 7 ? 0.006 : i === 4 || i === 5 ? 0.008 : 0.001), 4);
  const { sdf } = kit;
  let seat = sdf.extrude(planR.map(([x, z]) => [x, z]), seatTs, { radius: 0.0035 }).rotate(90, 0, 0);
  seat = seat.subtract(sdf.ellipsoid(0.3, 0.05, 0.26).move(0, seatTs / 2 + 0.05 - 0.0065, -0.02), 0.03);
  seat = seat.subtract(sdf.capsule([-0.4, 0.0185, 0.262], [0.4, 0.0185, 0.262], 0.014), 0.008 + 0.004 * wear);
  const tS = performance.now();
  const seatMesh = await kit.sdf.mesh(seat, { voxel });
  const tU = performance.now();
  const tilt = Math.atan(k);
  warp(seatMesh, ([x, y, z]) => {
    const yy = y + seatTs / 2, c = Math.cos(tilt), s = Math.sin(tilt);
    const z2 = z * c - yy * s, y2 = z * s + yy * c;
    return [x, y2 + yTop(0), z2];
  });
  add('seat', await kit.unwrap(seatMesh, { layout: 'tile' }));
  if (typeof process !== 'undefined') console.log('seat mesh ms', Math.round(tU - tS), 'unwrap ms', Math.round(performance.now() - tU), seatMesh.stats);

  const material = { name: 'chair neutral', color, roughness: 0.62 };
  const parts = split ? pieces.map((p) => ({ mesh: p.mesh, material: { ...material, name: p.name } })) : [{ mesh: kit.Mesh.merge(...pieces.map((p) => p.mesh)), material }];
  return {
    parts,
    collider: [
      { type: 'box', size: [0.49, 0.46, 0.46], center: [0, 0, 0.02], name: 'seat' },
      { type: 'box', size: [0.41, 0.53, 0.05], center: [0, 0.45, -0.24], name: 'back' },
    ],
  };
}

function fixWinding(m, sx) {
  if (sx > 0) return m;
  for (let i = 0; i < m.uv.length; i += 2) m.uv[i] = -m.uv[i];
  for (let i = 0; i < m.idx.length; i += 3) { const t = m.idx[i + 1]; m.idx[i + 1] = m.idx[i + 2]; m.idx[i + 2] = t; }
  return m;
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
