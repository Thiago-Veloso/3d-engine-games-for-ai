// Footsteps: one step sound per real stride the walker covers on the ground (its horizontal speed integrated over time, so
// teleports never count): about 0.8 m a step walking, 1.45 m running, shorter when a stick is pushed halfway. The sound
// follows what is underfoot (systems/ground.js: wood, dirt, grass, forest floor, sand, or water when wading, with its depth),
// alternates left and right feet, never repeats the last take, and a landing after a jump or a fall thumps.
// addFootsteps(scene, { surfaceAt(x, z, feetY, ground) -> { surface, depth }, rng (kit.noise.rng), muted() }).
export const TUNE = {
  // [speed m/s, stride m]: a person's step length grows with speed (walk 1.4 m/s: 0.72 m; brisk 2 m/s: 0.8 m; run 4.5 m/s: 1.45 m)
  stride: [[0, 0.55], [1.4, 0.72], [2.0, 0.8], [3.0, 1.0], [4.5, 1.45], [7, 1.8]],
  volume: 0.32,
  surface: { grass: 0.7, forest: 0.8, dirt: 0.85, sand: 0.65, wood: 0.95, water: 0.9 },   // relative loudness (recipes are normalized)
  run: 1.25, land: 1.4, landSpeed: 3.2, variants: 8, side: 0.14,
};

export function strideAt(speed) {
  const s = TUNE.stride;
  for (let i = 1; i < s.length; i++) if (speed <= s[i][0]) { const [a, b] = [s[i - 1], s[i]], t = (speed - a[0]) / (b[0] - a[0]); return a[1] + (b[1] - a[1]) * t; }
  return s[s.length - 1][1];
}

export function addFootsteps(scene, { surfaceAt, rng, muted = () => false }) {
  const pl = scene.engine.player;
  const st = { acc: 0, n: 0, last: -1, prevVy: 0, wasGrounded: true, steps: [] };   // steps: the last 32 { t, surface } (playtests)
  let t = 0;
  const play = (surface, depth, opts) => {
    const cam = scene.engine.camera, feet = cam.position[1] - pl.eye, side = st.n % 2 ? 1 : -1;
    let v; do v = Math.floor(rng() * TUNE.variants); while (v === st.last && TUNE.variants > 1);
    st.last = v; st.n++;
    const rx = Math.cos(cam.yaw) * TUNE.side * side, rz = -Math.sin(cam.yaw) * TUNE.side * side;   // the foot that lands, a little to the side
    const vol = TUNE.volume * (TUNE.surface[surface] ?? 0.8) * (opts.run ? TUNE.run : 1) * (opts.land ? TUNE.land : 1) * (0.9 + rng() * 0.2);
    scene.audio.play('step', { position: [cam.position[0] + rx, feet, cam.position[2] + rz], refDistance: 3, volume: vol, rate: 0.96 + rng() * 0.08,
      params: { surface, variant: v, depth: surface === 'water' ? Math.round(depth * 4) / 4 : 0, run: opts.run ? 1 : 0, land: opts.land ? 1 : 0 } });
    st.steps.push({ t: +t.toFixed(2), surface }); if (st.steps.length > 32) st.steps.shift();
  };
  scene.system((world, dt) => {
    t += dt;
    if (scene.engine.controller || pl.mode !== 'walk' || !(dt > 0) || muted()) { st.acc = 0; st.wasGrounded = pl.grounded; return; }
    const p = scene.engine.camera.position, feet = p[1] - pl.eye;
    if (pl.grounded && !st.wasGrounded && st.prevVy < -TUNE.landSpeed) {                      // landed
      const g = surfaceAt(p[0], p[2], feet, pl.ground); play(g.surface, g.depth, { land: true }); st.acc = 0;
    }
    st.wasGrounded = pl.grounded; st.prevVy = pl.vel[1];
    if (!pl.grounded) return;
    const speed = Math.hypot(pl.vel[0] || 0, pl.vel[2] || 0);
    if (speed < 0.3) { st.acc = Math.min(st.acc, strideAt(0.3) * 0.5); return; }           // standing still: the next step comes soon
    st.acc += speed * Math.min(dt, 0.25);
    const stride = strideAt(speed);
    if (st.acc < stride) return;
    st.acc -= stride;
    if (st.acc > stride) st.acc = 0;                                                          // a long hitch: never a burst of steps
    const g = surfaceAt(p[0], p[2], feet, pl.ground);
    play(g.surface, g.depth, { run: speed > 3.4 });
  });
  return st;
}
