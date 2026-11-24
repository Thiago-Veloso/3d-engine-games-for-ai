import { addNightSky } from './night-sky.js';

export async function addNightTest(scene, kit, tex) {
  addNightSky(scene);
  const base = [96, 0, -106];
  const post = await scene.build((p, k) => {
    const pole = k.cylinder(0.08, 3.2, { radiusTop: 0.06, segments: 16 });
    const arm = k.box(0.9, 0.06, 0.06, { radius: 0.01 }).translate(0.42, 3.12, 0);
    const shade = k.cylinder(0.2, 0.14, { radiusTop: 0.02, segments: 24 }).translate(0.82, 2.98, 0);
    return { parts: [
      { mesh: k.Mesh.merge(pole, arm, shade), material: { name: 'lamp iron', color: '#22262a', roughness: 0.45, metallic: 1 } },
      { mesh: k.sphere(0.07, { widthSegments: 20, heightSegments: 14 }).translate(0.82, 2.96, 0), material: { name: 'lamp bulb', color: '#fff3dc', emissive: '#ffd9a8', emissiveStrength: 6, castShadow: false } },
    ], lights: [{ position: [0.82, 2.86, 0], intensity: 0.05, range: 25, color: '#ffd9a8', shadow: true }] };
  });
  scene.add(post, { position: base });
}
