// Lake2 fishing. The old fisherman's rod leans by the cabin door; take it (interact) and it is held in view with its float
// dangling from the tip. Hold `fish` to draw the rod back (power, and a ring marks where the float will land), release to
// cast. The float flies on its line and settles on the water with rings; then wait: the wind, the birds, small nibbles
// (the float twitches, a plip), and the bite: the float is pulled under with a plunk. Strike (`fish`) in that moment; too
// soon on a nibble and it lets go, too late and it is gone. Hooked, hold `fish` to reel: the line's tension rises with each
// run of the fish (the rod bends, the line strains, the bar warms); ease off when it runs or the line snaps, keep reeling or
// it throws the hook. What bites depends on where the float lies (components/fish.js): roach, perch and pike near the
// shore, trout further out, and the rare Arctic char only in the deep water. Landed fish are held up, then kept.
// `rod` puts the rod away or takes it out. addFishing(scene, { kit, level, prompt, hud, water, rodSpot, onCatch }) -> state.
import { rollFish } from '../components/fish.js';
import { ROD } from '../assets/rod.js';

export const FISH = {
  hold: [0.27, -0.3, 0.42],       // the hand, from the eye: right, up, forward (m)
  charge: 1.1, minPower: 0.15,    // seconds to full power
  speed: [5, 9.5], angle: 26,     // launch speed (m/s) from no power to full, elevation (deg) at level view
  maxLine: 26, floatSize: 1.9, dangle: 0.55,
  wait: [4, 12], nibbles: [0, 3], nibbleEarly: 0.4, spooked: [4, 8],   // seconds to the bite, nibbles before it, punishment window, wait after
  reel: 1.15, drag: 3.2, landAt: 1.7, snapAfter: 0.45, slackAfter: 3.2,
  runEvery: [1.6, 4], runFor: [0.7, 1.8], fishSpeed: 1.7,
  showCatch: 3.4,
};

// small quaternion helpers (x, y, z, w)
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qeuler = (x, y, z) => qmul(qmul([0, Math.sin(y / 2), 0, Math.cos(y / 2)], [Math.sin(x / 2), 0, 0, Math.cos(x / 2)]), [0, 0, Math.sin(z / 2), Math.cos(z / 2)]);
const qrot = (q, v) => { const [x, y, z, w] = q, t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])]; return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]]; };
const qfromY = (d) => { const l = Math.hypot(d[0], d[1], d[2]) || 1, x = d[0] / l, y = d[1] / l, z = d[2] / l; if (y < -0.9999) return [1, 0, 0, 0]; const q = [z, 0, -x, 1 + y], n = Math.hypot(...q); return q.map((v) => v / n); };
const HIDE = [0, -500, 0];

export async function addFishing(scene, { kit, level = 0, prompt, hud, water, rodSpot, onCatch = () => {} }) {
  const E = scene.engine, input = scene.input, A = scene.audio, rng = kit.noise.rng(29), R = (a, b) => a + (b - a) * rng();
  const [rodAsset, floatAsset] = await Promise.all([scene.asset('rod', { seed: 1 }), scene.asset('bobber', { seed: 1, size: FISH.floatSize })]);
  const lineAsset = await scene.build((p, k) => ({ parts: [{ mesh: k.cylinder(0.0028, 1, { segments: 4, caps: false }), material: { name: 'fishing line', color: '#d8d2c2', roughness: 0.4, emissive: '#ffffff', emissiveStrength: 0.12, castShadow: false } }] }), {});
  const aimAsset = await scene.build((p, k) => ({ parts: [{ mesh: k.torus(0.32, 0.018, { radialSegments: 28, tubularSegments: 4 }).rotate(90, 0, 0).scale(1, 0.2, 1), material: { name: 'cast mark', color: '#fff6e0', emissive: '#fff2d0', emissiveStrength: 0.8, opacity: 0.45, castShadow: false } }] }), {});
  const { makeRipples } = await import('../vfx/ripples.js');
  const ripples = await makeRipples(scene, { level });
  const world = scene.world;
  const leaning = scene.add(rodAsset, { position: rodSpot.position, rotation: rodSpot.rotation, name: 'rod (leaning)', collider: false, static: false });
  const rod = scene.add(rodAsset, { position: HIDE.slice(), static: false, collider: false, name: 'rod' });
  const float = scene.add(floatAsset, { position: HIDE.slice(), static: false, collider: false, name: 'float' });
  const aim = scene.add(aimAsset, { position: HIDE.slice(), static: false, collider: false, name: 'cast mark' });
  const SEG = 8, line = Array.from({ length: SEG }, () => scene.add(lineAsset, { position: HIDE.slice(), static: false, collider: false, name: 'line' }));
  const T = (id) => world.get(id, 'transform');
  const bendMat = rodAsset.parts[0].material, bend = bendMat.spec.params;
  const strain = scene.sound('strain', { volume: 0, playing: false });

  const st = {
    hasRod: false, out: false, state: 'none', power: 0, fish: null, tension: 0, lineLen: 0, caught: [], misses: 0, sinceRare: 0,
    floatPos: HIDE.slice(), floatVel: [0, 0, 0], tip: [0, 0, 0], depth: 0, bites: 0, snaps: 0, lost: 0,
  };
  let t = 0, timer = 0, nibbles = [], biteAt = 0, lastNibble = -9, rodPitch = 0.4, swing = 0, clickT = 0, rumbleT = 0, overT = 0, slackT = 0;
  let runT = 0, runLeft = 0, fishDir = [0, 0], fishPos = [0, 0], stamina = 1, wob = 0, showT = 0, shown = null, fishAssetP = null, aimOk = false;

  const cam = () => E.camera;
  const eyeBasis = () => { const c = cam(), sy = Math.sin(c.yaw), cy = Math.cos(c.yaw); return { fwd: [-sy, 0, -cy], right: [cy, 0, -sy] }; };
  const ground = (x, z) => E.player.floorAt(x, z, level + 3).y;
  const onWater = (x, z) => ground(x, z) < level - 0.05;
  const canFish = () => st.hasRod && st.out && water.mode !== 'swim' && E.controller == null && E.player.mode === 'walk';

  // ---------- the rod in hand, the float and the line ----------
  function placeRod(dt) {
    const c = cam(), { right } = eyeBasis(), f = c.forward(), up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
    let target = 0.42, roll = -0.12, yawOff = 0.06;
    if (st.state === 'charge') { target = 0.42 + st.power * 1.05; roll = -0.25; }
    else if (st.state === 'flight' || st.state === 'wait' || st.state === 'bite' || st.state === 'reelback') target = 0.28;
    else if (st.state === 'fight') { target = 0.75 + st.tension * 0.25; roll = -0.2 + Math.sin(t * 23) * 0.02 * st.tension; }
    else if (st.state === 'landed') target = 0.95;
    if (swing > 0) { swing -= dt; target = 0.05; }
    rodPitch += (target - rodPitch) * Math.min(1, (swing > 0 ? 22 : 7) * dt);
    const breathe = Math.sin(t * 1.3) * 0.006, h = FISH.hold;
    const pos = [0, 1, 2].map((k) => c.position[k] + right[k] * h[0] + up[k] * (h[1] + breathe) + f[k] * h[2]);
    const q = qeuler(c.pitch * 0.55 + rodPitch, c.yaw + yawOff, roll);
    const tr = T(rod); tr.position = pos; tr.rotation = q;
    const tipLocal = [0, 0, ROD.butt - ROD.length];
    const tip = qrot(q, tipLocal);
    st.tip = [pos[0] + tip[0] + bend[0], pos[1] + tip[1] + bend[1], pos[2] + tip[2] + bend[2]];
    return { pos, q };
  }
  function setBend(v) {
    if (Math.abs(v[0] - bend[0]) + Math.abs(v[1] - bend[1]) + Math.abs(v[2] - bend[2]) < 0.002) return;
    bend[0] = v[0]; bend[1] = v[1]; bend[2] = v[2]; E.renderer.writeMaterial(bendMat);
  }
  function drawLine(end, sag, onSurface) {
    let prev = st.tip;
    for (let i = 1; i <= SEG; i++) {
      const s = i / SEG, p = [0, 1, 2].map((k) => st.tip[k] + (end[k] - st.tip[k]) * s);
      p[1] -= sag * 4 * s * (1 - s);
      if (onSurface) p[1] = Math.max(p[1], level + 0.004);
      const d = [p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]], len = Math.hypot(d[0], d[1], d[2]);
      const tr = T(line[i - 1]); tr.position = prev.slice(); tr.rotation = qfromY(d); tr.scale = [1, Math.max(len, 1e-3), 1];
      prev = p;
    }
  }
  function hideAll() { for (const id of [rod, float, aim, ...line]) T(id).position = HIDE.slice(); setBend([0, 0, 0]); ripples.show(false); }
  function setFloat(p, tilt = 0) { st.floatPos = p; const tr = T(float); tr.position = p.slice(); tr.rotation = qeuler(tilt, 0, tilt * 0.6); }

  // ---------- the states ----------
  function toIdle() { st.state = 'idle'; st.fish = null; st.tension = 0; strain.volume = 0; if (strain.playing) strain.stop(0.2); ripples.show(false); hud.tension(null); }
  function startWait(spooked = false) {
    st.state = 'wait';
    timer = 0; biteAt = spooked ? R(...FISH.spooked) + R(...FISH.wait) * 0.5 : R(...FISH.wait);
    const n = Math.floor(R(FISH.nibbles[0], FISH.nibbles[1] + 0.999));
    nibbles = Array.from({ length: n }, () => R(1.5, Math.max(1.6, biteAt - 0.8))).sort((a, b) => a - b);
  }
  function land(p) {
    const wet = onWater(p[0], p[2]);
    setFloat([p[0], wet ? level : p[1], p[2]]);
    if (!wet) { A.play('step', { position: p, volume: 0.15, params: { surface: 'grass' } }); hud.note('Not much fishing on dry land'); st.state = 'reelback'; return; }
    st.depth = level - ground(p[0], p[2]);
    A.play('plop', { position: p, volume: 0.7, params: { size: 0.4 } });
    ripples.at(p[0], p[2]); ripples.show(true); ripples.pulse(1); ripples.idle(1);
    startWait();
  }
  function strike() {
    const luck = Math.min(1, st.sinceRare / 4);
    st.fish = st.fish || rollFish(rng, st.depth, luck);
    st.state = 'fight'; st.bites++;
    const f = st.fish;
    fishPos = [st.floatPos[0], st.floatPos[2]];
    const c = cam().position, dx = fishPos[0] - c[0], dz = fishPos[1] - c[2], dl = Math.hypot(dx, dz) || 1;
    fishDir = [dx / dl, dz / dl]; st.lineLen = dl; stamina = 1; runT = 0.3; runLeft = 0; overT = 0; slackT = 0; st.tension = 0.35;
    A.play('thrash', { position: st.floatPos, volume: 0.7, params: { size: Math.min(1, f.fight) } });
    ripples.pulse(1);
    strain.play();
    fishAssetP = scene.asset('fish', { species: f.species, length: f.length, seed: 3 });
    input.rumble({ strong: 0.5, weak: 0.3, duration: 140 });
  }
  function lose(text) { hud.note(text); st.lost++; A.play('plop', { position: st.floatPos, volume: 0.4, params: { size: 0.2 } }); st.fish = null; st.state = 'reelback'; strain.stop(0.2); hud.tension(null); }
  async function landed() {
    const f = st.fish;
    st.state = 'landed'; showT = FISH.showCatch; strain.stop(0.2); hud.tension(null); ripples.show(false);
    A.play('landed', { position: cam().position, volume: 0.7 });
    st.sinceRare = f.rare ? 0 : st.sinceRare + 1;
    const best = st.caught.every((c) => c.weight < f.weight) && st.caught.length > 0;
    st.caught.push(f);
    hud.card({ ...f, best });
    const asset = await fishAssetP;
    shown = scene.add(asset, { position: HIDE.slice(), static: false, collider: false, name: 'caught fish' });
    onCatch(f, st.caught);
  }

  // ---------- input ----------
  input.onAction('rod', () => {
    if (!st.hasRod || water.mode === 'swim' || st.state === 'fight' || st.state === 'landed') return;
    st.out = !st.out;
    if (!st.out) { hideAll(); st.state = 'stowed'; } else toIdle();
    A.play('pickup', { position: cam().position, volume: 0.35 });
  });
  const nearRod = () => {
    if (st.hasRod) return false;
    const c = cam(), f = c.forward();
    return rodSpot.points.some((p) => { const d = [p[0] - c.position[0], p[1] - c.position[1], p[2] - c.position[2]], l = Math.hypot(...d); return l < 2.4 && (d[0] * f[0] + d[1] * f[1] + d[2] * f[2]) / l > 0.86; });
  };
  input.onAction('interact', () => {
    if (!nearRod() || E.controller != null) return;
    st.hasRod = true; st.out = true; T(leaning).position = HIDE.slice();
    A.play('pickup', { position: cam().position, volume: 0.6 });
    toIdle(); onCatch(null, st.caught);
  });

  // ---------- every frame ----------
  scene.system((w, dt) => {
    t += dt;
    if (!st.hasRod) { if (nearRod()) prompt.want('take the rod', 'interact', 1); return; }
    if (st.out && !canFish() && st.state !== 'stowed') {                 // swimming: the rod goes away with everything on it
      if (st.state === 'fight') lose('It got away');
      hideAll(); st.state = 'stowed'; st.wasOut = true; return;
    }
    if (st.state === 'stowed') { if (st.wasOut && canFish()) { st.wasOut = false; toIdle(); } else return; }
    if (!st.out) return;
    placeRod(dt);
    const held = input.held('fish'), pressed = input.pressed('fish'), released = input.released('fish');
    const c = cam();
    switch (st.state) {
      case 'idle': {
        const dangle = [st.tip[0], st.tip[1] - FISH.dangle, st.tip[2]];
        setFloat(dangle, Math.sin(t * 1.7) * 0.12); drawLine(dangle, 0, false); setBend([0, -0.01, 0]);
        T(aim).position = HIDE.slice();
        if (pressed) { st.state = 'charge'; st.power = 0; timer = 0; }
        else if (!(st.casts >= 2)) prompt.want('hold to cast', 'fish', -1);
        break;
      }
      case 'charge': {
        timer += dt; st.power = Math.min(1, FISH.minPower + (1 - FISH.minPower) * Math.pow(timer / FISH.charge, 0.85));
        hud.power(st.power);
        const dangle = [st.tip[0], st.tip[1] - FISH.dangle * 0.8, st.tip[2]];
        setFloat(dangle, 0.3); drawLine(dangle, 0, false);
        const v = launch(); const hit = predict(st.tip, v);
        aimOk = hit && onWater(hit[0], hit[2]);
        T(aim).position = aimOk ? [hit[0], level + 0.01, hit[2]] : HIDE.slice();
        if (!held || released) {
          hud.power(null); T(aim).position = HIDE.slice();
          st.floatVel = v; setFloat(st.tip.slice()); st.state = 'flight'; swing = 0.18; st.casts = (st.casts || 0) + 1;
          A.play('cast', { position: c.position, volume: 0.55, rate: 0.95 + st.power * 0.1 });
        }
        break;
      }
      case 'flight': {
        const p = st.floatPos.slice(), v = st.floatVel;
        v[1] -= 9.8 * dt; for (let k = 0; k < 3; k++) { v[k] *= Math.exp(-0.15 * dt); p[k] += v[k] * dt; }
        setFloat(p, 0.6);
        const g = ground(p[0], p[2]), floor = Math.max(g, level);
        drawLine(p, 0.15, false);
        if (p[1] <= floor) land([p[0], floor, p[2]]);
        else if (Math.hypot(p[0] - c.position[0], p[2] - c.position[2]) > FISH.maxLine) { st.floatVel = [0, Math.min(0, v[1]), 0]; }
        break;
      }
      case 'wait': case 'bite': {
        timer += dt;
        const p = st.floatPos; let dip = Math.sin(t * 2.1) * 0.006, tilt = Math.sin(t * 1.4) * 0.05;
        if (nibbles.length && timer > nibbles[0]) {
          nibbles.shift(); lastNibble = timer;
          A.play('nibble', { position: p, volume: 0.5, rate: 0.9 + rng() * 0.2 }); ripples.pulse(0.35);
        }
        const sinceN = timer - lastNibble; if (sinceN < 0.3) { dip -= 0.022 * Math.sin(Math.PI * sinceN / 0.3); tilt += 0.15; }
        if (st.state === 'wait' && timer > biteAt) {
          st.state = 'bite'; st.biteT = 0; st.fish = rollFish(rng, st.depth, Math.min(1, st.sinceRare / 4));
          A.play('bite', { position: p, volume: 0.85 }); ripples.pulse(1); input.rumble({ strong: 0.3, weak: 0.5, duration: 160 });
        }
        if (st.state === 'bite') {
          st.biteT += dt; dip = -0.11 - Math.sin(st.biteT * 9) * 0.02; tilt = 0.4;
          if (st.biteT > st.fish.window) { st.fish = null; st.misses++; hud.note('Missed it'); ripples.pulse(0.3); startWait(); }
          else prompt.want('strike!', 'fish', 2);
        }
        setFloat([p[0], level + dip, p[2]], tilt);
        drawLine(p, Math.min(0.6, Math.hypot(p[0] - c.position[0], p[2] - c.position[2]) * 0.035), true);
        setBend([0, -0.02, 0]);
        if (pressed) {
          if (st.state === 'bite') strike();
          else if (timer - lastNibble < FISH.nibbleEarly) { hud.note('Too soon: it let go'); ripples.pulse(0.3); startWait(true); }
          else st.state = 'reelback';
        }
        break;
      }
      case 'fight': fight(dt, held, c); break;
      case 'reelback': {
        const p = st.floatPos.slice(), to = [c.position[0] - p[0], 0, c.position[2] - p[2]], d = Math.hypot(to[0], to[2]);
        const sp = 5 * dt;
        if (d < 1.6 || !onWater(p[0], p[2])) { toIdle(); break; }
        p[0] += (to[0] / d) * sp; p[2] += (to[2] / d) * sp; p[1] = level;
        setFloat(p, 0.5); drawLine(p, 0, true); ripples.at(p[0], p[2]);
        clickT -= dt; if (clickT <= 0) { A.play('click', { position: c.position, volume: 0.18, rate: 1.1 }); clickT = 0.07; }
        break;
      }
      case 'landed': {
        showT -= dt;
        const { right } = eyeBasis(), f = c.forward(), sw = Math.sin(t * 5.5) * 0.18 * Math.min(1, showT);
        const hang = [st.tip[0] - f[0] * 0.2, st.tip[1] - 0.45, st.tip[2] - f[2] * 0.2];
        const fp = [c.position[0] + f[0] * 0.75 + right[0] * 0.08, c.position[1] - 0.12, c.position[2] + f[2] * 0.75 + right[2] * 0.08];
        drawLine([fp[0], fp[1] + st.fish.length * 0.5, fp[2]], 0, false);
        setFloat(hang, 0.2);
        if (shown != null) { const tr = T(shown); tr.position = fp; tr.rotation = qeuler(-1.45 + sw * 0.3, c.yaw + Math.PI / 2 + sw, Math.sin(t * 9) * 0.25 * Math.min(1, showT)); }
        if (showT <= 0) { if (shown != null) { world.destroy(shown); shown = null; } hud.card(null); toIdle(); }
        break;
      }
    }
  });

  function launch() {
    const c = cam(), { fwd } = eyeBasis(), a = (FISH.angle * Math.PI) / 180 + Math.max(-0.3, Math.min(0.5, c.pitch * 0.4));
    const s = FISH.speed[0] + (FISH.speed[1] - FISH.speed[0]) * st.power;
    return [fwd[0] * Math.cos(a) * s, Math.sin(a) * s, fwd[2] * Math.cos(a) * s];
  }
  function predict(from, v0) {
    const p = from.slice(), v = v0.slice();
    for (let i = 0; i < 200; i++) {
      v[1] -= 9.8 * 0.03; for (let k = 0; k < 3; k++) { v[k] *= Math.exp(-0.15 * 0.03); p[k] += v[k] * 0.03; }
      if (p[1] <= Math.max(level, ground(p[0], p[2]))) return p;
    }
    return null;
  }

  function fight(dt, held, c) {
    const f = st.fish, reel = held ? Math.max(0.35, input.value('fish')) : 0;
    // the fish: calm wandering, then runs away from the angler; tiring as it fights
    runT -= dt;
    if (runLeft > 0) { runLeft -= dt; if (runLeft <= 0) runT = R(...FISH.runEvery) * (1.6 - stamina * 0.6); }
    else if (runT <= 0 && stamina > 0.12) { runLeft = R(...FISH.runFor) * (0.5 + stamina * 0.5); st.tension += 0.12 * f.fight; A.play('thrash', { position: st.floatPos, volume: 0.55 * f.fight, params: { size: f.fight } }); ripples.pulse(0.8); }
    const pull = runLeft > 0 ? stamina : 0.2 * stamina;
    wob += dt * (0.6 + pull);
    const cp = [c.position[0], c.position[2]], away = [fishPos[0] - cp[0], fishPos[1] - cp[1]], dl = Math.hypot(...away) || 1;
    const side = Math.sin(wob * 0.9) * 0.8, ax = away[0] / dl, az = away[1] / dl;
    const dir = [ax - az * side, az + ax * side], dn = Math.hypot(...dir);
    const sp = FISH.fishSpeed * f.fight * pull;
    fishPos[0] += (dir[0] / dn) * sp * dt; fishPos[1] += (dir[1] / dn) * sp * dt;
    if (!onWater(fishPos[0], fishPos[1])) { fishPos[0] -= (dir[0] / dn) * sp * dt * 1.5; fishPos[1] -= (dir[1] / dn) * sp * dt * 1.5; }
    stamina = Math.max(0, stamina - dt * (0.025 + 0.06 * st.tension * pull) / Math.max(0.5, f.fight));
    // the line: reeling shortens it; a fish pulling against a held reel raises the tension, an idle reel lets line out
    if (reel > 0) st.lineLen -= FISH.reel * reel * (1 - 0.55 * Math.min(1, st.tension)) * dt;
    let dist = Math.hypot(fishPos[0] - cp[0], fishPos[1] - cp[1]);
    if (dist > st.lineLen) {
      if (reel > 0) { const k = st.lineLen / dist; fishPos[0] = cp[0] + (fishPos[0] - cp[0]) * k; fishPos[1] = cp[1] + (fishPos[1] - cp[1]) * k; dist = st.lineLen; }
      else { st.lineLen = dist; clickT -= dt * (1 + pull * 3); if (clickT <= 0) { A.play('click', { position: c.position, volume: 0.22, rate: 1.2 }); clickT = 0.06; } }
    }
    const target = reel > 0 ? 0.12 + 0.18 * reel + 0.72 * pull * f.fight * reel : 0.04 + 0.16 * pull;
    st.tension += (target - st.tension) * Math.min(1, 4 * dt) + Math.sin(t * 17) * 0.01 * pull;
    st.tension = Math.max(0, st.tension);
    // too tight for too long: the line parts; too slack for too long: the hook comes free
    overT = st.tension > 1 ? overT + dt : Math.max(0, overT - dt * 2);
    slackT = st.tension < 0.1 && reel === 0 ? slackT + dt : Math.max(0, slackT - dt * 2);
    if (overT > FISH.snapAfter) { st.snaps++; A.play('click', { position: c.position, volume: 0.6, rate: 0.6 }); setBend([0, 0, 0]); return lose('The line snapped'); }
    if (slackT > FISH.slackAfter) return lose('It threw the hook');
    if (st.lineLen < FISH.landAt) return landed();
    // what you see and hear: the float dragged under, the rod bent toward the fish, the bar, the line's strain
    const fp = [fishPos[0], level - 0.03 - 0.1 * Math.min(1, st.tension), fishPos[1]];
    setFloat(fp, 0.6 + st.tension * 0.4); ripples.at(fp[0], fp[2]);
    const to = [fp[0] - st.tip[0], fp[1] - st.tip[1], fp[2] - st.tip[2]], tl = Math.hypot(...to) || 1, b = 0.12 + 0.4 * Math.min(1.2, st.tension);
    setBend([(to[0] / tl) * b, (to[1] / tl) * b - 0.05 * st.tension, (to[2] / tl) * b]);
    drawLine(fp, Math.max(0, 0.4 * (1 - st.tension * 2)), true);
    hud.tension(st.tension, st.lineLen);
    strain.volume = Math.min(0.6, st.tension * st.tension * 0.55); strain.rate = 0.8 + 0.5 * Math.min(1, st.tension);
    if (reel > 0) { clickT -= dt * reel; if (clickT <= 0) { A.play('click', { position: c.position, volume: 0.16, rate: 0.95 + rng() * 0.1 }); clickT = 0.085; } }
    rumbleT -= dt; if (st.tension > 0.55 && rumbleT <= 0) { input.rumble({ strong: st.tension * 0.35, weak: st.tension * 0.5, duration: 110 }); rumbleT = 0.15; }
    if (st.tension > 0.85) prompt.want('ease off', 'fish', 2); else if (reel === 0) prompt.want('hold to reel', 'fish', 1);
  }

  st.debug = { stamina: () => stamina, fishPos: () => fishPos };
  return st;
}
