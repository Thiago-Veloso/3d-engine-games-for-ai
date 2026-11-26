import { oreChunks } from '../assets/ore-rock.js';

export const MINING = {
  hitsToBreak: 4,
  stageGap: [0, 0.014, 0.03, 0.05],
  stageTilt: [0, 1.2, 2.6, 4.2],
  shake: { amount: 0.035, squash: 0.07, decay: 16, freq: 46 },
  chips: { count: 16, size: 0.045, life: 0.8, speed: 3.4, gravity: 11, upward: 1.6 },
  burst: { speed: [0.7, 1.5], up: [1.4, 2.4], spin: 4 },
  dust: { count: 26, size: 0.2, life: 1.1, speed: 1.5, growth: 2.2, opacity: 0.28, color: '#c2bdac' },
  linger: 1.5,
  vanish: 0.55,
  nuggets: { stone: 2, copper: 2 },
};

const STONE_CHIP = '#8f978a';
const COPPER_CHIP = '#e08a3c';

const rotY = (v, yaw) => { const a = yaw * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };

export async function placeMineable(scene, kit, { position, yaw = 0, params = {} }) {
  const p = { seed: 1, size: 1.15, ore: 'none', ...params };
  const sites = oreChunks(p, kit.noise.rng);
  const assets = await Promise.all(sites.map((_, i) => scene.asset('ore-rock', { ...p, chunk: i })));
  const nuggetAssets = await Promise.all([0, 1, 2, 3].map((i) => scene.asset('ore-nugget', { seed: p.seed * 10 + i, kind: p.ore === 'copper' && i < 2 ? 'copper' : 'stone' })));
  const rnd = kit.noise.rng(p.seed * 97 + 3);
  const tilts = sites.map(() => [rnd.range(-1, 1), rnd.range(-1, 1)]);
  const chunks = sites.map((site, i) => {
    const at = rotY(site, yaw);
    return scene.add(assets[i], { position: [position[0] + at[0], position[1] + at[1], position[2] + at[2]], rotation: [0, yaw, 0], static: false });
  });
  const rock = { position, yaw, params: p, sites, chunks, tilts, assets, nuggetAssets, hits: 0, hitAt: -1, broken: false, rnd };
  rock.layout = (time) => layoutChunks(scene, rock, time);
  rock.layout(0);
  return rock;
}

function layoutChunks(scene, rock, time) {
  if (rock.broken) return;
  const stage = Math.min(rock.hits, MINING.stageGap.length - 1);
  const t = rock.hitAt < 0 ? 1e3 : time - rock.hitAt;
  const { amount, squash, decay, freq } = MINING.shake;
  const env = Math.exp(-t * decay);
  const wob = Math.sin(t * freq) * env;
  const sq = squash * env * Math.cos(t * freq * 0.8);
  const center = [0, rock.params.size * 0.4, 0];
  rock.sites.forEach((site, i) => {
    const out = [site[0] - center[0], site[1] - center[1], site[2] - center[2]];
    const l = Math.hypot(...out) || 1;
    const gap = MINING.stageGap[stage];
    const local = [
      (site[0] + out[0] / l * gap) * (1 + sq * 0.5) + wob * amount,
      (site[1] + out[1] / l * gap) * (1 - sq),
      (site[2] + out[2] / l * gap) * (1 + sq * 0.5) + wob * amount * 0.5,
    ];
    const w = rotY(local, rock.yaw);
    const tr = scene.world.get(rock.chunks[i], 'transform');
    tr.position = [rock.position[0] + w[0], rock.position[1] + w[1], rock.position[2] + w[2]];
    const tilt = MINING.stageTilt[stage];
    tr.rotation = [rock.tilts[i][0] * tilt + wob * 2, rock.yaw, rock.tilts[i][1] * tilt];
    tr.scale = [1 + sq * 0.5, 1 - sq, 1 + sq * 0.5];
  });
}

export function hitRock(scene, rock, time, from = [0, 0, 1]) {
  if (rock.broken) return;
  rock.hits++;
  rock.hitAt = time;
  const size = rock.params.size;
  const fl = Math.hypot(from[0], from[2]) || 1;
  const point = [rock.position[0] + from[0] / fl * size * 0.45, rock.position[1] + size * 0.6, rock.position[2] + from[2] / fl * size * 0.45];
  const c = MINING.chips;
  scene.world.create({ particles: { kind: 'burst', position: point, count: c.count, size: c.size, life: c.life, speed: c.speed, gravity: c.gravity, color: STONE_CHIP, upward: c.upward, seed: rock.hits * 7 + rock.params.seed } });
  if (rock.params.ore === 'copper') scene.world.create({ particles: { kind: 'burst', position: point, count: 6, size: c.size * 0.9, life: c.life, speed: c.speed * 0.9, gravity: c.gravity, color: COPPER_CHIP, upward: c.upward, seed: rock.hits * 11 } });
  if (rock.hits >= MINING.hitsToBreak) breakRock(scene, rock, time, point);
}

function breakRock(scene, rock, time, point) {
  rock.broken = true;
  rock.brokeAt = time;
  const { size } = rock.params;
  const r = rock.rnd;
  const b = MINING.burst;
  const ph = scene.physics;
  rock.bodies = rock.chunks.map((id, i) => {
    const out = rotY([rock.sites[i][0], 0, rock.sites[i][2]], rock.yaw);
    const l = Math.hypot(out[0], out[2]) || 1;
    const speed = r.range(b.speed[0], b.speed[1]);
    return ph.body(id, {
      type: 'dynamic',
      velocity: [out[0] / l * speed, r.range(b.up[0], b.up[1]) * (rock.sites[i][1] > size * 0.6 ? 1.2 : 0.8), out[2] / l * speed],
      angularVelocity: [r.range(-b.spin, b.spin), r.range(-b.spin, b.spin), r.range(-b.spin, b.spin)],
      linearDamping: 0.1, angularDamping: 0.6,
    });
  });
  const d = MINING.dust;
  scene.world.create({ particles: { kind: 'burst', position: [rock.position[0], rock.position[1] + size * 0.3, rock.position[2]], count: d.count, size: d.size, life: d.life, speed: d.speed, gravity: -0.4, color: d.color, opacity: d.opacity, growth: d.growth, upward: 0.6, seed: rock.params.seed } });
  const kinds = rock.params.ore === 'copper' ? MINING.nuggets.copper + MINING.nuggets.stone : MINING.nuggets.stone;
  rock.nuggets = [];
  for (let i = 0; i < kinds; i++) {
    const asset = rock.nuggetAssets[rock.params.ore === 'copper' ? i : i + 2];
    const a = r.range(0, Math.PI * 2);
    const id = scene.add(asset, { position: [rock.position[0] + Math.cos(a) * 0.15, rock.position[1] + size * 0.5, rock.position[2] + Math.sin(a) * 0.15], static: false });
    ph.body(id, { type: 'dynamic', velocity: [Math.cos(a) * r.range(1.2, 2.2), r.range(3.5, 4.5), Math.sin(a) * r.range(1.2, 2.2)], angularVelocity: [r.range(-6, 6), r.range(-6, 6), r.range(-6, 6)], angularDamping: 0.8 });
    rock.nuggets.push(id);
  }
}

export function updateRock(scene, rock, time) {
  if (!rock.broken) return rock.layout(time);
  if (rock.gone) return;
  const t = time - rock.brokeAt - MINING.linger;
  if (t < 0) return;
  if (!rock.fading) {
    rock.fading = true;
    rock.bodies.forEach((b) => b.remove());
    rock.fadeFrom = rock.chunks.map((id) => { const tr = scene.world.get(id, 'transform'); return { position: [...tr.position], scale: Array.isArray(tr.scale) ? [...tr.scale] : [tr.scale, tr.scale, tr.scale] }; });
  }
  const k = Math.min(1, t / MINING.vanish);
  const e = k * k * (3 - 2 * k);
  rock.chunks.forEach((id, i) => {
    const tr = scene.world.get(id, 'transform');
    const f = rock.fadeFrom[i];
    tr.scale = f.scale.map((s) => Math.max(0.001, s * (1 - e)));
    tr.position = [f.position[0], f.position[1] - e * 0.25, f.position[2]];
  });
  if (k >= 1) {
    rock.chunks.forEach((id) => scene.world.destroy(id));
    rock.gone = true;
  }
}

export function miningSystem(scene, rocks) {
  return scene.system((world, dt, time) => { for (const rock of rocks) updateRock(scene, rock, time); });
}
