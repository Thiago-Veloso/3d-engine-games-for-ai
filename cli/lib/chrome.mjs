import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishWatch } from './watch.mjs';

const CANDIDATES = [
  process.env.MOTOR_CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].filter(Boolean);

export function findChrome() {
  const found = CANDIDATES.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome not found. Set MOTOR_CHROME to the Chrome executable.');
  return found;
}

export async function launch({ width = 1280, height = 720, dpr = 1, headless = true } = {}) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'motor-chrome-'));
  const args = [
    headless ? '--headless=new' : '', '--remote-debugging-port=0', `--user-data-dir=${userDir}`,
    `--window-size=${width},${height}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--enable-precise-memory-info', 'about:blank',
  ].filter(Boolean);
  const proc = spawn(findChrome(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('Chrome did not start')), 20000);
    proc.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
    proc.on('exit', () => reject(new Error('Chrome exited early')));
  });
  const browser = await connect(wsUrl);
  const { targetInfos } = await browser.send('Target.getTargets');
  const target = targetInfos.find((t) => t.type === 'page');
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  const send = (method, params = {}) => browser.send(method, params, sessionId);
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  const logs = [];
  browser.on('Runtime.consoleAPICalled', (p) => logs.push(`[${p.type}] ` + p.args.map((a) => a.value ?? a.description ?? '').join(' ')));
  browser.on('Runtime.exceptionThrown', (p) => logs.push('[exception] ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text)));

  async function evaluate(expression, { timeout = 120000 } = {}) {
    const r = await withTimeout(send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }), timeout, 'evaluate timed out');
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async function navigate(url) {
    const loaded = browser.once('Page.loadEventFired');
    await send('Page.navigate', { url });
    await withTimeout(loaded, 60000, 'page load timed out');
  }
  async function close() {
    await watch?.stop();
    try { await withTimeout(browser.send('Browser.close'), 1500, 'close'); } catch {}
    browser.close();
    try { proc.kill('SIGKILL'); } catch {}
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch {}
  }
  async function resize(w, h, scale = 1) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: false }); }
  async function reload() {
    const loaded = browser.once('Page.loadEventFired');
    await send('Page.reload', {});
    await withTimeout(loaded, 60000, 'page reload timed out');
  }
  const page = { send, evaluate, navigate, reload, resize, close, logs, process: proc, onEvent: (m, fn) => browser.on(m, fn) };
  const watch = publishWatch(page, 'motor ' + process.argv.slice(2).join(' '));
  page.watch = watch;
  return page;
}

function withTimeout(p, ms, msg) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP connection failed')); });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) {
      (listeners.get(msg.method) || []).slice().forEach((fn) => fn(msg.params));
    }
  };
  return {
    send(method, params = {}, sessionId) {
      const mid = ++id;
      ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
      return new Promise((resolve, reject) => pending.set(mid, { resolve, reject }));
    },
    on(method, fn) { listeners.set(method, [...(listeners.get(method) || []), fn]); },
    once(method) {
      return new Promise((resolve) => {
        const fn = (p) => { listeners.set(method, listeners.get(method).filter((f) => f !== fn)); resolve(p); };
        this.on(method, fn);
      });
    },
    close() { try { ws.close(); } catch {} },
  };
}
