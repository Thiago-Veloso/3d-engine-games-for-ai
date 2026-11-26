import * as route from '../world/route.js';
import { clock as K, hero as H, handLantern as HL, lighthouse as LT, shadows as ST, ui as U } from './tuning.js';
import { defineControls } from './controls.js';
import { resolveModels } from './placeholders.js';
import { createHero } from './hero.js';
import { animateHero } from './hero-motion.js';
import { createLanterns } from './lanterns.js';
import { markSafeZones } from './safe-marks.js';
import { createShadows } from './shadows.js';
import { createLighthouse } from './lighthouse.js';
import { createHud } from '../ui/hud.js';

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export async function startRun(scene, kit, { models: given } = {}) {
  const input = scene.input;
  defineControls(input);
  const models = await resolveModels(scene, given);
  const groundY = (x, z) => (scene.engine.heightAt ? scene.engine.heightAt(x, z) : 0);
  const hero = createHero(scene, { model: models.hero, start: route.start });
  animateHero(scene, hero);
  const lanterns = createLanterns(scene, { points: route.lanterns, variants: models.lanterns || [{ unlit: models.lanternUnlit, lit: models.lanternLit }] });
  const house = createLighthouse(scene, { place: route.lighthouse, shipPlace: route.ship, models });
  const shadows = createShadows(scene, { model: models.shadow, kit, lanterns, hero, groundY });
  const hud = createHud();
  const total = lanterns.list.length;

  const run = {
    phase: 'play', t: 0, progress: 0, hour: K.startHour, darkness: 0,
    hits: 0, refill: 0, invuln: 0, checkpoint: null, onTop: false,
    seq: null, tilt: 0, endT: 0, endAt: 0, endShown: false, fade: 0, finishTime: 0,
    hero, lanterns, house, shadows, hud, models,
    onHorn: null,
  };
  scene.store.lanternas = run;
  run.safeMarks = markSafeZones(scene, kit, run);

  const fadeThrough = (dur, mid, done) => { run.seq = { t: 0, dur, mid, done, flipped: false }; };
  const stepSeq = (dt) => {
    const s = run.seq;
    if (!s) return;
    s.t += dt;
    const half = s.dur / 2;
    run.fade = s.t < half ? s.t / half : Math.max(0, 1 - (s.t - half) / half);
    if (!s.flipped && s.t >= half) { s.flipped = true; s.mid?.(); }
    if (s.t >= s.dur) { run.seq = null; run.fade = 0; s.done?.(); }
  };

  const respawnPoint = () => {
    const c = run.checkpoint;
    if (!c) return { p: route.start.position, yaw: route.start.yaw };
    const back = route.lanterns[c.index + 1] ? route.lanterns[c.index + 1].position : route.lighthouse.door;
    const dx = back[0] - c.position[0], dz = back[2] - c.position[2], l = Math.hypot(dx, dz) || 1;
    const p = [c.position[0] + (dx / l) * 1.4, c.position[1] + 0.05, c.position[2] + (dz / l) * 1.4];
    return { p, yaw: Math.atan2(-dx, -dz) * 180 / Math.PI };
  };

  const collapse = () => {
    run.phase = 'collapsed'; hero.locked = true; run.tilt = 0;
    run.seq = null;
    run.collapseT = 0;
  };

  const hit = (s, dx, dz) => {
    run.hits = Math.min(H.maxHits, run.hits + 1);
    run.invuln = H.invulnerable; run.refill = 0;
    hero.push(dx, dz);
    hud.hit();
    hero.lanternLevel = HL.levels[Math.min(run.hits, HL.levels.length - 1)];
    if (run.hits >= H.maxHits) { hero.lanternLevel = 0.05; collapse(); }
  };

  const win = () => {
    house.lightBeam();
    shadows.dissolveAll();
    run.phase = 'won'; run.endT = 0; run.endAt = performance.now(); hero.locked = true; run.finishTime = run.t;
    run.onHorn?.();
  };

  const lose = () => { run.phase = 'lost'; run.endT = 0; run.endAt = performance.now(); run.seq = null; };

  const showEnd = () => {
    run.endShown = true;
    input.push('end');
    const key = input.prompt('retry')?.label || 'E';
    if (run.phase === 'won') hud.end(U.winTitle, `You lit the way in ${fmt(run.finishTime)}.`, key, 'Play again');
    else hud.end(U.loseTitle, 'The shadows took the island.', key, 'Retry');
  };

  const target = () => {
    if (hero.locked || run.phase !== 'play') return null;
    const p = hero.pos;
    if (run.onTop) return flat(p, house.top) < LT.lampReach ? { kind: 'beam', at: house.lamp, text: 'Light the beam' } : null;
    const l = lanterns.nearestUnlit(p);
    if (l) return { kind: 'lantern', lantern: l, at: l.lamp, text: 'Light' };
    if (house.open && flat(p, house.door) < LT.doorReach) return { kind: 'door', at: [house.door[0], house.door[1] + 2.2, house.door[2]], text: 'Climb' };
    return null;
  };

  const interact = (tg) => {
    if (tg.kind === 'lantern') {
      lanterns.light(tg.lantern);
      run.checkpoint = tg.lantern;
      if (lanterns.count === total) house.openDoor();
    } else if (tg.kind === 'door') {
      run.phase = 'climbing'; hero.locked = true;
      fadeThrough(LT.climbFade * 2, () => { hero.teleport(house.top, Math.atan2(house.top[0] - route.lighthouse.position[0], house.top[2] - route.lighthouse.position[2]) * 180 / Math.PI); run.onTop = true; }, () => { run.phase = 'play'; hero.locked = false; });
    } else if (tg.kind === 'beam') win();
  };

  const reset = () => {
    if (run.endShown) input.pop('end');
    Object.assign(run, { phase: 'play', t: 0, progress: 0, hour: K.startHour, darkness: 0, hits: 0, refill: 0, invuln: 0, checkpoint: null, onTop: false, seq: null, tilt: 0, endT: 0, endShown: false, fade: 0, finishTime: 0 });
    lanterns.reset(); house.reset(); shadows.reset();
    hero.teleport(route.start.position, route.start.yaw);
    hero.locked = false; hero.lanternLevel = 1; hero.lanternShown = 1;
    hud.hideEnd();
    scene.engine.env.time = K.startHour;
  };
  run.reset = reset;

  scene.system((world, dt) => {
    if (run.phase === 'won' || run.phase === 'lost') {
      run.endT += dt;
      if (run.phase === 'lost') run.fade = clamp01(run.endT / 4) * 0.82;
      const waited = Math.max(run.endT, (performance.now() - run.endAt) / 1000);
      if (!run.endShown && waited >= (run.phase === 'won' ? LT.endDelay : 4)) showEnd();
      if (run.endShown && input.pressed('retry')) reset();
    } else {
      run.t += dt;
      run.progress = clamp01(run.t / K.runSeconds);
      run.hour = K.startHour + (K.nightHour - K.startHour) * run.progress;
      run.darkness = run.progress ** 1.3;
      scene.engine.env.time = run.hour;
      if (run.progress >= 1) lose();
    }

    run.invuln = Math.max(0, run.invuln - dt);
    if (run.phase === 'play' && !hero.locked && input.pressed('interact')) { const tg = target(); if (tg) interact(tg); }

    if (run.phase === 'collapsed') {
      run.collapseT += dt;
      if (!run.seq || !run.seq.flipped) hero.tilt = -80 * clamp01(run.collapseT / 0.5);
      if (run.collapseT >= 0.6 && !run.seq) {
        fadeThrough(H.collapseTime, () => {
          const r = respawnPoint();
          hero.teleport(r.p, r.yaw);
          shadows.clearNear(r.p, ST.clearOnRespawn);
          run.hits = 0; hero.lanternLevel = 1; run.invuln = H.invulnerable;
        }, () => { if (run.phase === 'collapsed') { run.phase = 'play'; hero.locked = false; } });
      }
    }
    stepSeq(dt);

    const safe = lanterns.safeAt(hero.pos[0], hero.pos[2]);
    if (safe && run.hits > 0 && run.phase === 'play') {
      run.refill += dt * HL.refillRate;
      if (run.refill >= 1) { run.refill = 0; run.hits -= 1; hero.lanternLevel = HL.levels[run.hits]; }
    }

    shadows.update(dt, { darkness: run.darkness, hunting: run.phase !== 'won', lost: run.phase === 'lost', invulnerable: run.invuln > 0 || run.phase !== 'play', onHit: hit });
    house.update(dt);
  }, 0);

  scene.controller({
    update(dt, inp, engine) {
      hero.update(dt, inp, engine);
      hud.frame(dt);
      hud.count(lanterns.count, total);
      hud.hand(H.maxHits - run.hits);
      hud.sun(run.progress);
      hud.line(U.openingLine, run.phase === 'play' && run.t < U.openingSeconds);
      hud.fade(run.fade);
      const tg = target();
      const s = tg ? scene.toScreen(tg.at, { offset: [0, 0.45, 0] }) : null;
      hud.prompt(input.prompt('interact')?.label || 'E', tg?.text, s && s.onScreen ? s : null);
    },
  });
  scene.debugHud(false);
  scene.engine.env.time = K.startHour;
  return run;
}
