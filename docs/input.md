# Input: actions, devices, contexts, rebinding, prompts

`scene.input` (also `scene.engine.input`, and the `input` a controller's `update(dt, input, engine)` receives) is one layer over every device: keyboard, mouse (pointer lock, raw deltas, wheel), gamepads (the browser's standard mapping), touch (many fingers, gestures as data) and controls the game draws itself (a virtual stick). The game names its **actions** and binds them to controls; game code asks about actions, never about keys, so rebinding, a gamepad or a touch screen need no change in the game's logic. The engine defines no game actions, bindings, menus or glyphs: those are the game's.

Input is sampled once per frame, before the game's systems and the controller, so every system sees the same state, and a tap shorter than a frame still counts.

## Actions and bindings

```js
// games/<g>/systems/controls.js: the game's own actions (one module, read everywhere)
export function defineControls(input) {
  input.actions({
    move:   { type: 'vector', bindings: [{ up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' }, 'pad.leftStick', 'virtual.stick'] },
    look:   { type: 'vector', bindings: [{ binding: 'mouse.delta', scale: 0.002 }, { binding: 'pad.rightStick', scale: 0.04 }] },
    jump:   { bindings: ['Space', 'pad.south', 'touch.tap'] },
    fire:   { bindings: ['mouse.left', 'pad.rightTrigger'], threshold: 0.3 },
    throttle: { type: 'axis', bindings: ['pad.rightTrigger', { positive: 'KeyE', negative: 'KeyQ' }] },
    zoom:   { type: 'axis', bindings: ['mouse.wheelY', { binding: 'touch.pinch', scale: 8 }] },
    save:   { bindings: [{ binding: 'KeyS', with: 'ControlLeft' }] },
  });                                       // context 'game', put on the stack
}

// in a system or controller
if (input.pressed('jump')) jump();          // the frame it went down (also released(name))
if (input.held('fire')) fireRate();          // while down
const [x, y] = input.vector('move');         // +x right, +y up/forward; length 0..1
const t = input.value('throttle');           // buttons and triggers 0..1, axes -1..1
input.onAction('jump', (state) => {});        // or 'released'; returns an unsubscribe function
input.action('fire');                         // { value, vector, down, pressed, released, time (s held), device, binding }
```

Action types: `button` (down when its value reaches `threshold`, default 0.5; a trigger can be a button), `axis` (one number), `vector` (two). Each binding gives a value; the strongest binding wins, so keys and a stick share one action. An action's state records which device and binding drove it.

**Bindings** are strings, or objects that combine them:

| Binding | Gives |
|---|---|
| `'KeyW'`, `'Space'`, `'ShiftLeft'`, `'ArrowUp'`... (`KeyboardEvent.code`; `'key.KeyW'` also works) | 0 or 1; layout independent (the key in the W position) |
| `mouse.left`, `mouse.right`, `mouse.middle`, `mouse.back`, `mouse.forward` | 0 or 1 |
| `mouse.delta` (vector), `mouse.deltaX`, `mouse.deltaY` | pixels moved this frame, +y up (raw while the pointer is locked) |
| `mouse.wheel` (vector), `mouse.wheelY`, `mouse.wheelX` | notches this frame, + pushed away |
| `mouse.position` | `[clientX, clientY]` (screen pixels, y down) |
| `pad.south` `pad.east` `pad.west` `pad.north`, `pad.leftShoulder` `pad.rightShoulder`, `pad.leftTrigger` `pad.rightTrigger` (analog 0..1), `pad.select` `pad.start` `pad.home` `pad.touchpad`, `pad.leftStickPress` `pad.rightStickPress`, `pad.up` `pad.down` `pad.left` `pad.right` (d-pad) | 0..1 (the standard mapping's positions: south is A on Xbox, Cross on PlayStation, B on Nintendo) |
| `pad.leftStick`, `pad.rightStick`, `pad.dpad` (vectors), `pad.leftX` `pad.leftY` `pad.rightX` `pad.rightY` | -1..1, +y up, after the dead zone |
| `pad.leftStickUp` / `Down` / `Left` / `Right` (and `rightStick...`) | one direction of a stick as 0..1 (bind a stick direction to a button action) |
| `pad0.south`, `pad1.leftStick`... | one gamepad by its slot (`Gamepad.index`, from 0): local multiplayer. `pad.` is any pad (the strongest) |
| `touch.tap`, `touch.doubleTap`, `touch.longPress`, `touch.swipeLeft` / `Right` / `Up` / `Down` | 1 on the frame the gesture happens |
| `touch.drag` (one finger), `touch.pan` (two fingers) | vectors in pixels this frame, +y up |
| `touch.pinch` (scale change this frame: +0.05 = 5% wider), `touch.rotate` (radians, counter-clockwise +), `touch.count` | numbers |
| `virtual.<name>` | what the game sets with `input.setVirtual(name, value)` (a number or `[x, y]`): an on-screen stick or button the game draws and drives from `input.touches` |
| `['KeyW', 'ArrowUp']` | any of them (the strongest) |
| `{ up, down, left, right, normalize }` | a vector from four controls (diagonals normalized unless `normalize: false`) |
| `{ x, y }` | a vector from two axes |
| `{ positive, negative }` | an axis from two controls |
| `{ binding, scale, invert, deadzone, with }` | processors: scale (number or `[x, y]`), invert (bool or `[x, y]`), a dead zone, and `with` (a modifier or a list held with it: Ctrl+S; while a chord is held, plain bindings of its key read as up, so Ctrl+S does not also move back) |

An unknown control name warns once in the console.

## Contexts: menus over play

Actions live in **contexts** on a **stack**. `input.actions(defs)` defines the context `'game'` and puts it on the stack; define others with `input.context(name, defs, { block })` and `push` / `pop` them as the game changes mode:

```js
input.context('menu', { up: { bindings: ['ArrowUp', 'pad.up'] }, confirm: { bindings: ['Enter', 'pad.south'] }, back: { bindings: ['Escape', 'pad.east'] } }, { block: true });
input.context('driving', { steer: { type: 'axis', bindings: [{ positive: 'KeyD', negative: 'KeyA' }, 'pad.leftX'] } });
if (input.pressed('pause')) input.push('menu');     // the menu gets input first; block: everything below sees none
if (input.pressed('back')) input.pop('menu');
input.active;                                         // the stack, bottom first
```

The top context answers first. A blocking context (`block: true`) makes every context below it read as idle (they release cleanly, so nothing stays held). A control that was already down when a context was pushed or unblocked counts only after it is let go: Escape that opens a menu does not close it on the next frame, and the Escape that closes it does not reopen it. The same name may exist in several contexts; the topmost active one answers. The built-in walker reads its own context, `engine.player`, at the bottom of the stack, so a blocking menu also stops it (mouse look included). `input.blocked(name)` tells whether a context is off the stack or under a blocking one. `onAction` listeners run once every action of the frame is evaluated, so a listener that pushes or pops a context changes the stack from the next frame on.

## Rebinding, saving, loading

```js
input.bind('jump', ['KeyJ', 'pad.south']);            // replace all
input.bind('jump', 'KeyJ', { index: 0 });               // replace one
const b = await input.listen({ devices: ['keyboard', 'gamepad', 'mouse'], cancel: 'Escape', timeout: 10 });   // a "press a key" screen: the next control used, or null
localStorage.setItem('bindings', JSON.stringify(input.saveBindings()));   // the game saves where it wants
input.loadBindings(JSON.parse(localStorage.getItem('bindings') || '{}')); // returns what it skipped (actions that no longer exist)
input.resetBindings();                                   // back to the game's defaults ({ context, action } to narrow)
input.bindingsOf('jump');
```

While `listen` waits, every action is idle, and the control that ends it fires nothing. Stick directions come back as `pad.leftStickUp` and so on.

## Prompts: the right glyph

```js
input.lastDevice;                       // 'keyboard' (keys and mouse) | 'gamepad' | 'touch': the family used last
input.on('device', (family) => ui.refreshPrompts());
input.prompt('jump');                   // { action, device, binding, control, label, padType } for the last device, or null
input.prompt('jump', { device: 'gamepad' });
input.prompts('move');                  // every binding described; composites have `parts` (up, down, left, right)
```

`label` is a plain name for text (`'Space'`, `'W'` (the key's character on the player's layout where the browser tells it: Chrome, Edge), `'A'` on Xbox, `'Cross'` on PlayStation, `'B'` on Nintendo for `pad.south`). `padType` (`xbox`, `playstation`, `nintendo`, `generic`, from the pad's id) and `control` (`'south'`, `'KeyW'`) let the game pick its own glyph art.

## Devices

- **Keyboard:** `input.down(code)` and `input.keys` (the held codes). Keys typed into a text field (`input`, `textarea`, `contenteditable`) are not game input.
- **Browser defaults:** keys bound in the active contexts do not reach the browser (Space does not scroll, Ctrl+S does not open Save) while no DOM control has focus; with Ctrl, Cmd or Alt held only chord keys are kept from it. `input.preventDefaults = false` turns this off. On touch screens the browser's compatibility mouse events after a tap are ignored: a tap is `touch.tap`, never `mouse.left`.
- **Mouse:** `input.mouse` (`x`, `y`, `dx`, `dy` and `wheel` this frame, `buttons`, `locked`). Clicking the canvas locks the pointer unless the controller says `pointerLock: false`; `input.lockPointer()`, `input.unlockPointer()`; `input.rawMouse = true` asks for unaccelerated deltas (Chrome and Edge; others fall back to the normal lock). `input.consumeMouse()` returns and clears the deltas gathered since its last call (what the built-in walker and simple controllers use); `scene.engine.pointer` and `scene.engine.wheel` remain for drag and wheel helpers.
- **Gamepads:** `input.pads[i]`: `{ index, id, type, standard, connected, buttons (Float32Array by the names above), axes [leftX, leftY, rightX, rightY] (+y up, dead zone applied) }`; `input.on('pad', ({ index, connected, type }) => ...)`. Browsers show a pad only after one of its buttons is pressed on the page. Dead zones: `input.deadzone = { stick: 0.15 (radial, rescaled), trigger: 0.04 }`. A pad without the standard mapping is read by index and marked `standard: false`.
- **Rumble:** `await input.rumble({ pad, strong, weak, duration })` (0..1, ms): true when it played (Chrome and Edge have it; Safari and Firefox mostly not; on a phone with touch it falls back to `navigator.vibrate`).
- **Touch:** `input.touches` (Map of fingers: `{ id, x, y, startX, startY, dx, dy }`), `input.touch` (`{ count, drag, pan, pinch, rotate, center }` this frame), `input.gestures` (this frame's `{ type: 'tap' | 'doubleTap' | 'longPress' | 'swipe', x, y, direction, dx, dy, speed }`). The canvas sets `touch-action: none` so the browser does not scroll or zoom. Virtual sticks and buttons are the game's to draw and to hit-test with `input.touches`; feed their values into actions with `input.setVirtual(name, value)`.

## Testing headless

Playtests (`motor play`, tools.md) have steps for every device: `hold` / `tap` keys, `look` (mouse), `click`, `wheel`, `pad` (a virtual gamepad: `{ "do": "pad", "axes": { "leftY": 1 }, "buttons": { "south": 1 }, "type": "playstation", "seconds": 1 }`), `touch` (fingers along paths of canvas points: a tap, a swipe, a pinch), and `press` (hold one of the game's actions directly). In code, `input.inject` does the same: `key(code, down)`, `mouse({ dx, dy, wheel, buttons })`, `pad(index, { buttons, axes, type, id } | null)`, `touch(id, x, y, 'start' | 'move' | 'end')`, `action(name, value | null)`, `clear()`. A virtual pad records rumble requests (`input.pads[i].rumble`). `window.engine.input()` summarizes the stack, every action's value, the pads and the last device. `games/sandbox/input-test.js` and `playtests/input.json` show all of it.
