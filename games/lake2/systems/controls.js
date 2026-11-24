// Lake2 controls: the game's own actions on top of the built-in walker (WASD, mouse, Shift, Space and any gamepad).
// interact: open doors, take the rod, lay out the catch. fish: hold to charge a cast, release to cast; on a bite press to
// strike, then hold to reel. rod: put the rod away or take it out. Swimming reuses move/run/rise/sink here.
// Walking speeds (a real stride: see systems/footsteps.js) live in WALK.
export const WALK = { walkSpeed: 2.0, runSpeed: 4.5 };

export function defineControls(input) {
  input.actions({
    interact: { bindings: ['KeyE', 'pad.west', 'touch.tap'] },
    fish: { bindings: ['mouse.left', 'pad.rightTrigger', 'KeyR'], threshold: 0.3 },
    rod: { bindings: ['KeyQ', 'pad.north'] },
    move: { type: 'vector', bindings: [{ up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'] }, 'pad.leftStick'] },
    look: { type: 'vector', bindings: ['pad.rightStick'] },
    run: { bindings: ['ShiftLeft', 'ShiftRight', 'pad.leftStickPress'] },
    rise: { bindings: ['Space', 'pad.south'] },
    sink: { bindings: ['KeyC', 'pad.east'] },   // never Ctrl: Ctrl+W would close the tab
  });
}

/** Applies the walking speeds to the built-in walker. */
export function applyWalk(player) { player.walkSpeed = WALK.walkSpeed; player.runSpeed = WALK.runSpeed; }
