// Audio: ambient loops, one-shots and positional sources on Web Audio; the listener is the camera (position and yaw).
// Browsers block sound until the first user gesture, so the AudioContext is only created then. Before that, sounds
// are only recorded (and one-shots logged), which keeps headless renders and the CLI free of audio hardware and warnings.
import { renderRecipe, SR } from './synth.js';
import { DEG } from '../core/math.js';

const GESTURES = ['pointerdown', 'keydown', 'touchend'];

/** Distance gain: inverse rolloff from refDistance, smoothly faded to 0 over the last quarter before maxDistance. */
export function attenuation(d, { refDistance: ref = 2, maxDistance: max = 40, rolloff = 1 } = {}) {
  if (d >= max) return 0;
  let g = ref / (ref + rolloff * (Math.max(d, ref) - ref));
  const f0 = max * 0.75;
  if (d > f0) { const u = (d - f0) / (max - f0); g *= 1 - u * u * (3 - 2 * u); }
  return g;
}

/**
 * Where a source is for a listener at lp looking along yaw (radians, 0 = -Z): distance, stereo pan (-1..1, softened
 * to +-0.8 so a sound at the side still reaches the far ear, and to 0 near the head) and a gain that dips a little
 * for sounds behind (front/back cue without HRTF).
 */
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
    this.recipes = {}; // the game's recipes (define)
    this.samples = new Map(); // key -> rendered sample { channels, loop, sampleRate, seconds, ms }
    this.pending = new Map(); // key -> Promise of a sample rendered in the worker
    this.failed = new Set();
    this.preloads = [];
    this.buffers = new Map(); // key -> AudioBuffer
    this.voices = []; this.nextId = 1;
    this._volume = 1; this._muted = false;
    this.maxOneShots = 24; this.time = 0;
    this.events = [];
    this.onGesture = () => this.unlock();
    if (this.available) for (const g of GESTURES) addEventListener(g, this.onGesture, true);
  }

  /** Master volume 0..1. */
  get volume() { return this._volume; }
  set volume(v) { this._volume = Math.max(0, Number(v) || 0); this.applyMaster(); }
  get muted() { return this._muted; }
  set muted(m) { this._muted = !!m; this.applyMaster(); }
  applyMaster() { if (this.master) this.master.gain.setTargetAtTime(this._muted ? 0 : this._volume, this.ctx.currentTime, 0.05); }

  /** Creates and resumes the AudioContext (called by the first click or key press). Returns whether sound runs. */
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
    // safety limiter so many sounds at once never clip
    this.limiter = new DynamicsCompressorNode(ctx, { threshold: -6, knee: 6, ratio: 12, attack: 0.003, release: 0.25 });
    this.analyser = new AnalyserNode(ctx, { fftSize: 2048 });
    this.master.connect(this.limiter).connect(ctx.destination);
    this.limiter.connect(this.analyser);
  }
  onRunning() {
    if (this.unlocked) return;
    this.unlocked = true;
    for (const g of GESTURES) removeEventListener(g, this.onGesture, true);
    // render what the scene will need now, so the first play does not stall a frame
    for (const v of this.voices) this.prepare(v.name, v.params);
    for (const [name, params] of this.preloads) this.prepare(name, params);
    this.update(0);
  }
  /** Renders a sound ahead of its first play() (after the first gesture; in a worker for module recipes). */
  preload(name, params = {}) {
    this.recipe(name);
    if (this.unlocked) this.prepare(name, params); else this.preloads.push([name, params]);
  }

  /**
   * Adds a sound recipe: { loop, level: { peak } | { rms }, defaults, render(params, rng, dsp) => Float32Array } (or just
   * the render function). Add module (URL of the ES module that exports the recipe, e.g. import.meta.url) and export (its
   * export name) to render it in a worker instead of on the main thread: worth it for long loops.
   */
  define(name, recipe) {
    this.recipes[name] = typeof recipe === 'function' ? { render: recipe } : recipe;
    return name;
  }
  /**
   * A sound from an audio file (WAV, MP3, AAC/M4A, Ogg, Opus, FLAC: whatever the browser decodes), decoded once with
   * decodeAudioData (no user gesture needed). path: relative to the game folder ('media/rain.ogg') or absolute.
   * opts: loop, level ({ peak } or { rms }: normalized like recipes; default: as recorded). Resolves to the sample summary.
   * Then use the name like any recipe: play(name), scene.sound(name, opts).
   */
  async load(name, path, opts = {}) {
    this.define(name, { url: path, ...opts });
    const s = await this.prepare(name, {});
    if (!s) throw new Error(`sound "${name}" (${path}) could not be decoded: ${this.error}`);
    return { name, seconds: +s.seconds.toFixed(3), channels: s.channels.length, sampleRate: s.sampleRate, ms: s.ms };
  }
  /** Decodes an audio file into a sample (cached per file). */
  decodeFile(rec) {
    const url = this.engine.assets ? this.engine.assets.resolve(rec.url) : rec.url;
    this.files = this.files || new Map();
    if (!this.files.has(url)) {
      const t0 = performance.now();
      this.files.set(url, (async () => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`sound file ${url}: HTTP ${res.status}`);
        const data = await res.arrayBuffer();
        // an offline context decodes without the user gesture a live AudioContext waits for
        const ctx = new OfflineAudioContext(1, 1, this.ctx?.sampleRate || SR);
        const buf = await ctx.decodeAudioData(data);
        const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i).slice());
        const lv = rec.level;
        if (lv) { // optional normalization, as recipes do
          let peak = 0, sq = 0, n = 0;
          for (const c of channels) for (const x of c) { peak = Math.max(peak, Math.abs(x)); sq += x * x; n++; }
          const k = lv.peak ? lv.peak / (peak || 1) : lv.rms ? lv.rms / (Math.sqrt(sq / n) || 1) : 1;
          for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= k;
        }
        return { channels, loop: !!rec.loop, sampleRate: buf.sampleRate, seconds: buf.duration, ms: Math.round(performance.now() - t0), file: url };
      })());
      const job = this.files.get(url);
      job.catch(() => { if (this.files.get(url) === job) this.files.delete(url); }); // a 404 while the file is being written is retried later
    }
    return this.files.get(url);
  }
  recipe(name) {
    const r = this.recipes[name];
    if (!r) throw new Error(`Unknown sound "${name}". Known: ${Object.keys(this.recipes).join(', ')}`);
    return r;
  }
  keyOf(name, params) { return name + JSON.stringify(params || {}); }
  /** Renders (or returns the cached) sample now, on this thread. */
  sample(name, params = {}) {
    const key = this.keyOf(name, params);
    let s = this.samples.get(key);
    if (!s) {
      const rec = this.recipe(name);
      if (rec.url) { // files decode asynchronously: reuse the decoded file under any params key once it is there
        s = [...this.samples.values()].find((x) => x.file && x.file === (this.engine.assets ? this.engine.assets.resolve(rec.url) : rec.url));
        if (!s) throw new Error(`sound "${name}" is a file that is not decoded yet: await scene.audio.load(name, path) first`);
      } else s = renderRecipe(rec, params);
      this.samples.set(key, s);
    }
    return s;
  }
  /** Renders a sample (in the worker for module recipes); resolves when it is cached. */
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

  /**
   * A sound that stays in the scene (ambience, a stream, a radio, a door's creak). name: recipe. opts: volume, rate,
   * loop (default: the recipe's), playing (default: loops true), position [x,y,z] or entity (+ offset in its local space)
   * for a positional sound, refDistance (full volume within, m), maxDistance (silent beyond, m), rolloff, params (recipe
   * params, e.g. { seed, variant }). Returns a handle: play(), stop(fade), remove(), and live fields volume, rate,
   * position, playing; read distance and level.
   */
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
    };
    v.play = () => { v.playing = true; if (!v.loop) this.trigger(v); return v; };
    v.stop = (fade = 0.2) => { v.playing = false; v.fade = fade; return v; };
    v.remove = () => { v.playing = false; v.fade = 0.05; v.removed = true; return v; };
    this.voices.push(v);
    return v;
  }
  /** Fires a one-shot. Same opts as add (position or entity for a positional one). Returns the voice. */
  play(name, opts = {}) {
    const v = this.add(name, { ...opts, loop: false, playing: false, transient: true });
    this.trigger(v);
    return v;
  }
  /** Starts a non-loop voice from the beginning (restarts it if it was playing). */
  trigger(v) {
    v.playing = true;
    this.log(v.name, v.transient ? 'play' : 'trigger', v.positional ? { at: this.sourcePos(v).map((n) => +n.toFixed(2)) } : {});
    if (!this.unlocked) { // before the first gesture nothing plays: only the log above remains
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

  /** World position of a positional voice (follows its entity's transform: position, yaw, uniform scale). */
  sourcePos(v) {
    if (v.entity === undefined) return v.position || [0, 0, 0];
    const t = this.engine.world.get(v.entity, 'transform');
    if (!t) return v.position || [0, 0, 0];
    const p = t.position || [0, 0, 0], yaw = ((t.rotation && t.rotation[1]) || 0) * DEG;
    const sc = typeof t.scale === 'number' ? t.scale : 1, [ox, oy, oz] = v.offset;
    return [p[0] + (ox * Math.cos(yaw) + oz * Math.sin(yaw)) * sc, p[1] + oy * sc, p[2] + (-ox * Math.sin(yaw) + oz * Math.cos(yaw)) * sc];
  }

  /** Per frame: voice gains and pans for the camera, starting and virtualizing loops. */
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
  /** The listener is the camera: position and yaw. */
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
    const ctx = this.ctx;
    v.gain = new GainNode(ctx, { gain: 0 });
    if (v.positional) {
      // distance goes into v.gain (attenuation()), direction into a stereo pan (spatial())
      v.panner = new StereoPannerNode(ctx, { pan: v.pan || 0 });
      v.gain.connect(v.panner).connect(this.master);
    } else v.gain.connect(this.master);
  }
  startSource(v, now) {
    const buf = this.bufferOf(v);
    if (!buf) return; // still rendering: the next update starts it
    this.nodes(v);
    const src = new AudioBufferSourceNode(this.ctx, { buffer: buf, loop: v.loop, playbackRate: v.rate });
    src.connect(v.gain);
    if (!v.loop) v.gain.gain.setValueAtTime(v.level, now); // one-shots start at full level (no fade on the attack)
    if (v.loop) {
      // loops keep a virtual playhead, so a far source that was stopped resumes where it would be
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
    try { src.stop(Math.max(when, this.ctx.currentTime)); } catch { /* already stopped */ }
    if (v.transient) src.onended = () => { this.disconnect(v); v.done = true; };
  }
  disconnect(v) { try { v.gain?.disconnect(); v.panner?.disconnect(); } catch { /* not connected */ } v.gain = v.panner = null; }

  /** Live output level of the master bus in dBFS (-120 when silent or locked). */
  outputLevel() {
    if (!this.analyser) return -120;
    const a = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(a);
    let s = 0; for (const x of a) s += x * x;
    return +Math.max(-120, 10 * Math.log10(s / a.length + 1e-12)).toFixed(1);
  }

  /** Levels of a recipe (for checks): duration, peak, rms, loop seam, zero-crossing rate, RMS envelope in dB per `step` s. */
  inspect(name, params = {}, step = 0.1) {
    const s = this.sample(name, params), c = s.channels[0], win = Math.max(1, Math.round(step * s.sampleRate)), env = [];
    for (let i = 0; i < c.length; i += win) { let q = 0; const e = Math.min(c.length, i + win); for (let j = i; j < e; j++) q += c[j] * c[j]; env.push(Math.round(Math.max(-120, 10 * Math.log10(q / (e - i) + 1e-12)))); }
    let peak = 0, sq = 0, diff = 0, zc = 0;
    for (let i = 0; i < c.length; i++) { peak = Math.max(peak, Math.abs(c[i])); sq += c[i] * c[i]; if (i) { diff += Math.abs(c[i] - c[i - 1]); if ((c[i] >= 0) !== (c[i - 1] >= 0)) zc++; } }
    diff /= c.length;
    return { name, params, loop: s.loop, channels: s.channels.length, seconds: +s.seconds.toFixed(3), renderMs: s.ms, peak: +peak.toFixed(3), rmsDb: +(10 * Math.log10(sq / c.length)).toFixed(1),
      zeroCrossHz: Math.round(zc / s.seconds / 2), loopSeam: s.loop ? +(Math.abs(c[c.length - 1] - c[0]) / diff).toFixed(2) : null, envelopeDb: env };
  }

  /**
   * Renders a sound offline through the same nodes as live play (gain with attenuation, stereo panner) for a
   * listener and a source position, and returns left/right RMS. Needs no user gesture and no audio device.
   */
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

  /** Summary for the debug API. */
  info() {
    return {
      available: this.available, unlocked: this.unlocked, state: this.ctx ? this.ctx.state : 'locked', volume: this._volume, muted: this._muted,
      sampleRate: this.ctx?.sampleRate || null, outputDb: this.outputLevel(), error: this.error,
      voices: this.voices.map((v) => ({ id: v.id, name: v.name, loop: v.loop, playing: v.playing, positional: v.positional, active: !!v.src,
        distance: +v.distance.toFixed(2), pan: v.positional ? +(v.pan || 0).toFixed(3) : null, level: +v.level.toFixed(4) })),
      samples: [...this.samples].map(([key, s]) => ({ key, seconds: +s.seconds.toFixed(2), renderMs: s.ms })),
      events: this.events.slice(-12), recipes: Object.keys(this.recipes),
    };
  }
}
