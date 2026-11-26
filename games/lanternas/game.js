import { startRun } from './play/run.js';
import { buildIsland } from './world/island.js';

export async function setup(scene, kit) {
  scene.performance({ target: 60, auto: true, watch: true, key: 'lanternas.graphics' });
  scene.environment({ time: 17.2 });
  const island = await buildIsland(scene, kit);
  await startRun(scene, kit, { models: island.models });
}
