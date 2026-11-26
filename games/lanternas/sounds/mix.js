import * as recipes from './recipes.js';
import * as route from '../world/route.js';

const MODULE = new URL('./recipes.js', import.meta.url).href;
const WORKER = new Set(['waves', 'wind', 'windNight', 'crackle', 'hum', 'beam', 'horn', 'win', 'lose']);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

export const mix = {
  waves: { beach: 0.9, top: 0.4, night: 0.8 },
  wind: { dusk: 0.8, night: 1, high: 1.25 },
  ambLowpass: [14000, 2600],
  steps: { walkStride: 1.45, runStride: 2.05, walkSpeed: 3.4, runSpeed: 6, volume: [0.75, 1], sandBelow: 1.6, trailWithin: 1.9, plaza: 9, ref: 6, max: 30 },
  crackle: { volume: 1, ref: 3.5, max: 16 },
  hum: { ref: 3, max: 26, base: 0.6, perShadow: 0.12, reach: 20 },
  dissolve: { ref: 6, max: 34, perHalfSecond: 3 },
  ignite: { ref: 8, max: 45 },
  horn: { delay: 1.2, ref: 260, max: 3000 },
};

export function startAudio(scene, run, ground) {
  const A = scene.audio;
  for (const [name, rec] of Object.entries(recipes)) A.define(name, WORKER.has(name) ? { ...rec, module: MODULE, export: name } : rec);
  A.bus('amb', { lowpass: mix.ambLowpass[0] });
  A.bus('world', {});
  A.bus('steps', {});
  A.bus('sfx', {});
  A.bus('stinger', {});
  for (const n of ['stepSand', 'stepGrass', 'stepDirt', 'ignite', 'dissolve', 'hit']) A.preload(n);

  const waves = scene.sound('waves', { bus: 'amb', volume: mix.waves.beach });
  const wind = scene.sound('wind', { bus: 'amb', volume: mix.wind.dusk });
  const windNight = scene.sound('windNight', { bus: 'amb', volume: 0 });
  const hum = scene.sound('hum', { bus: 'world', volume: 0, position: [0, -400, 0], refDistance: mix.hum.ref, maxDistance: mix.hum.max });
  const crackles = run.lanterns.list.map((l, i) => scene.sound('crackle', { bus: 'world', position: l.lamp.slice(), playing: false, volume: mix.crackle.volume, refDistance: mix.crackle.ref, maxDistance: mix.crackle.max, params: { seed: i + 1 } }));

  const was = { lit: run.lanterns.list.map((l) => l.lit), shadow: run.shadows.pool.map((s) => s.state), hits: run.hits, phase: run.phase, beam: run.house.lit, endShown: false };
  let clock = 0, walked = 0, lowpass = mix.ambLowpass[0], lowpassAt = 0, humAt = null, humLevel = 0, dissolveTimes = [];
  const hero = run.hero;

  run.onHorn = () => A.play('horn', { bus: 'stinger', delay: mix.horn.delay, position: route.ship.position, refDistance: mix.horn.ref, maxDistance: mix.horn.max });

  const surface = (p) => {
    if (run.onTop || Math.hypot(p[0] - route.lighthouse.position[0], p[2] - route.lighthouse.position[2]) < mix.steps.plaza) return 'stepDirt';
    if (ground.height(p[0], p[2]) < mix.steps.sandBelow) return 'stepSand';
    if (ground.trailDistance(p[0], p[2]) < mix.steps.trailWithin) return 'stepDirt';
    return 'stepGrass';
  };

  scene.system((world, dt) => {
    clock += dt;
    const p = hero.pos, d = run.darkness, high = clamp01((p[1] - 1) / 27);
    waves.volume = lerp(mix.waves.beach, mix.waves.top, high) * lerp(1, mix.waves.night, d);
    const windHigh = lerp(1, mix.wind.high, high);
    wind.volume = mix.wind.dusk * (1 - d) * windHigh;
    windNight.volume = mix.wind.night * d * windHigh;

    lowpassAt -= dt;
    const target = lerp(mix.ambLowpass[0], mix.ambLowpass[1], d) * (run.phase === 'lost' ? 0.6 : 1);
    if (lowpassAt <= 0 && Math.abs(target - lowpass) / lowpass > 0.06) { lowpass = target; lowpassAt = 1; A.apply({ amb: { lowpass } }, { fade: 1.5 }); }

    const moving = !hero.locked && hero.ctrl.grounded && hero.speed > 0.6 && (run.phase === 'play');
    if (moving) {
      walked += hero.speed * dt;
      const k = clamp01((hero.speed - mix.steps.walkSpeed) / (mix.steps.runSpeed - mix.steps.walkSpeed));
      if (walked >= lerp(mix.steps.walkStride, mix.steps.runStride, k)) {
        walked = 0;
        A.play(surface(p), { bus: 'steps', position: [p[0], p[1] + 0.05, p[2]], refDistance: mix.steps.ref, maxDistance: mix.steps.max, volume: lerp(mix.steps.volume[0], mix.steps.volume[1], k) });
      }
    } else walked = Math.min(walked, 0.6);

    run.lanterns.list.forEach((l, i) => {
      if (l.lit === was.lit[i]) return;
      was.lit[i] = l.lit;
      if (l.lit) { A.play('ignite', { bus: 'sfx', position: l.lamp, refDistance: mix.ignite.ref, maxDistance: mix.ignite.max }); crackles[i].play(); }
      else crackles[i].stop(0.6);
    });

    let near = null, nd = Infinity, count = 0;
    dissolveTimes = dissolveTimes.filter((t) => clock - t < 0.5);
    run.shadows.pool.forEach((s, i) => {
      if (s.state === 'dissolve' && was.shadow[i] !== 'dissolve' && dissolveTimes.length < mix.dissolve.perHalfSecond) {
        dissolveTimes.push(clock);
        A.play('dissolve', { bus: 'sfx', position: [s.x, s.y + 0.8, s.z], refDistance: mix.dissolve.ref, maxDistance: mix.dissolve.max });
      }
      was.shadow[i] = s.state;
      if (!s.active || s.state === 'dissolve') return;
      const dist = Math.hypot(s.x - p[0], s.z - p[2]);
      if (dist < mix.hum.reach) count++;
      if (dist < nd) { nd = dist; near = s; }
    });
    const want = near ? Math.min(1, mix.hum.base + mix.hum.perShadow * Math.max(0, count - 1)) * clamp01(near.scale) : 0;
    humLevel += (want - humLevel) * damp(3, dt);
    hum.volume = humLevel;
    if (near) {
      const to = [near.x, near.y + 0.7, near.z];
      if (!humAt) humAt = to.slice();
      for (let k = 0; k < 3; k++) humAt[k] += (to[k] - humAt[k]) * damp(4, dt);
      hum.position = humAt.slice();
    }

    if (run.hits > was.hits) A.play('hit', { bus: 'sfx', rate: run.hits >= 3 ? 0.85 : 1 });
    was.hits = run.hits;

    if (run.house.lit && !was.beam) A.play('beam', { bus: 'stinger' });
    was.beam = run.house.lit;

    if (run.phase !== was.phase) {
      if (run.phase === 'lost') A.play('lose', { bus: 'stinger' });
      was.phase = run.phase;
    }
    if (run.endShown && !was.endShown && run.phase === 'won') A.play('win', { bus: 'stinger' });
    was.endShown = run.endShown;
  }, 1);

  return { waves, wind, windNight, hum, crackles };
}
