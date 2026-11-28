import { mocapClip, mocapData, mocapSample, mocapJoints } from './mocap/library.js';
import { PLAYER_JOINTS } from '../assets/player.js';
import { plantFeet } from './feet.js';
import { STOW, basisQuat } from './player-actions.js';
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

export const SIT = { front: 0.1, toe: 0.13, sword: [0.9, -0.42, -0.1], swordRate: 6, flesh: 0.1, knee: 1, heel: 0.09, gap: 0.03, stance: 0.1, probe: [0.01, 0.04, 0.08], armOut: 10, armRate: 3, enter: 0.3, settle: 0.4, rise: 0.3, idle: 0.45, clear: 0.12 };

const JOINT = Object.fromEntries(PLAYER_JOINTS.map((j) => [j.name, j.at]));
export const SIT_BODY = { pelvis: JOINT.hips[1] - JOINT['thigh.L'][1] + SIT.flesh, thigh: Math.hypot(...JOINT['shin.L'].map((v, i) => v - JOINT['thigh.L'][i])) };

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
  for (const n of ['idle', 'stop', 'stop.m', 'stopRun', 'stopRun.m', 'turnL', 'turnR', 'sit', 'seated', 'rise']) list.push(mocapClip(n));
  return list;
}

export function animatePlayer(scene, id, { ctrl = null } = {}) {
  const anim = scene.skeleton(id), skel = anim.skeleton, world = scene.world;
  anim.lod = false;
  anim.addClips(...playerClips());
  anim.play('idle', { fade: 0 });
  anim.play('idle', { inertialize: 1e-3, restart: true });
  anim.ground('ground', { legs: LEGS, pelvis: 'hips', maxDrop: 0.25, smooth: 0.06 });
  const seatLegs = LEGS.map(([a, b, c]) => ({ foot: c, knee: b, hip: a, ik: null }));
  anim.goal('seatFeet', { type: 'seatFeet', weight: 1, solve(a) {
    const e = (st.seat && st.seatE) || [0, 0, 0], lift = st.seat ? st.seatLift || 0 : 0, w = st.seat ? 1 : smooth(st.seatW || 0);
    for (const L of seatLegs) {
      L.ik.weight = w;
      if (!w) continue;
      const f = a.jointPosition(L.foot), k = a.jointPosition(L.knee), h = a.jointPosition(L.hip), m = [(h[0] + f[0]) / 2, (h[1] + f[1]) / 2, (h[2] + f[2]) / 2], b = [k[0] - m[0], k[1] - m[1], k[2] - m[2]], bl = Math.hypot(...b);
      const d = bl > 0.02 ? b.map((v) => (v / bl) * 0.3) : rotY([0, 0, 0.3], st.vis);
      const T = [f[0] - e[0], f[1] + lift, f[2] - e[2]], c = carry(L, T);
      L.ik.target = [T[0] + c[0], T[1], T[2] + c[2]];
      L.ik.pole = [k[0] + d[0], k[1] + d[1], k[2] + d[2]];
    }
  } });
  const SIT_SWING = Object.fromEntries(['foot.L', 'foot.R'].map((f) => {
    const C = mocapData('sit').contacts[f] || [], g = C[0] && C[0][0] > 1e-3 ? [0, C[0][0]] : C[1] ? [C[0][1], C[1][0]] : null;
    return [f, g];
  }));
  const carry = (L, T) => {
    const S = st.seat;
    if (!S || !S.feet) return [0, 0, 0];
    S.carry = S.carry || {};
    if (!S.carry[L.foot]) { const p = S.feet[L.foot]; S.carry[L.foot] = [p[0] - T[0], 0, p[2] - T[2]]; }
    const o = S.carry[L.foot], g = SIT_SWING[L.foot];
    const k = st.mode !== 'sit' ? 0 : !g ? 1 : 1 - smooth((st.t - g[0]) / Math.max(1e-3, g[1] - g[0]));
    return [o[0] * k, 0, o[2] * k];
  };
  LEGS.forEach(([a, b, c], i) => { seatLegs[i].ik = anim.ik(`seat.${c.slice(-1)}`, { chain: [a, b, c], target: [0, 0, 0], pole: [0, 0, 0], weight: 0 }); });
  const lock = plantFeet(anim, { legs: LEGS, heightAt: (x, z, y) => floorAt(x, z, y) });
  anim.layer('breath', { additive: true, weight: 0 });
  anim.play(breathClip(), { layer: 'breath', fade: 0 });
  for (const [name, g] of Object.entries(SPRINGS)) if ((g.joints || g.chains.flat()).every((j) => skel.index.has(j))) anim.spring(name, g);
  const floorAt = (x, z, y) => { const g = scene.engine.player?.groundAt?.(x, z, y); return Number.isFinite(g) && g > -1e8 ? g : 0; };
  const armJ = skel.joint('upperarm.L'), rootJ = skel.joint('root'), spineJ = skel.joint('spine'), chestJ = skel.joint('chest');
  const tr = () => world.get(id, 'transform');
  const st = {
    mode: 'idle', t: 0, pos: null, yaw: 0, vis: 0, speed: 0, rawSpeed: 0, accel: 0, yawRate: 0, lean: 0, roll: 0,
    turn: null, seat: null, drift: [0, 0, 0], held: null, up: false, settle: 0, busy: false,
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
      if (st.mode === 'sit' && st.t >= mocapData(st.seat.clip).duration - 1e-4) { if (st.up) go('rise', 'rise', { inertialize: SIT.rise }); else go('seated', 'seated', { inertialize: SIT.settle }); }
      else if (st.mode === 'seated' && st.up) go('rise', 'rise', { inertialize: SIT.rise });
      else if (st.mode === 'rise' && st.t >= mocapData('rise').duration - 1e-4) standUp(st.t - mocapData('rise').duration);
      if (st.mode === 'rise') riseRoot(pos);
    } else if (st.mode === 'idle' || st.mode === 'turn') {
      if (st.rawSpeed > LOCO.go && (remaining() !== null || st.rawSpeed > LOCO.go * 3) && !busy && !(st.mode === 'turn' && st.turn?.to != null && st.rawSpeed < 0.5)) st.pendingMove = firstStep();
      else if (st.mode === 'turn') {
        const T = st.turn, d = mocapData(T.clip), ct = Math.min(d.duration, st.t * T.rate), p = sat(Math.abs(mocapSample(T.clip, 'yaw', ct)) * RAD / T.total), turned = wrap((T.to ?? st.yaw) - T.from);
        st.vis = T.from + turned * p;
        const tv = mocapSample(T.clip, 'travel', ct), k = Math.min(1.5, Math.abs(turned) / T.total), prev = T.travel || [0, 0], dl = rotY([(tv[0] - prev[0]) * k, 0, (tv[1] - prev[1]) * k], T.from);
        T.travel = tv; st.drift[0] += dl[0]; st.drift[2] += dl[2];
        seatPull(pos);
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
    if (!st.hold && st.mode !== 'turn' && st.mode !== 'idle' && !st.seat && !(st.mode === 'stop' && anim.motion?.walker?.task?.seat)) st.vis += wrap(st.yaw - st.vis) * damp(LOCO.follow, dt);
    else if (st.mode === 'idle' && busy) st.vis += wrap(st.yaw - st.vis) * damp(LOCO.follow * 0.6, dt);

    lock.weight = 1;
    if (st.settle > 0) st.settle = Math.max(0, st.settle - dt);
    st.seatW = st.seat ? 1 : Math.max(0, (st.seatW || 0) - dt / SIT.idle);
    st.armW = (st.armW || 0) + ((st.seat && st.mode !== 'sit' ? 1 : 0) - (st.armW || 0)) * damp(SIT.armRate, dt);
    if (st.mode !== 'turn') st.pull = null;
    const gear = anim.motion?.gear, sw = (st.seat && st.mode !== 'rise') || (anim.motion?.walker?.task?.seat && !anim.motion.walker.path && st.mode !== 'move') ? 1 : 0;
    if (gear?.ids?.sword != null && (sw || st.swordW > 0)) {
      st.swordW = Math.max(0, Math.min(1, (st.swordW || 0) + (sw - (st.swordW || 0)) * damp(SIT.swordRate, dt)));
      if (st.swordW < 1e-3 && !sw) st.swordW = 0;
      const K = STOW.sword, u = smooth(st.swordW), down = K.down.map((v, i) => v + (SIT.sword[i] - v) * u);
      anim.attach(gear.ids.sword, K.joint, { position: K.position, rotation: basisQuat(down, K.face) });
    }
    if (st.held && !st.seat) {
      const c = st.held.center, far = Math.hypot(pos[0] - c[0], pos[2] - c[2]) > st.held.radius + SIT.clear + (anim.motion?.walker ? WALK.radius : 0), coming = anim.motion?.walker?.task?.seat?.entity === st.held.entity;
      if (st.held.used ? far : !coming) { for (const k of st.held.colliders) k.enabled = true; st.held = null; }
    }
    if (st.mode !== 'move' && st.rawSpeed < LOCO.still) st.restAt = pos.slice();
    const breath = anim.layers.breath, calm = (st.mode === 'idle' || st.mode === 'seated') && !busy && !anim.motion?.gear?.busy && !anim.motion?.gear?.state?.held ? 1 : 0;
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
    const o = rootJ * 10, off = wrap(st.vis - st.yaw) - ((st.seat ? st.mode === 'sit' : st.settle > 0) ? hipsTwist(pose) : 0), q = qY(off);
    pose[o + 3] = q[0]; pose[o + 4] = q[1]; pose[o + 5] = q[2]; pose[o + 6] = q[3];
    const m = st.seat ? seatRoot(pose, off) : st.settle > 0 ? settleRoot(pose, off) : [0, 0, 0];
    if (!st.seat && st.settle > 0 && st.hipsBefore) {
      if (!st.hipsFix) {
        const P = tr().position, h = rotY([pose[hipsJ], 0, pose[hipsJ + 2]], off), w = rotY([m[0] + h[0], 0, m[2] + h[2]], st.yaw);
        st.hipsFix = [st.hipsBefore[0] - P[0] - w[0], 0, st.hipsBefore[2] - P[2] - w[2]];
      }
      const k = smooth(st.settle / SIT.idle), f = rotY(st.hipsFix, -st.yaw);
      m[0] += f[0] * k; m[2] += f[2] * k;
    } else if (!st.settle) { st.hipsBefore = null; st.hipsFix = null; }
    pose[o] = m[0]; pose[o + 1] = m[1]; pose[o + 2] = m[2];
    if (st.armW > 1e-3) { const u = armJ * 10, q = qMul([pose[u + 3], pose[u + 4], pose[u + 5], pose[u + 6]], qAxis([0, 0, 1], SIT.armOut * smooth(st.armW))); pose.set(q, u + 3); }
    const lean = st.lean + (anim.motion?.spineBias || 0);
    if (lean || st.roll) {
      const s = spineJ * 10, c = chestJ * 10;
      const a = qMul([pose[s + 3], pose[s + 4], pose[s + 5], pose[s + 6]], qMul(qAxis([1, 0, 0], lean * 0.5), qAxis([0, 0, 1], st.roll * 0.6)));
      const b = qMul([pose[c + 3], pose[c + 4], pose[c + 5], pose[c + 6]], qMul(qAxis([1, 0, 0], lean * 0.5), qAxis([0, 0, 1], st.roll * 0.4)));
      pose.set(a, s + 3); pose.set(b, c + 3);
    }
  };

  const hipsJ = skel.joint('hips') * 10;
  const SEAT_CLIPS = {};
  for (const n of ['sit', 'seated', 'rise']) {
    const d = mocapData(n), H = d.hips, last = H[H.length - 1];
    const anchor = n.startsWith('sit') ? last : n === 'rise' ? H[0] : [0, 1, 2].map((c) => H.reduce((a, h) => a + h[c], 0) / H.length);
    SEAT_CLIPS[n] = { anchor, start: H[0], end: last, yaw0: d.yaw[0] * RAD, yaw1: d.yaw[d.yaw.length - 1] * RAD };
  }
  const progress = (from, to, h) => { const d = [to[0] - from[0], to[2] - from[2]], l = d[0] * d[0] + d[1] * d[1]; return l < 1e-8 ? 1 : sat(((h[0] - from[0]) * d[0] + (h[2] - from[2]) * d[1]) / l); };
  const rise = (from, to, y) => (Math.abs(to - from) < 1e-4 ? 1 : sat((y - from) / (to - from)));
  const clipHips = (name) => {
    const S = anim.layer('base').states.find((x) => x.clip?.name === name && x.target > 0), d = mocapData(name);
    if (!S) return null;
    const t = d.loop ? ((S.time % d.duration) + d.duration) % d.duration : S.time;
    return mocapSample(name, 'hips', t);
  };
  const yawOf = (q) => Math.atan2(2 * (q[0] * q[2] + q[3] * q[1]), 1 - 2 * (q[0] * q[0] + q[1] * q[1]));
  const hipsTwist = (pose) => {
    const name = st.seat ? (st.mode === 'sit' ? st.seat.clip : st.mode === 'rise' ? 'rise' : 'seated') : 'idle';
    const S = anim.layer('base').states.find((x) => x.clip?.name === name && x.target > 0), d = mocapData(name);
    if (!S) return 0;
    const t = d.loop ? ((S.time % d.duration) + d.duration) % d.duration : Math.min(d.duration, S.time), x = (t / d.duration) * (d.keys - 1), i = Math.min(d.keys - 2, Math.floor(x));
    const c = d.quats.hips[x - i < 0.5 ? i : i + 1], h = [pose[hipsJ + 3], pose[hipsJ + 4], pose[hipsJ + 5], pose[hipsJ + 6]];
    return wrap(yawOf(h) - yawOf(c));
  };
  const settleRoot = (pose, off) => {
    const c = clipHips('idle');
    if (!c || st.mode !== 'idle') { st.settle = 0; return [0, 0, 0]; }
    const d = rotY([pose[hipsJ] - c[0], 0, pose[hipsJ + 2] - c[2]], off);
    return [-d[0], 0, -d[2]];
  };
  const seatRoot = (pose, off) => {
    const S = st.seat, name = st.mode === 'sit' ? S.clip : st.mode === 'rise' ? 'rise' : 'seated', P = tr().position, C = SEAT_CLIPS[name], hp = [pose[hipsJ], pose[hipsJ + 1], pose[hipsJ + 2]], a = C.anchor;
    const h = clipHips(name) || hp;
    const rel = rotY([h[0] - a[0], 0, h[2] - a[2]], S.F), W = [S.A[0] + rel[0], 0, S.A[2] + rel[2]], dv = S.dv;
    let y = S.hipsY + h[1] - a[1];
    if (st.mode === 'sit') {
      const s = progress(C.start, C.anchor, h), v = rise(C.start[1], a[1], h[1]), E0 = S.entry;
      W[0] += (E0[0] + dv[0]) * (1 - s); W[2] += (E0[2] + dv[2]) * (1 - s);
      st.seatE = [E0[0] * (1 - s) - dv[0] * s, 0, E0[2] * (1 - s) - dv[2] * s];
      y = P[1] + hp[1] + (S.hipsY - P[1] - a[1]) * v;
    } else if (st.mode === 'rise') {
      const r = progress(C.anchor, C.end, h);
      W[0] += dv[0] * r; W[2] += dv[2] * r;
      st.seatE = [-dv[0] * (1 - r), 0, -dv[2] * (1 - r)];
      y = P[1] + h[1] + (S.hipsY - P[1] - a[1]) * rise(C.end[1], a[1], h[1]);
    } else st.seatE = [-dv[0], 0, -dv[2]];
    st.seatLift = P[1] + hp[1] - y;
    const local = rotY([W[0] - P[0], 0, W[2] - P[2]], -st.yaw), hr = rotY([hp[0], 0, hp[2]], off);
    return [local[0] - hr[0], y - P[1] - hp[1], local[2] - hr[2]];
  };
  const seatAt = (top, F) => { const f = rotY([0, 0, SIT.front], F); return [top[0] + f[0], top[1], top[2] + f[2]]; };
  const seatFeetRel = (() => {
    const C = SEAT_CLIPS.seated, J = mocapJoints('seated', PLAYER_JOINTS), n = J.length;
    return ['foot.L', 'foot.R'].map((f) => [0, 2].map((c) => J.reduce((s, P) => s + P[f][c], 0) / n - C.anchor[c]));
  })();
  const baseExtent = (top, F, x, entity) => {
    if (entity == null || !scene.physics?.raycast) return 0;
    const fw = rotY([0, 0, 1], F), sd = rotY([1, 0, 0], F), far = 1.2, o = [top[0] + fw[0] * far + sd[0] * x, 0, top[2] + fw[2] * far + sd[2] * x], g = floorAt(o[0], o[2], top[1]);
    let ext = 0;
    for (const hgt of SIT.probe) {
      const hit = scene.physics.raycast([o[0], g + hgt, o[2]], [-fw[0], 0, -fw[2]], far, { triggers: false, filter: (c) => c.entity === entity });
      if (hit) ext = Math.max(ext, far - hit.distance);
    }
    return ext;
  };
  const seatDelta = (top, F, entity) => {
    const z = seatFeetRel.reduce((s, f) => s + f[1], 0) / seatFeetRel.length;
    let need = SIT_BODY.thigh * SIT.knee - z, ext = 0;
    for (const [x, fz] of seatFeetRel) { const e = baseExtent(top, F, x, entity); ext = Math.max(ext, e); need = Math.max(need, e + SIT.heel + SIT.gap - SIT.front - fz); }
    for (const x of [-0.1, 0, 0.1]) ext = Math.max(ext, baseExtent(top, F, x, entity));
    return { delta: Math.max(0, need), clear: ext + SIT.heel + SIT.gap + SIT.stance };
  };
  const seatPlan = (top, F, { entity = null, radius = 0.19, base = 1 } = {}) => {
    const C = SEAT_CLIPS.sit, A = seatAt(top, F), { delta, clear } = seatDelta(top, F, entity), back = rotY([C.start[0] - C.anchor[0], 0, C.start[2] - C.anchor[2] + delta], F), dir = rotY([0, 0, 1], F);
    const reach = Math.max(Math.hypot(A[0] + back[0] - top[0], A[2] + back[2] - top[2]), radius * base + SIT.toe, clear);
    return { top, F, entity, radius, delta, clip: 'sit', A, approach: [top[0] + dir[0] * reach, top[1], top[2] + dir[2] * reach], face: F + C.yaw0 };
  };
  const holdSeat = (plan) => {
    if (st.held?.entity === plan.entity) return;
    if (st.held) for (const k of st.held.colliders) k.enabled = true;
    const list = plan.entity != null ? (scene.colliders?.(plan.entity) || []).filter((k) => k.enabled !== false) : [];
    for (const k of list) k.enabled = false;
    st.held = { entity: plan.entity, colliders: list, center: plan.top, radius: plan.radius };
  };
  const seatPull = (pos) => {
    const S = anim.motion?.walker?.task?.seat;
    if (!S?.approach || !st.turn || anim.motion.walker.path) return;
    const left = Math.abs(wrap(S.face - st.vis));
    if (!st.pull || st.pull.plan !== S) st.pull = { plan: S, from: [pos[0], pos[2]], a0: Math.max(left, 1e-3), u: 0 };
    const P = st.pull, u = Math.max(P.u, smooth(1 - left / P.a0));
    P.u = u;
    st.drift[0] = P.from[0] + (S.approach[0] - P.from[0]) * u - pos[0]; st.drift[2] = P.from[1] + (S.approach[2] - P.from[1]) * u - pos[2];
  };
  const relocate = (x, z) => {
    const t = tr();
    if (ctrl) { ctrl.teleport([x, ctrl.position[1], z]); t.position[0] = ctrl.position[0]; t.position[2] = ctrl.position[2]; }
    else { t.position[0] = x; t.position[2] = z; }
    st.pos = t.position.slice();
  };
  const sit = (plan) => {
    const t = tr(), C = SEAT_CLIPS[plan.clip], F = st.yaw - C.yaw0, A = seatAt(plan.top, F), P = t.position.slice();
    holdSeat(plan);
    st.held.used = true;
    const D = plan.delta || 0, start = rotY([C.start[0] - C.anchor[0], 0, C.start[2] - C.anchor[2] + D], F), hw = anim.jointPosition('hips') || P;
    const entry = [hw[0] - A[0] - start[0], 0, hw[2] - A[2] - start[2]];
    st.seat = { ...plan, F, A, P, entry, dv: rotY([0, 0, D], F), hipsY: plan.top[1] + SIT_BODY.pelvis, feet: { 'foot.L': anim.jointPosition('foot.L'), 'foot.R': anim.jointPosition('foot.R') } };
    st.up = false; st.vis = F; st.turn = null;
    go('sit', plan.clip, { inertialize: SIT.enter });
  };
  const hipsYawAt = (name, t) => { const d = mocapData(name), i = Math.round(Math.min(1, Math.max(0, t / d.duration)) * (d.keys - 1)); return yawOf(d.quats.hips[i]); };
  const standSpot = (S) => {
    if (S.idleT == null) S.idleT = idleTime();
    const C = SEAT_CLIPS.rise, rel = rotY([C.end[0] - C.anchor[0], 0, C.end[2] - C.anchor[2] + (S.delta || 0)], S.F), Y = S.F + hipsYawAt('rise', mocapData('rise').duration) - hipsYawAt('idle', S.idleT);
    const idle0 = mocapSample('idle', 'hips', S.idleT), back = rotY([idle0[0], 0, idle0[2]], Y);
    return { x: S.A[0] + rel[0] - back[0], z: S.A[2] + rel[2] - back[2], Y };
  };
  const riseRoot = (pos) => {
    const S = st.seat, w = anim.motion?.walker;
    if (!S || !w) return;
    if (!S.rise0) S.rise0 = { x: pos[0], z: pos[2], yaw: st.yaw };
    const R = S.rise0, T = standSpot(S), u = smooth(st.t / mocapData('rise').duration);
    st.drift[0] += R.x + (T.x - R.x) * u - pos[0]; st.drift[2] += R.z + (T.z - R.z) * u - pos[2];
    w.yaw = R.yaw + wrap(T.Y - R.yaw) * u; w.face = null;
  };
  const standUp = (late) => {
    const S = st.seat, { x, z, Y } = standSpot(S);
    st.hipsBefore = anim.jointPosition('hips'); st.hipsFix = null;
    relocate(x, z);
    st.seat = null; st.up = false; st.seatE = null; st.seatLift = 0;
    const deg = Y / RAD, t = tr(); t.rotation[1] = deg; st.yaw = st.vis = Y;
    const w = anim.motion?.walker; if (w) { w.yaw = Y; w.face = null; }
    go('idle', 'idle', { inertialize: SIT.idle, late, time: S.idleT + late });
    st.settle = SIT.idle;
  };
  const stand = () => {
    if (!st.seat) return 0;
    st.up = true;
    const left = st.mode === 'sit' ? mocapData(st.seat.clip).duration - st.t : st.mode === 'rise' ? -st.t : 0;
    return left + mocapData('rise').duration + SIT.idle;
  };
  const ready = (face) => st.mode === 'idle' && !st.turn && Math.abs(wrap(face - st.vis)) < LOCO.ready * RAD && Math.abs(wrap(face - st.yaw)) < LOCO.ready * RAD;
  const drift = () => { const d = st.drift.slice(); st.drift = [0, 0, 0]; st.taken = st.taken ? [st.taken[0] + d[0], 0, st.taken[2] + d[2]] : d; return d; };
  anim.motion = { state: st, sit, seatPlan, holdSeat, stand, ready, drift, get seated() { return !!st.seat; }, carry: 0, busy: false };
  return anim.motion;
}
