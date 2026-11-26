import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { startServer } from './server.mjs';
import { launch } from './chrome.mjs';

const LEASE_IDLE = 60000;
const VIEW_PARAMS = ['cam', 'look', 'time'];
const WATCH = ['engine', 'tools', 'games', 'lab'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const sessionDir = (root) => path.join(root, 'out', 'session');
const infoFile = (root) => path.join(sessionDir(root), 'session.json');

export async function findSession(root) {
  let info;
  try { info = JSON.parse(fs.readFileSync(infoFile(root), 'utf8')); } catch { return null; }
  try {
    const r = await fetch(`http://127.0.0.1:${info.port}/__session/status`, { signal: AbortSignal.timeout(1500) });
    if (r.ok) return { ...info, ...(await r.json()) };
  } catch {}
  return null;
}

export async function startSession(root, { port = 8130, size = '1280x720', idle = 30, game = null } = {}) {
  const live = await findSession(root);
  if (live) return { already: true, ...live };
  fs.mkdirSync(sessionDir(root), { recursive: true });
  try { fs.unlinkSync(infoFile(root)); } catch {}
  const log = fs.openSync(path.join(sessionDir(root), 'log.txt'), 'a');
  const child = spawn(process.execPath, [path.join(root, 'cli', 'motor.mjs'), 'session', 'serve', '--port', String(port), '--size', size, '--idle', String(idle), ...(game ? ['--game', game] : [])],
    { detached: true, stdio: ['ignore', log, log], cwd: root });
  child.unref();
  for (let i = 0; i < 300; i++) {
    await sleep(100);
    const s = await findSession(root);
    if (s) return s;
  }
  throw new Error('the session did not start; see ' + path.join(sessionDir(root), 'log.txt'));
}

export async function stopSession(root) {
  const s = await findSession(root);
  if (!s) return null;
  try { await fetch(`http://127.0.0.1:${s.port}/__session/stop`, { method: 'POST' }); } catch {}
  for (let i = 0; i < 50 && (await findSession(root)); i++) await sleep(100);
  return s;
}

export async function telemetry(root, { since = 120 } = {}) {
  const s = await findSession(root);
  if (!s) return null;
  return (await fetch(`http://127.0.0.1:${s.port}/__session/telemetry?since=${since}`)).json();
}

function request(port, p, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { t += d; });
      res.on('end', () => { try { resolve(JSON.parse(t)); } catch { reject(new Error(`session ${p}: bad reply (${res.statusCode}) ${t.slice(0, 200)}`)); } });
      res.on('error', reject);
    });
    req.on('error', (err) => reject(new Error(`session ${p}: ${err.code || err.message}`)));
    req.end(body);
  });
}

export function remotePage(s, size) {
  const base = `http://127.0.0.1:${s.port}`, logs = [];
  let token = null, since = 0;
  const post = async (p, b) => {
    const j = await request(s.port, p, JSON.stringify(b));
    if (j.error) throw new Error(j.error);
    return j;
  };
  return {
    remote: true, logs, base, mutates: false, navigation: null,
    async navigate(url) { const r = await post('/__session/navigate', { url, size }); token = r.token; since = r.logStart; this.navigation = r; return r; },
    async evaluate(expression, { timeout = 120000 } = {}) { return (await post('/__session/evaluate', { expression, timeout, token, mutates: this.mutates })).value; },
    async flushLogs() { const r = await request(s.port, '/__session/logs?since=' + since); logs.push(...r.logs); since = r.next; },
    async close() { if (token) await post('/__session/release', { token }).catch(() => {}); token = null; },
  };
}

export async function serveSession(root, { port = 8130, size = '1280x720', idle = 30, game = null } = {}) {
  const [w0, h0] = size.split('x').map(Number);
  let page = null, routesReady = null;
  const pending = startServer(root, port, { routes: (...a) => (routesReady ? routesReady(...a) : false), revalidate: true });
  const { server } = await pending;
  server.requestTimeout = 0;
  page = await launch({ width: w0, height: h0 });
  const changed = new Set(), reports = [], clients = new Map();
  let current = null, dirty = false, lastUse = Date.now(), lease = null, waiters = [], logBase = 0, curSize = [w0, h0];
  const telemetryFile = path.join(sessionDir(root), 'telemetry.jsonl');
  const watchers = [];
  for (const d of WATCH) {
    try { watchers.push(fs.watch(path.join(root, d), { recursive: true }, (ev, f) => { if (f && !/(^|\/)(tasks|memory|deliverables)\//.test(f) && /\.(m?js|json|html|wgsl|png|jpe?g|webp|glb|gltf|bin|ktx2|wav|hdr)$/.test(f)) changed.add(d + '/' + f.split(path.sep).join('/')); })); } catch {}
  }
  try { watchers.push(fs.watch(root, (ev, f) => { if (f === 'index.html' || f === 'view.html') changed.add(f); })); } catch {}

  const acquire = async () => {
    while (lease && (lease.busy > 0 || Date.now() - lease.at < LEASE_IDLE)) await Promise.race([new Promise((r) => waiters.push(r)), sleep(1000)]);
    lease = { token: Math.random().toString(36).slice(2), at: Date.now(), busy: 1 };
    return lease.token;
  };
  const done = (token) => { if (lease && lease.token === token) { lease.busy = Math.max(0, lease.busy - 1); lease.at = Date.now(); } };
  const release = (token) => { if (lease && lease.token === token) { lease = null; const w = waiters; waiters = []; w.forEach((r) => r()); } };
  const logsSince = (n) => { const from = Math.max(0, n - logBase); return { logs: page.logs.slice(from), next: logBase + page.logs.length }; };
  const trimLogs = () => { if (page.logs.length > 20000) { page.logs.splice(0, 10000); logBase += 10000; } };
  const split = (url) => {
    const u = new URL(url, 'http://x'), view = {};
    for (const k of VIEW_PARAMS) if (u.searchParams.has(k)) { view[k] = u.searchParams.get(k); u.searchParams.delete(k); }
    if (u.pathname !== '/' && u.pathname !== '/index.html') return { load: url, view: null };
    return { load: u.pathname + '?' + u.searchParams.toString(), view };
  };
  const ready = async () => {
    for (let i = 0; i < 1800; i++) {
      const s = await page.evaluate('({ ready: !!window.engine?.ready, error: window.engine?.error || window.viewerError || null })').catch(() => ({}));
      if (s.ready || s.error) return s;
      await sleep(100);
    }
    return { error: 'page never became ready' };
  };

  async function navigate({ url, size: want }) {
    const token = await acquire(), logStart = logBase + page.logs.length;
    try { return await openPage(token, logStart, url, want); } finally { done(token); }
  }
  async function openPage(token, logStart, url, want) {
    if (want && (want.width !== curSize[0] || want.height !== curSize[1] || (want.dpr || 1) !== (curSize[2] || 1))) { await page.resize(want.width, want.height, want.dpr || 1); curSize = [want.width, want.height, want.dpr || 1]; }
    if (!url) return { token, logStart, reused: true, reason: 'attached to the current page', url: current?.url || null };
    const { load, view } = split(url);
    let reason = null;
    if (!current || current.load !== load) reason = current ? 'other page' : 'first load';
    else if (changed.size) reason = 'changed: ' + [...changed].slice(0, 8).join(', ') + (changed.size > 8 ? ` and ${changed.size - 8} more` : '');
    else if (dirty) reason = 'an earlier command changed the page state';
    const files = [...changed];
    if (reason) {
      changed.clear(); dirty = false;
      const t0 = Date.now();
      await page.navigate(`http://127.0.0.1:${port}${load}`);
      const s = await ready();
      current = { load, url, at: Date.now(), loadMs: Date.now() - t0, error: s.error || null };
      if (!s.error && view) await page.evaluate(`(() => { const E = window.engine, e = E.engine; window.__session0 = { cam: E.getCamera(), time: e.env.time, mode: e.player.mode }; return true; })()`).catch(() => {});
    }
    if (view && !current.error) {
      await page.evaluate(`(() => { const E = window.engine, e = E.engine, p = new URLSearchParams(${JSON.stringify(new URLSearchParams(view).toString())}), s = window.__session0;
        if (s && !p.get('cam')) E.setCamera({ position: s.cam.position, yaw: s.cam.yaw, pitch: s.cam.pitch, mode: s.mode });
        if (s && !p.get('time')) e.env.time = s.time;
        e.applyUrl(p); return true; })()`).catch(() => {});
      current.url = url;
    }
    return { token, logStart, reused: !reason, reason: reason || 'nothing changed', files: reason ? files.slice(0, 20) : [], loadMs: reason ? current.loadMs : 0 };
  }

  async function evaluate({ expression, timeout = 120000, token, mutates }) {
    let own = null;
    if (!lease || lease.token !== token) own = await acquire(); else lease.busy++;
    try {
      let value;
      try { value = await page.evaluate(expression, { timeout }); } catch (err) { dirty = true; throw err; }
      if (mutates) dirty = true;
      trimLogs();
      return { value };
    } finally { if (own) release(own); else done(token); }
  }

  const body = (req) => new Promise((res) => { let b = ''; req.on('data', (d) => { b += d; if (b.length > 4e6) req.destroy(); }); req.on('end', () => { try { res(b ? JSON.parse(b) : {}); } catch { res({}); } }); });
  const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };

  const routes = (req, res, p) => {
    if (p === '/__telemetry' && req.method === 'POST') {
      body(req).then((r) => {
        if (r && r.id) {
          const rec = { ...r, received: Date.now() };
          reports.push(rec); if (reports.length > 3000) reports.splice(0, 1000);
          clients.set(r.id, { id: r.id, game: r.game, userAgent: r.userAgent, last: rec.received });
          try { fs.appendFileSync(telemetryFile, JSON.stringify(rec) + '\n'); } catch {}
        }
        send(res, 200, { ok: true });
      });
      return true;
    }
    if (!p.startsWith('/__session/')) return false;
    lastUse = Date.now();
    const cmd = p.slice('/__session/'.length);
    (async () => {
      try {
        if (cmd === 'status') return send(res, 200, { pid: process.pid, port, page: current?.url || null, loadedAt: current?.at || null, changed: [...changed].slice(0, 20), dirty, busy: !!lease, size: curSize, telemetryClients: [...clients.values()] });
        if (cmd === 'navigate') return send(res, 200, await navigate(await body(req)));
        if (cmd === 'evaluate') return send(res, 200, await evaluate(await body(req)));
        if (cmd === 'release') { release((await body(req)).token); return send(res, 200, { ok: true }); }
        if (cmd === 'logs') return send(res, 200, logsSince(Number(new URL(req.url, 'http://x').searchParams.get('since') || 0)));
        if (cmd === 'telemetry') {
          const since = Number(new URL(req.url, 'http://x').searchParams.get('since') || 120) * 1000, now = Date.now();
          return send(res, 200, { clients: [...clients.values()], reports: reports.filter((r) => now - r.received <= since) });
        }
        if (cmd === 'stop') { send(res, 200, { ok: true }); setTimeout(shutdown, 50); return; }
        send(res, 404, { error: 'unknown session command ' + cmd });
      } catch (err) { send(res, 200, { error: String(err.message || err) }); }
    })();
    return true;
  };

  routesReady = routes;
  fs.writeFileSync(infoFile(root), JSON.stringify({ pid: process.pid, port, url: `http://localhost:${port}`, started: new Date().toISOString(), size: curSize, idleMinutes: idle }, null, 2));
  console.log(`session on http://localhost:${port} (pid ${process.pid})`);
  if (game) await navigate({ url: `/?game=${game}&q=high&hud=0&timing=1` }).then((r) => release(r.token)).catch((err) => console.log('first load failed: ' + err.message));

  let stopping = false;
  async function shutdown() {
    if (stopping) return; stopping = true;
    for (const w of watchers) try { w.close(); } catch {}
    try { fs.unlinkSync(infoFile(root)); } catch {}
    await page.close();
    server.closeAllConnections?.(); server.close();
    process.exit(0);
  }
  setInterval(() => { if (!lease && Date.now() - lastUse > idle * 60000) shutdown(); }, 30000);
  page.process?.on('exit', () => { if (!stopping) { console.log('Chrome exited; stopping the session'); shutdown(); } });
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
  process.on('exit', () => { try { page.process?.kill('SIGKILL'); } catch {} });
}
