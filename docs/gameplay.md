# Gameplay kit and game UI

Ready-made pieces for game loops, story and HUD. All through the scene API in `setup(scene, kit)` or in systems.

## UI (`scene.ui`)

| Call | What it shows |
|---|---|
| `ui.bar(id, { label, value, max, color, low })` → `{ set(v), remove() }` | Status bar at the bottom left; pulses below `low` (fraction). |
| `ui.toast(text, { duration })` | Short message in the middle ("+3 wood"). |
| `ui.objective(text, { title })` | Current goal at the top right (empty text hides it). |
| `ui.text(id, text, { position, size })` → `{ set, remove }` | Free label: `'top'`, `'center'`, `'bottom'` or a CSS top. |
| `await ui.dialogue([{ speaker, text }, ...])` | Story or conversation, typed out; E, Space, Enter or click advances. Freezes the player. |
| `await ui.menu({ title, items: [{ label, onSelect }], closable })` | Modal menu (start, pause, choices). Arrows/mouse/Enter. |
| `ui.inventory(inventory)` | Inventory panel (the I key opens it once `scene.inventory()` exists). |
| `await ui.fade(1, ms)` / `ui.fade(0, ms)` | Fade to black and back (sleep, chapter change). |
| `ui.crosshair(true)` | Center dot to aim at interactables. |
| `ui.open` | True while a dialogue, menu or panel is open (stats pause, player frozen). |

## Making the UI the game's own

Nothing is fixed. Every game can look and behave its own way:

```js
const ui = scene.ui;
ui.theme({ font: '16px Georgia, serif', text: '#f4ecd8', accent: '#c94f3d', panel: 'rgba(30,20,12,.9)', box: 'rgba(30,20,12,.8)', border: '#6b4a2b', radius: '2px' });
ui.style(`.mui-bars { left: auto; right: 24px; bottom: 24px } .mui-dlg { bottom: auto; top: 8%; font-style: italic }`);  // move or restyle any widget
const compass = ui.element('<div class="compass">N</div>', { css: 'top: 12px; left: 50%' });   // the game's own widget (any HTML)
ui.override('dialogue', async function (lines, opts) { /* the game's own dialogue UI */ return this.builtin.dialogue(lines, opts); });
ui.onKey((e) => e.code === 'KeyM' && (openMap(), true));      // keys for the game's own panels
scene.inventory(defs, { key: null });                         // the game decides how the inventory opens (or uses its own UI)
scene.debugHud(false);                                        // hide the engine's stats overlay
```

- `theme(vars)`: CSS variables `font`, `text`, `accent`, `panel`, `box`, `border`, `radius`, `track`, `shadow`.
- `style(css)`: any CSS. Widget classes: `.mui-bars`, `.mui-bar` (`.l` label, `.t` track, `.f` fill), `.mui-obj`, `.mui-toasts`, `.mui-toast`, `.mui-text`, `.mui-dlg` (`.s` speaker, `.x` text, `.n` hint), `.mui-modal`, `.mui-panel`, `.mui-grid`, `.mui-slot`, `.mui-fade`, `.mui-cross`.
- `element(html | node, { css, interactive, className })`: anything the built-ins do not cover (map, compass, quest log, shop, minimap).
- `override(name, fn)`: replace a built-in widget with the game's version; the original stays in `ui.builtin[name]`.
- `dialogue(lines, { speed, keys, hint })`: keys and hint text are configurable.
- Game images and fonts go in `games/<g>/media/` and are referenced from CSS or HTML (`/games/<g>/media/...`).
- The built-ins are optional: a game can skip `scene.ui` entirely and build its whole interface with `element` or plain DOM.

## Gameplay

```js
const inv = scene.inventory({ wood: { name: 'Wood', icon: '🪵', stack: 50 }, axe: { name: 'Axe', icon: '🪓', stack: 1 } });
inv.add('wood', 3); inv.remove('wood', 1); inv.has('axe'); inv.craft({ wood: 3, stone: 1 }, { axe: 1 });

const stats = scene.stats({ hunger: { value: 100, max: 100, rate: -0.4 }, health: { value: 100, rate: 0 } }); // rate per second
stats.add('hunger', 30); stats.modifier('health', 'starving', -1);   // extra rate until set to 0

const clock = scene.clock({ start: 7, dayMinutes: 12 });   // moves the sun; clock.day, clock.hours, clock.isNight, clock.skip(8)

scene.objectives([
  { id: 'wood', text: 'Gather 10 wood', check: () => inv.count('wood') >= 10 },
  { id: 'fire', text: 'Light the campfire' },             // completed by scene.engine.objectives.complete('fire')
]);

scene.save.register('inventory', inv); scene.save.register('stats', stats); scene.save.register('clock', clock);
scene.save.save(); scene.save.load(); scene.save.exists();   // localStorage, per game
```

Events (`scene.events.on(name, fn)`, returns an unsubscribe): `inventory` `{ id, count, delta }`, `stat` `{ id, value }` (whole-number changes), `stat:empty` `{ id }`, `clock:hour` `{ hour, day }`, `clock:day` `{ day }`, `objective` `{ done, next }`. Games can emit their own.

Typical wiring: bars follow `stat` events; toasts follow `inventory` deltas; `stat:empty` on health triggers a fade and a respawn; interactables (`scene.interactable`, `scene.interactableInstances`) call `inv.add` and `scene.removeInstance`.

## Performance notes

UI widgets touch the DOM only when a value changes. Do not call `ui.bar(...)` every frame: keep the returned handle and `set()` it from an event. Stats, clock and objectives are tiny per-frame loops; objective `check()` runs every frame, so keep it cheap.

## Not yet

Night sky (nights are fully dark for now), sound (in progress), NPCs, combat helpers.
