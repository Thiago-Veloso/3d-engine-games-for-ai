import { mocapClip, mocapData, mocapSample } from './mocap/library.js';

const RAD = Math.PI / 180;

export const LOCO = {
  gaits: [['walk', 0.72], ['brisk', 1.9], ['jog', 3.3]],
  go: 0.12,
  halt: 0.22,
  startUntil: 0.55,
  stopFade: 0.35,
  inertialize: 0.3,
  turnAt: 22,
  turnRate: 1.15,
  pathTurn: 55,
  pathTurnRate: 1.7,
  pathWait: 1.05,
  follow: 14,
  speedSmooth: 10,
  lean: 0.9,
  turnLean: 0.05,
};

export const SIT = { back: 0.04, pelvis: 0.085, settle: 0.45, rise: 1.6, hands: [0.02, 0.045, 0.035], handPole: [0.35, -0.2, 0.5], shuffle: 0.55 };

export const SPRINGS = {
  hair: { chains: [['hair.top'], ['hair.front'], ['hair.L'], ['hair.R']], frequency: 3.4, damping: 0.5, gravity: 0.6, limit: 12 },
  beard: { chains: [['beard.tip']], frequency: 3.8, damping: 0.55, gravity: 0.5, limit: 9 },
  scarf: { joints: ['scarf.1', 'scarf.2'], frequency: 1.9, damping: 0.38, gravity: 4, limit: 32, colliders: [{ joint: 'chest', radius: 0.17, offset: [0, 0.04, 0.02] }] },
  satchel: { chains: [['satchel']], frequency: 1.7, damping: 0.34, gravity: 3, limit: 26, colliders: [{ joint: 'thigh.L', radius: 0.085, offset: [0, -0.1, 0] }, { joint: 'hips', radius: 0.17, offset: [0, 0.02, 0] }] },
};

export const LEGS = [['thigh.L', 'shin.L', 'foot.L'], ['thigh.R', 'shin.R', 'foot.R']];

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const sat = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const t = sat(x); return t * t * (3 - 2 * t); };
const qY = (a) => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
const qAxis = (ax, deg) => { const a = deg * RAD * 0.5, s = Math.sin(a); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(a)]; };
const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]; };

export function playerClips() {
  const list = LOCO.gaits.map(([name, speed]) => mocapClip(name, { rate: speed / mocapData(name).speed }));
  for (const n of ['idle', 'start', 'start.m', 'stop', 'stop.m', 'turnL', 'turnR', 'sit', 'seated']) list.push(mocapClip(n));
  list.push(mocapClip('rise', { rate: SIT.rise }));
  return list;
}

export function animatePlayer(scene, id, { ctrl = null } = {}) {
  const anim = scene.skeleton(id), skel = anim.skeleton, world = scene.world;
  anim.lod = false;
  anim.addClips(...playerClips());
  anim.play('idle', { fade: 0 });
  anim.ground('ground', { legs: LEGS, pelvis: 'hips', maxDrop: 0.25, smooth: 0.06 });
  const lock = anim.footLock('feet', { legs: LEGS, release: 0.35 });
  for (const [name, g] of Object.entries(SPRINGS)) if ((g.joints || g.chains.flat()).every((j) => skel.index.has(j))) anim.spring(name, g);
  const hands = ['L', 'R'].map((s) => anim.ik(`knee.${s}`, { chain: [`upperarm.${s}`, `forearm.${s}`, `hand.${s}`], target: [0, 0, 0], pole: [0, 0, 0], weight: 0 }));
  const rootJ = skel.joint('root'), spineJ = skel.joint('spine'), chestJ = skel.joint('chest');
  const tr = () => world.get(id, 'transform');
  const st = {
    mode: 'idle', t: 0, pos: null, yaw: 0, vis: 0, speed: 0, rawSpeed: 0, accel: 0, yawRate: 0, lean: 0, roll: 0,
    turn: null, seat: null, sitW: 0, shift: [0, 0, 0], shiftGoal: [0, 0, 0], busy: false,
  };
  const go = (mode, clip, opts = {}) => { st.mode = mode; st.t = 0; if (clip) anim.play(clip, { inertialize: LOCO.inertialize, restart: true, ...opts }); };
  const moveBlend = () => { anim.params.speed = st.speed; anim.blend(LOCO.gaits, { param: 'speed', inertialize: LOCO.inertialize }); st.mode = 'move'; st.t = 0; };
  const leftPlanted = () => (anim.contact('foot.L') ?? 1) >= (anim.contact('foot.R') ?? 1);

  const startTurn = (to = null, rate = LOCO.turnRate) => {
    const need = wrap((to ?? st.yaw) - st.vis), clip = need > 0 ? 'turnL' : 'turnR', d = mocapData(clip);
    st.turn = { clip, from: st.vis, to, rate, total: Math.abs(d.yaw[d.yaw.length - 1]) * RAD, dur: d.duration };
    go('turn', clip, { speed: rate });
  };
  const pathTurn = () => {
    const wk = anim.motion?.walker;
    if (!wk || !wk.path || wk.path === st.lastPath) return;
    st.lastPath = wk.path;
    if (st.mode !== 'idle' && st.mode !== 'stop' && st.mode !== 'turn') return;
    const p = st.pos, next = wk.path.slice(wk.at || 0).find((q) => Math.hypot(q[0] - p[0], q[2] - p[2]) > 0.45);
    if (!next) return;
    const dir = Math.atan2(next[0] - p[0], next[2] - p[2]), need = Math.abs(wrap(dir - st.vis));
    if (need < LOCO.pathTurn * RAD) return;
    st.hold = true;
    startTurn(dir, LOCO.pathTurnRate);
    wk.wait = Math.max(wk.wait || 0, st.turn.dur / LOCO.pathTurnRate * LOCO.pathWait);
  };

  scene.system((w, dt) => {
    const t = tr(); if (!t || dt <= 0) return;
    const yaw = (t.rotation?.[1] || 0) * RAD, pos = t.position.slice();
    if (!st.pos || Math.hypot(pos[0] - st.pos[0], pos[2] - st.pos[2]) > 1.5) { st.pos = pos; st.yaw = st.vis = yaw; }
    const v = Math.hypot(pos[0] - st.pos[0], pos[2] - st.pos[2]) / dt, before = st.speed;
    st.rawSpeed = v;
    st.speed += (v - st.speed) * damp(LOCO.speedSmooth, dt);
    st.accel += ((st.speed - before) / dt - st.accel) * damp(6, dt);
    st.yawRate += (wrap(yaw - st.yaw) / dt - st.yawRate) * damp(8, dt);
    st.pos = pos; st.yaw = yaw; st.t += dt;
    anim.params.speed = st.speed;
    const busy = !!anim.motion?.busy && !st.seat;
    pathTurn();

    if (st.seat) {
      if (st.mode === 'sit' && st.t > mocapData('sit').duration - 0.05) go('seated', 'seated', { inertialize: 0.25 });
    } else if (st.mode === 'rise') {
      if (st.rawSpeed > LOCO.go) moveBlend();
      else if (st.t > mocapData('rise').duration / SIT.rise - 0.05) go('idle', 'idle', { inertialize: 0.4 });
    } else if (st.mode === 'idle' || st.mode === 'turn') {
      if (st.rawSpeed > LOCO.go && !busy && !(st.mode === 'turn' && st.turn?.to != null && st.rawSpeed < 0.5)) go('start', leftPlanted() ? 'start' : 'start.m');
      else if (st.mode === 'turn') {
        const T = st.turn, d = mocapData(T.clip), p = sat(Math.abs(mocapSample(T.clip, 'yaw', st.t * T.rate)) * RAD / T.total);
        st.vis = T.from + wrap((T.to ?? st.yaw) - T.from) * p;
        if (st.t * T.rate >= d.duration - 0.03) { st.turn = null; if (!st.hold && Math.abs(wrap(st.yaw - st.vis)) > LOCO.turnAt * RAD) startTurn(); else go('idle', 'idle', { inertialize: 0.45 }); }
      } else if (!st.hold && Math.abs(wrap(st.yaw - st.vis)) > LOCO.turnAt * RAD && !busy) startTurn();
    } else if (st.mode === 'start') {
      if (st.rawSpeed < LOCO.go * 0.5 && st.t > 0.2) go('idle', 'idle', { inertialize: 0.4 });
      else if (st.t > LOCO.startUntil || st.speed > 1.1) moveBlend();
    } else if (st.mode === 'move') {
      if (st.rawSpeed < LOCO.halt && st.accel <= 0.2) go('stop', leftPlanted() ? 'stop' : 'stop.m');
    } else if (st.mode === 'stop') {
      if (st.rawSpeed > LOCO.go * 2) moveBlend();
      else if (st.t > mocapData('stop').duration - 0.1) go('idle', 'idle', { inertialize: 0.5 });
    }
    if (st.hold && (Math.abs(wrap(st.yaw - st.vis)) < 0.2 || (st.mode !== 'turn' && st.t > 0.8))) st.hold = false;
    if (!st.hold && st.mode !== 'turn' && st.mode !== 'idle') st.vis += wrap(st.yaw - st.vis) * damp(LOCO.follow, dt);
    else if (st.mode === 'idle' && busy) st.vis += wrap(st.yaw - st.vis) * damp(LOCO.follow * 0.6, dt);

    const sitting = !!st.seat;
    st.sitW += ((sitting && st.mode !== 'sit' ? 1 : sitting ? sat(st.t / SIT.settle) : 0) - st.sitW) * damp(sitting ? 20 : 8, dt);
    const sh = st.shift, g = st.seat ? st.shiftGoal : [0, 0, 0], gliding = (st.mode === 'sit' || st.mode === 'rise') && st.t < SIT.shuffle;
    const k = gliding ? damp(5.5 / SIT.shuffle, dt) : st.seat ? 0 : damp(4, dt);
    for (const i of [0, 2]) sh[i] += (g[i] - sh[i]) * k;
    lock.weight = gliding ? 1 - smooth(st.t / 0.12) * (1 - smooth((st.t - SIT.shuffle + 0.12) / 0.12)) : 1;
    const target = st.mode === 'move' ? LOCO.lean * Math.max(-3, Math.min(4, st.accel)) : 0;
    st.lean += (target - st.lean) * damp(5, dt);
    st.roll += (Math.max(-8, Math.min(8, -st.yawRate / RAD * st.speed * LOCO.turnLean)) - st.roll) * damp(6, dt);
  }, 45);

  anim.onPose = (pose) => {
    const o = rootJ * 10, off = wrap(st.vis - st.yaw), q = qY(off);
    pose[o + 3] = q[0]; pose[o + 4] = q[1]; pose[o + 5] = q[2]; pose[o + 6] = q[3];
    const m = rotY(st.shift, -st.yaw);
    if (st.seatDrop) {
      const hj = skel.joint('hips') * 10 + 1, h = pose[hj], p = sat((st.standY - h) / Math.max(0.05, st.standY - st.sitY));
      pose[hj] += st.seatDrop * p;
      if (!st.seat && st.mode !== 'rise' && p < 0.02) st.seatDrop = 0;
    }
    pose[o] = m[0]; pose[o + 1] = m[1]; pose[o + 2] = m[2];
    const lean = st.lean + (anim.motion?.spineBias || 0);
    if (lean || st.roll) {
      const s = spineJ * 10, c = chestJ * 10;
      const a = qMul([pose[s + 3], pose[s + 4], pose[s + 5], pose[s + 6]], qMul(qAxis([1, 0, 0], lean * 0.5), qAxis([0, 0, 1], st.roll * 0.6)));
      const b = qMul([pose[c + 3], pose[c + 4], pose[c + 5], pose[c + 6]], qMul(qAxis([1, 0, 0], lean * 0.5), qAxis([0, 0, 1], st.roll * 0.4)));
      pose.set(a, s + 3); pose.set(b, c + 3);
    }
    if (st.sitW > 0.01) {
      const yaw = st.vis;
      for (const [i, s] of [[0, 'L'], [1, 'R']]) {
        const knee = anim.jointPosition(`shin.${s}`), side = s === 'L' ? 1 : -1, H = SIT.hands;
        if (!knee) continue;
        const d = rotY([side * H[0], H[1], H[2]], yaw), p = rotY([side * SIT.handPole[0], SIT.handPole[1], SIT.handPole[2]], yaw);
        hands[i].target = [knee[0] + d[0], knee[1] + d[1], knee[2] + d[2]];
        const sh = anim.jointPosition(`upperarm.${s}`);
        hands[i].pole = [sh[0] + p[0], sh[1] + p[1], sh[2] + p[2]];
        hands[i].weight = smooth(st.sitW) * (anim.motion?.gear?.held && s === 'R' ? 0 : 1);
      }
    } else for (const h of hands) h.weight = 0;
  };

  const sit = (seatTop) => {
    const t = tr(), d = mocapData('sit'), end = d.hips[d.hips.length - 1];
    const hipsEnd = rotY([end[0], 0, end[2]], st.yaw), back = rotY([0, 0, -SIT.back], st.yaw);
    st.shiftGoal = [seatTop[0] - t.position[0] + back[0] - hipsEnd[0], 0, seatTop[2] - t.position[2] + back[2] - hipsEnd[2]];
    st.standY = d.hips[0][1]; st.sitY = end[1];
    st.seatDrop = seatTop[1] - t.position[1] + SIT.pelvis - end[1];
    st.seat = seatTop; st.vis = st.yaw;
    go('sit', 'sit', { inertialize: 0.3 });
  };
  const stand = () => { if (!st.seat) return; st.seat = null; go('rise', 'rise', { inertialize: 0.2 }); };
  anim.motion = { state: st, sit, stand, get seated() { return !!st.seat || st.mode === 'rise'; }, carry: 0, busy: false };
  return anim.motion;
}
