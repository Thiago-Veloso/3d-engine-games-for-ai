#!/usr/bin/env node
// motor: command line for the engine. Zero dependencies (Node 22+ and a Chrome install).
// Run `node cli/motor.mjs help` for the command list.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './lib/server.mjs';
import { launch } from './lib/chrome.mjs';
import { contextHook } from './lib/context-hook.mjs';
import { newTask } from './lib/tasks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);

const HELP = `motor <command> [options]

  serve [--port 8080] [--public <game>]    Serve the engine at http://localhost:<port> (open /?game=<name>).
                                           --public: only the files needed to play that game (for sharing)
  doctor                                   Check that headless Chrome can render with WebGPU
  shot --game <g> [--out f.png]            Render a screenshot of a game
       [--cam x,y,z] [--look x,y,z]        Camera position and target (or --cam x,y,z,yaw,pitch)
       [--time 17.5] [--q low|medium|high|ultra] [--size 1280x720] [--env '{json}']
  view --game <g> --asset <name>           Contact sheet of one asset (4 views + triangle count)
       [--params '{json}'] [--out f.png]
  stats --game <g> [--cam ...] [--seconds 3] Performance numbers as JSON
  eval --game <g> "<js>"                   Evaluate JS in the running page (window.engine is the debug API)
  task new --game <g> "<title>"            Create a task folder from the template
  context-hook                             Claude Code hook: reports context usage to the Director

Images go to out/ by default. Every render command prints a JSON summary.`;

const commands = {
  help: async () => console.log(HELP),
  serve: async () => {
    const publicGame = typeof args.public === 'string' ? args.public : null;
    const { url } = await startServer(ROOT, Number(args.port || 8080), { quiet: !args.verbose, publicGame });
    if (publicGame) console.log(`Public mode: only the files needed to play "${publicGame}" at ${url.replace('127.0.0.1', 'localhost')}/?game=${publicGame}`);
    else console.log(`Engine served at ${url.replace('127.0.0.1', 'localhost')}  (games: ${listGames().join(', ')})`);
  },
  doctor: async () => withPage('/cli/probe.html', {}, async (page) => {
    for (let i = 0; i < 100 && !(await page.evaluate('window.probe?.done')); i++) await sleep(100);
    const r = await page.evaluate('({ ok: window.probe.ok, adapter: window.probe.adapter, error: window.probe.error })');
    console.log(JSON.stringify(r, null, 2));
    if (!r.ok) process.exitCode = 1;
  }),
  shot: async () => {
    const game = need('game');
    const out = outPath(args.out, `${game}-shot.png`);
    await withPage(gameUrl(game), sizeOf(), async (page) => {
      const info = await readyPage(page);
      if (args.env) await page.evaluate(`window.engine.setEnv(${args.env})`);
      await page.evaluate('window.engine.idle(6)');
      const png = await page.evaluate('window.engine.screenshot()');
      fs.writeFileSync(out, Buffer.from(png.split(',')[1], 'base64'));
      console.log(JSON.stringify({ image: path.relative(process.cwd(), out), ...summary(await page.evaluate('window.engine.info()')), loadInfo: info.loadMs + ' ms' }, null, 2));
    });
  },
  view: async () => {
    const game = need('game'), asset = need('asset');
    const out = outPath(args.out, `${game}-${asset}.png`);
    const q = new URLSearchParams({ game, asset, params: args.params || '{}', q: args.q || 'high' });
    await withPage('/view.html?' + q, { width: 1280, height: 860 }, async (page) => {
      await readyPage(page);
      const r = await page.evaluate('window.viewer.sheet()', { timeout: 180000 });
      fs.writeFileSync(out, Buffer.from(r.image.split(',')[1], 'base64'));
      console.log(JSON.stringify({ image: path.relative(process.cwd(), out), ...r.info }, null, 2));
    });
  },
  stats: async () => {
    const game = need('game');
    await withPage(gameUrl(game), sizeOf(), async (page) => {
      await readyPage(page);
      await page.evaluate('window.engine.idle(10)');
      await sleep(Number(args.seconds || 3) * 1000);
      console.log(JSON.stringify(summary(await page.evaluate('window.engine.info()')), null, 2));
    });
  },
  eval: async () => {
    const game = need('game'), code = args._[0];
    if (!code) throw new Error('eval needs a JS expression');
    await withPage(gameUrl(game), sizeOf(), async (page) => {
      await readyPage(page);
      await page.evaluate('window.engine.idle(2)');
      const r = await page.evaluate(`(async () => (${code}))()`);
      console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 2));
    });
  },
  task: async () => {
    if (args._[0] !== 'new') throw new Error('usage: motor task new --game <g> "<title>"');
    const dir = newTask(ROOT, need('game'), args._.slice(1).join(' ') || args.title || 'untitled');
    console.log(JSON.stringify({ task: path.relative(process.cwd(), dir) }, null, 2));
  },
  'context-hook': async () => contextHook(),
};

function parseArgs(list) {
  const o = { _: [] };
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a.startsWith('--')) { const k = a.slice(2); const v = list[i + 1] && !list[i + 1].startsWith('--') ? list[++i] : true; o[k] = v; }
    else o._.push(a);
  }
  return o;
}
function need(k) { if (!args[k] || args[k] === true) throw new Error(`missing --${k}`); return args[k]; }
function listGames() { try { return fs.readdirSync(path.join(ROOT, 'games')).filter((d) => fs.existsSync(path.join(ROOT, 'games', d, 'game.js'))); } catch { return []; } }
function outPath(p, def) { const f = path.resolve(p || path.join(ROOT, 'out', def)); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; }
function sizeOf() { const [w, h] = (args.size || '1280x720').split('x').map(Number); return { width: w, height: h }; }
function gameUrl(game) {
  const q = new URLSearchParams({ game, q: args.q || 'high', hud: '0' });
  if (args.cam) q.set('cam', args.cam);
  if (args.look) q.set('look', args.look);
  if (args.time) q.set('time', args.time);
  if (args.size) q.set('size', args.size);
  return '/?' + q;
}
function summary(i) { const { env, ...rest } = i; return { ...rest, time: env?.time }; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readyPage(page) {
  const t0 = Date.now();
  for (let i = 0; i < 1200; i++) {
    const s = await page.evaluate('({ ready: !!window.engine?.ready, error: window.engine?.error || window.viewerError || null })');
    if (s.error) throw new Error('page error: ' + s.error + '\n' + page.logs.slice(-15).join('\n'));
    if (s.ready) return { loadMs: Date.now() - t0 };
    await sleep(100);
  }
  throw new Error('page never became ready\n' + page.logs.slice(-15).join('\n'));
}
async function withPage(url, size, fn) {
  const { server, url: base } = await startServer(ROOT);
  const page = await launch(size);
  try {
    await page.navigate(base + url);
    await fn(page);
    const errors = page.logs.filter((l) => /error|exception/i.test(l));
    if (errors.length) console.error('console errors:\n' + errors.slice(0, 20).join('\n'));
  } finally {
    await page.close();
    server.closeAllConnections?.(); server.close();
  }
}

try {
  const fn = commands[cmd || 'help'];
  if (!fn) { console.error(`unknown command "${cmd}"\n`); console.log(HELP); process.exit(1); }
  await fn();
} catch (e) {
  console.error('error: ' + (e.message || e));
  process.exitCode = 1;
}
if (cmd !== 'serve') setTimeout(() => process.exit(process.exitCode || 0), 50);
