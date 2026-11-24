// Footsteps: a step sound every stride the walker covers on the ground (its horizontal speed integrated over time, so
// teleports never count), chosen by what it stands on (the collider's surface tag, else sand near the water and grass
// elsewhere). addFootsteps(scene, { surfaceAt(x, z, feetY) }).
const TUNE = { stride: 0.72, runStride: 1.05, volume: 0.35 };

export function addFootsteps(scene, { surfaceAt }) {
  const pl = scene.engine.player;
  let acc = 0, n = 0;
  scene.system((world, dt) => {
    if (pl.mode !== 'walk' || !pl.grounded || !(dt > 0)) { acc = 0; return; }
    const speed = Math.hypot(pl.vel[0] || 0, pl.vel[2] || 0);
    acc += speed * Math.min(dt, 0.25);
    const stride = speed > 6 ? TUNE.runStride : TUNE.stride;
    if (acc < stride) return;
    acc -= stride; n++;
    const p = scene.engine.camera.position, feet = p[1] - pl.eye;
    const surface = pl.ground?.surface || surfaceAt(p[0], p[2], feet);
    scene.audio.play('step', { position: [p[0], feet, p[2]], refDistance: 3, volume: TUNE.volume * (surface === 'wood' ? 1.1 : 1), params: { surface, variant: n % 6 } });
  });
}
