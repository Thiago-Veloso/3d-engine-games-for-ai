export function addFogTest(scene) {
  const q = new URLSearchParams(location.search);
  if (q.get('fog') !== '1') return null;
  const fog = scene.volumetric({
    density: Number(q.get('fogDensity') || 0.012), heightFalloff: 0.18, height: 0, anisotropy: 0.65, albedo: '#e8eef5', ambient: 0.8, sun: 1, lights: 1, distance: 110,
    params: [0.08, 0.6, 0.35, 0],
    shader: {
      functions: `
        fn fogHash(p: vec3f) -> f32 { let q = fract(p * 0.3183099 + vec3f(0.1, 0.7, 0.3)) * 17.0; return fract(q.x * q.y * q.z * (q.x + q.y + q.z)); }
        fn fogNoise(p: vec3f) -> f32 {
          let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(fogHash(i), fogHash(i + vec3f(1, 0, 0)), u.x), mix(fogHash(i + vec3f(0, 1, 0)), fogHash(i + vec3f(1, 1, 0)), u.x), u.y),
                     mix(mix(fogHash(i + vec3f(0, 0, 1)), fogHash(i + vec3f(1, 0, 1)), u.x), mix(fogHash(i + vec3f(0, 1, 1)), fogHash(i + vec3f(1, 1, 1)), u.x), u.y), u.z);
        }`,
      density: `let drift = vec3f(t * 0.6, 0.0, t * 0.25); let n = fogNoise(p * V.user[0].x + drift) * 0.65 + fogNoise(p * V.user[0].x * 2.7 + drift * 1.7) * 0.35; density *= mix(1.0 - V.user[0].y, 1.0 + V.user[0].y, n);`,
    },
  });
  if (q.get('flashlight') !== '0') {
    const lamp = scene.light({ type: 'spot', position: [0, 1.6, 0], direction: [0, 0, -1], angle: 28, softness: 0.35, intensity: Number(q.get('lamp') || 0.6), range: 22, color: '#fff1d8', shadow: true, name: 'flashlight' });
    scene.system((w) => {
      const c = scene.engine.camera, f = c.forward(), t = w.get(lamp, 'transform'), l = w.get(lamp, 'light');
      t.position = [c.position[0] + f[2] * 0.25, c.position[1] - 0.25, c.position[2] - f[0] * 0.25]; l.direction = f;
    }, 100, 'real');
  }
  if (q.get('beam') === '1') scene.light({ type: 'spot', position: [-1.3, 5.5, -4.7], direction: [0.25, -1, 0], angle: 46, softness: 0.25, intensity: Number(q.get('beamPower') || 1.5), range: 12, color: '#ffd9a8', shadow: true, name: 'fog beam' });
  scene.engine.fogTest = fog;
  return fog;
}
