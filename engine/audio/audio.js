import { renderRecipe, SR } from './synth.js';
import { DEG } from '../core/math.js';
import { analyze, loudness } from './analyze.js';
import { buildChain, limiterOptions } from './live.js';

const GESTURES = ['pointerdown', 'keydown', 'touchend'];

export function attenuation(d, { refDistance: ref = 2, maxDistance: max = 40, rolloff = 1 } = {}) {
  if (d >= max) return 0;
  let g = ref / (ref + rolloff * (Math.max(d, ref) - ref));
  const f0 = max * 0.75;
  if (d > f0) { const u = (d - f0) / (max - f0); g *= 1 - u * u * (3 - 2 * u); }
  return g;
}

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
    try { b.input.disconnect(); b.fader.disconnect(); for (const g of b.sendNodes) g.disconnect(); } catch { }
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

  preload(name, params = {}) {
    this.recipe(name);
    if (this.unlocked) this.prepare(name, params); else this.preloads.push([name, params]);
  }

  define(name, recipe) {
    this.recipes[name] = typeof recipe === 'function' ? { render: recipe } : recipe;
    return name;
  }
  async load(name, path, opts = {}) {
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
        return { channels, loop: !!rec.loop, sampleRate: buf.sampleRate, seconds: buf.duration, ms: Math.round(performance.now() - t0), file: url };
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
    };
    v.play = () => { v.playing = true; if (!v.loop) this.trigger(v); return v; };
    v.stop = (fade = 0.2) => { v.playing = false; v.fade = fade; return v; };
    v.remove = () => { v.playing = false; v.fade = 0.05; v.removed = true; return v; };
    this.voices.push(v);
    return v;
  }
  play(name, opts = {}) {
    const v = this.add(name, { ...opts, loop: false, playing: false, transient: true });
    this.trigger(v);
    return v;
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
      this.voices = this.voices.filter((v) => !v.done);
    } catch (err) {
      if (!this.error) console.error(err);
      this.error = String(err);
    }
  }
  updateVoice(v, now, immediate = false) {
    let g = v.volume;
    if (v.positional) {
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
  }
  nodes(v) {
    if (v.gain) return;
    const ctx = this.ctx, dest = this.busNode(v.bus).input;
    v.gain = new GainNode(ctx, { gain: 0 });
    let head = v.gain;
    if (v.positional) { v.panner = new StereoPannerNode(ctx, { pan: v.pan || 0 }); head.connect(v.panner); head = v.panner; }
    if (v.effects?.length) { v.chain = buildChain(ctx, v.effects, this); head.connect(v.chain.input); head = v.chain.output; }
    head.connect(dest);
    v.sendNodes = Object.entries(v.sends || {}).map(([to, g]) => { const n = new GainNode(ctx, { gain: g }); head.connect(n).connect(this.busNode(to).input); return n; });
  }
  startSource(v, now) {
    const buf = this.bufferOf(v);
    if (!buf) return;
    this.nodes(v);
    const src = new AudioBufferSourceNode(this.ctx, { buffer: buf, loop: v.loop, playbackRate: v.rate });
    src.connect(v.gain);
    if (!v.loop) v.gain.gain.setValueAtTime(v.level, now);
    if (v.loop) {
      if (v.t0 === undefined) v.t0 = now - (v.phase0 * buf.duration) / v.rate;
      const off = ((((now - v.t0) * v.rate) % buf.duration) + buf.duration) % buf.duration;
      src.start(now, off);
    } else {
      src.start(now);
      src.onended = () => { if (v.src !== src) return; v.src = null; v.playing = false; if (v.transient) { this.disconnect(v); v.done = true; } };
    }
    v.src = src; v.stopAt = undefined;
  }
  release(v, when) {
    const src = v.src;
    if (!src) return;
    v.src = null; v.stopAt = undefined;
    try { src.stop(Math.max(when, this.ctx.currentTime)); } catch { }
    if (v.transient) src.onended = () => { this.disconnect(v); v.done = true; };
  }
  disconnect(v) { try { v.gain?.disconnect(); v.panner?.disconnect(); v.chain?.output.disconnect(); for (const n of v.sendNodes || []) n.disconnect(); } catch { } v.gain = v.panner = v.chain = null; v.sendNodes = []; }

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

  async measure({ sound, params = {}, listener = {}, source = null, seconds, volume = 1, refDistance = 2, maxDistance = 40, rolloff = 1 } = {}) {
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
      buses: [...this.busSpecs].map(([name, b]) => ({ name, parent: name === 'master' ? null : b.parent || 'master', volume: b.volume ?? 1, mute: !!b.mute, effects: (b.effects || []).map((e) => e.type), sends: b.sends || {}, duck: b.duck?.by || null, lowpass: b.lowpass ?? null, highpass: b.highpass ?? null, reductionDb: this.buses.get(name)?.chain.effects.filter((e) => e.reduction !== undefined).map((e) => +e.reduction.toFixed(1)) || [] })), snapshots: Object.keys(this.snapshots),
      voices: this.voices.map((v) => ({ id: v.id, name: v.name, bus: v.bus, loop: v.loop, playing: v.playing, positional: v.positional, active: !!v.src,
        distance: +v.distance.toFixed(2), pan: v.positional ? +(v.pan || 0).toFixed(3) : null, level: +v.level.toFixed(4) })),
      samples: [...this.samples].map(([key, s]) => ({ key, seconds: +s.seconds.toFixed(2), renderMs: s.ms })),
      events: this.events.slice(-12), recipes: Object.keys(this.recipes),
    };
  }
}
