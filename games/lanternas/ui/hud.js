const CSS = `
.ln-hud { position: fixed; inset: 0; pointer-events: none; font-family: Georgia, 'Times New Roman', serif; color: #fff4e0; z-index: 10; user-select: none; }
.ln-hud .ln-top { position: absolute; top: 22px; left: 26px; display: flex; flex-direction: column; gap: 8px; text-shadow: 0 1px 6px rgba(0,0,0,0.7); }
.ln-hud .ln-count { font-size: 22px; letter-spacing: 0.04em; display: flex; align-items: center; gap: 10px; }
.ln-hud .ln-flame { width: 10px; height: 14px; border-radius: 50% 50% 45% 45%; background: radial-gradient(circle at 50% 65%, #fff1c0, #ffb050 55%, #c85a10); box-shadow: 0 0 10px #ffa040; }
.ln-hud .ln-hand { display: flex; gap: 6px; }
.ln-hud .ln-hand i { width: 8px; height: 11px; border-radius: 50% 50% 45% 45%; background: #ffb050; box-shadow: 0 0 6px #ff9a30; transition: opacity .3s, background .3s; }
.ln-hud .ln-hand i.off { background: #3a3440; box-shadow: none; opacity: .6; }
.ln-hud .ln-sun { position: absolute; top: 18px; right: 24px; width: 120px; height: 64px; }
.ln-hud .ln-line { position: absolute; left: 0; right: 0; bottom: 22%; text-align: center; font-size: 26px; font-style: italic; text-shadow: 0 2px 10px rgba(0,0,0,0.8); transition: opacity 1.2s; }
.ln-hud .ln-prompt { position: absolute; left: 0; top: 0; transform: translate(-50%, -100%); font-size: 17px; padding: 6px 12px; border-radius: 6px; background: rgba(20,14,10,0.62); white-space: nowrap; display: none; }
.ln-hud .ln-key { display: inline-block; min-width: 22px; padding: 1px 6px; margin-right: 8px; border: 1px solid #ffd59a; border-radius: 4px; font-family: system-ui, sans-serif; font-size: 13px; font-weight: 600; text-align: center; color: #ffd59a; }
.ln-hud .ln-hit { position: absolute; inset: 0; background: radial-gradient(ellipse at center, transparent 45%, rgba(10,4,20,0.85)); opacity: 0; transition: opacity .5s; }
.ln-hud .ln-fade { position: absolute; inset: 0; background: #05040a; opacity: 0; }
.ln-hud .ln-end { position: absolute; inset: 0; display: none; flex-direction: column; align-items: center; justify-content: center; gap: 18px; text-align: center; background: radial-gradient(ellipse at center, rgba(10,8,16,0.35), rgba(5,4,10,0.75)); }
.ln-hud .ln-end h1 { margin: 0; font-size: 44px; font-weight: normal; font-style: italic; color: #ffe2b0; text-shadow: 0 0 24px rgba(255,170,80,0.45); }
.ln-hud .ln-end p { margin: 0; font-size: 22px; }
.ln-hud .ln-end .ln-again { font-size: 18px; opacity: .9; }
`;

export function createHud() {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  const root = document.createElement('div');
  root.className = 'ln-hud';
  root.innerHTML = `
    <div class="ln-top"><div class="ln-count"><span class="ln-flame"></span><span class="ln-n">0 / 5</span></div><div class="ln-hand"><i></i><i></i><i></i></div></div>
    <svg class="ln-sun" viewBox="0 0 120 64"><path d="M8 52 A52 52 0 0 1 112 52" fill="none" stroke="rgba(255,240,220,0.35)" stroke-width="1.5" stroke-dasharray="3 4"/><line x1="2" y1="52" x2="118" y2="52" stroke="rgba(255,240,220,0.7)" stroke-width="1.5"/><circle class="ln-dot" r="6" cx="60" cy="0" fill="#ffc860"/></svg>
    <div class="ln-line"></div>
    <div class="ln-prompt"><span class="ln-key">E</span><span class="ln-ptext"></span></div>
    <div class="ln-hit"></div>
    <div class="ln-fade"></div>
    <div class="ln-end"><h1></h1><p class="ln-sub"></p><p class="ln-again"><span class="ln-key">E</span><span class="ln-atext"></span></p></div>`;
  document.body.append(root);
  const $ = (s) => root.querySelector(s);
  const el = { n: $('.ln-n'), hand: [...root.querySelectorAll('.ln-hand i')], dot: $('.ln-dot'), line: $('.ln-line'), prompt: $('.ln-prompt'), ptext: $('.ln-ptext'), pkey: $('.ln-prompt .ln-key'), hit: $('.ln-hit'), fade: $('.ln-fade'), end: $('.ln-end'), title: $('.ln-end h1'), sub: $('.ln-sub'), akey: $('.ln-again .ln-key'), atext: $('.ln-atext') };
  const last = {};
  const set = (k, v, fn) => { if (last[k] === v) return; last[k] = v; fn(v); };
  let hitTimer = 0;
  const hud = {
    root,
    count(n, total) { set('count', n + '/' + total, () => { el.n.textContent = `${n} / ${total}`; }); },
    hand(level) { set('hand', level, () => el.hand.forEach((h, i) => h.classList.toggle('off', i >= level))); },
    sun(p) {
      const q = Math.round(p * 200) / 200;
      set('sun', q, () => {
        const a = Math.PI * 0.32 * (1 - 2 * q);
        el.dot.setAttribute('cx', (60 + Math.cos(a) * 52).toFixed(1));
        el.dot.setAttribute('cy', (52 - Math.sin(a) * 52).toFixed(1));
        const c = q < 0.5 ? '#ffc860' : q < 0.8 ? '#ff7a3c' : '#8a6aa0';
        el.dot.setAttribute('fill', c);
      });
    },
    line(text, visible) {
      set('lineText', text, () => { el.line.textContent = text; });
      set('lineOn', visible, () => { el.line.style.opacity = visible ? 1 : 0; });
    },
    prompt(key, text, s) {
      if (!s) { set('pOn', false, () => { el.prompt.style.display = 'none'; }); return; }
      set('pOn', true, () => { el.prompt.style.display = 'block'; });
      set('pKey', key, () => { el.pkey.textContent = key; });
      set('pText', text, () => { el.ptext.textContent = text; });
      el.prompt.style.transform = `translate(${s.x.toFixed(0)}px, ${s.y.toFixed(0)}px) translate(-50%, -100%)`;
    },
    hit() { el.hit.style.transition = 'none'; el.hit.style.opacity = 1; hitTimer = 0.12; },
    fade(v) { set('fade', Math.round(v * 100) / 100, (x) => { el.fade.style.opacity = x; }); },
    end(title, sub, key, again) {
      el.title.textContent = title; el.sub.textContent = sub; el.akey.textContent = key; el.atext.textContent = again;
      el.end.style.display = 'flex';
    },
    hideEnd() { el.end.style.display = 'none'; },
    frame(dt) {
      if (hitTimer > 0) { hitTimer -= dt; if (hitTimer <= 0) { el.hit.style.transition = 'opacity .6s'; el.hit.style.opacity = 0; } }
    },
  };
  return hud;
}
