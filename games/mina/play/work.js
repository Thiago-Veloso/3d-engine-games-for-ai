import { trimTree, untrimmed, TRIM } from './chopping.js';
import { strikeOf } from '../animation/player-actions.js';

export const WORK = {
  recover: [0.2, 0.45],
  trim: { angle: 20, radius: 0.95 },
  tries: [0, 14, -14, 28, -28, 42, -42],
  patience: 8,
  stow: 0.9,
  outline: { color: '#ffe6a8', width: 1.5, fill: 0.05 },
};

const deg = Math.PI / 180;
const dirOf = (a) => [Math.sin(a * deg), Math.cos(a * deg)];
const angleTo = (from, to) => Math.atan2(to[0] - from[0], to[2] - from[2]) / deg;

function rngOf(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

export function makeWorker(scene, { gear, go: walk, here }) {
  let token = 0, clock = 0, now = 0, job = null;
  const waits = [];
  scene.system((w, dt, time) => {
    clock += dt; now = time;
    for (let i = waits.length - 1; i >= 0; i--) if (clock >= waits[i][0]) { const [at, r] = waits.splice(i, 1)[0]; r(clock - at); }
  }, 6);
  let lines = null;
  const outline = () => (lines ||= scene.outline ? scene.outline(WORK.outline) : null);
  const mark = (ids) => { const o = outline(); if (o) o.set({ entities: ids.filter((x) => x != null) }); };
  const wait = (s) => { const at = clock + Math.max(0, s); return new Promise((r) => waits.push([at, r])); };
  const go = (spot, face, opts) => { gear.release?.(); return Promise.race([walk(spot, face, opts), wait(WORK.patience).then(() => false)]); };
  let late = 0;

  const trimSwipes = async (T, my, alive) => {
    const tree = T.tree, sk = tree.skirt, S = strikeOf('axe', 'trim');
    const open = () => mark([tree.id, ...tree.sectors.filter((s) => s.on).map((s) => s.id)]);
    open();
    const order = T.sides ? T.sides() : WORK.tries.map((k) => angleTo(tree.position, here()) + k), f0 = order[0];
    const r = sk.R * WORK.trim.radius, y = tree.position[1] + sk.low + (sk.R - r) * sk.drop / sk.R, a = WORK.trim.angle * deg;
    const D = r * Math.cos(a) + Math.sqrt(Math.max(0, S.reach * S.reach - (r * Math.sin(a)) ** 2));
    const pointAt = (b) => { const d = dirOf(b); return [tree.position[0] + d[0] * r, y, tree.position[2] + d[1] * r]; };
    let f = f0, spot = null, late = 0;
    for (const side of [-1, 1]) {
      const range = side < 0 ? [f - TRIM.swipe, f] : [f, f + TRIM.swipe];
      if (!untrimmed(tree, (range[0] + range[1]) / 2, TRIM.swipe)) continue;
      let ok = false, point = null;
      if (spot) { point = pointAt(f + side * WORK.trim.angle); ok = await go(spot, angleTo(spot, point) * deg, { near: true }); }
      else for (const b of order) {
        const d = dirOf(b), at = [tree.position[0] + d[0] * D, tree.position[1], tree.position[2] + d[1] * D];
        point = pointAt(b + side * WORK.trim.angle);
        if ((ok = await go(at, angleTo(at, point) * deg, { near: true })) || !alive()) { f = b; spot = at; break; }
      }
      if (!ok || !alive()) return false;
      T.f = f;
      const r0 = side < 0 ? [f - TRIM.swipe, f] : [f, f + TRIM.swipe];
      late = await gear.swing('axe', () => { trimTree(scene, tree, now, [dirOf(f)[0], 0, dirOf(f)[1]], r0); open(); }, 'trim', point, { keep: true, late: 0 });
      if (!alive()) return false;
      late = await wait(T.rest() - late);
    }
    T.f = f;
    mark([tree.id]);
    while (alive() && tree.falling?.length) await wait(0.1);
    return alive();
  };

  const run = async (T, my) => {
    const alive = () => my === token && T.alive();
    const rnd = rngOf(T.entity * 31 + 7);
    T.rest = () => WORK.recover[0] + (WORK.recover[1] - WORK.recover[0]) * rnd();
    mark([T.entity]);
    if (T.tree && !(await trimSwipes(T, my, alive))) return finish(my);
    let kept = null;
    while (alive()) {
      let plan = kept, ok = false;
      if (plan) { const p = here(), q = plan.stood || plan.spot; if (Math.hypot(p[0] - q[0], p[2] - q[2]) > 0.12) plan = null; }
      if (plan) ok = true;
      else for (const k of WORK.tries) {
        const h = here(), p = T.f != null ? [T.at[0] + dirOf(T.f)[0] * 2, h[1], T.at[2] + dirOf(T.f)[1] * 2] : h, c = Math.cos(k * deg), s2 = Math.sin(k * deg), dx = p[0] - T.at[0], dz = p[2] - T.at[2];
        plan = T.plan([T.at[0] + c * dx + s2 * dz, p[1], T.at[2] - s2 * dx + c * dz]);
        if (!plan) continue;
        if ((ok = await go(plan.spot, angleTo(plan.spot, plan.point) * deg, { near: !!T.tree })) || !alive()) break;
      }
      if (!ok || !alive()) break;
      if (!plan || plan !== kept) { late = 0; plan.stood = here().slice(); }
      kept = plan;
      late = await gear.swing(T.tool, () => T.hit([here()[0] - T.at[0], 0, here()[2] - T.at[2]]), T.style, plan.point, { keep: true, late });
      if (!alive()) break;
      late = await wait(T.rest() - late);
    }
    finish(my);
  };
  const finish = (my) => {
    if (my !== token) return;
    job = null; mark([]); gear.release?.(true);
    wait(WORK.stow).then(() => { if (my === token && !job && gear.held) gear.put(); });
  };

  return {
    start(T) { token++; job = T; run(T, token); },
    cancel() { const had = !!job; token++; job = null; mark([]); for (const w of waits.splice(0)) w[1](false); if (had) { gear.release?.(true); if (gear.held) gear.put(); } },
    get job() { return job; },
    get clock() { return clock; },
  };
}
