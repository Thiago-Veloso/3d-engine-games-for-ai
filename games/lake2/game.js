// Lake2: a quiet lake at golden hour with a fisherman's cabin; take his rod, fish the lake, swim in it. Composes the game;
// logic lives in its modules.
import { addLighting } from './lighting/lighting.js';
import { addWorld } from './level/world.js';
import { WATER, CABIN } from './level/terrain.js';
import { addAmbience } from './sounds/ambience.js';
import { defineControls, applyWalk } from './systems/controls.js';
import { addDoor } from './systems/door.js';
import { addFootsteps } from './systems/footsteps.js';
import { makeGround } from './systems/ground.js';
import { makePrompt } from './systems/prompt.js';
import { addWater } from './systems/water.js';
import { addUnderwater } from './shaders/underwater.js';
import { makeWaterFx } from './vfx/water.js';
import { addFishing } from './systems/fishing.js';
import { addGoal } from './systems/goal.js';
import { makeHud } from './ui/hud.js';
import { DIM } from './assets/cabin.js';
import { ROD } from './assets/rod.js';

export async function setup(scene, kit) {
  const light = await addLighting(scene);
  const world = await addWorld(scene, kit);
  defineControls(scene.input);
  const prompt = makePrompt(scene);
  const mix = addAmbience(scene, {
    pier: [world.pier.x, 0.2, world.pier.z],
    stove: world.toWorld([-1.75, DIM.FY + 0.4, -1.0]),
    shore: [[6, 0.2, -6], [-20, 0.2, -10]],
  });
  const door = addDoor(scene, { entity: world.door, hinge: world.hinge, openAngle: -100, prompt });
  const fx = makeWaterFx(scene);
  const water = addWater(scene, { level: WATER, prompt, fx, look: addUnderwater(scene, { level: WATER, light }), mix });
  const steps = addFootsteps(scene, { surfaceAt: makeGround(kit), rng: kit.noise.rng(17) });
  // the evening's goal and the fisherman's rod, leaning on the front wall left of the door
  const hud = makeHud();
  const goal = addGoal(scene, { hud, prompt, table: { center: world.toWorld([0.6, 0, -1.5]), top: CABIN.pad + DIM.FY + 0.75, yaw: CABIN.yaw } });
  const lean = 72, rodAt = world.toWorld([-1.9, DIM.FY + ROD.butt * Math.sin((lean * Math.PI) / 180) + 0.01, DIM.D / 2 + 0.72]);
  const fishing = await addFishing(scene, { kit, level: WATER, prompt, hud, water, onCatch: goal.onCatch,
    rodSpot: { position: rodAt, rotation: [lean, CABIN.yaw, 3], points: [0, 0.7, 1.4].map((h) => [rodAt[0], rodAt[1] + h, rodAt[2]]) } });
  scene.player({ position: [world.start.x, world.start.z], yaw: world.start.yaw });
  applyWalk(scene.engine.player);
  if (typeof window !== 'undefined') window.lake2 = { light, door, world, water, steps, fx, fishing, goal, hud };   // for playtests
}
