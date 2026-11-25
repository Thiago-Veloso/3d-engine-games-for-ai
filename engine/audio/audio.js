import { renderRecipe, SR } from './synth.js';
import { DEG } from '../core/math.js';
import { analyze, loudness } from './analyze.js';
import { buildChain, limiterOptions } from './live.js';
import { Music } from './music.js';
import { wavLoop } from './wav.js';
import { spatialParams, spatialize, occlusionFilter, attenuation as attenuationModel } from './spatial.js';

const GESTURES = ['pointerdown', 'keydown', 'touchend'];

export function attenuation(d, opts = {}) { return attenuationModel(d, opts); }

export function spatial(lp, yaw, p, width = 0.8) {
  const dx = p[0] - lp[0], dy = p[1] - lp[1], dz = p[2] - lp[2], d = Math.hypot(dx, dy, dz), h = Math.hypot(dx, dz);
  if (h < 1e-6) return { distance: d, pan: 0, behind: 1 };
  const right = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / h, front = (-dx * Math.sin(yaw) - dz * Math.cos(yaw)) / h;
  return { distance: d, pan: width * right * Math.min(1, h), behind: 0.9 + 0.1 * front };
}

export class AudioSystem {
  constructor(engine) {
    this.engine = engine;
    this.available = typeof window !== 'undefined' && typeof window.AudioContext === 'function';
    this.ctx = null; this.unlocked = false; this.error = null;
    this.recipes = {};
    this.samples = new Map();
    this.pending = new Map();
    this.failed = new Set();
    this.preloads = [];
    this.buffers = new Map();
    this.voices = []; this.nextId = 1;
    this._volume = 1; this._muted = false;
    this.maxOneShots = 24; this.time = 0;
    this.events = [];
    this.spatialMode = 'hrtf'; this.occlusion = null; this.zones = new Map();
    this.musics = []; this.seed(1); this.lastPick = new Map();
    this.busSpecs = new Map([['master', {}]]); this.buses = new Map(); this.snapshots = {}; this.worklet = false;
    this.onGesture = () => this.unlock();
    if (this.available) for (const g of GESTURES) addEventListener(g, this.onGesture, true);
  }

  get volume() { return this._volume; }
  set volume(v) { this._volume = Math.max(0, Number(v) || 0); this.applyMaster(); }
  get muted() { return this._muted; }
  set muted(m) { this._muted = !!m; this.applyMaster(); }
  applyMaster() { const sp = this.busSpecs.get('master'); if (this.master) this.master.gain.setTargetAtTime(this._muted || sp.mute ? 0 : this._volume * (sp.volume ?? 1), this.ctx.currentTime, 0.05); }

  unlock() {
    if (!this.available || this.unlocked) return this.unlocked;
    try {
      if (!this.ctx) this.createContext();
      if (this.ctx.state === 'running') this.onRunning();
      else this.ctx.resume().then(() => { if (this.ctx.state === 'running') this.onRunning(); }, () => {});
    } catch (err) { this.available = false; this.error = String(err); }
    return this.unlocked;
  }
  createContext() {
    const ctx = this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = new GainNode(ctx, { gain: this._muted ? 0 : this._volume });
    this.limiter = new DynamicsCompressorNode(ctx, { threshold: -6, knee: 6, ratio: 12, attack: 0.003, release: 0.25 });
    this.analyser = new AnalyserNode(ctx, { fftSize: 2048 });
    this.master.connect(this.limiter).connect(ctx.destination);
    this.limiter.connect(this.analyser);
    const timeout = new Promise((res) => setTimeout(res, 1500));
    this.ready = ctx.audioWorklet ? Promise.race([ctx.audioWorklet.addModule(new URL('./worklet.js', import.meta.url).href).then(() => { this.worklet = true; }, (err) => { this.workletError = String(err); }), timeout]) : Promise.resolve();
  }
  async onRunning() {
    if (this.unlocked || this.starting) return;
    this.starting = true;
    await this.ready;
    if (this.worklet) {
      const safety = new AudioWorkletNode(this.ctx, 'motor-dynamics', { outputChannelCount: [2], processorOptions: { ...limiterOptions({ ceiling: -1 }), channels: 2 } });
      this.master.disconnect(); this.limiter.disconnect();
      this.limiter = safety;
      this.master.connect(safety).connect(this.ctx.destination);
      safety.connect(this.analyser);
    }
    for (const name of this.busSpecs.keys()) this.busNode(name);
    this.unlocked = true;
    for (const g of GESTURES) removeEventListener(g, this.onGesture, true);
    for (const v of this.voices) this.prepare(v.name, v.params);
    for (const [name, params] of this.preloads) this.prepare(name, params);
    this.update(0);
  }
  bus(name, spec = {}) {
    const old = this.busSpecs.get(name) || {};
    this.busSpecs.set(name, { ...old, ...spec });
    if (this.ctx && (this.unlocked || this.starting)) { this.dropBus(name); this.busNode(name); }
    return name;
  }
  dropBus(name) {
    const b = this.buses.get(name);
    if (!b) return;
    try { b.input.disconnect(); b.filters.lowpass.disconnect(); if (name !== 'master') b.fader.disconnect(); for (const g of b.sendNodes) { g.disconnect(); b.fader.disconnect(g); } } catch { }
    this.buses.delete(name);
    for (const [n, x] of this.buses) if (x.spec.parent === name || x.spec.duck?.by === name || Object.keys(x.spec.sends || {}).includes(name)) this.dropBus(n);
    for (const v of this.voices) if ((v.bus || 'master') === name || Object.keys(v.sends || {}).includes(name)) { this.release(v, this.ctx.currentTime); this.disconnect(v); }
  }
  busNode(name = 'master') {
    if (this.buses.has(name)) return this.buses.get(name);
    if (!this.busSpecs.has(name)) throw new Error(`Unknown audio bus "${name}". Known: ${[...this.busSpecs.keys()].join(', ')}`);
    const ctx = this.ctx, spec = this.busSpecs.get(name), master = name === 'master';
    const effects = [...(spec.effects || [])];
    if (spec.duck) effects.push({ type: 'compressor', threshold: spec.duck.threshold ?? -36, ratio: spec.duck.ratio ?? 8, attack: spec.duck.attack ?? 0.01, release: spec.duck.release ?? 0.35, knee: spec.duck.knee ?? 6, detector: 'rms', rms: 0.02 });
    const chain = buildChain(ctx, effects, this);
    const filters = {};
    let head = chain.output;
    for (const t of ['highpass', 'lowpass']) {
      filters[t] = new BiquadFilterNode(ctx, { type: t, frequency: spec[t] ?? (t === 'lowpass' ? ctx.sampleRate / 2 : 10), Q: -3.0103 });
      head.connect(filters[t]); head = filters[t];
    }
    const fader = master ? this.master : new GainNode(ctx, { gain: spec.mute ? 0 : spec.volume ?? 1 });
    if (master) fader.gain.value = this._muted || spec.mute ? 0 : this._volume * (spec.volume ?? 1);
    head.connect(fader);
    const b = { name, spec, input: chain.input, chain, filters, fader, sendNodes: [], sends: {} };
    this.buses.set(name, b);
    if (!master) fader.connect(this.busNode(spec.parent || 'master').input);
    for (const [to, g] of Object.entries(spec.sends || {})) { const n = new GainNode(ctx, { gain: g }); fader.connect(n).connect(this.busNode(to).input); b.sendNodes.push(n); b.sends[to] = n; }
    if (spec.duck) {
      const dyn = chain.effects[chain.effects.length - 1];
      if (dyn.sidechain) dyn.sidechain(this.busNode(spec.duck.by).fader); else this.error = `bus "${name}": ducking needs the audio worklet (${this.workletError || 'not loaded'})`;
    }
    return b;
  }
  placeEars(v, now, immediate) {
    const sp = v.sp, oc = v.oc, set = (prm, x, tc) => (immediate ? prm.setValueAtTime(x, now) : prm.setTargetAtTime(x, now, tc));
    const nyq = this.ctx.sampleRate * 0.45;
    set(v.airF.frequency, Math.min(nyq, sp.air), 0.03); set(v.occF.frequency, Math.min(nyq, oc.cutoff), 0.05);
    v.ears.forEach((e, c) => {
      set(e.delay.delayTime, Math.min(e.max, sp.delay + sp.itd[c]), 0.01);
      set(e.shadow.gain, sp.shadowDb[c], 0.02); set(e.pinna.frequency, sp.pinnaHz, 0.02); set(e.pinna.gain, sp.pinnaDb, 0.02); set(e.back.gain, sp.backDb, 0.02); set(e.prox.gain, sp.proximityDb, 0.02);
    });
  }
  occlude(v, lp, pos) {
    const o = v.occlusion;
    if (!o || !this.engine.physics) { v.occ = 0; return; }
    const first = v.occAt < 0;
    if (first || this.time - v.occAt >= (o.every ?? 0.1)) {
      v.occAt = this.time;
      const rays = Math.max(1, o.rays ?? 5), rad = o.radius ?? 0.4, offs = [[0, 0, 0], [rad, 0, 0], [-rad, 0, 0], [0, rad, 0], [0, -rad * 0.5, 0], [0, 0, rad], [0, 0, -rad]].slice(0, rays);
      let blocked = 0;
      for (const off of offs) {
        const t = [pos[0] + off[0], pos[1] + off[1], pos[2] + off[2]], d = [t[0] - lp[0], t[1] - lp[1], t[2] - lp[2]], len = Math.hypot(...d);
        if (len < 0.05) continue;
        const h = this.engine.physics.raycast(lp, d, len - (o.ignoreNear ?? 0.15), o.filter || {});
        if (h && (v.entity === undefined || h.entity !== v.entity)) blocked++;
      }
      v.occTarget = blocked / offs.length;
    }
    v.occ = first ? v.occTarget : v.occ + (v.occTarget - v.occ) * Math.min(1, o.smooth ?? 0.25);
  }
  zone(name, spec) {
    if (spec === null) {
      const z = this.zones.get(name);
      this.zones.delete(name);
      if (z && this.ctx) for (const bn of Object.keys(z.buses || {})) { const lb = this.buses.get(bn); if (lb) lb.zone = null; const sp = this.busSpecs.get(bn), st = {}; if (!sp) continue; for (const k of ['volume', 'lowpass', 'highpass']) if (k in z.buses[bn]) st[k] = sp[k]; if (z.buses[bn].sends) st.sends = Object.fromEntries(Object.keys(z.buses[bn].sends).map((t) => [t, sp.sends?.[t] ?? 0])); this.apply({ [bn]: st }, { fade: 0.3 }); }
      return name;
    }
    this.zones.set(name, { blend: 2, ...spec, base: null });
    return name;
  }
  zoneWeight(z, p) {
    const b = z.blend || 1e-6;
    if (z.box) { const [lo, hi] = z.box; let d = 0; for (let i = 0; i < 3; i++) d = Math.max(d, lo[i] - p[i], p[i] - hi[i]); return d <= 0 ? 1 : Math.max(0, 1 - d / b); }
    if (z.sphere) { const [c, r] = z.sphere, d = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r; return d <= 0 ? 1 : Math.max(0, 1 - d / b); }
    return 0;
  }
  applyZones() {
    if (!this.zones.size) return;
    const p = this.engine.camera.position, mixed = {};
    for (const [name, z] of this.zones) {
      const w = this.zoneWeight(z, p);
      z.weight = +w.toFixed(3);
      for (const [bn, st] of Object.entries(z.buses || {})) {
        const spec = this.busSpecs.get(bn);
        if (!spec) continue;
        const m = mixed[bn] || (mixed[bn] = {});
        for (const k of ['volume', 'lowpass', 'highpass']) if (k in st) {
          const base = spec[k] ?? (k === 'volume' ? 1 : k === 'lowpass' ? 22000 : 10);
          m[k] = (m[k] ?? base) + (st[k] - base) * w;
        }
        for (const [to, g] of Object.entries(st.sends || {})) { const base = spec.sends?.[to] ?? 0; m.sends = m.sends || {}; m.sends[to] = (m.sends[to] ?? base) + (g - base) * w; }
      }
    }
    const now = this.ctx.currentTime;
    for (const [bn, m] of Object.entries(mixed)) {
      const b = this.buses.get(bn);
      if (!b) continue;
      const live = b.zone || (b.zone = { sends: {} }), changed = (k, v, o = live) => { if (o[k] !== undefined && Math.abs(o[k] - v) <= Math.abs(v) * 1e-4 + 1e-6) return false; o[k] = v; return true; };
      if (m.volume !== undefined && bn !== 'master') { const v = this.busSpecs.get(bn).mute ? 0 : m.volume; if (changed('volume', v)) b.fader.gain.setTargetAtTime(v, now, 0.05); }
      if (m.lowpass !== undefined) { const v = Math.min(this.ctx.sampleRate / 2, m.lowpass); if (changed('lowpass', v)) b.filters.lowpass.frequency.setTargetAtTime(v, now, 0.05); }
      if (m.highpass !== undefined && changed('highpass', m.highpass)) b.filters.highpass.frequency.setTargetAtTime(m.highpass, now, 0.05);
      for (const [to, g] of Object.entries(m.sends || {})) {
        if (!b.sends[to]) { const n = new GainNode(this.ctx, { gain: 0 }); b.fader.connect(n).connect(this.busNode(to).input); b.sendNodes.push(n); b.sends[to] = n; }
        if (changed(to, g, live.sends)) b.sends[to].gain.setTargetAtTime(g, now, 0.05);
      }
    }
  }
  busValues(name) {
    const spec = this.busSpecs.get(name), b = this.buses.get(name);
    if (!spec) return null;
    const z = b?.zone || { sends: {} }, sends = { ...(spec.sends || {}) };
    for (const [to, g] of Object.entries(z.sends)) sends[to] = g;
    return { volume: name === 'master' ? spec.volume ?? 1 : z.volume ?? (spec.mute ? 0 : spec.volume ?? 1), lowpass: z.lowpass ?? spec.lowpass ?? null, highpass: z.highpass ?? spec.highpass ?? null, sends };
  }
  snapshot(name, spec) { this.snapshots[name] = spec; return name; }
  apply(name, { fade = 0.5 } = {}) {
    const snap = typeof name === 'string' ? this.snapshots[name] : name;
    if (!snap) throw new Error(`Unknown audio snapshot "${name}". Known: ${Object.keys(this.snapshots).join(', ')}`);
    this.log(typeof name === 'string' ? name : 'snapshot', 'snapshot', { fade });
    for (const [bn, st] of Object.entries(snap.buses || snap)) {
      const spec = this.busSpecs.get(bn);
      if (!spec) throw new Error(`snapshot: unknown bus "${bn}"`);
      Object.assign(spec, st, st.sends ? { sends: { ...(spec.sends || {}), ...st.sends } } : {});
      const b = this.buses.get(bn);
      if (!b) continue;
      b.zone = null;
      const now = this.ctx.currentTime, tc = Math.max(0.001, fade / 3);
      const target = (param, v) => { param.cancelScheduledValues(now); param.setValueAtTime(param.value, now); param.setTargetAtTime(v, now, tc); };
      if ('volume' in st || 'mute' in st) target(b.fader.gain, spec.mute || (bn === 'master' && this._muted) ? 0 : (bn === 'master' ? this._volume : 1) * (spec.volume ?? 1));
      if ('lowpass' in st) target(b.filters.lowpass.frequency, st.lowpass ?? this.ctx.sampleRate / 2);
      if ('highpass' in st) target(b.filters.highpass.frequency, st.highpass ?? 10);
      for (const [to, g] of Object.entries(st.sends || {})) if (b.sends[to]) target(b.sends[to].gain, g);
      for (const [key, v] of Object.entries(st.params || {})) {
        const [i, p] = key.split('.'), prm = b.chain.effects[Number(i)]?.params?.[p];
        if (!prm) throw new Error(`snapshot: bus "${bn}" has no effect parameter "${key}"`);
        target(prm, v);
      }
    }
  }
  meter(name = 'master') {
    if (!this.ctx || !this.unlocked) return null;
    const b = this.busNode(name);
    if (!b.meter) {
      const ctx = this.ctx, sr = ctx.sampleRate, size = 32768;
      const a = new AnalyserNode(ctx, { fftSize: size, smoothingTimeConstant: 0 });
      const ch = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 }), L = new AnalyserNode(ctx, { fftSize: size }), R = new AnalyserNode(ctx, { fftSize: size });
      b.fader.connect(a); b.fader.connect(ch); ch.connect(L, 0); ch.connect(R, 1);
      b.meter = { a, L, R, sr, size };
    }
    const m = b.meter, l = new Float32Array(m.size), r = new Float32Array(m.size);
    m.L.getFloatTimeDomainData(l); m.R.getFloatTimeDomainData(r);
    const n400 = Math.round(0.4 * m.sr), tl = l.subarray(m.size - n400), tr = r.subarray(m.size - n400);
    let peak = 0, sq = 0;
    for (let i = 0; i < tl.length; i++) { peak = Math.max(peak, Math.abs(tl[i]), Math.abs(tr[i])); sq += tl[i] * tl[i] + tr[i] * tr[i]; }
    const lu = loudness([tl, tr], m.sr), f = new Float32Array(m.a.frequencyBinCount);
    m.a.getFloatFrequencyData(f);
    const bands = {}, hz = m.sr / m.size;
    for (const c of [63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]) { let s2 = 0, k = 0; for (let i = Math.round(c / 1.41 / hz); i <= Math.round((c * 1.41) / hz) && i < f.length; i++) { s2 += Math.pow(10, f[i] / 10); k++; } bands[c >= 1000 ? c / 1000 + 'k' : c] = Math.round(10 * Math.log10(s2 / Math.max(1, k) + 1e-20)); }
    const red = b.chain.effects.filter((e) => e.reduction !== undefined).map((e) => +e.reduction.toFixed(1));
    return { bus: name, peakDb: +(20 * Math.log10(peak + 1e-9)).toFixed(1), rmsDb: +(10 * Math.log10(sq / (2 * tl.length) + 1e-12)).toFixed(1), lufsMomentary: lu.momentaryMax, bandsDb: bands, reductionDb: red };
  }

  seed(n) { let a = (Number(n) >>> 0) || 1; this.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return this; }
  music(spec = {}) { const m = new Music(this, spec); this.musics.push(m); return m; }
  bufferFor(name, params = {}) {
    const key = this.keyOf(name, params);
    let b = this.buffers.get(key);
    if (b) return b;
    if (!this.ctx) return null;
    const s = this.samples.get(key);
    if (!s) { this.prepare(name, params); return null; }
    b = new AudioBuffer({ length: s.channels[0].length, numberOfChannels: s.channels.length, sampleRate: s.sampleRate });
    s.channels.forEach((c, i) => b.copyToChannel(c, i));
    this.buffers.set(key, b);
    return b;
  }
  stream(name, path, opts = {}) { return this.define(name, { url: path, stream: true, ...opts }); }

  preload(name, params = {}) {
    this.recipe(name);
    if (this.unlocked) this.prepare(name, params); else this.preloads.push([name, params]);
  }

  define(name, recipe) {
    this.recipes[name] = typeof recipe === 'function' ? { render: recipe } : recipe;
    return name;
  }
  async load(name, path, opts = {}) {
    if (opts.stream) { this.stream(name, path, opts); return { name, stream: true }; }
    this.define(name, { url: path, ...opts });
    const s = await this.prepare(name, {});
    if (!s) throw new Error(`sound "${name}" (${path}) could not be decoded: ${this.error}`);
    return { name, seconds: +s.seconds.toFixed(3), channels: s.channels.length, sampleRate: s.sampleRate, ms: s.ms };
  }
  decodeFile(rec) {
    const url = this.engine.assets ? this.engine.assets.resolve(rec.url) : rec.url;
    this.files = this.files || new Map();
    if (!this.files.has(url)) {
      const t0 = performance.now();
      this.files.set(url, (async () => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`sound file ${url}: HTTP ${res.status}`);
        const data = await res.arrayBuffer();
        const marks = wavLoop(data);
        const ctx = new OfflineAudioContext(1, 1, this.ctx?.sampleRate || SR);
        const buf = await ctx.decodeAudioData(data);
        const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i).slice());
        const lv = rec.level;
        if (lv) {
          let peak = 0, sq = 0, n = 0;
          for (const c of channels) for (const x of c) { peak = Math.max(peak, Math.abs(x)); sq += x * x; n++; }
          const k = lv.peak ? lv.peak / (peak || 1) : lv.rms ? lv.rms / (Math.sqrt(sq / n) || 1) : 1;
          for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= k;
        }
        const loopStart = rec.loopStart ?? (marks ? marks.start / buf.sampleRate : undefined), loopEnd = rec.loopEnd ?? (marks ? marks.end / buf.sampleRate : undefined);
        return { channels, loop: !!(rec.loop ?? marks), loopStart, loopEnd, sampleRate: buf.sampleRate, seconds: buf.duration, ms: Math.round(performance.now() - t0), file: url };
      })());
      const job = this.files.get(url);
      job.catch(() => { if (this.files.get(url) === job) this.files.delete(url); });
    }
    return this.files.get(url);
  }
  recipe(name) {
    const r = this.recipes[name];
    if (!r) throw new Error(`Unknown sound "${name}". Known: ${Object.keys(this.recipes).join(', ')}`);
    return r;
  }
  keyOf(name, params) { return name + JSON.stringify(params || {}); }
  sample(name, params = {}) {
    const key = this.keyOf(name, params);
    let s = this.samples.get(key);
    if (!s) {
      const rec = this.recipe(name);
      if (rec.url) {
        s = [...this.samples.values()].find((x) => x.file && x.file === (this.engine.assets ? this.engine.assets.resolve(rec.url) : rec.url));
        if (!s) throw new Error(`sound "${name}" is a file that is not decoded yet: await scene.audio.load(name, path) first`);
      } else s = renderRecipe(rec, params);
      this.samples.set(key, s);
    }
    return s;
  }
  prepare(name, params = {}) {
    const key = this.keyOf(name, params);
    if (this.samples.has(key)) return Promise.resolve(this.samples.get(key));
    if (this.pending.has(key)) return this.pending.get(key);
    const rec = this.recipe(name);
    if (rec.stream) return Promise.resolve(null);
    if (rec.pick && !rec.render && !rec.url) return Promise.all(rec.pick.map((n) => this.prepare(n, params)));
    let pr;
    if (rec.url) pr = this.decodeFile(rec).then((smp) => { this.samples.set(key, smp); return smp; });
    else if (!rec.module || typeof Worker !== 'function') pr = Promise.resolve(this.sample(name, params));
    else {
      if (!this.worker) {
        this.worker = new Worker(new URL('./synth-worker.js', import.meta.url), { type: 'module' });
        this.jobs = new Map(); this.jobId = 1;
        this.worker.onmessage = ({ data }) => { const j = this.jobs.get(data.id); this.jobs.delete(data.id); data.error ? j.reject(new Error(data.error)) : j.resolve(data.sample); };
      }
      const id = this.jobId++;
      pr = new Promise((resolve, reject) => this.jobs.set(id, { resolve, reject })).then((s) => { this.samples.set(key, s); return s; });
      this.worker.postMessage({ id, module: new URL(rec.module, location.href).href, exportName: rec.export, params });
    }
    pr = pr.catch((err) => { this.failed.add(key); this.error = String(err); console.error(err); return null; }).finally(() => this.pending.delete(key));
    this.pending.set(key, pr);
    return pr;
  }
  bufferOf(v) {
    let b = this.buffers.get(v.key);
    if (b) return b;
    if (this.failed.has(v.key)) return null;
    const s = this.samples.get(v.key) || (v.loop || this.recipes[v.name]?.url ? null : this.sample(v.name, v.params));
    if (!s) { this.prepare(v.name, v.params); return null; }
    b = new AudioBuffer({ length: s.channels[0].length, numberOfChannels: s.channels.length, sampleRate: s.sampleRate });
    s.channels.forEach((c, i) => b.copyToChannel(c, i));
    this.buffers.set(v.key, b);
    return b;
  }

  add(name, opts = {}) {
    const rec = this.recipe(name);
    if (rec.pick && !rec.render && !rec.url) { const x = this.vary(name, opts); return this.add(x.name, x.opts); }
    const positional = !!(opts.position || opts.entity !== undefined);
    const loop = opts.loop ?? !!rec.loop;
    const params = { ...(loop && !positional ? { stereo: true } : {}), ...(opts.params || {}) };
    const v = {
      id: this.nextId++, name, params, key: this.keyOf(name, params), loop, positional,
      volume: opts.volume ?? 1, rate: opts.rate ?? 1, playing: opts.playing ?? loop,
      position: opts.position ? opts.position.slice() : null, entity: opts.entity, offset: (opts.offset || [0, 0, 0]).slice(),
      refDistance: opts.refDistance ?? 2, maxDistance: opts.maxDistance ?? 40, rolloff: opts.rolloff ?? 1,
      distance: 0, level: 0, phase0: (this.nextId * 0.618034) % 1, transient: !!opts.transient,
      bus: opts.bus || 'master', sends: opts.sends || null, effects: opts.effects || null,
      spatial: opts.spatial || this.spatialMode, model: opts.model || 'inverse', air: opts.air ?? 1, doppler: opts.doppler ?? 0, width: opts.width ?? 1,
      occlusion: opts.occlusion ?? this.occlusion, occ: 0, occTarget: 0, occAt: -1,
      when: opts.when, delay: opts.delay || 0, loopStart: opts.loopStart ?? rec.loopStart, loopEnd: opts.loopEnd ?? rec.loopEnd, stream: !!rec.stream,
    };
    v.play = () => { v.playing = true; if (!v.loop) this.trigger(v); return v; };
    v.stop = (fade = 0.2) => { v.playing = false; v.fade = fade; return v; };
    v.remove = () => { v.playing = false; v.fade = 0.05; v.removed = true; return v; };
    this.voices.push(v);
    return v;
  }
  play(name, opts = {}) {
    const x = this.vary(name, opts);
    const v = this.add(x.name, { ...x.opts, loop: false, playing: false, transient: true });
    this.trigger(v);
    for (const L of x.layers || []) {
      const l = typeof L === 'string' ? { sound: L } : L;
      if (l.chance !== undefined && this.random() >= l.chance) continue;
      const { sound, chance, volume = 1, delay = 0, ...lo } = l;
      this.play(sound, { ...opts, ...lo, volume: (x.opts.volume ?? 1) * volume, delay: (x.opts.delay ?? 0) + delay, when: x.opts.when !== undefined ? x.opts.when + (x.opts.delay ?? 0) + delay : undefined, layers: false, pick: undefined, variation: l.variation ?? opts.variation });
    }
    return v;
  }
  vary(name, opts = {}) {
    let rec = this.recipe(name);
    const r = this.random, out = { ...opts };
    const pool = opts.pick ?? rec.pick;
    if (pool?.length) {
      const last = this.lastPick.get(name);
      let i = Math.floor(r() * pool.length);
      if (pool.length > 1 && i === last) i = (last + 1 + Math.floor(r() * (pool.length - 1))) % pool.length;
      this.lastPick.set(name, i);
      const own = rec;
      name = pool[i]; rec = this.recipe(name);
      if (!opts.variation && own.variation) out.variation = own.variation;
      if (opts.layers === undefined && own.layers) out.layers = own.layers;
    }
    const v = out.variation === false ? {} : { ...(rec.variation || {}), ...(out.variation || {}) };
    const span = (x) => (Array.isArray(x) ? x[0] + (x[1] - x[0]) * r() : (r() * 2 - 1) * x);
    if (v.pitch) out.rate = (opts.rate ?? 1) * Math.pow(2, span(v.pitch) / 12);
    if (v.volume) out.volume = (opts.volume ?? 1) * Math.pow(10, span(v.volume) / 20);
    if (v.delay) out.delay = (opts.delay ?? 0) + (Array.isArray(v.delay) ? span(v.delay) : r() * v.delay);
    if (v.variants) out.params = { ...(opts.params || {}), variant: Math.floor(r() * v.variants) };
    const layers = out.layers === false ? null : out.layers ?? rec.layers ?? null;
    delete out.variation; delete out.layers; delete out.pick;
    return { name, opts: out, layers };
  }
  trigger(v) {
    v.playing = true;
    this.log(v.name, v.transient ? 'play' : 'trigger', v.positional ? { at: this.sourcePos(v).map((n) => +n.toFixed(2)) } : {});
    if (!this.unlocked) {
      v.playing = false;
      if (v.transient) { v.done = true; const i = this.voices.indexOf(v); if (i >= 0) this.voices.splice(i, 1); }
      return;
    }
    const shots = this.voices.filter((x) => !x.loop && x.src && x !== v);
    if (shots.length >= this.maxOneShots) this.release(shots[0], this.ctx.currentTime);
    if (v.src) this.release(v, this.ctx.currentTime);
    this.updateVoice(v, this.ctx.currentTime, true);
    this.startSource(v, this.ctx.currentTime);
  }
  log(sound, kind, extra) {
    this.events.push({ t: +this.time.toFixed(2), sound, kind, played: this.unlocked, ...extra });
    if (this.events.length > 64) this.events.shift();
  }

  sourcePos(v) {
    if (v.entity === undefined) return v.position || [0, 0, 0];
    const t = this.engine.world.get(v.entity, 'transform');
    if (!t) return v.position || [0, 0, 0];
    const p = t.position || [0, 0, 0], yaw = ((t.rotation && t.rotation[1]) || 0) * DEG;
    const sc = typeof t.scale === 'number' ? t.scale : 1, [ox, oy, oz] = v.offset;
    return [p[0] + (ox * Math.cos(yaw) + oz * Math.sin(yaw)) * sc, p[1] + oy * sc, p[2] + (-ox * Math.sin(yaw) + oz * Math.cos(yaw)) * sc];
  }

  update(dt) {
    this.time += dt;
    try {
      const ctx = this.ctx;
      if (!ctx || !this.unlocked) return;
      const now = ctx.currentTime;
      for (const v of this.voices) this.updateVoice(v, now);
      this.applyZones();
      for (const m of this.musics) m.update();
      this.voices = this.voices.filter((v) => !v.done);
    } catch (err) {
      if (!this.error) console.error(err);
      this.error = String(err);
    }
  }
  updateVoice(v, now, immediate = false) {
    let g = v.volume;
    if (v.positional && v.spatial === 'hrtf') {
      const cam = this.engine.camera, pos = this.sourcePos(v);
      this.occlude(v, cam.position, pos);
      const sp = spatialParams(cam.position, cam.yaw, cam.pitch || 0, pos, { refDistance: v.refDistance, maxDistance: v.maxDistance, rolloff: v.rolloff, model: v.model, air: v.air, doppler: v.doppler, width: v.width });
      const oc = occlusionFilter(v.occ, v.occlusion || {});
      v.distance = sp.distance; v.pan = sp.itd[1] > sp.itd[0] ? -1 : sp.itd[0] > sp.itd[1] ? 1 : 0; v.sp = sp;
      g *= sp.gain * oc.gain;
      v.oc = oc;
      if (v.ears && Number.isFinite(sp.distance)) this.placeEars(v, now, immediate);
    } else if (v.positional) {
      const cam = this.engine.camera, sp = spatial(cam.position, cam.yaw, this.sourcePos(v));
      v.distance = sp.distance; v.pan = sp.pan;
      g *= attenuation(v.distance, v) * sp.behind;
      if (v.panner && Number.isFinite(sp.pan)) immediate ? v.panner.pan.setValueAtTime(sp.pan, now) : v.panner.pan.setTargetAtTime(sp.pan, now, 0.02);
    }
    const audible = v.playing && !v.removed && (!v.positional || v.distance < v.maxDistance);
    v.level = audible ? g : 0;
    if (v.loop) {
      if (audible && !v.src) this.startSource(v, now);
      else if (!audible && v.src) {
        if (v.stopAt === undefined) v.stopAt = now + (v.playing && !v.removed ? 0.05 : v.fade ?? 0.2);
        if (now >= v.stopAt) this.release(v, now);
      } else v.stopAt = undefined;
    } else if (v.src && !v.playing) { this.release(v, now + (v.fade ?? 0.1)); }
    if (v.removed && !v.src) { this.disconnect(v); v.done = true; return; }
    if (v.gain && Number.isFinite(g)) {
      const target = audible ? g : 0;
      if (immediate) v.gain.gain.setValueAtTime(target, now);
      else v.gain.gain.setTargetAtTime(target, now, audible ? 0.04 : Math.max(0.01, (v.fade ?? 0.2) / 3));
    }
    if (v.src && v.src.playbackRate.value !== v.rate) v.src.playbackRate.value = v.rate;
    if (v.src?.stream && v.loop && v.loopEnd !== undefined && v.media.currentTime >= v.loopEnd) v.media.currentTime = v.loopStart ?? 0;
  }
  nodes(v) {
    if (v.gain) return;
    const ctx = this.ctx, dest = this.busNode(v.bus).input;
    v.gain = new GainNode(ctx, { gain: 0 });
    let head = v.gain;
    if (v.positional && v.spatial === 'hrtf') {
      const lp = (f) => new BiquadFilterNode(ctx, { type: 'lowpass', frequency: f, Q: -3.0103 });
      v.airF = lp(ctx.sampleRate * 0.45); v.occF = lp(ctx.sampleRate * 0.45);
      head.connect(v.airF).connect(v.occF);
      const merge = new ChannelMergerNode(ctx, { numberOfInputs: 2 }), max = Math.max(0.002, v.doppler ? (v.maxDistance / 343) * v.doppler + 0.002 : 0.002);
      v.ears = [0, 1].map((c) => {
        const e = { max, delay: new DelayNode(ctx, { maxDelayTime: max + 0.01 }), shadow: new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 1200 }), pinna: new BiquadFilterNode(ctx, { type: 'peaking', frequency: 8000, Q: 2 }), back: new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 4000 }), prox: new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 300 }) };
        v.occF.connect(e.delay).connect(e.shadow).connect(e.pinna).connect(e.back).connect(e.prox).connect(merge, 0, c);
        return e;
      });
      v.panner = merge; head = merge;
      if (v.sp && v.oc) this.placeEars(v, ctx.currentTime, true);
    } else if (v.positional) { v.panner = new StereoPannerNode(ctx, { pan: v.pan || 0 }); head.connect(v.panner); head = v.panner; }
    if (v.effects?.length) { v.chain = buildChain(ctx, v.effects, this); head.connect(v.chain.input); head = v.chain.output; }
    head.connect(dest);
    v.sendNodes = Object.entries(v.sends || {}).map(([to, g]) => { const n = new GainNode(ctx, { gain: g }); head.connect(n).connect(this.busNode(to).input); return n; });
  }
  startSource(v, now) {
    const at = Math.max(now, v.when ?? now + (v.delay || 0));
    v.when = undefined; v.delay = 0;
    if (v.stream) return this.startStream(v, now, at);
    const buf = this.bufferOf(v);
    if (!buf) return;
    this.nodes(v);
    const src = new AudioBufferSourceNode(this.ctx, { buffer: buf, loop: v.loop, playbackRate: v.rate });
    src.connect(v.gain);
    if (!v.loop) v.gain.gain.setValueAtTime(v.level, now);
    if (v.loop) {
      const smp = this.samples.get(v.key), ls = v.loopStart ?? smp?.loopStart, le = Math.min(buf.duration, v.loopEnd ?? smp?.loopEnd ?? buf.duration);
      let off;
      if (ls !== undefined || le < buf.duration) {
        const s0 = Math.max(0, Math.min(ls ?? 0, le - 1e-3));
        src.loopStart = s0; src.loopEnd = le;
        if (v.t0 === undefined) v.t0 = at;
        const e = Math.max(0, (now - v.t0) * v.rate);
        off = e < le ? e : s0 + ((e - s0) % (le - s0));
      } else {
        if (v.t0 === undefined) v.t0 = now - (v.phase0 * buf.duration) / v.rate;
        off = ((((now - v.t0) * v.rate) % buf.duration) + buf.duration) % buf.duration;
      }
      src.start(at, off);
    } else {
      src.start(at);
      src.onended = () => { if (v.src !== src) return; v.src = null; v.playing = false; if (v.transient) { this.disconnect(v); v.done = true; } };
    }
    v.src = src; v.stopAt = undefined;
  }
  startStream(v, now, at) {
    const rec = this.recipe(v.name), ctx = this.ctx;
    this.nodes(v);
    if (!v.media) {
      const el = new Audio();
      el.crossOrigin = 'anonymous'; el.preload = 'auto';
      el.preservesPitch = false; el.mozPreservesPitch = false; el.webkitPreservesPitch = false;
      el.src = this.engine.assets ? this.engine.assets.resolve(rec.url) : rec.url;
      el.addEventListener('error', () => { this.error = `stream "${v.name}": ${el.error?.message || 'could not load ' + el.src}`; });
      v.media = el; v.mediaNode = new MediaElementAudioSourceNode(ctx, { mediaElement: el });
    }
    const el = v.media, ls = v.loopStart, le = v.loopEnd;
    try { v.mediaNode.disconnect(); } catch { }
    v.mediaNode.connect(v.gain);
    el.loop = !!v.loop && ls === undefined && le === undefined;
    el.playbackRate = v.rate;
    if (!v.loop) { el.currentTime = 0; v.gain.gain.setValueAtTime(v.level, now); }
    const src = {
      stream: true, onended: null,
      playbackRate: { get value() { return el.playbackRate; }, set value(x) { el.playbackRate = x; } },
      stop: (when) => setTimeout(() => { if (v.streamOwner === src) { v.streamOwner = null; el.pause(); } }, Math.max(0, when - ctx.currentTime) * 1000),
    };
    v.streamOwner = src;
    el.onended = () => { if (v.streamOwner !== src) return; if (v.loop) { el.currentTime = ls ?? 0; el.play().catch(() => { }); return; } v.streamOwner = null; if (v.src === src) { v.src = null; v.playing = false; } if (v.transient) { this.disconnect(v); v.done = true; } };
    const go = () => { if (v.streamOwner === src) el.play().catch((err) => { this.error = `stream "${v.name}": ${err.message || err}`; }); };
    if (at > now + 0.005) setTimeout(go, (at - now) * 1000); else go();
    v.src = src; v.stopAt = undefined;
  }
  release(v, when) {
    const src = v.src;
    if (!src) return;
    v.src = null; v.stopAt = undefined;
    try { src.stop(Math.max(when, this.ctx.currentTime)); } catch { }
    if (v.transient) src.onended = () => { this.disconnect(v); v.done = true; };
  }
  disconnect(v) { try { v.airF?.disconnect(); v.occF?.disconnect(); for (const e of v.ears || []) for (const n of Object.values(e)) n.disconnect?.(); v.gain?.disconnect(); v.panner?.disconnect(); v.chain?.output.disconnect(); for (const n of v.sendNodes || []) n.disconnect(); v.mediaNode?.disconnect(); } catch { } if (v.media && (v.removed || v.transient)) { v.streamOwner = null; v.media.pause(); v.media.removeAttribute('src'); v.media.load(); v.media = v.mediaNode = null; } v.gain = v.panner = v.chain = v.airF = v.occF = v.ears = null; v.sendNodes = []; }

  outputLevel() {
    if (!this.analyser) return -120;
    const a = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(a);
    let s = 0; for (const x of a) s += x * x;
    return +Math.max(-120, 10 * Math.log10(s / a.length + 1e-12)).toFixed(1);
  }

  inspect(name, params = {}, step = 0.1) {
    const s = this.sample(name, params), c = s.channels[0], win = Math.max(1, Math.round(step * s.sampleRate)), env = [];
    for (let i = 0; i < c.length; i += win) { let q = 0; const e = Math.min(c.length, i + win); for (let j = i; j < e; j++) q += c[j] * c[j]; env.push(Math.round(Math.max(-120, 10 * Math.log10(q / (e - i) + 1e-12)))); }
    let peak = 0, sq = 0, diff = 0, zc = 0;
    for (let i = 0; i < c.length; i++) { peak = Math.max(peak, Math.abs(c[i])); sq += c[i] * c[i]; if (i) { diff += Math.abs(c[i] - c[i - 1]); if ((c[i] >= 0) !== (c[i - 1] >= 0)) zc++; } }
    diff /= c.length;
    return { name, params, loop: s.loop, channels: s.channels.length, seconds: +s.seconds.toFixed(3), renderMs: s.ms, peak: +peak.toFixed(3), rmsDb: +(10 * Math.log10(sq / c.length)).toFixed(1),
      zeroCrossHz: Math.round(zc / s.seconds / 2), loopSeam: s.loop ? +(Math.abs(c[c.length - 1] - c[0]) / diff).toFixed(2) : null, envelopeDb: env };
  }

  analyze(name, params = {}, opts = {}) {
    const s = this.sample(name, params);
    return { name, params, ...analyze(s.channels, s.sampleRate, { loop: s.loop, ...opts }) };
  }

  async measure({ sound, params = {}, listener = {}, source = null, seconds, volume = 1, refDistance = 2, maxDistance = 40, rolloff = 1, spatial: mode = this.spatialMode, ...rest } = {}) {
    if (source && mode === 'hrtf') {
      const s = this.sample(sound, params), len = Math.round((seconds ?? Math.min(s.seconds, 4)) * s.sampleRate), mono = s.channels[0].subarray(0, len);
      const lis = { position: listener.position || [0, 1.7, 0], yaw: (listener.yaw || 0) * DEG, pitch: (listener.pitch || 0) * DEG };
      const [L, R] = spatialize(mono, { listener: lis, position: source, sr: s.sampleRate, volume, refDistance, maxDistance, rolloff, ...rest });
      const sp = spatialParams(lis.position, lis.yaw, lis.pitch, source, { volume, refDistance, maxDistance, rolloff, ...rest });
      const rms = (a) => { let q = 0; for (let i = 0; i < len; i++) q += a[i] * a[i]; return Math.sqrt(q / len); }, l = rms(L), r = rms(R), db = (x) => +Math.max(-120, 20 * Math.log10(x + 1e-9)).toFixed(1);
      return { spatial: 'hrtf', distance: +sp.distance.toFixed(2), gain: +sp.gain.toFixed(4), itdMs: sp.itd.map((x) => +(x * 1000).toFixed(3)), shadowDb: sp.shadowDb.map((x) => +x.toFixed(1)), airHz: Math.round(sp.air), leftDb: db(l), rightDb: db(r), balance: +((r - l) / (r + l + 1e-12)).toFixed(3) };
    }
    if (typeof OfflineAudioContext !== 'function') return { error: 'no OfflineAudioContext' };
    const s = this.sample(sound, params), len = Math.round((seconds ?? Math.min(s.seconds, 4)) * SR);
    const oc = new OfflineAudioContext(2, len, s.sampleRate);
    const lpos = listener.position || [0, 1.7, 0], yaw = (listener.yaw || 0) * DEG;
    const buf = new AudioBuffer({ length: s.channels[0].length, numberOfChannels: s.channels.length, sampleRate: s.sampleRate });
    s.channels.forEach((c, i) => buf.copyToChannel(c, i));
    const sp = source ? spatial(lpos, yaw, source) : { distance: 0, pan: 0, behind: 1 }, d = sp.distance;
    const gain = volume * (source ? attenuation(d, { refDistance, maxDistance, rolloff }) * sp.behind : 1);
    const src = new AudioBufferSourceNode(oc, { buffer: buf, loop: s.loop }), g = new GainNode(oc, { gain });
    src.connect(g);
    if (source) g.connect(new StereoPannerNode(oc, { pan: sp.pan })).connect(oc.destination);
    else g.connect(oc.destination);
    src.start(0);
    const out = await oc.startRendering();
    const rms = (ch) => { const a = out.getChannelData(ch); let q = 0; for (const x of a) q += x * x; return Math.sqrt(q / a.length); };
    const l = rms(0), r = rms(1), db = (x) => +Math.max(-120, 20 * Math.log10(x + 1e-9)).toFixed(1);
    return { distance: +d.toFixed(2), gain: +gain.toFixed(4), pan: +sp.pan.toFixed(3), leftDb: db(l), rightDb: db(r), balance: +((r - l) / (r + l + 1e-12)).toFixed(3) };
  }

  info() {
    return {
      available: this.available, unlocked: this.unlocked, state: this.ctx ? this.ctx.state : 'locked', volume: this._volume, muted: this._muted,
      sampleRate: this.ctx?.sampleRate || null, outputDb: this.outputLevel(), error: this.error, worklet: this.worklet,
      buses: [...this.busSpecs].map(([name, b]) => ({ name, parent: name === 'master' ? null : b.parent || 'master', volume: b.volume ?? 1, mute: !!b.mute, effects: (b.effects || []).map((e) => e.type), sends: b.sends || {}, duck: b.duck?.by || null, lowpass: b.lowpass ?? null, highpass: b.highpass ?? null, live: this.busValues(name), reductionDb: this.buses.get(name)?.chain.effects.filter((e) => e.reduction !== undefined).map((e) => +e.reduction.toFixed(1)) || [] })), snapshots: Object.keys(this.snapshots),
      zones: [...this.zones].map(([name, z]) => ({ name, weight: z.weight ?? 0 })), spatial: this.spatialMode, music: this.musics.map((m) => m.info()),
      voices: this.voices.map((v) => ({ id: v.id, name: v.name, bus: v.bus, spatial: v.positional ? v.spatial : null, occlusion: +(v.occ || 0).toFixed(2), loop: v.loop, stream: v.stream, playing: v.playing, positional: v.positional, active: !!v.src,
        distance: +v.distance.toFixed(2), pan: v.positional ? +(v.pan || 0).toFixed(3) : null, level: +v.level.toFixed(4) })),
      samples: [...this.samples].map(([key, s]) => ({ key, seconds: +s.seconds.toFixed(2), renderMs: s.ms })),
      events: this.events.slice(-12), recipes: Object.keys(this.recipes),
    };
  }
}
