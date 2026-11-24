// Engine check for audio: sound recipes written here with the engine's DSP (sandbox/sounds.js). An ambient wind loop
// everywhere (rendered in the worker), a positional water loop at a blue marker, and a knock one-shot on K at the post.
// Silent until the first click or key press.
import { wind, water as waterLoop, knock } from './sounds.js';

export async function addAudioTest(scene, kit, tex) {
  const water = [-10, 0.3, 9], postAt = [8, 0, 9], sounds = new URL('./sounds.js', import.meta.url).href;
  scene.audio.define('wind', { ...wind, module: sounds, export: 'wind' });     // module + export: rendered in a worker
  scene.audio.define('water', { ...waterLoop, module: sounds, export: 'water' });
  scene.audio.define('knock', knock);                                         // plain recipe: rendered on the main thread

  const marker = await scene.build((p, k) => ({ mesh: k.sphere(0.3, { widthSegments: 16, heightSegments: 10 }), material: { name: 'water-marker', color: '#3d7fb0', roughness: 0.2 } }));
  scene.add(marker, { position: water, collider: false, name: 'water-sound' });
  const post = await scene.build((p, k) => ({ mesh: k.box(0.25, 1.6, 0.25, { radius: 0.03, base: true }), material: { name: 'post', texture: tex('planks'), scale: 1 },
    collider: { type: 'box', size: [0.25, 1.6, 0.25] } }));
  scene.add(post, { position: postAt, name: 'knock-post' });

  scene.sound('wind', { volume: 0.35 });
  scene.sound('water', { position: water, volume: 1, refDistance: 2, maxDistance: 30 });
  scene.audio.preload('knock');
  addEventListener('keydown', (e) => { if (e.code === 'KeyK' && !e.repeat) scene.audio.play('knock', { position: [postAt[0], 1.2, postAt[2]], maxDistance: 25 }); });
}
