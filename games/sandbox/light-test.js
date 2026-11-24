// Engine check for local lights, ambient volumes and the animation tool: a dark open-front room lit by a warm lamp and
// a blue spot whose intensity is animated with keyframes.
export async function addLightTest(scene, kit, tex) {
  const room = await scene.build((p, k) => {
    const wall = (w, h, d, x, y, z) => k.box(w, h, d, { radius: 0.02 }).translate(x, y, z);
    const mesh = k.Mesh.merge(wall(6, 0.2, 5, 0, 0.1, 0), wall(6, 0.2, 5, 0, 3.1, 0), wall(0.2, 3, 5, -3, 1.6, 0), wall(0.2, 3, 5, 3, 1.6, 0), wall(6, 3, 0.2, 0, 1.6, -2.5));
    return { mesh, material: { name: 'room', texture: tex('plaster'), scale: 2 },
      lights: [{ position: [-1.2, 2.2, -1], intensity: 4, range: 7, color: '#ffc27a', flicker: 0.15 }] };
  });
  scene.add(room, { position: [14, 0, -4] });
  const spot = scene.light({ type: 'spot', position: [16, 2.8, -4], direction: [0, -1, 0.2], angle: 50, intensity: 8, range: 6, color: '#7ab8ff' });
  scene.animate(spot, { 'light.intensity': [[0, 8], [1.5, 2, 'inOut'], [3, 8, 'inOut']] }, { loop: true });
  scene.ambientVolume({ center: [14, 1.6, -4], size: [6, 3.2, 5], ambient: 0.12 });
}
