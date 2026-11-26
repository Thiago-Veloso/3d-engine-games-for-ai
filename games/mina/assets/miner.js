import { lin } from '../shapes/stone.js';

export const MINER_PALETTE = {
  skin: '#e3a47e', nose: '#e09a76', ear: '#d99272', eye: '#2b1d16', brow: '#3e2a1c', mouth: '#5e2c22',
  hair: '#7a4d33', eyeGlint: '#f4efe6',
  shirt: '#6687a8', shirtDark: '#4c6f96', shirtLight: '#7d9dc0', button: '#d8cdb0',
  bandana: '#b5532e',
  pants: '#7a5a3c', patch: '#94744b', belt: '#3f2a1d', buckle: '#c9a14a', pouch: '#8b5a32', pouchFlap: '#73482a',
  glove: '#a8763f', gloveCuff: '#8a5d32',
  boot: '#5b3d29', sole: '#2e2520', lace: '#c9b48a',
  bag: '#b9874f', bagFlap: '#9a6c3c', strap: '#5a3d28',
  helmet: '#d9a23b', helmetDark: '#b9852c', lamp: '#3a3632', bezel: '#b08840',
};

export const CHIBI_PALETTE = {
  ...MINER_PALETTE,
  hair: '#c4572b', brow: '#7e3419',
  shirt: '#efe3c4', shirtDark: '#d3c29b', shirtLight: '#fbf4e2',
  bandana: '#d8402e', pants: '#4f5a78', patch: '#626e8e',
  bag: '#d0913f', bagFlap: '#b0742c', helmet: '#f2b632', helmetDark: '#d39a22',
};

export const MINER_STYLES = {
  chunky: { head: 1.36, chest: 1.12, arm: 1.15, armLen: 0.88, hand: 1.2, boot: 1.15, legW: 1.08, leg: 0.85, torso: 1, hipX: 0.125, shoulderX: 0.335, armAngle: 12, details: true, soft: 0, palette: MINER_PALETTE },
  chibi: { head: 1.42, chest: 1.18, arm: 1.3, armLen: 0.64, hand: 1.5, boot: 1.45, legW: 1.25, leg: 0.55, torso: 0.75, hipX: 0.14, shoulderX: 0.36, armAngle: 17, details: false, soft: 34, palette: CHIBI_PALETTE },
};

const JAW = 1.15;
const HIP_CUT = 0.72;
const ANKLE = 0.2;
const SHOULDER_Y = 1.02;
const UPPER = 0.25;
const FORE = 0.22;
const wide = (rings, k) => rings.map((q) => ({ ...q, w: q.w * k, d: q.d * k, c: q.c === undefined ? undefined : q.c * k, x: (q.x ?? 0) * k, z: (q.z ?? 0) * k }));

function styleOf(name) {
  const S = MINER_STYLES[name] ?? MINER_STYLES.chunky;
  const hip = HIP_CUT * S.leg, neck = hip + (JAW - HIP_CUT) * S.torso, legR = (hip - ANKLE) / (HIP_CUT - ANKLE);
  const bodyY = (y) => (y <= ANKLE ? y : y <= HIP_CUT ? ANKLE + (y - ANKLE) * legR : y <= JAW ? hip + (y - HIP_CUT) * S.torso : neck + (y - JAW));
  const shoulder = [S.shoulderX, bodyY(SHOULDER_Y), 0];
  return {
    ...S,
    bagDz: -0.14 * (S.chest - 1),
    headPoint: ([x, y, z]) => [x * S.head, JAW + (y - JAW) * S.head, z * S.head],
    bodyPoint: ([x, y, z]) => [x, bodyY(y), z],
    handPoint: ([x, y, z]) => [x * S.hand, -0.47 * S.armLen + (y + 0.47) * S.hand, 0.02 + (z - 0.02) * S.hand],
    armLocal: ([x, y, z]) => [x, y * S.armLen, z],
    armPoint(s, [x, y, z]) {
      const a = s * S.armAngle * Math.PI / 180, c = Math.cos(a), n = Math.sin(a);
      return [x * c - y * n + s * shoulder[0], x * n + y * c + shoulder[1], z];
    },
  };
}

const torsoRings = (St) => [
  { y: 0.7, w: 0.42, d: 0.27, c: 0.06 },
  { y: 0.8, w: 0.45, d: 0.3, c: 0.07, z: 0.01 },
  { y: 0.92, w: 0.49, d: 0.3, c: 0.07, z: 0.01 },
  { y: 1.0, w: 0.53, d: 0.29, c: 0.07 },
  { y: 1.06, w: 0.52, d: 0.27, c: 0.08 },
  { y: 1.11, w: 0.38, d: 0.23, c: 0.07 },
  { y: 1.14, w: 0.22, d: 0.17, c: 0.05 },
].map((q) => ({ ...q, w: q.w * St.chest, d: q.d * St.chest, c: q.c * St.chest, z: (q.z ?? 0) * St.chest }));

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

function paint(mesh, hex, seed, vary = 0.09, soft = 0) {
  const c = lin(hex);
  mesh.computeNormals({ flat: true });
  mesh.colorize((p, n) => { const k = 1 + vary * hash(n, seed); return [c[0] * k, c[1] * k, c[2] * k, 0]; });
  return soft ? mesh.weld(1e-5).computeNormals({ crease: soft }) : mesh;
}

function skeleton(kit, St) {
  const J = [{ name: 'root', at: [0, 0, 0] }, { name: 'hips', parent: 'root', at: [0, 0.66, 0] },
    { name: 'spine', parent: 'hips', at: [0, 0.82, 0] }, { name: 'chest', parent: 'spine', at: [0, 0.98, 0] },
    { name: 'neck', parent: 'chest', at: [0, 1.1, -0.01] }, { name: 'head', parent: 'neck', at: [0, JAW, -0.01], tail: St.headPoint([0, JAW + 0.4, -0.01]) },
    { name: 'helmet', parent: 'head', at: St.headPoint([0, JAW + 0.3, 0]) },
    { name: 'back', parent: 'chest', at: [0, 0.93, -0.14 * St.chest] },
    { name: 'belt', parent: 'hips', at: [0.215 * St.chest, 0.7, 0.03] }];
  const A = [], arm = (s, p) => St.armPoint(s, St.armLocal(p)), hand = (s, p) => St.armPoint(s, St.handPoint(p));
  for (const [s, side] of [[1, 'L'], [-1, 'R']]) {
    J.push({ name: `shoulder.${side}`, parent: 'chest', at: [s * 0.08, 1.06, 0] });
    A.push({ name: `upperarm.${side}`, parent: `shoulder.${side}`, at: arm(s, [0, 0, 0]) });
    A.push({ name: `forearm.${side}`, parent: `upperarm.${side}`, at: arm(s, [0, -UPPER, 0.005]) });
    A.push({ name: `hand.${side}`, parent: `forearm.${side}`, at: arm(s, [0, -UPPER - FORE, 0.02]) });
    A.push({ name: `fingers.${side}`, parent: `hand.${side}`, at: hand(s, [0, -0.565, 0.02]), tail: hand(s, [0, -0.64, 0.025]) });
    A.push({ name: `thumb.${side}`, parent: `hand.${side}`, at: hand(s, [-s * 0.008, -0.495, 0.07]), tail: hand(s, [-s * 0.012, -0.56, 0.085]) });
    A.push({ name: side === 'R' ? 'tool.R' : 'hold.L', parent: `hand.${side}`, at: hand(s, [-s * 0.005, -0.585, 0.025]) });
    const x = s * St.hipX, foot = (y, z) => [x, y * (1 + (St.boot - 1) * 0.6), 0.03 + (z - 0.03) * St.boot];
    J.push({ name: `thigh.${side}`, parent: 'hips', at: [x, 0.63, 0] });
    J.push({ name: `shin.${side}`, parent: `thigh.${side}`, at: [x, 0.36, 0.01] });
    J.push({ name: `foot.${side}`, parent: `shin.${side}`, at: foot(0.11, -0.01) });
    J.push({ name: `toe.${side}`, parent: `foot.${side}`, at: foot(0.045, 0.09), tail: foot(0.045, 0.19) });
  }
  return kit.skeleton([...J.map((q) => ({ ...q, at: St.bodyPoint(q.at), tail: q.tail && St.bodyPoint(q.tail) })), ...A]);
}

function weigh(kit, skel, mesh, only, blend = 0.05) {
  return typeof only === 'string' ? kit.bindJoint(mesh, skel, only) : kit.autoWeights(mesh, skel, { only, blend });
}

function torso(kit, P, St) {
  const shirt = loft(kit, torsoRings(St));
  const out = [[shirt.clone(), P.shirt]];
  const C = [0, 0.95, 0];
  const front = (x, y) => project(shirt, [x, y, 0], [x, y, 1]);
  const placket = [0.73, 0.8, 0.88, 0.96, 1.03, 1.08].map((y) => front(0, y));
  out.push([ribbon(kit, placket.map((h) => h.p), placket.map((h) => h.n), 0.045, 0.006), P.shirtDark]);
  if (!St.details) return { shirt, parts: out, C };
  for (const y of [0.78, 0.88, 0.98]) { const h = front(0, y); out.push([block(kit, 0.022, 0.022, 0.014, add(h.p, [0, 0, 0.007])), P.button]); }
  for (const s of [1, -1]) {
    const h = front(s * 0.1, 0.95);
    out.push([block(kit, 0.1, 0.085, 0.014, add(h.p, [0, 0, 0.004]), { c: 0.012 }), P.shirtLight]);
    out.push([block(kit, 0.106, 0.026, 0.02, add(front(s * 0.1, 0.99).p, [0, 0, 0.006]), { c: 0.008 }), P.shirtDark]);
  }
  return { shirt, parts: out, C };
}

function straps(kit, shirt, s, St) {
  const k = s * St.chest, guide = [[[k * 0.15, 1.0, 0], [0, 0.5, -1]], [[k * 0.16, 1.0, 0], [0, 1, -0.35]], [[k * 0.165, 1.0, 0], [0, 1, 0]], [[k * 0.172, 1.0, 0], [0, 1, 0.5]], [[k * 0.18, 1.0, 0], [0, 0.5, 1]], [[k * 0.186, 1.0, 0], [0, 0, 1]], [[k * 0.2, 0.95, 0], [0, 0, 1]], [[0, 0.93, 0.04], [s, 0, 0.6]], [[0, 0.91, 0], [s, 0, 0]], [[0, 0.89, -0.04], [s, 0, -0.6]]];
  const hits = guide.map(([o, d]) => project(shirt, o, add(o, d)));
  const pts = [[k * 0.12, 1.02, -0.17 + St.bagDz], ...hits.map((h) => h.p), [k * 0.14, 0.87, -0.17 + St.bagDz]];
  const nrm = [[0, 0.4, -1], ...hits.map((h) => h.n), [s * 1, 0, -0.4]].map(unit);
  return ribbon(kit, pts, nrm, 0.045, 0.014);
}

function bag(kit, P, size, St) {
  const z = -0.2, f = (p) => [p[0] * size, 0.8 + (p[1] - 0.8) * size, -0.135 + (p[2] + 0.135) * size + St.bagDz];
  const parts = [
    [loft(kit, [{ y: 0.8, w: 0.27, d: 0.12, c: 0.04, z }, { y: 0.84, w: 0.29, d: 0.14, c: 0.045, z: z - 0.005 }, { y: 1.0, w: 0.29, d: 0.14, c: 0.045, z: z - 0.005 }, { y: 1.05, w: 0.26, d: 0.12, c: 0.05, z }]), P.bag],
    [loft(kit, [{ y: 0.95, w: 0.3, d: 0.15, c: 0.05, z: z - 0.007 }, { y: 1.065, w: 0.27, d: 0.13, c: 0.055, z: z - 0.002 }]), P.bagFlap],
    [loft(kit, [{ y: 0.83, w: 0.17, d: 0.05, c: 0.015, z: -0.285 }, { y: 0.93, w: 0.17, d: 0.05, c: 0.015, z: -0.285 }]), P.bagFlap],
    [block(kit, 0.04, 0.09, 0.02, [0, 0.95, -0.282], { c: 0.008 }), P.strap],
    [block(kit, 0.03, 0.02, 0.012, [0, 0.905, -0.315]), P.buckle],
  ].slice(0, St.details ? 5 : 2);
  for (const [m] of parts) m.deform(f);
  return parts;
}

function pelvis(kit, P, St) {
  const parts = [
    [loft(kit, [{ y: 0.52, w: 0.38, d: 0.24, c: 0.06 }, { y: 0.6, w: 0.41, d: 0.26, c: 0.065 }, { y: 0.72, w: 0.43, d: 0.28, c: 0.07 }]), P.pants, ['hips', 'spine', 'thigh.L', 'thigh.R']],
    [loft(kit, [{ y: 0.675, w: 0.452, d: 0.302, c: 0.072 }, { y: 0.755, w: 0.452, d: 0.302, c: 0.072 }]), P.belt, ['hips', 'spine']],
    [block(kit, 0.08, 0.065, 0.024, [0, 0.715, 0.152], { c: 0.01 }), P.buckle, 'hips'],
    [block(kit, 0.032, 0.04, 0.02, [0, 0.715, 0.162], { c: 0.006 }), P.belt, 'hips'],
    [loft(kit, [{ y: 0.57, w: 0.065, d: 0.12, c: 0.02, x: -0.255, z: 0.05 }, { y: 0.71, w: 0.065, d: 0.125, c: 0.02, x: -0.255, z: 0.05 }]), P.pouch, 'hips'],
    [loft(kit, [{ y: 0.65, w: 0.075, d: 0.132, c: 0.022, x: -0.258, z: 0.05 }, { y: 0.725, w: 0.072, d: 0.13, c: 0.022, x: -0.256, z: 0.05 }]), P.pouchFlap, 'hips'],
    [block(kit, 0.012, 0.022, 0.022, [-0.296, 0.66, 0.05]), P.buckle, 'hips'],
  ].filter((q, i) => St.details || i < 3 || i === 4);
  for (const [m] of parts) m.deform(([x, y, z]) => [x * St.chest, y, z * St.chest]);
  return parts;
}

function leg(kit, P, s, St) {
  const x = s * St.hipX, side = s > 0 ? 'L' : 'R';
  const legRings = (rings) => wide(rings, St.legW).map((q) => ({ ...q, x: x + q.x }));
  const parts = [
    [loft(kit, legRings([{ y: 0.15, w: 0.17, d: 0.185, c: 0.04 }, { y: 0.2, w: 0.162, d: 0.175, c: 0.04 }, { y: 0.36, w: 0.155, d: 0.165, c: 0.04, z: 0.01 }, { y: 0.5, w: 0.172, d: 0.185, c: 0.045, x: s * 0.004 }, { y: 0.66, w: 0.19, d: 0.21, c: 0.05, x: s * 0.006 }])), P.pants, ['hips', `thigh.${side}`, `shin.${side}`]],
    [loft(kit, legRings([{ y: 0.15, w: 0.178, d: 0.193, c: 0.042 }, { y: 0.185, w: 0.172, d: 0.187, c: 0.042 }])), P.pants, [`shin.${side}`]],
  ];
  const patched = s > 0 && St.details;
  if (patched) parts.push([block(kit, 0.095, 0.09, 0.02, [x + 0.008, 0.375, 0.093 * St.legW], { c: 0.012 }), P.patch, [`thigh.${side}`, `shin.${side}`]]);
  const foot = `foot.${side}`, toe = `toe.${side}`;
  const along = (rings) => loft(kit, rings.map((r) => ({ ...r, x: x + (r.x ?? 0) })), { axis: 'z' });
  parts.push([loft(kit, [{ y: 0.03, w: 0.152, d: 0.19, c: 0.04, x }, { y: 0.11, w: 0.152, d: 0.18, c: 0.04, x }, { y: 0.19, w: 0.146, d: 0.165, c: 0.04, x, z: -0.005 }]), P.boot, foot]);
  parts.push([along([{ y: -0.04, w: 0.15, d: 0.11, c: 0.035, z: 0.09 }, { y: 0.1, w: 0.152, d: 0.1, c: 0.04, z: 0.085 }, { y: 0.175, w: 0.135, d: 0.07, c: 0.032, z: 0.07 }, { y: 0.195, w: 0.1, d: 0.045, c: 0.02, z: 0.06 }]), P.boot, [foot, toe]]);
  parts.push([along([{ y: -0.115, w: 0.164, d: 0.036, c: 0.012, z: 0.018 }, { y: 0.15, w: 0.166, d: 0.036, c: 0.012, z: 0.018 }, { y: 0.2, w: 0.12, d: 0.034, c: 0.012, z: 0.019 }]), P.sole, [foot, toe]]);
  if (St.details) for (const [i, y] of [0.07, 0.11, 0.15].entries()) {
    const z = 0.085 - i * 0.004 + 0.012;
    parts.push([block(kit, 0.085, 0.014, 0.012, [x, y, z]), P.lace, foot]);
  }
  for (const part of parts.slice(patched ? 3 : 2)) part[0].deform(([px, py, pz]) => [x + (px - x) * St.boot, py * (1 + (St.boot - 1) * 0.6), 0.03 + (pz - 0.03) * St.boot]);
  return parts;
}

function arm(kit, P, s, St) {
  const side = s > 0 ? 'L' : 'R', lx = (v) => s * v, A = (rings) => wide(rings, St.arm);
  const parts = [
    [loft(kit, A([{ y: 0.035, w: 0.13, d: 0.13, c: 0.045 }, { y: 0.0, w: 0.155, d: 0.16, c: 0.045 }, { y: -0.08, w: 0.155, d: 0.16, c: 0.045 }, { y: -0.19, w: 0.145, d: 0.15, c: 0.04 }])), P.shirt, [`shoulder.${side}`, `upperarm.${side}`, `forearm.${side}`]],
    [loft(kit, A([{ y: -0.17, w: 0.168, d: 0.172, c: 0.045 }, { y: -0.205, w: 0.172, d: 0.176, c: 0.045 }, { y: -0.235, w: 0.164, d: 0.168, c: 0.045 }])), P.shirtLight, [`upperarm.${side}`, `forearm.${side}`]],
    [loft(kit, A([{ y: -0.215, w: 0.118, d: 0.122, c: 0.035, z: 0.004 }, { y: -0.3, w: 0.126, d: 0.13, c: 0.037, z: 0.008 }, { y: -0.44, w: 0.106, d: 0.11, c: 0.032, z: 0.018 }])), P.skin, [`upperarm.${side}`, `forearm.${side}`, `hand.${side}`]],
    [loft(kit, A([{ y: -0.405, w: 0.12, d: 0.125, c: 0.035, z: 0.018 }, { y: -0.44, w: 0.135, d: 0.14, c: 0.038, z: 0.019 }, { y: -0.475, w: 0.128, d: 0.134, c: 0.036, z: 0.02 }])), P.gloveCuff, [`forearm.${side}`, `hand.${side}`]],
    [loft(kit, [{ y: -0.47, w: 0.078, d: 0.108, c: 0.024, z: 0.02 }, { y: -0.52, w: 0.084, d: 0.114, c: 0.026, z: 0.021 }, { y: -0.57, w: 0.078, d: 0.108, c: 0.024, z: 0.022 }]), P.glove, `hand.${side}`],
    [loft(kit, [{ y: -0.56, w: 0.074, d: 0.104, c: 0.022, z: 0.022 }, { y: -0.605, w: 0.072, d: 0.1, c: 0.024, z: 0.024 }, { y: -0.635, w: 0.058, d: 0.088, c: 0.022, z: 0.026 }]), P.glove, `fingers.${side}`],
    [loft(kit, [{ y: -0.49, w: 0.046, d: 0.046, c: 0.014, x: lx(-0.008), z: 0.072 }, { y: -0.53, w: 0.044, d: 0.044, c: 0.014, x: lx(-0.01), z: 0.08 }, { y: -0.565, w: 0.036, d: 0.036, c: 0.012, x: lx(-0.012), z: 0.086 }]), P.glove, `thumb.${side}`],
  ];
  parts.forEach((p, i) => p[0].deform((q) => St.armPoint(s, i >= 4 ? St.handPoint(q) : St.armLocal(q))));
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
  const cap = loft(kit, [{ y: j + 0.29, w: 0.392, d: 0.36, c: 0.08, z: -0.018 }, { y: j + 0.37, w: 0.392, d: 0.388, c: 0.085, z: -0.004 }, { y: j + 0.42, w: 0.36, d: 0.35, c: 0.085, z: -0.004 }, { y: j + 0.45, w: 0.25, d: 0.24, c: 0.065, z: -0.004 }]);
  const parts = [[skull, P.skin], [beard, P.hair, 790], [hairBack, P.hair, 790], [cap.clone(), P.hair, 790]];
  if (!capped) parts.push(...tufts(kit, P, cap, seed));
  parts.push([loft(kit, [{ y: j + 0.105, w: 0.082, d: 0.05, c: 0.018, z: 0.188 }, { y: j + 0.14, w: 0.072, d: 0.05, c: 0.018, z: 0.19 }, { y: j + 0.2, w: 0.04, d: 0.026, c: 0.01, z: 0.181 }]), P.nose]);
  for (const s of [1, -1]) {
    parts.push([loft(kit, [{ y: j + 0.19, w: 0.04, d: 0.014, c: 0.012, x: s * 0.075, z: 0.181 }, { y: j + 0.245, w: 0.04, d: 0.014, c: 0.012, x: s * 0.075, z: 0.181 }]), P.eye]);
    parts.push([block(kit, 0.012, 0.014, 0.006, [s * 0.075 + 0.009, j + 0.231, 0.189]), P.eyeGlint]);
    const brow = loft(kit, [{ y: -0.012, w: 0.088, d: 0.026, c: 0.008 }, { y: 0.012, w: 0.084, d: 0.026, c: 0.008 }]);
    brow.deform(([x, y, z]) => { const a = -s * 6 * Math.PI / 180; return [x * Math.cos(a) - y * Math.sin(a) + s * 0.078, x * Math.sin(a) + y * Math.cos(a) + j + 0.275, z + 0.182]; });
    parts.push([brow, P.brow]);
    parts.push([loft(kit, [{ y: j + 0.15, w: 0.05, d: 0.06, c: 0.016, x: s * 0.2, z: -0.005 }, { y: j + 0.25, w: 0.05, d: 0.065, c: 0.018, x: s * 0.2, z: -0.01 }]), P.ear]);
  }
  parts.push([block(kit, 0.05, 0.012, 0.014, [0, j + 0.07, 0.19], { c: 0.004 }), P.mouth]);
  for (const [x, w, h] of [[-0.11, 0.06, 0.05], [-0.04, 0.08, 0.075], [0.04, 0.075, 0.06], [0.115, 0.06, 0.045]]) {
    parts.push([loft(kit, [{ y: j + 0.375 - h, w: w * 0.5, d: 0.026, c: 0.008, x: x * 1.05, z: 0.178 }, { y: j + 0.38, w, d: 0.05, c: 0.015, x, z: 0.172 }]), P.hair, 790]);
  }
  return parts;
}

const TUFTS = [[0.08, 0.5, 0.2], [-0.07, 0.5, 0.2], [0.12, 0.6, 0.04], [-0.08, 0.62, 0.0], [0.03, 0.56, -0.2], [-0.15, 0.45, -0.13], [0.16, 0.45, -0.12], [0.22, 0.42, 0.06], [-0.22, 0.42, 0.05], [0.01, 0.62, 0.12]];

function tufts(kit, P, cap, seed) {
  const r = kit.noise.rng(seed * 7 + 3), C = [0, JAW + 0.3, 0];
  return TUFTS.map(([x, y, z], i) => {
    const { p, n } = project(cap, C, [x, JAW + y, z]);
    const dir = unit(add(add(n, [0, 0.05, -0.8]), [r.range(-0.3, 0.3), 0, r.range(-0.15, 0.15)]));
    const v = unit(cross([1, 0, 0], dir)), u = cross(dir, v);
    const w = r.range(0.1, 0.13), len = r.range(0.035, 0.05), bend = r.range(-0.012, 0.012);
    const m = loft(kit, [{ y: -0.03, w, d: w * 0.7, c: 0.02 }, { y: len * 0.45, w: w * 0.8, d: w * 0.6, c: 0.018, x: bend * 0.5 }, { y: len, w: w * 0.32, d: w * 0.28, c: 0.008, x: bend }]);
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
  parts.push([along([{ y: 0.19, w: 0.13, d: 0.075, c: 0.02, z: lampY - 0.002 }, { y: 0.215, w: 0.13, d: 0.075, c: 0.02, z: lampY - 0.002 }]), P.lamp]);
  parts.push([along([{ y: 0.2, w: 0.09, d: 0.09, c: 0.026, z: lampY }, { y: 0.255, w: 0.1, d: 0.1, c: 0.029, z: lampY }, { y: 0.265, w: 0.1, d: 0.1, c: 0.029, z: lampY }]), P.lamp]);
  parts.push([along([{ y: 0.262, w: 0.106, d: 0.106, c: 0.031, z: lampY }, { y: 0.276, w: 0.106, d: 0.106, c: 0.031, z: lampY }]), P.bezel]);
  const lens = along([{ y: 0.27, w: 0.074, d: 0.074, c: 0.022, z: lampY }, { y: 0.279, w: 0.07, d: 0.07, c: 0.021, z: lampY }]);
  return { parts, lens };
}

export async function build({ seed = 1, style = 'chunky', helmet: helmetLevel = 'off', bag: bagSize = 1, lamp = 1.2 } = {}, kit) {
  const wearHelmet = helmetLevel !== 'off' && helmetLevel !== false && helmetLevel !== 0;
  const St = styleOf(style), P = St.palette;
  const skel = skeleton(kit, St);
  const body = [];
  const put = (mesh, hex, only, i, rigid) => body.push(weigh(kit, skel, paint(rigid ? mesh : mesh.deform(St.bodyPoint), hex, seed * 31 + i, St.soft ? 0.05 : 0.09, St.soft), only));
  const t = torso(kit, P, St);
  t.parts.forEach(([m, hex], i) => put(m, hex, ['hips', 'spine', 'chest', 'neck', 'shoulder.L', 'shoulder.R'], 100 + i));
  put(loft(kit, [{ y: 1.08, w: 0.18, d: 0.17, c: 0.05, z: -0.005 }, { y: JAW + 0.06, w: 0.18, d: 0.17, c: 0.05, z: -0.005 }]), P.skin, ['chest', 'neck', 'head'], 1);
  put(loft(kit, [{ y: 1.095, w: 0.215, d: 0.2, c: 0.06, z: -0.005 }, { y: 1.12, w: 0.225, d: 0.208, c: 0.062, z: -0.005 }, { y: 1.155, w: 0.2, d: 0.19, c: 0.058, z: -0.005 }]), P.bandana, ['chest', 'neck'], 2);
  const knotAt = project(t.shirt, [0, 1.04, 0], [0, 1.04, 1]).p;
  const knot = kit.extrude([[-0.065, 0], [0.065, 0], [0, -0.085]], 0.014).translate(0, 0, -0.007).rotate(-18, 0, 0).translate(0, knotAt[1] + 0.045, knotAt[2] - 0.004);
  put(outward(knot), P.bandana, ['chest', 'neck'], 3);
  pelvis(kit, P, St).forEach(([m, hex, only], i) => put(m, hex, only, 200 + i));
  for (const s of [1, -1]) {
    leg(kit, P, s, St).forEach(([m, hex, only], i) => put(m, hex, only, 300 + i + (s > 0 ? 0 : 50)));
    arm(kit, P, s, St).forEach(([m, hex, only], i) => put(m, hex, only, 400 + i + (s > 0 ? 0 : 50), true));
    if (bagSize > 0) put(straps(kit, t.shirt, s, St), P.strap, ['spine', 'chest', s > 0 ? 'shoulder.L' : 'shoulder.R'], 500 + (s > 0 ? 0 : 1));
  }
  if (bagSize > 0) bag(kit, P, 1 + (bagSize - 1) * 0.3, St).forEach(([m, hex], i) => put(m, hex, 'back', 600 + i));
  (await head(kit, P, { capped: wearHelmet, seed })).forEach(([m, hex, key], i) => put(m.deform(St.headPoint), hex, 'head', key ?? 700 + i));
  const parts = [{ name: 'miner', mesh: kit.Mesh.merge(...body).named('miner'), material: { name: 'miner', color: '#ffffff', roughness: 0.82, specular: 0.35 } }];
  if (wearHelmet) {
    const h = helmet(kit, P);
    const shell = kit.Mesh.merge(...h.parts.map(([m, hex], i) => paint(m.deform(St.headPoint).deform(St.bodyPoint), hex, seed * 31 + 800 + i, 0.06))).named('helmet');
    parts.push({ name: 'helmet', mesh: kit.bindJoint(shell, skel, 'helmet'), material: { name: 'miner helmet', color: '#ffffff', roughness: 0.42, specular: 0.5 } });
    const lens = paint(h.lens.deform(St.headPoint).deform(St.bodyPoint), '#fff3d6', 1, 0).named('lamp lens');
    parts.push({ name: 'lamp lens', mesh: kit.bindJoint(lens, skel, 'helmet'), material: { name: 'miner lamp lens', color: '#fff3d6', roughness: 0.2, emissive: '#ffd48a', emissiveStrength: lamp } });
  }
  return { parts, skeleton: skel };
}
