// Sandbox test rig for walkable colliders and interaction (engine check, not a game). Placed behind the start view.
// A raised deck (top 0.9 m) with 5 steps, a wall on the deck, a button you can press (E) and a second button
// hidden behind the wall (must never be focused through it).
export async function addWalkTest(scene, kit) {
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
        { mesh: deck.merge(...steps), material: { name: 'planks', texture: k.tex('planks'), scale: 1 } },
        { mesh: wall, material: { name: 'plaster', texture: k.tex('plaster'), scale: 2 } },
        { mesh: post, material: { name: 'metal', texture: k.tex('metal', { rustAmount: 0.3 }), scale: 1 } },
      ],
      collider: cols,
    };
  });
  scene.add(rig, { position: at, name: 'walk-rig' });

  const button = await scene.build((p, k) => ({ mesh: k.box(0.22, 0.16, 0.22, { radius: 0.03, base: true }), material: { name: 'plastic', color: '#b03a2e', roughness: 0.35 } }));
  const btnPos = [at[0] + 1.5, 1.9, at[2] - 0.5];
  const btn = scene.add(button, { position: btnPos.slice(), static: false, name: 'button' });
  const state = { presses: 0, hidden: 0 };
  scene.interactable({
    entity: btn, offset: [0, 0.08, 0], radius: 0.3, reach: 2.5, hint: 'E  Press', name: 'button',
    onInteract: (it) => {
      state.presses++;
      const t = scene.world.get(btn, 'transform');
      t.position[1] = btnPos[1] + (state.presses % 2 ? 0.12 : 0);
      it.hint = state.presses % 2 ? 'E  Press again' : 'E  Press';
    },
  });
  // behind the wall (on the deck's far side): looking at it through the wall must not focus it
  const hidden = scene.add(button, { position: [at[0] - 0.5, 0.9, at[2] - 2.2], name: 'hidden-button' });
  scene.interactable({ entity: hidden, offset: [0, 0.08, 0], radius: 0.3, reach: 3.5, hint: 'E  Hidden', name: 'hidden', onInteract: () => state.hidden++ });
  window.walkTest = state;
}
