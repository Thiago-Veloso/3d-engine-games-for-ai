// Drives Safari through macOS's built-in safaridriver (W3C WebDriver over HTTP). Zero dependencies.
// One-time setup on the Mac (needs an admin): `safaridriver --enable`, and in Safari Settings > Developer turn on "Allow
// remote automation". Safari opens a visible automation window (no headless); one session at a time.
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';

const DRIVER = ['/usr/bin/safaridriver', '/System/Cryptexes/App/usr/bin/safaridriver'].find((p) => fs.existsSync(p)) || 'safaridriver';
export const SAFARI_SETUP = 'Safari automation is not enabled. Once on this Mac: run `safaridriver --enable` in Terminal (asks for an admin password), '
  + 'then turn on "Allow remote automation" in Safari Settings > Developer (if there is no Developer tab: Settings > Advanced > "Show features for web developers" first).';

/** Launches Safari under WebDriver and returns a page session { evaluate, navigate, close, logs, flushLogs }. */
export async function launchSafari({ width = 1280, height = 720 } = {}) {
  if (process.platform !== 'darwin') throw new Error('--browser safari needs macOS (safaridriver ships with Safari).');
  const port = await freePort();
  const proc = spawn(DRIVER, ['--port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d; });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; ; i++) {
      try { await req('GET', base + '/status'); break; } catch (e) {
        if (proc.exitCode !== null || i > 100) throw new Error('safaridriver did not start. ' + (stderr.trim() || e.message) + '\n' + SAFARI_SETUP);
        await sleep(100);
      }
    }
    const s = await req('POST', base + '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } });
    if (s.value?.error) throw new Error(s.value.message || s.value.error);
    const sid = s.value.sessionId, S = `${base}/session/${sid}`;
    const call = async (method, path, body) => {
      const r = await req(method, S + path, body);
      if (r.value && r.value.error) throw new Error(`${r.value.error}: ${r.value.message}`);
      return r.value;
    };
    await call('POST', '/timeouts', { script: 1800000, pageLoad: 120000 });
    await call('POST', '/window/rect', { width, height: height + 90 }).catch(() => {});
    const logs = [];
    async function evaluate(expression, { timeout = 120000 } = {}) {
      const script = `const done = arguments[arguments.length - 1];
        Promise.resolve().then(() => (0, eval)(arguments[0])).then(
          (v) => done({ ok: true, v: v === undefined ? null : v }), (e) => done({ ok: false, e: String((e && e.stack) || e) }));`;
      const r = await withTimeout(call('POST', '/execute/async', { script, args: [expression] }), timeout, 'evaluate timed out');
      if (!r.ok) throw new Error(r.e);
      return r.v;
    }
    async function flushLogs() {
      try { logs.push(...(await evaluate('(window.__motorLogs || []).splice(0)', { timeout: 10000 }))); } catch {}
      return logs;
    }
    async function navigate(url) { await call('POST', '/url', { url }); }
    async function close() {
      try { await withTimeout(call('DELETE', ''), 5000, 'close'); } catch {}
      try { proc.kill(); } catch {}
    }
    return { evaluate, navigate, close, logs, flushLogs, browser: 'safari' };
  } catch (e) {
    try { proc.kill(); } catch {}
    const msg = String(e.message || e);
    if (/remote automation|--enable|not enabled|allow/i.test(msg)) throw new Error(msg + '\n' + SAFARI_SETUP);
    throw e;
  }
}

function req(method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request(url, { method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {} }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => { try { resolve(JSON.parse(text || '{}')); } catch { reject(new Error('bad WebDriver reply: ' + text.slice(0, 200))); } });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
function freePort() {
  return new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function withTimeout(p, ms, msg) { return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]); }
