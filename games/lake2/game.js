// Lake2: a quiet lake at golden hour with a fisherman's cabin to walk into. Composes the game; logic lives in its modules.
import { addLighting } from './lighting/lighting.js';
import { addWorld } from './level/world.js';
import { addAmbience } from './sounds/ambience.js';
import { defineControls } from './systems/controls.js';
import { addDoor } from './systems/door.js';
import { addFootsteps } from './systems/footsteps.js';
import { makePrompt } from './systems/prompt.js';
import { DIM } from './assets/cabin.js';

export async function setup(scene, kit) {
  addLighting(scene);
  const world = await addWorld(scene, kit);
  defineControls(scene.input);
  const prompt = makePrompt(scene);
  addAmbience(scene, {
    pier: [world.pier.x, 0.2, world.pier.z],
    stove: world.toWorld([-1.75, DIM.FY + 0.4, -1.0]),
    shore: [[6, 0.2, -6], [-20, 0.2, -10]],
  });
  const door = addDoor(scene, { entity: world.door, hinge: world.hinge, openAngle: -100, prompt });
  addFootsteps(scene, { surfaceAt: (x, z, y) => (y < 0.9 ? 'gravel' : 'grass') });
  scene.player({ position: [world.start.x, world.start.z], yaw: world.start.yaw });
  if (typeof window !== 'undefined') window.lake2 = { door, world };   // for playtests
}
