import { warn } from '../core/validate.js';

export const LEVELS = ['low', 'medium', 'high', 'ultra'];
const RT_GROUPS = { trace: ['rtTrace', 'rtDenoise'], reflect: ['rtReflect', 'rtReflectDenoise', 'rtWater'], gi: ['rtGI', 'rtGIDenoise'], surface: ['rtSurface', 'rtSurfaceDenoise'] };
const RT_EFFECTS = [
  ['rtShadows', 'shadows', 'Ray-traced shadows', 'trace'],
  ['rtAO', 'ao', 'Ray-traced ambient occlusion', 'trace'],
  ['rtLights', 'lights', 'Ray-traced light shadows', 'trace'],
  ['rtReflections', 'reflections', 'Ray-traced reflections', 'reflect'],
  ['rtGI', 'gi', 'Ray-traced bounce light', 'gi'],
  ['rtRefraction', 'refraction', 'Ray-traced refraction', 'surface'],
  ['rtColoredShadows', 'coloredShadows', 'Colored shadows', 'surface'],
  ['rtTranslucency', 'translucency', 'Ray-traced translucency', 'surface'],
];
export const RT_SETTINGS = RT_EFFECTS.map((x) => x[0]);
const RT_VALUE = { trace: 3, gi: 2, reflect: 1.5, surface: 1 };
const DROP_GROUPS = [...Object.keys(RT_GROUPS).map((g) => ({ id: 'rt:' + g, keys: RT_EFFECTS.filter((x) => x[3] === g).map((x) => x[0]), passes: RT_GROUPS[g], value: RT_VALUE[g] })),
  { id: 'volumetrics', keys: ['volumetrics'], passes: ['volumetric'] }, { id: 'reflections', keys: ['reflections'], passes: [] }, { id: 'ao', keys: ['ao'], passes: ['ao'] }, { id: 'contactShadows', keys: ['contactShadows'], passes: [] }];
const median = (a) => { if (!a.length) return null; const s = Array.from(a).sort((x, y) => x - y); return s[s.length >> 1]; };
const pct = (s, q) => (s.length ? +s[Math.min(s.length - 1, Math.floor(s.length * q))].toFixed(2) : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round2 = (x) => Math.round(x * 100) / 100;

class Emitter {
  on(event, fn) { const m = this.handlers || (this.handlers = new Map()); if (!m.has(event)) m.set(event, new Set()); m.get(event).add(fn); return () => this.off(event, fn); }
  off(event, fn) { this.handlers?.get(event)?.delete(fn); }
  emit(event, data) { for (const fn of this.handlers?.get(event) || []) { try { fn(data); } catch (err) { console.error(err); } } }
}

export class Settings extends Emitter {
  constructor(engine) {
    super();
    this.e = engine; this.key = null; this.costs = {}; this.optionCosts = {};
    this.defs = this.build();
    this.capture();
  }

  get r() { return this.e.renderer; }
  F() { return this.r.pendingFeatures || this.r.features; }

  capture() {
    const F = this.F();
    this.game = structuredClone({ ao: F.ao, ssr: F.ssr, gi: F.gi, contactShadows: F.contactShadows, rayTracing: F.rayTracing, resolution: F.resolution });
    this.defaults = this.values();
    return this.defaults;
  }

  gameValue(k) { const v = this.game[k]; return v && typeof v === 'object' ? v : true; }
  gameResolution() {
    const R = this.game.resolution;
    if (!R || R.mode === 'quality') return 'quality';
    return { [R.mode]: R[R.mode], min: R.min, max: R.max };
  }

  build() {
    const e = this.e, r = () => this.r, F = () => this.F(), quality = () => r().pendingQuality || r().qualityName;
    const toggle = (key, feature, label, passes, available) => ({ key, label, options: [false, true], passes, available,
      get: () => !!F()[feature] && F()[feature] !== false, set: (v, o) => r().setFeatures({ [feature]: v ? this.gameValue(feature) : false }, o) });
    const part = (key, label, passes, restart) => ({ key, label, options: LEVELS, passes, restart, get: () => r().qParts?.[key] || quality(), set: (v, o) => r().setQualityParts({ [key]: v }, o) });
    const rtScale = () => (this.rtScale === undefined || this.rtScale === 'auto' ? null : this.rtScale);
    return [
      { key: 'quality', label: 'Quality', options: LEVELS, get: quality, set: (v, o) => { r().qParts = {}; return r().setQuality(v, o); } },
      { key: 'resolution', label: 'Render resolution', options: ['auto', 1, 0.85, 0.75, 0.67, 0.5], range: [0.25, 1],
        get: () => { const R = F().resolution; return R && R.mode === 'scale' ? R.scale : 'auto'; },
        set: (v, o) => r().setFeatures({ resolution: v === 'auto' ? this.gameResolution() : v }, o) },
      { key: 'upscale', label: 'Upscaling', options: ['browser', 'sharp', 'temporal'], passes: ['upscale'], get: () => F().resolution?.upscale || 'browser', set: (v, o) => r().setFeatures({ resolution: { upscale: v } }, o) },
      { key: 'antialias', label: 'Anti-aliasing', options: ['msaa', 'taa', 'none'], passes: ['taa'], get: () => F().antialias, set: (v, o) => r().setFeatures({ antialias: v }, o) },
      ...RT_EFFECTS.map(([key, eff, label, group]) => ({ key, label, options: [false, true], passes: RT_GROUPS[group], group: 'rayTracing',
        get: () => !!(F().rayTracing && F().rayTracing[eff]),
        set: (v, o) => {
          const cur = F().rayTracing, val = v ? (this.game.rayTracing?.[eff] && typeof this.game.rayTracing[eff] === 'object' ? this.game.rayTracing[eff] : true) : false;
          if (!cur && !v) return;
          return r().setFeatures({ rayTracing: cur ? { [eff]: val } : { [eff]: val, ...(rtScale() ? { scale: rtScale() } : {}) } }, o);
        } })),
      { key: 'rtScale', label: 'Ray tracing resolution', options: ['auto', 0.25, 0.5, 0.75, 1], range: [0.1, 1],
        get: () => this.rtScale ?? (F().rayTracing?.scale ?? 'auto'),
        set: (v, o) => { this.rtScale = v; if (F().rayTracing) return r().setFeatures({ rayTracing: { scale: rtScale() } }, o); } },
      part('shadows', 'Shadows', ['shadows', 'lightShadows']),
      toggle('contactShadows', 'contactShadows', 'Contact shadows'),
      toggle('ao', 'ao', 'Ambient occlusion', ['ao'], () => !!r().q.ao),
      toggle('reflections', 'ssr', 'Screen-space reflections', null, () => !!r().q.ssr),
      toggle('gi', 'gi', 'Bounce light', ['giTrace', 'giBlend', 'giGather']),
      { key: 'volumetrics', label: 'Volumetric fog and light', options: [false, true], passes: ['volumetric'], available: () => !!r().volume,
        get: () => F().volumetric !== false, set: (v, o) => r().setFeatures({ volumetric: v }, o) },
      part('textures', 'Textures', null, true),
      { key: 'frameCap', label: 'Frame rate cap', options: [0, 30, 60], range: [10, 240], get: () => e.frameCap || 0, set: (v) => e.setFrameCap(v) },
      { key: 'pacing', label: 'Frame pacing', options: ['free', 'even'], get: () => e.pacing || 'free', set: (v) => { e.pacing = v; } },
    ];
  }

  def(key) { return this.defs.find((d) => d.key === key); }
  get(key) { const d = this.def(key); return d ? d.get() : undefined; }
  values() { return Object.fromEntries(this.defs.map((d) => [d.key, d.get()])); }

  valid(d, v) {
    if (d.options.includes(v)) return v;
    if (d.options.includes(true) && (v === 0 || v === 1 || v === 'on' || v === 'off')) return v === 1 || v === 'on';
    if (d.key === 'frameCap' && (v === false || v === null)) return 0;
    if (d.range && typeof v === 'number' && Number.isFinite(v)) return Math.min(d.range[1], Math.max(d.range[0], v));
    warn(`settings.${d.key}: ${JSON.stringify(v)} is not one of ${d.options.map((o) => JSON.stringify(o)).join(', ')}${d.range ? ` or a number in ${d.range.join('..')}` : ''}`);
    return undefined;
  }

  setOne(d, value, { source = 'player' } = {}) {
    const v = this.valid(d, value);
    if (v === undefined) return false;
    const previous = d.get();
    if (previous === v) return false;
    d.set(v, { defer: !!this.e.running && !!this.e.ready });
    this.emit('change', { key: d.key, value: v, previous, source });
    return true;
  }

  set(key, value, opts = {}) {
    if (key && typeof key === 'object') {
      opts = value || {};
      for (const k of Object.keys(key)) if (!this.def(k)) warn(`settings: unknown setting "${k}" (use ${this.defs.map((d) => d.key).join(', ')})`);
      for (const d of this.defs) if (d.key in key) this.setOne(d, key[d.key], opts);
    } else {
      const d = this.def(key);
      if (!d) { warn(`settings: unknown setting "${key}" (use ${this.defs.map((x) => x.key).join(', ')})`); return undefined; }
      this.setOne(d, value, opts);
    }
    if (opts.save !== false && this.key) this.save();
    return key && typeof key === 'object' ? this.values() : this.get(key);
  }

  list() {
    return this.defs.map((d) => {
      const o = { key: d.key, label: d.label, options: d.options.slice(), value: d.get(), default: this.defaults?.[d.key], available: d.available ? d.available() : true, cost: this.cost(d) };
      if (d.range) o.range = d.range.slice();
      if (d.group) o.group = d.group;
      if (d.restart) o.restart = true;
      if (this.optionCosts[d.key]) o.optionCosts = { ...this.optionCosts[d.key] };
      return o;
    });
  }

  cost(d) {
    const s = this.r.stats, v = d.get();
    if (d.passes && s.gpuTiming && s.passes && v && v !== 'browser' && v !== 'msaa') {
      const ms = d.passes.reduce((a, p) => a + (s.passes[p] || 0), 0);
      if (ms > 0.005) return +ms.toFixed(2);
    }
    return this.costs[d.key] ?? null;
  }

  record(m) {
    const P = m?.passes || this.r.stats.passes || {};
    for (const d of this.defs) {
      const v = d.get();
      if (!d.passes || !v || v === 'browser' || v === 'msaa') continue;
      const ms = d.passes.reduce((a, p) => a + (P[p] || 0), 0);
      if (ms > 0.005) this.costs[d.key] = +ms.toFixed(2);
    }
    if (m && !this.F().rayTracing) {
      (this.optionCosts.quality ||= {})[this.get('quality')] = +m.ms.toFixed(2);
      (this.optionCosts.resolution ||= {})[this.get('resolution')] = +m.ms.toFixed(2);
    }
  }

  async measure(frames = 60) {
    const r = this.r, t0 = r.timing;
    r.timing = true;
    await engineFrames(this.e, frames);
    this.record();
    r.timing = t0;
    return this.list();
  }

  persist(key) {
    this.key = key || null;
    const rec = this.read();
    if (rec?.values) this.set(rec.values, { source: 'restore', save: false });
    return rec;
  }
  read() { if (!this.key) return null; try { return JSON.parse(localStorage.getItem(this.key) || 'null'); } catch { return null; } }
  write(patch) { if (!this.key) return false; try { localStorage.setItem(this.key, JSON.stringify({ v: 1, ...(this.read() || {}), ...patch })); return true; } catch { return false; } }
  save() { return this.write({ values: this.values(), costs: this.costs }); }
  load() { const rec = this.read(); if (rec?.values) this.set(rec.values, { source: 'restore', save: false }); return rec?.values || null; }
  reset() { return this.set(this.defaults, { source: 'reset' }); }
  forget() { if (this.key) try { localStorage.removeItem(this.key); } catch {} }
}

function engineFrames(e, n) {
  const end = e.frames + n;
  return new Promise((res) => { const f = () => (e.frames >= end || e.failed || !e.running ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); });
}

export class Performance extends Emitter {
  constructor(engine) {
    super();
    this.e = engine;
    this.opts = { target: 60, auto: false, watch: false, cap: false, pacing: 'even', headroom: 0.2, rayTracing: true, minQuality: 'low', maxQuality: 'ultra', minResolution: 0.5, hitchMs: null, force: false };
    this.state = 'idle';
    this.ring = new Float32Array(600); this.ringN = 0; this.frames = 0;
    this.hitches = []; this.hitchCount = 0;
    this.steps = []; this.locked = new Set(); this.upWait = 10; this.win = { iv: [], cpu: [] }; this.over = 0; this.under = 0; this.cool = 0;
    this.jobs = [];
    this.skipUntil = 0;
  }

  get settings() { return this.e.scene.settings; }
  get budget() { return 1000 / this.opts.target; }

  configure(o = {}) {
    const O = this.opts;
    Object.assign(O, o);
    if (!(O.target > 0)) { warn(`performance.target: ${O.target} must be a frame rate such as 30 or 60`); O.target = 60; }
    if (!LEVELS.includes(O.minQuality)) O.minQuality = 'low';
    if (!LEVELS.includes(O.maxQuality)) O.maxQuality = 'ultra';
    if (o.cap !== undefined || (o.target !== undefined && O.cap)) this.e.setFrameCap(O.cap ? (O.cap === true ? O.target : Number(O.cap)) : 0, O.cap ? O.pacing : undefined);
    else if (o.pacing) this.e.pacing = o.pacing;
    if (o.key !== undefined) this.record = this.settings.persist(o.key);
    if (O.watch) { this.timing0 ??= this.e.renderer.timing; this.e.renderer.timing = true; }
    if (O.auto && this.e.ready && o.auto !== undefined) this.start();
    return this;
  }

  fingerprint() {
    const a = this.e.gpu?.adapter?.info || {}, dpr = window.devicePixelRatio || 1;
    return [a.vendor, a.architecture, a.device, a.description, navigator.hardwareConcurrency, Math.round(screen.width * dpr) + 'x' + Math.round(screen.height * dpr)].join('|');
  }

  start() {
    if (!this.opts.auto || this.state === 'tuning') return this.tuning || null;
    const rec = this.settings.read();
    if (!this.opts.force && rec?.tune && rec.tune.target === this.opts.target && rec.tune.fingerprint === this.fingerprint()) {
      this.result = rec.tune; this.state = 'restored';
      this.emit('tuned', { ...this.result, restored: true });
      return null;
    }
    return this.tune();
  }

  tune(opts = {}) {
    if (this.tuning) return this.tuning;
    if (opts.force !== undefined) this.opts.force = opts.force;
    this.tuning = this.runTune().finally(() => { this.tuning = null; });
    return this.tuning;
  }

  async waitSettled(maxMs = 30000) {
    const e = this.e, r = e.renderer, t0 = performance.now();
    while (performance.now() - t0 < maxMs && !e.failed) {
      const rtStarting = r.features.rayTracing && (!r.rt || !r.rt.warm() || r.rayTracingState() === 'starting');
      if (!r.pendingFeatures && !r.pendingQuality && !r.pipelinesPending() && !e.textures.busy && !rtStarting) break;
      await sleep(50);
    }
    const t1 = performance.now();
    while (performance.now() - t1 < 20000 && r.lightingSettling?.() && !e.failed) await sleep(50);
  }

  async sample(frames = 40) {
    const e = this.e, r = e.renderer, dev = r.device;
    await this.waitSettled();
    this.collect = { cpu: [], iv: [] };
    await engineFrames(e, 12);
    const live = this.collect; this.collect = null;
    const was = e.running, cpu = [], pairs = [];
    e.running = false;
    try {
      const draw = () => { const c0 = performance.now(); r.render(e.world, e.camera, e.env, e.canvas, 1 / 60, 0); cpu.push(performance.now() - c0); };
      await dev.queue.onSubmittedWorkDone();
      for (let i = 0; i < 4; i++) { draw(); draw(); await dev.queue.onSubmittedWorkDone(); }
      cpu.length = 0; r.gpuSamples = [];
      for (let i = 0; i < frames / 2 && !e.failed; i++) { const t0 = performance.now(); draw(); draw(); await dev.queue.onSubmittedWorkDone(); pairs.push((performance.now() - t0) / 2); }
      await dev.queue.onSubmittedWorkDone(); await sleep(30);
    } finally { e.running = was; e.lastT = performance.now(); }
    const frame = median(pairs) ?? 0, renderCpu = median(cpu) ?? 0, gameCpu = median(live.cpu) ?? renderCpu;
    const gpu = r.tsQuery && r.gpuSamples.length >= 5 ? median(r.gpuSamples) : null;
    const m = { ms: Math.max(gpu ?? frame, gameCpu, renderCpu), frame, gpu, cpu: Math.max(gameCpu, renderCpu), passes: { ...(r.stats.passes || {}) }, scale: r.resScale, pixels: r.w * r.h };
    m.holds = (B) => m.ms <= B;
    this.settings.record(m);
    return m;
  }

  describe() {
    const v = this.settings.values(), rt = RT_SETTINGS.filter((k) => v[k]).map((k) => k.slice(2)).join('+') || 'off';
    return `${v.quality} res ${v.resolution === 'auto' ? 'auto' : Math.round(v.resolution * 100) + '%'} rt ${rt} aa ${v.antialias}`;
  }

  async runTune() {
    const e = this.e, r = e.renderer, S = this.settings, O = this.opts, B = this.budget * (1 - O.headroom);
    this.state = 'tuning'; this.emit('tuning', { target: O.target, budgetMs: +B.toFixed(2) });
    const cap0 = e.frameCap, timing0 = r.timing;
    e.frameCap = 0; r.timing = true;
    const log = this.log = [], set = (vals) => S.set(vals, { source: 'tune', save: false });
    const measure = async (why) => { const m = await check(why); if (!m.holds(B)) return m; const again = await check(why + ' (again)'); return again.ms > m.ms ? again : m; };
    const check = async (why) => { const m = await this.sample(); log.push({ why, settings: this.describe(), ms: +m.ms.toFixed(2), frame: +m.frame.toFixed(2), gpu: m.gpu != null ? +m.gpu.toFixed(2) : null, cpu: +m.cpu.toFixed(2), pixels: m.pixels }); return m; };
    const rtAllowed = O.rayTracing === false ? [] : RT_EFFECTS.filter((x) => O.rayTracing === true || (Array.isArray(O.rayTracing) && O.rayTracing.includes(x[1]))).map((x) => x[0]);
    const levels = LEVELS.slice(LEVELS.indexOf(O.minQuality), LEVELS.indexOf(O.maxQuality) + 1).reverse();
    const off = Object.fromEntries(RT_SETTINGS.map((k) => [k, false]));
    let held = false, m = null, best = null;
    try {
      for (let i = 0; i < levels.length && !held; i++) {
        set({ quality: levels[i], resolution: 'auto', ...off });
        m = await measure('quality ' + levels[i]);
        if (m.holds(B)) { held = true; best = S.values(); }
        else if (m.ms > B * 2.2 && levels[i + 1] === 'high' && levels.includes('medium')) i++;
        else if (levels[i] === 'medium' || (i === levels.length - 1 && levels[i] !== 'low')) {
          for (const g of this.dropOrder(m.passes, DROP_GROUPS.filter((x) => !x.id.startsWith('rt:')))) {
            set(Object.fromEntries(g.keys.map((k) => [k, false])));
            m = await measure('off ' + g.id);
            if (m.holds(B)) { held = true; best = S.values(); break; }
          }
        }
      }
      if (held && rtAllowed.length && m.holds(B * 0.9)) {
        set(Object.fromEntries(rtAllowed.map((k) => [k, true])));
        let rm = await measure('ray tracing');
        while (!rm.holds(B)) {
          const on = DROP_GROUPS.filter((g) => g.id.startsWith('rt:') && g.keys.some((k) => S.get(k)));
          if (on.length <= 1) break;
          const g = this.dropOrder(rm.passes, on)[0];
          set(Object.fromEntries(g.keys.map((k) => [k, false])));
          rm = await measure('off ' + g.id);
        }
        if (rm.holds(B)) { m = rm; best = S.values(); } else set(best);
      }
      if (!held) {
        const auto = r.resScale, floor = Math.max(0.25, auto * O.minResolution);
        for (let k = 0; k < 6 && !m.holds(B) && r.resScale > floor + 0.005; k++) {
          set({ resolution: round2(Math.max(floor, Math.min(r.resScale * 0.95, r.resScale * Math.sqrt(B / m.ms) * 0.97))) });
          m = await measure('resolution');
        }
        held = m.holds(B); best = S.values();
      }
      if (best) set(best);
      await this.waitSettled();
      this.result = { target: O.target, budgetMs: +B.toFixed(2), held, ms: +m.ms.toFixed(2), gpuMs: m.gpu != null ? +m.gpu.toFixed(2) : null, cpuMs: +m.cpu.toFixed(2), gpuTiming: m.gpu != null,
        values: S.values(), summary: this.describe(), steps: log, fingerprint: this.fingerprint(), at: Date.now() };
      if (S.key) { S.save(); S.write({ tune: this.result }); }
      this.state = 'tuned';
      this.emit('tuned', this.result);
      return this.result;
    } catch (err) {
      this.state = 'failed'; console.error(err); throw err;
    } finally {
      e.frameCap = cap0; r.timing = this.opts.watch ? true : timing0;
      this.skipUntil = this.frames + 30;
    }
  }

  dropOrder(passes, groups) {
    const cost = (g) => g.passes.reduce((a, p) => a + (passes?.[p] || 0), 0);
    return groups.filter((g) => g.keys.some((k) => this.settings.get(k))).map((g, i) => ({ g, c: cost(g) / (g.value || 1), i })).sort((a, b) => b.c - a.c || a.i - b.i).map((x) => x.g);
  }

  frame(interval, cpu) {
    if (this.collect) { this.collect.cpu.push(cpu); this.collect.iv.push(interval); }
    if (this.jobs.length) this.runJobs(cpu);
    if (this.state === 'tuning' || !this.e.ready) return;
    this.frames++;
    if (this.frames <= this.skipUntil || document.hidden || interval <= 0) return;
    this.ring[this.ringN++ % this.ring.length] = interval;
    const hitchMs = this.opts.hitchMs || this.budget * 1.4;
    if (interval > hitchMs && this.frames > 30) this.hitch(interval);
    this.counters = this.probe();
    if (this.opts.watch) this.watch(interval, cpu);
  }

  probe() {
    const e = this.e, r = e.renderer, C = r.compiles || {};
    return { compiles: (C.sync || 0) + (C.async || 0), textures: (e.textures?.done || 0) + (r.images?.done || 0), rebuilds: r.stats?.rebuilds || 0, regions: r.stats?.regionBuilds || 0,
      streaming: (e.streams || []).reduce((a, s) => a + (s.stats?.loads || 0) + (s.stats?.unloads || 0), 0), heap: performance.memory?.usedJSHeapSize || 0 };
  }

  hitch(ms) {
    const a = this.counters, b = this.probe(), causes = [];
    if (a) {
      if (b.compiles > a.compiles) causes.push('pipeline compile');
      if (b.textures > a.textures) causes.push('texture build');
      if (b.rebuilds > a.rebuilds || b.regions > a.regions) causes.push('static rebuild');
      if (b.streaming > a.streaming) causes.push('streaming');
      if (a.heap && b.heap && a.heap - b.heap > 1048576) causes.push('GC');
    }
    const h = { t: +(performance.now() / 1000).toFixed(2), ms: +ms.toFixed(1), cause: causes.join(', ') || 'cpu or gpu' };
    this.hitchCount++; this.hitches.push(h); if (this.hitches.length > 20) this.hitches.shift();
    this.emit('hitch', h);
  }

  watch(interval, cpu) {
    const w = this.win, r = this.e.renderer, B = this.budget;
    w.iv.push(interval); w.cpu.push(cpu);
    if (w.iv.length < Math.max(20, Math.round(this.opts.target))) return;
    const fresh = r.tsQuery && r.stats.gpuTiming && (r.gpuSamples?.length || 0) - (this.gpuSeen || 0) >= 3, gpu = fresh ? median(r.gpuSamples.slice(this.gpuSeen || 0)) : null;
    this.gpuSeen = r.gpuSamples?.length || 0; if (this.gpuSeen > 200) { r.gpuSamples = []; this.gpuSeen = 0; }
    const mean = w.iv.reduce((a, b) => a + b, 0) / w.iv.length, cpuMed = median(w.cpu);
    w.iv.length = 0; w.cpu.length = 0;
    if (this.baseScale === undefined) this.baseScale = r.resScale;
    const over = mean > B * 1.1 || cpuMed > B * 0.95, under = !over && (gpu != null ? Math.max(gpu, cpuMed) < B * 0.7 : true);
    this.over = over ? this.over + 1 : 0; this.under = under ? this.under + 1 : 0;
    const now = performance.now();
    this.lastGpu = gpu;
    if (now < this.cool) return;
    if (this.over >= 2) { this.stepDown(); this.over = 0; this.cool = now + 2000; }
    else if (this.under >= this.upWait * (this.under && this.lastGpu === null ? 3 : 1)) { this.stepUp(); this.under = 0; this.cool = now + 3000; }
  }

  stepDown() {
    const S = this.settings, r = this.e.renderer, now = performance.now();
    if (this.lastUp && now - this.lastUp.at < 15000) { this.locked.add(this.lastUp.id); this.upWait = Math.min(120, this.upWait * 2); }
    this.lastUp = null;
    const floor = Math.max(0.25, (this.baseScale || r.resScale) * this.opts.minResolution);
    let to = null;
    if (r.resScale > floor + 0.005) to = { resolution: round2(Math.max(floor, r.resScale * 0.9)) };
    else {
      const g = this.dropOrder(r.stats.passes, DROP_GROUPS)[0];
      if (g) to = Object.fromEntries(g.keys.filter((k) => S.get(k)).map((k) => [k, false]));
      else { const q = LEVELS.indexOf(S.get('quality')); if (q > LEVELS.indexOf(this.opts.minQuality)) to = { quality: LEVELS[q - 1] }; }
    }
    if (!to) return null;
    const step = { id: JSON.stringify(to), from: Object.fromEntries(Object.keys(to).map((k) => [k, S.get(k)])), to };
    S.set(to, { source: 'watch', save: false });
    this.steps.push(step);
    this.emit('step', { direction: 'down', ...step });
    return step;
  }

  stepUp() {
    const s = this.steps[this.steps.length - 1];
    if (!s || this.locked.has(s.id)) return null;
    this.steps.pop();
    this.settings.set(s.from, { source: 'watch', save: false });
    this.lastUp = { id: s.id, at: performance.now() };
    this.emit('step', { direction: 'up', ...s });
    return s;
  }

  spread(job) { if (typeof job === 'function') this.jobs.push(job); return this; }
  runJobs(frameCpu) {
    const t0 = performance.now(), room = this.budget * 0.5 - frameCpu;
    let ran = false;
    while (this.jobs.length && (!ran || performance.now() - t0 < room)) {
      ran = true;
      let done = true;
      try { done = this.jobs[0](Math.max(0, room - (performance.now() - t0))) === true; } catch (err) { console.error(err); }
      if (done) this.jobs.shift(); else break;
    }
  }

  stats() {
    const n = Math.min(this.ringN, this.ring.length), s = Array.from(this.ring.subarray(0, n)).sort((a, b) => a - b), B = this.budget, r = this.e.renderer;
    const hit = n ? s.filter((x) => x <= B * 1.2).length / n : null;
    return {
      target: this.opts.target, state: this.state, cap: this.e.frameCap || 0, pacing: this.e.pacing || 'free', frames: n,
      hitRate: hit === null ? null : +hit.toFixed(3), frameMs: { p50: pct(s, 0.5), p95: pct(s, 0.95), p99: pct(s, 0.99), max: n ? +s[n - 1].toFixed(2) : null },
      gpuMs: r.stats.gpuTiming ? +r.stats.gpuMs.toFixed(2) : null, hitches: this.hitchCount, recentHitches: this.hitches.slice(-5),
      settings: this.describe(), tuned: this.result ? { held: this.result.held, ms: this.result.ms, summary: this.result.summary, restored: this.state === 'restored' } : null,
      watch: this.opts.watch ? { steps: this.steps.map((x) => x.to), locked: [...this.locked] } : null,
    };
  }

  hudLine() {
    const st = this.stats(), tuned = this.state === 'tuning' ? '  tuning...' : '';
    return `target ${st.target} fps: hit ${st.hitRate === null ? '-' : Math.round(st.hitRate * 100) + '%'}  p95 ${st.frameMs.p95 ?? '-'} ms  hitches ${st.hitches}${st.cap ? '  cap ' + st.cap : ''}${tuned}\n${st.settings}${st.watch?.steps.length ? '  (watch -' + st.watch.steps.length + ')' : ''}`;
  }

  reset() { this.ringN = 0; this.hitches = []; this.hitchCount = 0; this.skipUntil = this.frames + 10; }
}
