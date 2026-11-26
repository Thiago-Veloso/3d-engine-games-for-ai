import { startRun } from './play/run.js';
import { clock } from './play/tuning.js';
import { buildIsland } from './world/island.js';
import { setupMood, lightRun, beamModel } from './light/mood.js';
import { startAudio } from './sounds/mix.js';

export async function setup(scene, kit) {
  scene.performance({ target: 60, auto: true, watch: true, key: 'lanternas.graphics' });
  setupMood(scene, clock.startHour);
  const island = await buildIsland(scene, kit);
  const run = await startRun(scene, kit, { models: { ...island.models, beam: await beamModel(scene) } });
  lightRun(scene, run);
  startAudio(scene, run, island);
}
