import { defineControls } from '../systems/controls.js';
import { MAP } from '../world/clearing.js';
import { animatePlayer } from '../animation/player-motion.js';
import { gearUp, strikePlan } from '../animation/player-actions.js';
import { MAP_PIECES } from '../stages/map.js';
import { chopTree } from './chopping.js';
import { hitRock } from './mining.js';
import { hitFallenLog } from './fallen-logs.js';
import { makeWorker } from './work.js';

export const WALK = {
  speed: 1.8,
  jog: { speed: 3.4, path: 4, after: 0.4, brake: 6 },
  accelerate: 9,
  speedUp: 3,
  slowDown: 3.5,
  brake: 3,
  settle: { speed: 0.6, at: 0.34 },
  brakeFollow: 4,
  turn: 12,
  step: 1 / 120,
  gravity: 20,
  radius: 0.3,
  height: 1.7,
  stepHeight: 0.4,
  maxSlope: 45,
  corner: 0.45,
  arrive: 0.06,
  reach: 0.6,
  stall: { speed: 0.15, seconds: 0.5 },
  clearance: 0.08,
  lowProp: 0.6,
  keys: false,
  spawn: { at: [-1.4, -12.6], yaw: 160 },
};

export const brakeSpeed = (left) => Math.sqrt(WALK.settle.speed ** 2 + 2 * WALK.brake * Math.max(0, left - WALK.settle.at));
export const runBrake = (left) => Math.sqrt(WALK.settle.speed ** 2 + 2 * WALK.jog.brake * Math.max(0, left - WALK.settle.at));
export const jogging = (w) => !!w.long && w.went > WALK.jog.after;
export const pace = (w, left) => Math.min(jogging(w) ? Math.min(WALK.jog.speed, runBrake(left)) : Math.min(WALK.speed, brakeSpeed(left)), w.cap ? w.cap(left) : Infinity);
export function limitSpeed(w, before, dt, moving) {
  const after = Math.hypot(w.vx, w.vz), most = before + WALK.speedUp * dt, least = moving && !w.cap ? before - WALK.slowDown * dt : 0;
  const k = after > most ? most / after : after < least && after > 1e-6 ? least / after : 1;
  w.vx *= k; w.vz *= k;
}

export const FOLLOW = {
  offset: [0, 10.1, 11.7],
  lookHeight: 0.9,
  fov: 40,
  settle: 5,
  heightSettle: 3.5,
  deadZone: 1.1,
  bounds: { x: [-6.5, 7], z: [-11, 13] },
};

export const FLOORS = ['clearing-ground', 'stepping-stone'];

export const INTERACTIVE = { pine: 0.75, 'ore-rock': 0.85, 'fallen-log': 0, stump: 0.3, log: 0.3 };

export const APPROACH = { tries: 8, slack: 0.35, view: { 'ore-rock': -65, pine: -55 }, step: 15, flat: { normal: 0.96, within: 45 } };

export const SEAT = { gap: 0.12, near: 0.8, end: 0.4, flare: 1.7 };

export const REFUSALS = ['Nem doido eu subo ali.', 'Por ali não dá.', 'Melhor não.', 'Hmm, não tem caminho.', 'Daqui não passo.'];

export const STORY = ['Ainda não. Preciso entender o que meu pai procurava.', 'Não posso ir embora sem descobrir o que aconteceu com ele.', 'A resposta está na mina, não lá fora.', 'O pai não desceu lá à toa...'];

export const EXIT = { ring: 0.9, width: 4 };

export const BUBBLE = { seconds: 2.2, story: 1.6, height: 2.15 };

const isExit = (p) => p[2] > MAP.ring.at[1] + MAP.ring.r[1] * EXIT.ring && Math.abs(p[0] - MAP.path(p[2])) < EXIT.width;

const MARK = { seconds: 0.55, radius: 0.28 };

const ring = (name, color, glow) => (p, k) => ({
  mesh: k.torus(1, 0.07).transform({ scale: [1, 0.25, 1] }).translate(0, 0.04, 0),
  material: { name, color, roughness: 0.6, emissive: color, emissiveStrength: glow },
});

const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

export function viewOrder(name) {
  const cam = Math.atan2(FOLLOW.offset[0], FOLLOW.offset[2]), pref = cam + (APPROACH.view[name] * Math.PI) / 180, step = (APPROACH.step * Math.PI) / 180, list = [];
  for (let a = -Math.PI; a < Math.PI - 1e-6; a += step) list.push(pref + a);
  const cost = (a) => Math.abs(wrap(a - pref)) + (Math.abs(wrap(a - cam)) > Math.PI / 2 ? 2 * Math.PI : 0);
  return list.sort((x, y) => cost(x) - cost(y));
}

function ringBounds(scene) {
  const R = MAP.ring, n = 64, k = 1.1, pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
    pts.push([R.at[0] + k * R.r[0] * Math.sign(c) * Math.abs(c) ** (2 / R.power), R.at[1] + k * R.r[1] * Math.sign(s) * Math.abs(s) ** (2 / R.power)]);
  }
  scene.physics.layer('bounds');
  for (let i = 0; i < n; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n];
    const len = Math.hypot(bx - ax, bz - az), yaw = (Math.atan2(bx - ax, bz - az) * 180) / Math.PI;
    scene.physics.collider({ type: 'box', size: [0.4, 12, len + 0.5], name: 'walk bound', walkable: false, layer: 'bounds', mask: ['character'] }, { position: [(ax + bx) / 2, -4, (az + bz) / 2], rotation: [0, yaw, 0] });
  }
}

function bubbleView() {
  if (typeof document === 'undefined') return null;
  const el = document.createElement('div');
  el.className = 'mina-bubble';
  const style = document.createElement('style');
  style.textContent = `.mina-bubble{position:fixed;left:0;top:0;z-index:20;pointer-events:none;max-width:220px;padding:7px 13px 8px;border-radius:14px;background:#fbf3df;color:#4a3524;border:2px solid #6b4a2e;box-shadow:0 3px 0 rgba(60,40,20,.25);font:600 15px/1.25 "Nunito","Trebuchet MS",system-ui,sans-serif;white-space:normal;width:max-content;text-align:center;opacity:0;transform:translate(-50%,-100%) scale(.85);transition:opacity .25s ease,transform .25s cubic-bezier(.3,1.6,.5,1)}.mina-bubble.on{opacity:1}.mina-bubble:after{content:"";position:absolute;left:50%;bottom:-9px;width:12px;height:12px;margin-left:-7px;background:#fbf3df;border-right:2px solid #6b4a2e;border-bottom:2px solid #6b4a2e;transform:rotate(45deg)}`;
  document.head.appendChild(style);
  document.body.appendChild(el);
  return el;
}

function carveLow(scene, nav) {
  for (const [entity, model, t] of scene.world.query('model', 'transform')) {
    const name = model.asset?.name, b = model.asset?.bounds;
    if (!b || FLOORS.includes(name) || !scene.world.get(entity, 'colliders') || t.rotation?.length !== 3) continue;
    const k = typeof t.scale === 'number' ? t.scale : 1, high = (b.max[1] - b.min[1]) * k;
    if (high > WALK.lowProp) continue;
    const yaw = (t.rotation[1] * Math.PI) / 180, cx = ((b.min[0] + b.max[0]) / 2) * k, cz = ((b.min[2] + b.max[2]) / 2) * k;
    const x = t.position[0] + cx * Math.cos(yaw) + cz * Math.sin(yaw), z = t.position[2] - cx * Math.sin(yaw) + cz * Math.cos(yaw);
    nav.obstacle({ position: [x, t.position[1], z], size: [(b.max[0] - b.min[0]) * k, 2, (b.max[2] - b.min[2]) * k], yaw: t.rotation[1] });
  }
}

export async function walkClearing(scene, kit) {
  defineControls(scene.input);
  ringBounds(scene);
  const ph = scene.physics, input = scene.input;
  const [sx, sz] = WALK.spawn.at;
  const ground = ph.raycast([sx, 30, sz], [0, -1, 0], 60)?.point[1] ?? 0;
  const id = scene.add(await scene.asset('player', {}), { position: [sx, ground, sz], rotation: [0, WALK.spawn.yaw, 0], static: false, collider: false });
  const markId = scene.add(await scene.build(ring('click marker', '#f6ecd2', 0.6)), { position: [0, -50, 0], scale: 0.001, static: false, collider: false });
  const glowId = scene.add(await scene.build(ring('hover ring', '#ffe3a1', 1.2)), { position: [0, -50, 0], scale: 0.001, static: false, collider: false });
  const ctrl = ph.character({ position: [sx, ground + 0.05, sz], radius: WALK.radius, height: WALK.height, stepHeight: WALK.stepHeight, snap: WALK.stepHeight, maxSlope: WALK.maxSlope });
  const motion = animatePlayer(scene, id, { ctrl });
  const gear = motion.gear = await gearUp(scene, id, motion);
  let clock = 0;
  scene.system((w, dt, time) => { clock = time; });
  const floorOf = (c) => {
    if (c.entity == null) return c.name === 'walk bound' ? false : null;
    return FLOORS.includes(scene.world.get(c.entity, 'model')?.asset?.name) ? null : false;
  };
  const nav = scene.navmesh({ name: 'walker', agent: { radius: WALK.radius + WALK.clearance, height: WALK.height, maxSlope: WALK.maxSlope, stepHeight: WALK.stepHeight }, bounds: { min: [-17, -3, -19], max: [18, 8, 16] }, areaOf: floorOf });
  carveLow(scene, nav);
  const state = { vx: 0, vz: 0, vy: 0, yaw: (WALK.spawn.yaw * Math.PI) / 180, face: null, path: null, at: 0, look: null, mark: -1, bubble: -1, line: 0, story: 0, speak: false, hover: null, ready: false };
  motion.walker = state;
  nav.whenReady().then(() => { state.ready = true; });
  const bubble = bubbleView();
  const tr = scene.world.get(id, 'transform'), markT = scene.world.get(markId, 'transform'), glowT = scene.world.get(glowId, 'transform');
  const view = [0, 0, 0], lookAt = [0, 0, 0];
  const notBound = (c) => c.name !== 'walk bound';

  const pickAt = (x, y) => {
    const { origin, dir } = scene.pick.ray(x, y);
    return ph.raycast(origin, dir, 200, { exclude: [ctrl], filter: notBound, triggers: false });
  };
  const thing = (hit) => {
    if (!hit || hit.entity == null) return null;
    const model = scene.world.get(hit.entity, 'model'), name = model?.asset?.name;
    if (!(name in INTERACTIVE)) return null;
    const t = scene.world.get(hit.entity, 'transform');
    if (name === 'log' && !MAP_PIECES.yard.seats.some(([x, z]) => Math.hypot(x - t.position[0], z - t.position[2]) < SEAT.near)) return null;
    const b = model.asset.bounds, s = typeof t.scale === 'number' ? t.scale : 1;
    const radius = INTERACTIVE[name] || (b ? Math.min(2.2, 0.5 * Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) * s) : 1);
    return { entity: hit.entity, name, at: t.position, radius, top: b ? t.position[1] + b.max[1] * s : t.position[1] + 1 };
  };
  const say = (lines, counter) => {
    if (!bubble) return;
    bubble.textContent = lines[state[counter]++ % lines.length];
    bubble.classList.add('on');
    state.bubble = BUBBLE.seconds + (lines === STORY ? BUBBLE.story : 0);
  };
  const refuse = (point) => {
    state.path = null;
    state.speak = false;
    state.face = Math.atan2(point[0] - ctrl.position[0], point[2] - ctrl.position[2]);
    say(REFUSALS, 'line');
  };
  const leave = (point) => {
    const n = nav.nearest(point);
    const r = nav.findPath(ctrl.position, n ? n.point : point);
    state.face = Math.atan2(point[0] - ctrl.position[0], point[2] - ctrl.position[2]);
    if (r.status === 'none' || r.points.length < 2) { state.path = null; return say(STORY, 'story'); }
    state.path = r.points;
    state.at = 0;
    state.face = Math.atan2(point[0] - r.points[r.points.length - 1][0], point[2] - r.points[r.points.length - 1][2]);
    state.speak = true;
  };
  const walkTo = (goal, face, quiet = false) => {
    const n = nav.nearest(goal);
    if (!n || Math.hypot(n.point[0] - goal[0], n.point[2] - goal[2]) > WALK.reach) return false;
    const r = nav.findPath(ctrl.position, n.point);
    if (r.status !== 'complete' || r.points.length < 1) return false;
    state.path = r.points;
    state.at = 0;
    state.went = 0;
    state.long = r.points.reduce((s, q, i) => s + (i ? Math.hypot(q[0] - r.points[i - 1][0], q[2] - r.points[i - 1][2]) : 0), 0) > WALK.jog.path;
    state.face = face;
    state.speak = false;
    if (!quiet) { markT.position[0] = n.point[0]; markT.position[1] = n.point[1]; markT.position[2] = n.point[2]; state.mark = MARK.seconds; }
    return true;
  };
  const seatTop = (obj) => { const h = ph.raycast([obj.at[0], obj.at[1] + 2, obj.at[2]], [0, -1, 0], 3, { exclude: [ctrl], filter: notBound, triggers: false }); return [obj.at[0], h ? h.point[1] : obj.at[1] + 0.4, obj.at[2]]; };
  const taskFor = (obj) => {
    const live = MAP_PIECES.live || { trees: [], logs: [], rocks: [] };
    if (obj.name === 'pine') { const tree = live.trees.find((t) => t.id === obj.entity); return tree && tree.state === 'standing' ? { tool: 'axe', style: 'side', tree, sides: () => viewOrder('pine').map((a) => (a * 180) / Math.PI), alive: () => tree.state === 'standing', hit: (from) => chopTree(scene, tree, clock, from), at: tree.position } : null; }
    if (obj.name === 'fallen-log') { const log = live.logs.find((l) => l.id === obj.entity); return log && !log.broken ? { tool: 'axe', style: 'down', alive: () => !log.broken, hit: (from) => hitFallenLog(scene, log, clock, from), at: log.position } : null; }
    if (obj.name === 'ore-rock') { const rock = live.rocks.find((r) => r.id === obj.entity); return rock && !rock.broken ? { tool: 'pickaxe', style: obj.top - obj.at[1] > 0.75 ? 'high' : 'down', alive: () => !rock.broken, hit: (from) => hitRock(scene, rock, clock, from), at: rock.position } : null; }
    return { seat: seatTop(obj) };
  };
  const seatPlanFor = (obj, top, spot) => {
    const t = scene.world.get(obj.entity, 'transform'), asset = scene.world.get(obj.entity, 'model')?.asset, b = asset?.bounds, s = typeof t.scale === 'number' ? t.scale : 1;
    const radius = (asset?.params?.radius ?? 0.19) * s;
    if (obj.name !== 'log') return motion.seatPlan(top, Math.atan2(spot[0] - top[0], spot[2] - top[2]), { entity: obj.entity, radius, base: SEAT.flare });
    const yaw = ((t.rotation?.[1] || 0) * Math.PI) / 180, ax = [Math.cos(yaw), -Math.sin(yaw)], half = Math.max(0, (b ? (b.max[0] - b.min[0]) * s : 1) / 2 - SEAT.end);
    const u = Math.max(-half, Math.min(half, (spot[0] - t.position[0]) * ax[0] + (spot[2] - t.position[2]) * ax[1]));
    const at = [t.position[0] + ax[0] * u, top[1], t.position[2] + ax[1] * u], n = [Math.sin(yaw), Math.cos(yaw)], side = (spot[0] - at[0]) * n[0] + (spot[2] - at[2]) * n[1] >= 0 ? 1 : -1;
    const h = ph.raycast([at[0], at[1] + 2, at[2]], [0, -1, 0], 3, { exclude: [ctrl], filter: notBound, triggers: false });
    return motion.seatPlan([at[0], h ? h.point[1] : top[1], at[2]], Math.atan2(n[0] * side, n[1] * side), { entity: obj.entity, radius });
  };
  const standSpot = (obj, stand, y) => {
    const base = Math.atan2(ctrl.position[0] - obj.at[0], ctrl.position[2] - obj.at[2]);
    for (let i = 0; i < 2 * APPROACH.tries; i++) {
      const a = base + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * (Math.PI / APPROACH.tries);
      const goal = [obj.at[0] + Math.sin(a) * stand, y, obj.at[2] + Math.cos(a) * stand], n = nav.nearest(goal);
      if (!n || Math.hypot(n.point[0] - goal[0], n.point[2] - goal[2]) > APPROACH.slack) continue;
      if (nav.findPath(ctrl.position, n.point).status === 'complete') return n.point;
    }
    return null;
  };
  const level = (p) => { const h = ph.raycast([p[0], p[1] + 1, p[2]], [0, -1, 0], 2, { exclude: [ctrl], filter: notBound, triggers: false }); return !h || h.normal[1] >= APPROACH.flat.normal; };
  const viewPlan = (obj, task, stand, y) => {
    const order = viewOrder(obj.name), near = order.filter((b) => Math.abs(wrap(b - order[0])) <= (APPROACH.flat.within * Math.PI) / 180);
    for (const a of [...near.map((b) => [b, true]), ...order.map((b) => [b, false])]) {
      const goal = [obj.at[0] + Math.sin(a[0]) * stand, y, obj.at[2] + Math.cos(a[0]) * stand], g = nav.nearest(goal);
      if (!g || Math.hypot(g.point[0] - goal[0], g.point[2] - goal[2]) > APPROACH.slack) continue;
      const plan = strikePlan(scene, { entity: obj.entity, at: obj.at, from: g.point, kind: task.tool, style: task.style, ground: g.point[1] }), n = plan && nav.nearest(plan.spot);
      if (!n || Math.hypot(n.point[0] - plan.spot[0], n.point[2] - plan.spot[2]) > APPROACH.slack || (a[1] && !level(n.point))) continue;
      if (nav.findPath(ctrl.position, n.point).status === 'complete') return { spot: n.point, point: plan.point };
    }
    return null;
  };
  let arriving = null;
  const arrive = (ok) => { const r = arriving; arriving = null; r?.(ok); };
  const go = async (spot, face, { near = false } = {}) => {
    arrive(false);
    let ok = walkTo(spot, face, true);
    if (!ok && near) { await nav.whenReady(); ok = walkTo(spot, face, true); }
    if (!ok) return false;
    return new Promise((res) => { arriving = res; state.task = { arrive: true }; });
  };
  const worker = motion.worker = makeWorker(scene, { gear, go, here: () => ctrl.position });
  motion.workOn = (entity) => { const t = scene.world.get(entity, 'transform'); worker.cancel(); arrive(false); clickHit({ entity, point: t.position.slice(), normal: [0, 1, 0] }); };
  const run = (task) => {
    if (task.arrive) return arrive(true);
    if (task.seat) return motion.sit(task.seat);
  };
  const planFor = (obj, task) => (from) => {
    const ahead = task.tree ? (() => { const d = Math.hypot(from[0] - obj.at[0], from[2] - obj.at[2]) || 1; return [obj.at[0] + (from[0] - obj.at[0]) / d * 2, from[1], obj.at[2] + (from[2] - obj.at[2]) / d * 2]; })() : null;
    if (ahead) return strikePlan(scene, { entity: obj.entity, at: obj.at, from: ahead, kind: task.tool, style: task.style, ground: obj.at[1] });
    if (obj.name === 'ore-rock') return viewPlan(obj, task, obj.radius + WALK.radius + 0.1, from[1]);
    const spot = standSpot(obj, obj.radius + WALK.radius + 0.1, from[1]);
    if (!spot) return null;
    const plan = strikePlan(scene, { entity: obj.entity, at: obj.at, from: spot, kind: task.tool, style: task.style, ground: spot[1] });
    const n = plan && nav.nearest(plan.spot);
    return n && Math.hypot(n.point[0] - plan.spot[0], n.point[2] - plan.spot[2]) < APPROACH.slack ? { spot: n.point, point: plan.point } : null;
  };
  const click = (x, y) => {
    const hit = pickAt(x, y);
    if (!hit) return;
    worker.cancel();
    arrive(false);
    if (gear.busy) { state.queued = hit; return; }
    clickHit(hit);
  };
  const clickHit = (hit) => {
    state.task = null;
    if (motion.seated) state.wait = motion.stand();
    let obj = thing(hit);
    if (obj) {
      const task = taskFor(obj), seat = !!task?.seat;
      if (!task) return refuse(obj.at);
      if (obj.name === 'fallen-log') {
        const log = (MAP_PIECES.live?.logs || []).find((l) => l.id === obj.entity), yaw = (log.yaw * Math.PI) / 180, ax = [Math.cos(yaw), -Math.sin(yaw)], half = log.params.length / 2 - 0.4;
        const u = Math.max(-half, Math.min(half, (ctrl.position[0] - obj.at[0]) * ax[0] + (ctrl.position[2] - obj.at[2]) * ax[1]));
        obj = { ...obj, at: [obj.at[0] + ax[0] * u, obj.at[1], obj.at[2] + ax[1] * u], radius: log.params.radius + 0.05 };
        task.at = obj.at;
      }
      if (task.tool) {
        if (!planFor(obj, task)(ctrl.position)) return refuse(obj.at);
        return worker.start({ ...task, entity: obj.entity, plan: planFor(obj, task) });
      }
      let spot = standSpot(obj, obj.radius + WALK.radius + SEAT.gap, hit.point[1]);
      if (!spot) return refuse(obj.at);
      const plan = seatPlanFor(obj, task.seat, spot);
      if (!walkTo(spot, plan.face)) return refuse(obj.at);
      motion.holdSeat(plan);
      state.path.push(plan.approach);
      state.task = { seat: plan };
      return;
    }
    if (isExit(hit.point)) return leave(hit.point);
    if (hit.normal[1] < Math.cos((WALK.maxSlope * Math.PI) / 180) || !walkTo(hit.point, null)) refuse(hit.point);
  };
  const hover = () => {
    const obj = thing(pickAt(input.mouse.x, input.mouse.y));
    const canvas = scene.engine.canvas;
    if (canvas) canvas.style.cursor = obj ? 'pointer' : 'default';
    state.hover = obj;
    if (!obj) { glowT.scale = 0.001; glowT.position[1] = -50; return; }
    glowT.position[0] = obj.at[0]; glowT.position[1] = obj.at[1] + 0.02; glowT.position[2] = obj.at[2];
    glowT.scale = obj.radius + 0.25;
  };

  const steer = (dt) => {
    const was = state.last || ctrl.position.slice(), n = Math.max(1, Math.ceil(dt / WALK.step - 1e-6));
    const got = Math.hypot(ctrl.position[0] - was[0], ctrl.position[2] - was[2]) / dt;
    state.last = ctrl.position.slice();
    for (let i = 0; i < n; i++) steerStep(dt / n);
    state.stuck = state.path && state.pushing && got < WALK.stall.speed ? (state.stuck || 0) + dt : 0;
    if (state.stuck > WALK.stall.seconds) { state.path = null; state.stuck = 0; state.vx = 0; state.vz = 0; if (state.task?.arrive) { state.task = null; arrive(false); } }
  };
  const steerStep = (dt) => {
    const p = ctrl.position;
    let wx = 0, wz = 0, slow = WALK.speed;
    if (state.wait > 0) state.wait -= dt;
    if (WALK.keys) {
      const [ix, iy] = input.vector('move');
      if (ix || iy) { state.path = null; wx = ix * WALK.speed; wz = -iy * WALK.speed; }
    }
    if (state.path && !(state.wait > 0)) {
      const pts = state.path;
      while (state.at < pts.length - 1 && Math.hypot(pts[state.at][0] - p[0], pts[state.at][2] - p[2]) < WALK.corner) state.at++;
      const c = pts[state.at];
      let left = Math.hypot(c[0] - p[0], c[2] - p[2]);
      for (let i = state.at; i < pts.length - 1; i++) left += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][2] - pts[i][2]);
      if (left < WALK.arrive || (state.task && !state.task.seat && left < 0.3 && Math.hypot(state.vx, state.vz) < 0.35)) { state.path = null; if (state.speak) { state.speak = false; say(STORY, 'story'); } }
      else {
        slow = pace(state, left);
        const d = Math.hypot(c[0] - p[0], c[2] - p[2]) || 1;
        wx = ((c[0] - p[0]) / d) * slow; wz = ((c[2] - p[2]) / d) * slow;
      }
    }
    const moving = wx || wz;
    const slowing = moving && Math.hypot(wx, wz) < Math.hypot(state.vx, state.vz);
    const k = damp(moving ? WALK.accelerate * (slowing ? WALK.brakeFollow : 1) : WALK.accelerate * (state.task ? 4 : 1.6), dt);
    const before = Math.hypot(state.vx, state.vz);
    state.vx += (wx - state.vx) * k;
    state.vz += (wz - state.vz) * k;
    limitSpeed(state, before, dt, moving);
    state.vy = ctrl.grounded ? -1 : state.vy - WALK.gravity * dt;
    ctrl.move([state.vx * dt, state.vy * dt, state.vz * dt], dt);
    state.pushing = Math.hypot(wx, wz) > 0.3;
    const sp = Math.hypot(state.vx, state.vz);
    state.went = (state.went || 0) + sp * dt;
    if (sp > 0.15) state.yaw += wrap(Math.atan2(state.vx, state.vz) - state.yaw) * damp(WALK.turn, dt);
    else if (state.face != null && motion.steerFace()) state.yaw += wrap(state.face - state.yaw) * damp(WALK.turn * (state.task ? 1.4 : 0.7), dt);
  };

  const spring = (i, goal, rate, dt) => {
    const l = state.look, v = state.lookV, e = goal - l[i];
    v[i] += (rate * rate * e - 2 * rate * v[i]) * dt;
    l[i] += v[i] * dt;
  };
  const place = (dt) => {
    const [px, py, pz] = ctrl.position;
    const tx = clamp(px, FOLLOW.bounds.x), tz = clamp(pz, FOLLOW.bounds.z), ty = py + FOLLOW.lookHeight;
    if (!state.look) { state.look = [tx, ty, tz]; state.lookV = [0, 0, 0]; }
    const l = state.look;
    if (dt > 0) {
      const ex = tx - l[0], ez = tz - l[2], e = Math.hypot(ex, ez), k = e > FOLLOW.deadZone ? (e - FOLLOW.deadZone) / e : 0;
      spring(0, l[0] + ex * k, FOLLOW.settle, dt);
      spring(2, l[2] + ez * k, FOLLOW.settle, dt);
      spring(1, ty, FOLLOW.heightSettle, dt);
    }
    view[0] = l[0] + FOLLOW.offset[0]; view[1] = l[1] + FOLLOW.offset[1]; view[2] = l[2] + FOLLOW.offset[2];
    lookAt[0] = l[0]; lookAt[1] = l[1]; lookAt[2] = l[2];
    scene.engine.camera.position = view;
    scene.engine.camera.lookAt(lookAt);
  };

  const effects = (dt) => {
    if (state.mark >= 0) {
      state.mark -= dt;
      const u = Math.max(0, state.mark / MARK.seconds);
      markT.scale = state.mark > 0 ? MARK.radius * (0.4 + 0.6 * Math.sin(u * Math.PI * 0.5 + 0.4)) * u ** 0.3 : 0.001;
      if (state.mark <= 0) markT.position[1] = -50;
    }
    if (bubble && state.bubble >= 0) {
      state.bubble -= dt;
      if (state.bubble <= 0) bubble.classList.remove('on');
      const s = scene.toScreen(id, { offset: [0, BUBBLE.height, 0] });
      if (s && s.onScreen) bubble.style.transform = `translate(${s.clientX}px, ${s.clientY}px) translate(-50%, -100%) scale(${state.bubble > 0 ? 1 : 0.85})`;
    }
  };

  scene.system((w, dt) => {
    if (dt <= 0) return;
    motion.beforeSteer(dt);
    const dr = motion.drift(); if (dr[0] || dr[2]) ctrl.move([dr[0], 0, dr[2]], dt);
    steer(dt);
    if (state.task && !state.path && Math.hypot(state.vx, state.vz) < 0.5 && (state.face == null || motion.ready(state.face))) { const t = state.task; state.task = null; run(t); }
    tr.position[0] = ctrl.position[0]; tr.position[1] = ctrl.position[1]; tr.position[2] = ctrl.position[2];
    tr.rotation[1] = (state.yaw * 180) / Math.PI;
  }, 10);

  scene.camera({ fov: FOLLOW.fov });
  scene.controller({
    pointerLock: false,
    update(dt, inp) {
      if (dt <= 0) return place(0);
      if (state.ready) {
        if (inp.pressed('point')) {
          const a = inp.action('point');
          const tap = a.device === 'touch' && inp.gestures.find((g) => g.type === 'tap');
          if (tap) click(tap.x, tap.y); else click(inp.mouse.x, inp.mouse.y);
        } else if (inp.lastDevice !== 'touch') hover();
      }
      if (state.queued && !gear.busy) { const h = state.queued; state.queued = null; clickHit(h); }
      place(dt);
      effects(dt);
    },
  });
  place(0);
  return { id, ctrl, nav, state, click };
}
