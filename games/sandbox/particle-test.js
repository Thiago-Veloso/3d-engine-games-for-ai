// Engine check for particles (every field explicit; the engine has no presets): snow around the camera, smoke and fire
// columns, a looping spark burst, and a column with shader hooks (color over life, sway) and params.
export function addParticleTest(scene) {
  const w = scene.world;
  w.create({ particles: { kind: 'area', count: 2500, size: 0.035, speed: 0.9, extent: 28, color: '#ffffff', opacity: 0.9, wind: 0.6, wobble: 0.6 } });
  w.create({ particles: { kind: 'column', position: [-3, 0.5, -1], count: 70, size: 0.35, life: 9, speed: 0.6, spread: 0.6, color: '#8a8a88', opacity: 0.35, wind: 0.8, growth: 4, wobble: 0.4 } });
  w.create({ particles: { kind: 'column', position: [-3, 0.1, -1], count: 60, size: 0.16, life: 0.9, speed: 1.1, spread: 0.12, color: '#ff8a2a', opacity: 0.9, emissive: 1, growth: 0.3, wobble: 0.15 } });
  w.create({ particles: { kind: 'column', position: [-11, 0.1, -4], count: 90, size: 0.12, life: 2.5, speed: 0.9, spread: 0.15, color: '#ffd27a', opacity: 0.9, emissive: 1, growth: 2, seed: 7,
    params: [0.25, 0.5, 1.0, 0.6], // end color rgb, sway (m)
    shader: { vertex: 'p.x += sin(t * 3.0 + rnd.x * 6.28) * E.user[0].w * age;', color: 'col = mix(col, E.user[0].rgb * 4.0, smoothstep(0.2, 0.9, age)); a *= 1.0 - age * 0.5;' } } });
  const sparks = { kind: 'burst', position: [3, 1, -1], count: 40, size: 0.02, life: 0.7, speed: 4, gravity: 6, color: '#ffb040', opacity: 1, emissive: 1, upward: 2 };
  scene.system((world, dt, time) => {
    if (Math.floor(time * 0.7) !== Math.floor((time - dt) * 0.7)) world.create({ particles: { ...sparks } });
  });
}
