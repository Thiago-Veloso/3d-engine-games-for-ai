// Engine check for the input layer (docs/input.md), written like a game would: the sandbox's own actions in a context
// ('sandbox': pulse, zoom, menu, stick), a blocking 'menu' context pushed by the menu action, a game-fed virtual stick,
// and a state record (component `inputTest`) that playtests/input.json reads. Pulse fires a burst at the marker post.
export function addInputTest(scene) {
  const input = scene.input, state = { pulses: 0, menus: 0, fov: scene.engine.camera.fov, lastPrompt: null };
  input.actions({
    pulse: { bindings: ['KeyP', 'pad.west', 'touch.doubleTap'] },
    zoom: { type: 'axis', bindings: ['mouse.wheelY', { binding: 'touch.pinch', scale: 8 }, { positive: 'pad.up', negative: 'pad.down' }] },
    menu: { bindings: ['Escape', 'pad.start'] },
    stick: { type: 'vector', bindings: ['virtual.stick'] },
  }, { context: 'sandbox' });
  input.context('menu', {
    back: { bindings: ['Escape', 'pad.east'] },
    confirm: { bindings: ['Enter', 'pad.south', 'touch.tap'] },
  }, { block: true });
  scene.world.create({ inputTest: state, name: 'input-test' });
  scene.system((world, dt) => {
    if (input.pressed('pulse')) {
      state.pulses++;
      world.create({ particles: { kind: 'burst', position: [15.5, 2.1, 13.5], count: 30, size: 0.04, life: 0.8, speed: 3, gravity: 6, color: '#ffd27a', emissive: 1, upward: 1.2 } });
      input.rumble({ strong: 0.6, weak: 0.3, duration: 120 });
    }
    const z = input.value('zoom');
    if (z) { const c = scene.engine.camera; c.fov = Math.min(1.6, Math.max(0.5, c.fov - z * 0.05)); state.fov = c.fov; }
    if (input.pressed('menu')) { input.push('menu'); state.menus++; }
    if (input.pressed('back')) input.pop('menu');
    state.lastPrompt = input.prompt('pulse');
    void dt;
  }, 5);
  return state;
}
