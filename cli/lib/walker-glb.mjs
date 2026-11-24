// Test model for skeletal animation (written by cli/make-test-media.mjs into games/sandbox/media/walker.glb): a simple
// humanoid built with the engine's mesh kit and skinned with its automatic weights, as a glTF skin under an "Armature"
// node (thighs with a 180-degree rest rotation, as many exporters write legs; the skinned mesh's node has a transform
// that the spec says to ignore), two materials, and three clips: "walk" (1 s cycle with 1.4 m of root travel), "idle"
// (breathing, 2 s) and "wave" (right arm, for an upper-body layer). Sampled at 30 keys per second, LINEAR.
import * as kit from '../../tools/mesh/index.js';
import { Skeleton } from '../../engine/animation/skeleton.js';
import { m4, quat, DEG } from '../../engine/core/math.js';

const qx = (deg) => quat.axisAngle([1, 0, 0], deg * DEG), qz = (deg) => quat.axisAngle([0, 0, 1], deg * DEG), qy = (deg) => quat.axisAngle([0, 1, 0], deg * DEG);
const qm = (...q) => q.reduce((a, b) => quat.mul(a, b));
const THIGH_REST = qz(180);

// joints: name, parent, local translation, rest rotation (the glTF hierarchy); model positions follow
export const JOINTS = [
  ['hips', null, [0, 0.95, 0]], ['spine', 'hips', [0, 0.12, 0]], ['chest', 'spine', [0, 0.2, 0]],
  ['neck', 'chest', [0, 0.22, 0]], ['head', 'neck', [0, 0.1, 0]],
  ['upperarm.L', 'chest', [0.2, 0.16, 0]], ['forearm.L', 'upperarm.L', [0, -0.28, 0]], ['hand.L', 'forearm.L', [0, -0.25, 0]],
  ['upperarm.R', 'chest', [-0.2, 0.16, 0]], ['forearm.R', 'upperarm.R', [0, -0.28, 0]], ['hand.R', 'forearm.R', [0, -0.25, 0]],
  ['thigh.L', 'hips', [0.1, -0.05, 0], THIGH_REST], ['shin.L', 'thigh.L', [0, 0.45, 0]], ['foot.L', 'shin.L', [0, 0.4, 0]],
  ['thigh.R', 'hips', [-0.1, -0.05, 0], THIGH_REST], ['shin.R', 'thigh.R', [0, 0.45, 0]], ['foot.R', 'shin.R', [0, 0.4, 0]],
];

export function buildWalker(Gltf) {
  // the code skeleton (same joints, model space) only drives the automatic weights; the file gets its own hierarchy
  const skel = new Skeleton(JOINTS.map(([name, parent, t, r]) => ({ name, parent: parent ? JOINTS.findIndex((j) => j[0] === parent) : -1, t, r: r || [0, 0, 0, 1],
    tail: name.startsWith('foot') ? null : name === 'head' ? null : undefined })));
  const P = (n) => skel.restPosition(n);
  const limb = (a, b, r0, r1, seg = 6) => { // tapered capsule from joint a to joint b
    const A = Array.isArray(a) ? a : P(a), B = Array.isArray(b) ? b : P(b), d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L = Math.hypot(...d);
    const m = kit.cylinder(r0, L, { radiusTop: r1, segments: 14, heightSegments: seg, caps: false });
    const n = d.map((x) => x / L), ax = [n[2], 0, -n[0]], al = Math.hypot(...ax), ang = Math.acos(Math.max(-1, Math.min(1, n[1])));
    const q = al > 1e-6 ? quat.axisAngle(ax.map((x) => x / al), ang) : n[1] < 0 ? qz(180) : [0, 0, 0, 1];
    return m.transform(m4.trs(A, q, 1));
  };
  const ball = (p, r, s = [1, 1, 1]) => kit.sphere(r, { widthSegments: 16, heightSegments: 12 }).scale(...s).translate(...p);
  const skin = kit.Mesh.merge(
    ball([0, 1.7, 0.01], 0.12, [0.9, 1.1, 1]), limb('neck', [0, 1.62, 0], 0.05, 0.05, 3),
    limb([0, 0.9, 0], [0, 1.47, 0], 0.15, 0.17, 10), ball([0, 1.42, 0], 0.17, [1.25, 0.6, 0.75]),
    ball(P('upperarm.L'), 0.065), limb('upperarm.L', 'forearm.L', 0.055, 0.045), ball(P('forearm.L'), 0.045), limb('forearm.L', 'hand.L', 0.045, 0.035), ball([0.2, 0.86, 0], 0.05, [0.7, 1.3, 1]),
    ball(P('upperarm.R'), 0.065), limb('upperarm.R', 'forearm.R', 0.055, 0.045), ball(P('forearm.R'), 0.045), limb('forearm.R', 'hand.R', 0.045, 0.035), ball([-0.2, 0.86, 0], 0.05, [0.7, 1.3, 1]),
    ball([0.035, 1.72, 0.105], 0.018), ball([-0.035, 1.72, 0.105], 0.018), // eyes: show which way the head faces
  );
  const legs = kit.Mesh.merge(
    ball([0, 0.92, 0], 0.16, [1.1, 0.7, 0.8]),
    limb('thigh.L', 'shin.L', 0.085, 0.06), ball(P('shin.L'), 0.06), limb('shin.L', 'foot.L', 0.06, 0.045), kit.box(0.1, 0.07, 0.24).translate(0.1, 0.015, 0.05),
    limb('thigh.R', 'shin.R', 0.085, 0.06), ball(P('shin.R'), 0.06), limb('shin.R', 'foot.R', 0.06, 0.045), kit.box(0.1, 0.07, 0.24).translate(-0.1, 0.015, 0.05),
  );
  kit.autoWeights(skin, skel, { blend: 0.07, exclude: ['thigh.L', 'thigh.R'] });
  kit.autoWeights(legs, skel, { blend: 0.07, only: ['hips', 'spine', 'thigh.L', 'shin.L', 'foot.L', 'thigh.R', 'shin.R', 'foot.R'] });

  const g = new Gltf();
  const mSkin = g.material({ name: 'walker skin', pbrMetallicRoughness: { baseColorFactor: [0.75, 0.48, 0.33, 1], metallicFactor: 0, roughnessFactor: 0.55 } });
  const mCloth = g.material({ name: 'walker cloth', pbrMetallicRoughness: { baseColorFactor: [0.12, 0.2, 0.42, 1], metallicFactor: 0, roughnessFactor: 0.85 } });
  const prim = (mesh, mat) => {
    const d = mesh.toData(), n = d.vertices.length / d.stride, pos = [], nrm = [], uv = [], jn = [], wt = [];
    const jo = 12 + (d.attributes.includes('tangent') ? 4 : 0) + (d.attributes.includes('uv2') ? 2 : 0);
    for (let i = 0; i < n; i++) {
      const o = i * d.stride; pos.push(d.vertices[o], d.vertices[o + 1], d.vertices[o + 2]); nrm.push(d.vertices[o + 3], d.vertices[o + 4], d.vertices[o + 5]); uv.push(d.vertices[o + 6], d.vertices[o + 7]);
      for (let k = 0; k < 4; k++) { jn.push(d.vertices[o + jo + k]); wt.push(d.vertices[o + jo + 4 + k]); }
    }
    return g.prim({ pos, nrm, uv, idx: Array.from(d.indices) }, mat, { JOINTS_0: g.accessor(Uint8Array.from(jn), 'VEC4'), WEIGHTS_0: g.accessor(new Float32Array(wt), 'VEC4') });
  };
  // nodes: the armature, the joint hierarchy in the code skeleton's order (skin joint k = skeleton joint k), the mesh
  const nArm = g.node({ name: 'Armature' }, true), first = g.json.nodes.length;
  skel.names.forEach((name) => { const j = JOINTS.find((x) => x[0] === name); g.node({ name, translation: j[2], ...(j[3] ? { rotation: j[3] } : {}) }); });
  skel.names.forEach((name, k) => { const p = skel.parents[k]; const parent = p >= 0 ? first + p : nArm; (g.json.nodes[parent].children ||= []).push(first + k); });
  const ibm = new Float32Array(skel.count * 16);
  const world = (k) => { const j = JOINTS.find((x) => x[0] === skel.names[k]), local = m4.trs(j[2], j[3] || [0, 0, 0, 1], 1), p = skel.parents[k]; return p >= 0 ? m4.mul(world(p), local) : local; };
  for (let k = 0; k < skel.count; k++) ibm.set(m4.invert(world(k)), k * 16);
  g.json.skins = [{ name: 'walker', joints: skel.names.map((_, k) => first + k), inverseBindMatrices: g.accessor(ibm, 'MAT4'), skeleton: first }];
  g.node({ name: 'walker body', mesh: g.mesh('walker', [prim(skin, mSkin), prim(legs, mCloth)]), skin: 0, translation: [5, 0, 0] }, true); // ignored for skinned meshes (glTF spec)

  // clips, sampled at 30 keys per second
  const node = (name) => first + skel.names.indexOf(name);
  const clip = (name, duration, tracks) => {
    const n = Math.round(duration * 30), times = new Float32Array(n + 1).map((_, i) => (i / n) * duration), samplers = [], channels = [];
    const input = g.accessor(times, 'SCALAR', { minmax: true });
    for (const [joint, path, fn] of tracks) {
      const vals = []; for (const t of times) vals.push(...fn(t / duration));
      samplers.push({ input, output: g.accessor(new Float32Array(vals), path === 'rotation' ? 'VEC4' : 'VEC3', { minmax: false }), interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: node(joint), path } });
    }
    return { name, samplers, channels };
  };
  const S = (u, ph = 0) => Math.sin(2 * Math.PI * (u + ph)), C = (u, ph = 0) => Math.cos(2 * Math.PI * (u + ph));
  // legs by two-bone IK from foot paths: each foot is planted for half the cycle (still in model space while the hips
  // travel 1.4 m per cycle) and swings to the next plant 1.4 m ahead, lifted; thigh, knee and ankle angles follow
  const L1 = 0.45, L2 = 0.4, hipY = (u) => 0.875 - 0.015 * Math.cos(4 * Math.PI * u) - 0.05; // hips highest at mid-stance
  const footPath = (u) => { // left foot, model space (z forward, y up): planted at z 0.35 for u in [0, 0.5)
    u = ((u % 1) + 1) % 1;
    if (u < 0.5) return [0.35, 0.05];
    const s = (u - 0.5) / 0.5, e = s - Math.sin(2 * Math.PI * s) / (2 * Math.PI);
    return [0.35 + 1.4 * e, 0.05 + 0.12 * Math.sin(Math.PI * s) ** 1.5];
  };
  const legAngles = (u, ph) => { // [thigh, knee bend, ankle] in degrees; the right leg runs half a cycle (and half a stride) apart
    const v = u + ph, k = Math.floor(v), [z0, fy] = footPath(v - k), fz = 1.4 * k + z0 - 1.4 * ph;
    const dz = fz - 1.4 * u, dy = fy - hipY(u);
    const d = Math.min(Math.hypot(dz, dy), (L1 + L2) * 0.9999), alpha = Math.atan2(dz, -dy);
    const beta = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
    const bend = Math.PI - Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2))));
    const thigh = alpha + beta;
    return [thigh, bend, -(thigh - bend)].map((x) => x * 180 / Math.PI);
  };
  const legTracks = (side, ph) => [
    [`thigh.${side}`, 'rotation', (u) => qm(THIGH_REST, qx(legAngles(u, ph)[0]))],
    [`shin.${side}`, 'rotation', (u) => qx(-legAngles(u, ph)[1])],
    [`foot.${side}`, 'rotation', (u) => qx(legAngles(u, ph)[2])],
  ];
  g.json.animations = [
    clip('walk', 1, [
      ['hips', 'translation', (u) => [0.02 * S(u), 0.875 - 0.015 * Math.cos(4 * Math.PI * u), 1.4 * u]],
      ['spine', 'rotation', (u) => qm(qy(-6 * S(u)), qx(4))],
      ...legTracks('L', 0), ...legTracks('R', 0.5),
      ['upperarm.L', 'rotation', (u) => qm(qz(6), qx(-20 * S(u, 0.25)))], ['forearm.L', 'rotation', (u) => qx(-18 - 8 * S(u, 0.25))],
      ['upperarm.R', 'rotation', (u) => qm(qz(-6), qx(-20 * S(u, 0.75)))], ['forearm.R', 'rotation', (u) => qx(-18 - 8 * S(u, 0.75))],
    ]),
    clip('idle', 2, [
      ['chest', 'rotation', (u) => qx(-2 * S(u))], ['head', 'rotation', (u) => qm(qy(8 * S(u, 0.2)), qx(3 * S(u)))],
      ['upperarm.L', 'rotation', (u) => qz(5 + 1.5 * S(u))], ['upperarm.R', 'rotation', (u) => qz(-5 - 1.5 * S(u))],
      ['hips', 'translation', (u) => [0, 0.95 - 0.006 * (1 - C(u)), 0]],
    ]),
    clip('wave', 1.2, [
      ['upperarm.R', 'rotation', () => qm(qz(-150), qx(-10))], ['forearm.R', 'rotation', (u) => qz(-20 + 28 * S(u))], ['hand.R', 'rotation', (u) => qz(10 * S(u, 0.15))],
    ]),
  ];
  return g.glb();
}
