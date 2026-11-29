import { oreChunks } from '../assets/ore-rock.js';

export const MINING = {
  hitsToBreak: 4,
  shake: { amount: 0.035, squash: 0.07, decay: 16, freq: 46 },
  chips: { count: 14, size: 0.07, life: 0.75, speed: 3.2, gravity: 12, upward: 1.6 },
  slump: { speed: [0.05, 0.35], up: [0, 0.5], spin: 2 },
  fly: { count: [2, 3], speed: [1.2, 1.8], up: [2.0, 2.8], spin: 6 },
  dust: { count: 26, size: 0.2, life: 1.1, speed: 1.4, growth: 2.2, opacity: 0.28, color: '#c2bdac' },
  linger: 1.5,
  sinkTime: 0.9,
  sinkStagger: 0.18,
  smallLinger: 1.0,
  drops: { copper: { copper: [2, 4], stone: [1, 2] }, none: { stone: [2, 3] } },
};

const STONE_CHIP = '#8f978a';
const COPPER_CHIP = '#e08a3c';
export const SHARD = {
  color: 'let q0 = uv - vec2f(0.5); let ang = rnd.x * 6.2831; let q = vec2f(q0.x * cos(ang) - q0.y * sin(ang), q0.x * sin(ang) + q0.y * cos(ang)); if (abs(q.x) * (1.4 + rnd.y) + abs(q.y) > 0.42 || q.y < -0.3 + rnd.z * 0.2) { a = 0.0; } col *= 0.8 + 0.4 * rnd.y;',
};

const rotY = (v, yaw) => { const a = yaw * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };

export async function placeMineable(scene, kit, { position, yaw = 0, params = {} }) {
  const p = { seed: 1, size: 1.15, ore: 'none', ...params };
  const stages = await Promise.all([0, 1, 2, 3].map((crack) => scene.asset('ore-rock', { ...p, crack })));
  const sites = oreChunks(p, kit);
  const chunkAssets = Promise.all(sites.map((_, i) => scene.asset('ore-rock', { ...p, chunk: i })));
  const rnd = kit.noise.rng(p.seed * 97 + 3);
  const drops = [];
  for (const [kind, range] of Object.entries(MINING.drops[p.ore === 'copper' ? 'copper' : 'none'])) {
    const n = Math.round(rnd.range(range[0], range[1] + 0.49));
    for (let i = 0; i < n; i++) drops.push(scene.asset('ore-nugget', { seed: p.seed * 10 + drops.length, kind }));
  }
  const id = scene.add(stages[0], { position, rotation: [0, yaw, 0], static: false });
  return { id, position, yaw, params: p, sites, stages, chunkAssets: await chunkAssets, dropAssets: await Promise.all(drops), hits: 0, hitAt: -1, broken: false, rnd };
}

function shakeRock(scene, rock, time) {
  const t = rock.hitAt < 0 ? 1e3 : time - rock.hitAt;
  const { amount, squash, decay, freq } = MINING.shake;
  const env = Math.exp(-t * decay);
  const wob = Math.sin(t * freq) * env;
  const sq = squash * env * Math.cos(t * freq * 0.8);
  const tr = scene.world.get(rock.id, 'transform');
  tr.position = [rock.position[0] + wob * amount, rock.position[1], rock.position[2] + wob * amount * 0.5];
  tr.rotation = [wob * 2, rock.yaw, wob * 1.2];
  tr.scale = [1 + sq * 0.5, 1 - sq, 1 + sq * 0.5];
}

export function hitRock(scene, rock, time, from = [0, 0, 1]) {
  if (rock.broken) return;
  rock.hits++;
  rock.hitAt = time;
  const size = rock.params.size;
  const fl = Math.hypot(from[0], from[2]) || 1;
  const point = [rock.position[0] + from[0] / fl * size * 0.45, rock.position[1] + size * 0.6, rock.position[2] + from[2] / fl * size * 0.45];
  const c = MINING.chips;
  const chip = (color, count, seed) => scene.world.create({ particles: { kind: 'burst', position: point, count, size: c.size, life: c.life, speed: c.speed, gravity: c.gravity, color, upward: c.upward, seed, shader: SHARD } });
  chip(STONE_CHIP, c.count, rock.hits * 7 + rock.params.seed);
  if (rock.params.ore === 'copper') chip(COPPER_CHIP, 6, rock.hits * 11 + rock.params.seed);
  if (rock.hits >= MINING.hitsToBreak) return breakRock(scene, rock, time);
  scene.setAsset(rock.id, rock.stages[Math.min(rock.hits, rock.stages.length - 1)]);
}

function breakRock(scene, rock, time) {
  rock.broken = true;
  rock.brokeAt = time;
  const { size } = rock.params;
  const r = rock.rnd;
  const ph = scene.physics;
  scene.world.get(rock.id, 'transform').position = [rock.position[0], rock.position[1] - 50, rock.position[2]];
  for (const c of scene.colliders(rock.id) || []) c.enabled = false;
  const near = rock.sites.map((p, i) => Math.min(...rock.sites.filter((_, j) => j !== i).map((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]))) - p[1] * 0.2);
  const order = rock.sites.map((s, i) => i).sort((a, b) => near[a] - near[b]);
  rock.near = near;
  const fliers = rock.fliers = new Set(order.slice(0, Math.round(r.range(MINING.fly.count[0], MINING.fly.count[1] + 0.49))));
  rock.chunks = rock.sites.map((site, i) => {
    const at = rotY(site, rock.yaw);
    const id = scene.add(rock.chunkAssets[i], { position: [rock.position[0] + at[0], rock.position[1] + at[1], rock.position[2] + at[2]], rotation: [0, rock.yaw, 0], static: false });
    const m = fliers.has(i) ? MINING.fly : MINING.slump;
    const l = Math.hypot(at[0], at[2]) || 1;
    const speed = r.range(m.speed[0], m.speed[1]);
    const body = ph.body(id, {
      type: 'dynamic',
      velocity: [at[0] / l * speed, r.range(m.up[0], m.up[1]), at[2] / l * speed],
      angularVelocity: [r.range(-m.spin, m.spin), r.range(-m.spin, m.spin), r.range(-m.spin, m.spin)],
      linearDamping: 0.1, angularDamping: 0.5,
    });
    return { id, body };
  });
  const d = MINING.dust;
  scene.world.create({ particles: { kind: 'burst', position: [rock.position[0], rock.position[1] + size * 0.3, rock.position[2]], count: d.count, size: d.size, life: d.life, speed: d.speed, gravity: -0.4, color: d.color, opacity: d.opacity, growth: d.growth, upward: 0.6, seed: rock.params.seed } });
  rock.drops = rock.dropAssets.map((asset, i) => {
    const a = r.range(0, Math.PI * 2);
    const id = scene.add(asset, { position: [rock.position[0] + Math.cos(a) * 0.2, rock.position[1] + size * 0.55, rock.position[2] + Math.sin(a) * 0.2], static: false });
    ph.body(id, { type: 'dynamic', velocity: [Math.cos(a) * r.range(1.0, 1.8), r.range(3.4, 4.4), Math.sin(a) * r.range(1.0, 1.8)], angularVelocity: [r.range(-7, 7), r.range(-7, 7), r.range(-7, 7)], angularDamping: 0.6 });
    return id;
  });
}

export function updateRock(scene, rock, time) {
  if (!rock.broken) return shakeRock(scene, rock, time);
  if (rock.gone) return;
  const t = time - rock.brokeAt - MINING.linger;
  if (t < 0) return;
  if (!rock.fading) {
    rock.fading = true;
    const big = rock.chunks.map(({ id }, i) => i).sort((a, b) => rock.near[b] - rock.near[a]);
    rock.fadeFrom = rock.chunks.map(({ id, body }) => {
      body.remove();
      const tr = scene.world.get(id, 'transform');
      return { position: [...tr.position], scale: Array.isArray(tr.scale) ? [...tr.scale] : [tr.scale, tr.scale, tr.scale] };
    });
    big.forEach((i, order) => { rock.fadeFrom[i].start = order * MINING.sinkStagger + (rock.fliers.has(i) ? MINING.smallLinger : 0); });
  }
  let done = true;
  rock.chunks.forEach(({ id }, i) => {
    const f = rock.fadeFrom[i];
    if (f.done) return;
    const k = Math.min(1, Math.max(0, (t - f.start) / MINING.sinkTime));
    const e = k * k * (3 - 2 * k);
    const tr = scene.world.get(id, 'transform');
    tr.scale = f.scale.map((s) => s * (1 - e * 0.35));
    tr.position = [f.position[0], f.position[1] - e * rock.params.size * 0.45, f.position[2]];
    if (k >= 1) { scene.world.destroy(id); f.done = true; } else done = false;
  });
  if (done) rock.gone = true;
}

const ROCK_STATE = ['hits', 'hitAt', 'broken', 'brokeAt', 'fading', 'gone', 'chunks', 'drops', 'fadeFrom', 'near', 'fliers'];

export function miningSystem(scene, rocks) {
  scene.state?.register?.('rocks', {
    save: () => rocks.map((r) => Object.fromEntries(ROCK_STATE.map((k) => [k, r[k]]))),
    load: (list) => list.forEach((d, i) => { Object.assign(rocks[i], d); for (const c of scene.colliders(rocks[i].id) || []) c.enabled = !d.broken; }),
  });
  return scene.system((world, dt, time) => { for (const rock of rocks) updateRock(scene, rock, time); });
}
