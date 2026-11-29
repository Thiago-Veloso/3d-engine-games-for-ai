const M = {};
const load = async () => {
  if (M.lib) return M;
  M.lib = await import('./animation/mocap/library.js');
  M.bvh = await import('./animation/mocap/bvh.js');
  M.rt = await import('./animation/mocap/retarget.js');
  M.actions = await import('./animation/player-actions.js');
  M.play = await import('./stages/mocap.js');
  M.map = await import('./stages/map.js');
  M.walk = await import('./play/walk.js');
  return M;
};
const sources = new Map();
const work = { entity: null };
const MIMED = new Set(['chop', 'mine', 'swing', 'pick']);
const SEATED = 20;
const mirror = (n) => n.replace(/\.L$/, '.X').replace(/\.R$/, '.L').replace(/\.X$/, '.R');

const parts = (ctx) => { const m = ctx.anim.motion; return { m, w: m.walker, g: m.gear }; };
const spotAround = (at, r, from) => { const d = [from[0] - at[0], from[2] - at[2]], l = Math.hypot(d[0], d[1]) || 1; return [at[0] + d[0] / l * r, at[1], at[2] + d[1] / l * r]; };
const heading = (from, to) => Math.atan2(to[0] - from[0], to[2] - from[2]);

function standSpot(ctx, T) {
  const p = ctx.position(), base = Math.atan2(p[0] - T.at[0], p[2] - T.at[2]);
  if (ctx.stage !== 'map') return spotAround(T.at, T.stand, p);
  const nav = ctx.engine.navmeshes[0];
  for (let i = 0; i < 16; i++) {
    const a = base + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * (Math.PI / 8), goal = [T.at[0] + Math.sin(a) * T.stand, T.at[1], T.at[2] + Math.cos(a) * T.stand], n = nav.nearest(goal);
    if (n && Math.hypot(n.point[0] - goal[0], n.point[2] - goal[2]) < 0.35 && nav.findPath(p, n.point).status === 'complete') return n.point;
  }
  throw new Error(`no reachable spot around ${T.at.map((v) => v.toFixed(1))}`);
}

async function face(ctx, to) {
  const { m, w } = parts(ctx), p = ctx.position(), y = Math.atan2(to[0] - p[0], to[2] - p[2]);
  ctx.engine.world.get(ctx.id, 'transform').rotation[1] = y * 180 / Math.PI;
  Object.assign(m.state, { yaw: y, vis: y });
  w.yaw = y;
  for (const L of ctx.anim.goals.plant?.legs || []) Object.assign(L, { planted: false, blocked: false, w: 0, off: [0, 0], dy: 0 });
  await ctx.step(0.6);
}

function goTo(ctx, to, { face = null, task = null, long = false } = {}) {
  const { w } = parts(ctx), p = ctx.position();
  if (ctx.stage === 'map') {
    const nav = ctx.engine.navmeshes[0], n = nav.nearest(to), r = nav.findPath(p, n ? n.point : to);
    if (r.status !== 'complete') throw new Error(`no path to ${to.map((v) => v.toFixed(1))}`);
    Object.assign(w, { path: r.points, at: 0, went: 0, long, face, task: task && !task.seat ? { ...task, hit: () => {} } : task, speak: false });
    return r.points.reduce((s, q, i) => s + (i ? Math.hypot(q[0] - r.points[i - 1][0], q[2] - r.points[i - 1][2]) : 0), 0);
  }
  Object.assign(w, { path: [[p[0], 0, p[2]], [to[0], 0, to[2]]], at: 1, went: 0, long, face, task });
  return Math.hypot(to[0] - p[0], to[2] - p[2]);
}

function targets(ctx) {
  const { play, map, walk } = M;
  if (ctx.stage === 'map') {
    const p = ctx.position(), live = map.MAP_PIECES.live;
    const near = (list) => list.slice().sort((a, b) => Math.hypot(a.position[0] - p[0], a.position[2] - p[2]) - Math.hypot(b.position[0] - p[0], b.position[2] - p[2]));
    const tree = near(live.trees.filter((t) => t.state === 'standing')), rock = near(live.rocks.filter((r) => !r.broken));
    const [sx, , sz] = [2.7, 0, -9.3], hit = ctx.engine.physics.raycast([sx, 30, sz], [0, -1, 0], 60, { triggers: false });
    return {
      pine: tree.map((t) => ({ entity: t.id, at: t.position, stand: walk.INTERACTIVE.pine + walk.WALK.radius + 0.1, aim: 1.0 })),
      rock: rock.map((r) => ({ entity: r.id, at: r.position, stand: walk.INTERACTIVE['ore-rock'] + walk.WALK.radius + 0.1, aim: 0.3 })),
      seat: { entity: ctx.nearest('stump', (id, t) => Math.hypot(t.position[0] - sx, t.position[2] - sz) < 0.3)?.id, at: [sx, hit ? hit.point[1] : 0.44, sz], stand: 0.19 + walk.WALK.radius + walk.SEAT.gap },
      walkTo: [p[0] - 0.17, p[1], p[2] + 3.63], jogTo: [p[0] + 1.5, p[1], p[2] + 11],
    };
  }
  const S = play.PLAY_SPOTS, ent = (name, at) => ctx.nearest(name, (id, t) => Math.hypot(t.position[0] - at[0], t.position[2] - at[1]) < 0.2);
  const rock = ent('ore-rock', S.rock), b = rock?.asset.bounds, top = ctx.engine.physics.raycast([S.stump[0], 30, S.stump[1]], [0, -1, 0], 60, { triggers: false });
  return {
    pine: { entity: ent('pine', S.pine)?.id, at: [S.pine[0], 0, S.pine[1]], stand: 0.75 + 0.4, aim: 1.0 },
    rock: { entity: rock?.id, at: [S.rock[0], 0, S.rock[1]], stand: (b ? Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) / 2 : 0.4) + 0.4, aim: 0.3 },
    seat: { entity: ent('stump', S.stump)?.id, at: [S.stump[0], top.point[1], S.stump[1]], stand: 0.72 },
    walkTo: [0, 0, 6], jogTo: [0, 0, 14],
  };
}

function reachable(ctx, p) {
  const nav = ctx.engine.navmeshes[0], n = nav.nearest(p);
  if (!n || Math.hypot(n.point[0] - p[0], n.point[2] - p[2]) > 0.35 || nav.findPath(ctx.position(), n.point).status !== 'complete') return null;
  return n.point;
}

const spec = {
  entity: 'player',
  stages: { test: 'mocap=play&script=none', map: '' },
  ignore: ['clearing-ground', 'stepping-stone', 'grass-clump', 'fern', 'flowers', 'ground-cover', 'twig', 'pebbles'],
  async prepare(ctx) {
    await load();
    if (ctx.stage === 'map') { const t0 = performance.now(); while (!parts(ctx).w.ready && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 100)); }
    const names = new Set(Object.values(spec.actions).flatMap((a) => a.reference?.clips || []).map((n) => (n === 'axeSwing' ? 'swing' : n === 'pickSwing' ? 'pick' : n)));
    for (const n of names) {
      const d = M.lib.mocapData(n);
      if (!sources.has(d.source)) sources.set(d.source, M.bvh.parseBVH(await (await fetch(`/games/mina/media/mocap/${d.source}.bvh`)).text()));
    }
  },
  async reset(ctx) {
    const { m, w, g } = parts(ctx), { STOW, basisQuat } = M.actions;
    m.worker?.cancel();
    Object.assign(w, { path: null, at: 0, wait: 0, task: null, face: null, vx: 0, vz: 0, went: 0, long: false, cap: null });
    w.yaw = (ctx.engine.world.get(ctx.id, 'transform').rotation[1] || 0) * Math.PI / 180;
    if (m.state.held) for (const k of m.state.held.colliders) k.enabled = true;
    Object.assign(m.state, { yaw: w.yaw, vis: w.yaw, mode: 'idle', t: 0, seat: null, turn: null, held: null, pull: null, seatE: null, seatLift: 0, seatW: 0, hipsBefore: null, hipsFix: null, armW: 0, jogArm: 0, stopClip: null, swordW: 0, swordTilt: 0, up: false, settle: 0, drift: [0, 0, 0], taken: null, hold: false, cycle: null, lean: 0, roll: 0, idles: 0, rawSpeed: 0, speed: 0, accel: 0, yawRate: 0, pos: null, lastPath: null, turnOut: null, footHeld: null, plan: null, planned: false, pending: null, pendingMove: null, pendingIdle: null, restAt: null });
    Object.assign(g.state, { held: null, busy: null, slide: null, strike: null, two: 0, twoGoal: 0, lean: 0, lastY: null, frame: null, point: null, impactA: null, nS: null, carryRel: null, port: false, strikeT: 0, freeW: 0, rise: 0, run: (g.state.run || 0) + 1 });
    for (const [k, id] of Object.entries(g.ids)) ctx.anim.attach(id, STOW[k].joint, { position: STOW[k].position, rotation: basisQuat(STOW[k].down, STOW[k].face) });
    ctx.anim.play('idle', { fade: 0, restart: true });
    for (const L of ['reach', 'strike']) ctx.anim.stop(L, 0);
    await ctx.step(0.4);
  },
  mode(ctx) {
    const { m, g } = parts(ctx), mode = m.state.mode;
    if (mode === 'seated') return 'sit';
    if (mode === 'sit' || mode === 'rise') return 'transition';
    if (g.busy === 'axe' || g.busy === 'pickaxe') return 'act';
    if (g.held && g.state.strike?.curve && g.state.two > 0.5 && !g.state.port) return 'act';
    if (g.busy) return 'transition';
    return 'move';
  },
  tools(ctx) {
    const { g } = parts(ctx), st = g.state;
    const grip = (kind) => () => (st.two > 0.95 ? ['tool.R', 'hold.L'] : [M.actions.HAND[kind].joint]);
    return [
      { name: 'axe', entity: g.ids.axe, handle: [[0, -0.09, 0], [0, 0.32, 0]], head: [0, 0.36, 0.11], edge: [0, 0, 1], hands: ['hand.R', 'hand.L'], grip: grip('axe'), held: () => st.held === 'axe' && !st.slide },
      { name: 'pickaxe', entity: g.ids.pickaxe, handle: [[0, -0.09, 0], [0, 0.35, 0]], head: [0, 0.428, 0.258], edge: [0, 0.139, 0.99], hands: ['hand.R', 'hand.L'], grip: grip('pickaxe'), held: () => st.held === 'pickaxe' && !st.slide },
      { name: 'sword', entity: g.ids.sword, hands: [], held: () => false },
    ];
  },
  actions: {
    idle: {
      stages: ['test', 'map'],
      seconds: 20,
      start() { return {}; },
      reference: { clips: ['idle'] },
    },
    walk: {
      stages: ['test', 'map'],
      async start(ctx) { const to = targets(ctx).walkTo; if (ctx.stage === 'map') await face(ctx, to); const d = goTo(ctx, to); return { seconds: Math.min(12, 2.5 + d / 1.2) }; },
      reference: { clips: ['walk', 'brisk'] },
    },
    jog: {
      stages: ['test', 'map'],
      start(ctx) { const d = goTo(ctx, targets(ctx).jogTo, { long: true }); return { seconds: Math.min(12, 2.5 + d / 2.4) }; },
      reference: { clips: ['jog'] },
    },
    jogwalk: {
      stages: ['test', 'map'],
      start(ctx) {
        const p0 = ctx.position(), to = targets(ctx).jogTo, l = Math.hypot(to[0] - p0[0], to[2] - p0[2]), u = [(to[0] - p0[0]) / l, (to[2] - p0[2]) / l];
        goTo(ctx, to, { long: true });
        ctx.at(2.4, () => { const p = ctx.position(); goTo(ctx, [p[0] + u[0] * 3.5, p[1], p[2] + u[1] * 3.5]); });
        return { seconds: 7 };
      },
      reference: { clips: ['jog'] },
    },
    turn: {
      stages: ['test', 'map'],
      seconds: 17,
      async start(ctx) {
        const { w } = parts(ctx), yaw = w.yaw, script = M.play.TURN_SCRIPT, t0 = script[0][0];
        for (const [t, a] of script) ctx.at(t - t0, () => { w.face = yaw + a * Math.PI / 180; });
        ctx.at(M.play.TURN_WALK - t0, () => { const p = ctx.position(); const b = yaw + M.play.TURN_BACK * Math.PI / 180; goTo(ctx, [p[0] + Math.sin(b) * 3, p[1], p[2] + Math.cos(b) * 3]); });
        return {};
      },
      reference: { clips: ['turnL', 'turnR', 'turn180L', 'turn180R'] },
    },
    sit: {
      stages: ['test', 'map'],
      start(ctx) {
        const T = targets(ctx).seat, near = standSpot(ctx, T), { m, w } = parts(ctx), plan = m.seatPlan(T.at, heading(T.at, near), { entity: T.entity, radius: 0.19, base: M.walk.SEAT.flare });
        m.holdSeat(plan);
        const d = goTo(ctx, ctx.stage === 'map' ? near : plan.approach, { face: plan.face, task: { seat: plan } });
        if (ctx.stage === 'map') w.path.push(plan.approach);
        const wait = 5 + d / 1.6 + SEATED;
        ctx.at(wait, () => { w.wait = m.stand(); goTo(ctx, spotAround(T.at, T.stand + 1.4, ctx.position())); });
        return { seconds: wait + 4, seat: T.at, target: { entity: T.entity, point: T.at } };
      },
      reference: { clips: ['sit', 'seated', 'rise'] },
    },
    sitlog: {
      stages: ['map'],
      start(ctx) {
        const { m, w } = parts(ctx), L = ctx.nearest('log', (id, t) => Math.hypot(t.position[0] + 0.8, t.position[2] + 8.8) < 0.3), t = ctx.engine.world.get(L.id, 'transform');
        const yaw = ((t.rotation?.[1] || 0) * Math.PI) / 180, n = [Math.sin(yaw), Math.cos(yaw)], p = ctx.position(), side = (p[0] - t.position[0]) * n[0] + (p[2] - t.position[2]) * n[1] >= 0 ? 1 : -1;
        const hit = ctx.engine.physics.raycast([t.position[0], t.position[1] + 2, t.position[2]], [0, -1, 0], 3, { triggers: false, filter: (c) => c.entity === L.id }), top = [t.position[0], hit ? hit.point[1] : 0.28, t.position[2]];
        const plan = m.seatPlan(top, Math.atan2(n[0] * side, n[1] * side), { entity: L.id, radius: 0.155 });
        const T = { at: top, stand: 0.16 + M.walk.WALK.radius + M.walk.SEAT.gap }, near = standSpot(ctx, T);
        m.holdSeat(plan);
        const d = goTo(ctx, near, { face: plan.face, task: { seat: plan } });
        w.path.push(plan.approach);
        const wait = 5 + d / 1.6 + SEATED;
        ctx.at(wait, () => { w.wait = m.stand(); goTo(ctx, spotAround(top, T.stand + 1.4, ctx.position())); });
        return { seconds: wait + 4, seat: top, target: { entity: L.id, point: top } };
      },
      reference: { clips: ['sit', 'seated', 'rise'] },
    },
    chop: {
      stages: ['test', 'map'],
      seconds: 32,
      start(ctx) {
        const m = ctx.anim.motion;
        if (ctx.stage === 'map') { const T = targets(ctx).pine[0]; work.entity = T.entity; m.workOn(T.entity); }
        else { work.entity = ctx.nearest('pine')?.id; m.workOn('pine'); }
        return {};
      },
      target(ctx) { const g = ctx.anim.motion.gear.state, p = g.point; if (g.strike === M.actions.STRIKE.trim) { if (!p) return {}; const y = (ctx.engine.world.get(ctx.id, 'transform').rotation[1] || 0) * Math.PI / 180; return { point: [p[0] + Math.cos(y) * 0.06, p[1], p[2] - Math.sin(y) * 0.06] }; } if (!p) return { entity: work.entity }; const c = ctx.engine.world.get(work.entity, 'transform').position, d = Math.hypot(c[0] - p[0], c[2] - p[2]) || 1; return { point: [p[0] + (c[0] - p[0]) / d * 0.08, p[1], p[2] + (c[2] - p[2]) / d * 0.08] }; },
      reference: { clips: ['axeSwing'] },
    },
    mine: {
      stages: ['test', 'map'],
      seconds: 18,
      start(ctx) {
        const m = ctx.anim.motion;
        if (ctx.stage === 'map') { const T = targets(ctx).rock[0]; work.entity = T.entity; m.workOn(T.entity); }
        else { work.entity = ctx.nearest('ore-rock', (id, t) => Math.hypot(t.position[0] - M.play.PLAY_SPOTS.rock[0], t.position[2] - M.play.PLAY_SPOTS.rock[1]) < 0.2)?.id; m.workOn('rock'); }
        return {};
      },
      target(ctx) { const p = ctx.anim.motion.gear.state.point; return { entity: work.entity, ...(p ? { point: p } : {}) }; },
      reference: { clips: ['pickSwing'] },
    },
    draw: {
      stages: ['test', 'map'],
      seconds: 5,
      start(ctx) { const { g } = parts(ctx); g.draw('axe', 'side').then(() => ctx.at(ctx.time + 0.8, () => g.put())); return {}; },
      reference: { clips: ['draw.m', 'stow.m'] },
    },
  },
};

for (const a of Object.values(spec.actions)) if (a.reference) a.reference.joints = (clip, phase) => {
  const cfg = [M.actions.SWING, M.actions.PICK].find((c) => c.as === clip);
  if (cfg) {
    const T = M.actions.swingTimes(cfg), t = phase * T.end;
    if (t > T.capture) return null;
    clip = cfg.clip; phase = T.source(t) / M.lib.mocapData(clip).duration;
  }
  const d = M.lib.mocapData(clip), bvh = sources.get(d.source);
  if (!bvh) return null;
  const f = Math.min(bvh.frames - 1, Math.max(0, Math.round(M.lib.mocapSourceFrame(clip, phase))));
  const { world } = M.bvh.bvhFrame(bvh, f), out = {};
  for (const [name, [src]] of Object.entries(M.rt.CMU_MAP)) {
    if (MIMED.has(clip) && /arm|hand/.test(name)) continue;
    const from = d.mirrored ? M.rt.CMU_MAP[mirror(name)]?.[0] : src, k = bvh.index.get(from);
    if (k === undefined) continue;
    const p = world[k].p;
    out[name] = d.mirrored ? [-p[0], p[1], p[2]] : p.slice();
  }
  return out;
};

export default spec;
