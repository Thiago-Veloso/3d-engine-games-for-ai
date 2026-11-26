export function defineControls(input) {
  input.actions({
    move: { type: 'vector', bindings: [{ up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' }, { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }, 'pad.leftStick'] },
    look: { type: 'vector', bindings: ['mouse.delta'] },
    lookPad: { type: 'vector', bindings: ['pad.rightStick'] },
    run: { bindings: ['ShiftLeft', 'ShiftRight', 'pad.leftStickPress', 'pad.rightTrigger'] },
    interact: { bindings: ['KeyE', 'pad.south'] },
  });
  input.context('end', { retry: { bindings: ['Enter', 'KeyE', 'pad.south'] } }, { block: true });
}
