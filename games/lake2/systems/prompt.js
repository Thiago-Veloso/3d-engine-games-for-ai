// Interaction prompt: a small label low in the middle of the screen ("E  open the door"), shown while the player looks at
// something usable. It names the key of the device in use (E, the gamepad's west button, a tap). makePrompt(scene).
export function makePrompt(scene) {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;left:50%;bottom:22%;transform:translateX(-50%);padding:6px 14px;border-radius:6px;background:rgba(20,16,12,0.55);' +
    'color:#f3e6cc;font:15px/1.3 Georgia,serif;letter-spacing:0.02em;pointer-events:none;opacity:0;transition:opacity 0.15s;';
  document.body.append(el);
  let shown = false, text = '';
  const key = () => { const d = scene.input.lastDevice; return d === 'gamepad' ? '◀ X' : d === 'touch' ? 'Tap' : 'E'; };
  return {
    show(on, label = '') {
      const t = on ? `${key()}  ${label}` : text;
      if (on === shown && t === text) return;
      shown = on; text = t; el.textContent = t; el.style.opacity = on ? '1' : '0';
    },
  };
}
