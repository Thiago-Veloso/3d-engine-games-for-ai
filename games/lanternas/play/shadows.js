import { shadows as T, hero as H } from './tuning.js';

const lerp = (a, b, t) => a + (b - a) * t;
const HIDDEN = -500;

export function createShadows(scene, { model, kit, lanterns, hero, groundY }) {
  const world = scene.world;
  let rng = kit.noise.rng(T.seed);
  const pool = [];
  for (let i = 0; i < T.maxAlive[1]; i++) {
    const id = scene.add(model, { position: [0, HIDDEN, 0], scale: 0.001, static: false, collider: false, name: 'shadow ' + (i + 1) });
    pool.push({ id, active: false, state: 'idle', t: 0, x: 0, z: 0, y: HIDDEN, scale: 0, speed: 0, phase: 0, yaw: 0 });
  }
  let timer = 0, clock = 0;

  const write = (s) => {
    const tr = world.get(s.id, 'transform');
    tr.position[0] = s.x; tr.position[1] = s.y; tr.position[2] = s.z;
    tr.scale = Math.max(0.001, s.scale);
    tr.rotation[1] = s.yaw;
  };
  const burst = (s) => {
    const b = T.dissolveBurst;
    world.create({ particles: { kind: 'burst', position: [s.x, s.y + 0.8, s.z], count: b.count, size: b.size, life: b.life, speed: b.speed, gravity: b.gravity, color: b.color, opacity: 0.85, upward: b.upward } });
  };
  const dissolve = (s) => { if (s.state === 'dissolve' || !s.active) return; s.state = 'dissolve'; s.t = 0; burst(s); };
  const hide = (s) => { s.active = false; s.state = 'idle'; s.scale = 0; s.y = HIDDEN; write(s); };

  const spawn = (darkness) => {
    const s = pool.find((p) => !p.active);
    if (!s) return;
    const p = hero.pos;
    for (let tries = 0; tries < 8; tries++) {
      const a = rng() * Math.PI * 2, r = lerp(T.spawnRing[0], T.spawnRing[1], rng());
      const x = p[0] + Math.sin(a) * r, z = p[2] + Math.cos(a) * r;
      if (lanterns.safeAt(x, z, T.keepAway)) continue;
      Object.assign(s, { active: true, state: 'rise', t: 0, x, z, scale: 0, phase: rng() * 6.28, speed: lerp(T.speed[0], T.speed[1], darkness) * lerp(0.85, 1.15, rng()) });
      s.y = groundY(x, z);
      return;
    }
  };

  const shadows = {
    pool,
    get alive() { return pool.reduce((n, s) => n + (s.active && s.state !== 'dissolve' ? 1 : 0), 0); },
    update(dt, { darkness, hunting, lost, invulnerable, onHit }) {
      clock += dt;
      if (hunting && darkness >= T.firstDarkness) {
        timer -= dt;
        const cap = Math.round(lerp(T.maxAlive[0], T.maxAlive[1], darkness)) * (lost ? 2 : 1);
        if (timer <= 0) {
          timer = lerp(T.spawnEvery[0], T.spawnEvery[1], darkness) * (lost ? 0.25 : 1);
          if (shadows.alive < cap) spawn(darkness);
        }
      }
      const p = hero.pos;
      for (const s of pool) {
        if (!s.active) continue;
        s.t += dt;
        if (s.state === 'dissolve') {
          s.scale = Math.max(0, 1 - s.t / T.dissolveTime);
          s.y += dt * 0.6;
          if (s.t >= T.dissolveTime) { hide(s); continue; }
          write(s); continue;
        }
        if (s.state === 'rise') {
          const k = Math.min(1, s.t / T.riseTime);
          s.scale = k;
          if (k >= 1) { s.state = 'chase'; s.t = 0; }
        }
        const dx = p[0] - s.x, dz = p[2] - s.z, d = Math.hypot(dx, dz) || 1;
        if (s.state === 'chase' && hunting && !(lost && d < 1.4)) {
          const sp = s.speed * (lost ? T.lostSpeedBoost : 1);
          const side = Math.sin(clock * 1.7 + s.phase) * T.wobble;
          const nx = dx / d, nz = dz / d;
          s.x += (nx - nz * side) * sp * dt;
          s.z += (nz + nx * side) * sp * dt;
        }
        s.yaw = Math.atan2(dx, dz) * 180 / Math.PI;
        s.y = groundY(s.x, s.z) + 0.08 + Math.sin(clock * 2.3 + s.phase) * 0.07 - (1 - s.scale) * 1.2;
        if (lanterns.safeAt(s.x, s.z)) { dissolve(s); write(s); continue; }
        if (s.state === 'chase' && !invulnerable && d < T.touchRadius + H.radius && Math.abs(p[1] - s.y) < 2) {
          onHit?.(s, dx / d, dz / d);
          dissolve(s);
        }
        write(s);
      }
    },
    dissolveAll() { for (const s of pool) if (s.active) dissolve(s); },
    clearNear(c, r) { for (const s of pool) if (s.active && Math.hypot(s.x - c[0], s.z - c[2]) < r) dissolve(s); },
    reset() { rng = kit.noise.rng(T.seed); timer = 0; clock = 0; for (const s of pool) hide(s); },
  };
  return shadows;
}
