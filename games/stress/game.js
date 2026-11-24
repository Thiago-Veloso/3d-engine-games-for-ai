// Stress: the engine's scale test scene (not a game), engine-owned like the sandbox. A 1 km terrain with a lake, about
// 45 k instances in many variants, about 100 materials, 54 local lights, particles, water and 200 moving models.
// It exists to profile and to benchmark browsers (?bench=1): keep its content fixed so numbers stay comparable.
import { addWorld } from './world.js';
import { addLife } from './life.js';

export async function setup(scene, kit) {
  scene.environment({ time: 16.5, clouds: 0.4, haze: 1.2, fog: { density: 0.0015, heightFalloff: 0.04 } });
  const { terrain } = await addWorld(scene, kit);
  await addLife(scene, kit, terrain.heightAt);
  scene.player({ position: [0, 8], yaw: 0 });
}
