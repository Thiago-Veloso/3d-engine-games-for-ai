import { lin } from '../shapes/stone.js';

export const MINER_PALETTE = {
  skin: '#eba882', cheek: '#e8957a', nose: '#e39a78', ear: '#df9877', eye: '#2a1d17', eyeWhite: '#f6f0e6', eyeGlint: '#ffffff', brow: '#2c1d15', mouth: '#5a2a20',
  hair: '#4d3524',
  shirt: '#e7d3a6', shirtLight: '#dcc493',
  vest: '#c2452f', vestDark: '#9e3527',
  scarf: '#e67a26', scarfDark: '#c8631b',
  trousers: '#62834c', trousersDark: '#536f40', belt: '#4a3020', buckle: '#d1a64e',
  boot: '#8f5c37', bootCuff: '#a8714a', sole: '#3a2a20',
  strap: '#7d5236', satchel: '#946139', satchelFlap: '#7b4d2c', holster: '#563520', holsterRim: '#a8743f',
  helmet: '#e2a83a', helmetDark: '#c08a2c', lamp: '#3a3632', bezel: '#b08840',
};

const JAW = 1.35;
const HEAD = 0.86;
const SHOULDER = [0.3, 1.24, 0];
const ARM_ANGLE = 10;
const UPPER = 0.27;
const FORE = 0.24;
const HIP_X = 0.118;
const KNEE_LINE = 0.4;
const WAIST_LINE = 0.9;
const LEG_SHORTEN = 0.82;
const DROP = (WAIST_LINE - KNEE_LINE) * (1 - LEG_SHORTEN);
const headPoint = ([x, y, z]) => [x * HEAD, JAW + (y - JAW) * HEAD, z * HEAD];
const bodyPoint = ([x, y, z]) => [x, y <= KNEE_LINE ? y : y <= WAIST_LINE ? KNEE_LINE + (y - KNEE_LINE) * LEG_SHORTEN : y - DROP, z];
const lowered = ([x, y, z]) => [x, y - DROP, z];
const FIST = 1.25;
const fist = ([x, y, z]) => [x * FIST, -0.5 + (y + 0.5) * FIST, 0.03 + (z - 0.03) * FIST];

const TORSO = [
  { y: 0.92, w: 0.4, d: 0.25, c: 0.06 },
  { y: 1.02, w: 0.43, d: 0.27, c: 0.07, z: 0.01 },
  { y: 1.12, w: 0.48, d: 0.28, c: 0.07, z: 0.01 },
  { y: 1.2, w: 0.53, d: 0.28, c: 0.08 },
  { y: 1.26, w: 0.52, d: 0.26, c: 0.09 },
  { y: 1.31, w: 0.38, d: 0.22, c: 0.07 },
  { y: 1.34, w: 0.22, d: 0.17, c: 0.05 },
];
const VEST = TORSO.filter((q) => q.y >= 1.02).map((q) => ({ ...q, w: q.w + 0.03, d: q.d + 0.03, c: q.c + 0.01 }));
VEST.unshift({ y: 0.97, w: 0.455, d: 0.295, c: 0.075, z: 0.01 });

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));

function outward(mesh) {
  let v = 0;
  for (let i = 0; i < mesh.idx.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => { const j = mesh.idx[i + k] * 3; return [mesh.p[j], mesh.p[j + 1], mesh.p[j + 2]]; });
    v += dot(a, cross(b, c));
  }
  if (v < 0) for (let i = 0; i < mesh.idx.length; i += 3) { const t = mesh.idx[i + 1]; mesh.idx[i + 1] = mesh.idx[i + 2]; mesh.idx[i + 2] = t; }
  return mesh;
}

function loft(kit, rings, { axis = 'y' } = {}) {
  const m = new kit.Mesh();
  const at = (t, u, v) => (axis === 'y' ? [u, t, v] : axis === 'z' ? [u, v, t] : [t, u, v]);
  const ids = rings.map(({ y, w, d, c = Math.min(w, d) * 0.2, x = 0, z = 0 }) => {
    const hw = w / 2, hd = d / 2, k = Math.min(c, hw * 0.9, hd * 0.9);
    const pts = [[hw, hd - k], [hw, -hd + k], [hw - k, -hd], [-hw + k, -hd], [-hw, -hd + k], [-hw, hd - k], [-hw + k, hd], [hw - k, hd]];
    return pts.map(([u, v]) => m.addVertex(at(y, x + u, z + v)));
  });
  for (let r = 0; r < ids.length - 1; r++) for (let k = 0; k < 8; k++) {
    const k2 = (k + 1) % 8;
    m.addQuad(ids[r][k], ids[r][k2], ids[r + 1][k2], ids[r + 1][k]);
  }
  const cap = (ring, flip) => { for (let k = 1; k < 7; k++) flip ? m.addTri(ring[0], ring[k + 1], ring[k]) : m.addTri(ring[0], ring[k], ring[k + 1]); };
  cap(ids[0], true);
  cap(ids[ids.length - 1], false);
  return outward(m);
}

function block(kit, w, h, d, at, { c } = {}) {
  return loft(kit, [{ y: at[1] - h / 2, w, d, c, x: at[0], z: at[2] }, { y: at[1] + h / 2, w, d, c, x: at[0], z: at[2] }]);
}

function ribbon(kit, pts, normals, width, thick, sink = 0.003) {
  const m = new kit.Mesh(), rings = [];
  for (let i = 0; i < pts.length; i++) {
    const t = unit(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]));
    const n = normals[i], s = unit(cross(t, n)), hw = width / 2;
    const base = sub(pts[i], mul(n, sink)), top = add(pts[i], mul(n, thick));
    rings.push([sub(base, mul(s, hw)), add(base, mul(s, hw)), add(top, mul(s, hw)), sub(top, mul(s, hw))].map((p) => m.addVertex(p)));
  }
  for (let r = 0; r < rings.length - 1; r++) for (let k = 0; k < 4; k++) {
    const k2 = (k + 1) % 4;
    m.addQuad(rings[r][k], rings[r][k2], rings[r + 1][k2], rings[r + 1][k]);
  }
  const a = rings[0], b = rings[rings.length - 1];
  m.addQuad(a[0], a[3], a[2], a[1]);
  m.addQuad(b[0], b[1], b[2], b[3]);
  return outward(m);
}

function project(mesh, from, toward) {
  const dir = unit(sub(toward, from));
  let best = null;
  for (let i = 0; i < mesh.idx.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => { const j = mesh.idx[i + k] * 3; return [mesh.p[j], mesh.p[j + 1], mesh.p[j + 2]]; });
    const e1 = sub(b, a), e2 = sub(c, a), pv = cross(dir, e2), det = dot(e1, pv);
    if (Math.abs(det) < 1e-12) continue;
    const tv = sub(from, a), u = dot(tv, pv) / det;
    if (u < 0 || u > 1) continue;
    const qv = cross(tv, e1), v = dot(dir, qv) / det;
    if (v < 0 || u + v > 1) continue;
    const t = dot(e2, qv) / det;
    if (t > 0 && (!best || t > best.t)) best = { t, n: unit(cross(e1, e2)) };
  }
  const p = add(from, mul(dir, best.t));
  const n = dot(best.n, dir) < 0 ? mul(best.n, -1) : best.n;
  return { p, n };
}

function hash(n, seed) {
  const q = Math.round(n[0] * 40) * 73856093 ^ Math.round(n[1] * 40) * 19349663 ^ Math.round(n[2] * 40) * 83492791 ^ seed * 2654435761;
  return ((q >>> 0) % 1000) / 1000 - 0.5;
}

function paint(mesh, hex, seed, vary = 0.07) {
  const c = lin(hex);
  mesh.computeNormals({ flat: true });
  return mesh.colorize((p, n) => { const k = 1 + vary * hash(n, seed); return [c[0] * k, c[1] * k, c[2] * k, 0]; });
}

function armPoint(s, [x, y, z]) {
  const a = s * ARM_ANGLE * Math.PI / 180, c = Math.cos(a), n = Math.sin(a);
  return lowered([x * c - y * n + s * SHOULDER[0], x * n + y * c + SHOULDER[1], z + SHOULDER[2]]);
}

function along(kit, a, b, rings) {
  const dir = unit(sub(b, a)), len = Math.hypot(...sub(b, a));
  const side = unit(cross(dir, Math.abs(dir[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0])), up = cross(side, dir);
  return outward(loft(kit, rings.map((q) => ({ ...q, y: q.y * len }))).deform(([x, y, z]) => add(a, add(add(mul(side, x), mul(dir, y)), mul(up, z)))));
}

function skeleton(kit) {
  const J = [{ name: 'root', at: [0, 0, 0] }, { name: 'hips', parent: 'root', at: [0, 0.9, 0] },
    { name: 'spine', parent: 'hips', at: [0, 1.03, 0] }, { name: 'chest', parent: 'spine', at: [0, 1.17, 0] },
    { name: 'neck', parent: 'chest', at: [0, 1.3, -0.01] }, { name: 'head', parent: 'neck', at: [0, JAW, -0.01], tail: headPoint([0, JAW + 0.42, -0.01]) },
    { name: 'helmet', parent: 'head', at: headPoint([0, JAW + 0.3, 0]) },
    { name: 'back', parent: 'chest', at: [0.0, 1.12, -0.21] },
    { name: 'belt', parent: 'hips', at: [-0.23, 0.95, 0.03] }];
  const A = [];
  for (const [s, side] of [[1, 'L'], [-1, 'R']]) {
    J.push({ name: `shoulder.${side}`, parent: 'chest', at: [s * 0.08, 1.27, 0] });
    A.push({ name: `upperarm.${side}`, parent: `shoulder.${side}`, at: armPoint(s, [0, 0, 0]) });
    A.push({ name: `forearm.${side}`, parent: `upperarm.${side}`, at: armPoint(s, [0, -UPPER, 0.01]) });
    A.push({ name: `hand.${side}`, parent: `forearm.${side}`, at: armPoint(s, [0, -UPPER - FORE, 0.025]) });
    A.push({ name: `fingers.${side}`, parent: `hand.${side}`, at: armPoint(s, fist([0, -0.575, 0.03])), tail: armPoint(s, fist([0, -0.645, 0.035])) });
    A.push({ name: `thumb.${side}`, parent: `hand.${side}`, at: armPoint(s, fist([-s * 0.02, -0.53, 0.075])), tail: armPoint(s, fist([-s * 0.025, -0.585, 0.09])) });
    A.push({ name: side === 'R' ? 'tool.R' : 'hold.L', parent: `hand.${side}`, at: armPoint(s, fist([-s * 0.005, -0.59, 0.035])) });
    const x = s * HIP_X;
    J.push({ name: `thigh.${side}`, parent: 'hips', at: [x, 0.84, 0] });
    J.push({ name: `shin.${side}`, parent: `thigh.${side}`, at: [x, 0.47, 0.01] });
    J.push({ name: `foot.${side}`, parent: `shin.${side}`, at: [x, 0.11, -0.01] });
    J.push({ name: `toe.${side}`, parent: `foot.${side}`, at: [x, 0.04, 0.11], tail: [x, 0.04, 0.21] });
  }
  return kit.skeleton([...J.map((q) => ({ ...q, at: bodyPoint(q.at), tail: q.tail && bodyPoint(q.tail) })), ...A]);
}

function weigh(kit, skel, mesh, only, blend = 0.05) {
  return typeof only === 'string' ? kit.bindJoint(mesh, skel, only) : kit.autoWeights(mesh, skel, { only, blend });
}

async function torso(kit, P) {
  const shirt = loft(kit, TORSO);
  const gap = kit.extrude([[-0.19, 0.95], [0.19, 0.95], [0.08, 1.33], [-0.08, 1.33]], 0.4).translate(0, 0, 0.02);
  const vest = await kit.csg.subtract(loft(kit, VEST), gap);
  const out = [[shirt.clone(), P.shirt], [vest, P.vest]];
  const front = (x, y) => project(shirt, [x, y, 0], [x, y, 1]);
  return { shirt, parts: out };
}

function crossStrap(kit, shirt) {
  const line = (t) => [-0.15 + 0.4 * t, 1.27 - 0.3 * t];
  const top = [[-0.14, 1.0, 0], [0, 1, 0.5]], top2 = [[-0.155, 1.0, 0], [0, 1, 0]], top3 = [[-0.16, 1.0, 0], [0, 1, -0.5]];
  const fr = [0.12, 0.3, 0.5, 0.7, 0.86].map((t) => { const [x, y] = line(t); return [[x, y, 0], [0, 0, 1]]; });
  const bk = [0.86, 0.7, 0.5, 0.3, 0.12].map((t) => { const [x, y] = line(t); return [[x, y, 0], [0, 0, -1]]; });
  const guide = [...fr.reverse(), top, top2, top3, ...bk.reverse()];
  const hits = guide.map(([o, d]) => project(shirt, o, add(o, d)));
  const lift = (h) => add(h.p, mul(h.n, 0.016));
  const pts = [[0.235, 0.95, 0.13], ...hits.map(lift), [0.235, 0.95, -0.03]];
  const nrm = [[0, 0, 1], ...hits.map((h) => h.n), [0, 0, -1]].map(unit);
  return { strap: ribbon(kit, pts, nrm, 0.055, 0.014), back: hits.slice(-5).map(lift), backN: hits.slice(-5).map((h) => h.n) };
}

function satchel(kit, P, size) {
  const c = [0.255, 0.87, 0.055], f = (p) => add(c, mul(sub(p, c), size));
  const parts = [
    [loft(kit, [{ y: 0.79, w: 0.075, d: 0.19, c: 0.022, x: 0.255, z: 0.055 }, { y: 0.83, w: 0.085, d: 0.205, c: 0.026, x: 0.257, z: 0.055 }, { y: 0.95, w: 0.08, d: 0.195, c: 0.025, x: 0.255, z: 0.055 }]), P.satchel],
    [loft(kit, [{ y: 0.86, w: 0.095, d: 0.215, c: 0.03, x: 0.26, z: 0.055 }, { y: 0.96, w: 0.088, d: 0.205, c: 0.028, x: 0.257, z: 0.055 }]), P.satchelFlap],
    [block(kit, 0.02, 0.03, 0.04, [0.31, 0.875, 0.055], { c: 0.006 }), P.buckle],
  ];
  for (const [m] of parts) m.deform(f);
  return parts;
}

function holster(kit, P, strap) {
  const pts = strap.back, n = unit(add(strap.backN[1], strap.backN[3]));
  const a = add(add(pts[0], mul(n, 0.06)), mul(unit(sub(pts[0], pts[4])), 0.08)), b = add(pts[3], mul(n, 0.06));
  return [
    [along(kit, a, b, [{ y: 0, w: 0.085, d: 0.06, c: 0.022 }, { y: 0.15, w: 0.08, d: 0.058, c: 0.022 }, { y: 1, w: 0.06, d: 0.045, c: 0.016 }]), P.holster],
    [along(kit, a, b, [{ y: -0.03, w: 0.115, d: 0.085, c: 0.03 }, { y: 0.1, w: 0.11, d: 0.082, c: 0.03 }]), P.holsterRim],
  ];
}

function scarf(kit, P) {
  const parts = [
    [loft(kit, [{ y: 1.22, w: 0.44, d: 0.35, c: 0.13, z: 0.02 }, { y: 1.29, w: 0.48, d: 0.38, c: 0.14, z: 0.025 }, { y: 1.35, w: 0.38, d: 0.33, c: 0.12, z: 0.02 }, { y: 1.405, w: 0.27, d: 0.24, c: 0.09, z: 0.01 }]), P.scarf],
  ];
  const drape = kit.extrude([[-0.2, 0], [0.19, 0], [0.12, -0.12], [0.02, -0.27]], 0.07).translate(0, 0, -0.035).rotate(4, 0, 0).translate(0, 1.27, 0.19);
  const fold = kit.extrude([[-0.12, 0], [0.12, 0], [0.04, -0.17]], 0.05).translate(0, 0, -0.025).rotate(4, 0, -9).translate(-0.05, 1.29, 0.23);
  parts.push([outward(drape), P.scarf], [outward(fold), P.scarfDark]);
  return parts;
}

function pelvis(kit, P) {
  return [
    [loft(kit, [{ y: 0.7, w: 0.38, d: 0.24, c: 0.06 }, { y: 0.8, w: 0.42, d: 0.26, c: 0.065 }, { y: 0.96, w: 0.43, d: 0.27, c: 0.07, z: 0.005 }]), P.trousers, ['hips', 'spine', 'thigh.L', 'thigh.R']],
    [loft(kit, [{ y: 0.915, w: 0.445, d: 0.29, c: 0.075, z: 0.005 }, { y: 0.97, w: 0.445, d: 0.29, c: 0.075, z: 0.005 }]), P.belt, ['hips', 'spine']],
    [block(kit, 0.07, 0.055, 0.022, [0, 0.943, 0.152], { c: 0.01 }), P.buckle, 'hips'],
  ];
}

function leg(kit, P, s) {
  const x = s * HIP_X, side = s > 0 ? 'L' : 'R', foot = `foot.${side}`, toe = `toe.${side}`;
  const zx = (rings) => loft(kit, rings.map((r) => ({ ...r, x: x + (r.x ?? 0) })), { axis: 'z' });
  return [
    [loft(kit, [{ y: 0.3, w: 0.15, d: 0.16, c: 0.04, x }, { y: 0.47, w: 0.162, d: 0.17, c: 0.045, x, z: 0.012 }, { y: 0.64, w: 0.18, d: 0.19, c: 0.05, x: x + s * 0.004 }, { y: 0.84, w: 0.2, d: 0.22, c: 0.055, x: x + s * 0.008 }]), P.trousers, ['hips', `thigh.${side}`, `shin.${side}`]],
    [loft(kit, [{ y: 0.03, w: 0.152, d: 0.19, c: 0.045, x }, { y: 0.14, w: 0.152, d: 0.175, c: 0.045, x }, { y: 0.31, w: 0.16, d: 0.172, c: 0.045, x, z: 0.004 }]), P.boot, [foot, `shin.${side}`]],
    [loft(kit, [{ y: 0.29, w: 0.182, d: 0.198, c: 0.05, x, z: 0.004 }, { y: 0.39, w: 0.205, d: 0.218, c: 0.055, x: x + s * 0.004, z: 0.008 }]), P.bootCuff, [`shin.${side}`]],
    [zx([{ y: -0.05, w: 0.152, d: 0.125, c: 0.04, z: 0.095 }, { y: 0.12, w: 0.155, d: 0.105, c: 0.042, z: 0.085 }, { y: 0.19, w: 0.135, d: 0.07, c: 0.032, z: 0.068 }, { y: 0.215, w: 0.1, d: 0.042, c: 0.02, z: 0.055 }]), P.boot, [foot, toe]],
    [zx([{ y: -0.12, w: 0.166, d: 0.038, c: 0.012, z: 0.018 }, { y: 0.17, w: 0.168, d: 0.038, c: 0.012, z: 0.018 }, { y: 0.225, w: 0.12, d: 0.036, c: 0.012, z: 0.019 }]), P.sole, [foot, toe]],
  ];
}

function arm(kit, P, s) {
  const side = s > 0 ? 'L' : 'R', lx = (v) => s * v;
  const parts = [
    [loft(kit, [{ y: 0.035, w: 0.13, d: 0.13, c: 0.045 }, { y: -0.05, w: 0.15, d: 0.155, c: 0.045 }, { y: -0.21, w: 0.14, d: 0.145, c: 0.042 }]), P.shirt, [`shoulder.${side}`, `upperarm.${side}`, `forearm.${side}`]],
    [loft(kit, [{ y: 0.055, w: 0.15, d: 0.15, c: 0.05 }, { y: -0.03, w: 0.172, d: 0.175, c: 0.052 }, { y: -0.1, w: 0.166, d: 0.17, c: 0.05 }]), P.vest, [`shoulder.${side}`, `upperarm.${side}`]],
    [loft(kit, [{ y: -0.19, w: 0.16, d: 0.165, c: 0.048 }, { y: -0.235, w: 0.168, d: 0.172, c: 0.05 }, { y: -0.285, w: 0.156, d: 0.16, c: 0.047 }]), P.shirtLight, [`upperarm.${side}`, `forearm.${side}`]],
    [loft(kit, [{ y: -0.25, w: 0.12, d: 0.126, c: 0.036, z: 0.008 }, { y: -0.34, w: 0.134, d: 0.14, c: 0.04, z: 0.012 }, { y: -0.5, w: 0.112, d: 0.118, c: 0.035, z: 0.022 }]), P.skin, [`upperarm.${side}`, `forearm.${side}`, `hand.${side}`]],
    [loft(kit, [{ y: -0.495, w: 0.1, d: 0.118, c: 0.03, z: 0.025 }, { y: -0.535, w: 0.112, d: 0.135, c: 0.034, z: 0.028 }, { y: -0.58, w: 0.108, d: 0.13, c: 0.034, z: 0.03 }]), P.skin, `hand.${side}`],
    [loft(kit, [{ y: -0.57, w: 0.108, d: 0.128, c: 0.032, z: 0.032 }, { y: -0.62, w: 0.1, d: 0.12, c: 0.034, z: 0.036 }, { y: -0.648, w: 0.082, d: 0.098, c: 0.03, z: 0.034 }]), P.skin, `fingers.${side}`],
    [loft(kit, [{ y: -0.53, w: 0.048, d: 0.048, c: 0.015, x: lx(-0.022), z: 0.085 }, { y: -0.565, w: 0.046, d: 0.046, c: 0.015, x: lx(-0.026), z: 0.095 }, { y: -0.595, w: 0.038, d: 0.038, c: 0.012, x: lx(-0.028), z: 0.098 }]), P.skin, `thumb.${side}`],
  ];
  parts.forEach(([m], i) => m.deform((q) => armPoint(s, i >= 4 ? fist(q) : q)));
  return parts;
}

async function head(kit, P, { capped, seed }) {
  const j = JAW;
  const skull = loft(kit, [{ y: j, w: 0.28, d: 0.28, c: 0.06 }, { y: j + 0.04, w: 0.34, d: 0.33, c: 0.07 }, { y: j + 0.16, w: 0.37, d: 0.36, c: 0.075 }, { y: j + 0.32, w: 0.37, d: 0.35, c: 0.08 }, { y: j + 0.4, w: 0.31, d: 0.3, c: 0.08 }]);
  const beardRaw = loft(kit, [{ y: j - 0.035, w: 0.26, d: 0.25, c: 0.06, z: 0.02 }, { y: j, w: 0.31, d: 0.3, c: 0.07, z: 0.015 }, { y: j + 0.05, w: 0.36, d: 0.35, c: 0.075, z: 0.01 }, { y: j + 0.16, w: 0.39, d: 0.38, c: 0.08 }, { y: j + 0.25, w: 0.39, d: 0.38, c: 0.08 }]);
  const slope = Math.atan(0.5) * 180 / Math.PI, n = unit([0, 1, 0.5]);
  const under = kit.box(1, 1, 1).rotate(slope, 0, 0).translate(...sub([0, j + 0.2, 0], mul(n, 0.5)));
  const front = kit.box(1, 1, 1).translate(0, j, -0.07 + 0.5);
  const beard = await kit.csg.intersect(await kit.csg.intersect(beardRaw, under), front);
  const hairRaw = loft(kit, [{ y: j - 0.05, w: 0.26, d: 0.26, c: 0.06, z: -0.012 }, { y: j + 0.005, w: 0.315, d: 0.312, c: 0.07, z: -0.006 }, { y: j + 0.06, w: 0.362, d: 0.357, c: 0.075 }, { y: j + 0.13, w: 0.384, d: 0.374, c: 0.08 }, { y: j + 0.3, w: 0.39, d: 0.38, c: 0.08 }, { y: j + 0.37, w: 0.36, d: 0.35, c: 0.08 }]);
  const hairBack = await kit.csg.intersect(hairRaw, kit.box(1, 1, 1).translate(0, j, 0.03 - 0.5));
  const cap = loft(kit, [{ y: j + 0.29, w: 0.392, d: 0.36, c: 0.08, z: -0.018 }, { y: j + 0.37, w: 0.392, d: 0.388, c: 0.105, z: -0.004 }, { y: j + 0.42, w: 0.355, d: 0.345, c: 0.1, z: -0.004 }, { y: j + 0.45, w: 0.25, d: 0.24, c: 0.065, z: -0.004 }]);
  const parts = [[skull, P.skin], [beard, P.hair, 790], [hairBack, P.hair, 790], [cap.clone(), P.hair, 790]];
  if (!capped) parts.push(...tufts(kit, P, cap, seed));
  parts.push([loft(kit, [{ y: j + 0.105, w: 0.082, d: 0.05, c: 0.018, z: 0.188 }, { y: j + 0.14, w: 0.072, d: 0.05, c: 0.018, z: 0.19 }, { y: j + 0.2, w: 0.04, d: 0.026, c: 0.01, z: 0.181 }]), P.nose]);
  for (const s of [1, -1]) {
    parts.push([loft(kit, [{ y: j + 0.178, w: 0.05, d: 0.014, c: 0.02, x: s * 0.082, z: 0.18 }, { y: j + 0.198, w: 0.074, d: 0.014, c: 0.028, x: s * 0.082, z: 0.18 }, { y: j + 0.24, w: 0.074, d: 0.014, c: 0.028, x: s * 0.082, z: 0.18 }, { y: j + 0.26, w: 0.05, d: 0.014, c: 0.02, x: s * 0.082, z: 0.18 }]), P.eyeWhite]);
    parts.push([loft(kit, [{ y: j + 0.185, w: 0.036, d: 0.012, c: 0.014, x: s * 0.078, z: 0.186 }, { y: j + 0.2, w: 0.056, d: 0.012, c: 0.02, x: s * 0.078, z: 0.186 }, { y: j + 0.237, w: 0.056, d: 0.012, c: 0.02, x: s * 0.078, z: 0.186 }, { y: j + 0.252, w: 0.036, d: 0.012, c: 0.014, x: s * 0.078, z: 0.186 }]), P.eye]);
    parts.push([block(kit, 0.016, 0.018, 0.006, [s * 0.078 + 0.011, j + 0.233, 0.193]), P.eyeGlint]);
    parts.push([block(kit, 0.06, 0.035, 0.012, [s * 0.112, j + 0.15, 0.176], { c: 0.01 }), P.cheek]);
    const brow = loft(kit, [{ y: -0.017, w: 0.098, d: 0.03, c: 0.009 }, { y: 0.017, w: 0.09, d: 0.03, c: 0.009 }]);
    brow.deform(([x, y, z]) => { const a = -s * 8 * Math.PI / 180; return [x * Math.cos(a) - y * Math.sin(a) + s * 0.083, x * Math.sin(a) + y * Math.cos(a) + j + 0.3, z + 0.182]; });
    parts.push([brow, P.brow]);
    parts.push([loft(kit, [{ y: j + 0.15, w: 0.05, d: 0.06, c: 0.016, x: s * 0.2, z: -0.005 }, { y: j + 0.25, w: 0.05, d: 0.065, c: 0.018, x: s * 0.2, z: -0.01 }]), P.ear]);
  }
  parts.push([block(kit, 0.055, 0.01, 0.014, [0, j + 0.072, 0.19], { c: 0.004 }), P.mouth]);
  if (!capped) for (const [x, w, h] of [[-0.11, 0.06, 0.05], [-0.04, 0.08, 0.075], [0.04, 0.075, 0.06], [0.115, 0.06, 0.045]]) {
    parts.push([loft(kit, [{ y: j + 0.375 - h, w: w * 0.5, d: 0.026, c: 0.008, x: x * 1.05, z: 0.178 }, { y: j + 0.38, w, d: 0.05, c: 0.015, x, z: 0.172 }]), P.hair, 790]);
  }
  return parts;
}

const TUFTS = [[0.1, 0.52, 0.2], [-0.06, 0.54, 0.21], [0.15, 0.6, 0.05], [-0.1, 0.63, 0.04], [0.02, 0.66, 0.08], [0.04, 0.58, -0.2], [-0.16, 0.47, -0.14], [0.17, 0.47, -0.13], [0.23, 0.43, 0.07], [-0.23, 0.44, 0.06], [-0.02, 0.6, -0.08], [0.2, 0.52, -0.02]];

function tufts(kit, P, cap, seed) {
  const r = kit.noise.rng(seed * 7 + 3), C = [0, JAW + 0.3, 0];
  return TUFTS.map(([x, y, z], i) => {
    const { p, n } = project(cap, C, [x, JAW + y, z]);
    const dir = unit(add(add(n, [x * 1.2, 0.1, -0.6]), [r.range(-0.3, 0.3), r.range(0, 0.15), r.range(-0.2, 0.2)]));
    const v = unit(cross([1, 0, 0], dir)), u = cross(dir, v);
    const w = r.range(0.12, 0.15), len = r.range(0.04, 0.065), bend = r.range(-0.02, 0.02);
    const m = loft(kit, [{ y: -0.04, w, d: w * 0.7, c: 0.025 }, { y: len * 0.45, w: w * 0.78, d: w * 0.58, c: 0.02, x: bend * 0.5 }, { y: len, w: w * 0.28, d: w * 0.24, c: 0.008, x: bend }]);
    m.deform(([a, b, c]) => add(p, add(add(mul(u, a), mul(dir, b)), mul(v, c))));
    return [m, P.hair, 791 + i];
  });
}

function helmet(kit, P) {
  const j = JAW;
  const shell = loft(kit, [{ y: j + 0.31, w: 0.41, d: 0.42, c: 0.09, z: 0.005 }, { y: j + 0.4, w: 0.41, d: 0.41, c: 0.1 }, { y: j + 0.47, w: 0.36, d: 0.36, c: 0.1 }, { y: j + 0.52, w: 0.27, d: 0.27, c: 0.08 }, { y: j + 0.545, w: 0.16, d: 0.17, c: 0.05 }]);
  const parts = [[shell.clone(), P.helmet]];
  parts.push([loft(kit, [{ y: j + 0.295, w: 0.47, d: 0.5, c: 0.1, z: 0.025 }, { y: j + 0.325, w: 0.468, d: 0.498, c: 0.1, z: 0.025 }]), P.helmetDark]);
  const C = [0, j + 0.3, 0];
  const ridge = [[0, j + 0.47, 0.4], [0, j + 0.6, 0.25], [0, j + 0.7, 0], [0, j + 0.6, -0.25], [0, j + 0.4, -0.4], [0, j + 0.33, -0.4]].map((g) => project(shell, C, g));
  parts.push([ribbon(kit, ridge.map((h) => h.p), ridge.map((h) => h.n), 0.05, 0.018), P.helmetDark]);
  const lampY = j + 0.405;
  const along = (rings) => loft(kit, rings, { axis: 'z' });
  parts.push([along([{ y: 0.19, w: 0.12, d: 0.07, c: 0.024, z: lampY - 0.002 }, { y: 0.222, w: 0.12, d: 0.07, c: 0.024, z: lampY - 0.002 }]), P.lamp]);
  parts.push([along([{ y: 0.2, w: 0.09, d: 0.09, c: 0.026, z: lampY }, { y: 0.255, w: 0.1, d: 0.1, c: 0.029, z: lampY }, { y: 0.265, w: 0.1, d: 0.1, c: 0.029, z: lampY }]), P.lamp]);
  parts.push([along([{ y: 0.262, w: 0.106, d: 0.106, c: 0.031, z: lampY }, { y: 0.276, w: 0.106, d: 0.106, c: 0.031, z: lampY }]), P.bezel]);
  const lens = along([{ y: 0.27, w: 0.074, d: 0.074, c: 0.022, z: lampY }, { y: 0.279, w: 0.07, d: 0.07, c: 0.021, z: lampY }]);
  return { parts, lens };
}

export async function build({ seed = 1, helmet: helmetLevel = 'off', bag: bagSize = 1, lamp = 1.2 } = {}, kit) {
  const wearHelmet = helmetLevel !== 'off' && helmetLevel !== false && helmetLevel !== 0;
  const P = MINER_PALETTE;
  const skel = skeleton(kit);
  const body = [];
  const crumple = ([x, y, z]) => { const f = 7, a = 0.012; return [x + a * kit.noise.noise3(x * f, y * f, z * f + 3.1), y + a * kit.noise.noise3(x * f + 7.3, y * f, z * f), z + a * kit.noise.noise3(x * f, y * f + 5.2, z * f)]; };
  const put = (mesh, hex, only, i, rigid, plain) => body.push(weigh(kit, skel, paint((plain ? mesh : mesh.deform(crumple)).deform(rigid ? (q) => q : bodyPoint), hex, seed * 31 + i, 0.07), only));
  const t = await torso(kit, P);
  t.parts.forEach(([m, hex], i) => put(m, hex, ['hips', 'spine', 'chest', 'neck', 'shoulder.L', 'shoulder.R'], 100 + i));
  put(loft(kit, [{ y: 1.26, w: 0.17, d: 0.16, c: 0.05, z: -0.005 }, { y: JAW + 0.05, w: 0.17, d: 0.16, c: 0.05, z: -0.005 }]), P.skin, ['chest', 'neck', 'head'], 1);
  scarf(kit, P).forEach(([m, hex], i) => put(m, hex, ['chest', 'neck'], 150 + i));
  const cs = crossStrap(kit, t.shirt);
  put(cs.strap, P.strap, ['hips', 'spine', 'chest', 'shoulder.R'], 160);
  holster(kit, P, cs).forEach(([m, hex], i) => put(m, hex, 'back', 170 + i));
  if (bagSize > 0) satchel(kit, P, 1 + (bagSize - 1) * 0.3).forEach(([m, hex], i) => put(m, hex, 'hips', 180 + i));
  pelvis(kit, P).forEach(([m, hex, only], i) => put(m, hex, only, 200 + i));
  for (const s of [1, -1]) {
    leg(kit, P, s).forEach(([m, hex, only], i) => put(m, hex, only, 300 + i + (s > 0 ? 0 : 50)));
    arm(kit, P, s).forEach(([m, hex, only], i) => put(m, hex, only, 400 + i + (s > 0 ? 0 : 50), true));
  }
  (await head(kit, P, { capped: wearHelmet, seed })).forEach(([m, hex, key], i) => put(m.deform(headPoint), hex, 'head', key ?? 700 + i, false, true));
  const parts = [{ name: 'miner', mesh: kit.Mesh.merge(...body).named('miner'), material: { name: 'miner', color: '#ffffff', roughness: 0.85, specular: 0.3 } }];
  if (wearHelmet) {
    const h = helmet(kit, P);
    const shell = kit.Mesh.merge(...h.parts.map(([m, hex], i) => paint(m.deform(headPoint).deform(bodyPoint), hex, seed * 31 + 800 + i, 0.06))).named('helmet');
    parts.push({ name: 'helmet', mesh: kit.bindJoint(shell, skel, 'helmet'), material: { name: 'miner helmet', color: '#ffffff', roughness: 0.42, specular: 0.5 } });
    const lens = paint(h.lens.deform(headPoint).deform(bodyPoint), '#fff3d6', 1, 0).named('lamp lens');
    parts.push({ name: 'lamp lens', mesh: kit.bindJoint(lens, skel, 'helmet'), material: { name: 'miner lamp lens', color: '#fff3d6', roughness: 0.2, emissive: '#ffd48a', emissiveStrength: lamp } });
  }
  return { parts, skeleton: skel };
}
