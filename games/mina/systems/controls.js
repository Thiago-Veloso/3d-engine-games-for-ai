export function defineControls(input) {
  input.actions({
    point: { bindings: ['mouse.left', 'touch.tap'] },
    move: { type: 'vector', bindings: [{ up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' }, { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }, 'pad.leftStick', 'pad.dpad'] },
  });
}
