// Input: the devices (keyboard, mouse with pointer lock, raw deltas and wheel, gamepads with the standard mapping, touch
// with gestures as data), the action mapping layer (the game's actions and bindings, in contexts on a stack), rebinding
// with save and load, prompts for the last-used device, rumble, and injection for headless playtests. docs/input.md
// The engine defines no game actions or bindings: the game does. Every vector is +x right, +y up (stick up, mouse moved
// up, wheel pushed away, finger dragged up), so one action can mix devices.

export const PAD_BUTTONS = ['south', 'east', 'west', 'north', 'leftShoulder', 'rightShoulder', 'leftTrigger', 'rightTrigger', 'select', 'start',
  'leftStickPress', 'rightStickPress', 'up', 'down', 'left', 'right', 'home', 'touchpad'];
export const PAD_AXES = ['leftX', 'leftY', 'rightX', 'rightY'];
const MOUSE_BUTTONS = ['left', 'middle', 'right', 'back', 'forward'];
const STICK_DIRS = { Up: [1, 1], Down: [1, -1], Left: [0, -1], Right: [0, 1] };
// what each standard button is called on each family of pads (the game draws the glyphs; these are names for text prompts)
const PAD_LABELS = {
  xbox: { south: 'A', east: 'B', west: 'X', north: 'Y', leftShoulder: 'LB', rightShoulder: 'RB', leftTrigger: 'LT', rightTrigger: 'RT', select: 'View', start: 'Menu', leftStickPress: 'LS', rightStickPress: 'RS', home: 'Xbox' },
  playstation: { south: 'Cross', east: 'Circle', west: 'Square', north: 'Triangle', leftShoulder: 'L1', rightShoulder: 'R1', leftTrigger: 'L2', rightTrigger: 'R2', select: 'Create', start: 'Options', leftStickPress: 'L3', rightStickPress: 'R3', home: 'PS', touchpad: 'Touchpad' },
  nintendo: { south: 'B', east: 'A', west: 'Y', north: 'X', leftShoulder: 'L', rightShoulder: 'R', leftTrigger: 'ZL', rightTrigger: 'ZR', select: '-', start: '+', leftStickPress: 'L Stick', rightStickPress: 'R Stick', home: 'Home' },
};
const KEY_NAMES = { Space: 'Space', Enter: 'Enter', Escape: 'Esc', Backspace: 'Backspace', Tab: 'Tab', ShiftLeft: 'Shift', ShiftRight: 'Right Shift', ControlLeft: 'Ctrl', ControlRight: 'Right Ctrl',
  AltLeft: 'Alt', AltRight: 'Right Alt', MetaLeft: 'Cmd', MetaRight: 'Right Cmd', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', CapsLock: 'Caps Lock' };
const IDLE = Object.freeze({ value: 0, vector: Object.freeze([0, 0]), down: false, pressed: false, released: false, time: 0, device: null, binding: null });

/** Device family of a binding string: 'keyboard' (keys and mouse), 'gamepad', 'touch' or 'virtual'. */
export function deviceOf(b) {
  if (Array.isArray(b)) return deviceOf(b.find(Boolean) || '');
  if (typeof b !== 'string') return deviceOf(b?.binding ?? b?.up ?? b?.x ?? b?.positive ?? '');
  if (b.startsWith('pad')) return 'gamepad';
  if (b.startsWith('touch.')) return 'touch';
  if (b.startsWith('virtual.')) return 'virtual';
  return 'keyboard';
}
/** Pad family from Gamepad.id: 'xbox' | 'playstation' | 'nintendo' | 'generic'. */
export function padType(id = '') {
  const s = id.toLowerCase();
  if (/054c|dualshock|dualsense|playstation|wireless controller/.test(s)) return 'playstation';
  if (/057e|nintendo|pro controller|joy-con/.test(s)) return 'nintendo';
  if (/045e|xbox|xinput/.test(s)) return 'xbox';
  return 'generic';
}

export class Input {
  constructor(el) {
    // legacy contract (kept): keys, dx/dy accumulators drained by consumeMouse(), down(code), onKey, pointerLock
    this.keys = new Set(); this.dx = 0; this.dy = 0; this.el = el; this.dragging = false;
    this.tapped = new Set(); // keys pressed since the last update (a tap shorter than a frame still counts)
    this.mouse = { x: 0, y: 0, dx: 0, dy: 0, wheel: [0, 0], buttons: new Set(), locked: false };
    this.acc = { dx: 0, dy: 0, wx: 0, wy: 0, clicked: new Set() };
    this.pads = []; // by Gamepad.index: { index, id, type, standard, connected, buttons, axes, virtual }
    this.deadzone = { stick: 0.15, trigger: 0.04 };
    this.touches = new Map(); // pointerId -> { id, x, y, startX, startY, startTime, dx, dy }
    this.gestures = []; // this frame's gestures: { type: 'tap' | 'doubleTap' | 'longPress' | 'swipe', ... }
    this.touch = { count: 0, drag: [0, 0], pan: [0, 0], pinch: 0, rotate: 0, center: null };
    this.virtual = new Map(); // game-fed controls: virtual.<name> (a virtual stick the game draws)
    this.contexts = new Map(); this.stack = [];
    this.chorded = new Set(); this.boundKeys = new Set(); this.chordKeys = new Set(); this.inChord = false;
    this.preventDefaults = true; // keys bound in active contexts do not reach the browser (Space scrolling, Ctrl+S saving) unless a DOM control has focus
    this.lastDevice = 'keyboard'; this.lastPad = -1;
    this.rawMouse = false; // request unadjusted (raw) pointer-lock deltas where the browser allows it
    this.time = 0; this.frame = 0;
    this.listeners = { device: new Set(), pad: new Set(), action: new Map() };
    this.injected = new Map(); // action name -> forced value (number or [x, y]) for playtests
    this.parsed = new Map();
    this.layout = null; // KeyboardEvent.code -> the key's character on this layout (Chrome, Edge)
    navigator.keyboard?.getLayoutMap?.().then((m) => { this.layout = m; }, () => {});
    this.inject = makeInjector(this);
    if (typeof addEventListener !== 'function' || !el) return;
    const editable = (e) => { const t = e.target; return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')); };
    addEventListener('keydown', (e) => {
      if (editable(e)) return;
      const focus = document.activeElement;
      // with Ctrl, Cmd or Alt held only chord bases are kept from the browser (Cmd+R still reloads when R is bound alone)
      if (this.preventDefaults && (!focus || focus === document.body || focus === el) && this.boundKeys.has(e.code) &&
        (!(e.ctrlKey || e.metaKey || e.altKey) || this.chordKeys.has(e.code))) e.preventDefault();
      if (!e.repeat) this.tapped.add(e.code);
      this.keys.add(e.code); this.setDevice('keyboard');
      if (this.onKey) this.onKey(e);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.mouse.buttons.clear(); this.touches.clear(); });
    // browsers follow a touch tap with compatibility mouse events: those are not the mouse (touch is read from pointer events)
    this.touchTime = -1e9;
    const fromTouch = (e) => e.sourceCapabilities?.firesTouchEvents || performance.now() - this.touchTime < 1000;
    el.addEventListener('click', (e) => { if (!fromTouch(e) && this.pointerLock !== false && document.pointerLockElement !== el) this.lockPointer(); });
    el.addEventListener('mousedown', (e) => { if (fromTouch(e)) return; this.dragging = true; this.mouse.buttons.add(e.button); this.acc.clicked.add(e.button); this.setDevice('keyboard'); });
    addEventListener('mouseup', (e) => { this.dragging = false; this.mouse.buttons.delete(e.button); });
    addEventListener('mousemove', (e) => {
      if (fromTouch(e)) return;
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
      if (document.pointerLockElement === el || this.dragging) { this.dx += e.movementX; this.dy += e.movementY; }
      this.acc.dx += e.movementX; this.acc.dy += e.movementY;
    });
    el.addEventListener('wheel', (e) => {
      const k = e.deltaMode === 1 ? 1 / 3 : e.deltaMode === 2 ? 3 : 1 / 100; // notches: about 100 px or 3 lines each
      this.acc.wx += e.deltaX * k; this.acc.wy -= e.deltaY * k;
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => { this.mouse.locked = document.pointerLockElement === el; });
    // touch and pen through pointer events (multi-touch by pointerId); the canvas takes the gestures from the browser
    el.style.touchAction = 'none';
    // (preventDefault on a touch pointerdown also stops the compatibility mouse events in browsers that honor it)
    el.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') { this.touchTime = performance.now(); e.preventDefault(); this.touchStart(e.pointerId, e.clientX, e.clientY); } });
    addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse') this.touchMove(e.pointerId, e.clientX, e.clientY); });
    for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { if (e.pointerType !== 'mouse') { this.touchTime = performance.now(); this.touchEnd(e.pointerId, t === 'pointercancel'); } });
    addEventListener('gamepadconnected', (e) => this.padEvent(e.gamepad, true));
    addEventListener('gamepaddisconnected', (e) => this.padEvent(e.gamepad, false));
  }

  // ---------- legacy queries ----------
  down(code) { return this.keys.has(code); }
  consumeMouse() { const r = [this.dx, this.dy]; this.dx = 0; this.dy = 0; return r; }

  // ---------- mouse ----------
  /** Locks the pointer to the canvas (raw, unaccelerated deltas when `rawMouse` and the browser allows it). */
  lockPointer() {
    const el = this.el; if (!el?.requestPointerLock) return;
    const plain = () => { try { el.requestPointerLock()?.catch?.(() => {}); } catch { /* not allowed now */ } };
    if (!this.rawMouse) return plain();
    try { const p = el.requestPointerLock({ unadjustedMovement: true }); if (p?.catch) p.catch(plain); } catch { plain(); }
  }
  unlockPointer() { if (document.pointerLockElement === this.el) document.exitPointerLock(); }

  // ---------- frame ----------
  /** Called by the engine at the start of every frame: polls pads, closes this frame's mouse, wheel and touch data, evaluates actions. */
  update(dt = 0) {
    this.time += dt; this.frame++;
    const m = this.mouse, a = this.acc;
    m.dx = a.dx; m.dy = a.dy; m.wheel = [a.wx, a.wy]; a.dx = a.dy = a.wx = a.wy = 0;
    this.clicked = a.clicked; a.clicked = new Set();
    this.pollPads();
    this.updateTouch();
    const listening = !!this.listening; // the control that ends a listen fires no action on that frame
    if (listening) this.checkListen();
    this.evaluate(dt, listening);
    this.tapped.clear();
    for (const t of this.touches.values()) { t.dx = 0; t.dy = 0; }
  }

  // ---------- gamepads ----------
  padEvent(gp, connected) {
    if (!gp) return;
    if (connected) this.readPad(gp); else if (this.pads[gp.index] && !this.pads[gp.index].virtual) this.pads[gp.index].connected = false;
    for (const fn of this.listeners.pad) fn({ index: gp.index, id: gp.id, connected, type: padType(gp.id) });
  }
  pollPads() {
    let list = null;
    try { list = navigator.getGamepads?.(); } catch { list = null; }
    if (list) for (const gp of list) if (gp && !this.pads[gp.index]?.virtual) this.readPad(gp);
    for (const p of this.pads) if (p?.connected && padActive(p)) { this.lastPad = p.index; this.setDevice('gamepad'); }
  }
  readPad(gp) {
    const p = this.pads[gp.index] || (this.pads[gp.index] = { index: gp.index, buttons: new Float32Array(PAD_BUTTONS.length), axes: new Float32Array(4), raw: new Float32Array(4) });
    p.id = gp.id; p.type = padType(gp.id); p.standard = gp.mapping === 'standard'; p.connected = gp.connected !== false; p.gamepad = gp;
    for (let i = 0; i < PAD_BUTTONS.length; i++) { const b = gp.buttons[i]; p.buttons[i] = b ? (typeof b === 'object' ? b.value || (b.pressed ? 1 : 0) : b) : 0; }
    for (let i = 0; i < 4; i++) p.raw[i] = (gp.axes[i] || 0) * (i % 2 ? -1 : 1); // +y up
    (p.rawT ||= new Float32Array(2)).set([p.buttons[6], p.buttons[7]]);
    this.shapePad(p);
  }
  /** Radial dead zone on the sticks and a dead zone on the triggers, both rescaled so movement starts from zero. */
  shapePad(p) {
    const dz = this.deadzone.stick;
    for (const s of [0, 2]) {
      const x = p.raw[s], y = p.raw[s + 1], l = Math.hypot(x, y), k = l <= dz ? 0 : Math.min(1, (l - dz) / (1 - dz)) / l;
      p.axes[s] = x * k; p.axes[s + 1] = y * k;
    }
    const rt = p.rawT ||= new Float32Array([p.buttons[6], p.buttons[7]]); // raw trigger values (shaping is never applied twice)
    for (const t of [6, 7]) { const v = rt[t - 6], d = this.deadzone.trigger; p.buttons[t] = v <= d ? 0 : (v - d) / (1 - d); }
  }
  /** Gamepad rumble where the browser has it (Chrome, Edge; Safari and Firefox mostly not): strong and weak 0..1, duration ms. Returns a promise of true when it played. */
  async rumble({ pad = this.lastPad, strong = 1, weak = 0.5, duration = 200 } = {}) {
    const p = this.pads[pad < 0 ? 0 : pad];
    if (p?.virtual) { p.rumble = { strong, weak, duration, at: this.time }; return true; }
    const act = p?.gamepad?.vibrationActuator;
    if (act?.playEffect) { try { await act.playEffect('dual-rumble', { duration, strongMagnitude: strong, weakMagnitude: weak }); return true; } catch { return false; } }
    if (this.lastDevice === 'touch' && navigator.vibrate) return navigator.vibrate(duration);
    return false;
  }

  // ---------- touch ----------
  touchStart(id, x, y) {
    this.touches.set(id, { id, x, y, startX: x, startY: y, startTime: this.time, dx: 0, dy: 0, moved: 0, long: false });
    this.setDevice('touch');
  }
  touchMove(id, x, y) {
    const t = this.touches.get(id); if (!t) return;
    t.dx += x - t.x; t.dy += y - t.y; t.moved = Math.max(t.moved, Math.hypot(x - t.startX, y - t.startY)); t.x = x; t.y = y;
  }
  touchEnd(id, cancel) {
    const t = this.touches.get(id); if (!t) return;
    this.touches.delete(id);
    if (cancel || this.multi) { if (!this.touches.size) this.multi = false; return; } // a finger of a two-finger gesture is no tap
    const dur = this.time - t.startTime, mx = t.x - t.startX, my = t.y - t.startY, dist = Math.hypot(mx, my);
    if (dist < 12 && dur < 0.3 && !t.long) {
      const last = this.lastTap, dbl = last && this.time - last.time < 0.35 && Math.hypot(last.x - t.x, last.y - t.y) < 40;
      this.ended.push({ type: dbl ? 'doubleTap' : 'tap', x: t.x, y: t.y });
      this.lastTap = dbl ? null : { time: this.time, x: t.x, y: t.y };
    } else if (dist > 50 && dist / Math.max(dur, 1e-3) > 300) {
      const dir = Math.abs(mx) > Math.abs(my) ? (mx > 0 ? 'right' : 'left') : (my > 0 ? 'down' : 'up');
      this.ended.push({ type: 'swipe', direction: dir, x: t.startX, y: t.startY, dx: mx, dy: -my, speed: dist / Math.max(dur, 1e-3) });
    }
  }
  get ended() { return this._ended || (this._ended = []); }
  /** Per frame: one-finger drag, two-finger pan, pinch (scale change) and rotate (radians), long presses, ended gestures. */
  updateTouch() {
    const T = [...this.touches.values()], s = this.touch;
    this.gestures = this.ended.splice(0);
    s.count = T.length; s.drag = [0, 0]; s.pan = [0, 0]; s.pinch = 0; s.rotate = 0; s.center = null;
    if (T.length === 1) { s.drag = [T[0].dx, -T[0].dy]; s.center = [T[0].x, T[0].y]; }
    if (T.length >= 2) {
      this.multi = true;
      const [a, b] = T, pa = [a.x - a.dx, a.y - a.dy], pb = [b.x - b.dx, b.y - b.dy];
      const d0 = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]), d1 = Math.hypot(b.x - a.x, b.y - a.y);
      s.pinch = d0 > 1 ? d1 / d0 - 1 : 0;
      let r = Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(pb[1] - pa[1], pb[0] - pa[0]);
      if (r > Math.PI) r -= 2 * Math.PI; if (r < -Math.PI) r += 2 * Math.PI;
      s.rotate = -r; // counter-clockwise positive on screen
      s.pan = [(a.dx + b.dx) / 2, -(a.dy + b.dy) / 2];
      s.center = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    }
    for (const t of T) if (!t.long && t.moved < 12 && this.time - t.startTime > 0.5 && T.length === 1) { t.long = true; this.gestures.push({ type: 'longPress', x: t.x, y: t.y }); }
  }
  /** A game-drawn control (a virtual stick or button on a touch screen) feeding bindings 'virtual.<name>': a number or [x, y]. */
  setVirtual(name, value) { if (value == null) this.virtual.delete(name); else this.virtual.set(name, value); }

  // ---------- devices ----------
  setDevice(d) {
    if (this.lastDevice === d) return;
    this.lastDevice = d;
    for (const fn of this.listeners.device) fn(d);
  }
  /** Subscribes to 'device' (the last-used family changed: fn(family)) or 'pad' (connected or disconnected: fn({ index, id, connected, type })). Returns an unsubscribe function. */
  on(event, fn) {
    const set = this.listeners[event]; if (!set || event === 'action') throw new Error(`input.on: unknown event "${event}" (device, pad; actions use onAction)`);
    set.add(fn); return () => set.delete(fn);
  }

  // ---------- controls ----------
  /** Current value of one control (binding string): a number, or [x, y] for vectors. */
  control(b) { return this.reader(b)(); }
  reader(b) {
    const key = typeof b === 'string' ? b : JSON.stringify(b);
    let r = this.parsed.get(key);
    if (!r) { r = this.parse(b); this.parsed.set(key, r); }
    return r;
  }
  parse(b) {
    if (Array.isArray(b)) { // any of several controls: the strongest wins
      const rs = b.filter(Boolean).map((x) => this.reader(x));
      return () => { let v = 0, m = 0; for (const r of rs) { const x = r(), n = num(x); if (n > m) { m = n; v = x; } } return v; };
    }
    if (typeof b === 'object' && b) {
      if ('up' in b || 'down' in b || 'left' in b || 'right' in b) {
        const u = this.reader(b.up || ''), d = this.reader(b.down || ''), l = this.reader(b.left || ''), r = this.reader(b.right || '');
        const norm = b.normalize !== false;
        return () => { let x = num(r()) - num(l()), y = num(u()) - num(d()); const n = Math.hypot(x, y); if (norm && n > 1) { x /= n; y /= n; } return [x, y]; };
      }
      if ('x' in b || 'y' in b) { const x = this.reader(b.x || ''), y = this.reader(b.y || ''); return () => [num(x()), num(y())]; }
      if ('positive' in b || 'negative' in b) { const p = this.reader(b.positive || ''), n = this.reader(b.negative || ''); return () => num(p()) - num(n()); }
      const base = this.reader(b.binding || ''), scale = b.scale ?? 1, inv = b.invert, dz = b.deadzone || 0;
      const mods = [].concat(b.with || []).map((m) => this.reader(m));
      return () => {
        if (mods.some((m) => num(m()) < 0.5)) return 0;
        this.inChord = mods.length > 0;
        let v; try { v = base(); } finally { this.inChord = false; }
        if (Array.isArray(v)) {
          const s = Array.isArray(scale) ? scale : [scale, scale], i = Array.isArray(inv) ? inv : [inv, inv];
          let x = v[0] * s[0] * (i[0] ? -1 : 1), y = v[1] * s[1] * (i[1] ? -1 : 1);
          if (dz) { const l = Math.hypot(x, y); const k = l <= dz ? 0 : Math.min(1, (l - dz) / (1 - dz)) / l; x *= k; y *= k; }
          return [x, y];
        }
        v = v * (Array.isArray(scale) ? scale[0] : scale) * (inv ? -1 : 1);
        return Math.abs(v) <= dz ? 0 : v;
      };
    }
    const s = String(b || '');
    if (!s) return () => 0;
    if (s.startsWith('mouse.')) {
      const c = s.slice(6), bi = MOUSE_BUTTONS.indexOf(c), m = this.mouse;
      if (bi >= 0) return () => (m.buttons.has(bi) || this.clicked?.has(bi) ? 1 : 0);
      if (c === 'delta') return () => [m.dx, -m.dy];
      if (c === 'deltaX') return () => m.dx;
      if (c === 'deltaY') return () => -m.dy;
      if (c === 'wheel') return () => m.wheel;
      if (c === 'wheelX') return () => m.wheel[0];
      if (c === 'wheelY') return () => m.wheel[1];
      if (c === 'position') return () => [m.x, m.y];
      return unknown(s);
    }
    if (s.startsWith('pad')) {
      const dot = s.indexOf('.'), idx = s.slice(3, dot), c = s.slice(dot + 1), which = idx === '' ? -1 : Number(idx);
      if (dot < 0 || Number.isNaN(which)) return unknown(s);
      const pads = () => (which < 0 ? this.pads.filter((p) => p?.connected) : this.pads[which]?.connected ? [this.pads[which]] : []);
      const best = (f) => { let v = 0; for (const p of pads()) { const x = f(p); if (Math.abs(x) > Math.abs(v)) v = x; } return v; };
      const bestVec = (i) => { let v = [0, 0], l = 0; for (const p of pads()) { const n = Math.hypot(p.axes[i], p.axes[i + 1]); if (n > l) { l = n; v = [p.axes[i], p.axes[i + 1]]; } } return v; };
      const bi = PAD_BUTTONS.indexOf(c), ai = PAD_AXES.indexOf(c);
      if (bi >= 0) return () => best((p) => p.buttons[bi]);
      if (ai >= 0) return () => best((p) => p.axes[ai]);
      if (c === 'leftStick') return () => bestVec(0);
      if (c === 'rightStick') return () => bestVec(2);
      if (c === 'dpad') return () => { const v = [0, 0]; for (const p of pads()) { v[0] += p.buttons[15] - p.buttons[14]; v[1] += p.buttons[12] - p.buttons[13]; } return [Math.max(-1, Math.min(1, v[0])), Math.max(-1, Math.min(1, v[1]))]; };
      const st = /^(left|right)Stick(Up|Down|Left|Right)$/.exec(c);
      if (st) { const base = st[1] === 'left' ? 0 : 2, [k, sg] = STICK_DIRS[st[2]]; return () => best((p) => Math.max(0, p.axes[base + k] * sg)); }
      return unknown(s);
    }
    if (s.startsWith('touch.')) {
      const c = s.slice(6), T = this.touch, g = (type, f) => () => (this.gestures.some((x) => x.type === type && (!f || f(x))) ? 1 : 0);
      if (c === 'tap' || c === 'doubleTap' || c === 'longPress') return g(c);
      const sw = /^swipe(Up|Down|Left|Right)$/.exec(c);
      if (sw) return g('swipe', (x) => x.direction === sw[1].toLowerCase());
      if (c === 'drag') return () => T.drag;
      if (c === 'pan') return () => T.pan;
      if (c === 'pinch') return () => T.pinch;
      if (c === 'rotate') return () => T.rotate;
      if (c === 'count') return () => T.count;
      return unknown(s);
    }
    if (s.startsWith('virtual.')) { const n = s.slice(8); return () => this.virtual.get(n) ?? 0; }
    const code = s.startsWith('key.') ? s.slice(4) : s;
    // a key that is the base of an active chord (S of Ctrl+S) reads as up for plain bindings this frame
    return () => ((this.keys.has(code) || this.tapped.has(code)) && (this.inChord || !this.chorded.has(code)) ? 1 : 0);
  }

  // ---------- actions and contexts ----------
  /**
   * Defines (or redefines) a context of actions: { name: { type: 'button' | 'axis' | 'vector', bindings: [...], threshold } }.
   * opts.block: while this context is on the stack, contexts below it see no input (a menu over play). Not pushed.
   */
  context(name, actions = {}, { block = false } = {}) {
    const old = this.contexts.get(name), ctx = { name, block, actions: new Map(), defaults: new Map() };
    for (const [a, def] of Object.entries(actions)) {
      const type = def.type || 'button';
      if (!['button', 'axis', 'vector'].includes(type)) throw new Error(`input: action "${a}" has unknown type "${type}" (button, axis, vector)`);
      const bindings = clone(def.bindings || []);
      ctx.actions.set(a, { name: a, type, threshold: def.threshold ?? 0.5, bindings, state: old?.actions.get(a)?.state || idleState(type) });
      ctx.defaults.set(a, clone(bindings));
    }
    this.contexts.set(name, ctx);
    return ctx;
  }
  /** Defines actions in a context (default 'game') and makes sure it is on the stack. */
  actions(defs, { context = 'game', block = false } = {}) {
    this.context(context, defs, { block });
    if (!this.stack.includes(context)) { // the game's base context sits under pushed ones, above the engine's own
      const i = this.stack.findIndex((n) => !n.startsWith('engine.'));
      this.stack.splice(i < 0 ? this.stack.length : i, 0, context);
    }
    return this.contexts.get(context);
  }
  /** Puts a context on top of the stack (a menu, a dialog, driving): it gets input first; with block, the ones below get none. */
  push(name) {
    const ctx = this.contexts.get(name);
    if (!ctx) throw new Error(`input.push: no context "${name}" (define it with input.context)`);
    for (const a of ctx.actions.values()) a.wait = true; // controls already held (the key that opened it) count once let go
    this.pop(name); this.stack.push(name); return this.stack.slice();
  }
  /** Removes a context from the stack (the top one when no name is given). */
  pop(name) { const i = name ? this.stack.lastIndexOf(name) : this.stack.length - 1; if (i >= 0) this.stack.splice(i, 1); return this.stack.slice(); }
  /** The stack, bottom first. */
  get active() { return this.stack.slice(); }
  /** Evaluates every action of every context on the stack, top first; blocked contexts read as idle (and release cleanly). */
  // Listeners run after every action is evaluated, so one that pushes or pops a context (a pause key opening a menu)
  // changes the stack for the next frame, never the walk in progress.
  evaluate(dt, listening = !!this.listening) {
    let blocked = listening;
    const stack = this.stack.slice(), fire = this.fire = [];
    this.scanBindings(stack);
    for (let i = stack.length - 1; i >= 0; i--) {
      const ctx = this.contexts.get(stack[i]); if (!ctx) continue;
      for (const a of ctx.actions.values()) this.evalAction(a, blocked, dt);
      if (ctx.block) blocked = true;
    }
    for (const ctx of this.contexts.values()) if (!stack.includes(ctx.name)) for (const a of ctx.actions.values()) if (a.state.down || a.state.value) this.evalAction(a, true, dt);
    this.fire = null;
    for (const [f, st] of fire) f(st);
  }
  /** Keys bound in the active contexts (their browser default is prevented) and bases of chords held now (Ctrl+S: S). */
  scanBindings(stack) {
    const bound = this.boundKeys = new Set(), bases = this.chordKeys = new Set(), chorded = new Set(), keyOf = (b) => (typeof b === 'string' && deviceOf(b) === 'keyboard' && !b.startsWith('mouse.') ? (b.startsWith('key.') ? b.slice(4) : b) : null);
    const walk = (b) => {
      if (!b) return;
      if (Array.isArray(b)) { for (const x of b) walk(x); return; }
      if (typeof b === 'string') { const k = keyOf(b); if (k) bound.add(k); return; }
      for (const f of ['binding', 'up', 'down', 'left', 'right', 'x', 'y', 'positive', 'negative']) walk(b[f]);
      const k = keyOf(b.binding), mods = [].concat(b.with || []);
      if (k && mods.length) bases.add(k);
      if (k && mods.length && (this.keys.has(k) || this.tapped.has(k)) && mods.every((m) => num(this.reader(m)()) >= 0.5)) chorded.add(k);
    };
    this.chorded = new Set(); // plain reads while scanning
    for (const n of stack) { const ctx = this.contexts.get(n); if (ctx) for (const a of ctx.actions.values()) walk(a.bindings); }
    this.chorded = chorded;
  }
  /** True when a context is not on the stack or a blocking context sits above it (its actions read as idle). */
  blocked(name) {
    const i = this.stack.lastIndexOf(name); if (i < 0) return true;
    for (let j = i + 1; j < this.stack.length; j++) if (this.contexts.get(this.stack[j])?.block) return true;
    return !!this.listening;
  }
  evalAction(a, blocked, dt) {
    const st = a.state, wasDown = st.down, vec = a.type === 'vector';
    let v = vec ? [0, 0] : 0, mag = 0, dev = null, bind = null;
    if (!blocked) {
      for (const b of a.bindings) {
        let x = this.reader(b)();
        if (vec && !Array.isArray(x)) x = [x, 0];
        if (!vec && Array.isArray(x)) x = Math.hypot(x[0], x[1]);
        const m = vec ? Math.hypot(x[0], x[1]) : Math.abs(x);
        if (m > mag) { mag = m; v = x; dev = deviceOf(b); bind = b; }
      }
      const inj = this.injected.get(a.name);
      if (inj != null) {
        let x = inj; if (vec && !Array.isArray(x)) x = [x, 0]; if (!vec && Array.isArray(x)) x = Math.hypot(x[0], x[1]);
        const m = vec ? Math.hypot(x[0], x[1]) : Math.abs(x);
        if (m >= mag) { mag = m; v = x; dev = 'injected'; bind = null; }
      }
    }
    // a control already held when the action was blocked (the key that closed a menu, the one just rebound) must be let
    // go before it counts: otherwise closing a menu with Escape would reopen it on the next frame
    if (blocked) a.wait = true;
    else if (a.wait && mag < a.threshold) a.wait = false;
    if (a.wait && !blocked && dev !== 'injected') { mag = 0; v = vec ? [0, 0] : 0; }
    st.value = vec ? mag : v; st.vector = vec ? v : [v, 0];
    st.down = mag >= a.threshold; st.pressed = st.down && !wasDown; st.released = !st.down && wasDown;
    st.time = st.down ? (wasDown ? st.time + dt : 0) : 0;
    st.device = mag > 0 ? dev : null; st.binding = mag > 0 ? bind : null;
    if (st.pressed || st.released) {
      const fns = this.listeners.action.get(a.name);
      if (fns) for (const f of fns) if (f.phase === (st.pressed ? 'pressed' : 'released')) { if (this.fire) this.fire.push([f.fn, st]); else f.fn(st); }
    }
  }
  /** The live state of an action: { value, vector, down, pressed, released, time (s held), device, binding }. Idle when blocked or undefined. */
  action(name) {
    for (let i = this.stack.length - 1; i >= 0; i--) { const a = this.contexts.get(this.stack[i])?.actions.get(name); if (a) return a.state; }
    return IDLE;
  }
  /** True on the frame the action went down. */
  pressed(name) { return this.action(name).pressed; }
  /** True on the frame the action went up. */
  released(name) { return this.action(name).released; }
  /** True while the action is down. */
  held(name) { return this.action(name).down; }
  /** Analog value: 0..1 for buttons and triggers, -1..1 for axes, the length for vectors. */
  value(name) { return this.action(name).value; }
  /** [x, y] of a vector action (+y up). */
  vector(name) { return this.action(name).vector; }
  /** Calls fn(state) when the action is pressed (or 'released'). Returns an unsubscribe function. */
  onAction(name, fn, phase = 'pressed') {
    if (!this.listeners.action.has(name)) this.listeners.action.set(name, new Set());
    const rec = { fn, phase }; this.listeners.action.get(name).add(rec);
    return () => this.listeners.action.get(name)?.delete(rec);
  }

  // ---------- rebinding ----------
  findAction(name, context) {
    if (context) { const a = this.contexts.get(context)?.actions.get(name); if (a) return a; }
    else for (let i = this.stack.length - 1; i >= 0; i--) { const a = this.contexts.get(this.stack[i])?.actions.get(name); if (a) return a; }
    if (!context) for (const c of this.contexts.values()) if (c.actions.has(name)) return c.actions.get(name);
    throw new Error(`input: no action "${name}"${context ? ` in context "${context}"` : ''}`);
  }
  /** Replaces an action's bindings (all, or the one at `index`). */
  bind(name, bindings, { index, context } = {}) {
    const a = this.findAction(name, context);
    if (index === undefined) a.bindings = clone([].concat(bindings)); else a.bindings[index] = clone(bindings);
    return a.bindings.slice();
  }
  /** The bindings of an action. */
  bindingsOf(name, { context } = {}) { return clone(this.findAction(name, context).bindings); }
  /** Every context's bindings as plain JSON, for the game to save (localStorage, a settings file). */
  saveBindings() {
    const out = {};
    for (const [n, c] of this.contexts) { if (n.startsWith('engine.')) continue; out[n] = {}; for (const [a, d] of c.actions) out[n][a] = clone(d.bindings); }
    return out;
  }
  /** Applies saved bindings (unknown contexts or actions are skipped and returned). */
  loadBindings(saved = {}) {
    const skipped = [];
    for (const [n, acts] of Object.entries(saved)) for (const [a, b] of Object.entries(acts || {})) {
      const act = this.contexts.get(n)?.actions.get(a);
      if (act) act.bindings = clone(b); else skipped.push(n + '/' + a);
    }
    return skipped;
  }
  /** Back to the bindings the game defined (one action, one context or all). */
  resetBindings({ context, action } = {}) {
    for (const c of this.contexts.values()) if (!context || c.name === context) for (const [a, d] of c.actions) if (!action || a === action) d.bindings = clone(c.defaults.get(a));
  }
  /**
   * Waits for the next control the player uses (for a "press a key" screen): resolves with its binding string, or null on
   * `cancel` (a key code, default Escape) or after `timeout` seconds. Actions are idle while listening.
   * devices: which families to accept (default keyboard and gamepad; add 'mouse').
   */
  listen({ devices = ['keyboard', 'gamepad'], cancel = 'Escape', timeout = 0 } = {}) {
    if (this.listening) this.listening.resolve(null);
    return new Promise((resolve) => {
      this.listening = { resolve: (v) => { this.listening = null; resolve(v); }, devices, cancel, until: timeout ? this.time + timeout : Infinity, start: this.snapshot() };
    });
  }
  snapshot() { return { keys: new Set(this.keys), pads: this.pads.map((p) => p && { b: Array.from(p.buttons), a: Array.from(p.axes) }) }; }
  checkListen() {
    const L = this.listening, ok = (d) => L.devices.includes(d);
    if (this.time > L.until) return L.resolve(null);
    if (this.tapped.has(L.cancel)) return L.resolve(null);
    if (ok('keyboard')) for (const k of this.tapped) return L.resolve(k);
    if (ok('mouse')) for (const b of this.clicked || []) return L.resolve('mouse.' + MOUSE_BUTTONS[b]);
    if (ok('gamepad')) for (const p of this.pads) {
      if (!p?.connected) continue;
      const s = L.start.pads[p.index];
      for (let i = 0; i < PAD_BUTTONS.length; i++) if (p.buttons[i] > 0.5 && !(s && s.b[i] > 0.5)) return L.resolve('pad.' + PAD_BUTTONS[i]);
      for (let i = 0; i < 4; i++) if (Math.abs(p.axes[i]) > 0.6 && !(s && Math.abs(s.a[i]) > 0.6)) {
        const stick = i < 2 ? 'left' : 'right', dir = i % 2 ? (p.axes[i] > 0 ? 'Up' : 'Down') : (p.axes[i] > 0 ? 'Right' : 'Left');
        return L.resolve(`pad.${stick}Stick${dir}`);
      }
    }
  }

  // ---------- prompts ----------
  /**
   * What to show for an action on a device family (default: the last used): { action, device, binding, control, label,
   * padType } or null when it has no binding there. Composites (up/down/left/right) give `parts` with one prompt each.
   * The game draws the glyph from { device, padType, control }.
   */
  prompt(name, { device = this.lastDevice, context } = {}) {
    const a = this.knownAction(name, context); if (!a) return null;
    const fam = device === 'mouse' ? 'keyboard' : device;
    for (const b of a.bindings) if (deviceOf(b) === fam) return { action: name, ...this.describe(b) };
    return null;
  }
  /** Every binding of an action described: [{ device, binding, control, label, padType }]. */
  prompts(name, opts) { return (this.knownAction(name, opts?.context)?.bindings || []).map((b) => ({ action: name, ...this.describe(b) })); }
  /** The action, or null with one warning per name (a HUD may ask for prompts before the game defines its actions). */
  knownAction(name, context) {
    try { return this.findAction(name, context); } catch (e) {
      (this.warned ||= new Set()); if (!this.warned.has(name)) { this.warned.add(name); console.warn(e.message); }
      return null;
    }
  }
  describe(b) {
    if (Array.isArray(b)) return this.describe(b.find(Boolean) || '');
    if (typeof b === 'object' && b) {
      const parts = {}; for (const k of ['up', 'down', 'left', 'right', 'x', 'y', 'positive', 'negative', 'binding']) if (b[k]) parts[k] = this.describe(b[k]);
      if (parts.binding && Object.keys(parts).length === 1) return { ...parts.binding, ...(b.with ? { with: [].concat(b.with).map((m) => this.describe(m)) } : {}) };
      return { device: deviceOf(b), binding: b, parts, label: Object.values(parts).map((p) => p.label).join('/') };
    }
    const s = String(b), device = deviceOf(s);
    if (device === 'gamepad') {
      const c = s.slice(s.indexOf('.') + 1), pt = this.pads[this.lastPad]?.type || this.pads.find((p) => p?.connected)?.type || 'xbox';
      const L = PAD_LABELS[pt] || {};
      const label = L[c] || { up: 'D-pad Up', down: 'D-pad Down', left: 'D-pad Left', right: 'D-pad Right', leftStick: 'Left Stick', rightStick: 'Right Stick', dpad: 'D-pad' }[c] || c.replace(/([A-Z])/g, ' $1').replace(/^./, (x) => x.toUpperCase());
      return { device, binding: s, control: c, label, padType: pt };
    }
    if (device === 'keyboard' && s.startsWith('mouse.')) { const c = s.slice(6); return { device, binding: s, control: c, label: 'Mouse ' + c.replace(/([A-Z])/g, ' $1').toLowerCase() }; }
    if (device === 'keyboard') {
      const code = s.startsWith('key.') ? s.slice(4) : s, ch = this.layout?.get?.(code);
      const label = KEY_NAMES[code] || (ch ? ch.toUpperCase() : code.replace(/^Key|^Digit|^Numpad/, (m) => (m === 'Numpad' ? 'Num ' : '')));
      return { device, binding: s, control: code, label };
    }
    return { device, binding: s, control: s.slice(s.indexOf('.') + 1), label: s.slice(s.indexOf('.') + 1) };
  }

  /** A JSON summary for tools: contexts, stack, actions with values, pads, touches, last device. */
  summary() {
    const ctx = {};
    for (const [n, c] of this.contexts) ctx[n] = { block: c.block, active: this.stack.includes(n), actions: Object.fromEntries([...c.actions].map(([a, d]) => [a, { type: d.type, value: +d.state.value.toFixed(3), vector: d.state.vector.map((v) => +v.toFixed(3)), down: d.state.down, device: d.state.device, bindings: d.bindings }])) };
    return { lastDevice: this.lastDevice, stack: this.active, contexts: ctx, pads: this.pads.filter(Boolean).map((p) => ({ index: p.index, id: p.id, type: p.type, connected: p.connected, standard: p.standard, virtual: !!p.virtual })),
      touches: this.touch.count, keys: [...this.keys], mouse: { locked: this.mouse.locked, buttons: [...this.mouse.buttons] }, listening: !!this.listening };
  }
}

function makeInjector(input) {
  const pad = (index, state) => {
    if (state === null) { if (input.pads[index]?.virtual) input.pads[index].connected = false; input.padEvent?.({ index, id: 'virtual', connected: false }, false); return null; }
    let p = input.pads[index];
    const fresh = !p?.virtual || !p.connected;
    if (!p?.virtual) p = input.pads[index] = { index, buttons: new Float32Array(PAD_BUTTONS.length), axes: new Float32Array(4), raw: new Float32Array(4), virtual: true };
    p.connected = true; p.id = state.id || p.id || 'virtual pad'; p.type = state.type || p.type || 'xbox'; p.standard = true;
    p.rawT ||= new Float32Array(2);
    if (state.reset !== false) { p.buttons.fill(0); p.raw.fill(0); p.rawT.fill(0); }
    for (const [k, v] of Object.entries(state.buttons || {})) { const i = PAD_BUTTONS.indexOf(k); if (i < 0) throw new Error(`inject.pad: unknown button "${k}" (${PAD_BUTTONS.join(', ')})`); if (i === 6 || i === 7) p.rawT[i - 6] = +v; else p.buttons[i] = +v; }
    for (const [k, v] of Object.entries(state.axes || {})) {
      if (k === 'leftStick' || k === 'rightStick') { const o = k === 'leftStick' ? 0 : 2; p.raw[o] = v[0]; p.raw[o + 1] = v[1]; continue; }
      const i = PAD_AXES.indexOf(k); if (i < 0) throw new Error(`inject.pad: unknown axis "${k}" (${PAD_AXES.join(', ')}, leftStick, rightStick)`); p.raw[i] = +v;
    }
    input.shapePad(p);
    if (fresh) for (const fn of input.listeners.pad) fn({ index, id: p.id, connected: true, type: p.type });
    return p;
  };
  return {
    /** Holds (true) or releases (false) a key by KeyboardEvent.code. */
    key(code, down = true) { if (down) { input.keys.add(code); input.tapped.add(code); input.setDevice('keyboard'); } else input.keys.delete(code); },
    /** Mouse: { dx, dy (pixels, y down like the DOM), wheel (notches, + pushed away), buttons: { left: true }, x, y }. */
    mouse({ dx = 0, dy = 0, wheel = 0, wheelX = 0, buttons, x, y } = {}) {
      input.dx += dx; input.dy += dy; input.acc.dx += dx; input.acc.dy += dy; input.acc.wy += wheel; input.acc.wx += wheelX;
      if (x !== undefined) input.mouse.x = x; if (y !== undefined) input.mouse.y = y;
      for (const [b, on] of Object.entries(buttons || {})) { const i = MOUSE_BUTTONS.indexOf(b); if (on) { input.mouse.buttons.add(i); input.acc.clicked.add(i); } else input.mouse.buttons.delete(i); }
      input.setDevice('keyboard');
    },
    /** A virtual gamepad in slot `index` (connects it): { buttons: { south: 1 }, axes: { leftX, leftY | leftStick: [x, y] } (+y up), type, id }. null disconnects. */
    pad(index, state) { const p = pad(index, state); if (p) { input.lastPad = index; input.setDevice('gamepad'); } return p; },
    /** A finger: phase 'start' | 'move' | 'end' at client pixels x, y. */
    touch(id, x, y, phase = 'move') { if (phase === 'start') input.touchStart(id, x, y); else if (phase === 'end') { input.touchMove(id, x, y); input.touchEnd(id); } else input.touchMove(id, x, y); },
    /** Forces an action's value (number or [x, y]) until set back to null: drives a game's own actions headless. */
    action(name, value = 1) { if (value == null) input.injected.delete(name); else input.injected.set(name, value); },
    /** Releases everything injected (keys, buttons, actions; virtual pads stay connected at rest). */
    clear() { input.keys.clear(); input.mouse.buttons.clear(); input.injected.clear(); for (const p of input.pads) if (p?.virtual) { p.buttons.fill(0); p.raw.fill(0); p.rawT?.fill(0); input.shapePad(p); } },
  };
}

function idleState(type) { return { value: 0, vector: [0, 0], down: false, pressed: false, released: false, time: 0, device: null, binding: null, type }; }
const num = (v) => (Array.isArray(v) ? Math.hypot(v[0], v[1]) : v || 0);
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const warned = new Set();
function unknown(s) { if (!warned.has(s)) { warned.add(s); console.warn(`[motor] input: unknown control "${s}" (docs/input.md lists them)`); } return () => 0; }
function padActive(p) { for (let i = 0; i < p.buttons.length; i++) if (p.buttons[i] > 0.5) return true; for (let i = 0; i < 4; i++) if (Math.abs(p.axes[i]) > 0.5) return true; return false; }
