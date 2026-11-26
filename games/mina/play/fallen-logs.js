import { SHARD } from './mining.js';
import { fallenLogPieces } from '../assets/fallen-log.js';

export const LOG_CHOP = {
  hitsToBreak: 2,
  wobble: { roll: 0.09, hop: 0.05, decay: 9, freq: 30 },
  chips: { count: 16, size: 0.07, life: 0.75, speed: 3.2, gravity: 11, upward: 1.3, color: '#c98a4e' },
  moss: { count: 10, size: 0.12, life: 1.6, speed: 1.4, gravity: 3, color: '#78ad3c' },
  split: { speed: [0.4, 1.1], up: [1.2, 2.2], spin: 3 },
  dust: { count: 14, size: 0.28, life: 1.2, speed: 1.1, growth: 2.2, opacity: 0.28, color: '#c2bdac' },
};

const rotY = (v, yaw) => { const a = (yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };

export async function placeFallenLog(scene, kit, { position, yaw = 0, tilt = 0, params = {} }) {
  const p = { seed: 1, length: 4, radius: 0.34, ...params };
  const asset = await scene.asset('fallen-log', p);
  const pieces = fallenLogPieces(p, kit.noise.rng);
  const pieceAssets = await Promise.all(pieces.map((q, i) => scene.asset('log', { seed: p.seed * 7 + i, radius: q.radius * 0.95, length: q.length * 0.97, warm: true })));
  const id = scene.add(asset, { position, rotation: [0, yaw, tilt], static: false });
  return { id, position, yaw, tilt, params: p, pieces, pieceAssets, hits: 0, hitAt: -1, broken: false, rnd: kit.noise.rng(p.seed * 53 + 1) };
}

export function hitFallenLog(scene, log, time, from = [0, 0, 1]) {
  if (log.broken) return;
  log.hits++;
  log.hitAt = time;
  const fl = Math.hypot(from[0], from[2]) || 1;
  const point = [log.position[0] + (from[0] / fl) * log.params.radius, log.position[1] + log.params.radius * 1.4, log.position[2] + (from[2] / fl) * log.params.radius];
  const c = LOG_CHOP.chips, m = LOG_CHOP.moss;
  scene.world.create({ particles: { kind: 'burst', position: point, count: c.count, size: c.size, life: c.life, speed: c.speed, gravity: c.gravity, color: c.color, upward: c.upward, seed: log.hits * 7, shader: SHARD } });
  scene.world.create({ particles: { kind: 'burst', position: [point[0], point[1] + 0.1, point[2]], count: m.count, size: m.size, life: m.life, speed: m.speed, gravity: m.gravity, color: m.color, upward: 1, wobble: 0.6, seed: log.hits * 11, shader: SHARD } });
  if (log.hits >= LOG_CHOP.hitsToBreak) breakLog(scene, log, time);
}

function breakLog(scene, log, time) {
  log.broken = true;
  scene.world.destroy(log.id);
  const r = log.rnd, s = LOG_CHOP.split, L = log.params.length;
  log.pieceIds = log.pieces.map((q, i) => {
    const local = [q.start + q.length / 2, log.params.radius * 0.95 - q.radius * 0.95, 0];
    const at = rotY(local, log.yaw);
    const id = scene.add(log.pieceAssets[i], { position: [log.position[0] + at[0], log.position[1] + at[1], log.position[2] + at[2]], rotation: [0, log.yaw, 0], static: false });
    const along = rotY([Math.sign(local[0]) || 1, 0, 0], log.yaw), side = rotY([0, 0, r.range(-1, 1)], log.yaw);
    const sp = r.range(s.speed[0], s.speed[1]);
    scene.physics.body(id, { type: 'dynamic', velocity: [along[0] * sp * 0.6 + side[0] * sp, r.range(s.up[0], s.up[1]), along[2] * sp * 0.6 + side[2] * sp], angularVelocity: [r.range(-s.spin, s.spin), r.range(-s.spin, s.spin), r.range(-s.spin, s.spin)], angularDamping: 0.6 });
    return id;
  });
  const d = LOG_CHOP.dust;
  for (const t of [-0.35, 0, 0.35]) {
    const at = rotY([t * L, 0.1, 0], log.yaw);
    scene.world.create({ particles: { kind: 'burst', position: [log.position[0] + at[0], log.position[1] + at[1], log.position[2] + at[2]], count: d.count, size: d.size, life: d.life, speed: d.speed, gravity: -0.3, color: d.color, opacity: d.opacity, growth: d.growth, upward: 0.5, seed: Math.round((t + 1) * 50) } });
  }
}

export function updateFallenLog(scene, log, time) {
  if (log.broken) return;
  const t = log.hitAt < 0 ? 1e3 : time - log.hitAt;
  const w = LOG_CHOP.wobble, env = Math.exp(-t * w.decay), s = Math.sin(t * w.freq) * env;
  const tr = scene.world.get(log.id, 'transform');
  tr.position = [log.position[0], log.position[1] + Math.max(0, s) * w.hop, log.position[2]];
  tr.rotation = [s * w.roll * 57.3, log.yaw, log.tilt];
}

export function fallenLogSystem(scene, logs) {
  return scene.system((world, dt, time) => { for (const l of logs) updateFallenLog(scene, l, time); });
}
