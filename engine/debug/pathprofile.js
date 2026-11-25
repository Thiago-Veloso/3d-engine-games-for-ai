import { DEG } from '../core/math.js';

const COUNTED = { createRenderPipeline: 'pipelines', createRenderPipelineAsync: 'pipelines', createComputePipeline: 'pipelines', createComputePipelineAsync: 'pipelines', createShaderModule: 'shaders', createTexture: 'textures', createBuffer: 'buffers' };

function counters(e) {
  if (e.hitchCounters) return e.hitchCounters;
  const c = e.hitchCounters = { pipelines: 0, shaders: 0, textures: 0, buffers: 0, uploadBytes: 0 }, d = e.renderer.device;
  for (const [name, key] of Object.entries(COUNTED)) {
    if (typeof d[name] !== 'function') continue;
    const f = d[name].bind(d);
    d[name] = (...a) => { c[key]++; return f(...a); };
  }
  const q = d.queue, wb = q.writeBuffer.bind(q), wt = q.writeTexture.bind(q);
  q.writeBuffer = (b, off, data, dOff, size) => { c.uploadBytes += size ?? (data.byteLength - (dOff || 0) * (data.BYTES_PER_ELEMENT || 1)); return wb(b, off, data, dOff, size); };
  q.writeTexture = (dst, data, layout, size) => { c.uploadBytes += data.byteLength || 0; return wt(dst, data, layout, size); };
  return c;
}

function probe(e, c) {
  const r = e.renderer, s = r.stats || {}, st = (e.streams || []).reduce((a, x) => { a.loads += x.stats?.loads || 0; a.unloads += x.stats?.unloads || 0; return a; }, { loads: 0, unloads: 0 });
  return { ...c, syncCompiles: r.compiles?.sync || 0, texgen: r.texgen?.gpuJobs || 0, textureJobs: e.textures?.done || 0, imageJobs: r.images?.done || 0, staticRebuilds: s.rebuilds || 0, regionBuilds: s.regionBuilds || 0,
    streamLoads: st.loads, streamUnloads: st.unloads, lods: e.assets?.lodJobs?.size || 0, assets: e.assets?.info?.length || 0, heap: performance.memory?.usedJSHeapSize || 0 };
}

const CAUSE = {
  pipelines: 'pipeline compile', shaders: 'pipeline compile', syncCompiles: 'pipeline compile', textures: 'texture build', texgen: 'texture build', textureJobs: 'texture build', imageJobs: 'texture build',
  streamLoads: 'streaming', streamUnloads: 'streaming', regionBuilds: 'streaming', staticRebuilds: 'static rebuild', lods: 'lod build', assets: 'asset build', buffers: 'upload', uploadMB: 'upload', gcMB: 'GC',
};

function pose(keys, t) {
  let j = 0; while (j < keys.length - 2 && t > keys[j + 1].t) j++;
  const a = keys[j], b = keys[Math.min(j + 1, keys.length - 1)], f = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0, L = (x, y) => x + (y - x) * f;
  const out = { position: a.position.map((v, k) => L(v, b.position[k])), segment: j };
  if (a.target) out.target = a.target.map((v, k) => L(v, (b.target || a.target)[k]));
  else { let dy = (b.yaw ?? a.yaw ?? 0) - (a.yaw ?? 0); dy -= 360 * Math.round(dy / 360); out.yaw = (a.yaw ?? 0) + dy * f; out.pitch = L(a.pitch ?? 0, b.pitch ?? a.pitch ?? 0); }
  return out;
}

const pct = (sorted, q) => (sorted.length ? +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))].toFixed(2) : null);
const stat = (list) => { const s = list.slice().sort((a, b) => a - b); return { p50: pct(s, 0.5), p95: pct(s, 0.95), p99: pct(s, 0.99), max: s.length ? +s[s.length - 1].toFixed(2) : null }; };

export async function profilePath(e, api, { keys, laps = 1, hitchMs = null, timeoutMs = 600000 } = {}) {
  if (!keys?.length) throw new Error('profilePath needs keys: [{ t, position, target | yaw, pitch }]');
  keys = keys.map((k, i) => ({ ...k, t: k.t ?? i })).sort((a, b) => a.t - b.t);
  const r = e.renderer, cam = e.camera, c = counters(e), duration = Math.max(1e-3, keys[keys.length - 1].t), total = duration * Math.max(1, laps);
  const wasEnabled = e.player.enabled, wasMode = e.player.mode, frames = [];
  let start = null, last = null, prev = probe(e, c), cur = null, lapOf = 0;
  const apply = (t) => {
    const p = pose(keys, t % duration === 0 && t > 0 ? duration : t % duration);
    cam.position = p.position.slice();
    if (p.target) cam.lookAt(p.target); else { cam.yaw = p.yaw * DEG; cam.pitch = p.pitch * DEG; }
    return p.segment;
  };
  e.player.enabled = false; e.player.mode = 'fly';
  const render = r.render, frame = e.frame;
  r.render = function (world, camera, ...rest) { if (start !== null && cur) cur.segment = apply(cur.t); return render.call(this, world, camera, ...rest); };
  let done;
  const finished = new Promise((res) => (done = res));
  e.frame = (dt) => {
    const now = performance.now();
    if (start === null) { start = now; last = now; apply(0); }
    const t = (now - start) / 1000;
    lapOf = Math.min(Math.max(1, laps) - 1, Math.floor(t / duration));
    cur = { t: Math.min(t, total), interval: now - last, lap: lapOf };
    last = now;
    const before = probe(e, c);
    frame(dt);
    const after = probe(e, c);
    cur.cpuMs = performance.now() - now;
    cur.gpuMs = r.stats?.gpuTiming ? r.stats.gpuMs : null;
    cur.at = cam.position.slice(); cur.yaw = cam.yaw / DEG; cur.pitch = cam.pitch / DEG;
    const work = {};
    for (const k of Object.keys(after)) {
      if (k === 'heap' || after[k] === before[k]) continue;
      if (k === 'uploadBytes') { if (after[k] - before[k] >= 1048576) work.uploadMB = +((after[k] - before[k]) / 1048576).toFixed(1); }
      else work[k] = after[k] - before[k];
    }
    if (prev.heap && before.heap && prev.heap - before.heap > 1048576) work.gcMB = +((prev.heap - before.heap) / 1048576).toFixed(1);
    if (before.heap && after.heap && before.heap - after.heap > 1048576) work.gcMB = +((work.gcMB || 0) + (before.heap - after.heap) / 1048576).toFixed(1);
    cur.work = work; prev = after;
    if (frames.length || cur.interval > 0) frames.push(cur);
    if (t >= total) done();
  };
  const timer = setTimeout(() => done(), timeoutMs);
  try { await finished; } finally {
    clearTimeout(timer); e.frame = frame; r.render = render; e.player.enabled = wasEnabled; e.player.mode = wasMode;
  }
  const list = frames.slice(1), intervals = list.map((f) => f.interval), median = stat(intervals).p50 || 16.7;
  const limit = hitchMs ?? Math.max(1000 / 30 - 0.5, median * 2, median + 8);
  const hitches = [], causes = {};
  list.forEach((f, i) => {
    if (f.interval <= limit) return;
    const p = list[i - 1], w = { ...(p?.work || {}) };
    for (const [k, v] of Object.entries(f.work)) w[k] = +((w[k] || 0) + v).toFixed(1);
    const why = [...new Set(Object.keys(w).map((k) => CAUSE[k]).filter(Boolean))];
    if (!why.length) why.push((p?.cpuMs || 0) > limit * 0.5 ? 'cpu (game or engine code)' : 'unknown (GPU, browser or driver)');
    for (const k of why) { const x = causes[k] || (causes[k] = { count: 0, ms: 0 }); x.count++; x.ms = +(x.ms + f.interval).toFixed(1); }
    hitches.push({ t: +f.t.toFixed(2), lap: f.lap + 1, ms: +f.interval.toFixed(1), cpuMs: +(p?.cpuMs || 0).toFixed(1), at: f.at.map((v) => +v.toFixed(1)), yaw: +f.yaw.toFixed(0), pitch: +f.pitch.toFixed(0), segment: f.segment ?? null, causes: why, work: w });
  });
  const lapsOut = Array.from({ length: Math.max(1, laps) }, (_, k) => { const l = list.filter((f) => f.lap === k); return { lap: k + 1, frames: l.length, frameMs: stat(l.map((f) => f.interval)), hitches: hitches.filter((h) => h.lap === k + 1).length }; });
  const segments = keys.slice(0, -1).map((k, i) => {
    const l = list.filter((f) => f.segment === i);
    return { segment: i, from: k.position.map((v) => +v.toFixed(1)), to: keys[i + 1].position.map((v) => +v.toFixed(1)), frames: l.length, frameMs: stat(l.map((f) => f.interval)), gpuMs: l.some((f) => f.gpuMs !== null) ? stat(l.filter((f) => f.gpuMs !== null).map((f) => f.gpuMs)).p95 : null, hitches: hitches.filter((h) => h.segment === i).length };
  });
  const gpu = list.filter((f) => f.gpuMs !== null).map((f) => f.gpuMs);
  return { seconds: +(total).toFixed(2), laps: Math.max(1, laps), frames: list.length, hitchMs: +limit.toFixed(1), frameMs: stat(intervals), cpuMs: stat(list.map((f) => f.cpuMs)), gpuMs: gpu.length ? stat(gpu) : null,
    hitchCount: hitches.length, causes, hitches: hitches.sort((a, b) => b.ms - a.ms), lapsMeasured: lapsOut, segments: segments.length > 1 && segments.length <= 64 ? segments : undefined };
}
