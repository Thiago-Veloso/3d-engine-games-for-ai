export const ARM_LENGTH = 1.2;
const ARM_BASE = { shoulder: [0.205, 1.06, -0.01], elbow: [0.29, 0.885, 0.0], wrist: [0.312, 0.73, 0.02] };
const ELBOW_SHIFT = ARM_BASE.elbow.map((v, i) => (v - ARM_BASE.shoulder[i]) * (ARM_LENGTH - 1));
const WRIST_SHIFT = ARM_BASE.wrist.map((v, i) => ELBOW_SHIFT[i] + (v - ARM_BASE.elbow[i]) * (ARM_LENGTH - 1));
const atElbow = (p) => p.map((v, i) => v + ELBOW_SHIFT[i]);
const atWrist = (p) => p.map((v, i) => v + WRIST_SHIFT[i]);
const flipX = ([x, y, z]) => [-x, y, z];

export const PLAYER_SIZE = {
  height: 1.72,
  chin: 1.25,
  jaw: 1.31,
  mouth: 1.345,
  nose: 1.39,
  eyes: 1.452,
  brows: 1.512,
  hairline: 1.562,
  ears: 1.43,
  faceHalf: 0.155,
  shoulder: 1.075,
  scarfTip: 1.07,
  hem: 0.74,
  belt: 0.7,
  crotch: 0.55,
  knee: 0.37,
  bootTop: 0.345,
  bootCuff: 0.275,
  shoulderJoint: ARM_BASE.shoulder,
  fist: atWrist([0.328, 0.632, 0.025]),
  elbow: atElbow(ARM_BASE.elbow),
  wrist: atWrist(ARM_BASE.wrist),
  hip: [0.105, 0.64, 0],
  ankle: [0.195, 0.1, 0],
  toeOut: 28,
};

export const HEAD_SCALE = 1.12;
export const HEAD_PIVOT = [0, 1.27, 0.02];
const headPoint = (p) => p.map((v, i) => HEAD_PIVOT[i] + (v - HEAD_PIVOT[i]) * HEAD_SCALE);

export const PLAYER_PALETTE = {
  skin: '#d8955f',
  lip: '#d98d64',
  hair: '#5e3a2b',
  hairLight: '#80553f',
  beard: '#6e4230',
  brow: '#553022',
  iris: '#3f2418',
  sclera: '#f3ece0',
  glint: '#ffffff',
  scarf: '#e0802c',
  jacket: '#a63b28',
  shirt: '#d4b37c',
  cuff: '#ccab74',
  sash: '#963424',
  trousers: '#56603f',
  boot: '#7f4d31',
  bootCuff: '#94603f',
  sole: '#5a3a2a',
  strap: '#86604a',
  satchel: '#6c4029',
  buckle: '#c9a35c',
  helmetLeather: '#7a4a2c',
  helmetYellow: '#e3b23a',
  helmetIron: '#8c8f93',
  lamp: '#fff1c4',
};

export const BODY_FIT = { legs: 0.9, waist: 0.7, torso: 0.94, neck: 1.16 };

function fitY(y) {
  const F = BODY_FIT;
  if (y <= F.waist) return y * F.legs;
  if (y <= F.neck) return F.waist * F.legs + (y - F.waist) * F.torso;
  return F.waist * F.legs + (F.neck - F.waist) * F.torso + (y - F.neck);
}

export const fitPoint = ([x, y, z]) => [x, fitY(y), z];

const RAW_JOINTS = [
  { name: 'root', at: [0, 0, 0] },
  { name: 'hips', parent: 'root', at: [0, 0.66, 0] },
  { name: 'spine', parent: 'hips', at: [0, 0.8, 0] },
  { name: 'chest', parent: 'spine', at: [0, 0.96, 0] },
  { name: 'neck', parent: 'chest', at: [0, 1.16, -0.01] },
  { name: 'head', parent: 'neck', at: [0, 1.3, 0], tail: [0, 1.66, 0] },
  ...side('L', 1),
  ...side('R', -1),
  { name: 'helmet', parent: 'head', at: headPoint([0, 1.6, -0.01]) },
  { name: 'tool.R', parent: 'hand.R', at: flipX(atWrist([0.322, 0.632, 0.045])) },
  { name: 'hold.L', parent: 'hand.L', at: atWrist([0.322, 0.632, 0.045]) },
  { name: 'hair.top', parent: 'head', at: headPoint([-0.02, 1.665, -0.01]), tail: headPoint([0.17, 1.69, 0.01]) },
  { name: 'hair.front', parent: 'head', at: headPoint([0.0, 1.6, 0.145]), tail: headPoint([0.075, 1.56, 0.168]) },
  { name: 'hair.L', parent: 'head', at: headPoint([0.15, 1.565, 0.035]), tail: headPoint([0.225, 1.52, 0.055]) },
  { name: 'hair.R', parent: 'head', at: headPoint([-0.16, 1.57, 0.04]), tail: headPoint([-0.222, 1.535, 0.06]) },
  { name: 'beard.tip', parent: 'head', at: headPoint([0, 1.315, 0.1]), tail: headPoint([0, 1.27, 0.105]) },
  { name: 'scarf.1', parent: 'neck', at: [-0.045, 1.17, 0.13] },
  { name: 'scarf.2', parent: 'scarf.1', at: [-0.05, 1.1, 0.145], tail: [-0.055, 1.03, 0.155] },
  { name: 'satchel', parent: 'hips', at: [0.245, 0.725, 0.035], tail: [0.245, 0.6, 0.035] },
];

const SPRINGS = [
  { part: 'hair', joint: 'hair.top', radius: 0.07 },
  { part: 'hair', joint: 'hair.front', radius: 0.05 },
  { part: 'hair', joint: 'hair.L', radius: 0.05 },
  { part: 'hair', joint: 'hair.R', radius: 0.05 },
  { part: 'head', joint: 'beard.tip', radius: 0.07, front: 0.03 },
  { part: 'scarf', joint: 'scarf.1', radius: 0.06, to: 'scarf.2', front: 0.09 },
  { part: 'scarf', joint: 'scarf.2', radius: 0.07, front: 0.1 },
];

export const SOLE_RIGID = { from: 0.095, to: 0.06 };

function soleWeights(m, skel) {
  for (let v = 0; v < m.vertexCount; v++) {
    const x = m.p[v * 3], y = m.p[v * 3 + 1];
    if (y > SOLE_RIGID.from || Math.abs(x) < 0.04) continue;
    const s = x > 0 ? 'L' : 'R', shin = skel.joint(`shin.${s}`), foot = skel.joint(`foot.${s}`), t = Math.min(1, (SOLE_RIGID.from - y) / (SOLE_RIGID.from - SOLE_RIGID.to)), f = t * t * (3 - 2 * t);
    const js = Array.from({ length: 4 }, (_, k) => m.x.joints[v * 4 + k]), ws = Array.from({ length: 4 }, (_, k) => m.x.weights[v * 4 + k]);
    const a = js.indexOf(shin);
    if (a < 0 || !ws[a]) continue;
    const moved = ws[a] * f;
    ws[a] -= moved;
    let b = js.indexOf(foot);
    if (b < 0) { b = ws.indexOf(Math.min(...ws)); js[b] = foot; ws[b] = 0; }
    ws[b] += moved;
    const sum = ws.reduce((x, y) => x + y, 0) || 1;
    for (let k = 0; k < 4; k++) ws[k] /= sum;
    m.setAttribute(v, 'joints', js).setAttribute(v, 'weights', ws);
  }
  return m;
}

function springWeights(m, skel) {
  const J = PLAYER_JOINTS.reduce((o, j) => (o[j.name] = j, o), {}), part = new Array(m.vertexCount);
  m.syncGroups();
  for (let t = 0; t < m.triangleCount; t++) for (let k = 0; k < 3; k++) part[m.idx[t * 3 + k]] = m.groupOf(t);
  for (const sp of SPRINGS) {
    const j = J[sp.joint], a = j.at, b = sp.to ? J[sp.to].at : j.tail || J[sp.to].at, ji = skel.joint(sp.joint);
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    for (let v = 0; v < m.vertexCount; v++) {
      if (part[v] !== sp.part) continue;
      const p = [m.p[v * 3], m.p[v * 3 + 1], m.p[v * 3 + 2]];
      if (sp.front !== undefined && p[2] < sp.front) continue;
      const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]], t = (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / L2;
      if (t < -0.15 || t > 1.4) continue;
      const q = ap.map((c, i) => c - ab[i] * Math.min(1, Math.max(0, t))), d = Math.hypot(...q);
      if (d > sp.radius) continue;
      const w = Math.min(1, Math.max(0, (t + 0.15) / 0.65)) * Math.min(1, (sp.radius - d) / (sp.radius * 0.4));
      if (w <= 0.01) continue;
      const js = Array.from({ length: 4 }, (_, k) => m.x.joints[v * 4 + k]), ws = Array.from({ length: 4 }, (_, k) => m.x.weights[v * 4 + k] * (1 - w));
      let slot = js.indexOf(ji);
      if (slot < 0) { slot = ws.indexOf(Math.min(...ws)); for (let k = 0; k < 4; k++) if (k !== slot) ws[k] += ws[slot] / 3; ws[slot] = 0; js[slot] = ji; }
      ws[slot] += w;
      m.setAttribute(v, 'joints', js).setAttribute(v, 'weights', ws);
    }
  }
  return m;
}

export const GEAR_JOINTS = [
  { name: 'back', parent: 'chest', at: [0, 1.0, -0.15], tail: [0, 0.76, -0.19] },
  { name: 'belt', parent: 'hips', at: [0.18, 0.68, -0.09], tail: [0.273, 0.422, -0.339] },
];

export const PLAYER_JOINTS = [...RAW_JOINTS.map((j) => ({ ...j, at: fitPoint(j.at), ...(j.tail ? { tail: fitPoint(j.tail) } : {}) })), ...GEAR_JOINTS];

function side(s, k) {
  const S = PLAYER_SIZE, x = (v) => [v[0] * k, v[1], v[2]];
  return [
    { name: `shoulder.${s}`, parent: 'chest', at: x([0.07, 1.07, -0.01]) },
    { name: `upperarm.${s}`, parent: `shoulder.${s}`, at: x(S.shoulderJoint) },
    { name: `forearm.${s}`, parent: `upperarm.${s}`, at: x(S.elbow) },
    { name: `hand.${s}`, parent: `forearm.${s}`, at: x(S.wrist), tail: x(atWrist([0.325, 0.56, 0.03])) },
    { name: `thigh.${s}`, parent: 'hips', at: x(S.hip) },
    { name: `shin.${s}`, parent: `thigh.${s}`, at: x([0.13, S.knee, 0.0]) },
    { name: `foot.${s}`, parent: `shin.${s}`, at: x(S.ankle) },
    { name: `toe.${s}`, parent: `foot.${s}`, at: x([0.255, 0.04, 0.13]), tail: x([0.29, 0.03, 0.2]) },
  ];
}

const ARM_PARTS = ['sleeves', 'cuffs', 'arms', 'fists'];
const ARM_BONES = ['upperarm', 'forearm', 'hand'].flatMap((n) => [`${n}.L`, `${n}.R`]);

const ATTACH = ['root', 'helmet', 'back', 'belt', 'tool.R', 'hold.L', 'hair.top', 'hair.front', 'hair.L', 'hair.R', 'beard.tip', 'scarf.1', 'scarf.2', 'satchel'];

export const PLAYER_POSES = {
  rest: {},
  swing: { 'upperarm.R': [-150, 0, 10], 'forearm.R': [-30, 0, 0], 'upperarm.L': [-120, 0, -10], 'forearm.L': [-40, 0, 0], spine: [-10, 0, 0], chest: [-8, 0, 0], head: [10, 0, 0], 'hair.top': [0, 0, 25], 'hair.front': [20, 0, 0], 'hair.L': [0, 0, -25], 'hair.R': [0, 0, 25], 'beard.tip': [20, 0, 0], 'scarf.1': [-25, 0, 10], 'scarf.2': [-30, 0, 0], satchel: [0, 0, 30] },
  overhead: { 'upperarm.L': [-168, 0, -18], 'upperarm.R': [-168, 0, 18], 'forearm.L': [-10, 0, -35], 'forearm.R': [-10, 0, 35] },
  forward: { 'upperarm.L': [-90, 0, -8], 'upperarm.R': [-90, 0, 8], 'forearm.L': [-20, 0, 0], 'forearm.R': [-20, 0, 0] },
  raise: { 'upperarm.L': [0, 0, 150], 'upperarm.R': [0, 0, -150], 'forearm.L': [0, 0, 20], 'forearm.R': [0, 0, -20] },
  stride: { 'thigh.L': [-38, 0, 0], 'shin.L': [20, 0, 0], 'thigh.R': [30, 0, 0], 'shin.R': [45, 0, 0], 'foot.R': [-20, 0, 0], 'upperarm.L': [35, 0, 0], 'upperarm.R': [-35, 0, 0], 'forearm.R': [-30, 0, 0] },
  crouch: { hips: [0, 0, 0], 'thigh.L': [-80, 0, -8], 'shin.L': [95, 0, 0], 'foot.L': [-15, 0, 0], 'thigh.R': [-80, 0, 8], 'shin.R': [95, 0, 0], 'foot.R': [-15, 0, 0], spine: [20, 0, 0], 'upperarm.L': [-60, 0, 10], 'upperarm.R': [-60, 0, -10], 'forearm.L': [-50, 0, 0], 'forearm.R': [-50, 0, 0], drop: 0.27 },
};

const FACETS = {
  head: 76, hair: 50, brows: 14, eyes: 18, shirt: 16, jacket: 36, sleeves: 22, scarf: 26, sash: 8,
  trousers: 34, boots: 40, cuffs: 12, arms: 16, fists: 70, satchel: 8,
};

function snapColors(m, palette) {
  m.splitFaces();
  const lin = (h) => [1, 3, 5].map((o) => (parseInt(h.slice(o, o + 2), 16) / 255) ** 2.2);
  const rgb = palette.map(lin), pick = [];
  for (let t = 0; t < m.idx.length; t += 3) {
    const c = [0, 1, 2].map((k) => (m.c[m.idx[t] * 4 + k] + m.c[m.idx[t + 1] * 4 + k] + m.c[m.idx[t + 2] * 4 + k]) / 3);
    let best = 0, bd = Infinity;
    rgb.forEach((p, i) => { const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; best = i; } });
    pick.push(palette[best]);
  }
  m.paintFaces((c, n, t) => pick[t]);
}

const PAINT = {
  boots: (c) => c[1] < 0.03 ? PLAYER_PALETTE.sole : c[1] > PLAYER_SIZE.bootCuff - 0.004 ? PLAYER_PALETTE.bootCuff : PLAYER_PALETTE.boot,
  arms: () => PLAYER_PALETTE.skin,
  fists: () => PLAYER_PALETTE.skin,
  hair: () => PLAYER_PALETTE.hair,
  trousers: () => PLAYER_PALETTE.trousers,
  shirt: () => PLAYER_PALETTE.shirt,
  jacket: () => PLAYER_PALETTE.jacket,
  sleeves: () => PLAYER_PALETTE.jacket,
  scarf: () => PLAYER_PALETTE.scarf,
  sash: () => PLAYER_PALETTE.sash,
  cuffs: () => PLAYER_PALETTE.cuff,
  brows: () => PLAYER_PALETTE.brow,
};

export async function build({ seed = 3, helmet = 0, look = 'color', facets = true, pose = 'rest', jitter = 0.022 } = {}, kit) {
  const { sdf } = kit, C = PLAYER_PALETTE;
  const forms = shapes(sdf, C, helmet);
  const cut = async (name, shape, n, mirror) => {
    const dense = await sdf.mesh(name === 'brows' || name === 'head' ? shape : shape.round(name === 'shirt' ? -0.012 : 0.007), { voxel: name === 'brows' || name === 'eyes' ? 0.0035 : 0.006, simplify: facets && n ? false : undefined });
    let m = facets && n ? await kit.facet(dense, { facets: n, colorWeight: name === 'head' || name === 'eyes' ? 12 : 4, chord: 0.45 }) : dense;
    if (mirror) m = m.mirror('x');
    if (PAINT[name]) m.paintFaces((c) => PAINT[name](c));
    if (name === 'head') snapColors(m, [PLAYER_PALETTE.skin, PLAYER_PALETTE.beard, PLAYER_PALETTE.lip]);
    if (name === 'eyes') snapColors(m, [PLAYER_PALETTE.iris, PLAYER_PALETTE.glint, PLAYER_PALETTE.brow]);
    return m.named(name);
  };
  const list = [
    ['head', forms.head, FACETS.head, true],
    ['hair', forms.hair, FACETS.hair, false],
    ['brows', forms.brows, FACETS.brows, true],
    ['shirt', forms.shirt, FACETS.shirt, true],
    ['jacket', forms.jacket, FACETS.jacket, true],
    ['sleeves', forms.sleeves, FACETS.sleeves, true],
    ['scarf', forms.scarf, FACETS.scarf, false],
    ['sash', forms.sash, FACETS.sash, true],
    ['trousers', forms.trousers, FACETS.trousers, true],
    ['boots', forms.boots, FACETS.boots, true],
    ['cuffs', forms.cuffs, FACETS.cuffs, true],
    ['arms', forms.arms, FACETS.arms, true],
    ['fists', forms.fists, FACETS.fists, true],
    ['satchel', forms.satchel, FACETS.satchel, false],
  ];
  const meshes = await Promise.all(list.map(([n, s, f, m]) => cut(n, s, f, m)));
  const isArm = list.map(([n]) => ARM_PARTS.includes(n));
  meshes.splice(3, 0, features(kit, C, forms.face));
  for (const m of meshes.slice(0, 4)) m.deform(headPoint);
  for (const m of meshes) m.deform(fitPoint);
  const skeleton = kit.skeleton(PLAYER_JOINTS);
  const satchel = kit.bindJoint(meshes.pop(), skeleton, 'satchel');
  const armMeshes = meshes.filter((m, i) => isArm[i - (i > 3 ? 1 : 0)] && i !== 3), torsoMeshes = meshes.filter((m) => !armMeshes.includes(m));
  const [main, arms, belt] = await Promise.all([
    kit.skinWeights(kit.Mesh.merge(...torsoMeshes, ...armMeshes), skeleton, { voxel: 0.007, exclude: [...ATTACH, ...ARM_BONES] }),
    kit.skinWeights(kit.Mesh.merge(...armMeshes), skeleton, { voxel: 0.007, only: ARM_BONES }),
    kit.skinWeights(strap(kit, C).named('strap').deform(fitPoint), skeleton, { voxel: 0.007, only: ['hips', 'spine', 'chest'] }),
  ]);
  const torsoCount = torsoMeshes.reduce((n, m) => n + m.vertexCount, 0);
  for (let v = 0; v < arms.vertexCount; v++) main.setAttribute(torsoCount + v, 'joints', Array.from({ length: 4 }, (_, k) => arms.x.joints[v * 4 + k])).setAttribute(torsoCount + v, 'weights', Array.from({ length: 4 }, (_, k) => arms.x.weights[v * 4 + k]));
  const body = kit.Mesh.merge(soleWeights(springWeights(main, skeleton), skeleton), belt, satchel);
  if (look === 'grey') body.paintFaces(() => '#b8b4ac');
  else if (look === 'weights') paintWeights(body, skeleton);
  else if (jitter) body.jitterColors({ amount: jitter, hue: 0.004, saturation: 0.02, seed });
  const parts = [{ name: 'body', mesh: body, material: { name: 'player', color: '#ffffff', roughness: 0.85, lod: false } }];
  if (helmet) for (const p of await helmetParts(kit, sdf, C, helmet, facets)) { p.mesh.deform(headPoint).deform(fitPoint); parts.push(p); }
  if (pose === 'sheet') {
    const names = Object.keys(PLAYER_POSES), sheet = [];
    names.forEach((n, i) => { for (const p of parts) { const q = { ...p, mesh: p.mesh.clone() }; delete q.joint; posePart({ ...q, joint: p.joint }, skeleton, PLAYER_POSES[n]); q.mesh.translate((i - (names.length - 1) / 2) * 1.0, 0, 0); sheet.push(q); } });
    return { parts: sheet };
  }
  if (pose !== 'rest') { for (const p of parts) posePart(p, skeleton, PLAYER_POSES[pose] || {}); return { parts: parts.map(({ joint, ...p }) => p) }; }
  return { parts, skeleton };
}

const WEIGHT_COLORS = { chest: '#3a6fd8', spine: '#2a3f8a', neck: '#7fb0ff', shoulder: '#f2d43a', upperarm: '#e0402a', forearm: '#3fae4a', hand: '#a050d0', hips: '#e08a2a', thigh: '#2ab8b0', shin: '#d02a8a' };

function paintWeights(m, skel) {
  const names = skel.names, hex = (h) => [1, 3, 5].map((o) => parseInt(h.slice(o, o + 2), 16) / 255);
  const colorOf = (n) => hex(WEIGHT_COLORS[n.split('.')[0]] || '#9a968e');
  m.paintFaces((c, n, t) => {
    const out = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const v = m.idx[t * 3 + k];
      for (let s = 0; s < 4; s++) { const w = m.x.weights[v * 4 + s]; if (!w) continue; const col = colorOf(names[m.x.joints[v * 4 + s]]); for (let i = 0; i < 3; i++) out[i] += col[i] * w / 3; }
    }
    return '#' + out.map((x) => Math.round(Math.min(1, x) * 255).toString(16).padStart(2, '0')).join('');
  });
}

function shapes(sdf, C, helmet) {
  const S = PLAYER_SIZE;
  const skull = sdf.ellipsoid(0.172, 0.165, 0.162).move(0, 1.52, -0.015);
  const jaw = sdf.box(0.335, 0.21, 0.225, { radius: 0.09 }).move(0, 1.4, 0.023);
  const cheeks = sdf.ellipsoid(0.066, 0.046, 0.045).move(0.104, 1.412, 0.092).mirror('x');
  const nose = sdf.roundCone([0, 1.404, 0.152], [0, 1.39, 0.165], 0.019, 0.024);
  const ears = sdf.ellipsoid(0.026, 0.048, 0.032).move(0.18, S.ears, -0.01).mirror('x');
  const neck = sdf.roundCone([0, 1.13, -0.015], [0, 1.32, -0.01], 0.075, 0.07);
  const chin = sdf.roundCone([0, 1.33, 0.085], [0, 1.283, 0.09], 0.07, 0.03);
  const stache = sdf.roundCone([0.0, 1.368, 0.148], [0.055, 1.352, 0.135], 0.012, 0.008).mirror('x');
  const lip = sdf.ellipsoid(0.03, 0.01, 0.014).move(0, 1.341, 0.142);
  const face = skull.union(jaw, 0.06).union(cheeks, 0.03).union(chin, 0.035).union(stache, 0.012).union(lip, 0.006).union(nose, 0.012).union(ears, 0.01).union(neck, 0.03);
  const k = 0.3, kn = Math.hypot(1, k);
  const sideburn = sdf.plane([1, 0, 0], -0.152).union(sdf.plane([-1, 0, 0], -0.152)).intersect(sdf.plane([0, 0, 1], 0.035), sdf.plane([0, 1, 0], 1.48));
  const zone = sdf.plane([-k / kn, 1 / kn, 0], 1.362 / kn).union(sdf.plane([k / kn, 1 / kn, 0], 1.362 / kn), sideburn)
    .intersect(sdf.plane([0, -0.5 / 1.118, -1 / 1.118], -0.645 / 1.118), sdf.plane([0, -1, 0], -1.18))
    .subtract(sdf.ellipsoid(0.045, 0.065, 0.05).move(0.18, S.ears, -0.01).mirror('x'));
  const mouth = sdf.ellipsoid(0.024, 0.009, 0.05).move(0, 1.341, 0.15);
  const head = face.subtract(zone).color(C.skin).union(face.intersect(zone).subtract(mouth).color(C.beard), face.intersect(zone).intersect(mouth).color(C.lip));
  const surface = sdf.compile(face).dist, onFace = (x, y) => { let z = 0.3; for (let i = 0; i < 80; i++) { const d = surface(x, y, z); if (Math.abs(d) < 1e-4) break; z -= d; } return z; };
  const eyeZ = onFace(0.074, S.eyes), eyeTilt = Math.atan2(onFace(0.064, S.eyes) - onFace(0.084, S.eyes), 0.02) * 180 / Math.PI;

  const brow = sdf.box(0.09, 0.035, 0.03, { radius: 0.011 }).rotate(0, -14, -11).move(0.076, S.brows, 0.142).color(C.brow);
  const face_ = { eyeZ, eyeTilt, lipZ: onFace(0, 1.341) };

  const cap = sdf.ellipsoid(0.185, 0.17, 0.184).move(0, 1.528, -0.022).union(sdf.ellipsoid(0.168, 0.14, 0.15).move(0, 1.44, -0.05), 0.06);
  const front = sdf.box(0.6, 0.3, 0.3).rotate(0, 0, -9).move(0, S.hairline - 0.15, 0.17);
  const temples = sdf.box(0.6, 0.3, 0.4).move(0, 1.32, 0.115);
  const nape = sdf.plane([0, -1, 0], -1.29);
  const lock = (a, b, r1, r2) => sdf.roundCone(a, b, r1, r2);
  const locks = [
    lock([-0.16, 1.61, 0.07], [0.1, 1.685, 0.11], 0.066, 0.02),
    lock([-0.15, 1.64, -0.03], [0.17, 1.69, 0.01], 0.066, 0.02),
    lock([-0.11, 1.62, -0.13], [0.18, 1.655, -0.09], 0.06, 0.02),
    lock([-0.06, 1.62, 0.12], [0.075, 1.56, 0.168], 0.044, 0.015),
    lock([0.08, 1.6, 0.02], [0.225, 1.52, 0.055], 0.05, 0.014),
    lock([-0.11, 1.6, 0.02], [-0.222, 1.535, 0.06], 0.05, 0.014),
    lock([0.0, 1.5, -0.17], [0.02, 1.33, -0.16], 0.058, 0.03),
  ];
  let hair = cap.subtract(front).subtract(temples).intersect(nape).union(...locks, 0.008).color(C.hair);
  if (helmet) hair = hair.intersect(sdf.plane([0, 1, 0], 1.6));

  const chest = sdf.ellipsoid(0.19, 0.19, 0.125).move(0, 0.955, 0);
  const belly = sdf.ellipsoid(0.198, 0.13, 0.125).move(0, 0.8, 0.008);
  const yoke = sdf.capsule([-0.175, 1.065, -0.01], [0.175, 1.065, -0.01], 0.072);
  const torso = chest.union(belly, 0.05).union(yoke, 0.05);
  const shirt = torso.intersect(sdf.plane([0, -1, 0], -S.hem)).color(C.shirt);
  const sash = sdf.ellipsoid(0.198, 0.09, 0.135).move(0, 0.722, 0.004).intersect(sdf.plane([0, -1, 0], -0.69)).intersect(sdf.plane([0, 1, 0], 0.755)).color(C.sash);

  const sleeve = sdf.roundCone([0.215, 1.065, -0.01], atElbow([0.29, 0.905, 0.0]), 0.078, 0.066).mirror('x');
  const shell = torso.round(0.02);
  const sleeves = sleeve.intersect(sdf.plane([0, 1, 0], 1.16)).color(C.jacket);
  const b = 0.16, a = 0.045, n = Math.hypot(1, b);
  const opening = sdf.plane([1 / n, b / n, 0], (a + 1.12 * b) / n).intersect(sdf.plane([-1 / n, b / n, 0], (a + 1.12 * b) / n)).intersect(sdf.plane([0, 0, -1], -0.03));
  const lapel = sdf.roundCone([0.05, 1.11, 0.112], [0.088, 0.9, 0.158], 0.018, 0.012).mirror('x');
  const hemBand = sdf.ellipsoid(0.212, 0.06, 0.148).move(0, 0.735, 0.006).intersect(sdf.plane([0, -1, 0], -(S.hem - 0.02)), sdf.plane([0, 1, 0], S.hem + 0.03));
  const jacket = shell.union(hemBand, 0.02).subtract(opening).union(lapel, 0.01).intersect(sdf.plane([0, -1, 0], -(S.hem - 0.02))).intersect(sdf.plane([0, 1, 0], 1.16)).color(C.jacket);

  const roll = sdf.torus(0.128, 0.05).rotate(-14, 0, 0).move(0, 1.2, 0.0);
  const collar = sdf.cone(0.14, 0.11, 0.13, { radius: 0.03 }).move(0, 1.225, -0.015);
  const point = sdf.extrude([[-0.14, 0.01], [0.07, 0.01], [-0.055, -0.16]], 0.024, { radius: 0.008 }).rotate(0, -10, 0).rotate(-16, 0, 0).move(0, 1.19, 0.105);
  const knot = sdf.ellipsoid(0.045, 0.034, 0.03).move(-0.03, 1.19, 0.13);
  const scarf = roll.union(collar, 0.03).union(point, 0.015).union(knot, 0.012).color(C.scarf);

  const pelvis = sdf.ellipsoid(0.19, 0.13, 0.13).move(0, 0.66, 0);
  const thigh = sdf.roundCone([S.hip[0], 0.62, 0], [0.126, S.knee + 0.03, 0.0], 0.1, 0.07);
  const knee = sdf.ellipsoid(0.06, 0.055, 0.05).move(0.128, S.knee + 0.01, 0.025);
  const shin = sdf.roundCone([0.13, S.knee, 0.0], [0.17, 0.3, -0.005], 0.066, 0.078);
  const calf = sdf.ellipsoid(0.06, 0.06, 0.055).move(0.15, 0.31, -0.02);
  const legs = thigh.union(knee, 0.03).union(shin, 0.03).union(calf, 0.03).mirror('x');
  const trousers = pelvis.union(legs, 0.04).intersect(sdf.plane([0, 1, 0], 0.745)).intersect(sdf.plane([0, -1, 0], -0.29)).color(C.trousers);

  const yaw = PLAYER_SIZE.toeOut, ax = S.ankle[0];
  const shaft = sdf.roundCone([ax - 0.004, 0.085, -0.02], [0.174, S.bootCuff, -0.004], 0.06, 0.07);
  const cuff = sdf.cone(0.084, 0.097, S.bootTop - S.bootCuff + 0.006, { radius: 0.006 }).move(0.174, (S.bootTop + S.bootCuff) / 2 + 0.002, -0.004);
  const place = (shape) => shape.rotate(0, yaw, 0).move(ax, 0, 0);
  const instep = place(sdf.roundCone([0, 0.08, -0.01], [0, 0.06, 0.12], 0.058, 0.045));
  const toe = place(sdf.box(0.112, 0.07, 0.11, { radius: 0.03 }).rotate(-6, 0, 0).move(0, 0.06, 0.135));
  const heel = place(sdf.box(0.1, 0.075, 0.08, { radius: 0.02 }).move(0, 0.055, -0.045));
  const sole = place(sdf.box(0.124, 0.028, 0.27, { radius: 0.008 }).move(0, 0.014, 0.05));
  const heelBlock = place(sdf.box(0.108, 0.036, 0.075, { radius: 0.006 }).move(0, 0.018, -0.045));
  const boots = shaft.union(instep, 0.04).union(toe, 0.03).union(heel, 0.03).union(cuff, 0.008).union(sole, 0.006).union(heelBlock, 0.004).mirror('x').color(C.boot);

  const cuffs = sdf.roundCone(atElbow([0.282, 0.915, 0.0]), atElbow([0.292, 0.855, 0.005]), 0.064, 0.062).mirror('x').color(C.cuff);
  const [wx, wy, wz] = S.wrist;
  const arms = sdf.roundCone(atElbow([0.287, 0.875, 0.0]), [wx, wy, wz], 0.05, 0.034)
    .union(sdf.ellipsoid(0.05, 0.05, 0.048).move(...atElbow([0.292, 0.835, 0.006])), 0.03).mirror('x').color(C.skin);
  const [fx, fy, fz] = S.fist;
  const core = sdf.box(0.1, 0.12, 0.11, { radius: 0.046 }).rotate(0, 0, -5).move(fx + 0.006, fy + 0.008, fz - 0.004);
  const fingers = [0, 1, 2, 3].map((i) => { const x = fx - 0.036 + i * 0.025; return sdf.capsule([x, fy + 0.04, fz + 0.04], [x, fy - 0.03, fz + 0.046 - i * 0.002], 0.0135); });
  const knuckles = sdf.capsule([fx - 0.036, fy + 0.05, fz + 0.03], [fx + 0.04, fy + 0.048, fz + 0.026], 0.016);
  const thumb = sdf.roundCone([fx - 0.056, fy + 0.012, fz + 0.03], [fx + 0.004, fy - 0.006, fz + 0.066], 0.022, 0.016);
  const palmHeel = sdf.roundCone([wx, wy + 0.01, wz], [fx + 0.004, fy + 0.05, fz - 0.01], 0.036, 0.048);
  const fists = core.union(...fingers, 0.004).union(knuckles, 0.008).union(thumb, 0.004).union(palmHeel, 0.025).mirror('x').color(C.skin);

  const satchel = sdf.box(0.075, 0.11, 0.125, { radius: 0.015 }).rotate(0, 0, 6).move(0.245, 0.665, 0.035).color(C.satchel)
    .union(sdf.box(0.08, 0.05, 0.13, { radius: 0.01 }).rotate(0, 0, 6).move(0.25, 0.7, 0.035).color('#6e432e'), 0.002);

  return { face: face_, head, hair, brows: brow.mirror('x'), shirt, jacket, sleeves, scarf, sash, trousers, boots, cuffs, arms, fists, satchel };
}

function features(kit, C, { eyeZ, eyeTilt, lipZ }) {
  const oval = (rx, ry, rz, segs, color, [x, y, z], tilt = 0, roll = 0) => {
    const a = tilt * Math.PI / 180, r = roll * Math.PI / 180;
    return kit.cylinder(1, 1, { segments: segs }).deform(([cx, cy, cz]) => {
      const px = cx, py = -cz, pz = cy - 0.5;
      const qx = px * rx * Math.cos(r) - py * ry * Math.sin(r), qy = px * rx * Math.sin(r) + py * ry * Math.cos(r), qz = pz * rz * 2;
      return [x + qx * Math.cos(a) + qz * Math.sin(a), y + qy, z - qx * Math.sin(a) + qz * Math.cos(a)];
    }).paintFaces(() => color);
  };
  const S = PLAYER_SIZE, side = (k) => {
    const ex = 0.074 * k, t = -eyeTilt * k, z = eyeZ + 0.004;
    const off = (dx, dz) => [ex + dx * Math.cos(t * Math.PI / 180) + dz * Math.sin(t * Math.PI / 180), z - dx * Math.sin(t * Math.PI / 180) + dz * Math.cos(t * Math.PI / 180)];
    const [ix, iz] = off(-0.002 * k, 0.0016), [gx, gz] = off(0.009 * k, 0.0065), [lx, lz] = off(0, 0.001);
    return [
      oval(0.0335, 0.0435, 0.006, 12, C.sclera, [ex, S.eyes, z], t),
      oval(0.03, 0.04, 0.0062, 12, C.iris, [ix, S.eyes - 0.002, iz], t),
      oval(0.0068, 0.0068, 0.003, 6, C.glint, [gx, S.eyes + 0.016, gz], t),
      oval(0.038, 0.005, 0.005, 6, C.brow, [lx, S.eyes + 0.046, lz], t, -6 * k),
    ];
  };
  return kit.Mesh.merge(...side(1), ...side(-1), oval(0.021, 0.0075, 0.007, 8, C.lip, [0, 1.341, lipZ + 0.004])).named('face features');
}

function strap(kit, C) {
  const pts = [[-0.1, 1.08, -0.15], [-0.165, 1.115, -0.11], [-0.19, 1.13, -0.02], [-0.165, 1.11, 0.085], [-0.105, 1.07, 0.162], [0.0, 0.965, 0.178], [0.1, 0.86, 0.172], [0.19, 0.775, 0.142], [0.238, 0.74, 0.08], [0.25, 0.73, 0.0], [0.215, 0.77, -0.1], [0.1, 0.88, -0.148], [0.0, 0.98, -0.152], [-0.1, 1.08, -0.15]];
  const rings = pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const t = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), out = unit([p[0], p[1] > 1.12 ? 0.6 : 0, p[2]]);
    return { at: p, normal: t, side: out, color: C.strap };
  });
  return kit.loft({ shape: kit.loft.rect(0.014, 0.058), rings, caps: true });
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

async function helmetParts(kit, sdf, C, level, facets) {
  const color = [C.helmetLeather, C.helmetYellow, C.helmetIron][Math.min(3, level) - 1];
  const dome = sdf.ellipsoid(0.2, 0.15, 0.205).move(0, 1.6, -0.015).intersect(sdf.plane([0, -1, 0], -1.6));
  const brim = sdf.cylinder(0.225, 0.02, { radius: 0.008 }).scale(1).move(0, 1.6, 0);
  const ridge = sdf.box(0.05, 0.05, 0.4, { radius: 0.02 }).move(0, 1.73, -0.015).intersect(dome.round(0.015));
  const shell = dome.union(brim, 0.02).union(ridge, 0.01).color(color);
  const dense = await sdf.mesh(shell, { voxel: 0.006, simplify: facets ? false : undefined });
  const mesh = (facets ? await kit.facet(dense, { facets: 26, chord: 0.45 }) : dense).mirror('x');
  const parts = [{ name: 'helmet', mesh, material: { name: 'helmet', color: '#ffffff', roughness: level === 3 ? 0.45 : 0.75, metallic: level === 3 ? 0.6 : 0 }, joint: 'helmet' }];
  if (level >= 2) {
    const lamp = await sdf.mesh(sdf.cylinder(0.035, 0.03).rotate(90, 0, 0).move(0, 1.64, 0.2).color(C.lamp), { voxel: 0.004 });
    parts.push({ name: 'lamp', mesh: lamp, material: { name: 'lamp lens', color: C.lamp, emissive: C.lamp, emissiveIntensity: 4 }, joint: 'helmet' });
  }
  return parts;
}

function posePart(part, skel, pose) {
  const names = skel.names, at = PLAYER_JOINTS.reduce((o, j) => (o[j.name] = j.at, o), {});
  const parent = PLAYER_JOINTS.reduce((o, j) => (o[j.name] = j.parent, o), {});
  const world = {};
  const rot = (e) => {
    const [x, y, z] = (e || [0, 0, 0]).map((d) => d * Math.PI / 180);
    const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
    const X = [1, 0, 0, 0, cx, -sx, 0, sx, cx], Y = [cy, 0, sy, 0, 1, 0, -sy, 0, cy], Z = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
    return mul(mul(Y, X), Z);
  };
  const solve = (n) => {
    if (world[n]) return world[n];
    const p = parent[n], r = rot(pose[n]);
    if (!p) return (world[n] = { R: r, t: [at[n][0], at[n][1] - (pose.drop || 0), at[n][2]] });
    const W = solve(p), d = at[n].map((v, i) => v - at[p][i]);
    return (world[n] = { R: mul(W.R, r), t: add(W.t, apply(W.R, d)) });
  };
  for (const n of names) solve(n);
  const m = part.mesh;
  if (part.joint) {
    const W = world[part.joint], o = at[part.joint];
    m.deform((p) => add(W.t, apply(W.R, [p[0] - o[0], p[1] - o[1], p[2] - o[2]])));
    return;
  }
  const J = m.x.joints, Wt = m.x.weights;
  m.deform((p, v) => {
    const out = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const w = Wt[v * 4 + k]; if (!w) continue;
      const n = names[J[v * 4 + k]], W = world[n], o = at[n];
      const q = add(W.t, apply(W.R, [p[0] - o[0], p[1] - o[1], p[2] - o[2]]));
      out[0] += q[0] * w; out[1] += q[1] * w; out[2] += q[2] * w;
    }
    return out;
  });
}

const mul = (a, b) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]));
const apply = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
