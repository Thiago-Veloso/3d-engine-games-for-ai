import { SHARD } from './mining.js';
import { pineSkirt } from '../assets/pine.js';

export const CHOP = {
  hitsToFell: 4,
  sway: { impulse: 0.55, stiffness: 30, damping: 4.5, max: 0.22 },
  chips: { count: 14, size: 0.06, life: 0.7, speed: 3, gravity: 11, upward: 1.2, color: '#c9a06a' },
  needles: { count: 10, size: 0.14, life: 2.4, speed: 0.9, gravity: 1.2, color: '#4f8460' },
  stump: 0.36,
  fall: { start: 0.06, gravityScale: 1.35, rest: 82, bounce: 0.28, minBounce: 0.25 },
  dust: { count: 18, size: 0.3, life: 1.3, speed: 1.2, growth: 2.4, opacity: 0.3, color: '#c2bdac' },
  logs: [8, 10],
  linger: 1.5,
  sink: 2.4,
};

export const TRIM = {
  sectors: 8,
  swipe: 90,
  trunk: 0.3,
  fall: { time: 0.5, drop: 0.38, out: 0.35, tilt: 28, rest: 1.4, sink: 1.6, depth: 0.7 },
  needles: { count: 16, size: 0.12, life: 2.2, speed: 1.1, gravity: 1.4, color: '#4f8460' },
  dust: { count: 8, size: 0.2, life: 0.9, speed: 0.6, growth: 1.6, opacity: 0.22, color: '#8fa47a' },
};

const qAxis = (axis, angle) => { const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]; };
const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qRot = (q, v) => {
  const [x, y, z, w] = q, ix = w * v[0] + y * v[2] - z * v[1], iy = w * v[1] + z * v[0] - x * v[2], iz = w * v[2] + x * v[1] - y * v[0], iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
};

export async function placeChoppable(scene, kit, { position, yaw = 0, params = {}, onLand }) {
  const p = { seed: 1, height: 6.5, ...params };
  const asset = await scene.asset('pine', p);
  const stump = await scene.asset('stump', { seed: p.seed, radius: 0.14 + p.height * 0.014 });
  const logs = await Promise.all([0, 1, 2, 3].map((i) => scene.asset('log', { seed: p.seed * 5 + i, radius: 0.12 + p.height * 0.01, length: 0.75 + (i % 2) * 0.2 })));
  const id = scene.add(asset, { position, rotation: [0, yaw, 0], static: false });
  const n = TRIM.sectors, w = 360 / n;
  const [crown, ...pieces] = await Promise.all([scene.asset('pine', { ...p, part: 'crown' }), ...Array.from({ length: n }, (_, i) => scene.asset('pine', { ...p, part: [i * w, (i + 1) * w] }))]);
  scene.setAsset(id, crown);
  const sectors = pieces.map((a, i) => ({ i, id: scene.add(a, { position, rotation: [0, yaw, 0], static: false, collider: false }), on: true }));
  return { id, position, yaw, params: p, stumpAsset: stump, logAssets: logs, hits: 0, tilt: [0, 0], vel: [0, 0], state: 'standing', onLand, rnd: kit.noise.rng(p.seed * 41 + 9), skirt: pineSkirt(p, kit), sectors, falling: [] };
}

const wrapDeg = (a) => ((a % 360) + 360) % 360;
const sectorAt = (tree, worldDeg) => Math.floor(wrapDeg(worldDeg - tree.yaw) / (360 / TRIM.sectors));

export function untrimmed(tree, fromDeg, span = 180) {
  if (!tree.sectors?.length) return true;
  const w = 360 / TRIM.sectors;
  for (let a = fromDeg - span / 2 + w / 2; a < fromDeg + span / 2; a += w) if (tree.sectors[sectorAt(tree, a)]?.on) return true;
  return false;
}

export function trimTree(scene, tree, time, from, [a0, a1]) {
  if (tree.state !== 'standing' || !tree.sectors?.length) return [];
  const w = 360 / TRIM.sectors, cut = [];
  for (const s of tree.sectors) {
    const mid = tree.yaw + (s.i + 0.5) * w, d = wrapDeg(mid - a0);
    if (s.on && d < wrapDeg(a1 - a0)) cut.push(s);
  }
  const sk = tree.skirt || { R: 1.5, y: 2.2, drop: 1.8, low: 0.5 };
  for (const s of cut) {
    s.on = false;
    const mid = (tree.yaw + (s.i + 0.5) * w) * Math.PI / 180, dir = [Math.sin(mid), Math.cos(mid)];
    const t = scene.world.get(s.id, 'transform');
    tree.falling.push({ id: s.id, t0: tree.clock ? tree.clock.clock : time, dir, pivot: [dir[0] * sk.R * 0.25, sk.y - sk.drop * 0.55, dir[1] * sk.R * 0.25], base: t.position.slice(), q0: t.rotation.slice() });
    const at = [tree.position[0] + dir[0] * sk.R * 0.6, tree.position[1] + sk.low + sk.drop * 0.25, tree.position[2] + dir[1] * sk.R * 0.6], n = TRIM.needles, du = TRIM.dust;
    scene.world.create({ particles: { kind: 'burst', position: at, count: n.count, size: n.size, life: n.life, speed: n.speed, spread: sk.R * 0.35, gravity: n.gravity, color: n.color, upward: 0.6, wobble: 0.9, seed: s.i * 19 + tree.hits * 7 + 3, shader: SHARD } });
    scene.world.create({ particles: { kind: 'burst', position: [at[0], tree.position[1] + 0.15, at[2]], count: du.count, size: du.size, life: du.life, speed: du.speed, gravity: -0.2, color: du.color, opacity: du.opacity, growth: du.growth, upward: 0.4, seed: s.i * 23 + 5 } });
  }
  if (!tree.trunkOnly && !untrimmed(tree, Math.atan2(from[0], from[2]) * 180 / Math.PI, 150)) {
    tree.trunkOnly = true;
    for (const c of scene.colliders(tree.id) || []) c.enabled = false;
    tree.trunkCollider = scene.addCollider({ type: 'cylinder', radius: TRIM.trunk, height: tree.params.height * 0.8 }, { position: tree.position.slice() }, tree.id);
  }
  return cut;
}

function updateFalling(scene, tree, time) {
  const F = TRIM.fall;
  tree.falling = tree.falling.filter((f) => {
    const t = scene.world.get(f.id, 'transform'), u = time - f.t0;
    if (!t) return false;
    if (u > F.time + F.rest + F.sink) { t.position = [t.position[0], -60, t.position[2]]; return false; }
    const k = Math.min(1, u / F.time), e = k * k, sink = u > F.time + F.rest ? (u - F.time - F.rest) / F.sink : 0, es = sink * sink * (3 - 2 * sink);
    const axis = [f.dir[1], 0, -f.dir[0]], q = qMul(qAxis(axis, (F.tilt * Math.PI / 180) * Math.sqrt(k)), f.q0), P = f.pivot, rp = qRot(qMul(q, [-f.q0[0], -f.q0[1], -f.q0[2], f.q0[3]]), P);
    t.position = [f.base[0] + P[0] - rp[0] + f.dir[0] * F.out * k, f.base[1] + P[1] - rp[1] - F.drop * e - F.depth * es, f.base[2] + P[2] - rp[2] + f.dir[1] * F.out * k];
    t.rotation = q;
    return true;
  });
}

function pose(scene, tree, q, pivotY) {
  const tr = scene.world.get(tree.id, 'transform');
  if (!tr) return;
  const P = [0, pivotY, 0];
  const rp = qRot(q, P);
  tr.position = [tree.position[0] + P[0] - rp[0], tree.position[1] + P[1] - rp[1] - (tree.sunk || 0), tree.position[2] + P[2] - rp[2]];
  tr.rotation = q;
  if (tree.sectors) for (const s of tree.sectors) if (s.on) { const st = scene.world.get(s.id, 'transform'); if (st) { st.position = tr.position.slice(); st.rotation = q.slice(); } }
}

const yawQ = (yaw) => qAxis([0, 1, 0], (yaw * Math.PI) / 180);

export function chopTree(scene, tree, time, from = [0, 0, 1]) {
  if (tree.state !== 'standing') return;
  tree.hits++;
  const fl = Math.hypot(from[0], from[2]) || 1;
  const away = [-from[0] / fl, -from[2] / fl];
  const s = CHOP.sway;
  tree.vel[0] += away[0] * s.impulse; tree.vel[1] += away[1] * s.impulse;
  const H = tree.params.height;
  const point = [tree.position[0] + from[0] / fl * 0.25, tree.position[1] + 0.8, tree.position[2] + from[2] / fl * 0.25];
  const c = CHOP.chips;
  scene.world.create({ particles: { kind: 'burst', position: point, count: c.count, size: c.size, life: c.life, speed: c.speed, gravity: c.gravity, color: c.color, upward: c.upward, seed: tree.hits * 13, shader: SHARD } });
  const n = CHOP.needles;
  scene.world.create({ particles: { kind: 'burst', position: [tree.position[0], tree.position[1] + H * 0.55, tree.position[2]], count: n.count, size: n.size, life: n.life, speed: n.speed, spread: H * 0.12, gravity: n.gravity, color: n.color, upward: 0.4, wobble: 0.8, seed: tree.hits * 17, shader: SHARD } });
  if (tree.hits >= CHOP.hitsToFell) fell(scene, tree, time, away);
}

function fell(scene, tree, time, dir) {
  tree.state = 'falling';
  tree.fallDir = dir;
  tree.theta = Math.max(CHOP.fall.start, Math.hypot(...tree.tilt));
  tree.omega = 0.15;
  for (const c of scene.colliders(tree.id) || []) c.enabled = false;
  if (tree.trunkCollider) { scene.removeCollider(tree.trunkCollider); tree.trunkCollider = null; }
  tree.stumpId = scene.add(tree.stumpAsset, { position: tree.position, rotation: [0, tree.rnd.range(0, 360), 0] });
}

function land(scene, tree, time) {
  tree.state = 'down';
  tree.landedAt = time;
  const H = tree.params.height, r = tree.rnd, d = tree.fallDir;
  const along = (t) => [tree.position[0] + d[0] * H * t, tree.position[1], tree.position[2] + d[1] * H * t];
  const dust = CHOP.dust;
  for (const t of [0.25, 0.5, 0.75]) scene.world.create({ particles: { kind: 'burst', position: along(t), count: dust.count, size: dust.size, life: dust.life, speed: dust.speed, gravity: -0.3, color: dust.color, opacity: dust.opacity, growth: dust.growth, upward: 0.5, seed: Math.round(t * 100) } });
  const count = Math.round(r.range(CHOP.logs[0], CHOP.logs[1] + 0.49));
  const side = [-d[1], d[0]];
  tree.logs = [];
  for (let i = 0; i < count; i++) {
    const t = 0.1 + (i / count) * 0.62;
    const off = (i % 2 ? 1 : -1) * r.range(0.25, 0.7);
    const at = along(t);
    const yawDeg = (Math.atan2(d[0], d[1]) * 180) / Math.PI + 90 + r.range(-20, 20);
    const id = scene.add(tree.logAssets[i % tree.logAssets.length], { position: [at[0] + side[0] * off, 0.5, at[2] + side[1] * off], rotation: qMul(yawQ(yawDeg), [0, 0, 0, 1]), static: false });
    scene.physics.body(id, { type: 'dynamic', velocity: [side[0] * off * 1.5, r.range(2.2, 3.2), side[1] * off * 1.5], angularVelocity: [r.range(-2, 2), r.range(-3, 3), r.range(-2, 2)], angularDamping: 0.5 });
    tree.logs.push(id);
  }
  tree.onLand?.({ position: along(0.5), strength: Math.min(1, H / 8) });
}

export function updateTree(scene, tree, time, dt) {
  const s = CHOP.sway;
  const H = tree.params.height;
  if (tree.falling?.length) updateFalling(scene, tree, time);
  if (tree.state === 'standing') {
    for (let k = 0; k < 2; k++) {
      tree.vel[k] += (-s.stiffness * tree.tilt[k] - s.damping * tree.vel[k]) * dt;
      tree.tilt[k] = Math.max(-s.max, Math.min(s.max, tree.tilt[k] + tree.vel[k] * dt));
    }
    const a = Math.hypot(...tree.tilt);
    const q = a > 1e-5 ? qMul(qAxis([tree.tilt[1] / a, 0, -tree.tilt[0] / a], a), yawQ(tree.yaw)) : yawQ(tree.yaw);
    return pose(scene, tree, q, 0);
  }
  const d = tree.fallDir;
  const axis = [d[1], 0, -d[0]];
  if (tree.state === 'falling' || tree.state === 'down' && !tree.settled) {
    const f = CHOP.fall;
    const L = H * 0.55;
    tree.omega += (1.5 * 9.81 / L) * Math.sin(tree.theta) * f.gravityScale * dt * (tree.state === 'down' ? 1 : 1);
    tree.theta += tree.omega * dt;
    const rest = (f.rest * Math.PI) / 180;
    if (tree.theta >= rest) {
      tree.theta = rest;
      if (tree.state === 'falling') land(scene, tree, time);
      if (Math.abs(tree.omega) < f.minBounce) { tree.omega = 0; tree.settled = true; }
      else tree.omega = -tree.omega * f.bounce;
    }
  }
  if (tree.state === 'down') {
    const t = time - tree.landedAt - CHOP.linger;
    if (t > 0) {
      const k = Math.min(1, t / CHOP.sink), e = k * k * (3 - 2 * k);
      tree.sunk = e * H * 0.32;
      if (k >= 1 && !tree.gone) { for (const e of [tree.id, ...(tree.sectors || []).filter((x) => x.on).map((x) => x.id)]) { const tt = scene.world.get(e, 'transform'); if (tt) tt.position = [tt.position[0], -60, tt.position[2]]; } tree.gone = true; return; }
    }
  }
  if (!tree.gone) pose(scene, tree, qMul(qAxis(axis, tree.theta), yawQ(tree.yaw)), CHOP.stump);
}

export function fallBenders(tree) {
  return (time) => {
    if (!tree.fallDir || tree.gone || tree.state === 'standing') return null;
    const H = tree.params.height, d = tree.fallDir, s = Math.sin(tree.theta);
    if (s < 0.7) return null;
    return [tree.position[0] + d[0] * H * 0.45 * s, 0, tree.position[2] + d[1] * H * 0.45 * s];
  };
}

const KEEP = ['hits', 'tilt', 'vel', 'state', 'fallDir', 'theta', 'omega', 'landedAt', 'sunk', 'settled', 'gone', 'stumpId', 'logs', 'sectors', 'falling', 'trunkOnly'];

export function choppingSystem(scene, trees) {
  const C = { clock: 0 };
  for (const t of trees) t.clock = C;
  scene.state?.register?.('pines', {
    save: () => ({ clock: C.clock, trees: trees.map((t) => JSON.parse(JSON.stringify(Object.fromEntries(KEEP.map((k) => [k, t[k] ?? null]))))) }),
    load: (saved) => { C.clock = saved.clock; saved.trees.forEach((v, i) => {
      const t = trees[i];
      if (t.trunkCollider) { scene.removeCollider(t.trunkCollider); t.trunkCollider = null; }
      Object.assign(t, JSON.parse(JSON.stringify(v)), { falling: (v.falling || []).map((f) => ({ ...f })) });
      for (const c of scene.colliders(t.id) || []) c.enabled = t.state === 'standing' && !t.trunkOnly;
      if (t.trunkOnly && t.state === 'standing') t.trunkCollider = scene.addCollider({ type: 'cylinder', radius: TRIM.trunk, height: t.params.height * 0.8 }, { position: t.position.slice() }, t.id);
    }); },
  });
  return scene.system((world, dt) => { C.clock += dt; for (const t of trees) updateTree(scene, t, C.clock, Math.min(dt, 1 / 30)); });
}
