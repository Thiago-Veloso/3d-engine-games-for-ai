const COUNTED = { createRenderPipeline: 'pipelines', createComputePipeline: 'pipelines', createShaderModule: 'shaders', createTexture: 'textures', createBuffer: 'buffers' };

export class Telemetry {
  constructor(e, { endpoint = '/__telemetry', every = 2000, hitchMs = 33 } = {}) {
    this.e = e; this.endpoint = endpoint; this.every = every; this.hitchMs = hitchMs;
    this.id = Math.random().toString(36).slice(2, 10);
    this.count = { pipelines: 0, shaders: 0, textures: 0, buffers: 0, uploadBytes: 0 };
    this.frames = []; this.hitches = []; this.last = null; this.prev = null; this.sent = performance.now(); this.lastFrameAt = 0;
    this.instrument(e.renderer.device);
    const frame = e.frame.bind(e);
    e.frame = (dt) => this.wrap(frame, dt);
    this.timer = setInterval(() => this.flush(), every);
    addEventListener('pagehide', () => this.flush(true));
  }
  instrument(d) {
    for (const [name, key] of Object.entries(COUNTED)) {
      const f = d[name].bind(d);
      d[name] = (...a) => { this.count[key]++; return f(...a); };
    }
    const q = d.queue, wb = q.writeBuffer.bind(q), wt = q.writeTexture.bind(q);
    q.writeBuffer = (b, off, data, dOff, size) => { this.count.uploadBytes += size ?? (data.byteLength - (dOff || 0) * (data.BYTES_PER_ELEMENT || 1)); return wb(b, off, data, dOff, size); };
    q.writeTexture = (dst, data, layout, size) => { this.count.uploadBytes += data.byteLength || 0; return wt(dst, data, layout, size); };
  }
  probe() {
    const e = this.e, st = (e.streams || []).reduce((a, s) => { a.loads += s.stats.loads; a.unloads += s.stats.unloads; return a; }, { loads: 0, unloads: 0 });
    return { ...this.count, staticRebuilds: e.renderer.stats?.rebuilds || 0, texgen: e.renderer.texgen?.gpuJobs || 0, textureJobs: e.textures?.done || 0, assets: e.assets?.info.length || 0, lods: e.assets?.lodJobs?.size || 0,
      streamLoads: st.loads, streamUnloads: st.unloads, heap: performance.memory?.usedJSHeapSize || 0 };
  }
  wrap(frame, dt) {
    const start = performance.now(), interval = this.lastFrameAt ? start - this.lastFrameAt : 0, before = this.probe();
    frame(dt);
    const end = performance.now(), after = this.probe();
    this.lastFrameAt = start;
    const work = {};
    for (const k of Object.keys(after)) {
      if (k === 'heap' || after[k] === before[k]) continue;
      if (k === 'uploadBytes') { if (after[k] - before[k] >= 1048576) work.uploadMB = +((after[k] - before[k]) / 1048576).toFixed(1); }
      else work[k] = after[k] - before[k];
    }
    const cur = { t: +(start / 1000).toFixed(2), interval, cpuMs: end - start, work, heapBefore: before.heap, heapAfter: after.heap };
    if (interval) this.frames.push(interval);
    if (interval > this.hitchMs) {
      const p = this.prev, causes = { ...(p?.work || {}) };
      for (const [k, v] of Object.entries(cur.work)) causes[k] = (causes[k] || 0) + v;
      if (p && p.heapAfter && before.heap && p.heapAfter - before.heap > 1048576) causes.gcMB = +((p.heapAfter - before.heap) / 1048576).toFixed(1);
      if (p && p.cpuMs > this.hitchMs * 0.5) causes.longFrameMs = +p.cpuMs.toFixed(1);
      if (document.hidden) causes.hidden = true;
      const c = this.e.camera;
      this.hitches.push({ t: cur.t, ms: +interval.toFixed(1), cpuMs: +(p?.cpuMs || 0).toFixed(1), causes: Object.keys(causes).length ? causes : { unknown: true }, at: c.position.map((v) => +v.toFixed(1)) });
      if (this.hitches.length > 200) this.hitches.shift();
    }
    this.prev = cur;
  }
  report() {
    const f = this.frames.slice().sort((a, b) => a - b), at = (q) => (f.length ? +f[Math.min(f.length - 1, Math.floor(f.length * q))].toFixed(2) : null);
    const e = this.e, s = e.renderer.stats || {};
    return { id: this.id, game: e.gameName, url: location.pathname + location.search, userAgent: navigator.userAgent, t: +(performance.now() / 1000).toFixed(1), seconds: +((performance.now() - this.sent) / 1000).toFixed(1),
      frames: f.length, frameMs: { median: at(0.5), p95: at(0.95), p99: at(0.99), max: f.length ? +f[f.length - 1].toFixed(1) : null }, hitches: this.hitches.splice(0),
      gpuMs: s.gpuTiming ? +s.gpuMs.toFixed(2) : null, cpuMs: +(s.cpuMs || 0).toFixed(2), draws: s.draws, triangles: s.triangles, quality: e.renderer.qualityName, resolution: [s.width, s.height],
      camera: e.camera.position.map((v) => +v.toFixed(1)), mode: e.player?.mode, hidden: document.hidden };
  }
  flush(beacon = false) {
    if (!this.frames.length && !this.hitches.length) return;
    const body = JSON.stringify(this.report());
    this.frames = []; this.sent = performance.now();
    try { if (beacon && navigator.sendBeacon) navigator.sendBeacon(this.endpoint, body); else fetch(this.endpoint, { method: 'POST', body, keepalive: true }).catch(() => {}); } catch {}
  }
  stop() { clearInterval(this.timer); this.flush(); }
}
