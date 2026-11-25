import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../server.mjs';
import { startStatic } from './static.mjs';
import { launch } from '../chrome.mjs';
import { decodePng, encodePng, compareImages } from '../png.mjs';
import { link as makeLink } from './throttle.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const WATCH = `(() => {
  const m = window.__motorLoad = { shown: 0, loaded: 0, events: {} };
  for (const t of ['motor:progress', 'motor:shown', 'motor:loaded', 'motor:error']) addEventListener(t, (ev) => { m.events[t] = (m.events[t] || 0) + 1; if (t === 'motor:progress') m.lastProgress = ev.detail; });
  const settled = (e) => { const r = e.renderer, t = e.textures, a = e.assets;
    return !!e.ready && !e.failed && !t.busy && !(a.loading > 0) && !a.lodJobs?.size && !r.images?.busy && !r.pipelinesPending?.() && !r.impostorQueue?.length && !r.impostorBaking
      && !r.pendingQuality && !r.pendingFeatures && !(e.streams || []).some((s) => s.enabled && !s.settled); };
  const tick = () => {
    const e = window.motor || window.engine?.engine;
    if (e && e.failed) { m.error = String(e.error).slice(0, 400); return; }
    if (e && e.ready) {
      if (!m.shown && e.frames > 2 && !e.textures.loading) m.shown = performance.now();
      if (!m.loaded && settled(e)) { m.loaded = performance.now(); return; }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();`;

async function visit(page, url, counter, { timeout = 300000 } = {}) {
  counter.bytes = 0; counter.requests = 0;
  const t0 = Date.now();
  await page.navigate(url);
  for (;;) {
    const m = await page.evaluate('window.__motorLoad || {}');
    if (m.error) throw new Error('the game failed: ' + m.error);
    if (m.loaded) break;
    if (Date.now() - t0 > timeout) throw new Error('the game did not finish loading in ' + timeout / 1000 + ' s');
    await sleep(100);
  }
  const r = await page.evaluate(`(() => { const mark = (n) => Math.round(performance.getEntriesByName(n)[0]?.startTime || 0), m = window.__motorLoad, e = window.motor || window.engine.engine;
    return { startMs: mark('motor:start'), gpuMs: mark('motor:gpu'), setupMs: mark('motor:setup'), firstFrameMs: mark('motor:first-frame'), readyMs: mark('motor:ready'), shownMs: mark('motor:shown') || Math.round(m.shown), loadedMs: mark('motor:loaded') || Math.round(m.loaded), compiles: e.renderer.compiles ? { async: e.renderer.compiles.async, sync: e.renderer.compiles.sync, afterReady: e.renderer.compiles.syncAfterReady } : null,
      jsHeapMB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576), meshJobs: e.assets.meshJobs || 0, events: m.events, lastProgress: m.lastProgress, packMisses: e.pack ? [...e.pack.misses] : undefined }; })()`);
  await sleep(300);
  return { ...r, transferredKB: Math.round(counter.bytes / 1024), requests: counter.requests };
}

async function still(page, file) {
  await page.evaluate(`(async () => { const e = window.motor || window.engine.engine; e.running = false;
    for (let i = 0; i < 24; i++) { e.renderer.time = 100; e.frame(0); await new Promise((r) => requestAnimationFrame(r)); } })()`);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  return file;
}

async function measure(mode, root, game, { quality, site, images, shot, mbit }) {
  const counter = { bytes: 0, requests: 0 };
  const onServe = (p, n) => { counter.bytes += n; counter.requests++; };
  const link = mbit ? makeLink({ mbit, latency: 40 }) : null;
  const { server, url } = mode === 'dev' ? await startServer(root, 0, { onServe, revalidate: true, link }) : await startStatic(site, 0, { onServe, link });
  const page = await launch({ width: 1280, height: 720 });
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
  const target = mode === 'dev' ? `${url}/?${new URLSearchParams({ game, q: quality, hud: '0', mute: '1' })}` : `${url}/`;
  try {
    const first = await visit(page, target, counter);
    const repeat = await visit(page, target, counter);
    const image = shot ? await still(page, path.join(images, `${game}-${mode}.png`)) : null;
    const errors = page.logs.filter((l) => /^\[(error|exception)\]/.test(l)).slice(0, 10);
    return { first, repeat, image, errors };
  } finally {
    await page.close();
    server.closeAllConnections?.(); server.close();
  }
}

const median = (list) => {
  const out = {};
  for (const k of Object.keys(list[0])) {
    const v = list.map((x) => x[k]);
    out[k] = typeof v[0] === 'number' ? v.sort((a, b) => a - b)[v.length >> 1] : v[v.length - 1];
  }
  return out;
};

export async function compareBuild(root, game, { quality = 'medium', site, images, log = () => {}, runs = 3, networks = [0, 10] } = {}) {
  fs.mkdirSync(images, { recursive: true });
  const out = {};
  for (const mbit of networks) {
    const res = { dev: [], build: [] }, label = mbit ? `${mbit} Mbit/s` : 'local';
    for (let i = 0; i < runs; i++) for (const mode of ['dev', 'build']) {
      log(`measuring ${mode} over ${label} ${i + 1}/${runs}: a first visit in a fresh browser, then a repeat visit`);
      res[mode].push(await measure(mode, root, game, { quality, site, images, shot: i === 0 && !mbit, mbit }));
    }
    const sum = (mode) => ({ first: median(res[mode].map((r) => r.first)), repeat: median(res[mode].map((r) => r.repeat)), runs: res[mode].map((r) => [r.first.loadedMs, r.repeat.loadedMs]), errors: res[mode].flatMap((r) => r.errors).slice(0, 10), image: res[mode][0].image });
    out[label] = { dev: sum('dev'), build: sum('build') };
    if (!mbit) {
      const a = decodePng(fs.readFileSync(out[label].dev.image)), b = decodePng(fs.readFileSync(out[label].build.image));
      const d = compareImages(a, b, { tolerance: 4 }), diffFile = path.join(images, `${game}-diff.png`);
      fs.writeFileSync(diffFile, encodePng(d.image));
      out.image = { score: d.score, psnr: Number.isFinite(d.psnr) ? d.psnr : 'identical', changed: d.changed + '%', maxDiff: d.maxDiff, diff: diffFile };
    }
  }
  return out;
}
