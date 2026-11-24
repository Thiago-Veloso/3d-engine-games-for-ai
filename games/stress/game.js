import { addWorld } from './world.js';
import { addLife } from './life.js';

export async function setup(scene, kit) {
  scene.environment({ time: 16.5, clouds: 0.4, haze: 1.2, fog: { density: 0.0015, heightFalloff: 0.04 } });
  const { terrain } = await addWorld(scene, kit);
  await addLife(scene, kit, terrain.heightAt);
  const q = new URLSearchParams(location.search), extra = Math.min(4000, Number(q.get('lights') || 0)), shadows = Number(q.get('shadows') || 0);
  const colors = ['#ff6b4a', '#ffd24a', '#5ad1ff', '#9b7bff', '#5aff9b'];
  for (let i = 0; i < extra; i++) {
    const x = ((i * 0.6180339) % 1 - 0.5) * 120, z = -10 - ((i * 0.7548777) % 1) * 140;
    scene.light({ position: [x, terrain.heightAt(x, z) + 1.2, z], intensity: 3, range: 5, color: colors[i % colors.length], shadow: i < shadows, name: 'extra light' });
  }
  if (shadows) for (const [, l] of scene.world.query('light')) if (l.flicker) l.shadow = true;
  scene.player({ position: [0, 8], yaw: 0 });
}
