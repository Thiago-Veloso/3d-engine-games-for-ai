// Engine check for audio: an ambient wind loop everywhere, a positional water loop at a blue marker, a creaky post that
// plays a positional one-shot (E), and footsteps (wood on the walk-test deck, grass elsewhere). Silent until a click.
export async function addAudioTest(scene) {
  const water = [-10, 0.3, 9], postAt = [8, 0, 9];
  const marker = await scene.build((p, k) => ({ mesh: k.sphere(0.3, { widthSegments: 16, heightSegments: 10 }), material: { name: 'water-marker', color: '#3d7fb0', roughness: 0.2 } }));
  scene.add(marker, { position: water, collider: false, name: 'water-sound' });
  const post = await scene.build((p, k) => ({ mesh: k.box(0.25, 1.6, 0.25, { radius: 0.03, base: true }), material: { name: 'post', texture: k.tex('planks'), scale: 1 },
    collider: { type: 'box', size: [0.25, 1.6, 0.25] } }));
  scene.add(post, { position: postAt, name: 'creak-post' });

  scene.sound('wind-trees', { volume: 0.35 });
  scene.sound('lake-lapping', { position: water, volume: 1, refDistance: 2, maxDistance: 30 });
  scene.interactable({ position: [postAt[0], 1.2, postAt[2]], radius: 0.4, reach: 2.5, hint: 'E  Creak', name: 'creak-post',
    onInteract: () => scene.audio.play('door-creak-open', { position: [postAt[0], 1.2, postAt[2]], maxDistance: 25 }) });
  scene.audio.preload('door-creak-open');
  scene.footsteps({ surfaces: { wood: 'step-wood' }, terrain: 'step-grass' });
}
