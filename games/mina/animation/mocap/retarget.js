import { bvhFrame, qMul, qRot } from './bvh.js';

export const CMU_MAP = {
  hips: ['Hips', 'Spine'],
  spine: ['Spine', 'Spine1'],
  chest: ['Spine1', 'Neck1'],
  neck: ['Neck1', 'Head'],
  head: ['Head', null],
  'shoulder.L': ['LeftShoulder', 'LeftArm'],
  'upperarm.L': ['LeftArm', 'LeftForeArm'],
  'forearm.L': ['LeftForeArm', 'LeftHand'],
  'hand.L': ['LeftHand', 'LeftHandIndex1'],
  'thigh.L': ['LeftUpLeg', 'LeftLeg'],
  'shin.L': ['LeftLeg', 'LeftFoot'],
  'foot.L': ['LeftFoot', 'LeftToeBase'],
  'toe.L': ['LeftToeBase', null],
  'shoulder.R': ['RightShoulder', 'RightArm'],
  'upperarm.R': ['RightArm', 'RightForeArm'],
  'forearm.R': ['RightForeArm', 'RightHand'],
  'hand.R': ['RightHand', 'RightHandIndex1'],
  'thigh.R': ['RightUpLeg', 'RightLeg'],
  'shin.R': ['RightLeg', 'RightFoot'],
  'foot.R': ['RightFoot', 'RightToeBase'],
  'toe.R': ['RightToeBase', null],
};

export const TARGET_CHILD = {
  hips: 'spine', spine: 'chest', chest: 'neck', neck: 'head', head: null,
  'shoulder.L': 'upperarm.L', 'upperarm.L': 'forearm.L', 'forearm.L': 'hand.L', 'hand.L': null,
  'thigh.L': 'shin.L', 'shin.L': 'foot.L', 'foot.L': 'toe.L', 'toe.L': null,
  'shoulder.R': 'upperarm.R', 'upperarm.R': 'forearm.R', 'forearm.R': 'hand.R', 'hand.R': null,
  'thigh.R': 'shin.R', 'shin.R': 'foot.R', 'foot.R': 'toe.R', 'toe.R': null,
};

export const SOURCE_FLOOR_ANKLE = 1.57;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const qInv = (q) => [-q[0], -q[1], -q[2], q[3]];
export const qFromTo = (a, b) => {
  a = unit(a); b = unit(b);
  const d = dot(a, b);
  if (d < -0.99999) { const ax = unit(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0])); return [ax[0], ax[1], ax[2], 0]; }
  const c = cross(a, b), l = Math.hypot(c[0], c[1], c[2], 1 + d);
  return [c[0] / l, c[1] / l, c[2] / l, (1 + d) / l];
};
export const qY = (rad) => [0, Math.sin(rad / 2), 0, Math.cos(rad / 2)];
export const qSlerp = (a, b, t) => {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], c = b;
  if (d < 0) { d = -d; c = [-b[0], -b[1], -b[2], -b[3]]; }
  if (d > 0.9995) { const q = a.map((v, i) => v + (c[i] - v) * t), l = Math.hypot(...q); return q.map((v) => v / l); }
  const th = Math.acos(d), s = Math.sin(th), k0 = Math.sin((1 - t) * th) / s, k1 = Math.sin(t * th) / s;
  return a.map((v, i) => v * k0 + c[i] * k1);
};
export const headingOf = (q) => { const f = qRot(q, [0, 0, 1]); return Math.atan2(f[0], f[2]); };

export function targetRig(joints) {
  const byName = new Map(joints.map((j) => [j.name, j]));
  const order = joints.map((j) => j.name);
  const restDir = {};
  for (const name of Object.keys(CMU_MAP)) {
    const j = byName.get(name), c = TARGET_CHILD[name];
    restDir[name] = c ? sub(byName.get(c).at, j.at) : j.tail ? sub(j.tail, j.at) : sub(j.at, byName.get(j.parent).at);
  }
  const local = (name) => { const j = byName.get(name); return j.parent ? sub(j.at, byName.get(j.parent).at) : j.at.slice(); };
  const legLength = len(local('shin.L')) + len(local('foot.L'));
  const socket = scale(add(byName.get('thigh.L').at, byName.get('thigh.R').at), 0.5);
  return { joints, byName, order, restDir, local, legLength, socketFromHips: sub(socket, byName.get('hips').at), ankle: byName.get('foot.L').at[1] };
}

export function sourceRig(bvh) {
  const J = bvh.joints, world = [];
  for (let i = 0; i < J.length; i++) world.push(J[i].parent < 0 ? [0, 0, 0] : add(world[J[i].parent], J[i].offset));
  const at = (n) => world[bvh.index.get(n)];
  const restDir = {};
  for (const [t, [s, c]] of Object.entries(CMU_MAP)) {
    const j = J[bvh.index.get(s)];
    restDir[t] = c ? sub(at(c), at(s)) : j.end ? j.end.slice() : j.offset.slice();
    if (len(restDir[t]) < 1e-6) restDir[t] = j.offset.slice();
  }
  const legLength = len(J[bvh.index.get('LeftLeg')].offset) + len(J[bvh.index.get('LeftFoot')].offset);
  return { restDir, legLength };
}

export function retargetFrame(bvh, src, tgt, f, { heading = 0, origin = [0, 0, 0], k, stride = 1, drop = 0, ankles = null, pitch = null, elbow = 1, knees = null }) {
  const { world } = bvhFrame(bvh, f);
  const H = qY(-heading), Hp = (p) => qRot(H, sub(p, origin));
  const G = {};
  const W = (n) => world[bvh.index.get(n)];
  for (const name of tgt.order) {
    const m = CMU_MAP[name];
    if (m) {
      G[name] = qMul(qMul(H, W(m[0]).q), qFromTo(tgt.restDir[name], src.restDir[name]));
      if (m[1] && bvh.joints[bvh.index.get(m[1])].parent !== bvh.index.get(m[0])) G[name] = qMul(qFromTo(qRot(G[name], tgt.restDir[name]), qRot(H, sub(W(m[1]).p, W(m[0]).p))), G[name]);
    }
    else { const p = tgt.byName.get(name).parent; G[name] = p ? G[p] : [0, 0, 0, 1]; }
  }
  if (elbow !== 1) for (const s of ['L', 'R']) {
    const u = `upperarm.${s}`, f = `forearm.${s}`, h = `hand.${s}`, hand = qMul(qInv(G[f]), G[h]);
    G[f] = qMul(G[u], qSlerp([0, 0, 0, 1], qMul(qInv(G[u]), G[f]), elbow));
    G[h] = qMul(G[f], hand);
  }
  const S = (n) => Hp(W(n).p);
  const toT = (p) => [p[0] * k, tgt.ankle + (p[1] - SOURCE_FLOOR_ANKLE) * k, p[2] * k];
  const sock = toT(scale(add(S('LeftUpLeg'), S('RightUpLeg')), 0.5));
  sock[2] *= stride; sock[1] -= drop;
  const hips = sub(sock, qRot(G.hips, tgt.socketFromHips));
  const pos = {}, posOf = (name) => {
    if (pos[name]) return pos[name];
    const j = tgt.byName.get(name);
    if (name === 'hips') return (pos[name] = hips);
    if (!j.parent) return (pos[name] = [0, 0, 0]);
    return (pos[name] = add(posOf(j.parent), qRot(G[j.parent], tgt.local(name))));
  };
  for (const s of ['L', 'R']) {
    const side = s === 'L' ? 'Left' : 'Right';
    const Hh = posOf(`thigh.${s}`), K0 = posOf(`shin.${s}`), A0 = posOf(`foot.${s}`);
    const rel = scale(sub(S(`${side}Foot`), S(`${side}UpLeg`)), k), want = ankles?.[s] || add(Hh, [rel[0], rel[1], rel[2] * stride]);
    const l1 = len(tgt.local(`shin.${s}`)), l2 = len(tgt.local(`foot.${s}`));
    let d = sub(want, Hh), dist = len(d);
    const reach = (l1 + l2) * 0.9995;
    if (dist > reach) { d = scale(d, reach / dist); dist = reach; }
    const axis = unit(d), pole = knees != null ? qRot(G.hips, [(s === 'L' ? 1 : -1) * knees, 0, 1]) : add(scale(unit(sub(K0, Hh)), 0.3), qRot(G[`thigh.${s}`], [0, 0, 1])), side_ = unit(sub(pole, scale(axis, dot(pole, axis))));
    const a = (l1 * l1 + dist * dist - l2 * l2) / (2 * dist), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    const K = add(Hh, add(scale(axis, a), scale(side_, h))), A = add(Hh, d);
    const fix = pitch?.[s] || [0, 0, 0, 1], footG = qMul(G[`foot.${s}`], fix), toeG = qMul(G[`toe.${s}`], fix);
    G[`thigh.${s}`] = qMul(qFromTo(sub(K0, Hh), sub(K, Hh)), G[`thigh.${s}`]);
    const curShin = qRot(G[`shin.${s}`], tgt.local(`foot.${s}`));
    G[`shin.${s}`] = qMul(qFromTo(curShin, sub(A, K)), G[`shin.${s}`]);
    if (knees != null) {
      const front = qRot(footG, [0, 0, 1]);
      for (const [b, from, to] of [[`thigh.${s}`, Hh, K], [`shin.${s}`, K, A]]) {
        const ax = unit(sub(to, from)), z = qRot(G[b], [0, 0, 1]), zp = unit(sub(z, scale(ax, dot(z, ax)))), fp = unit(sub(front, scale(ax, dot(front, ax))));
        const ang = Math.atan2(dot(cross(zp, fp), ax), dot(zp, fp)), h = ang / 2;
        G[b] = qMul([ax[0] * Math.sin(h), ax[1] * Math.sin(h), ax[2] * Math.sin(h), Math.cos(h)], G[b]);
      }
    }
    G[`foot.${s}`] = footG; G[`toe.${s}`] = toeG;
    pos[`shin.${s}`] = K; pos[`foot.${s}`] = A; delete pos[`toe.${s}`];
  }
  const local = {};
  for (const name of tgt.order) {
    const p = tgt.byName.get(name).parent;
    local[name] = p ? qMul(qInv(G[p]), G[name]) : G[name];
  }
  return { local, global: G, hips, world: (name) => posOf(name), source: S };
}
