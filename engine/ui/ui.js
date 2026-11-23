// Game UI: a DOM overlay with ready-made widgets (bars, toasts, objective, dialogue, inventory, menus, fades).
// Cheap: widgets only touch the DOM when their value changes. While a dialogue or menu is open the player is frozen.
const CSS = `
.mui{--mui-font:15px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;--mui-text:#f2efe8;--mui-accent:#e6c27a;--mui-panel:rgba(14,16,18,.92);--mui-box:rgba(10,12,14,.78);--mui-border:rgba(255,255,255,.12);--mui-radius:10px;--mui-track:rgba(0,0,0,.45);--mui-shadow:0 1px 3px #000;
position:fixed;inset:0;pointer-events:none;font:var(--mui-font);color:var(--mui-text);z-index:4;user-select:none}
.mui *{box-sizing:border-box}
.mui-bars{position:absolute;left:18px;bottom:18px;display:flex;flex-direction:column;gap:6px}
.mui-bar{width:210px}
.mui-bar .l{font-size:12px;opacity:.85;display:flex;justify-content:space-between;text-shadow:0 1px 2px #000}
.mui-bar .t{height:8px;border-radius:4px;background:var(--mui-track);overflow:hidden}
.mui-bar .f{height:100%;border-radius:4px;transition:width .25s}
.mui-bar.low .f{animation:mui-pulse 1s infinite}
@keyframes mui-pulse{50%{opacity:.45}}
.mui-obj{position:absolute;right:18px;top:16px;max-width:320px;text-align:right;text-shadow:var(--mui-shadow)}
.mui-obj .h{font-size:11px;letter-spacing:.12em;text-transform:uppercase;opacity:.7}
.mui-obj .x{font-size:16px}
.mui-toasts{position:absolute;left:50%;top:22%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:6px}
.mui-toast{background:var(--mui-box);padding:6px 14px;border-radius:16px;font-size:14px;animation:mui-in .25s ease-out;transition:opacity .4s}
@keyframes mui-in{from{opacity:0;transform:translateY(6px)}}
.mui-text{position:absolute;left:0;right:0;text-align:center;text-shadow:var(--mui-shadow)}
.mui-dlg{position:absolute;left:50%;bottom:7%;transform:translateX(-50%);width:min(720px,90vw);background:var(--mui-box);border:1px solid var(--mui-border);border-radius:var(--mui-radius);padding:16px 20px;pointer-events:auto}
.mui-dlg .s{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--mui-accent);margin-bottom:4px}
.mui-dlg .x{font-size:17px;min-height:2.8em}
.mui-dlg .n{font-size:11px;opacity:.55;text-align:right;margin-top:6px}
.mui-modal{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);pointer-events:auto}
.mui-panel{background:var(--mui-panel);border:1px solid var(--mui-border);border-radius:var(--mui-radius);padding:20px 24px;min-width:280px;max-width:90vw}
.mui-panel h2{margin:0 0 12px;font-size:18px;font-weight:600}
.mui-panel button{display:block;width:100%;margin:6px 0;padding:9px 12px;border-radius:8px;border:1px solid rgba(255,255,255,.15);background:rgba(255,255,255,.06);color:inherit;font:inherit;cursor:pointer;text-align:left}
.mui-panel button:hover,.mui-panel button.sel{background:color-mix(in srgb,var(--mui-accent) 22%,transparent);border-color:var(--mui-accent)}
.mui-grid{display:grid;grid-template-columns:repeat(6,64px);gap:6px}
.mui-slot{height:64px;border-radius:8px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:22px;position:relative}
.mui-slot small{font-size:10px;opacity:.8;position:absolute;bottom:3px}
.mui-slot b{position:absolute;top:2px;right:5px;font-size:11px}
.mui-fade{position:absolute;inset:0;background:#000;opacity:0;transition:opacity .8s}
.mui-cross{position:absolute;left:50%;top:50%;width:4px;height:4px;margin:-2px;border-radius:2px;background:rgba(255,255,255,.7)}
`;

export class UI {
  constructor(engine) {
    this.engine = engine;
    if (!document.getElementById('mui-css')) { const st = document.createElement('style'); st.id = 'mui-css'; st.textContent = CSS; document.head.append(st); }
    this.root = el('div', 'mui');
    this.barsEl = el('div', 'mui-bars'); this.toastsEl = el('div', 'mui-toasts');
    this.fadeEl = el('div', 'mui-fade');
    this.root.append(this.barsEl, this.toastsEl, this.fadeEl);
    document.body.append(this.root);
    this.bars = new Map(); this.texts = new Map();
    this.modalCount = 0;
    this.keyHandlers = [];
    addEventListener('keydown', (e) => { for (const h of this.keyHandlers.slice().reverse()) if (h(e) === true) { e.preventDefault(); break; } });
  }

  // ---------- customization: nothing here is fixed ----------
  /** Theme through CSS variables: { font, text, accent, panel, box, border, radius, track, shadow } (any CSS value). */
  theme(vars = {}) {
    for (const [k, v] of Object.entries(vars)) this.root.style.setProperty(k.startsWith('--') ? k : '--mui-' + k, v);
    return this;
  }
  /** Adds the game's own CSS (restyle or move any widget: .mui-bars, .mui-bar, .mui-obj, .mui-toast, .mui-dlg, .mui-panel, .mui-grid, .mui-slot, .mui-text). */
  style(css) { const st = document.createElement('style'); st.textContent = css; document.head.append(st); return st; }
  /**
   * The game's own widget: html string or a DOM node, placed on the overlay. opts: interactive (receives mouse), css (inline style).
   * Returns the element; update it however the game wants. Remove with el.remove().
   */
  element(content, { interactive = false, css = '', className = '' } = {}) {
    const e = typeof content === 'string' ? Object.assign(document.createElement('div'), { innerHTML: content }) : content;
    if (className) e.classList.add(...className.split(' '));
    e.style.cssText += ';position:absolute;' + css;
    if (interactive) e.style.pointerEvents = 'auto';
    this.root.append(e);
    return e;
  }
  /**
   * Replaces a built-in widget with the game's own implementation, keeping the same call everywhere.
   * name: 'bar' | 'toast' | 'objective' | 'text' | 'dialogue' | 'menu' | 'inventory' | 'fade' | 'crosshair'.
   * fn receives the same arguments (this = the UI). The original stays available as ui.builtin[name].
   */
  override(name, fn) {
    this.builtin = this.builtin || {};
    if (!this.builtin[name]) this.builtin[name] = this[name].bind(this);
    this[name] = fn.bind(this);
    return this;
  }
  /** Lets a game register keys while its own modal UI is open: handler(e) returns true to consume the key. */
  onKey(handler) { this.keyHandlers.push(handler); return () => { this.keyHandlers = this.keyHandlers.filter((h) => h !== handler); }; }

  /** Status bar (health, hunger...). Returns { set(value), remove() }. opts: label, value, max, color, low (fraction that pulses). */
  bar(id, { label = id, value = 100, max = 100, color = '#7cc46a', low = 0.25 } = {}) {
    let b = this.bars.get(id);
    if (!b) {
      const root = el('div', 'mui-bar'), l = el('div', 'l'), t = el('div', 't'), f = el('div', 'f');
      t.append(f); root.append(l, t); this.barsEl.append(root);
      b = { root, l, f, last: null, set: (v) => {
        b.value = v; const pct = Math.max(0, Math.min(1, v / b.max));
        const key = Math.round(pct * 200);
        if (key === b.last) return; b.last = key;
        b.f.style.width = (pct * 100).toFixed(1) + '%';
        b.l.innerHTML = `<span>${b.label}</span><span>${Math.round(v)}</span>`;
        b.root.classList.toggle('low', pct <= b.low);
      }, remove: () => { root.remove(); this.bars.delete(id); } };
      this.bars.set(id, b);
    }
    Object.assign(b, { label, max, low }); b.f.style.background = color; b.last = null; b.set(value);
    return b;
  }
  /** Short message in the middle of the screen ("+3 wood"). */
  toast(text, { duration = 2200 } = {}) {
    const t = el('div', 'mui-toast'); t.textContent = text; this.toastsEl.append(t);
    while (this.toastsEl.children.length > 4) this.toastsEl.firstChild.remove();
    setTimeout(() => { t.style.opacity = 0; setTimeout(() => t.remove(), 400); }, duration);
  }
  /** Current objective at the top right. Empty text hides it. */
  objective(text, { title = 'Objective' } = {}) {
    if (!this.objEl) { this.objEl = el('div', 'mui-obj'); this.root.append(this.objEl); }
    this.objEl.style.display = text ? '' : 'none';
    this.objEl.innerHTML = `<div class="h">${esc(title)}</div><div class="x">${esc(text || '')}</div>`;
  }
  /** Free text label. position: 'top' | 'center' | 'bottom' or a CSS top value. Returns { set(text), remove() }. */
  text(id, text, { position = 'top', size = 16, opacity = 1 } = {}) {
    let t = this.texts.get(id);
    if (!t) { t = { e: el('div', 'mui-text') }; this.root.append(t.e); this.texts.set(id, t); t.set = (s) => { t.e.textContent = s; }; t.remove = () => { t.e.remove(); this.texts.delete(id); }; }
    t.e.style.top = position === 'top' ? '12%' : position === 'center' ? '46%' : position === 'bottom' ? '80%' : position;
    t.e.style.fontSize = size + 'px'; t.e.style.opacity = opacity; t.set(text);
    return t;
  }
  /** A small dot in the screen center (helps aim at interactables). */
  crosshair(on = true) { if (on && !this.crossEl) { this.crossEl = el('div', 'mui-cross'); this.root.append(this.crossEl); } if (this.crossEl) this.crossEl.style.display = on ? '' : 'none'; }

  /**
   * Story or dialogue: lines [{ speaker, text }] or strings, typed out. E, Space, Enter or click advances.
   * Resolves when the last line is closed. The player is frozen meanwhile.
   */
  dialogue(lines, { speed = 38, keys = ['KeyE', 'Space', 'Enter'], hint = true } = {}) {
    return new Promise((resolve) => {
      const box = el('div', 'mui-dlg'), sp = el('div', 's'), tx = el('div', 'x'), nx = el('div', 'n');
      box.append(sp, tx, nx); this.root.append(box); this.freeze(true);
      let i = -1, shown = 0, full = '', timer = null;
      const next = () => {
        if (timer && shown < full.length) { shown = full.length; tx.textContent = full; return; }
        i++;
        if (i >= lines.length) { clearInterval(timer); box.remove(); this.keyHandlers = this.keyHandlers.filter((h) => h !== onKey); this.freeze(false); resolve(); return; }
        const line = typeof lines[i] === 'string' ? { text: lines[i] } : lines[i];
        sp.textContent = line.speaker || ''; sp.style.display = line.speaker ? '' : 'none';
        full = line.text; shown = 0; tx.textContent = '';
        nx.textContent = !hint ? '' : typeof hint === 'string' ? hint : i < lines.length - 1 ? 'E / Space ▸' : 'E / Space ✓';
        clearInterval(timer);
        timer = setInterval(() => { shown = Math.min(full.length, shown + 1); tx.textContent = full.slice(0, shown); if (shown >= full.length) clearInterval(timer); }, 1000 / speed);
      };
      const onKey = (e) => { if (keys.includes(e.code)) { next(); return true; } };
      this.keyHandlers.push(onKey); box.addEventListener('click', next);
      next();
    });
  }
  /** Modal menu. items: [{ label, onSelect }]. Arrow keys / mouse / Enter. Resolves with the chosen item (or null on Escape if closable). */
  menu({ title = '', items = [], closable = true } = {}) {
    return new Promise((resolve) => {
      const modal = el('div', 'mui-modal'), panel = el('div', 'mui-panel');
      if (title) { const h = document.createElement('h2'); h.textContent = title; panel.append(h); }
      let sel = 0;
      const buttons = items.map((it, k) => { const b = document.createElement('button'); b.textContent = it.label; b.onclick = () => done(it); b.onmouseenter = () => { sel = k; paint(); }; panel.append(b); return b; });
      const paint = () => buttons.forEach((b, k) => b.classList.toggle('sel', k === sel));
      const done = (it) => { modal.remove(); this.keyHandlers = this.keyHandlers.filter((h) => h !== onKey); this.freeze(false); it?.onSelect?.(); resolve(it || null); };
      const onKey = (e) => {
        if (e.code === 'ArrowDown' || e.code === 'KeyS') { sel = (sel + 1) % buttons.length; paint(); return true; }
        if (e.code === 'ArrowUp' || e.code === 'KeyW') { sel = (sel + buttons.length - 1) % buttons.length; paint(); return true; }
        if (e.code === 'Enter' || e.code === 'Space' || e.code === 'KeyE') { done(items[sel]); return true; }
        if (e.code === 'Escape' && closable) { done(null); return true; }
        return true; // swallow keys while open
      };
      modal.append(panel); this.root.append(modal); paint(); this.freeze(true);
      this.keyHandlers.push(onKey);
    });
  }
  /** Inventory panel from an Inventory (or any [{ icon, name, count }]). Toggles; I or Escape closes. */
  inventory(inv, { title = 'Inventory', slots = 18 } = {}) {
    if (this.invEl) { this.closeInventory(); return; }
    const modal = el('div', 'mui-modal'), panel = el('div', 'mui-panel'), grid = el('div', 'mui-grid');
    const h = document.createElement('h2'); h.textContent = title; panel.append(h, grid); modal.append(panel);
    const list = typeof inv.list === 'function' ? inv.list() : inv;
    for (let k = 0; k < Math.max(slots, list.length); k++) {
      const s = el('div', 'mui-slot'), it = list[k];
      if (it) s.innerHTML = `${esc(it.icon || '•')}<small>${esc(it.name)}</small>${it.count > 1 ? `<b>${it.count}</b>` : ''}`;
      grid.append(s);
    }
    modal.onclick = (e) => { if (e.target === modal) this.closeInventory(); };
    this.invEl = modal; this.root.append(modal); this.freeze(true);
    this.invKey = (e) => { if (e.code === 'KeyI' || e.code === 'Escape' || e.code === 'Tab') { this.closeInventory(); return true; } return true; };
    this.keyHandlers.push(this.invKey);
  }
  closeInventory() { if (!this.invEl) return; this.invEl.remove(); this.invEl = null; this.keyHandlers = this.keyHandlers.filter((h) => h !== this.invKey); this.freeze(false); }
  /** Fades the screen to black (to = 1) or back (to = 0). Resolves when done. */
  fade(to = 1, ms = 800) {
    this.fadeEl.style.transition = `opacity ${ms}ms`; this.fadeEl.style.opacity = to;
    return new Promise((r) => setTimeout(r, ms));
  }
  /** Freezes the player while a modal UI is open (counted, so nested UIs work). */
  freeze(on) {
    this.modalCount = Math.max(0, this.modalCount + (on ? 1 : -1));
    const p = this.engine.player; if (p) p.enabled = this.modalCount === 0;
    if (on && document.pointerLockElement) document.exitPointerLock();
  }
  get open() { return this.modalCount > 0; }
}

function el(tag, cls) { const e = document.createElement(tag); if (cls) e.className = cls; return e; }
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
