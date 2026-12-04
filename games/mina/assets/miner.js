import { lin } from '../shapes/stone.js';

export const MINER_PALETTE = {
  skin: '#f0a978', eye: '#2a1a12', eyeGlint: '#fff8ec', brow: '#3a2416', mouth: '#6e3024',
  hair: '#4f3522', beard: '#463020',
  shirt: '#ead6a8', shirtLight: '#dcc493',
  vest: '#c8442e', vestDark: '#a5372a',
  scarf: '#e8711f', scarfDark: '#c95c17',
  trousers: '#6a7347', belt: '#4a3020', buckle: '#d6aa50',
  boot: '#94603a', bootCuff: '#ad774b', sole: '#3a2a20',
  strap: '#7d5236', satchel: '#966339', satchelFlap: '#7d4f2d', holster: '#563520', holsterRim: '#a8743f',
  helmet: '#e2a83a', helmetDark: '#c08a2c', lamp: '#3a3632', bezel: '#b08840',
};

const JAW = 1.24;
const SHOULDER = [0.27, 1.12, 0];
const ARM_ANGLE = 10;
const UPPER = 0.25;
const FORE = 0.22;
const HIP_X = 0.11;
const ARM_STRETCH = 1.08;
const HEAD_SCALE = 1.1;
const headPoint = ([x, y, z]) => [x * HEAD_SCALE, JAW + (y - JAW) * HEAD_SCALE, z * HEAD_SCALE];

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
    if (u < -1e-4 || u > 1 + 1e-4) continue;
    const qv = cross(tv, e1), v = dot(dir, qv) / det;
    if (v < -1e-4 || u + v > 1 + 1e-4) continue;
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
  const l = y * ARM_STRETCH;
  return [x * c - l * n + s * SHOULDER[0], x * n + l * c + SHOULDER[1], z + SHOULDER[2]];
}

function halfSpace(sdf, n, point) {
  const u = unit(n);
  return sdf.plane(u, dot(u, point));
}

async function form(kit, shape, triangles, voxel = 0.012) {
  const m = await kit.sdf.mesh(shape, { voxel, normals: false });
  return m.triangleCount > triangles ? m.simplify({ triangles }) : m;
}

function skeleton(kit) {
  const J = [{ name: 'root', at: [0, 0, 0] }, { name: 'hips', parent: 'root', at: [0, 0.8, 0] },
    { name: 'spine', parent: 'hips', at: [0, 0.93, 0] }, { name: 'chest', parent: 'spine', at: [0, 1.06, 0] },
    { name: 'neck', parent: 'chest', at: [0, 1.18, -0.01] }, { name: 'head', parent: 'neck', at: [0, JAW, -0.01], tail: headPoint([0, 1.6, -0.01]) },
    { name: 'helmet', parent: 'head', at: headPoint([0, 1.5, 0]) },
    { name: 'back', parent: 'chest', at: [0, 1.0, -0.2] },
    { name: 'belt', parent: 'hips', at: [-0.21, 0.83, 0.03] }];
  for (const [s, side] of [[1, 'L'], [-1, 'R']]) {
    J.push({ name: `shoulder.${side}`, parent: 'chest', at: [s * 0.07, 1.15, 0] });
    J.push({ name: `upperarm.${side}`, parent: `shoulder.${side}`, at: armPoint(s, [0, 0, 0]) });
    J.push({ name: `forearm.${side}`, parent: `upperarm.${side}`, at: armPoint(s, [0, -UPPER, 0.008]) });
    J.push({ name: `hand.${side}`, parent: `forearm.${side}`, at: armPoint(s, [0, -UPPER - FORE, 0.02]) });
    J.push({ name: `fingers.${side}`, parent: `hand.${side}`, at: armPoint(s, [0, -0.535, 0.03]), tail: armPoint(s, [0, -0.6, 0.035]) });
    J.push({ name: `thumb.${side}`, parent: `hand.${side}`, at: armPoint(s, [-s * 0.03, -0.49, 0.065]), tail: armPoint(s, [-s * 0.035, -0.545, 0.085]) });
    J.push({ name: side === 'R' ? 'tool.R' : 'hold.L', parent: `hand.${side}`, at: armPoint(s, [-s * 0.005, -0.545, 0.03]) });
    const x = s * HIP_X;
    J.push({ name: `thigh.${side}`, parent: 'hips', at: [x, 0.74, 0] });
    J.push({ name: `shin.${side}`, parent: `thigh.${side}`, at: [x, 0.42, 0.015] });
    J.push({ name: `foot.${side}`, parent: `shin.${side}`, at: [x, 0.1, -0.01] });
    J.push({ name: `toe.${side}`, parent: `foot.${side}`, at: [x, 0.04, 0.1], tail: [x, 0.04, 0.19] });
  }
  return kit.skeleton(J);
}

function weigh(kit, skel, mesh, only, blend = 0.05) {
  return typeof only === 'string' ? kit.bindJoint(mesh, skel, only) : kit.autoWeights(mesh, skel, { only, blend });
}

function torsoShape(sdf) {
  return sdf.roundCone([0, 0.78, 0], [0, 0.98, 0.005], 0.165, 0.19).union(
    sdf.ellipsoid(0.22, 0.15, 0.145).move(0, 1.03, 0.01),
    sdf.capsule([-0.19, 1.095, -0.005], [0.19, 1.095, -0.005], 0.07),
    0.07);
}

async function torso(kit, P) {
  const { sdf } = kit;
  const base = torsoShape(sdf);
  const shirtShape = base.intersect(halfSpace(sdf, [0, -1, 0], [0, 0.79, 0]));
  const b = 0.3, a = 0.075;
  const vOpen = sdf.plane(unit([1, b, 0]), (a + 1.19 * b) / Math.hypot(1, b)).intersect(sdf.plane(unit([-1, b, 0]), (a + 1.19 * b) / Math.hypot(1, b)), halfSpace(sdf, [0, 0, -1], [0, 0, 0.04]));
  const vestShape = base.round(0.016).intersect(halfSpace(sdf, [0, -1, 0.25], [0, 0.85, 0.15]), halfSpace(sdf, [0, 1, 0], [0, 1.16, 0])).subtract(vOpen, { blend: 0.01, chamfer: true });
  const lapel = (s) => sdf.extrude([[0, 0], [0.055, -0.02], [0.012, -0.2]], 0.014).move(0, 0, -0.007).rotate(-8, s * 22, 0).move(s * 0.07, 1.16, 0.15);
  const shirt = await form(kit, shirtShape, 260, 0.014);
  const vest = await form(kit, vestShape, 360, 0.015);
  const lapels = await Promise.all([1, -1].map((s) => form(kit, lapel(s), 30, 0.006)));
  const belt = await form(kit, base.round(0.012).intersect(halfSpace(sdf, [0, -1, 0], [0, 0.8, 0]), halfSpace(sdf, [0, 1, 0], [0, 0.855, 0])), 120, 0.01);
  return { shirt, parts: [[shirt.clone(), P.shirt], [vest, P.vest], [lapels[0], P.vestDark], [lapels[1], P.vestDark]], belt };
}

function crossStrap(kit, shirt) {
  const line = (t) => [-0.14 + 0.38 * t, 1.15 - 0.29 * t];
  const top = [[-0.14, 0.9, 0], [0, 1, 0.5]], top2 = [[-0.15, 0.9, 0], [0, 1, 0]], top3 = [[-0.155, 0.9, 0], [0, 1, -0.5]];
  const fr = [0.12, 0.3, 0.5, 0.7, 0.86].map((t) => { const [x, y] = line(t); return [[x, y, 0], [0, 0, 1]]; });
  const bk = [0.86, 0.7, 0.5, 0.3, 0.12].map((t) => { const [x, y] = line(t); return [[x, y, 0], [0, 0, -1]]; });
  const guide = [...fr.reverse(), top, top2, top3, ...bk.reverse()];
  const hits = guide.map(([o, d]) => project(shirt, o, add(o, d)));
  const lift = (h) => add(h.p, mul(h.n, 0.026));
  const pts = [[0.225, 0.84, 0.13], ...hits.map(lift), [0.225, 0.84, -0.03]];
  const nrm = [[0, 0, 1], ...hits.map((h) => h.n), [0, 0, -1]].map(unit);
  return { strap: ribbon(kit, pts, nrm, 0.055, 0.014), back: hits.slice(-5).map(lift), backN: hits.slice(-5).map((h) => h.n) };
}

async function satchel(kit, P, size) {
  const { sdf } = kit, c = [0.245, 0.76, 0.06];
  const body = sdf.box(0.075, 0.15, 0.2, { radius: 0.025 }).move(...c);
  const flap = sdf.box(0.088, 0.08, 0.21, { radius: 0.02 }).move(c[0] + 0.006, c[1] + 0.05, c[2]);
  const f = (p) => add(c, mul(sub(p, c), size));
  return [
    [(await form(kit, body, 90, 0.01)).deform(f), P.satchel],
    [(await form(kit, flap, 70, 0.01)).deform(f), P.satchelFlap],
    [block(kit, 0.02, 0.03, 0.04, [c[0] + 0.056, c[1] + 0.02, c[2]], { c: 0.006 }).deform(f), P.buckle],
  ];
}

async function holster(kit, P, strap) {
  const { sdf } = kit, pts = strap.back, n = unit(add(strap.backN[1], strap.backN[3]));
  const a = add(add(pts[0], mul(n, 0.05)), mul(unit(sub(pts[0], pts[4])), 0.09)), b = add(pts[3], mul(n, 0.05));
  const rimEnd = add(a, mul(unit(sub(b, a)), 0.08));
  return [
    [await form(kit, sdf.roundCone(a, b, 0.042, 0.03), 80, 0.01), P.holster],
    [await form(kit, sdf.roundCone(sub(a, mul(unit(sub(b, a)), 0.015)), rimEnd, 0.052, 0.05), 60, 0.01), P.holsterRim],
  ];
}

async function scarf(kit, P) {
  const { sdf } = kit;
  const wrap = sdf.torus(0.118, 0.07).rotate(-14, 0, 0).move(0, 1.155, 0.022)
    .union(sdf.torus(0.092, 0.05).rotate(-6, 0, 8).move(0, 1.205, 0.0), 0.035);
  const tri = (pts, depth, rx, rz, at) => sdf.extrude(pts, depth, { radius: 0.012 }).move(0, 0, -depth / 2).rotate(rx, 0, rz).move(...at);
  const drape = tri([[-0.19, 0], [0.19, 0], [0.12, -0.1], [0.03, -0.25]], 0.055, -8, 4, [0, 1.175, 0.19])
    .union(tri([[-0.12, 0], [0.1, 0], [-0.04, -0.17]], 0.045, -8, -10, [-0.03, 1.175, 0.22]), 0.015);
  const shape = wrap.union(drape, 0.035).displace({ amount: 0.006, frequency: 8, octaves: 2, seed: 4 });
  return [[await form(kit, shape, 300, 0.032), P.scarf]];
}

async function legs(kit, P) {
  const { sdf } = kit;
  const leg = (s) => { const x = s * HIP_X; return sdf.roundCone([x, 0.77, 0], [x, 0.42, 0.015], 0.105, 0.078).union(sdf.roundCone([x, 0.42, 0.015], [x, 0.27, 0.005], 0.078, 0.07), 0.03); };
  const pelvis = sdf.ellipsoid(0.19, 0.12, 0.135).move(0, 0.8, 0);
  const trousers = pelvis.union(leg(1), leg(-1), 0.05).intersect(halfSpace(sdf, [0, -1, 0], [0, 0.26, 0]), halfSpace(sdf, [0, 1, 0], [0, 0.86, 0]));
  const out = [[await form(kit, trousers, 380, 0.018), P.trousers, ['hips', 'thigh.L', 'thigh.R', 'shin.L', 'shin.R']]];
  for (const s of [1, -1]) {
    const x = s * HIP_X, side = s > 0 ? 'L' : 'R';
    const boot = sdf.roundCone([x, 0.06, -0.01], [x, 0.31, 0], 0.08, 0.074).union(sdf.roundCone([x, 0.065, -0.035], [x, 0.058, 0.13], 0.074, 0.06), 0.045);
    const ground = halfSpace(sdf, [0, -1, 0], [0, 0.0, 0]);
    out.push([await form(kit, boot.intersect(halfSpace(sdf, [0, -1, 0], [0, 0.03, 0])), 180, 0.013), P.boot, [`shin.${side}`, `foot.${side}`, `toe.${side}`]]);
    out.push([await form(kit, boot.round(0.007).intersect(ground, halfSpace(sdf, [0, 1, 0], [0, 0.036, 0])), 80, 0.008), P.sole, [`foot.${side}`, `toe.${side}`]]);
    out.push([await form(kit, sdf.roundCone([x, 0.28, 0.003], [x, 0.37, 0.007], 0.087, 0.1).intersect(halfSpace(sdf, [0, 1, 0], [0, 0.37, 0])), 90, 0.01), P.bootCuff, [`shin.${side}`]]);
  }
  return out;
}

async function arm(kit, P, s) {
  const { sdf } = kit, side = s > 0 ? 'L' : 'R', lx = (v) => s * v;
  const parts = [
    [await form(kit, sdf.roundCone([0, -0.065, 0], [0, -0.19, 0.005], 0.068, 0.065), 110), P.shirt, [`shoulder.${side}`, `upperarm.${side}`, `forearm.${side}`]],
    [await form(kit, sdf.roundCone([0, -0.025, 0], [0, -0.07, 0.002], 0.074, 0.073).intersect(halfSpace(sdf, [0, -1, 0], [0, -0.1, 0])), 90), P.vest, [`shoulder.${side}`, `upperarm.${side}`]],
    [await form(kit, sdf.roundCone([0, -0.17, 0.005], [0, -0.215, 0.008], 0.076, 0.073).displace({ amount: 0.006, frequency: 14, octaves: 1, seed: 2 + s }), 90), P.shirtLight, [`upperarm.${side}`, `forearm.${side}`]],
    [await form(kit, sdf.roundCone([0, -0.2, 0.008], [0, -0.45, 0.02], 0.057, 0.047).union(sdf.ellipsoid(0.067, 0.09, 0.069).move(0, -0.28, 0.012), 0.04), 100), P.skin, [`upperarm.${side}`, `forearm.${side}`, `hand.${side}`]],
    [await form(kit, sdf.box(0.088, 0.075, 0.105, { radius: 0.026 }).move(0, -0.49, 0.026), 70, 0.009), P.skin, `hand.${side}`],
    [await form(kit, sdf.box(0.088, 0.064, 0.104, { radius: 0.027 }).rotate(8, 0, 0).move(0, -0.545, 0.032), 70, 0.009), P.skin, `fingers.${side}`],
    [await form(kit, sdf.roundCone([lx(-0.035), -0.48, 0.07], [lx(-0.038), -0.535, 0.088], 0.024, 0.02), 50, 0.008), P.skin, `thumb.${side}`],
  ];
  for (const [m] of parts) m.deform((q) => armPoint(s, q));
  return parts;
}

function headShape(sdf) {
  return sdf.ellipsoid(0.165, 0.185, 0.165).move(0, 1.42, 0).union(
    sdf.sphere(0.074).move(0.072, 1.355, 0.093), sdf.sphere(0.074).move(-0.072, 1.355, 0.093),
    sdf.ellipsoid(0.1, 0.07, 0.09).move(0, 1.29, 0.06),
    0.06);
}

async function head(kit, P, { capped, seed }) {
  const { sdf } = kit;
  const skull = headShape(sdf);
  const face = skull.union(
    sdf.roundCone([0, 1.415, 0.15], [0, 1.37, 0.178], 0.022, 0.033),
    sdf.ellipsoid(0.028, 0.05, 0.04).move(0.163, 1.4, -0.005), sdf.ellipsoid(0.028, 0.05, 0.04).move(-0.163, 1.4, -0.005),
    0.018);
  const skin = await form(kit, face, 400, 0.012);
  const parts = [[skin.clone(), P.skin]];
  const beardShape = skull.round(0.014).intersect(halfSpace(sdf, [0, 1, 0.3], [0, 1.37, 0]), halfSpace(sdf, [0, 0, -1], [0, 0, -0.04])).union(
    sdf.roundCone([0.055, 1.335, 0.152], [0, 1.352, 0.174], 0.016, 0.018), sdf.roundCone([-0.055, 1.335, 0.152], [0, 1.352, 0.174], 0.016, 0.018),
    sdf.roundCone([0.157, 1.44, 0.035], [0.15, 1.35, 0.06], 0.016, 0.02), sdf.roundCone([-0.157, 1.44, 0.035], [-0.15, 1.35, 0.06], 0.016, 0.02), 0.012);
  parts.push([await form(kit, beardShape, 200, 0.016), P.beard]);
  const crown = skull.round(capped ? 0.012 : 0.024);
  let hair = crown.intersect(halfSpace(sdf, [0, -1, 0.55], [0, 1.455, 0])).union(crown.intersect(halfSpace(sdf, [0, 0, 1], [0, 0, -0.07]), halfSpace(sdf, [0, -1, 0], [0, 1.29, 0])), 0.02);
  if (!capped) {
    const r = kit.noise.rng(seed * 13 + 5), locks = [];
    locks.push(sdf.ellipsoid(0.165, 0.075, 0.165).rotate(0, 0, -8).move(0.02, 1.575, -0.01));
    const tips = [[0.16, 1.6, 0.13], [0.11, 1.63, 0.16], [0.03, 1.63, 0.17], [0.19, 1.55, 0.06], [-0.13, 1.6, 0.12], [-0.17, 1.56, 0.04], [0.18, 1.52, -0.06], [-0.17, 1.5, -0.08], [0.07, 1.64, -0.08], [-0.06, 1.62, -0.12], [0.0, 1.55, -0.19]];
    for (const [x, y, z] of tips) {
      const from = [-0.06 + r.range(-0.02, 0.02), 1.61, z * 0.3 - 0.02];
      locks.push(sdf.roundCone(from, [x + r.range(-0.015, 0.015), y + r.range(-0.01, 0.02), z + 0.02], 0.05, r.range(0.016, 0.024)));
    }
    locks.push(sdf.roundCone([0.02, 1.6, 0.13], [0.12, 1.555, 0.175], 0.034, 0.014));
    for (const [x, y, z] of [[0.1, 1.4, -0.175], [-0.08, 1.38, -0.18], [0.0, 1.33, -0.17], [0.16, 1.46, -0.13], [-0.16, 1.45, -0.13], [0.06, 1.5, -0.2], [-0.05, 1.52, -0.2]]) {
      locks.push(sdf.roundCone([x * 0.5, 1.58, -0.1], [x + r.range(-0.015, 0.015), y, z], 0.045, r.range(0.016, 0.022)));
    }
    hair = hair.union(...locks, 0.022);
  }
  parts.push([await form(kit, hair, capped ? 240 : 420, 0.022), P.hair, 0.26]);
  const at = (x, y) => project(skin, [x, y, 0], [x, y, 1]);
  for (const s of [1, -1]) {
    const e = at(s * 0.068, 1.428);
    const eye = sdf.ellipsoid(0.036, 0.046, 0.013).move(...sub(e.p, mul(e.n, 0.004)));
    parts.push([await form(kit, eye, 40, 0.009), P.eye]);
    parts.push([await form(kit, sdf.sphere(0.011).move(...add(add(e.p, mul(e.n, 0.007)), [s * 0.013, 0.018, 0])), 16, 0.003), P.eyeGlint]);
    const b0 = at(s * 0.03, 1.492), b1 = at(s * 0.11, 1.493);
    parts.push([await form(kit, sdf.roundCone(add(b0.p, mul(b0.n, 0.004)), add(b1.p, mul(b1.n, 0.002)), 0.017, 0.012), 40, 0.005), P.brow]);
  }
  const m = project(parts[1][0], [0, 1.305, 0], [0, 1.305, 1]);
  const smile = kit.extrude([[-0.032, 0.006], [-0.016, -0.004], [0, -0.008], [0.016, -0.004], [0.032, 0.006], [0, 0]], 0.012).translate(0, 0, -0.008).translate(...m.p);
  parts.push([outward(smile), P.mouth]);
  return parts;
}

async function helmet(kit, P) {
  const { sdf } = kit;
  const dome = sdf.ellipsoid(0.2, 0.19, 0.205).move(0, 1.49, 0.005).intersect(halfSpace(sdf, [0, -1, 0], [0, 1.49, 0]));
  const brim = sdf.cylinder(1, 0.024, { radius: 0.01 }).scale(1).intersect(sdf.ellipsoid(0.235, 1, 0.255)).move(0, 1.482, 0.02);
  const ridge = sdf.box(0.05, 0.4, 0.44, { radius: 0.015 }).move(0, 1.49, 0.005).intersect(sdf.ellipsoid(0.215, 0.205, 0.22).move(0, 1.49, 0.005), halfSpace(sdf, [0, -1, 0], [0, 1.5, 0]));
  const lamp = sdf.cylinder(0.042, 0.06, { radius: 0.01 }).rotate(90, 0, 0).move(0, 1.56, 0.205);
  const bracket = sdf.box(0.1, 0.065, 0.03, { radius: 0.01 }).move(0, 1.56, 0.19);
  const bezel = sdf.torus(0.042, 0.009).rotate(90, 0, 0).move(0, 1.56, 0.236);
  const parts = [
    [await form(kit, dome.union(brim, 0.012), 300, 0.009), P.helmet],
    [await form(kit, ridge, 80, 0.008), P.helmetDark],
    [await form(kit, lamp.union(bracket, 0.01), 80, 0.007), P.lamp],
    [await form(kit, bezel, 40, 0.005), P.bezel],
  ];
  const lens = await form(kit, sdf.cylinder(0.034, 0.008).rotate(90, 0, 0).move(0, 1.56, 0.236), 24, 0.004);
  return { parts, lens };
}

export async function build({ seed = 1, helmet: helmetLevel = 'off', bag: bagSize = 1, lamp = 1.2 } = {}, kit) {
  const wearHelmet = helmetLevel !== 'off' && helmetLevel !== false && helmetLevel !== 0;
  const P = MINER_PALETTE;
  const skel = skeleton(kit);
  const body = [];
  const put = (mesh, hex, only, i, vary = 0.08) => body.push(weigh(kit, skel, paint(mesh, hex, seed * 31 + i, vary), only));
  const t = await torso(kit, P);
  t.parts.forEach(([m, hex], i) => put(m, hex, ['hips', 'spine', 'chest', 'neck', 'shoulder.L', 'shoulder.R'], 100 + i));
  put(t.belt, P.belt, ['hips', 'spine'], 110);
  put(block(kit, 0.06, 0.05, 0.022, [0, 0.828, 0.178], { c: 0.01 }), P.buckle, 'hips', 111);
  put(await form(kit, kit.sdf.capsule([0, 1.12, -0.01], [0, 1.27, -0.01], 0.068), 60), P.skin, ['chest', 'neck', 'head'], 1);
  (await scarf(kit, P)).forEach(([m, hex], i) => put(m, hex, ['chest', 'neck'], 150 + i));
  const cs = crossStrap(kit, t.shirt);
  put(cs.strap, P.strap, ['hips', 'spine', 'chest', 'shoulder.R'], 160);
  (await holster(kit, P, cs)).forEach(([m, hex], i) => put(m, hex, 'back', 170 + i));
  if (bagSize > 0) (await satchel(kit, P, 1 + (bagSize - 1) * 0.3)).forEach(([m, hex], i) => put(m, hex, 'hips', 180 + i));
  (await legs(kit, P)).forEach(([m, hex, only], i) => put(m, hex, only, 300 + i));
  for (const s of [1, -1]) (await arm(kit, P, s)).forEach(([m, hex, only], i) => put(m, hex, only, 400 + i + (s > 0 ? 0 : 50)));
  (await head(kit, P, { capped: wearHelmet, seed })).forEach(([m, hex, vary], i) => put(m.deform(headPoint), hex, 'head', 700 + i, vary ?? 0.08));
  const parts = [{ name: 'miner', mesh: kit.Mesh.merge(...body).named('miner'), material: { name: 'miner', color: '#ffffff', roughness: 0.85, specular: 0.3 } }];
  if (wearHelmet) {
    const h = await helmet(kit, P);
    const shell = kit.Mesh.merge(...h.parts.map(([m, hex], i) => paint(m.deform(headPoint), hex, seed * 31 + 800 + i, 0.06))).named('helmet');
    parts.push({ name: 'helmet', mesh: kit.bindJoint(shell, skel, 'helmet'), material: { name: 'miner helmet', color: '#ffffff', roughness: 0.42, specular: 0.5 } });
    const lens = paint(h.lens.deform(headPoint), '#fff3d6', 1, 0).named('lamp lens');
    parts.push({ name: 'lamp lens', mesh: kit.bindJoint(lens, skel, 'helmet'), material: { name: 'miner lamp lens', color: '#fff3d6', roughness: 0.2, emissive: '#ffd48a', emissiveStrength: lamp } });
  }
  return { parts, skeleton: skel };
}
