// Lake2 controls: the game's own actions on top of the built-in walker (WASD, mouse, Shift, Space and any gamepad).
// interact (E, gamepad west, a tap) opens and closes the door the player looks at.
export function defineControls(input) {
  input.actions({
    interact: { bindings: ['KeyE', 'pad.west', 'touch.tap'] },
  });
}
