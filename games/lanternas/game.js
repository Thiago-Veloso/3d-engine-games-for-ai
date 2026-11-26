import { startRun } from './play/run.js';

export async function setup(scene, kit) {
  scene.performance({ target: 60, auto: true, watch: true, key: 'lanternas.graphics' });
  scene.environment({ time: 17.2 });
  const ground = await scene.build((p, k) => ({ mesh: k.plane(200, 200, { segX: 4, segZ: 4 }), material: { name: 'ground', texture: k.tex('solid', { color: '#b8a27a', noise: 0.08 }), roughness: 0.9, scale: 3 } }));
  scene.add(ground);
  await startRun(scene, kit);
}
