// Engine check for particles: snow around the camera, smoke and fire columns, a looping spark burst.
export function addParticleTest(scene) {
  const w = scene.world;
  w.create({ particles: { preset: 'snow', count: 2500 } });
  w.create({ particles: { preset: 'smoke', position: [-3, 0.5, -1] } });
  w.create({ particles: { preset: 'fire', position: [-3, 0.1, -1] } });
  scene.system((world, dt, time) => {
    if (Math.floor(time * 0.7) !== Math.floor((time - dt) * 0.7)) world.create({ particles: { preset: 'sparks', position: [3, 1, -1] } });
  });
}
