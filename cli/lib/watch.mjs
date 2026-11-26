import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WATCH_FILE = path.join(ROOT, 'out', 'watch.json');

export function createWatch(url) {
  const watchClients = new Set(), sessions = new Map();
  const sse = (res) => { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' }); res.write('retry: 1000\n\n'); };
  const emit = (set, ev, data) => { const msg = `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of set) r.write(msg); };
  const list = () => [...sessions.entries()].sort((a, b) => b[1].started - a[1].started).map(([id, s]) => ({ id, label: s.label, size: s.size, ts: s.ts, frame: !!s.frame, link: s.link || null, started: s.started, ended: s.ended || null }));
  const prune = () => {
    const ended = [...sessions.entries()].filter(([, s]) => s.ended).sort((a, b) => b[1].started - a[1].started);
    const room = Math.max(0, 4 - (sessions.size - ended.length));
    for (const [id] of ended.slice(room)) sessions.delete(id);
  };
  const end = (id) => { const s = sessions.get(id); if (!s || s.ended) return; s.ended = Date.now(); prune(); emit(watchClients, 'sessions', list()); };
  const tick = setInterval(() => {
    for (const [id, s] of sessions) if (!s.ended && Date.now() - s.seen > 5000) end(id);
    for (const r of watchClients) r.write(': ping\n\n');
  }, 2000);
  tick.unref();
  try { fs.mkdirSync(path.dirname(WATCH_FILE), { recursive: true }); fs.writeFileSync(WATCH_FILE, JSON.stringify({ url, pid: process.pid })); } catch {}
  const cleanup = () => { try { if (JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8')).pid === process.pid) fs.rmSync(WATCH_FILE); } catch {} };
  process.on('exit', cleanup);
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => process.exit(0));

  const body = (req, max) => new Promise((resolve, reject) => {
    const parts = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > max) req.destroy(); else parts.push(d); });
    req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject);
  });

  return {
    route(req, res, p) {
      if (p === '/watch') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(WATCH_PAGE); return true; }
      if (p === '/__watch/events') {
        sse(res); watchClients.add(res); req.on('close', () => watchClients.delete(res));
        res.write(`event: sessions\ndata: ${JSON.stringify(list())}\n\n`);
        return true;
      }
      if (p === '/__watch/viewers') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ viewers: watchClients.size })); return true; }
      if (p === '/__watch/hello' && req.method === 'POST') {
        body(req, 1e4).then((b) => {
          const j = JSON.parse(b.toString() || '{}'), s = sessions.get(j.id);
          if (j.bye) end(j.id);
          else if (!s?.ended) {
            const isNew = !s || s.label !== j.label || s.link !== j.link;
            sessions.set(j.id, { ...(s || { started: Date.now() }), label: String(j.label || ''), size: j.size, link: typeof j.link === 'string' && j.link.startsWith('/') ? j.link : null, seen: Date.now() });
            if (!s) prune();
            if (isNew) emit(watchClients, 'sessions', list());
          }
          res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ viewers: watchClients.size }));
        }).catch(() => { res.writeHead(400); res.end(); });
        return true;
      }
      const m = p.match(/^\/__watch\/frame\/([\w-]+)$/);
      if (m && req.method === 'POST') {
        body(req, 4e6).then((b) => {
          const s = sessions.get(m[1]);
          if (s && !s.ended) { s.frame = b; s.ts = Date.now(); s.seen = Date.now(); emit(watchClients, 'frame', { id: m[1], ts: s.ts }); }
          res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ viewers: watchClients.size }));
        }).catch(() => { res.writeHead(400); res.end(); });
        return true;
      }
      if (m && req.method === 'GET') {
        const s = sessions.get(m[1]);
        if (!s?.frame) { res.writeHead(404); res.end(); return true; }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' }); res.end(s.frame);
        return true;
      }
      return false;
    },
  };
}

export async function watchViewers() {
  if (process.env.MOTOR_WATCH === '0') return 0;
  let base = process.env.MOTOR_WATCH;
  if (!base) try { base = JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8')).url; } catch { return 0; }
  try { return (await (await fetch(base + '/__watch/viewers', { signal: AbortSignal.timeout(800) })).json()).viewers || 0; } catch { return 0; }
}

export function publishWatch(page, label) {
  const id = process.pid.toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  let base = null, streaming = false, stopped = false, last = 0, inflight = false, size = null;
  const target = () => {
    if (process.env.MOTOR_WATCH === '0') return null;
    if (process.env.MOTOR_WATCH) return process.env.MOTOR_WATCH;
    try { return JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8')).url; } catch { return null; }
  };
  const setStreaming = async (on) => {
    if (on === streaming || stopped) return;
    streaming = on;
    try { await page.send(on ? 'Page.startScreencast' : 'Page.stopScreencast', on ? { format: 'jpeg', quality: 55, maxWidth: 640, maxHeight: 400, everyNthFrame: 2 } : {}); } catch { streaming = false; }
  };
  let pageUrl = null;
  page.onEvent('Page.frameNavigated', (f) => { if (!f.frame.parentId) pageUrl = f.frame.url; });
  const link = async () => {
    let u;
    try { u = new URL(pageUrl); } catch { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    try {
      const v = await Promise.race([page.evaluate('(() => { const E = window.engine; const c = E?.getCamera?.(); return c ? { c, t: E.engine?.env?.time } : null; })()'), new Promise((r) => setTimeout(r, 500, null))]);
      if (v?.c) { u.searchParams.set('cam', [...v.c.position, v.c.yaw, v.c.pitch].join(',')); u.searchParams.delete('look'); }
      if (typeof v?.t === 'number') u.searchParams.set('time', +v.t.toFixed(2));
    } catch {}
    return u.pathname + u.search;
  };
  page.onEvent('Page.screencastFrame', (f) => {
    page.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    const now = Date.now();
    if (!base || inflight || now - last < 250) return;
    last = now; inflight = true; size = [f.metadata.deviceWidth, f.metadata.deviceHeight];
    fetch(`${base}/__watch/frame/${id}`, { method: 'POST', body: Buffer.from(f.data, 'base64') })
      .then((r) => r.json()).then((j) => { if (!j.viewers) setStreaming(false); }).catch(() => {}).finally(() => { inflight = false; });
  });
  const hello = async () => {
    base = target();
    if (!base) return setStreaming(false);
    try {
      const r = await fetch(base + '/__watch/hello', { method: 'POST', body: JSON.stringify({ id, label: api.label, size, link: streaming ? await link() : null }), signal: AbortSignal.timeout(1000) });
      await setStreaming((await r.json()).viewers > 0);
    } catch { await setStreaming(false); }
  };
  const t = setInterval(hello, 1500); t.unref();
  const api = {
    label,
    stop() {
      stopped = true; clearInterval(t);
      if (!base) return Promise.resolve();
      return fetch(base + '/__watch/hello', { method: 'POST', body: JSON.stringify({ id, bye: true }), signal: AbortSignal.timeout(500) }).catch(() => {});
    },
  };
  hello();
  return api;
}

const WATCH_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Motor 3D watch</title><style>
body{margin:0;background:#0b0f12;color:#cdd6dc;font:13px system-ui,sans-serif}
header{padding:10px 16px;color:#7f8c95}
#grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,520px),1fr));gap:12px;padding:0 16px 16px}
.card{background:#121920;border-radius:8px;overflow:hidden}
.card img{display:block;width:100%;aspect-ratio:16/9;object-fit:contain;background:#000}
.cap{padding:6px 10px;font-family:ui-monospace,monospace;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.age{float:right;color:#6b7780;margin-left:8px}
.open{float:right;margin-left:10px;color:#7fc4e8;text-decoration:none}.open:hover{text-decoration:underline}
.ended img{filter:saturate(.5) brightness(.8)}.ended .cap{color:#8a959d}
#empty{padding:40px 16px;color:#6b7780}
</style></head><body><header>Motor 3D: headless pages the CLI drives, live and read-only</header>
<div id="grid"></div><div id="empty">No agent page is open right now.</div>
<script>
const grid = document.getElementById('grid'), empty = document.getElementById('empty'), cards = new Map();
const es = new EventSource('/__watch/events');
es.addEventListener('sessions', (e) => {
  const list = JSON.parse(e.data), ids = new Set(list.map((s) => s.id));
  for (const [id, c] of cards) if (!ids.has(id)) { c.el.remove(); cards.delete(id); }
  for (const s of list) {
    let c = cards.get(s.id);
    if (!c) { const el = document.createElement('div'); el.className = 'card'; el.innerHTML = '<img alt=""><div class="cap"><span class="age"></span><a class="open" target="_blank" rel="noopener">abrir</a><span class="label"></span></div>'; grid.appendChild(el); c = { el, img: el.querySelector('img'), label: el.querySelector('.label'), age: el.querySelector('.age'), open: el.querySelector('.open'), ts: 0 }; cards.set(s.id, c); }
    c.label.textContent = s.label; c.label.title = s.label; c.ended = s.ended; c.open.style.display = s.link ? '' : 'none'; if (s.link) c.open.href = s.link; c.el.classList.toggle('ended', !!s.ended);
    if (s.frame && !c.ts) { c.ts = s.ts; c.img.src = '/__watch/frame/' + s.id + '?t=' + s.ts; }
    grid.appendChild(c.el);
  }
  empty.style.display = cards.size ? 'none' : '';
});
es.addEventListener('frame', (e) => {
  const f = JSON.parse(e.data), c = cards.get(f.id);
  if (c) { c.ts = f.ts; c.img.src = '/__watch/frame/' + f.id + '?t=' + f.ts; }
});
const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min'; };
const tick = () => { for (const c of cards.values()) c.age.textContent = c.ended ? 'terminado há ' + ago(c.ended) + (c.ts ? '' : ', sem imagem') : c.ts ? 'ao vivo, ' + ago(c.ts) : 'aguardando imagem'; };
tick(); setInterval(tick, 500);
</script></body></html>`;
