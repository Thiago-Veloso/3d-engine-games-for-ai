// Stress: the engine's scale test scene (not a game), engine-owned like the sandbox. A 1 km terrain with a lake, about
// 45 k instances in many variants, about 100 materials, 54 local lights, particles, water and 200 moving models
// (?lights=N&shadows=N add lights and light shadows for the rendering checks).
// It exists to profile and to benchmark browsers (?bench=1): keep its content fixed so numbers stay comparable.
import { addWorld } from './world.js';
import { addLife } from './life.js';

export async function setup(scene, kit) {
  scene.environment({ time: 16.5, clouds: 0.4, haze: 1.2, fog: { density: 0.0015, heightFalloff: 0.04 } });
  const { terrain } = await addWorld(scene, kit);
  await addLife(scene, kit, terrain.heightAt);
  // opt-in scale checks of the rendering features (docs/rendering.md); off by default so the numbers stay comparable:
  // ?lights=N adds N small colored lights over the plain in front of the start (clustered lights), ?shadows=N gives the
  // fires' and N of those lights shadows; the features themselves come from ?aa=taa&ao=1&ssr=1
  const q = new URLSearchParams(location.search), extra = Math.min(4000, Number(q.get('lights') || 0)), shadows = Number(q.get('shadows') || 0);
  const colors = ['#ff6b4a', '#ffd24a', '#5ad1ff', '#9b7bff', '#5aff9b'];
  for (let i = 0; i < extra; i++) {
    const x = ((i * 0.6180339) % 1 - 0.5) * 120, z = -10 - ((i * 0.7548777) % 1) * 140;
    scene.light({ position: [x, terrain.heightAt(x, z) + 1.2, z], intensity: 3, range: 5, color: colors[i % colors.length], shadow: i < shadows, name: 'extra light' });
  }
  if (shadows) for (const [, l] of scene.world.query('light')) if (l.flicker) l.shadow = true;
  scene.player({ position: [0, 8], yaw: 0 });
}
