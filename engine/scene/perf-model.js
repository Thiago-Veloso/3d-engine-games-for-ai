import { QUALITY } from '../render/renderer.js';
import { REF } from './perf-reference.js';
import { microBench, prepareBench } from './perf-bench.js';

export const LEVELS = ['low', 'medium', 'high', 'ultra'];
export const GROUPS = {
  main: { passes: ['main', 'transparent'], score: 'compute', pixel: true },
  post: { passes: ['prepass', 'taa', 'tonemap', 'bloom', 'upscale', 'exposure', 'effects', 'sceneColor', 'decals', 'mips'], score: 'fill', pixel: true },
  ao: { passes: ['ao'], score: 'compute', pixel: true },
  giGather: { passes: ['giGather'], score: 'bandwidth', pixel: true },
  shadows: { passes: ['shadows', 'lightShadows'], score: 'fill' },
  gi: { passes: ['giTrace', 'giBlend'], score: 'rays' },
  volumetric: { passes: ['volumetric'], score: 'compute' },
  reflection: { passes: ['reflection'], score: 'fill' },
};
export const RT_PASSES = { trace: ['rtTrace', 'rtDenoise'], reflect: ['rtReflect', 'rtReflectDenoise', 'rtWater'], gi: ['rtGI', 'rtGIDenoise'], surface: ['rtSurface', 'rtSurfaceDenoise'] };
export const RT_REPLACES = { trace: { shadows: 0.85, ao: 1 }, gi: { gi: 1, giGather: 1 }, reflect: {}, surface: {} };

const median = (a) => { if (!a.length) return null; const s = Array.from(a).sort((x, y) => x - y); return s[s.length >> 1]; };
const sum = (per, list) => list.reduce((a, p) => a + (per[p] || 0), 0);
const round = (x) => +x.toFixed(2);

export function pixelsAt(r, level) {
  const [dw, dh] = r.display || [r.w, r.h], dpr = window.devicePixelRatio || 1;
  const s = r.fixedSize ? 1 : Math.min(1, (QUALITY[level].pixelDensity ?? 1) / dpr);
  return (dw * s) * (dh * s) / 1e6;
}

export function prepareScores(e) { return prepareBench(e.renderer.device); }
export async function hardwareScores(e, prepared) {
  const r = e.renderer;
  await drained(r.device, 1000);
  const was = e.running;
  e.running = false;
  try { return await microBench(r.device, prepared); }
  finally { e.running = was; e.lastT = performance.now(); }
}

const drained = (dev, ms) => Promise.race([dev.queue.onSubmittedWorkDone().then(() => true), new Promise((res) => setTimeout(() => res(false), ms))]);

export async function measureScene(e, pairs = 6) {
  const r = e.renderer, dev = r.device, timing0 = r.timing, walls = [];
  if (!(await drained(dev, 1500))) return null;
  const was = e.running;
  e.running = false; r.timing = true; r.passLog = [];
  try {
    const draw = () => r.render(e.world, e.camera, e.env, e.canvas, 1 / 60, 0);
    if (!(await drained(dev, 500))) return null;
    for (let i = 0; i < 2; i++) { draw(); await dev.queue.onSubmittedWorkDone(); await new Promise((res) => setTimeout(res, 0)); }
    r.passLog.length = 0;
    for (let i = 0; i < pairs; i++) {
      const t0 = performance.now(); draw(); draw(); await dev.queue.onSubmittedWorkDone(); walls.push((performance.now() - t0) / 2);
      if (performance.now() - t0 > 400) break;
      await new Promise((res) => setTimeout(res, 0));
    }
  } finally { const log = r.passLog; r.passLog = null; r.timing = timing0; e.running = was; e.lastT = performance.now(); r.lastMeasureLog = log; }
  if (!walls.length) return null;
  const log = r.lastMeasureLog || [], gpu = log.length >= 2 ? median(log.map((x) => x.total)) : null;
  const groups = {}, rt = {};
  for (const [g, G] of Object.entries(GROUPS)) groups[g] = log.length ? median(log.map((x) => sum(x.per, G.passes))) : 0;
  for (const [g, list] of Object.entries(RT_PASSES)) rt[g] = log.length ? median(log.map((x) => sum(x.per, list))) : 0;
  const total = gpu ?? median(walls) ?? 0, known = Object.values(groups).reduce((a, b) => a + b, 0) + Object.values(rt).reduce((a, b) => a + b, 0);
  return { level: r.pendingQuality || r.qualityName, triangles: r.stats.triangles || 0, pixels: r.w * r.h / 1e6, total, gpu, wall: median(walls), groups, rt, residual: Math.max(0, total - known), timers: gpu != null };
}

export function referenceScene(r, level, scores) {
  const ref = REF?.levels?.[level] || REF?.levels?.medium, rs = REF?.scores, P = pixelsAt(r, level), groups = {}, rt = {};
  const ratio = (score) => (scores && rs && scores[score] > 0 && rs[score] > 0 ? rs[score] / scores[score] : 1);
  let sumMs = 0;
  for (const [g, G] of Object.entries(GROUPS)) { const v = (ref?.groups?.[g] ?? 0) * (g === 'ao' ? 0 : 1); groups[g] = v * (G.pixel ? P : 1) * ratio(G.score); sumMs += groups[g]; }
  for (const k of Object.keys(RT_PASSES)) rt[k] = 0;
  const total = ref ? Math.max(sumMs, (ref.totalMs - (ref.groups.ao || 0) * (ref.pixels || P)) * ratio('compute')) : sumMs;
  return { level: REF?.levels?.[level] ? level : 'medium', triangles: r.stats.triangles || REF?.triangles || 0, pixels: P, total, gpu: null, groups, rt, residual: Math.max(0, total - sumMs), timers: false };
}

function fallbackRatio(g, from, to) {
  const A = QUALITY[from], B = QUALITY[to];
  if (g === 'shadows') { const k = (q) => q.shadowInterval.slice(0, q.cascades).reduce((a, x) => a + 1 / x, 0) * q.shadowSize; return k(B) / k(A); }
  if (g === 'gi') { const k = (q) => q.gi.rays * q.gi.camera.reduce((a, c) => a + c.counts[0] * c.counts[1] * c.counts[2], 0); return k(B) / k(A); }
  if (g === 'volumetric') return (B.volumetric[0] ** 2 * B.volumetric[1]) / (A.volumetric[0] ** 2 * A.volumetric[1]);
  return 1;
}

export function predict(r, meas, scores) {
  const ref = REF?.levels, rs = REF?.scores, from = meas.level;
  const ratio = (score) => (scores && rs && scores[score] > 0 && rs[score] > 0 ? rs[score] / scores[score] : 1);
  const refAt = (L, g, kind = 'groups') => ref?.[L]?.[kind]?.[g] ?? 0;
  const lvl = (g, L) => { const a = refAt(from, g), b = refAt(L, g); return a > 0.01 && b > 0.01 ? b / a : fallbackRatio(g, from, L); };
  let measured = 0, expected = 0;
  for (const [g, G] of Object.entries(GROUPS)) {
    const m = meas.groups[g], x = refAt(from, g) * (G.pixel ? meas.pixels : 1) * ratio(G.score);
    if (m > 0.02 && x > 0.02 && g !== 'gi') { measured += m; expected += x; }
  }
  const sceneFactor = expected > 0.5 ? Math.min(4, Math.max(0.25, measured / expected)) : 1;
  const out = { sceneFactor: round(sceneFactor), from, measuredMs: round(meas.total), levels: {} };
  for (const L of LEVELS) {
    const P = pixelsAt(r, L), groups = {};
    for (const [g, G] of Object.entries(GROUPS)) {
      let m = meas.groups[g] || 0;
      if (g === 'gi' && refAt(from, 'gi') > 0) { const typical = refAt(from, 'gi') * ratio('rays') * 2; if (m > typical) m = typical; }
      groups[g] = G.pixel ? (meas.pixels > 0 ? m / meas.pixels : 0) * lvl(g, L) * P : m * lvl(g, L);
    }
    const base = Object.values(groups).reduce((a, b) => a + b, 0) + meas.residual + Object.values(meas.rt).reduce((a, b) => a + b, 0);
    const rt = {}, rtScene = Math.max(sceneFactor, REF?.triangles && meas.triangles ? Math.sqrt(meas.triangles / REF.triangles) : 1);
    rt.base = round((ref?.[L]?.rtBase ?? 0) * ratio('rays') * rtScene);
    for (const k of Object.keys(RT_PASSES)) {
      const add = refAt(L, k, 'rt') * P * ratio('rays') * rtScene;
      const saves = Object.entries(RT_REPLACES[k]).reduce((a, [g, f]) => a + (groups[g] || 0) * f, 0);
      rt[k] = { ms: round(add), saves: round(saves), net: round(add - saves) };
    }
    out.levels[L] = { pixels: round(P), total: round(base), groups: Object.fromEntries(Object.entries(groups).map(([g, v]) => [g, round(v)])), rt };
  }
  return out;
}

export function choose(pred, B, { minQuality = 'low', maxQuality = 'ultra', rayTracing = true, extrasOn = {} } = {}) {
  const levels = LEVELS.slice(LEVELS.indexOf(minQuality), LEVELS.indexOf(maxQuality) + 1).reverse();
  let level = levels[levels.length - 1], total = pred.levels[level].total;
  const values = {}, drops = [];
  for (const L of levels) if (pred.levels[L].total <= B) { level = L; total = pred.levels[L].total; break; }
  if (total > B) for (const [key, gs] of [['volumetrics', ['volumetric']], ['ao', ['ao']], ['gi', ['gi', 'giGather']]]) {
    if (!extrasOn[key] || total <= B) continue;
    const ms = gs.reduce((t, g) => t + (pred.levels[level].groups[g] || 0), 0);
    if (ms > 0.2) { values[key] = false; total -= ms; drops.push(key); }
  }
  const rt = [];
  if (rayTracing && total <= B) for (const k of ['trace', 'gi', 'reflect', 'surface']) {
    if (Array.isArray(rayTracing) && !rayTracing.includes(k)) continue;
    const net = (pred.levels[level].rt[k]?.net ?? Infinity) + (rt.length ? 0 : pred.levels[level].rt.base || 0);
    if (pred.levels[level].rt[k]?.ms > 0 && total + net <= B) { total += net; rt.push(k); }
  }
  return { level, total: round(total), drops, rt, values };
}

export async function calibrate(e, api) {
  const r = e.renderer, out = { machine: '', scene: e.gameName, size: [r.display?.[0], r.display?.[1]], scores: null, levels: {} };
  const scores = [];
  for (let i = 0; i < 3; i++) scores.push(await hardwareScores(e));
  out.scores = Object.fromEntries(['fill', 'compute', 'bandwidth', 'rays'].map((k) => [k, median(scores.map((s) => s[k]))]));
  const f0 = structuredClone(r.features), q0 = r.qualityName;
  for (const L of LEVELS) {
    r.setQuality(L); r.setFeatures({ ao: true, rayTracing: false });
    await api.idle(4);
    const m = await measureScene(e, 10);
    const groups = {};
    for (const [g, G] of Object.entries(GROUPS)) if (m.groups[g] > 0.005) groups[g] = round(G.pixel ? m.groups[g] / m.pixels : m.groups[g]);
    r.setFeatures({ rayTracing: true });
    await api.idle(4);
    const t = await measureScene(e, 10), rt = {};
    for (const k of Object.keys(RT_PASSES)) if (t.rt[k] > 0.005) rt[k] = round(t.rt[k] / t.pixels);
    out.levels[L] = { pixels: round(m.pixels), totalMs: round(m.total), groups, rt, rtTotalMs: round(t.total) };
    r.setFeatures({ rayTracing: false });
  }
  r.setQuality(q0); r.setFeatures({ ao: f0.ao, rayTracing: f0.rayTracing });
  return out;
}
