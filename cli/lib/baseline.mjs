import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startServer } from './server.mjs';
import { launch } from './chrome.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const median = (v) => { const s = v.filter((x) => Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };

export function parseWindow(s) {
  const m = String(s).match(/^(\d+)x(\d+)(?:@([\d.]+))?$/);
  if (!m) throw new Error(`bad window "${s}" (use 1440x900@2 or 1280x720)`);
  return { label: s, width: Number(m[1]), height: Number(m[2]), dpr: Number(m[3] || 1) };
}

function sh(cmd, args) { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } }
function thermal() { const t = sh('pmset', ['-g', 'therm']); if (!t) return null; const m = t.match(/CPU_Speed_Limit\s*=\s*(\d+)/); return m ? `CPU speed limit ${m[1]}%` : /No thermal warning/.test(t) ? 'no thermal warning' : t.split('\n').filter(Boolean).slice(-1)[0]; }
function busy() { const t = sh('ps', ['-Ao', 'pcpu=,comm=', '-r']); if (!t) return null; return t.split('\n').map((l) => l.trim().match(/^([\d.]+)\s+(.*)$/)).filter((m) => m && Number(m[1]) >= 10 && !/Google Chrome|motor-chrome/.test(m[2])).slice(0, 4).map((m) => `${path.basename(m[2])} ${m[1]}%`); }
function loadAvg() { return os.loadavg().map((x) => +x.toFixed(2)); }
function power() { const s = sh('pmset', ['-g', 'batt']); if (!s) return null; const m = s.match(/'([^']+)'/), b = s.match(/(\d+)%;\s*([^;]+);/); return { source: m ? m[1] : null, battery: b ? Number(b[1]) : null, state: b ? b[2].trim() : null }; }

export function conditions(root) {
  return {
    date: new Date().toISOString(),
    commit: sh('git', ['-C', root, 'rev-parse', 'HEAD']),
    dirty: !!sh('git', ['-C', root, 'status', '--porcelain', '--', 'engine', 'cli', 'tools', 'games', 'lab', 'index.html', 'view.html']),
    machine: { model: sh('sysctl', ['-n', 'hw.model']), cpu: sh('sysctl', ['-n', 'machdep.cpu.brand_string']) || os.cpus()[0]?.model, cores: os.cpus().length, memoryGB: +(os.totalmem() / 2 ** 30).toFixed(1), os: `${os.type()} ${os.release()}`, macos: sh('sw_vers', ['-productVersion']) },
    node: process.version, power: power(), thermal: thermal(), loadAvg: loadAvg(), otherProcesses: busy(),
  };
}

async function waitQuiet(maxLoad, log) {
  const t0 = Date.now();
  let l = loadAvg();
  while (maxLoad > 0 && l[0] > maxLoad) { log(`load ${l[0]} > ${maxLoad}: waiting`); await sleep(20000); l = loadAvg(); }
  return { loadAvg: l, waitedS: Math.round((Date.now() - t0) / 1000), power: power()?.source || null, thermal: thermal(), otherProcesses: busy() };
}

function pageMeasure(cfg) {
  return (async () => {
    const E = window.engine, e = E.engine, r = e.renderer, w = e.world, now = () => performance.now();
    const H = (x, z) => { const h = e.heightAt ? e.heightAt(x, z) : 0; return Number.isFinite(h) ? h : 0; };
    const lerp = (a, b, k) => a + (b - a) * k;
    const coord = (a, b, k, x, z) => (typeof a === 'object' || typeof b === 'object' ? H(x, z) + lerp(a.agl ?? 0, b.agl ?? 0, k) : lerp(a, b, k));
    const point = (pa, pb, k) => { const x = lerp(pa[0], pb[0], k), z = lerp(pa[2], pb[2], k); return [x, coord(pa[1], pb[1], k, x, z), z]; };
    const keys = cfg.path, start = cfg.start;
    const pos = (p) => (p === 'start' ? start.position : p);
    const pose = (t) => {
      let i = 0;
      while (i < keys.length - 2 && t > keys[i + 1].t) i++;
      const a = keys[i], b = keys[Math.min(i + 1, keys.length - 1)];
      const k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
      const position = point(pos(a.position), pos(b.position), k);
      if (a.target) return { position, target: point(a.target, b.target, k) };
      return { position, yaw: start.yaw + lerp(a.turn || 0, b.turn || 0, k), pitch: lerp(a.pitch ?? start.pitch, b.pitch ?? start.pitch, k) };
    };
    const duration = keys[keys.length - 1].t || cfg.seconds;
    const cur = new Map(), restore = [];
    let recording = false;
    const add = (n, ms) => { if (recording) cur.set(n, (cur.get(n) || 0) + ms); };
    const wrap = (obj, key, name) => {
      if (!obj || typeof obj[key] !== 'function') return;
      const f = obj[key], own = Object.prototype.hasOwnProperty.call(obj, key);
      obj[key] = function (...a) { const t = now(); try { return f.apply(this, a); } finally { add(name, now() - t); } };
      restore.push(() => { if (own) obj[key] = f; else delete obj[key]; });
    };
    const SYS = { 'real:-50': 'streaming', 'real:-40': 'navmesh', 'real:39': 'clockTicks', 'physics:40': 'physics', 'navigation:10': 'crowds', 'animation:-10': 'animation', 'animation:50': 'skeletal' };
    const seen = {};
    for (const s of w.systems) {
      const base = 'system.' + (SYS[`${s.group}:${s.order}`] || `${s.group}${s.order}${s.fn.name ? '.' + s.fn.name : ''}`), n = seen[base] = (seen[base] || 0) + 1;
      wrap(s, 'fn', n > 1 ? `${base}#${n}` : base);
    }
    wrap(e.input, 'update', 'input'); wrap(e.controller, 'update', 'controller'); wrap(e.player, 'update', 'player');
    wrap(e.envAnim, 'update', 'environment'); wrap(e.audio, 'update', 'audio'); wrap(e.hud, 'update', 'hud'); wrap(e.physicsDebug, 'frame', 'physicsDebug');
    wrap(r, 'render', 'render');
    for (const m of ['followOrigin', 'watchStatic', 'rebuildStatic', 'rebuildRegions', 'flushReleases', 'uploadInstances', 'uploadPalette', 'meshletBatches', 'ensureTargets', 'setupFrame', 'collectVisible', 'clusterPass', 'meshletPass', 'gpuCullPass', 'decalPass', 'grassPass', 'shadowPasses', 'lightShadowPass', 'reflectionPass', 'prepass', 'aoPasses', 'giPass', 'rtLightingPass', 'mainPass', 'volumetricPass', 'taaPass', 'postPasses', 'finishTimestamps', 'updateImpostors', 'updateProbes', 'adaptResolution']) wrap(r, m, 'render.' + m);
    if (r.rt) wrap(r.rt, 'frame', 'render.rtFrame');
    wrap(r.device.queue, 'submit', 'render.submit');
    const gpu = [];
    let rec = null;
    const samples = [];
    samples.push = function (v) { if (recording) gpu.push(rec = { total: v, passes: {} }); else rec = null; return Array.prototype.push.call(this, v); };
    const oldSamples = r.gpuSamples; r.gpuSamples = samples;
    const passTarget = r.stats.passes || {};
    r.stats.passes = new Proxy(passTarget, { set(t, k, v) { const prev = t[k]; if (rec) rec.passes[k] = prev === undefined ? v : (v - 0.9 * prev) / 0.1; t[k] = v; return true; } });
    restore.push(() => { r.gpuSamples = oldSamples; r.stats.passes = passTarget; });
    const F = { interval: [], cpu: [], parts: [], draws: [], triangles: [], instances: [] };
    const origFrame = e.frame;
    let phase = 'warm', tRun = 0, last = null;
    const apply = (t) => { const p = pose(t); E.setCamera({ ...p, mode: 'fly' }); };
    e.frame = function (dt) {
      const t = now();
      apply(phase === 'run' ? (t - tRun) / 1000 : cfg.hold || 0);
      const c0 = now();
      origFrame.call(this, dt);
      const c1 = now();
      if (recording) {
        if (last !== null) F.interval.push(t - last);
        F.cpu.push(c1 - c0); F.parts.push(Object.fromEntries(cur));
        const s = r.stats; F.draws.push(s.draws); F.triangles.push(s.triangles); F.instances.push(s.instances);
      }
      cur.clear(); last = t;
    };
    restore.push(() => { e.frame = origFrame; });
    try {
      E.timing(true);
      const t0 = now();
      while (now() - t0 < cfg.warmup * 1000) await new Promise((res) => setTimeout(res, 50));
      if (cfg.holdOnly) return { held: E.getCamera() };
      phase = 'run'; tRun = now(); last = null; recording = true;
      while (now() - tRun < duration * 1000 && !e.failed) await new Promise((res) => setTimeout(res, 50));
      while (F.cpu.length < (cfg.minFrames || 0) && now() - tRun < (duration + 60) * 1000 && !e.failed) await new Promise((res) => setTimeout(res, 50));
      recording = false;
      await new Promise((res) => setTimeout(res, 150));
    } finally { for (const f of restore.reverse()) f(); }
    const q = (v, p) => { if (!v.length) return null; const s = v.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
    const rd = (x) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
    const dist = (v) => ({ p50: rd(q(v, 0.5)), p95: rd(q(v, 0.95)), p99: rd(q(v, 0.99)), max: rd(v.length ? Math.max(...v) : null) });
    const meanP95 = (rows) => {
      const names = new Set(); for (const x of rows) for (const k of Object.keys(x)) names.add(k);
      const out = {};
      for (const n of names) { const v = rows.map((x) => x[n] || 0); const m = v.reduce((a, b) => a + b, 0) / Math.max(1, v.length); out[n] = { mean: Math.round(m * 1000) / 1000, p95: Math.round(q(v, 0.95) * 1000) / 1000 }; }
      return Object.fromEntries(Object.entries(out).sort((a, b) => b[1].mean - a[1].mean));
    };
    const s = r.stats, info = E.rendering(), rt = r.rt && r.features.rayTracing ? r.rt.info() : null;
    return {
      frames: F.cpu.length, seconds: duration, heldS: Math.max(0, Math.round((now() - tRun) / 100 - duration * 10) / 10), failed: e.failed ? String(e.error || 'failed') : null, rtState: r.rayTracingState?.() || null, quality: r.qualityName,
      frameMs: { ...dist(F.interval), over33: F.interval.filter((x) => x > 33.4).length },
      cpuMs: dist(F.cpu), gpuMs: { ...dist(gpu.map((g) => g.total)), samples: gpu.length },
      passes: meanP95(gpu.map((g) => g.passes)), cpu: meanP95(F.parts),
      draws: { p50: q(F.draws, 0.5), max: F.draws.length ? Math.max(...F.draws) : null }, triangles: { p50: q(F.triangles, 0.5), max: F.triangles.length ? Math.max(...F.triangles) : null }, instances: { p50: q(F.instances, 0.5) },
      pixels: { render: [s.width, s.height], count: s.pixels, output: s.output, upscale: s.upscale || null },
      memory: E.memory(), rayTracing: rt ? { instances: rt.instances, triangles: rt.triangles, nodes: rt.nodes, memory: rt.memory } : null,
      features: { taa: info.active.taa, ao: info.active.ao, ssr: info.active.ssr, rtShadows: info.active.rtShadows, rtAO: info.active.rtAO, gi: !!info.gi, lights: info.lights },
    };
  })();
}

async function ready(page, timeoutMs = 600000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const s = await page.evaluate('({ ready: !!window.engine?.ready, error: window.engine?.error || window.viewerError || null })');
    if (s.error) throw new Error('page error: ' + s.error);
    if (s.ready) return Date.now() - t0;
    await sleep(100);
  }
  throw new Error('page never became ready');
}

function sceneUrl(sc) {
  const q = new URLSearchParams(Object.entries({ ...(sc.query || {}), q: 'medium', hud: '0', timing: '1', mute: '1' }).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]));
  return (sc.page || '/') + '?' + q;
}

async function openScene(page, base, sc, log) {
  const t0 = Date.now();
  await page.navigate(base + sceneUrl(sc));
  const readyMs = await ready(page);
  if (sc.setup) await page.evaluate(`(async () => { const E = window.engine, engine = E.engine, scene = engine.scene; ${sc.setup}; })()`, { timeout: 600000 });
  await page.evaluate('window.engine.idle(8, 600000)', { timeout: 700000 });
  const idleMs = Date.now() - t0;
  const start = await page.evaluate('window.engine.getCamera()');
  log(`  ${sc.id}: ready ${(readyMs / 1000).toFixed(1)} s, settled ${(idleMs / 1000).toFixed(1)} s`);
  return { readyMs, idleMs, start };
}

async function setConfig(page, quality, rt) {
  const t0 = Date.now();
  await page.evaluate(`(async () => { const E = window.engine; E.setQuality(${JSON.stringify(quality)}); E.setRendering({ rayTracing: ${JSON.stringify(rt)} }); await E.idle(10, 600000); })()`, { timeout: 700000 });
  return Date.now() - t0;
}

export async function runBaseline(root, plan, { log = (m) => console.error(m), out, stills } = {}) {
  const result = { kind: 'motor-baseline', version: 1, conditions: conditions(root), plan, cases: [], runs: [], load: { dev: {}, build: {} }, notes: [] };
  const t0 = Date.now();
  const { server, url: base } = await startServer(root);
  try {
    for (const win of plan.windows) {
      const W = parseWindow(win.size);
      const scenes = plan.scenes.filter((s) => !win.scenes || win.scenes.includes(s.id));
      const qualities = win.qualities || plan.qualities, rts = win.rayTracing || Object.keys(plan.rayTracing);
      const configsOf = (sc) => { const lim = win.limit?.[sc.id] || {}; return (lim.rayTracing || rts).flatMap((rt) => (lim.qualities || qualities).map((quality) => ({ quality, rt }))); };
      log(`window ${W.label}: ${scenes.length} scenes x ${qualities.length} qualities x ${rts.length} RT states x ${plan.runs} runs`);
      const page = await launch({ width: W.width, height: W.height, dpr: W.dpr });
      try {
        result.conditions.browser ||= await page.evaluate(`(async () => { const a = await navigator.gpu?.requestAdapter(); const i = a?.info || {}; return { userAgent: navigator.userAgent, adapter: { vendor: i.vendor, architecture: i.architecture, description: i.description }, features: a ? [...a.features].filter((f) => /timestamp|f16|subgroup|compression/.test(f)) : [] }; })()`);
        const measureScene = async (sc, configs, run) => {
          await page.navigate('about:blank').catch(() => {});
          const quiet = await waitQuiet(plan.maxLoad ?? 0, log);
          let opened;
          try { opened = await openScene(page, base, sc, log); }
          catch (err) { log(`  ${sc.id}: failed to open: ${err.message}`); result.runs.push({ scene: sc.id, window: W.label, run, error: String(err.message).slice(0, 400) }); return; }
          const lk = `${sc.id} ${W.label}`;
          const first = !result.load.dev[lk];
          (result.load.dev[lk] ||= []).push({ run, readyMs: opened.readyMs, settledMs: opened.idleMs, cold: first });
          const keys = sc.path.map((k) => ({ ...k }));
          for (const { quality, rt: rtName } of configs) {
            const tc = Date.now();
            let m;
            try {
              const switchMs = await setConfig(page, quality, plan.rayTracing[rtName]);
              if (stills && first && quality === configs[0].quality && rtName === configs[0].rt) {
                const dur = keys[keys.length - 1].t || sc.seconds || plan.seconds || 6;
                for (const [i, t] of (sc.stills || [dur / 2]).entries()) {
                  await page.evaluate(`(${pageMeasure.toString()})(${JSON.stringify({ path: keys, start: opened.start, warmup: 2, hold: t, holdOnly: true })})`, { timeout: 120000 });
                  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
                  fs.mkdirSync(stills, { recursive: true });
                  fs.writeFileSync(path.join(stills, `${sc.id}-${W.label.replace('@', 'at')}${i ? '-' + (i + 1) : ''}.png`), Buffer.from(data, 'base64'));
                }
              }
              m = await page.evaluate(`(${pageMeasure.toString()})(${JSON.stringify({ path: keys, start: opened.start, warmup: plan.warmup ?? 1.5, seconds: sc.seconds || plan.seconds || 6, minFrames: sc.minFrames ?? plan.minFrames ?? 0 })})`, { timeout: ((sc.seconds || 6) + 120) * 1000 + 600000 });
              m.switchMs = switchMs;
            } catch (err) { m = { error: String(err.message).slice(0, 400) }; }
            const issues = await page.evaluate('window.engine.issues()').catch(() => null);
            const rec = { scene: sc.id, window: W.label, quality, rt: rtName, run, wallS: Math.round((Date.now() - tc) / 100) / 10, conditions: { ...quiet, loadAvg: loadAvg(), otherProcesses: busy() }, errors: issues?.errors?.slice(-3) || [], ...m };
            result.runs.push(rec);
            log(`  run ${run} ${sc.id} ${W.label} ${quality} RT ${rtName}: ${m.error ? 'ERROR ' + m.error : `frame p50 ${m.frameMs.p50} p95 ${m.frameMs.p95} ms, GPU ${m.gpuMs.p50} ms, CPU ${m.cpuMs.p50} ms, ${m.draws.p50} draws, rt ${m.rtState}`} (${rec.wallS} s)`);
            if (m.failed || /device|lost/i.test(m.error || '')) break;
          }
          if (out) fs.writeFileSync(out + '.partial.json', JSON.stringify(result));
        };
        for (let run = 1; run <= plan.runs; run++) for (const sc of scenes) await measureScene(sc, configsOf(sc), run);
      } finally { await page.close(); }
    }
  } finally { server.closeAllConnections?.(); server.close(); }
  result.cases = aggregate(result.runs);
  result.totalMinutes = Math.round((Date.now() - t0) / 6000) / 10;
  return result;
}

function deepMedian(list) {
  const first = list.find((x) => x !== null && x !== undefined);
  if (typeof first === 'number') return median(list);
  if (Array.isArray(first) || typeof first !== 'object' || first === null) return first;
  const keys = new Set(); for (const o of list) if (o && typeof o === 'object') for (const k of Object.keys(o)) keys.add(k);
  const out = {};
  for (const k of keys) out[k] = deepMedian(list.map((o) => o?.[k]).filter((x) => x !== undefined));
  return out;
}

export function caseKey(c) { return `${c.scene} ${c.window} ${c.quality} rt-${c.rt}`; }

export function aggregate(runs) {
  const groups = new Map();
  for (const r of runs) { if (!r.quality) continue; const k = caseKey(r); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const cases = [];
  for (const [key, list] of groups) {
    const ok = list.filter((r) => !r.error && !r.failed && r.frames > 0);
    const { scene, window, quality, rt } = list[0];
    if (!ok.length) { cases.push({ key, scene, window, quality, rt, error: list.map((r) => r.error || r.failed).join(' | ') }); continue; }
    const pick = (r) => { const { scene: a, window: b, quality: c, rt: d, run, conditions: cond, errors, wallS, ...rest } = r; return rest; };
    const m = deepMedian(ok.map(pick));
    for (const part of ['passes', 'cpu']) m[part] = Object.fromEntries(Object.entries(m[part] || {}).sort((a, b) => b[1].mean - a[1].mean));
    if (m.cpu?.render) { const sub = Object.entries(m.cpu).filter(([k]) => k.startsWith('render.')).reduce((s, [, v]) => s + v.mean, 0); m.cpu['render.other'] = { mean: Math.round((m.cpu.render.mean - sub) * 1000) / 1000, p95: null }; }
    cases.push({ key, scene, window, quality, rt, runs: ok.length, perRun: ok.map((r) => ({ run: r.run, frameP50: r.frameMs.p50, frameP95: r.frameMs.p95, gpuP50: r.gpuMs.p50, cpuP50: r.cpuMs.p50, load1: r.conditions?.loadAvg?.[0] })), ...m, bound: bound(m) });
  }
  return cases;
}

function bound(c) {
  const g = c.gpuMs?.p50, cpu = c.cpuMs?.p50, f = c.frameMs?.p50;
  if (g === null || g === undefined) return 'unknown';
  if (f !== null && f < 17.5 && g < 16 && cpu < 16) return 'vsync';
  return g >= cpu ? 'GPU' : 'CPU';
}

export async function measureLoads(root, games, { log, runs = 3 }) {
  const { buildGame } = await import('./build/build.mjs');
  const { compareBuild } = await import('./build/measure.mjs');
  const out = {};
  for (const game of games) {
    log(`load: building ${game}`);
    const report = await buildGame(root, game, { quality: 'medium', seconds: 4, script: '', bake: true, bandwidth: 10, log: () => {} });
    log(`load: measuring ${game} dev and build, ${runs} runs`);
    const cmp = await compareBuild(root, game, { quality: 'medium', site: path.join(root, report.out), images: path.join(root, 'out', 'build', game), log: () => {}, runs, networks: [0] });
    const l = cmp.local, pick = (x) => ({ shownMs: x.shownMs, loadedMs: x.loadedMs, readyMs: x.readyMs, transferredKB: x.transferredKB, requests: x.requests, compiles: x.compiles });
    out[game] = { window: '1280x720', quality: 'medium', network: 'local', runs, dev: { first: pick(l.dev.first), repeat: pick(l.dev.repeat), loadedMsPerRun: l.dev.runs, errors: l.dev.errors }, build: { first: pick(l.build.first), repeat: pick(l.build.repeat), loadedMsPerRun: l.build.runs, errors: l.build.errors },
      buildSizeKB: report.total, firstViewKB: report.firstView, buildMs: report.buildMs, imageDiff: cmp.image ? { score: cmp.image.score, changed: cmp.image.changed } : null };
  }
  return out;
}

const fmt = (x, d = 2) => (x === null || x === undefined ? '-' : typeof x === 'number' ? (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(d)) : String(x));

export function topCosts(cases, n = 10) {
  const all = new Map();
  for (const c of cases) {
    if (c.error) continue;
    for (const [k, v] of Object.entries(c.passes || {})) { const id = 'GPU ' + k; if (!all.has(id)) all.set(id, []); all.get(id).push({ ms: v.mean, c }); }
    for (const [k, v] of Object.entries(c.cpu || {})) { if (k === 'render') continue; const id = 'CPU ' + k; if (!all.has(id)) all.set(id, []); all.get(id).push({ ms: v.mean, c }); }
  }
  return [...all].map(([id, list]) => {
    list.sort((a, b) => b.ms - a.ms);
    return { id, maxMs: r2(list[0].ms), where: caseKey(list[0].c), medianMs: r2(median(list.map((x) => x.ms))), cases: list.length };
  }).sort((a, b) => b.maxMs - a.maxMs).slice(0, n);
}

export function summaryMarkdown(res) {
  const C = res.conditions, ok = res.cases.filter((c) => !c.error), L = [];
  const chrome = C.browser?.userAgent?.match(/Chrome\/[\d.]+/)?.[0] || 'Chrome';
  const line = (rt) => ok.filter((c) => c.rt === rt).map((c) => `${c.scene} ${fmt(c.frameMs.p50, 1)}/${fmt(c.gpuMs.p50, 1)}/${fmt(c.cpuMs.p50, 1)}`).join(', ');
  const counts = {}; for (const c of ok) counts[c.bound] = (counts[c.bound] || 0) + 1;
  const rtCost = [...new Set(ok.map((c) => `${c.scene} ${c.window} ${c.quality}`))].map((k) => { const [a, b] = ['off', 'on'].map((rt) => ok.find((c) => `${c.scene} ${c.window} ${c.quality}` === k && c.rt === rt)); return a && b ? `${k.split(' ')[0]} +${fmt(b.gpuMs.p50 - a.gpuMs.p50, 1)}` : null; }).filter(Boolean);
  const dev = Object.entries(res.load?.dev || {}).map(([k, v]) => `${k.split(' ')[0]} ${fmt(v[0].readyMs / 1000, 1)}/${fmt(v[0].settledMs / 1000, 1)}`);
  L.push(`# Performance baseline ${C.date.slice(0, 10)}`, '');
  L.push(`- Conditions: commit \`${C.commit?.slice(0, 10)}\`, ${C.machine.model} ${C.machine.cpu} ${C.machine.memoryGB} GB, macOS ${C.machine.macos}, headless ${chrome}, ${C.power?.source}, load ${C.loadAvg.join('/')}, other busy processes: ${C.otherProcesses?.join(', ') || 'none'} (per case in the JSON); ${res.summary?.totalMinutes ?? res.totalMinutes} min${C.parts?.length > 1 ? `, in ${C.parts.length} parts (\`conditions.parts\`)` : ''}.`);
  L.push(`- Measured: ${[...new Set(res.cases.map((c) => c.scene))].length} scenes (\`perf/baseline-plan.json\`: each looks one way for 3 s, then the other way for 3 s), ${[...new Set(res.cases.map((c) => c.window))].join(', ')}, quality ${[...new Set(res.cases.map((c) => c.quality))].join(', ')}, ray tracing off and on, ${res.plan.runs} run per case${ok.length < res.cases.length ? `; ${res.cases.length - ok.length} cases failed` : ''}.`);
  L.push(`- Frame p50 / GPU p50 / CPU p50 ms, RT off: ${line('off')}.`);
  L.push(`- Same, RT on: ${line('on')}.`);
  L.push(`- Most expensive: ${topCosts(res.cases, 6).map((t) => `${t.id} ${fmt(t.maxMs)} ms (${t.where.split(' ')[0]}${t.where.includes('rt-on') ? ', RT on' : ''})`).join('; ')}.`);
  L.push(`- Bound: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')} of ${ok.length} cases (vsync: GPU and CPU both fit 16.7 ms; headless Chrome caps frames at 60 Hz, so GPU ms is the cost to compare).`);
  L.push(`- GPU ms added by ray tracing: ${rtCost.join(', ')}.`);
  L.push(`- Dev load, ready / settled s (first load of each scene in one browser): ${dev.join(', ')}.`);
  L.push(`- Compare after a change: \`node cli/motor.mjs baseline --out perf/baseline-<date>.json --compare perf/baseline-${C.date.slice(0, 10)}.json\`, or \`baseline diff <before.json> <after.json>\`.`);
  if (res.compare) L.push('', compareMarkdown(res.compare));
  return L.join('\n');
}

export function compareRuns(before, after, beforeName = 'before') {
  const B = new Map(before.cases.filter((c) => !c.error).map((c) => [c.key, c]));
  const pct = (a, b) => (a ? Math.round((b - a) / a * 1000) / 10 : null);
  const rows = [];
  for (const c of after.cases) {
    const b = B.get(c.key); if (!b || c.error) continue;
    const f = (get) => { const x = get(b), y = get(c); return { before: x, after: y, delta: x !== null && y !== null ? r2(y - x) : null, pct: x !== null && y !== null ? pct(x, y) : null }; };
    rows.push({ key: c.key, frameP50: f((x) => x.frameMs.p50), frameP95: f((x) => x.frameMs.p95), gpuP50: f((x) => x.gpuMs.p50), cpuP50: f((x) => x.cpuMs.p50), draws: f((x) => x.draws.p50), triangles: f((x) => x.triangles.p50) });
  }
  const gm = (k) => { const v = rows.map((r) => r[k]).filter((x) => x.before > 0 && x.after > 0); return v.length ? Math.round((Math.exp(v.reduce((s, x) => s + Math.log(x.after / x.before), 0) / v.length) - 1) * 1000) / 10 : null; };
  return { against: beforeName, commit: before.conditions?.commit, cases: rows.length, missing: before.cases.length - rows.length, geomeanPct: { frameP50: gm('frameP50'), frameP95: gm('frameP95'), gpuP50: gm('gpuP50'), cpuP50: gm('cpuP50') }, rows };
}

export function compareMarkdown(cmp) {
  const L = [`## Against ${cmp.against} (${cmp.commit?.slice(0, 10)})`, '', `${cmp.cases} cases matched. Geometric mean change: frame p50 ${cmp.geomeanPct.frameP50}%, frame p95 ${cmp.geomeanPct.frameP95}%, GPU p50 ${cmp.geomeanPct.gpuP50}%, CPU p50 ${cmp.geomeanPct.cpuP50}%.`, '',
    '| Case | GPU p50 ms | CPU p50 ms | Frame p95 ms | Draws |', '|---|---|---|---|---|'];
  const s = (x) => `${fmt(x.before)} → ${fmt(x.after)} (${x.pct > 0 ? '+' : ''}${x.pct}%)`;
  for (const r of cmp.rows.slice().sort((a, b) => Math.abs(b.gpuP50.delta || 0) - Math.abs(a.gpuP50.delta || 0)).slice(0, 20)) L.push(`| ${r.key} | ${s(r.gpuP50)} | ${s(r.cpuP50)} | ${s(r.frameP95)} | ${s(r.draws)} |`);
  return L.join('\n');
}

export function mergeInto(old, res) {
  const runKey = (r) => (r.quality ? caseKey(r) : `${r.scene} ${r.window} open`);
  const measured = new Set([...res.runs.map(runKey), ...res.cases.map((c) => c.key)]);
  const plan = old.plan || res.plan, order = (c) => [plan.windows.findIndex((w) => w.size === c.window), plan.scenes.findIndex((s) => s.id === c.scene), Object.keys(plan.rayTracing).indexOf(c.rt), plan.qualities.indexOf(c.quality)];
  const cmp = (a, b) => { const x = order(a), y = order(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return (a.run || 0) - (b.run || 0); };
  const dev = { ...(old.load?.dev || {}), ...res.load.dev };
  const parts = [...(old.conditions?.parts || [{ date: old.conditions?.date, commit: old.conditions?.commit, set: old.set || null, cases: old.cases?.length || 0, loadAvg: old.conditions?.loadAvg, otherProcesses: old.conditions?.otherProcesses, minutes: old.summary?.totalMinutes ?? old.totalMinutes }]),
    { date: res.conditions.date, commit: res.conditions.commit, set: res.set || null, cases: res.cases.length, loadAvg: res.conditions.loadAvg, otherProcesses: res.conditions.otherProcesses, minutes: res.totalMinutes }];
  return {
    plan, conditions: { ...res.conditions, parts },
    cases: [...old.cases.filter((c) => !measured.has(c.key)), ...res.cases].sort(cmp),
    runs: [...old.runs.filter((r) => !measured.has(runKey(r))), ...res.runs].sort(cmp),
    load: { dev, build: { ...(old.load?.build || {}), ...res.load.build } },
    totalMinutes: Math.round(((old.summary?.totalMinutes ?? old.totalMinutes ?? 0) + res.totalMinutes) * 10) / 10,
  };
}
