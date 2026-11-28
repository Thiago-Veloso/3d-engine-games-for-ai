import { mocapClip, mocapData, mocapSample, mocapJoints } from './mocap/library.js';
import { PLAYER_JOINTS } from '../assets/player.js';
import { plantFeet } from './feet.js';
import { WALK, pace, jogging } from '../play/walk.js';

const RAD = Math.PI / 180;

export const LOCO = {
  gaits: [['walk', 0.72], ['brisk', 1.8], ['jog', 2.5]],
  jogFrom: 2.15,
  go: 0.12,
  still: 0.01,
  startToe: 0.6,
  halt: 0.22,
  startUntil: 0.55,
  stopFade: 0.35,
  inertialize: 0.3,
  startBlend: 0.3,
  turnAt: 22,
  taskTurnAt: 5,
  ready: 6,
  turnRate: 1.15,
  pathTurn: 55,
  pathTurnRate: 1.7,
  pathWait: 1.05,
  follow: 14,
  speedSmooth: 10,
  lean: 0.9,
  turnLean: 0.05,
  stops: {
    walk: { clips: ['stop', 'stop.m'], look: 1.4, land: 0.15, entry: [0, 0.7], blend: 0.45 },
    jog: { clips: ['stopRun', 'stopRun.m'], look: 2.6, land: 0.04, entry: [0, 0.3], blend: 0.3 },
  },
  stopSpeedCost: 1,
  stopReplan: 0.1,
  stopRate: [0.6, 1.8],
  stopCap: 0.12,
  stopAhead: 0.05,
  stopLift: 0,
  stopToe: 0.5,
  stopHips: 1,
  stopCalm: 0.08,
  stopMismatch: 3,
  stopRateCost: 0.4,
  stopToeFrom: 40,
  stopScaleCost: 0.5,
  stopStep: 0.01,
  stopAccept: 0.3,
  stopPhaseCost: 2,
  stopForce: 0.06,
  stopScale: [0.65, 1.5],
};

export const SIT = { back: -0.06, pelvis: 0.085, settle: 0.45, rise: 1.6, hands: [0.02, 0.045, 0.035], handPole: [0.35, -0.2, 0.5], shuffle: 0.55, ankle: 0.095, thighDown: 2, land: 0.28, legsOut: 0.25, knee: 0.04, standOff: 0.38 };

export const SPRINGS = {
  hair: { chains: [['hair.top'], ['hair.front'], ['hair.L'], ['hair.R']], frequency: 3.4, damping: 0.85, gravity: 0.6, limit: 24 },
  beard: { chains: [['beard.tip']], frequency: 3.8, damping: 0.85, gravity: 0.5, limit: 18 },
  scarf: { joints: ['scarf.1', 'scarf.2'], frequency: 2.2, damping: 0.75, gravity: 4, limit: 45, colliders: [{ joint: 'chest', radius: 0.17, offset: [0, 0.04, 0.02] }] },
  satchel: { chains: [['satchel']], frequency: 1.9, damping: 0.7, gravity: 3, limit: 32, colliders: [{ joint: 'thigh.L', radius: 0.085, offset: [0, -0.1, 0] }, { joint: 'hips', radius: 0.17, offset: [0, 0.02, 0] }] },
};

export const BREATH = { breaths: [[4.2, 1], [3.9, 0.75], [4.7, 1.15]], inhale: 0.38, exhale: 0.5, chest: -1.3, spine: -0.45, neck: 1.25, shoulder: 1.4, upperarm: -0.9, rate: 1.2 };

export const IDLE = { phases: 7, step: 3 };

export function breathClip() {
  const B = BREATH, keys = { chest: [], spine: [], neck: [], 'shoulder.L': [], 'shoulder.R': [], 'upperarm.L': [], 'upperarm.R': [] };
  const pose = (d) => ({ chest: [0, B.chest * d, 0], spine: [0, B.spine * d, 0], neck: [0, B.neck * d, 0], 'shoulder.L': [0, 0, B.shoulder * d], 'shoulder.R': [0, 0, -B.shoulder * d], 'upperarm.L': [0, 0, B.upperarm * d], 'upperarm.R': [0, 0, -B.upperarm * d] });
  let t = 0;
  const put = (at, d) => { const p = pose(d); for (const j of Object.keys(keys)) keys[j].push([+at.toFixed(4), p[j], 'inOut']); };
  for (const [T, depth] of B.breaths) { put(t, 0); put(t + T * B.inhale, depth); put(t + T * (B.inhale + B.exhale), 0); t += T; }
  put(t, 0);
  return { name: 'breathe', duration: t, loop: true, interpolation: 'linear', tracks: Object.fromEntries(Object.entries(keys).map(([j, k]) => [j, { rotation: k }])) };
}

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
  for (const n of ['idle', 'stop', 'stop.m', 'stopRun', 'stopRun.m', 'turnL', 'turnR', 'sit', 'seated']) list.push(mocapClip(n));
  list.push(mocapClip('rise', { rate: SIT.rise }));
  return list;
}

export function animatePlayer(scene, id, { ctrl = null } = {}) {
  const anim = scene.skeleton(id), skel = anim.skeleton, world = scene.world;
  anim.lod = false;
  anim.addClips(...playerClips());
  anim.play('idle', { fade: 0 });
  anim.play('idle', { inertialize: 1e-3, restart: true });
  anim.ground('ground', { legs: LEGS, pelvis: 'hips', maxDrop: 0.25, smooth: 0.06 });
  const lock = plantFeet(anim, { legs: LEGS, heightAt: (x, z, y) => floorAt(x, z, y) });
  anim.layer('breath', { additive: true, weight: 0 });
  anim.play(breathClip(), { layer: 'breath', fade: 0 });
  for (const [name, g] of Object.entries(SPRINGS)) if ((g.joints || g.chains.flat()).every((j) => skel.index.has(j))) anim.spring(name, g);
  const hands = ['L', 'R'].map((s) => anim.ik(`knee.${s}`, { chain: [`upperarm.${s}`, `forearm.${s}`, `hand.${s}`], target: [0, 0, 0], pole: [0, 0, 0], weight: 0 }));
  const seatLegs = LEGS.map(([a, b, c]) => anim.ik(`seat.${c.slice(-1)}`, { chain: [a, b, c], target: [0, 0, 0], pole: [0, 0, 0], weight: 0 }));
  const restLen = (x, y) => { const p = skel.restPosition(x), q = skel.restPosition(y); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
  const thighLen = restLen('thigh.L', 'shin.L'), shinLen = restLen('shin.L', 'foot.L');
  const floorAt = (x, z, y) => { const g = scene.engine.player?.groundAt?.(x, z, y); return Number.isFinite(g) && g > -1e8 ? g : 0; };
  const hangTarget = (i, yaw) => {
    const H = anim.jointPosition(LEGS[i][0]), f = [Math.sin(yaw), 0, Math.cos(yaw)], a = SIT.thighDown * RAD;
    const K = [H[0] + f[0] * thighLen * Math.cos(a), H[1] - thighLen * Math.sin(a), H[2] + f[2] * thighLen * Math.cos(a)];
    return { K, A: [K[0] + f[0] * SIT.knee, K[1] - shinLen * 0.985, K[2] + f[2] * SIT.knee] };
  };
  anim.goal('seatPlan', { type: 'seatPlan', weight: 1, solve(a) {
    const w = st.legsW;
    if (!(w > 0.001)) { for (const g of seatLegs) g.weight = 0; return; }
    if (!st.feetAt) st.feetAt = LEGS.map((l) => a.jointPosition(l[2]));
    const yaw = st.vis, f = [Math.sin(yaw), 0, Math.cos(yaw)], h = smooth(st.hangW);
    seatLegs.forEach((g, i) => {
      const P = [st.feetAt[i][0], (st.floor ?? 0) + SIT.ankle, st.feetAt[i][2]], { K, A } = hangTarget(i, yaw);
      g.target = [P[0] + (A[0] - P[0]) * h, P[1] + (A[1] - P[1]) * h, P[2] + (A[2] - P[2]) * h];
      g.pole = [K[0] + f[0] * 0.4, K[1], K[2] + f[2] * 0.4];
      g.weight = smooth(w);
    });
  } });
  { const order = Object.entries(anim.goals).filter(([n]) => n !== 'seatPlan'), at = order.findIndex(([n]) => n === 'seat.L'); order.splice(at, 0, ['seatPlan', anim.goals.seatPlan]); for (const k of Object.keys(anim.goals)) delete anim.goals[k]; for (const [k, g] of order) anim.goals[k] = g; }
  const rootJ = skel.joint('root'), spineJ = skel.joint('spine'), chestJ = skel.joint('chest');
  const tr = () => world.get(id, 'transform');
  const st = {
    mode: 'idle', t: 0, pos: null, yaw: 0, vis: 0, speed: 0, rawSpeed: 0, accel: 0, yawRate: 0, lean: 0, roll: 0,
    turn: null, seat: null, sitW: 0, drift: [0, 0, 0], legsW: 0, hangW: 0, dangle: false, feetAt: null, shift: [0, 0, 0], shiftGoal: [0, 0, 0], busy: false,
  };
  const idleTime = () => { st.idles = (st.idles || 0) + 1; return ((st.idles * IDLE.step) % IDLE.phases) / IDLE.phases * mocapData('idle').duration; };
  const go = (mode, clip, { late = 0, ...opts } = {}) => { if (mode !== 'turn') st.turn = null; st.mode = mode; st.t = Math.max(0, late); if (clip) anim.play(clip, { inertialize: LOCO.inertialize, restart: true, ...(clip === 'idle' ? { time: idleTime() + late } : {}), ...opts }); };
  const walkerSpeed = () => { const w = anim.motion?.walker; return w && Number.isFinite(w.vx) ? Math.hypot(w.vx, w.vz) : st.rawSpeed; };
  const moveBlend = (phase = null) => {
    anim.params.speed = walkerSpeed();
    st.cycle = anim.blend(LOCO.gaits, { param: 'speed', inertialize: LOCO.startBlend }); st.plan = null; st.planned = false;
    st.cycle.speed = 0;
    if (phase !== null) st.cycle.phase = phase;
    st.mode = 'move'; st.t = 0; st.turn = null;
  };
  const firstStep = () => {
    const name = LOCO.gaits[0][0], d = mocapData(name), G = mocapJoints(name, PLAYER_JOINTS), now = feetNow();
    const inC = (f, t) => (d.contacts[f] || []).some(([a, b]) => (a <= b ? t >= a && t <= b : t >= a || t <= b));
    const front = now[0][1] >= now[1][1] ? 0 : 1, feet = ['foot.L', 'foot.R'];
    let best = null;
    for (let j = 0; j < d.keys - 1; j++) {
      if (!inC(feet[front], d.times[j])) continue;
      const h = G[j].hips;
      let e = 0;
      feet.forEach((f, i) => { const p = G[j][f], q = d.quats[`toe.${f.slice(-1)}`][j]; e += Math.hypot(p[0] - h[0] - now[i][0], p[2] - h[2] - now[i][1]) * (i === front ? 2 : 1) + LOCO.startToe * 2 * Math.acos(Math.min(1, Math.abs(q[3]))); });
      if (!best || e < best.e) best = { e, phase: d.times[j] / d.duration };
    }
    return best ? best.phase : 0;
  };
  const feetNow = () => {
    const t = tr(), c = Math.cos(-st.vis), s2 = Math.sin(-st.vis);
    const h = anim.jointPosition('hips');
    return ['foot.L', 'foot.R'].map((n) => { const q = anim.jointPosition(n), x = q[0] - h[0], z = q[2] - h[2]; return [c * x + s2 * z, -s2 * x + c * z]; });
  };
  const plans = new Map();
  const stopPlans = (gait) => {
    if (plans.has(gait)) return plans.get(gait);
    const g = mocapData(gait), G = mocapJoints(gait, PLAYER_JOINTS), out = [];
    const inC = (d, f, t) => (d.contacts[f] || []).some(([a, b]) => (a <= b ? t >= a && t <= b : t >= a || t <= b));
    const G0 = LOCO.stops[gait];
    for (const name of G0.clips) {
      const d = mocapData(name), F = mocapJoints(name, PLAYER_JOINTS), total = stopTravel(name);
      for (let i = 0; i < d.keys && d.times[i] <= G0.entry[1]; i++) {
        if (d.times[i] < G0.entry[0] || Object.values(d.contacts).some((l) => l.some(([a]) => a > 0 && d.times[i] >= a - G0.land && d.times[i] <= a + G0.land))) continue;
        const hp = d.hips[i];
        let best = null;
        for (let j = 0; j < g.keys - 1; j++) {
          const gh = g.hips[j];
          let e = LOCO.stopHips * Math.hypot(hp[0] - gh[0], hp[1] - gh[1], hp[2] - gh[2]);
          for (const f of ['foot.L', 'foot.R']) {
            const a = F[i][f], b = G[j][f], w = inC(d, f, d.times[i]) === inC(g, f, g.times[j]) ? 1 : LOCO.stopMismatch;
            e += Math.hypot(a[0] - hp[0] - (b[0] - gh[0]), (a[1] - b[1]) * LOCO.stopLift, a[2] - hp[2] - (b[2] - gh[2])) * w;
            const toe = G[j][`toe.${f.slice(-1)}`], pitch = Math.atan2(b[1] - toe[1], Math.hypot(toe[0] - b[0], toe[2] - b[2]));
            e += LOCO.stopToe * Math.max(0, pitch - LOCO.stopToeFrom * RAD);
            const n = g.keys - 1, pa = G[(j + n - 1) % n], pb = G[(j + 1) % n], h0 = pa.hips, h1 = pb.hips;
            e += LOCO.stopCalm * Math.hypot(pb[f][0] - h1[0] - pa[f][0] + h0[0], pb[f][1] - pa[f][1], pb[f][2] - h1[2] - pa[f][2] + h0[2]) / (2 * g.duration / n);
          }
          if (!best || e < best.e) best = { e, name, t: d.times[i], phi: g.times[j] / g.duration, rem: total - Math.hypot(...d.travel[i]) };
        }
        out.push(best);
      }
    }
    plans.set(gait, out);
    return out;
  };
  const strideAt = (v) => {
    const G = LOCO.gaits, L = (n) => mocapData(n).speed * mocapData(n).duration;
    if (v <= G[0][1]) return L(G[0][0]);
    for (let i = 1; i < G.length; i++) if (v <= G[i][1]) { const u = (v - G[i - 1][1]) / (G[i][1] - G[i - 1][1]); return L(G[i - 1][0]) * (1 - u) + L(G[i][0]) * u; }
    return L(G[G.length - 1][0]);
  };
  const stopPlan = (left, now, gait) => {
    const step = LOCO.stopStep, table = stopPlans(gait), marks = [], run = gait === 'jog', vAt = (at) => pace({ long: run, went: Infinity }, at);
    let ph = now;
    for (let at = left; at > 0; at -= step) {
      const v = vAt(at), next = ph + step / strideAt(v);
      marks.push([at, ph, next]);
      ph = next;
    }
    let best = null;
    for (const P of table) for (const [at, a, b] of marks) {
      const k = Math.ceil(a - P.phi);
      if (P.phi + k > b) continue;
      const x = at - (P.phi + k - a) / (b - a) * step, scale = x / Math.max(1e-3, P.rem);
      if (scale < LOCO.stopScale[0] || scale > LOCO.stopScale[1]) continue;
      const cost = P.e + LOCO.stopScaleCost * Math.abs(Math.log(scale)) + (run ? LOCO.stopSpeedCost * Math.abs(scale * stopSpeed(P.name, P.t) - vAt(x)) : 0);
      if (!best || cost < best.cost) best = { name: P.name, t: P.t, at: x, scale, cost, left, gait };
    }
    return best;
  };
  const remaining = () => {
    const w = anim.motion?.walker, p = st.pos;
    if (!w?.path || w.wait > 0) return null;
    let left = 0, q = p;
    for (let i = Math.max(0, (w.at || 0)); i < w.path.length; i++) { left += Math.hypot(w.path[i][0] - q[0], w.path[i][2] - q[2]); q = w.path[i]; }
    return left;
  };
  const stopTravel = (name) => { const d = mocapData(name), e = d.travel[d.travel.length - 1]; return Math.hypot(e[0], e[1]); };
  const stopTime = (name, left) => {
    const d = mocapData(name), total = stopTravel(name), want = Math.max(0, total - left), tr2 = d.travel.map((v) => Math.hypot(v[0], v[1]));
    for (let i = 1; i < tr2.length; i++) if (tr2[i] >= want) { const u = (want - tr2[i - 1]) / Math.max(1e-6, tr2[i] - tr2[i - 1]); return d.times[i - 1] + (d.times[i] - d.times[i - 1]) * u; }
    return d.duration;
  };
  const stopSpeed = (name, t) => { const a = mocapSample(name, 'travel', Math.max(0, t - 0.05)), b = mocapSample(name, 'travel', t + 0.05); return Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1; };
  const stopCap = (left) => Math.max(LOCO.stopCap, st.stopScale * stopSpeed(st.stopClip, stopTime(st.stopClip, left / st.stopScale) + LOCO.stopAhead));
  const leftPlanted = () => (anim.contact('foot.L') ?? 1) >= (anim.contact('foot.R') ?? 1);

  const turnAt = () => (anim.motion?.walker?.task ? LOCO.taskTurnAt : LOCO.turnAt);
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
    const tk = st.taken || [0, 0, 0], v = Math.hypot(pos[0] - st.pos[0] - tk[0], pos[2] - st.pos[2] - tk[2]) / dt, before = st.speed;
    st.taken = null;
    st.rawSpeed = v;
    st.speed += (v - st.speed) * damp(LOCO.speedSmooth, dt);
    st.accel += ((st.speed - before) / dt - st.accel) * damp(6, dt);
    st.yawRate += (wrap(yaw - st.yaw) / dt - st.yawRate) * damp(8, dt);
    st.pos = pos; st.yaw = yaw; st.t += dt;
    anim.params.speed = st.mode === 'move' ? walkerSpeed() : st.speed;
    const busy = !!anim.motion?.busy && !st.seat;
    pathTurn();

    if (st.seat) {
      if (st.mode === 'sit' && st.t > mocapData('sit').duration - 0.05) go('seated', 'seated', { inertialize: 0.25 });
    } else if (st.mode === 'rise') {
      if (st.rawSpeed > LOCO.go) moveBlend();
      else if (st.t > mocapData('rise').duration / SIT.rise - 0.05) go('idle', 'idle', { inertialize: 0.4 });
    } else if (st.mode === 'idle' || st.mode === 'turn') {
      if (st.rawSpeed > LOCO.go && (remaining() !== null || st.rawSpeed > LOCO.go * 3) && !busy && !(st.mode === 'turn' && st.turn?.to != null && st.rawSpeed < 0.5)) st.pendingMove = firstStep();
      else if (st.mode === 'turn') {
        const T = st.turn, d = mocapData(T.clip), ct = Math.min(d.duration, st.t * T.rate), p = sat(Math.abs(mocapSample(T.clip, 'yaw', ct)) * RAD / T.total), turned = wrap((T.to ?? st.yaw) - T.from);
        st.vis = T.from + turned * p;
        const tv = mocapSample(T.clip, 'travel', ct), k = Math.min(1.5, Math.abs(turned) / T.total), prev = T.travel || [0, 0], dl = rotY([(tv[0] - prev[0]) * k, 0, (tv[1] - prev[1]) * k], T.from);
        T.travel = tv; st.drift[0] += dl[0]; st.drift[2] += dl[2];
        if (st.t * T.rate >= d.duration - 0.03) { st.turn = null; if (!st.hold && Math.abs(wrap(st.yaw - st.vis)) > turnAt() * RAD) startTurn(); else go('idle', 'idle', { inertialize: 0.45 }); }
      } else if (!st.hold && Math.abs(wrap(st.yaw - st.vis)) > turnAt() * RAD && !busy) startTurn();
    } else if (st.mode === 'move') {
      const left = remaining();
      if (st.cycle) { st.cycle.speed = 0; st.cycle.phase = (((st.cycle.phase + st.rawSpeed * dt / strideAt(st.rawSpeed)) % 1) + 1) % 1; }
      const ph = st.cycle ? st.cycle.phase : 0;
      const wk = anim.motion?.walker, gait = wk && jogging(wk) && st.rawSpeed > LOCO.jogFrom ? 'jog' : 'walk', look = LOCO.stops[gait].look;
      if (left === null || left > look || (st.plan && left > st.plan.left + LOCO.stopReplan)) { st.plan = null; st.planned = false; }
      else if (st.plan) st.plan.left = Math.min(st.plan.left, left);
      else if (st.t > 0.15 && !st.planned) { st.planned = true; const at = Math.max(left, Math.min(look, left + st.rawSpeed * dt)); st.plan = stopPlan(at, ((ph - (at - left) / strideAt(st.rawSpeed)) % 1 + 1) % 1, gait); }
      const P = st.plan, e = P && left - st.rawSpeed * dt * 0.5 <= P.at ? { ...P, t: Math.max(P.t, stopTime(P.name, left / P.scale)) } : null;
      if (e || (left !== null && left < LOCO.stopForce)) {
        const f = e || { name: leftPlanted() ? 'stop' : 'stop.m', t: stopTime(leftPlanted() ? 'stop' : 'stop.m', left), scale: 1 };
        st.pending = { ...f, left };
      } else if (left === null && st.rawSpeed < LOCO.halt) go('idle', 'idle', { inertialize: 0.4 });

    } else if (st.mode === 'stop') {
      const wk = anim.motion?.walker, left = remaining(), S = anim.layer('base').states.find((x) => x.clip?.name === st.stopClip && x.target > 0);
      if (left !== null && left > st.stopLeft + LOCO.stopReplan && st.rawSpeed > LOCO.go * 2) moveBlend();
      else if (S) {
        if (left !== null && left > 0.005) { S.speed = 0; S.time = Math.max(S.time, stopTime(st.stopClip, left / st.stopScale)); }
        else S.speed = 1;
        if (wk) wk.cap = stopCap;
        const end = mocapData(st.stopClip).duration - 0.1;
        if (S.time + (S.speed ? dt / 2 : 0) > end && st.pendingIdle == null) st.pendingIdle = Math.max(-dt, Math.min(dt, S.time - end));
      } else go('idle', 'idle', { inertialize: 0.5 });
    }
    if (st.mode !== 'stop' && anim.motion?.walker) anim.motion.walker.cap = null;
    if (st.hold && (Math.abs(wrap(st.yaw - st.vis)) < 0.2 || (st.mode !== 'turn' && st.t > 0.8))) st.hold = false;
    if (!st.hold && st.mode !== 'turn' && st.mode !== 'idle') st.vis += wrap(st.yaw - st.vis) * damp(LOCO.follow, dt);
    else if (st.mode === 'idle' && busy) st.vis += wrap(st.yaw - st.vis) * damp(LOCO.follow * 0.6, dt);

    const sitting = !!st.seat;
    st.sitW += ((sitting && st.mode !== 'sit' ? 1 : sitting ? sat(st.t / SIT.settle) : 0) - st.sitW) * damp(sitting ? 20 : 8, dt);
    const sh = st.shift, g = st.seat ? st.shiftGoal : [0, 0, 0], gliding = (st.mode === 'sit' || st.mode === 'rise') && st.t < SIT.shuffle;
    const k = gliding ? damp(5.5 / SIT.shuffle, dt) : st.seat ? 0 : damp(4, dt);
    for (const i of [0, 2]) sh[i] += (g[i] - sh[i]) * k;
    lock.weight = 1;
    const seatedish = !!st.seat || st.mode === 'rise';
    const legsGoal = seatedish && !(st.mode === 'rise' && st.t > mocapData('rise').duration / SIT.rise - SIT.legsOut) ? 1 : 0;
    st.legsW += (legsGoal - st.legsW) * (legsGoal ? 1 : damp(1 / SIT.legsOut * 3, dt));
    st.hangW = st.dangle ? (st.mode === 'seated' ? sat(st.hangW + dt / SIT.settle) : st.mode === 'rise' ? Math.max(0, 1 - st.t / (SIT.land / SIT.rise)) : 0) : 0;
    if (!seatedish) st.feetAt = null;
    if (st.mode !== 'move' && st.rawSpeed < LOCO.still) st.restAt = pos.slice();
    const breath = anim.layers.breath, calm = st.mode === 'idle' && !busy && !anim.motion?.gear?.busy && !anim.motion?.gear?.state?.held ? 1 : 0;
    breath.weight += (calm - breath.weight) * damp(BREATH.rate, dt);
    const target = st.mode === 'move' ? LOCO.lean * Math.max(-3, Math.min(4, st.accel)) : 0;
    st.lean += (target - st.lean) * damp(5, dt);
    st.roll += (Math.max(-8, Math.min(8, -st.yawRate / RAD * st.speed * LOCO.turnLean)) - st.roll) * damp(6, dt);
  }, 45);

  scene.system(() => {
    if (st.pendingIdle != null) { const late = st.pendingIdle; st.pendingIdle = null; if (st.mode === 'stop') go('idle', 'idle', { inertialize: 0.5, late }); }
    if (st.pendingMove != null) { const p = tr().position, r = st.restAt || p, ph = st.pendingMove + Math.hypot(p[0] - r[0], p[2] - r[2]) / strideAt(0); st.pendingMove = null; moveBlend(ph % 1); }
    const f = st.pending;
    if (!f) return;
    st.pending = null;
    go('stop', f.name, { speed: 0, time: f.t, inertialize: LOCO.stops[f.gait || 'walk'].blend }); st.stopClip = f.name; st.stopScale = f.scale; st.stopLeft = f.left; st.plan = null; if (anim.motion?.walker) anim.motion.walker.cap = stopCap;
  }, 55);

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

  const clipContacts = {};
  for (const n of ['seated', 'rise']) clipContacts[n] = JSON.parse(JSON.stringify(anim.clip(n).contacts || {}));
  const sit = (seatTop) => {
    const t = tr(), d = mocapData('sit'), end = d.hips[d.hips.length - 1];
    const hipsEnd = rotY([end[0], 0, end[2]], st.yaw), back = rotY([0, 0, -SIT.back], st.yaw);
    st.shiftGoal = [seatTop[0] - t.position[0] + back[0] - hipsEnd[0], 0, seatTop[2] - t.position[2] + back[2] - hipsEnd[2]];
    st.standY = d.hips[0][1]; st.sitY = end[1];
    st.seatDrop = seatTop[1] - t.position[1] + SIT.pelvis - end[1];
    const floor = floorAt(seatTop[0] + Math.sin(st.yaw) * 0.4, seatTop[2] + Math.cos(st.yaw) * 0.4, seatTop[1]);
    const hipJ = seatTop[1] + SIT.pelvis - (skel.restPosition('hips')[1] - skel.restPosition('thigh.L')[1]);
    st.dangle = hipJ - thighLen * Math.sin(SIT.thighDown * RAD) - shinLen * 0.985 > floor + SIT.ankle + 0.01;
    st.floor = floor;
    const dur = anim.clip('rise').duration;
    anim.clip('seated').contacts = st.dangle ? {} : clipContacts.seated;
    anim.clip('rise').contacts = st.dangle ? { 'foot.L': [[SIT.land, dur]], 'foot.R': [[SIT.land, dur]] } : clipContacts.rise;
    st.seat = seatTop; st.vis = st.yaw; st.feetAt = null;
    go('sit', 'sit', { inertialize: 0.3 });
  };
  const sitSpot = (seatTop, yaw) => [seatTop[0] + Math.sin(yaw) * SIT.standOff, seatTop[1], seatTop[2] + Math.cos(yaw) * SIT.standOff];
  const stand = () => { if (!st.seat) return; st.seat = null; go('rise', 'rise', { inertialize: 0.2 }); };
  const ready = (face) => st.mode === 'idle' && !st.turn && Math.abs(wrap(face - st.vis)) < LOCO.ready * RAD && Math.abs(wrap(face - st.yaw)) < LOCO.ready * RAD;
  const drift = () => { const d = st.drift.slice(); st.drift = [0, 0, 0]; st.taken = st.taken ? [st.taken[0] + d[0], 0, st.taken[2] + d[2]] : d; return d; };
  anim.motion = { state: st, sit, sitSpot, stand, ready, drift, get seated() { return !!st.seat || st.mode === 'rise'; }, carry: 0, busy: false };
  return anim.motion;
}
