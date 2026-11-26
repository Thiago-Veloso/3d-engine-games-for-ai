const GEAR = '/games/lanternas/textures/gear.js';
const ISLAND = '/games/lanternas/textures/island.js';

export const lanternHand = [0.3, 0.66, 0.17];

export const joints = [
  { name: 'hips', at: [0, 0.86, 0] },
  { name: 'spine', parent: 'hips', at: [0, 1.08, 0] },
  { name: 'neck', parent: 'spine', at: [0, 1.42, -0.01] },
  { name: 'head', parent: 'neck', at: [0, 1.5, 0], tail: [0, 1.8, 0] },
  { name: 'thigh.L', parent: 'hips', at: [0.095, 0.84, 0] },
  { name: 'shin.L', parent: 'thigh.L', at: [0.1, 0.46, 0.015] },
  { name: 'foot.L', parent: 'shin.L', at: [0.1, 0.1, 0], tail: [0.105, 0.04, 0.15] },
  { name: 'thigh.R', parent: 'hips', at: [-0.095, 0.84, 0] },
  { name: 'shin.R', parent: 'thigh.R', at: [-0.1, 0.46, 0.015] },
  { name: 'foot.R', parent: 'shin.R', at: [-0.1, 0.1, 0], tail: [-0.105, 0.04, 0.15] },
  { name: 'arm.L', parent: 'spine', at: [0.2, 1.35, -0.01] },
  { name: 'forearm.L', parent: 'arm.L', at: [0.265, 1.09, 0.03] },
  { name: 'hand.L', parent: 'forearm.L', at: [0.29, 0.86, 0.16], tail: [0.3, 0.8, 0.17] },
  { name: 'arm.R', parent: 'spine', at: [-0.2, 1.35, -0.01] },
  { name: 'forearm.R', parent: 'arm.R', at: [-0.26, 1.08, -0.02] },
  { name: 'hand.R', parent: 'forearm.R', at: [-0.285, 0.86, 0.0], tail: [-0.29, 0.79, 0.0] },
];

const side = (v, s) => [v[0] * s, v[1], v[2]];

function limbs(sdf, s) {
  const P = (n) => joints.find((j) => j.name === n + (s > 0 ? '.L' : '.R')).at;
  const sh = P('arm'), el = P('forearm'), wr = P('hand');
  const hip = P('thigh'), kn = P('shin'), an = P('foot');
  const handTip = s > 0 ? [0.3, 0.8, 0.17] : [-0.29, 0.8, 0.0];
  return {
    sleeveUp: sdf.roundCone(sh, el, 0.062, 0.052),
    sleeveLow: sdf.roundCone(el, [wr[0] - s * 0.003, wr[1] + 0.035, wr[2]], 0.05, 0.047)
      .union(sdf.roundCone([wr[0], wr[1] + 0.05, wr[2]], [wr[0], wr[1] + 0.025, wr[2]], 0.056, 0.056), 0.01),
    hand: sdf.ellipsoid(0.034, 0.045, 0.04).move(...wr).union(
      sdf.roundCone(wr, handTip, 0.03, 0.026),
      sdf.roundCone([wr[0] + s * 0.01, wr[1] - 0.005, wr[2] + 0.025], [wr[0] + s * 0.005, wr[1] - 0.03, wr[2] + 0.035], 0.014, 0.012), 0.015),
    thigh: sdf.roundCone(hip, kn, 0.078, 0.062),
    shin: sdf.roundCone(kn, [an[0], an[1] + 0.12, an[2]], 0.06, 0.054)
      .union(sdf.torus(0.058, 0.018).move(an[0], an[1] + 0.13, an[2]), 0.012),
    boot: sdf.roundCone([an[0], an[1] + 0.06, an[2] - 0.01], [an[0] + s * 0.005, an[1] - 0.04, an[2] + 0.1], 0.065, 0.05)
      .union(sdf.cylinder(0.064, 0.12).move(an[0], an[1] + 0.02, an[2] - 0.005), 0.03)
      .union(sdf.box(0.1, 0.03, 0.19, { radius: 0.012 }).move(an[0] + s * 0.003, 0.015, an[2] + 0.035), 0.02)
      .intersect(sdf.plane([0, -1, 0], 0)),
  };
}

export async function build({ seed = 1 } = {}, kit) {
  const { sdf } = kit;
  const skel = kit.skeleton(joints);
  const L = limbs(sdf, 1), R = limbs(sdf, -1);

  const torso = sdf.ellipsoid(0.175, 0.24, 0.13).move(0, 1.18, -0.005)
    .union(sdf.roundCone([-0.15, 1.33, -0.01], [0.15, 1.33, -0.01], 0.07, 0.07), 0.08);
  const skirt = sdf.cone(0.215, 0.17, 0.42).move(0, 0.82, -0.01)
    .subtract(sdf.box(0.06, 0.3, 0.2).move(0, 0.7, 0.14), 0.01);
  const collar = sdf.torus(0.095, 0.03).rotate(-12, 0, 0).move(0, 1.4, -0.005);
  const coat = torso.union(skirt, 0.06).union(collar, 0.02)
    .union(sdf.box(0.07, 0.03, 0.03, { radius: 0.01 }).move(0.11, 1.0, 0.13), sdf.box(0.07, 0.03, 0.03, { radius: 0.01 }).move(-0.11, 1.0, 0.13), 0.01);
  const belt = sdf.torus(0.168, 0.02).move(0, 0.98, 0).intersect(sdf.ellipsoid(0.2, 0.05, 0.16).move(0, 0.98, 0));

  const head = sdf.ellipsoid(0.112, 0.125, 0.112).move(0, 1.585, 0.0)
    .union(sdf.ellipsoid(0.065, 0.05, 0.05).move(0, 1.515, 0.05), 0.05)
    .union(sdf.ellipsoid(0.024, 0.022, 0.026).move(0, 1.585, 0.115), 0.015)
    .union(sdf.ellipsoid(0.018, 0.03, 0.014).move(0.11, 1.585, -0.005), sdf.ellipsoid(0.018, 0.03, 0.014).move(-0.11, 1.585, -0.005), 0.01)
    .union(sdf.roundCone([0, 1.44, -0.01], [0, 1.5, 0], 0.05, 0.055), 0.03);
  const beard = sdf.ellipsoid(0.1, 0.07, 0.085).move(0, 1.5, 0.035)
    .intersect(sdf.plane([0, 0, -1], -0.02))
    .displace({ amount: 0.006, frequency: 40, octaves: 2, seed });
  const eyes = sdf.ellipsoid(0.016, 0.02, 0.01).move(0.04, 1.61, 0.103).union(sdf.ellipsoid(0.016, 0.02, 0.01).move(-0.04, 1.61, 0.103));
  const buttons = sdf.sphere(0.014).move(0, 1.25, 0.135).union(sdf.sphere(0.014).move(0, 1.12, 0.14), sdf.sphere(0.014).move(0, 0.89, 0.12));

  const crown = sdf.ellipsoid(0.125, 0.095, 0.13).move(0, 1.665, -0.01).intersect(sdf.plane([0, -1, 0], -1.64));
  const brim = sdf.cone(0.205, 0.125, 0.04).subtract(sdf.cone(0.19, 0.11, 0.04).move(0, -0.012, 0)).move(0, 1.64, -0.035);
  const hat = crown.union(brim, 0.03).union(sdf.torus(0.13, 0.012).move(0, 1.655, -0.005), 0.005);

  const scarf = sdf.torus(0.083, 0.034).move(0, 1.425, 0.0)
    .union(sdf.roundCone([0.05, 1.41, -0.07], [0.1, 1.2, -0.15], 0.035, 0.03).union(sdf.roundCone([0.06, 1.4, -0.06], [0.03, 1.22, -0.13], 0.032, 0.028), 0.01), 0.02)
    .displace({ amount: 0.004, frequency: 30, octaves: 2, seed: seed + 1 });

  const lh = lanternHand;
  const lIron = new kit.Mesh();
  lIron.merge(kit.cylinder(0.065, 0.025, { segments: 10 }).translate(lh[0], lh[1] - 0.11, lh[2]));
  lIron.merge(kit.cylinder(0.065, 0.02, { segments: 10 }).translate(lh[0], lh[1] + 0.07, lh[2]));
  lIron.merge(kit.cone(0.06, 0.05, { segments: 10 }).translate(lh[0], lh[1] + 0.09, lh[2]));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    lIron.merge(kit.cylinder(0.006, 0.17, { segments: 4 }).translate(lh[0] + Math.cos(a) * 0.058, lh[1] - 0.09, lh[2] + Math.sin(a) * 0.058));
  }
  lIron.merge(kit.torus(0.05, 0.006, { segments: 14 }).rotate(90, 0, 0).translate(lh[0], lh[1] + 0.15, lh[2]));
  const lGlass = kit.cylinder(0.05, 0.16, { segments: 10 }).translate(lh[0], lh[1] - 0.087, lh[2]);

  const v = 0.009;
  const m = (shape, voxel = v) => kit.sdf.mesh(shape, { voxel });
  const [coatM, beltM, headM, beardM, eyesM, buttonsM, hatM, scarfM, ...limbM] = await Promise.all([
    m(coat), m(belt, 0.006), m(head, 0.006), m(beard, 0.006), m(eyes, 0.004), m(buttons, 0.004), m(hat, 0.006), m(scarf, 0.007),
    ...[L, R].flatMap((x) => [m(x.sleeveUp), m(x.sleeveLow), m(x.hand, 0.005), m(x.thigh), m(x.shin), m(x.boot, 0.007)]),
  ]);
  const bind = (mesh, j) => kit.bindJoint(mesh, skel, j);
  const sideMeshes = (o, sfx) => {
    const [sleeveUp, sleeveLow, hand, thigh, shin, boot] = limbM.slice(o, o + 6);
    return {
      sleeves: [bind(sleeveUp, 'arm' + sfx), bind(sleeveLow, 'forearm' + sfx)],
      hand: bind(hand, 'hand' + sfx), trousers: [bind(thigh, 'thigh' + sfx), bind(shin, 'shin' + sfx)], boot: bind(boot, 'foot' + sfx),
    };
  };
  const A = sideMeshes(0, '.L'), B = sideMeshes(6, '.R');

  const gear = (name, params) => kit.tex(name, params, { module: GEAR, seed });
  const coatMat = { name: 'castaway oilskin', texture: gear('oilskin', { color: '#b07a22', crease: '#6e4716', wear: '#c9994a' }), triplanar: true, scale: 0.5 };
  return {
    skeleton: skel,
    parts: [
      { name: 'coat', mesh: kit.Mesh.merge(bind(coatM, 'spine'), ...A.sleeves, ...B.sleeves), material: coatMat },
      { name: 'hat', mesh: bind(hatM, 'head'), material: { name: 'castaway sou\'wester', texture: gear('oilskin', { color: '#9c6a1e', crease: '#5e3c12', wear: '#b88a40', creases: 0.4 }), triplanar: true, scale: 0.35 } },
      { name: 'scarf', mesh: bind(scarfM, 'neck'), material: { name: 'castaway scarf', texture: gear('wool'), triplanar: true, scale: 0.2 } },
      { name: 'trousers', mesh: kit.Mesh.merge(...A.trousers, ...B.trousers), material: { name: 'castaway trousers', texture: gear('canvas', { color: '#4a5560', dark: '#323a42', fade: '#66707a', patches: 1 }), triplanar: true, scale: 0.4 } },
      { name: 'boots and belt', mesh: kit.Mesh.merge(A.boot, B.boot, bind(beltM, 'hips')), material: { name: 'castaway leather', texture: gear('leather'), triplanar: true, scale: 0.3 } },
      { name: 'skin', mesh: kit.Mesh.merge(bind(headM, 'head'), A.hand, B.hand), material: { name: 'castaway skin', texture: gear('skin'), triplanar: true, scale: 0.3 } },
      { name: 'beard', mesh: bind(beardM, 'head'), material: { name: 'castaway beard', texture: gear('wool', { color: '#6b4a32', dark: '#45301f', light: '#8d6a4a', rows: 60 }), triplanar: true, scale: 0.15 } },
      { name: 'eyes and buttons', mesh: kit.Mesh.merge(bind(eyesM, 'head'), bind(buttonsM, 'spine')), material: { name: 'castaway dark', texture: gear('leather', { color: '#221a16', scuff: '#3a2f28', dark: '#120d0b' }), roughness: 0.4, triplanar: true, scale: 0.1 } },
      { name: 'hand lantern', mesh: bind(lIron, 'hand.L'), material: { name: 'hand lantern iron', texture: kit.tex('ironwork', { rustAmount: 0.35 }, { module: ISLAND, seed }), scale: 0.3 } },
      { name: 'hand lantern glass', mesh: bind(lGlass, 'hand.L'), material: { name: 'hand lantern flame', texture: kit.tex('glass', { sootAmount: 0.2 }, { module: ISLAND, seed }), emissive: '#ffb35c', emissiveStrength: 3, castShadow: false } },
    ],
    collider: { type: 'cylinder', radius: 0.3, height: 1.7, walkable: false, name: 'castaway' },
  };
}
