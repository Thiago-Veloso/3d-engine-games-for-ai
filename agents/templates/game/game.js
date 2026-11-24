export async function setup(scene, kit) {
  scene.environment({ time: 16 });
  const ground = await scene.build((p, k) => ({ mesh: k.plane(200, 200, { segX: 4, segZ: 4 }), material: { name: 'ground', texture: k.tex('solid', { color: '#7a8068', noise: 0.08 }), roughness: 0.9, scale: 3 } }));
  scene.add(ground);
  scene.player({ position: [0, 5], yaw: 0 });
}
