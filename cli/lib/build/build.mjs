import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { startServer } from '../server.mjs';
import { launch } from '../chrome.mjs';
import { Bundler, RUNTIME } from './bundle.mjs';
import { encodePack, decodePack } from '../../../engine/assets/pack.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
const STRIP = ['/engine/debug/record.js', '/engine/debug/telemetry.js', '/engine/debug/bench.js', '/engine/debug/freefly.js'];
const ALIAS = { '/engine/debug/hud.js': '/engine/ship/hud.js', '/engine/debug/api.js': '/engine/ship/api.js', '/engine/core/ship.js': '/engine/ship/flag.js' };
const NODE_ONLY = /^\/cli\//;
const DEV_DIRS = new Set(['tasks', 'memory', 'roles', 'reviews', 'deliverables', 'design', 'animcheck']);
const DEV_FILES = /(^|\/)(animcheck\.js|ship\.html|ship\.json|[^/]*\.md)$/;

function shipRules(gameDir) {
  const file = path.join(gameDir, 'ship.json');
  const cfg = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const glob = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*').replace(/\?/g, '[^/]') + (g.endsWith('/') ? '' : '$'));
  const any = (list) => { const res = (list || []).map(glob); return (f) => res.some((r) => r.test(f)); };
  return { include: any(cfg.include), exclude: any(cfg.exclude) };
}
const TEXT = new Set(['.js', '.html', '.json', '.css', '.svg', '.wgsl', '.gltf']);
const COMPRESS = new Set([...TEXT, '.bin', '.glb', '.wav', '.ktx2', '.hdr']);

export async function record(root, game, { quality = 'medium', seconds = 4, script = '', log = () => {}, width = 1280, height = 720 } = {}) {
  const requested = new Set(), items = [];
  const routes = (req, res, p) => {
    if (req.method !== 'POST' || p !== '/__record') return false;
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', () => { items.push(Buffer.concat(chunks)); res.writeHead(200); res.end('ok'); });
    return true;
  };
  const { server, url } = await startServer(root, 0, { routes, onRequest: (p) => requested.add(p) });
  const page = await launch({ width, height });
  const t0 = Date.now();
  let stats;
  try {
    await page.navigate(`${url}/?${new URLSearchParams({ game, q: quality, hud: '0', record: '1', mute: '1' })}`);
    for (let i = 0; ; i++) {
      const s = await page.evaluate('({ ready: !!window.engine?.ready, error: window.engine?.error || null })');
      if (s.error) throw new Error('the game failed while recording: ' + s.error);
      if (s.ready) break;
      if (i > 3000) throw new Error('the game never became ready');
      await sleep(100);
    }
    log(`recording: ready after ${Date.now() - t0} ms`);
    const atReady = await page.evaluate('({ async: window.engine.engine.renderer.compiles?.async || 0, sync: window.engine.engine.renderer.compiles?.sync || 0 })');
    await page.evaluate('window.engine.idle(8, 600000)', { timeout: 660000 });
    if (script) await page.evaluate(`(async () => { const engine = window.engine.engine, scene = engine.scene; ${script} })()`, { timeout: 660000 });
    await sleep(seconds * 1000);
    await page.evaluate('window.engine.idle(8, 600000)', { timeout: 660000 });
    stats = await page.evaluate(`(async () => {
      const e = window.engine.engine, r = await e.recorder.flush(), C = e.renderer.compiles || {};
      return { recorder: r, compiles: { behindLoading: ${atReady.async + atReady.sync}, asyncAfterReady: (C.async || 0) - ${atReady.async}, syncAfterReady: C.syncAfterReady || 0, lastSync: C.lastSync || [] },
        materials: e.assets.materials.size, assets: e.assets.info.length, errors: window.engine.issues().errors };
    })()`);
  } finally {
    await page.close();
    server.closeAllConnections?.(); server.close();
  }
  const logs = page.logs.filter((l) => /^\[(error|exception)\]/.test(l));
  const decoded = items.map((b) => decodePack(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)));
  return { requested: [...requested], items: decoded, stats, logs, ms: Date.now() - t0 };
}

export function decide(all, { bandwidth = 10 } = {}) {
  const rate = bandwidth * 125, kept = [], runtime = [];
  const q5 = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_LGWIN]: 24 } };
  for (const it of all) {
    if (it.kind === 'runtime' || it.kind === 'px') { kept.push(it); continue; }
    const ms = it.kind === 'lod' ? it.value?.ms : it.meta?.ms;
    it.bytes = zlib.brotliCompressSync(encodePack(it.value), q5).length;
    const download = it.bytes / rate;
    if (!bandwidth || ms === undefined || ms >= download) { kept.push(it); continue; }
    runtime.push({ kind: 'runtime', key: (it.kind === 'data' ? 'data:' : it.kind === 'asset' ? '' : it.kind + ':') + it.key, phase: it.phase, meta: {},
      value: { name: it.meta?.name || it.key.split('|')[0], ms: Math.round(ms), reason: `cheaper to compute (${Math.round(ms)} ms) than to download (${Math.round(it.bytes / 1024)} KB, ${Math.round(download)} ms at ${bandwidth} Mbit/s)` } });
  }
  const noArrays = (k, v) => (ArrayBuffer.isView(v) ? 0 : v);
  const assetText = kept.filter((x) => x.kind === 'asset' || x.kind === 'data')
    .map((x) => JSON.stringify(x.kind === 'asset' ? x.value.parts.map((p) => p.material) : x.value, noArrays)).join('\n');
  return [...kept.filter((x) => x.kind !== 'px' || assetText.includes(JSON.stringify(x.key))), ...runtime];
}

function walkFiles(dir, base = '') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith('.')) return [];
    if (e.isDirectory()) return DEV_DIRS.has(e.name) ? [] : walkFiles(path.join(dir, e.name), base + e.name + '/');
    return [base + e.name];
  });
}

function writeHashed(out, rel, data, written) {
  const ext = path.extname(rel), name = rel.slice(0, rel.length - ext.length) + '.' + hash(data) + ext;
  fs.mkdirSync(path.dirname(path.join(out, name)), { recursive: true });
  fs.writeFileSync(path.join(out, name), data);
  written.push(name);
  return name;
}

function compressAll(out, files) {
  const sizes = {};
  for (const f of files) {
    const ext = path.extname(f), file = path.join(out, f), data = fs.readFileSync(file);
    const s = sizes[f] = { raw: data.length, gzip: data.length, brotli: data.length };
    if (!COMPRESS.has(ext) || data.length < 512) continue;
    const big = data.length > 8 << 20;
    const br = zlib.brotliCompressSync(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: TEXT.has(ext) ? 11 : big ? 7 : 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 24, ...(TEXT.has(ext) ? { [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT } : {}) } });
    const gz = zlib.gzipSync(data, { level: 9 });
    if (br.length < data.length * 0.95) { fs.writeFileSync(file + '.br', br); s.brotli = br.length; }
    if (gz.length < data.length * 0.95) { fs.writeFileSync(file + '.gz', gz); s.gzip = gz.length; }
  }
  return sizes;
}

function bundle(b, { entries, extra = [], numbering, urlFor, prelude = '', tail = '', used = [] }) {
  const ids = b.graph([...entries, ...extra]);
  b.shake(ids, [...entries, ...extra, ...used]);
  const per = {};
  const code = ids.map((id) => { const c = b.emit([id], { ids: numbering, urlFor }); per[id] = c.length; return c; }).join('\n');
  return { ids, code: prelude + code + '\n' + tail, per };
}

export async function buildGame(root, game, opts = {}) {
  const { quality = 'medium', out = path.join(root, 'out', 'build', game, 'site'), log = () => {}, bake = true, seconds = 4, script = '', bandwidth = 10 } = opts;
  const t0 = Date.now();
  const gameDir = path.join(root, 'games', game);
  if (!fs.existsSync(path.join(gameDir, 'game.js'))) throw new Error(`games/${game}/game.js not found`);
  log(`recording ${game} at ${quality} in headless Chrome`);
  const rec = await record(root, game, { quality, seconds, script, log });
  if (rec.stats.errors?.length) log('engine errors while recording:\n' + rec.stats.errors.slice(0, 10).join('\n'));
  const C = rec.stats.compiles;
  if (C.asyncAfterReady || C.syncAfterReady) log(`${C.asyncAfterReady + C.syncAfterReady} pipelines compiled after the first frame while recording (${C.syncAfterReady} blocking): their materials appear after loading; see report.pipelines`);
  log(`recorded ${rec.items.length} items in ${rec.ms} ms; ${rec.requested.length} files requested`);

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const written = [];
  const gamePrefix = `/games/${game}/`;
  const rules = shipRules(gameDir);
  const gameFiles = walkFiles(gameDir).filter((f) => rules.include(f) || (!DEV_FILES.test(f) && !rules.exclude(f))).map((f) => gamePrefix + f);
  const requested = new Set(rec.requested);
  const items = bake ? decide(rec.items, { bandwidth }) : [];
  const byKind = (k) => items.filter((x) => x.kind === k);
  const runtimeNames = new Set(byKind('runtime').map((x) => x.key.split('|')[0]));
  const bakedNames = new Set(byKind('asset').filter((x) => !x.key.startsWith('fn:')).map((x) => x.key.split('|')[0]).filter((n) => !runtimeNames.has(n)));
  const assetPath = (n) => (n.startsWith('/') ? (n.endsWith('.js') ? n : n + '.js') : `${gamePrefix}assets/${n}.js`);
  const bakedModules = new Set([...bakedNames].map(assetPath));


  const flag = `export const SHIP = { build: ${JSON.stringify(hash(JSON.stringify(rec.requested) + Date.now()))}, game: ${JSON.stringify(game)} };\n`;
  const b = new Bundler(root, { alias: ALIAS, strip: STRIP, virtual: { '/engine/ship/flag.js': flag } });
  const gameJs = gameFiles.filter((f) => f.endsWith('.js'));
  const seenJs = rec.requested.filter((f) => /\.m?js$/.test(f) && !/^\/(engine|tools|cli)\//.test(f));
  const staticGame = new Set(b.graph([gamePrefix + 'game.js']));
  const dynGame = seenJs.filter((f) => !staticGame.has(f) && !bakedModules.has(f));
  const lazyGame = gameJs.filter((f) => !staticGame.has(f) && !dynGame.includes(f));
  for (const f of lazyGame) { try { b.load(f); } catch (err) { log(`skipped ${f}: ${err.message}`); lazyGame.splice(lazyGame.indexOf(f), 1); } }

  const shippedSource = [...staticGame, ...dynGame, ...lazyGame].filter((f) => f.startsWith(gamePrefix)).map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
  const media = {}, mediaFiles = gameFiles.filter((f) => !/\.(m?js|md|html)$/.test(f));
  const named = (f) => shippedSource.includes(path.basename(f));
  const shipped = mediaFiles.filter((f) => requested.has(f) || named(f) || rules.include(f.slice(gamePrefix.length)));
  for (const f of shipped) media[f] = writeHashed(out, 'files/' + f.slice(gamePrefix.length), fs.readFileSync(path.join(root, f)), written);
  const unseenMedia = shipped.filter((f) => !requested.has(f));
  const leftOut = mediaFiles.filter((f) => !shipped.includes(f));
  if (leftOut.length) log(`left out ${leftOut.length} files the game never requested or names (games/${game}/ship.json "include" ships them)`);

  const mainEntries = ['/engine/ship/boot.js', gamePrefix + 'game.js', ...dynGame];
  const mainIds = b.graph(mainEntries);
  const lazyEngine = ['/engine/render/raytrace.js'].filter((f) => fs.existsSync(path.join(root, f)));
  const lazyEngineIds = b.graph(lazyEngine).filter((id) => !mainIds.includes(id));
  const workerEntries = [...new Set([...mainIds, ...lazyEngineIds].flatMap((id) => b.mods.get(id).metaUrls.filter((m) => m.lit >= 0).map((m) => b.alias[m.target] || m.target)))].filter((t) => /\.m?js$/.test(t) && !NODE_ONLY.test(t) && fs.existsSync(path.join(root, t)));
  const workerNames = {}, parts = { engine: 0, game: 0 }, modules = {}, bundles = {};
  const tally = (name, per) => { for (const [id, n] of Object.entries(per)) { const k = id.startsWith('/games/') ? 'game' : 'engine'; parts[k] += n; modules[id] = Math.max(modules[id] || 0, n); } bundles[name] = Object.values(per).reduce((s, n) => s + n, 0); };
  for (const w of workerEntries) {
    const isWorklet = /worklet/.test(w);
    const extra = isWorklet ? [] : dynGame;
    const ids = b.graph([w, ...extra]), numbering = new Map(ids.map((id, i) => [id, i]));
    const r = bundle(b, { entries: [w], extra, numbering, urlFor: () => null, prelude: RUNTIME(Object.fromEntries(ids.map((id) => [id, numbering.get(id)])), {}), tail: `$$R(${numbering.get(w)});` });
    const name = path.basename(w).replace(/\.m?js$/, '');
    workerNames[w] = './' + path.basename(writeHashed(out, 'js/' + name + '.js', Buffer.from(r.code), written));
    tally(name, r.per);
  }
  const lazyIds = b.graph([...lazyGame, ...lazyEngine]).filter((id) => !mainIds.includes(id));
  const allIds = [...mainIds, ...lazyIds], numbering = new Map(allIds.map((id, i) => [id, i]));
  const urlFor = (target) => workerNames[b.alias[target] || target] || null;
  const loadedStatic = seenJs.filter((f) => staticGame.has(f));
  b.shake(b.graph([...mainEntries, ...lazyIds]), [...mainEntries, ...lazyIds, ...loadedStatic]);
  let lazyFile = null;
  if (lazyIds.length) {
    const per = {}, code = lazyIds.map((id) => { const c = b.emit([id], { ids: numbering, urlFor }); per[id] = c.length; return c; }).join('\n');
    lazyFile = './' + path.basename(writeHashed(out, 'js/lazy.js', Buffer.from('const $$G=globalThis.$$motor,$$D=$$G.D,$$R=$$G.R,$$I=$$G.I;\n' + code), written));
    tally('lazy', per);
  }
  const per = {}, mainCode = mainIds.map((id) => { const c = b.emit([id], { ids: numbering, urlFor }); per[id] = c.length; return c; }).join('\n');
  const lazyMap = Object.fromEntries(lazyIds.map((id) => [numbering.get(id), lazyFile]));
  const mainName = writeHashed(out, 'js/main.js', Buffer.from(RUNTIME(Object.fromEntries(allIds.map((id) => [id, numbering.get(id)])), lazyMap) + mainCode + `\n$$R(${numbering.get('/engine/ship/boot.js')});`), written);
  tally('main', per);

  const packFiles = [], keys = {}, kinds = {};
  for (const phase of ['first', 'later']) {
    const list = items.filter((x) => x.kind !== 'runtime' && x.phase === phase);
    let group = {}, size = 0;
    const flush = () => {
      if (!size) return;
      const data = encodePack(group), name = writeHashed(out, `packs/${phase}.bin`, data, written), index = packFiles.length;
      packFiles.push({ url: name, bytes: data.length, priority: phase });
      for (const k of Object.keys(group)) keys[k] = index;
      group = {}; size = 0;
    };
    for (const it of list) {
      const k = it.kind + '|' + it.key, n = encodePack(it.value).length;
      group[k] = it.value; size += n;
      kinds[it.kind] = (kinds[it.kind] || 0) + n;
      if (size > 24 << 20) flush();
    }
    flush();
  }

  const files = {};
  for (const [src, dst] of Object.entries(media)) files[src] = dst;
  const manifest = { game, quality, files, pack: { files: packFiles, keys } };
  const html = pageHtml(root, game, manifest, mainName, packFiles.filter((f) => f.priority === 'first').map((f) => f.url));
  fs.writeFileSync(path.join(out, 'index.html'), html);
  written.push('index.html');
  log('compressing');
  const sizes = compressAll(out, written);
  const report = makeReport({ game, quality, rec, sizes, written, parts, modules, bundles, kinds, items, unseenMedia, leftOut, lazyGame, dynGame, bakedModules, ms: Date.now() - t0, out, root });
  fs.writeFileSync(path.join(path.dirname(out), 'report.json'), JSON.stringify(report, null, 2));
  return report;
}

function pageHtml(root, game, manifest, main, firstPacks) {
  const custom = path.join(root, 'games', game, 'ship.html');
  const boot = `<script>window.MOTOR_BUILD=${JSON.stringify(manifest).replace(/</g, '\\u003c')};</script>\n<script type="module" src="${main}"></script>`;
  const preload = [`<link rel="modulepreload" href="${main}">`, ...firstPacks.map((u) => `<link rel="preload" href="${u}" as="fetch" crossorigin>`)].join('\n');
  if (fs.existsSync(custom)) return fs.readFileSync(custom, 'utf8').replace('<!--motor:head-->', preload).replace('<!--motor:boot-->', boot);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${game}</title>
${preload}
<style>
html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
canvas { width: 100vw; height: 100vh; display: block; outline: none; }
#loading { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; background: #000; transition: opacity .5s; }
#loading div { width: 30vw; height: 2px; background: #222; }
#loading i { display: block; height: 100%; width: 0; background: #aaa; transition: width .2s; }
#loading.error { color: #ccc; font: 14px system-ui; white-space: pre-wrap; padding: 40px; }
</style>
</head>
<body>
<canvas id="view" tabindex="0"></canvas>
<div id="loading"><div><i></i></div></div>
<script>
(() => {
  const el = document.getElementById('loading'), bar = el.querySelector('i');
  addEventListener('motor:progress', (e) => { if (e.detail.progress >= 0) bar.style.width = Math.round(100 * e.detail.progress) + '%'; });
  addEventListener('motor:shown', () => { el.style.opacity = 0; setTimeout(() => el.remove(), 500); });
  addEventListener('motor:error', (e) => { el.className = 'error'; el.style.opacity = 1; el.textContent = 'The game could not start.\\n\\n' + e.detail.message; });
})();
</script>
${boot}
</body>
</html>
`;
}

function makeReport({ game, quality, rec, sizes, written, parts, modules, bundles, kinds, items, unseenMedia, leftOut, lazyGame, dynGame, bakedModules, ms, out, root }) {
  const sum = (filter) => Object.entries(sizes).filter(([f]) => filter(f)).reduce((s, [, v]) => ({ raw: s.raw + v.raw, brotli: s.brotli + v.brotli, gzip: s.gzip + v.gzip }), { raw: 0, brotli: 0, gzip: 0 });
  const kb = (s) => ({ raw: Math.round(s.raw / 1024), gzip: Math.round(s.gzip / 1024), brotli: Math.round(s.brotli / 1024) });
  const ext = (f) => path.extname(f).toLowerCase();
  const isImage = (f) => /^files\//.test(f) && ['.png', '.jpg', '.jpeg', '.webp', '.ktx2', '.avif', '.hdr'].includes(ext(f));
  const isAudio = (f) => /^files\//.test(f) && ['.wav', '.mp3', '.ogg', '.opus', '.m4a', '.flac', '.webm', '.aac'].includes(ext(f));
  const isModel = (f) => /^files\//.test(f) && ['.glb', '.gltf', '.bin'].includes(ext(f));
  const firstViewFiles = written.filter((f) => f === 'index.html' || f.startsWith('js/main.') || f.startsWith('packs/first.') || (f.startsWith('js/') && !f.startsWith('js/lazy.')));
  const assets = items.filter((x) => x.kind === 'asset').map((x) => ({ key: x.key, bytes: encodePack(x.value).length, buildMs: x.meta?.ms || 0, phase: x.phase })).sort((a, b) => b.bytes - a.bytes);
  const runtime = items.filter((x) => x.kind === 'runtime').map((x) => ({ key: x.key, reason: x.value.reason, buildMs: x.value.ms }));
  const total = sum(() => true);
  return {
    game, quality, out: path.relative(root, out), buildMs: ms, recordMs: rec.ms,
    total: kb(total),
    firstView: kb(sum((f) => firstViewFiles.includes(f))),
    parts: {
      engineCode: Math.round(parts.engine / 1024) + ' KB minified', gameCode: Math.round(parts.game / 1024) + ' KB minified',
      bundles: Object.fromEntries(Object.entries(bundles).map(([k, v]) => [k, Math.round(v / 1024) + ' KB'])),
      code: kb(sum((f) => f.startsWith('js/'))), packs: kb(sum((f) => f.startsWith('packs/'))),
      packContent: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [{ asset: 'meshes and materials', lod: 'levels of detail and meshlets', tex: 'textures from JS recipes', px: 'baked and pixel maps', data: 'scene.data results' }[k] || k, Math.round(v / 1024) + ' KB'])),
      images: kb(sum(isImage)), audio: kb(sum(isAudio)), models: kb(sum(isModel)),
    },
    baked: { assets: assets.length, levels: items.filter((x) => x.kind === 'lod').length, textureSets: items.filter((x) => x.kind === 'tex').length, pixelMaps: items.filter((x) => x.kind === 'px').length, data: items.filter((x) => x.kind === 'data').length, buildMsSaved: Math.round(items.filter((x) => x.kind === 'asset' || x.kind === 'data').reduce((s, a) => s + (a.meta?.ms || 0), 0)) },
    runtime,
    pipelines: rec.stats.compiles,
    couldCut: {
      largestAssets: assets.slice(0, 8).map((a) => `${a.key.split('|')[0]} ${Math.round(a.bytes / 1024)} KB`),
      largestFiles: Object.entries(sizes).sort((a, b) => b[1].brotli - a[1].brotli).slice(0, 8).map(([f, s]) => `${f} ${Math.round(s.brotli / 1024)} KB transferred`),
      largestModules: Object.entries(modules).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, n]) => `${id} ${Math.round(n / 1024)} KB`),
      filesNotSeenInRecording: unseenMedia,
      modulesOnDemand: lazyGame,
    },
    notShipped: leftOut.map((f) => f.slice(`/games/${game}/`.length)),
    workerGameModules: dynGame,
    bakedAssetModules: [...bakedModules],
    recordingErrors: [...(rec.stats.errors || []), ...rec.logs].slice(0, 20),
  };
}
