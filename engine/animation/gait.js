import { PS } from './skeleton.js';
import { twoBone, toWorld, translateModel, rotateModel } from './ik.js';

const smooth = (x) => x * x * (3 - 2 * x);

export function gaitGoal(a, g) {
  const s = a.skeleton, J = (n) => s.joint(n), e = a.engine;
  const legs = g.legs.map((l, i) => {
    const c = Array.isArray(l) ? l : l.chain, end = J(c[2]), r = s.restModel;
    return { root: J(c[0]), mid: J(c[1]), end, name: s.names[end], pole: l.pole, phase: l.phase ?? (i % 2) * 0.5, side: Math.sign(r[end * PS]) || 0,
      plant: null, lift: null, stance: true, contact: 1, target: null };
  });
  const out = { type: 'gait', weight: 1, stride: 1, duty: 0.6, stepHeight: 0.08, bob: 0.025, roll: 3, minCycle: 0.4, maxCycle: 1.4, settle: 0.5, threshold: 0.06, speedSmooth: 0.15,
    heightAt: (x, z, y) => e.player.groundAt(x, z, y), ...g, legs, solve: solveGait, cycle: 0, speed: 0, vel: [0, 0, 0], last: null, period: 1,
    save() { return { cycle: this.cycle, speed: this.speed, vel: this.vel.slice(), last: this.last && this.last.slice(), legs: this.legs.map((L) => ({ plant: L.plant && L.plant.slice(), lift: L.lift && L.lift.slice(), stance: L.stance, contact: L.contact, target: L.target && L.target.slice() })) }; },
    load(d) { Object.assign(this, { cycle: d.cycle, speed: d.speed, vel: d.vel.slice(), last: d.last && d.last.slice() }); d.legs.forEach((s, i) => Object.assign(this.legs[i], s)); } };
  if (out.pelvis !== undefined) out.pelvisId = J(out.pelvis);
  out.contactOf = (name) => { const L = legs.find((l) => l.name === name); return L ? L.contact : null; };
  out.curve = shapeRange(out);
  return out;
}

function shapeRange(g) {
  let lo = Infinity, hi = -Infinity, rmax = 1e-6;
  for (let i = 0; i < 128; i++) {
    const { v, r } = shape(g, i / 128);
    lo = Math.min(lo, v); hi = Math.max(hi, v); rmax = Math.max(rmax, Math.abs(r));
  }
  return { lo, hi, rmax };
}
function shape(g, cyc) {
  let v = 0, r = 0;
  for (const L of g.legs) {
    const f = (((cyc + L.phase) % 1) + 1) % 1;
    if (f < g.duty) { const k = Math.sin(Math.PI * f / g.duty); v += k; r += L.side * k; }
  }
  return { v: v / g.legs.length, r: r / g.legs.length };
}

function solveGait(a, g, dt) {
  const M = a.model, W = a.toWorld, base = [W[12], W[13], W[14]];
  if (dt > 0) {
    const v = g.velocity ? (typeof g.velocity === 'function' ? g.velocity(a) : g.velocity) : g.last ? [(base[0] - g.last[0]) / dt, 0, (base[2] - g.last[2]) / dt] : [0, 0, 0];
    const k = g.speedSmooth > 0 ? 1 - Math.exp(-dt / g.speedSmooth) : 1;
    for (let c = 0; c < 3; c++) g.vel[c] += (v[c] - g.vel[c]) * k;
    g.speed = Math.hypot(g.vel[0], g.vel[2]);
  }
  g.last = base;
  const homes = g.legs.map((L) => { const o = L.end * PS; return toWorld(a, [M[o], M[o + 1], M[o + 2]]); });
  const moving = g.speed > 0.05, unsettled = g.legs.some((L, i) => !L.stance || (L.plant && Math.hypot(L.plant[0] - homes[i][0], L.plant[2] - homes[i][2]) > g.threshold));
  g.period = moving ? Math.max(g.minCycle, Math.min(g.maxCycle, g.stride / g.speed)) : g.settle;
  const activity = moving ? Math.min(1, g.speed * g.maxCycle / g.stride) : 0;
  if (dt > 0 && (moving || unsettled)) g.cycle = (g.cycle + dt / g.period) % 1;
  const sh = shape(g, g.cycle), C = g.curve, w = g.weight;
  if (g.pelvisId !== undefined && w > 0 && activity > 0) {
    const drop = -g.bob * activity * w * (1 - (sh.v - C.lo) / Math.max(1e-6, C.hi - C.lo));
    const inv = a.fromWorld;
    if (Math.abs(drop) > 1e-6) translateModel(a, g.pelvisId, [inv[4] * drop, inv[5] * drop, inv[6] * drop]);
    const ang = (g.roll * Math.PI / 180) * activity * w * (sh.r / C.rmax);
    if (Math.abs(ang) > 1e-6) {
      const R = a.skeleton.root, f = R ? norm([R[2], R[6], R[10]]) : [0, 0, 1], h = ang / 2, sn = Math.sin(h);
      rotateModel(a, g.pelvisId, new Float32Array([f[0] * sn, f[1] * sn, f[2] * sn, Math.cos(h)]));
    }
  }
  const stanceT = g.duty * g.period;
  g.legs.forEach((L, i) => {
    const o = L.end * PS, home = toWorld(a, [M[o], M[o + 1], M[o + 2]]), restH = home[1] - base[1];
    const f = (((g.cycle + L.phase) % 1) + 1) % 1, stance = f < g.duty || (!moving && !unsettled);
    const land = [home[0] + g.vel[0] * stanceT * 0.5, 0, home[2] + g.vel[2] * stanceT * 0.5];
    const fl = g.heightAt(land[0], land[2], home[1] + 0.6); land[1] = (Number.isFinite(fl) && fl > -1e8 ? fl : base[1]) + restH;
    if (!L.plant) L.plant = land.slice();
    if (stance && !L.stance) L.plant = L.target ? L.target.slice() : land.slice();
    if (!stance && L.stance) L.lift = L.plant.slice();
    L.stance = stance; L.contact = stance ? 1 : 0;
    let T;
    if (stance) T = L.plant;
    else {
      const u = (f - g.duty) / (1 - g.duty), k = smooth(Math.min(1, u * 1.15)), lift = L.lift || L.plant;
      T = [lift[0] + (land[0] - lift[0]) * k, lift[1] + (land[1] - lift[1]) * k + g.stepHeight * Math.sin(Math.PI * u) * Math.max(0.35, activity), lift[2] + (land[2] - lift[2]) * k];
    }
    L.target = T;
    if (w <= 0) return;
    const goal = w >= 1 ? T : [home[0] + (T[0] - home[0]) * w, home[1] + (T[1] - home[1]) * w, home[2] + (T[2] - home[2]) * w];
    twoBone(a, { root: L.root, mid: L.mid, end: L.end, target: goal, pole: typeof L.pole === 'function' ? L.pole(a) : L.pole, weight: 1, keepEnd: true });
  });
}
function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
