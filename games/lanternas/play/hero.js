import { hero as H, camera as C, handLantern as L } from './tuning.js';

const DEG = Math.PI / 180;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createHero(scene, { model, start }) {
  const ph = scene.physics, world = scene.world;
  const feet = start.position.slice();
  const id = scene.add(model, { position: feet.slice(), rotation: [0, 180 + start.yaw, 0], static: false, collider: false, name: 'hero' });
  const ctrl = ph.character({ position: feet.slice(), radius: H.radius, height: H.height });
  const lampId = scene.light({ position: feet.slice(), color: L.color, intensity: L.intensity, range: L.range, name: 'hand lantern' });
  const probe = { type: 'sphere', radius: C.probeRadius };
  const hero = {
    id, ctrl, lampId,
    get pos() { return ctrl.position; },
    facing: (180 + start.yaw) * DEG,
    camYaw: start.yaw * DEG,
    camPitch: C.startPitch * DEG,
    focus: [feet[0], feet[1] + C.height, feet[2]],
    vy: 0,
    vel: [0, 0, 0],
    knock: [0, 0], knockT: 0,
    locked: false,
    tilt: 0,
    lanternLevel: 1,
    lanternShown: 1,
    speed: 0,
    teleport(p, yawDeg) {
      ctrl.teleport(p.slice());
      hero.vy = 0; hero.vel = [0, 0, 0]; hero.knockT = 0; hero.tilt = 0;
      if (yawDeg !== undefined) { hero.camYaw = yawDeg * DEG; hero.facing = Math.PI + hero.camYaw; hero.camPitch = C.startPitch * DEG; }
      hero.focus = [p[0], p[1] + C.height, p[2]];
    },
    push(dx, dz) { const l = Math.hypot(dx, dz) || 1; hero.knock = [dx / l * H.knockback, dz / l * H.knockback]; hero.knockT = H.knockbackTime; },
    update(dt, input, engine) {
      const cam = engine.camera;
      if (input.mouse.locked) { const [lx, ly] = input.vector('look'); hero.camYaw -= lx * C.mouseScale; hero.camPitch += ly * C.mouseScale; }
      const [px, py] = input.vector('lookPad');
      hero.camYaw -= px * C.padScale * dt; hero.camPitch += py * C.padScale * 0.6 * dt;
      hero.camPitch = Math.max(C.minPitch * DEG, Math.min(C.maxPitch * DEG, hero.camPitch));

      let [mx, my] = hero.locked ? [0, 0] : input.vector('move');
      if (hero.knockT > 0) { mx = 0; my = 0; }
      const sy = Math.sin(hero.camYaw), cy = Math.cos(hero.camYaw);
      const wx = cy * mx - sy * my, wz = -sy * mx - cy * my;
      const top = !hero.locked && input.held('run') ? H.runSpeed : H.walkSpeed;
      const k = damp(H.accel, dt);
      hero.vel[0] += (wx * top - hero.vel[0]) * k;
      hero.vel[2] += (wz * top - hero.vel[2]) * k;
      let vx = hero.vel[0], vz = hero.vel[2];
      if (hero.knockT > 0) {
        const f = hero.knockT / H.knockbackTime;
        vx += hero.knock[0] * f; vz += hero.knock[1] * f;
        hero.knockT -= dt;
      }
      hero.vy = ctrl.grounded ? -1 : hero.vy - H.gravity * dt;
      ctrl.move([vx * dt, hero.vy * dt, vz * dt], dt);
      hero.speed = Math.hypot(hero.vel[0], hero.vel[2]);
      if (hero.speed > 0.3) hero.facing += wrap(Math.atan2(hero.vel[0], hero.vel[2]) - hero.facing) * damp(H.turnRate, dt);

      const t = world.get(id, 'transform'), p = ctrl.position;
      const lean = Math.min(1, hero.speed / H.runSpeed) * 8;
      t.position[0] = p[0]; t.position[1] = p[1]; t.position[2] = p[2];
      t.rotation[0] = lean + hero.tilt; t.rotation[1] = hero.facing / DEG; t.rotation[2] = 0;

      hero.lanternShown += (hero.lanternLevel - hero.lanternShown) * damp(6, dt);
      const fs = Math.sin(hero.facing), fc = Math.cos(hero.facing), o = L.offset;
      const lt = world.get(lampId, 'transform');
      lt.position[0] = p[0] + fc * o[0] + fs * o[2]; lt.position[1] = p[1] + o[1]; lt.position[2] = p[2] - fs * o[0] + fc * o[2];
      world.get(lampId, 'light').intensity = L.intensity * hero.lanternShown;

      const fk = damp(C.lag, dt);
      hero.focus[0] += (p[0] - hero.focus[0]) * fk;
      hero.focus[1] += (p[1] + C.height - hero.focus[1]) * fk;
      hero.focus[2] += (p[2] - hero.focus[2]) * fk;
      const cp = Math.cos(hero.camPitch);
      const back = [Math.sin(hero.camYaw) * cp, -Math.sin(hero.camPitch), Math.cos(hero.camYaw) * cp];
      let d = C.distance;
      const hit = ph.castShape(probe, { position: hero.focus }, [back[0] * d, back[1] * d, back[2] * d], { exclude: [ctrl], triggers: false });
      if (hit) d = Math.max(0.3, hit.distance - C.wallMargin);
      cam.position = [hero.focus[0] + back[0] * d, hero.focus[1] + back[1] * d, hero.focus[2] + back[2] * d];
      cam.yaw = hero.camYaw; cam.pitch = hero.camPitch;
    },
  };
  scene.camera({ fov: C.fov });
  return hero;
}
