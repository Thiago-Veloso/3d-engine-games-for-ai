export const HERO_PALETTE = {
  skin: '#e8a57c', lips: '#c26d62', hair: '#563b2d', beard: '#47322a', brow: '#35251f',
  shirt: '#dcc794', cuff: '#d2c197', vest: '#b4463a', hem: '#9e3a33', scarf: '#e48124',
  trousers: '#6c6c4a', boot: '#99623f', bootCuff: '#a8714a', sole: '#6a432d', strap: '#8b6c58', satchel: '#8c6244',
  grey: '#b9b4ac', sclera: '#f3eee4', iris: '#2b1d18', shine: '#ffffff',
  helmet: ['#8a5a3a', '#d9a23a', '#5d6166'], lamp: '#ffe7a6', lampRim: '#3b3530',
};

export const HERO_JOINTS = [
  { name: 'root', at: [0, 0, 0] },
  { name: 'hips', parent: 'root', at: [0, 0.66, 0] },
  { name: 'spine', parent: 'hips', at: [0, 0.8, 0] },
  { name: 'chest', parent: 'spine', at: [0, 0.97, 0] },
  { name: 'neck', parent: 'chest', at: [0, 1.17, -0.01] },
  { name: 'head', parent: 'neck', at: [0, 1.26, -0.005], tail: [0, 1.69, 0] },
  { name: 'helmet', parent: 'head', at: [0, 1.541, -0.016] },
  { name: 'back', parent: 'chest', at: [0, 1.0, -0.16] },
  { name: 'belt', parent: 'hips', at: [-0.19, 0.71, 0.06] },
  ...['L', 'R'].flatMap((s) => {
    const k = s === 'L' ? 1 : -1, P = (x, y, z) => [x * k, y, z];
    return [
      { name: `shoulder.${s}`, parent: 'chest', at: P(0.06, 1.13, -0.01) },
      { name: `upperarm.${s}`, parent: `shoulder.${s}`, at: P(0.228, 1.09, -0.005) },
      { name: `forearm.${s}`, parent: `upperarm.${s}`, at: P(0.262, 0.872, -0.012) },
      { name: `hand.${s}`, parent: `forearm.${s}`, at: P(0.292, 0.712, 0.008), tail: P(0.305, 0.6, 0.02) },
      { name: s === 'R' ? 'tool.R' : 'hold.L', parent: `hand.${s}`, at: P(0.302, 0.645, 0.03) },
      { name: `thigh.${s}`, parent: 'hips', at: P(0.1, 0.63, 0) },
      { name: `shin.${s}`, parent: `thigh.${s}`, at: P(0.124, 0.4, 0.012) },
      { name: `foot.${s}`, parent: `shin.${s}`, at: P(0.14, 0.1, -0.005) },
      { name: `toe.${s}`, parent: `foot.${s}`, at: P(0.142, 0.035, 0.12), tail: P(0.142, 0.03, 0.2) },
    ];
  }),
];

const ATTACH = ['helmet', 'back', 'belt', 'tool.R', 'hold.L'];

function anatomy(S) {
  const skull = S.ellipsoid(0.152, 0.165, 0.158).move(0, 1.478, -0.008);
  const jaw = S.ellipsoid(0.148, 0.095, 0.112).move(0, 1.368, 0.02);
  const cheeks = S.ellipsoid(0.148, 0.072, 0.1).move(0, 1.405, 0.05).mirror('x');
  const nose = S.ellipsoid(0.024, 0.026, 0.024).move(0, 1.398, 0.152);
  const ear = S.ellipsoid(0.026, 0.05, 0.034).rotate(0, 0, -12).move(0.156, 1.435, -0.014).mirror('x');
  const face = skull.union(jaw, cheeks, 0.06).union(nose, 0.02);
  const head = face.union(ear, 0.015);
  const neck = S.capsule([0, 1.12, -0.012], [0, 1.32, -0.008], 0.07);
  const chest = S.ellipsoid(0.2, 0.15, 0.132).move(0, 1.0, 0);
  const rib = S.ellipsoid(0.182, 0.13, 0.122).move(0, 0.89, 0.004);
  const waist = S.ellipsoid(0.165, 0.1, 0.112).move(0, 0.78, 0);
  const pelvis = S.ellipsoid(0.182, 0.11, 0.124).move(0, 0.67, -0.006);
  const trap = S.capsule([0.02, 1.15, -0.025], [0.2, 1.118, -0.012], 0.056).mirror('x');
  const delt = S.ellipsoid(0.068, 0.072, 0.074).move(0.232, 1.088, -0.004).mirror('x');
  const torso = chest.union(rib, waist, pelvis, trap, 0.07).union(delt, 0.035);
  const upper = S.roundCone([0.232, 1.09, -0.005], [0.262, 0.872, -0.012], 0.066, 0.052).mirror('x');
  const fore = S.roundCone([0.262, 0.872, -0.012], [0.292, 0.714, 0.008], 0.058, 0.049).mirror('x');
  const fist = S.box(0.11, 0.12, 0.126, { radius: 0.038 }).rotate(0, 0, 5).move(0.306, 0.645, 0.024).mirror('x');
  const thumb = S.roundCone([0.28, 0.66, 0.07], [0.295, 0.63, 0.09], 0.02, 0.017).mirror('x');
  const arm = upper.union(fore, 0.03).union(fist, thumb, 0.022);
  const thigh = S.roundCone([0.1, 0.63, 0], [0.124, 0.4, 0.012], 0.09, 0.066).mirror('x');
  const shin = S.roundCone([0.124, 0.4, 0.012], [0.14, 0.1, -0.005], 0.064, 0.047).mirror('x');
  const foot = S.box(0.095, 0.07, 0.22, { radius: 0.03 }).move(0.142, 0.045, 0.05).mirror('x');
  const leg = thigh.union(shin, 0.03).union(foot, 0.04);
  return { skull, face, head, neck, torso, chest, rib, waist, pelvis, trap, upper, fore, arm, thigh, shin, leg };
}

const half = (S, n, o) => S.plane(n, o / Math.hypot(...n));
const HEAD_SCALE = 1.1, HEAD_PIVOT = 1.27, HEAD_DROP = 0.015;
const bigHead = (shape) => shape.move(0, -HEAD_PIVOT, 0).scale(HEAD_SCALE).move(0, HEAD_PIVOT - HEAD_DROP, 0);

function pieces(S, { helmet }) {
  const C = HERO_PALETTE, a = anatomy(S);
  const above = (y) => half(S, [0, -1, 0], -y), below = (y) => half(S, [0, 1, 0], y);
  const opening = S.extrude([[-0.105, 1.22], [0.105, 1.22], [0.142, 0.7], [-0.142, 0.7]], 0.4).move(0, 0, 0.2);
  const sleeve = S.roundCone([0.232, 1.09, -0.005], [0.258, 0.905, -0.011], 0.088, 0.08).mirror('x').intersect(above(0.918));
  const shaft = S.roundCone([0.131, 0.3, 0.004], [0.141, 0.1, -0.012], 0.077, 0.07);
  const cuffBoot = S.cone(0.106, 0.088, 0.075).move(0.131, 0.322, 0.002).intersect(half(S, [0.25, 1, 0.1], 0.39))
    .subtract(S.box(0.06, 0.06, 0.12).rotate(0, 0, 45).move(0.16, 0.392, 0.09), S.box(0.04, 0.04, 0.1).rotate(0, 0, 45).move(0.1, 0.388, -0.09)).mirror('x');
  const roll = (y) => S.torus(0.074, 0.021).rotate(0, 0, 8).move(0.232 + 0.03 * (1.09 - y) / 0.218, y, -0.005 - 0.007 * (1.09 - y) / 0.218).mirror('x');
  const bootFoot = S.box(0.122, 0.1, 0.25, { radius: 0.034 }).move(0.142, 0.06, 0.058);
  const toeCap = S.ellipsoid(0.062, 0.05, 0.07).move(0.142, 0.055, 0.135);
  const collar = S.torus(0.115, 0.075).rotate(-10, 0, 0).move(0, 1.19, 0.005);
  const drape = S.ellipsoid(0.25, 0.055, 0.16).move(0, 1.145, -0.008);
  const bib = S.extrude([[-0.2, 0.085], [0.2, 0.085], [0.022, -0.11], [-0.028, -0.11]], 0.07, { radius: 0.02 }).rotate(-16, 0, 0).move(0, 1.135, 0.13);
  const fold = S.roundCone([-0.14, 1.19, 0.06], [-0.04, 1.1, 0.15], 0.04, 0.018);
  const chinTip = S.ellipsoid(0.07, 0.045, 0.05).move(0, 1.276, 0.1);
  const beardZone = half(S, [-0.6, 1, 0], 1.31).mirror('x');
  const mustache = S.roundCone([0.004, 1.357, 0.156], [0.05, 1.344, 0.138], 0.013, 0.009).mirror('x');
  const hairZone = half(S, [0, -1, 0.55], -1.49).union(half(S, [0, 0, 1], -0.04).intersect(above(1.36)));
  let hair = a.skull.round(0.012).intersect(hairZone).union(
    S.ellipsoid(0.14, 0.06, 0.15).move(0, 1.635, -0.04),
    S.roundCone([0.142, 1.55, 0.03], [0.146, 1.43, 0.048], 0.02, 0.016).mirror('x'),
    S.roundCone([0.0, 1.57, -0.12], [0.02, 1.43, -0.18], 0.06, 0.026),
    0.04).union(
    S.roundCone([-0.03, 1.625, -0.07], [0.07, 1.7, 0.1], 0.08, 0.045),
    S.roundCone([-0.1, 1.625, -0.01], [0.0, 1.685, 0.12], 0.065, 0.036),
    S.roundCone([0.05, 1.64, -0.04], [0.14, 1.675, 0.06], 0.06, 0.034),
    S.roundCone([0.1, 1.59, -0.03], [0.185, 1.54, 0.015], 0.056, 0.03),
    S.roundCone([-0.1, 1.59, -0.03], [-0.18, 1.545, 0.005], 0.056, 0.03),
    S.roundCone([0.09, 1.57, -0.1], [0.15, 1.48, -0.11], 0.05, 0.028),
    S.roundCone([-0.09, 1.57, -0.1], [-0.145, 1.48, -0.1], 0.05, 0.028),
    0.02).union(
    S.roundCone([0.09, 1.66, 0.09], [0.14, 1.605, 0.14], 0.03, 0.014),
    S.roundCone([-0.07, 1.65, 0.1], [-0.11, 1.6, 0.145], 0.026, 0.012),
    0.01);
  if (helmet) hair = hair.intersect(S.sphere(0.198).move(0, 1.53, -0.015));
  const n = [0.781, 0.625, 0], c = 0.594;
  const band = half(S, n, c + 0.03).intersect(half(S, n.map((v) => -v), -(c - 0.03)), above(0.68));
  return [
    { name: 'head', shape: bigHead(a.head).union(a.neck, 0.045), color: C.skin, triangles: 520, voxel: 0.006, bind: ['head', 'neck'] },
    { name: 'arms', shape: a.arm, color: C.skin, triangles: 400, voxel: 0.006, bind: ['upperarm', 'forearm', 'hand'] },
    { name: 'hair', shape: bigHead(hair), color: C.hair, triangles: 380, voxel: 0.006, bind: ['head'] },
    { name: 'beard', shape: bigHead(a.face.round(0.012).intersect(beardZone, half(S, [0, 0, -1], 0.03)).union(chinTip, 0.025).union(mustache, 0.006)), color: C.beard, triangles: 300, voxel: 0.005, bind: ['head'] },
    { name: 'mouth', shape: bigHead(S.ellipsoid(0.022, 0.008, 0.014).move(0, 1.333, 0.148)), color: C.lips, triangles: 24, voxel: 0.004, bind: ['head'] },
    { name: 'brows', shape: bigHead(S.roundCone([0.028, 1.508, 0.146], [0.098, 1.514, 0.128], 0.016, 0.013).mirror('x')), color: C.brow, triangles: 60, voxel: 0.004, bind: ['head'] },
    { name: 'scarf', shape: collar.union(drape, 0.04).union(bib, 0.03).union(fold, 0.015), color: C.scarf, triangles: 340, voxel: 0.007, bind: ['chest', 'neck', 'shoulder'] },
    { name: 'shirt', shape: a.torso.round(0.012).intersect(above(0.73)), color: C.shirt, triangles: 200, voxel: 0.008, bind: ['hips', 'spine', 'chest', 'shoulder', 'upperarm'] },
    { name: 'vest', shape: a.torso.round(0.027).intersect(above(0.748)).subtract(opening), color: C.vest, triangles: 320, voxel: 0.007, bind: ['spine', 'chest', 'shoulder', 'upperarm'] },
    { name: 'sleeves', shape: sleeve, color: C.vest, triangles: 200, voxel: 0.007, bind: ['upperarm'] },
    { name: 'cuffs', shape: roll(0.918).union(roll(0.893), 0.012), color: C.cuff, triangles: 200, voxel: 0.005, bind: ['upperarm', 'forearm'] },
    { name: 'hem', shape: a.waist.union(a.pelvis, 0.07).round(0.032).intersect(above(0.703), below(0.756)), color: C.hem, triangles: 140, voxel: 0.006, bind: ['hips', 'spine'] },
    { name: 'trousers', shape: a.thigh.union(a.shin, 0.03).round(0.022).intersect(above(0.3)).union(a.pelvis.round(0.024).intersect(below(0.716)), 0.04), color: C.trousers, triangles: 380, voxel: 0.008, bind: ['hips', 'thigh', 'shin'] },
    { name: 'boots', shape: shaft.union(bootFoot, toeCap, 0.04).intersect(above(0.022)).mirror('x'), color: C.boot, triangles: 300, voxel: 0.007, bind: ['shin', 'foot', 'toe'] },
    { name: 'boot cuffs', shape: cuffBoot, color: C.bootCuff, triangles: 160, voxel: 0.006, bind: ['shin'] },
    { name: 'soles', shape: S.box(0.13, 0.03, 0.262, { radius: 0.01 }).move(0.142, 0.015, 0.058).intersect(above(0)).mirror('x'), color: C.sole, triangles: 80, voxel: 0.006, bind: ['foot', 'toe'] },
    { name: 'strap', shape: a.torso.round(0.044).intersect(band), color: C.strap, triangles: 160, voxel: 0.006, bind: ['hips', 'spine', 'chest'] },
    { name: 'satchel', shape: S.box(0.1, 0.115, 0.055, { radius: 0.014 }).rotate(0, 12, 0).move(0.205, 0.655, 0.08).union(S.box(0.106, 0.05, 0.062, { radius: 0.012 }).rotate(0, 12, 0).move(0.205, 0.695, 0.084), 0.006), color: C.satchel, triangles: 110, voxel: 0.005, bind: ['hips'] },
  ];
}

function plain(S) {
  const a = anatomy(S);
  return [{ name: 'grey', shape: a.head.union(a.neck, 0.045).union(a.torso, 0.06).union(a.arm, 0.03).union(a.leg, 0.04).intersect(half(S, [0, -1, 0], 0)), color: HERO_PALETTE.grey, triangles: 4200, voxel: 0.0065 }];
}

const linear = (hex) => { const n = parseInt(hex.slice(1), 16); return [16, 8, 0].map((s) => { const v = ((n >> s) & 255) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); };

function facet(kit, mesh, { seed, color, vary = 0.05 }) {
  const out = new kit.Mesh(), P = mesh.p, I = mesh.idx, tone = linear(color), rng = kit.noise.rng(seed);
  for (let t = 0; t < I.length; t += 3) {
    const p = [I[t], I[t + 1], I[t + 2]].map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
    const e1 = p[1].map((x, j) => x - p[0][j]), e2 = p[2].map((x, j) => x - p[0][j]);
    const nn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(...nn) || 1;
    const f = 1 + (rng() * 2 - 1) * vary, col = tone.map((x) => Math.min(1, x * f));
    const base = out.vertexCount;
    for (let j = 0; j < 3; j++) out.addVertex(p[j], nn.map((x) => x / l), [0, 0], [...col, 0]);
    out.addTri(base, base + 1, base + 2);
  }
  return out;
}

async function sculpt(kit, { shape, color, triangles, voxel }, seed) {
  const m = await kit.sdf.mesh(shape, { voxel, simplify: voxel * 0.25, normals: false });
  m.weld(1e-5).computeNormals();
  if (m.triangleCount > triangles) m.simplify({ triangles, geometryOnly: true, weights: { normal: 0, uv: 0, color: 0 } });
  return facet(kit, m, { seed, color });
}

function eyes(kit) {
  const C = HERO_PALETTE, parts = [];
  const disc = (r, rz, color, at) => {
    const m = kit.sphere(1, { widthSegments: 9, heightSegments: 5 }).scale(r, r, rz).rotate(0, at[0] > 0 ? 9 : -9, 0).translate(...at);
    const c = linear(color);
    for (let i = 0; i < m.vertexCount; i++) m.c.splice(i * 4, 4, ...c, 0);
    parts.push(m);
  };
  for (const k of [1, -1]) {
    disc(0.033, 0.012, C.sclera, [0.061 * k, 1.452, 0.137]);
    disc(0.025, 0.012, C.iris, [0.06 * k, 1.451, 0.142]);
    disc(0.0065, 0.005, C.shine, [0.06 * k - 0.009, 1.462, 0.152]);
  }
  return kit.Mesh.merge(...parts).translate(0, -HEAD_PIVOT, 0).scale(HEAD_SCALE).translate(0, HEAD_PIVOT - HEAD_DROP, 0).computeNormals({ flat: true });
}

function helmetPieces(S, level) {
  const C = HERO_PALETTE, shell = C.helmet[Math.max(0, Math.min(2, level - 1))], c = [0, 1.53, -0.015];
  const dome = S.sphere(0.218).move(...c).subtract(S.sphere(0.2).move(...c)).intersect(half(S, [0, -1, 0.18], -1.535));
  const brim = S.cylinder(0.245, 0.018, { radius: 0.008 }).move(0, 1.537, -0.01).subtract(S.sphere(0.2).move(...c));
  const ridge = S.box(0.04, 0.24, 0.46, { radius: 0.015 }).move(0, 1.66, -0.02).intersect(S.sphere(0.232).move(...c));
  return [
    { name: 'shell', shape: bigHead(dome.union(brim, 0.01).union(ridge, 0.012)), color: shell, triangles: 520, voxel: 0.006 },
    { name: 'lamp mount', shape: bigHead(S.box(0.07, 0.07, 0.05, { radius: 0.012 }).move(0, 1.61, 0.205)), color: C.lampRim, triangles: 60, voxel: 0.005 },
    { name: 'lamp lens', shape: bigHead(S.cylinder(0.03, 0.03).rotate(90, 0, 0).move(0, 1.612, 0.235)), color: C.lamp, triangles: 40, voxel: 0.004 },
  ];
}

const BONES = (() => {
  const at = Object.fromEntries(HERO_JOINTS.map((j) => [j.name, j.at])), segs = {};
  for (const j of HERO_JOINTS) {
    const kids = HERO_JOINTS.filter((k) => k.parent === j.name && !ATTACH.includes(k.name)).map((k) => k.at);
    const ends = j.tail ? [j.tail] : kids.length ? kids : [[j.at[0], j.at[1] - 0.02, j.at[2]]];
    segs[j.name] = ends.map((e) => [j.at, e]);
  }
  return segs;
})();

function segDist(p, [a, b]) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const t = Math.max(0, Math.min(1, (ab[0] * ap[0] + ab[1] * ap[1] + ab[2] * ap[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1)));
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
}

function skin(mesh, skel, joints, gate, blend) {
  for (let v = 0; v < mesh.vertexCount; v++) {
    const p = [mesh.p[v * 3], mesh.p[v * 3 + 1], mesh.p[v * 3 + 2]];
    const cand = joints.map((n) => ({ n, g: gate(p, n), d: Math.min(...BONES[n].map((s) => segDist(p, s))) })).filter((c) => c.g > 0);
    const dmin = Math.min(...cand.map((c) => c.d));
    const list = cand.map((c) => ({ j: skel.joint(c.n), w: c.g * Math.max(0, 1 - (c.d - dmin) / blend) ** 2 })).filter((c) => c.w > 1e-4).sort((x, y) => y.w - x.w).slice(0, 4);
    const sum = list.reduce((t, c) => t + c.w, 0), J = [0, 0, 0, 0], W = [0, 0, 0, 0];
    list.forEach((c, k) => { J[k] = c.j; W[k] = c.w / sum; });
    mesh.setAttribute(v, 'joints', J).setAttribute(v, 'weights', W);
  }
  return mesh;
}

export async function build({ seed = 1, helmet = false, look = 'dressed' } = {}, kit) {
  const S = kit.sdf;
  const level = helmet === true ? 1 : +helmet || 0;
  const list = look === 'grey' ? plain(S) : pieces(S, { helmet: level > 0 });
  const meshes = await Promise.all(list.map((p, i) => sculpt(kit, p, seed * 31 + i)));
  const skel = kit.skeleton(HERO_JOINTS);
  const side = (n) => (n.endsWith('.L') ? 1 : n.endsWith('.R') ? -1 : 0);
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const weight = (piece) => (p, joint) => {
    const s = side(joint);
    if (s && p[0] * s < -0.03) return 0;
    if (joint === 'neck' && piece === 'head') return p[1] < 1.27 ? 1 : 0.02;
    if (piece === 'vest' || piece === 'shirt') {
      const out = smooth(0.17, 0.27, Math.abs(p[0])) * smooth(0.98, 1.06, p[1]);
      return joint.startsWith('upperarm') ? out : joint.startsWith('shoulder') ? 0.3 * smooth(1.0, 1.1, p[1]) : 1 - 0.7 * out;
    }
    return 1;
  };
  const expand = (list) => list && list.flatMap((n) => (['shoulder', 'upperarm', 'forearm', 'hand', 'thigh', 'shin', 'foot', 'toe'].includes(n) ? [`${n}.L`, `${n}.R`] : [n]));
  const free = skel.names.filter((n) => !ATTACH.includes(n));
  const body = kit.Mesh.merge(...meshes.map((m, i) => skin(m, skel, expand(list[i].bind) || free, weight(list[i].name), 0.05).named(list[i].name)));
  const face = look === 'grey' ? [] : [kit.bindJoint(eyes(kit), skel, 'head').named('eyes')];
  const parts = [{ name: 'body', mesh: kit.Mesh.merge(body, ...face), material: { name: 'hero body', color: '#ffffff', roughness: 0.82, specular: 0.35 } }];
  if (level > 0) {
    const hp = helmetPieces(S, level), hm = await Promise.all(hp.map((p, i) => sculpt(kit, p, seed * 17 + i)));
    parts.push({ name: 'helmet', mesh: kit.Mesh.merge(...hm.map((m, i) => m.named(hp[i].name))), material: { name: 'hero helmet', color: '#ffffff', roughness: 0.55, specular: 0.5 }, joint: 'helmet' });
  }
  return { parts, skeleton: skel, collider: { type: 'capsule', radius: 0.26, height: 1.7 } };
}
