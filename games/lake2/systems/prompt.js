// Interaction prompt: a small label low in the middle of the screen ("E  open the door"), shown while something usable is
// in reach. Systems ask for it each frame with want(label, action); the most important ask of the frame wins and the
// label names the control of the device in use (keyboard and mouse, gamepad, touch). makePrompt(scene) -> { want }.
const KEYS = { interact: 'E', fish: 'Click', rod: 'Q', rise: 'Space', sink: 'C' };
const TOUCH = { interact: 'Tap' };

export function makePrompt(scene) {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:50%;bottom:22%;transform:translateX(-50%);padding:6px 14px;border-radius:6px;background:rgba(20,16,12,0.55);' +
    'color:#f3e6cc;font:15px/1.3 Georgia,serif;letter-spacing:0.02em;pointer-events:none;opacity:0;transition:opacity 0.15s;white-space:nowrap;';
  document.body.append(el);
  let shown = false, text = '', ask = null;
  const key = (action) => {
    const d = scene.input.lastDevice;
    if (d === 'gamepad') return scene.input.prompt(action, { device: 'gamepad' })?.label || KEYS[action];
    if (d === 'touch') return TOUCH[action] || KEYS[action];
    return KEYS[action] || action;
  };
  scene.system(() => {                                         // after every system that asked this frame
    const on = !!ask, t = on ? `${key(ask.action)}  ${ask.label}` : text;
    ask = null;
    if (on === shown && t === text) return;
    shown = on; text = t; el.textContent = t; el.style.opacity = on ? '1' : '0';
  }, 1000);
  return {
    /** Shows `label` with the control of `action` this frame; a higher priority wins over other asks. */
    want(label, action = 'interact', priority = 0) { if (!ask || priority > ask.priority) ask = { label, action, priority }; },
    get text() { return shown ? text : ''; },
  };
}
