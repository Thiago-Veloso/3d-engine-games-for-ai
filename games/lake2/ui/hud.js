// Lake2 HUD, plain DOM in the prompt's style (Georgia, cream on a soft dark wash): the evening's goal in a corner (it fades
// back after a while and comes forward when it changes), the cast's power and the line's tension in one slim bar above the
// prompt, a card for each catch and short notes ("Too soon: it let go"). DOM is touched only when a value changes.
// makeHud() -> { goal(title, lines), power(v | null), tension(v | null, meters), card(fish | null), note(text) }.
const FONT = 'font-family:Georgia,"Times New Roman",serif;color:#f3e6cc;';
const WASH = 'background:rgba(20,16,12,0.5);border-radius:7px;';

export function makeHud() {
  const css = document.createElement('style');
  css.textContent = `
    .l2-goal{position:fixed;left:18px;top:16px;padding:10px 14px 9px;${WASH}${FONT}font-size:14px;line-height:1.5;pointer-events:none;transition:opacity .6s;max-width:270px}
    .l2-goal b{display:block;font-weight:normal;font-style:italic;font-size:15px;letter-spacing:.03em;margin-bottom:3px;color:#ffe9bf}
    .l2-goal .done{opacity:.55;text-decoration:line-through;text-decoration-color:rgba(243,230,204,.5)}
    .l2-goal span::before{content:'';display:inline-block;width:7px;height:7px;border:1px solid #f3e6cc;border-radius:50%;margin-right:8px;vertical-align:1px}
    .l2-goal .done::before{background:#f3e6cc}
    .l2-meter{position:fixed;left:50%;bottom:calc(22% + 40px);transform:translateX(-50%);width:220px;pointer-events:none;opacity:0;transition:opacity .2s;${FONT}font-size:12px;text-align:center}
    .l2-bar{height:6px;border-radius:3px;background:rgba(20,16,12,.55);overflow:hidden;box-shadow:0 0 0 1px rgba(243,230,204,.25)}
    .l2-fill{height:100%;width:0;background:#f3e6cc;border-radius:3px}
    .l2-label{margin-top:5px;text-shadow:0 1px 2px rgba(0,0,0,.6);letter-spacing:.03em}
    .l2-card{position:fixed;left:50%;top:16%;transform:translateX(-50%);padding:12px 22px 10px;${WASH}${FONT}text-align:center;pointer-events:none;opacity:0;transition:opacity .4s}
    .l2-card .n{font-size:22px;letter-spacing:.02em}
    .l2-card .m{font-size:14px;opacity:.85;margin-top:2px}
    .l2-card .r{font-size:12px;font-style:italic;color:#ffcf8a;margin-top:4px;letter-spacing:.05em}
    .l2-note{position:fixed;left:50%;top:30%;transform:translateX(-50%);${FONT}font-size:16px;font-style:italic;text-shadow:0 1px 3px rgba(0,0,0,.7);pointer-events:none;opacity:0;transition:opacity .4s}`;
  document.head.append(css);
  const el = (cls, html = '') => { const e = document.createElement('div'); e.className = cls; e.innerHTML = html; document.body.append(e); return e; };
  const goal = el('l2-goal'), meter = el('l2-meter', '<div class="l2-bar"><div class="l2-fill"></div></div><div class="l2-label"></div>');
  const fill = meter.querySelector('.l2-fill'), label = meter.querySelector('.l2-label');
  const card = el('l2-card', '<div class="n"></div><div class="m"></div><div class="r"></div>'), note = el('l2-note');
  goal.style.opacity = '0';
  let goalKey = '', goalTimer = 0, noteTimer = 0, meterOn = false, lastFill = -1, lastLabel = '', lastColor = '';
  const showMeter = (on) => { if (on !== meterOn) { meterOn = on; meter.style.opacity = on ? '1' : '0'; } };
  const setFill = (v, color, text) => {
    const w = Math.round(v * 100);
    if (w !== lastFill) { fill.style.width = w + '%'; lastFill = w; }
    if (color !== lastColor) { fill.style.background = color; lastColor = color; }
    if (text !== lastLabel) { label.textContent = text; lastLabel = text; }
  };
  return {
    goal(title, lines) {
      const key = title + lines.map((l) => l.text + l.done).join('|');
      if (key === goalKey) return;
      goalKey = key;
      goal.innerHTML = `<b>${title}</b>` + lines.map((l) => `<span class="${l.done ? 'done' : ''}">${l.text}</span>`).join('<br>');
      goal.style.opacity = '1';
      clearTimeout(goalTimer); goalTimer = setTimeout(() => { goal.style.opacity = '0.45'; }, 9000);
    },
    power(v) { if (v == null) return showMeter(false); showMeter(true); setFill(v, '#f3e6cc', 'cast'); },
    tension(v, meters) {
      if (v == null) return showMeter(false);
      showMeter(true);
      const color = v > 0.85 ? '#e0644a' : v > 0.6 ? '#e8b25a' : '#cfe0b0';
      setFill(Math.min(1, v), color, `${Math.max(0, meters).toFixed(0)} m`);
    },
    card(fish) {
      if (!fish) { card.style.opacity = '0'; return; }
      card.querySelector('.n').textContent = fish.name;
      card.querySelector('.m').textContent = `${Math.round(fish.length * 100)} cm  ·  ${fish.weight.toFixed(2)} kg`;
      card.querySelector('.r').textContent = fish.rare ? 'a rare one' : fish.best ? 'your biggest yet' : '';
      card.style.opacity = '1';
    },
    note(text) { note.textContent = text; note.style.opacity = '1'; clearTimeout(noteTimer); noteTimer = setTimeout(() => { note.style.opacity = '0'; }, 2600); },
    get goalText() { return goal.textContent; },
  };
}
