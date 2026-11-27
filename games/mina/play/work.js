import { trimTree, untrimmed, TRIM } from './chopping.js';
import { strikeOf } from '../animation/player-actions.js';

export const WORK = {
  recover: [0.2, 0.45],
  trim: { angle: 26, radius: 0.8 },
  tries: [0, 14, -14, 28, -28, 42, -42],
  patience: 8,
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
    for (let i = waits.length - 1; i >= 0; i--) if (clock >= waits[i][0]) waits.splice(i, 1)[0][1](true);
  }, 6);
  let lines = null;
  const outline = () => (lines ||= scene.outline ? scene.outline(WORK.outline) : null);
  const mark = (ids) => { const o = outline(); if (o) o.set({ entities: ids.filter((x) => x != null) }); };
  const wait = (s) => new Promise((r) => waits.push([clock + s, r]));
  const go = (spot, face, opts) => Promise.race([walk(spot, face, opts), wait(WORK.patience).then(() => false)]);

  const trimSwipes = async (T, my, alive) => {
    const tree = T.tree;
    mark([tree.id, ...tree.sectors.filter((s) => s.on).map((s) => s.id)]);
    const f = T.f = T.side ? T.side() : angleTo(tree.position, here()), sk = tree.skirt;
    for (const side of [-1, 1]) {
      const range = side < 0 ? [f - TRIM.swipe, f] : [f, f + TRIM.swipe];
      if (!untrimmed(tree, (range[0] + range[1]) / 2, TRIM.swipe)) continue;
      let point = null, ok = false;
      for (const k of WORK.tries) {
        const a = f + side * (WORK.trim.angle + k), d = dirOf(a), r = sk.R * WORK.trim.radius, S = strikeOf('axe', 'trim');
        point = [tree.position[0] + d[0] * r, tree.position[1] + sk.low + (sk.R - r) * sk.drop / sk.R, tree.position[2] + d[1] * r];
        const spot = [tree.position[0] + d[0] * (r + S.reach), tree.position[1], tree.position[2] + d[1] * (r + S.reach)];
        if ((ok = await go(spot, angleTo(spot, point) * deg, { near: true })) || !alive()) break;
      }
      if (!ok || !alive()) return false;
      await gear.swing('axe', () => { trimTree(scene, tree, now, [dirOf(f)[0], 0, dirOf(f)[1]], range); mark([tree.id, ...tree.sectors.filter((s) => s.on).map((s) => s.id)]); }, 'trim', point);
      if (!alive()) return false;
      await wait(T.rest());
    }
    mark([tree.id]);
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
      if (plan) { const p = here(); if (Math.hypot(p[0] - plan.spot[0], p[2] - plan.spot[2]) > 0.12) plan = null; }
      if (plan) ok = true;
      else for (const k of WORK.tries) {
        const h = here(), p = T.f != null ? [T.at[0] + dirOf(T.f)[0] * 2, h[1], T.at[2] + dirOf(T.f)[1] * 2] : h, c = Math.cos(k * deg), s2 = Math.sin(k * deg), dx = p[0] - T.at[0], dz = p[2] - T.at[2];
        plan = T.plan([T.at[0] + c * dx + s2 * dz, p[1], T.at[2] - s2 * dx + c * dz]);
        if (!plan) continue;
        if ((ok = await go(plan.spot, angleTo(plan.spot, plan.point) * deg, { near: !!T.tree })) || !alive()) break;
      }
      if (!ok || !alive()) break;
      kept = plan;
      await gear.swing(T.tool, () => T.hit([here()[0] - T.at[0], 0, here()[2] - T.at[2]]), T.style, plan.point);
      if (!alive()) break;
      await wait(T.rest());
    }
    finish(my);
  };
  const finish = (my) => { if (my !== token) return; job = null; mark([]); };

  return {
    start(T) { token++; job = T; run(T, token); },
    cancel() { token++; job = null; mark([]); for (const w of waits.splice(0)) w[1](false); },
    get job() { return job; },
    get clock() { return clock; },
  };
}
