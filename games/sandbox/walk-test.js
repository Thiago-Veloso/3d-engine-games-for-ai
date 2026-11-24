// Engine check for walkable colliders and the animation tool. Placed behind the start view: a raised deck (top 0.9 m)
// with 4 steps, a wall on the deck, and a marker on a post that bobs (scene.animate, loop + yoyo).
export async function addWalkTest(scene, kit, tex) {
  const at = [14, 0, 14];
  const rig = await scene.build((p, k) => {
    const deck = k.box(4, 0.9, 5, { radius: 0.03, base: true });
    const steps = [];
    const cols = [{ type: 'box', size: [4, 0.9, 5], walkable: true, name: 'deck', surface: 'wood' }];
    for (let i = 0; i < 4; i++) {
      const top = 0.18 * (i + 1), z = 2.5 + 0.15 + 0.3 * (3 - i);
      steps.push(k.box(1.6, top, 0.3, { radius: 0.02, base: true }).translate(0, 0, z));
      cols.push({ type: 'box', size: [1.6, top, 0.3], center: [0, 0, z], walkable: true, name: 'step' + (i + 1), surface: 'wood' });
    }
    const wall = k.box(3, 2.2, 0.2, { radius: 0.02, base: true }).translate(-0.5, 0.9, -1.5);
    cols.push({ type: 'box', size: [3, 2.2, 0.2], center: [-0.5, 0.9, -1.5], name: 'wall' });
    const post = k.box(0.12, 1.0, 0.12, { base: true }).translate(1.5, 0.9, -0.5);
    cols.push({ type: 'box', size: [0.12, 1.0, 0.12], center: [1.5, 0.9, -0.5], name: 'post' });
    return {
      parts: [
        { mesh: deck.merge(...steps), material: { name: 'planks', texture: tex('planks'), scale: 1 } },
        { mesh: wall, material: { name: 'plaster', texture: tex('plaster'), scale: 2 } },
        { mesh: post, material: { name: 'metal', texture: tex('metal', { rustAmount: 0.3 }), scale: 1 } },
      ],
      collider: cols,
    };
  });
  scene.add(rig, { position: at, name: 'walk-rig' });

  const marker = await scene.build((p, k) => ({ mesh: k.box(0.22, 0.16, 0.22, { radius: 0.03, base: true }), material: { name: 'plastic', color: '#b03a2e', roughness: 0.35 } }));
  const y0 = 1.9, id = scene.add(marker, { position: [at[0] + 1.5, y0, at[2] - 0.5], static: false, name: 'marker' });
  scene.animate(id, { 'transform.position': [at[0] + 1.5, y0 + 0.25, at[2] - 0.5], 'transform.rotation': [0, 180, 0] }, { duration: 1.2, ease: 'inOut', loop: true, yoyo: true });
}
