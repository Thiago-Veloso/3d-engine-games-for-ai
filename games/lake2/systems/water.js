// Lake2 water: wading, swimming, diving and the passage under the surface. On foot the walker slows as the water rises up
// its legs (footsteps splash: systems/ground.js). Where the feet are chest deep over deeper water (walking in, or falling in
// from the pier) the player swims: its own controller drives the walker's capsule, floating with the eyes just above the
// surface in a breaststroke rhythm (a surge, a sound and a ripple each stroke, a gentle bob), diving under with `sink`,
// rising with `rise`, drifting up when idle, looking where it swims below. Shallow ground under a swimmer stands them up;
// at the pier or a rock `interact` climbs out. When the eye goes under, the underwater look (shaders/underwater.js),
// the muffled mix (sounds/ambience.js), motes and breath bubbles (vfx/water.js) take over, and come back off smoothly.
// addWater(scene, { level, prompt, fx, look, mix, walk }) -> state { mode: land | wade | swim, under, camDepth, feetDepth, strokes }.
import { WALK } from './controls.js';
import { WADE } from './ground.js';

export const SWIM = {
  enter: 1.3, stand: 1.12,                // feet this deep (over deeper water): swim; the bed this close under the surface: stand
  floatEye: 0.15, bob: 0.035, bobHz: 0.35, // eyes above the surface while floating, and the swell's lift
  speed: 1.15, sprint: 1.9, under: 1.45,  // m/s at the surface, with run held, below
  stroke: 1.3, surge: 0.85,               // seconds a stroke, how much faster just after the pull
  sinkSpeed: 1.3, riseSpeed: 1.4, drift: 0.6, drag: 2.2, accel: 2.4,
  breath: [2.6, 4.2],                     // seconds between breaths let out under water
  wade: [[0, 1], [0.25, 0.85], [0.6, 0.64], [1.0, 0.48], [1.3, 0.42]],   // feet depth (m) -> walking speed factor
  look: 0.0022, padLook: 2.6, fade: 8,     // mouse sensitivity, pad look (rad/s), underwater fade rate
};

const lerpTable = (tab, x) => { for (let i = 1; i < tab.length; i++) if (x <= tab[i][0]) { const a = tab[i - 1], b = tab[i], t = (x - a[0]) / (b[0] - a[0]); return a[1] + (b[1] - a[1]) * Math.max(0, t); } return tab[tab.length - 1][1]; };

export function addWater(scene, { level = 0, prompt = null, fx, look, mix }) {
  const E = scene.engine, pl = E.player, input = scene.input, A = scene.audio;
  const st = { mode: 'land', under: false, amount: 0, camDepth: 0, feetDepth: 0, strokes: 0, dives: 0, entered: 0, diving: false };
  const floorBelow = (x, z, y) => pl.floorAt(x, z, y).y;
  let phase = 0, bobT = 0, nextBreath = 3, nextIdle = 2, t = 0, rngI = 0;
  const jitter = () => ((Math.sin(++rngI * 12.9898) * 43758.5453) % 1 + 1) % 1;   // deterministic small variation for timings

  const swim = {
    vel: [0, 0, 0], pos: [0, 0, 0],
    update(dt, inp, engine) {
      const c = engine.camera, ctrl = pl.controller();
      ctrl.enabled = true;
      if (this.last && Math.hypot(c.position[0] - this.last[0], c.position[1] - this.last[1], c.position[2] - this.last[2]) > 0.5) {   // moved from outside (a cut, a debug placement): on foot there
        this.last = null; scene.controller('first-person'); pl.smoothY = 0; st.mode = 'land'; st.diving = false; return;
      }
      const [mx, my] = inp.consumeMouse(), lk = inp.vector('look');
      c.yaw -= mx * SWIM.look + lk[0] * SWIM.padLook * dt;
      c.pitch = Math.max(-1.5, Math.min(1.5, c.pitch - my * SWIM.look + lk[1] * SWIM.padLook * dt));
      const mv = inp.vector('move'), mag = Math.min(1, Math.hypot(mv[0], mv[1])), run = inp.held('run');
      const eye = ctrl.position[1] + pl.eye, diving = st.diving;
      const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw), f3 = c.forward();
      const fwd = diving ? f3 : [-sy, 0, -cy], right = [cy, 0, -sy];
      // the stroke: speed surges after each pull
      if (mag > 0.1) {
        const p0 = phase; phase += dt / (SWIM.stroke * (run ? 0.75 : 1));
        if (Math.floor(phase) > Math.floor(p0) || p0 === 0) onStroke(diving);
      } else if (phase % 1 > 0.6 || phase % 1 < 0.02) phase = 0; else phase += dt / SWIM.stroke;
      const pulse = Math.exp(-((phase % 1) / 0.28)) * 1.6;           // strong just after the pull, easing off
      const base = (diving ? SWIM.under : run ? SWIM.sprint : SWIM.speed) * mag * (1 - SWIM.surge * 0.5 + SWIM.surge * pulse);
      const want = [0, 0, 0];
      for (let k = 0; k < 3; k++) want[k] = (fwd[k] * (mv[1] / (mag || 1)) + right[k] * (mv[0] / (mag || 1))) * base;
      const v = this.vel, a = Math.min(1, SWIM.accel * dt);
      v[0] += (want[0] - v[0]) * a; v[2] += (want[2] - v[2]) * a;
      const surfaceFeet = level + SWIM.floatEye - pl.eye;
      if (!diving) {
        if (inp.pressed('sink')) { st.diving = true; st.dives++; v[1] = -SWIM.sinkSpeed * 1.4; A.play('stroke', { volume: 0.5, params: { under: 1 } }); }
        else {                                                          // float: a damped spring to the surface, with the swell
          bobT += dt;
          const target = surfaceFeet + Math.sin(bobT * Math.PI * 2 * SWIM.bobHz) * SWIM.bob - pulse * 0.02 * mag;
          v[1] += ((target - ctrl.position[1]) * 9 - v[1] * 4.5) * Math.min(dt, 0.05);
        }
      } else {
        const vy = (inp.held('rise') ? SWIM.riseSpeed : 0) - (inp.held('sink') ? SWIM.sinkSpeed : 0) + want[1];
        const tgt = Math.abs(vy) > 0.05 ? vy : SWIM.drift;
        v[1] += (tgt - v[1]) * Math.min(1, (Math.abs(vy) > 0.05 ? SWIM.accel : 0.8) * dt);
        if (ctrl.position[1] + pl.eye > level - 0.12 && v[1] > 0) { st.diving = false; }   // broke the surface (the system plays it)
      }
      v[1] *= Math.exp(-SWIM.drag * 0.15 * dt);
      const r = ctrl.move([v[0] * dt, v[1] * dt, v[2] * dt], dt);
      if (r.grounded && v[1] < 0) v[1] = 0;
      if (r.ceiling && v[1] > 0) v[1] = 0;
      const p = ctrl.position;
      c.position = [p[0], p[1] + pl.eye, p[2]];
      this.last = c.position.slice();
      // standing up where the bed is shallow again
      const bed = floorBelow(p[0], p[2], p[1] + 0.3);
      if (!st.diving && level - bed < SWIM.stand) leave([p[0], bed, p[2]]);
    },
  };

  function onStroke(under) {
    st.strokes++;
    const c = E.camera.position;
    A.play('stroke', { position: [c[0], c[1] - 0.2, c[2]], volume: under ? 0.45 : 0.55, rate: 0.95 + jitter() * 0.1, params: { under: under ? 1 : 0, variant: st.strokes % 5 } });
    if (!under) { const f = E.camera.forward(); fx.splash([c[0] + f[0] * 1.1, level, c[2] + f[2] * 1.1], 0.1, true); }
  }
  function surfaced() {
    const c = E.camera.position;
    A.play('emerge', { position: c, volume: 0.6 });
    const f = E.camera.forward(); fx.splash([c[0] + f[0] * 1.0, level, c[2] + f[2] * 1.0], 0.2, true);
  }
  function enterSwim(fallSpeed) {
    const ctrl = pl.controller();
    swim.vel = [pl.vel[0] * 0.6, Math.max(-7, Math.min(0, fallSpeed)) * 0.7, pl.vel[2] * 0.6];
    swim.pos = ctrl.position.slice();
    st.mode = 'swim'; st.entered++; phase = 0; bobT = 0; if (st.entered === 1) st.hintAt = t;
    st.diving = swim.vel[1] < -2;                                      // a jump in goes under for a moment
    const c = E.camera.position, size = Math.min(1, Math.abs(fallSpeed) / 6);
    A.play('splash', { position: [c[0], level, c[2]], volume: 0.4 + 0.5 * size, params: { size: Math.round(size * 4) / 4 } });
    const f = E.camera.forward();
    if (st.diving) { fx.breath([c[0] + f[0] * 0.8, level - 0.6, c[2] + f[2] * 0.8], 2.5); fx.breath([c[0] - f[0] * 0.3, level - 1.2, c[2] - f[2] * 0.3], 2); }   // going under: a cloud of bubbles
    else fx.splash([c[0] + f[0] * 1.2, level, c[2] + f[2] * 1.2], 0.25 + size, true);
    swim.last = null; scene.controller(swim);
  }
  function leave(stand, smooth = true) {                                // back on foot: the walker takes over, the camera eases up
    const c = E.camera, eyeY = c.position[1], newEye = stand[1] + pl.eye;
    scene.controller('first-person'); swim.last = null;
    c.position = [stand[0], eyeY, stand[2]];
    pl.smoothY = smooth ? eyeY - newEye : 0;
    pl.vel = [swim.vel[0], 0, swim.vel[2]];
    st.mode = 'wade'; st.diving = false;
  }
  // climbing out at the pier or a rock: a walkable top a little above the water just ahead
  const climbSpot = () => {
    const c = E.camera, sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
    for (const d of [0.55, 0.85]) {
      const x = c.position[0] - sy * d, z = c.position[2] - cy * d, f = pl.floorAt(x, z, level + 1.1);
      if (f.y > level + 0.1 && f.y < level + 0.95) return [x, f.y, z];
    }
    return null;
  };
  input.onAction('interact', () => {
    if (E.controller !== swim || st.diving) return;
    const s = climbSpot(); if (!s) return;
    A.play('emerge', { position: E.camera.position, volume: 0.7 });
    leave(s);
    st.mode = 'land';
  });

  scene.system((world, dt) => {
    t += dt;
    const c = E.camera, swimming = E.controller === swim;
    if (!swimming && E.controller == null && pl.mode === 'walk') {
      const feet = c.position[1] - pl.eye - pl.smoothY, fd = level - feet;
      st.feetDepth = fd;
      const f = lerpTable(SWIM.wade, Math.max(0, fd));
      pl.walkSpeed = WALK.walkSpeed * f; pl.runSpeed = WALK.runSpeed * f * f;
      st.mode = fd > WADE.ankle ? 'wade' : 'land';
      if (fd > SWIM.enter && level - floorBelow(c.position[0], c.position[2], feet + 0.05) > SWIM.enter) enterSwim(pl.vel[1]);
    } else if (swimming) {
      st.feetDepth = level - (c.position[1] - pl.eye);
      if (prompt && !st.diving && climbSpot()) prompt.want('climb out');
      if (prompt && !st.diving && t - (st.hintAt ?? -99) < 7) prompt.want('dive', 'sink', -1);
    }
    // under the surface: the look, the mix, motes and breath
    st.camDepth = level - c.position[1];
    const target = st.camDepth > 0.02 ? 1 : 0;
    st.amount += (target - st.amount) * Math.min(1, SWIM.fade * dt);
    if (target === 1 && st.amount < 0.999 && st.amount > 0.6) st.amount = Math.min(1, st.amount + dt * 4);
    if (Math.abs(st.amount - target) < 0.01) st.amount = target;
    const under = st.amount > 0.5;
    if (under !== st.under) {
      st.under = under; fx.under(under);
      if (!under && swimming) surfaced();
      else nextBreath = t + SWIM.breath[0] * 0.6;
    }
    look.set(st.amount, Math.max(0, st.camDepth));
    mix.setUnder(st.amount);
    if (st.under) {
      const f = c.forward();
      if (t > nextBreath) {
        fx.breath([c.position[0] + f[0] * 0.7, c.position[1] - 0.3, c.position[2] + f[2] * 0.7]); A.play('bubbles', { volume: 0.5 });
        nextBreath = t + SWIM.breath[0] + jitter() * (SWIM.breath[1] - SWIM.breath[0]);
      }
    }
    if (swimming && !st.diving) {                                           // treading water: a soft slosh now and then
      if (Math.hypot(swim.vel[0], swim.vel[2]) < 0.2 && t > nextIdle) { A.play('stroke', { position: c.position, volume: 0.3, params: { idle: 1, variant: (rngI % 3) } }); nextIdle = t + 2.2 + jitter() * 1.6; }
    }
  });
  st.controller = swim;
  return st;
}
