const GRASS = '#62952f';

export const PINE_GROUP = [
  { seed: 11, height: 7.2, at: [-3.2, -2.5] },
  { seed: 12, height: 5.6, width: 0.95, at: [-0.4, -4.2] },
  { seed: 13, height: 8.4, width: 1.05, at: [2.6, -3.0] },
  { seed: 14, height: 4.6, width: 1.1, at: [-5.4, 0.8] },
  { seed: 15, height: 6.4, width: 0.9, at: [0.6, 0.2] },
  { seed: 16, height: 3.8, width: 1.05, at: [3.6, 1.6] },
  { seed: 17, height: 6.9, width: 1, at: [5.8, -1.2] },
];

export async function setupStage(scene, kit, { pines = true } = {}) {
  scene.environment({
    time: 16.2, north: 25, haze: 1.3, clouds: 0.15,
    sky: { ambient: 1.1, reflections: 0.6 }, groundAlbedo: 0.25,
    sunIntensity: 1.1, warmth: 0.25, saturation: 1.1, exposure: 0.85,
  });
  scene.rendering({ antialias: 'taa', ao: { intensity: 1.4, radius: 1.2, thickness: 0.2 }, shadows: { softness: 1.6 } });
  scene.controller('none');
  scene.camera({ position: [0, 15, 13.5], target: [0, 2, -1], fov: 40 });
  const ground = await scene.build((p, k) => ({ mesh: k.plane(120, 120, { segX: 4, segZ: 4 }), material: { name: 'stage grass', color: GRASS, roughness: 0.95, specular: 0.3 } }));
  scene.add(ground, { collider: false });
  if (!pines) return;
  for (const { at, ...params } of PINE_GROUP) {
    const pine = await scene.asset('pine', params);
    scene.add(pine, { position: [at[0], 0, at[1]], rotation: [0, params.seed * 47, 0] });
  }
}
