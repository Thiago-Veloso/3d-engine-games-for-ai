const UNITS = ['now', 'beat', 'bar', 'end'];

export class Music {
  constructor(audio, spec = {}) {
    this.audio = audio;
    this.name = spec.name || 'music';
    this.bus = spec.bus || (audio.busSpecs.has('music') ? 'music' : 'master');
    this.tempo = spec.tempo ?? 120; this.beatsPerBar = spec.beatsPerBar ?? 4;
    this.lookahead = spec.lookahead ?? 0.12;
    this.sections = {}; this.states = {}; this.params = { ...(spec.params || {}) };
    for (const [n, s] of Object.entries(spec.sections || {})) this.section(n, s);
    for (const [n, s] of Object.entries(spec.states || {})) this.state(n, s);
    this.current = null; this.queued = null; this.stateName = null; this.stateSpec = null;
    this.clock = null; this.listeners = { beat: [], bar: [], section: [] };
    this.emitted = -1; this.playing = false; this.log = [];
    this.volume = spec.volume ?? 1;
  }

  section(name, spec) {
    const stems = typeof spec.stems === 'string' ? { main: spec.stems } : { ...(spec.stems || {}) };
    if (!Object.keys(stems).length) throw new Error(`music section "${name}": give stems: { stemName: soundName }`);
    this.sections[name] = { loop: true, ...spec, stems, name };
    for (const s of Object.values(stems)) this.audio.recipe(typeof s === 'string' ? s : s.sound);
    return name;
  }
  state(name, spec) { this.states[name] = spec; return name; }
  param(name, value) { if (value === undefined) return this.params[name]; this.params[name] = value; return value; }

  prepare() { return Promise.all(Object.values(this.sections).flatMap((s) => Object.values(s.stems).map((st) => this.audio.prepare(typeof st === 'string' ? st : st.sound, st.params || {})))); }

  secondsPerBeat(sec = this.current?.spec) { return 60 / (sec?.tempo ?? this.tempo); }
  barBeats(sec = this.current?.spec) { return sec?.beatsPerBar ?? this.beatsPerBar; }
  lengthOf(sec) {
    if (sec.bars) return sec.bars * this.barBeats(sec) * this.secondsPerBeat(sec);
    let len = 0;
    for (const st of Object.values(sec.stems)) { const b = this.audio.bufferFor(typeof st === 'string' ? st : st.sound, st.params || {}); if (b) len = Math.max(len, b.duration); }
    return len || 1;
  }

  position(t = this.audio.ctx?.currentTime ?? 0) {
    const c = this.clock;
    if (!c) return null;
    const beats = (t - c.t0) / c.spb, bar = Math.floor(beats / c.bpb);
    return { time: t, beats, beat: Math.floor(beats), bar, beatInBar: Math.floor(beats - bar * c.bpb), sectionTime: t - c.t0 };
  }
  next(unit = 'bar', from) {
    const ctx = this.audio.ctx, t = Math.max(from ?? 0, (ctx?.currentTime ?? 0) + this.lookahead), c = this.clock;
    if (!c || unit === 'now') return t;
    if (typeof unit === 'number') unit = { bars: unit };
    if (typeof unit === 'string' ? !UNITS.includes(unit) : !(unit?.beats || unit?.bars)) throw new Error(`music: at must be ${UNITS.join(', ')}, a number of bars, { bars } or { beats }`);
    const step = unit === 'beat' ? c.spb : unit === 'bar' ? c.spb * c.bpb : unit === 'end' ? c.length : unit.beats ? unit.beats * c.spb : unit.bars * c.spb * c.bpb;
    const k = Math.ceil((t - c.t0) / step - 1e-6);
    return c.t0 + Math.max(0, k) * step;
  }

  play(section, opts = {}) {
    const a = this.audio;
    if (!this.sections[section]) throw new Error(`Unknown music section "${section}". Known: ${Object.keys(this.sections).join(', ')}`);
    this.playing = true;
    this.request = { section, opts };
    if (!a.unlocked) return this;
    this.request = null;
    const ctx = a.ctx, spec = this.sections[section];
    const when = opts.when ?? this.next(this.current ? opts.at ?? 'bar' : 'now');
    const fade = opts.fade ?? (this.current ? 0.05 : 0);
    let offset = 0;
    if (opts.offset === 'keep' && this.clock) offset = ((when - this.clock.t0) % this.lengthOf(spec) + this.lengthOf(spec)) % this.lengthOf(spec);
    else if (typeof opts.offset === 'number') offset = opts.offset;
    if (this.current) this.stopSection(this.current, when, opts.fadeOut ?? fade);
    if (opts.stinger) a.play(opts.stinger, { bus: this.bus, when, volume: opts.stingerVolume ?? 1, params: opts.stingerParams });
    const sec = this.startSection(spec, when, offset, opts.fadeIn ?? (fade > 0.05 ? fade : 0));
    this.current = sec; this.queued = null;
    const spb = this.secondsPerBeat(spec);
    this.clock = { t0: when - offset, spb, bpb: this.barBeats(spec), length: sec.length };
    this.emitted = Math.floor((ctx.currentTime - this.clock.t0) / spb) - 1;
    this.event('section', { section, when: +when.toFixed(4), offset: +offset.toFixed(3) });
    this.applyState(0);
    return this;
  }
  set(state, opts = {}) {
    if (!this.states[state]) throw new Error(`Unknown music state "${state}". Known: ${Object.keys(this.states).join(', ')}`);
    const st = this.states[state];
    this.stateName = state; this.stateSpec = st;
    this.event('state', { state });
    if (st.section && (!this.current || this.current.spec.name !== st.section)) this.play(st.section, { ...st.transition, ...opts });
    else this.applyState(opts.fade ?? st.fade ?? 1, opts.at ? this.next(opts.at) : undefined);
    return this;
  }
  stop({ at = 'now', fade = 1 } = {}) {
    this.playing = false; this.request = null;
    if (this.current && this.audio.unlocked) { const when = this.next(at); this.stopSection(this.current, when, fade); }
    this.current = null; this.clock = null;
    return this;
  }
  on(kind, fn) { (this.listeners[kind] || (this.listeners[kind] = [])).push(fn); return () => { const l = this.listeners[kind], i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }; }

  startSection(spec, when, offset, fadeIn) {
    const a = this.audio, ctx = a.ctx, out = new GainNode(ctx, { gain: fadeIn > 0 ? 0 : this.volume });
    if (fadeIn > 0) { out.gain.setValueAtTime(0, when); out.gain.linearRampToValueAtTime(this.volume, when + fadeIn); }
    out.connect(a.busNode(this.bus).input);
    const length = this.lengthOf(spec), sec = { spec, out, stems: {}, when, length, missing: [] };
    for (const [stem, st] of Object.entries(spec.stems)) {
      const sound = typeof st === 'string' ? st : st.sound, buf = a.bufferFor(sound, st.params || {});
      const g = new GainNode(ctx, { gain: this.stemTarget(spec, stem) });
      g.connect(out);
      sec.stems[stem] = { gain: g, sound, level: g.gain.value };
      if (!buf) { sec.missing.push(sound); continue; }
      const src = new AudioBufferSourceNode(ctx, { buffer: buf, loop: !!spec.loop });
      if (spec.loop) { src.loopStart = 0; src.loopEnd = Math.min(buf.duration, length); }
      src.connect(g);
      src.start(Math.max(when, ctx.currentTime), Math.min(offset, buf.duration - 1e-3));
      sec.stems[stem].src = src;
    }
    if (sec.missing.length) a.error = `music section "${spec.name}": stems not ready (${sec.missing.join(', ')}); await music.prepare() first`;
    if (!spec.loop) sec.endsAt = when - offset + length;
    return sec;
  }
  stopSection(sec, when, fade) {
    const g = sec.out.gain, t = Math.max(when, this.audio.ctx.currentTime);
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else { g.cancelScheduledValues(t); g.setValueAtTime(this.volume, t); }
    g.linearRampToValueAtTime(0, t + Math.max(0.005, fade));
    for (const s of Object.values(sec.stems)) try { s.src?.stop(t + Math.max(0.005, fade) + 0.02); } catch { }
    setTimeout(() => { try { sec.out.disconnect(); } catch { } }, (t - this.audio.ctx.currentTime + fade + 0.5) * 1000);
  }
  stemTarget(spec, stem) {
    const st = this.stateSpec, p = this.params;
    let v = st?.stems && stem in st.stems ? st.stems[stem] : spec.levels?.[stem] ?? 1;
    if (typeof v === 'function') v = v(p);
    return Math.max(0, Number(v) || 0);
  }
  applyState(fade, at) {
    const sec = this.current; if (!sec) return;
    const ctx = this.audio.ctx, t = at ?? ctx.currentTime;
    for (const [stem, s] of Object.entries(sec.stems)) {
      const v = this.stemTarget(sec.spec, stem);
      if (Math.abs(v - s.level) < 1e-4) continue;
      s.level = v;
      const g = s.gain.gain;
      if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); }
      if (fade > 0) g.linearRampToValueAtTime(v, t + fade); else g.setValueAtTime(v, t);
    }
  }

  update() {
    const a = this.audio;
    if (!a.unlocked) return;
    if (this.request) { const r = this.request; this.play(r.section, r.opts); }
    const sec = this.current; if (!sec) return;
    const ctx = a.ctx, horizon = ctx.currentTime + this.lookahead;
    if (sec.missing.length && !sec.retried) {
      sec.retried = true;
      Promise.all(sec.missing.map((s) => a.prepare(s))).then(() => { if (this.current === sec) this.play(sec.spec.name, { at: 'now', offset: 'keep', fade: 0.05 }); });
    }
    if (sec.endsAt !== undefined && !this.queued && horizon >= sec.endsAt - this.lookahead) {
      const nx = sec.spec.next;
      if (nx) { this.queued = nx; this.play(nx, { when: sec.endsAt, fade: 0 }); }
      else if (horizon >= sec.endsAt) { this.current = null; this.clock = null; this.playing = false; return; }
    }
    this.applyState(0.08);
    const c = this.clock; if (!c) return;
    const last = Math.floor((horizon - c.t0) / c.spb);
    for (let b = this.emitted + 1; b <= last; b++) {
      const time = c.t0 + b * c.spb, info = { beat: b, bar: Math.floor(b / c.bpb), beatInBar: ((b % c.bpb) + c.bpb) % c.bpb, time, in: time - ctx.currentTime, section: sec.spec.name };
      for (const fn of this.listeners.beat) fn(info);
      if (info.beatInBar === 0) for (const fn of this.listeners.bar) fn(info);
    }
    this.emitted = Math.max(this.emitted, last);
  }
  event(kind, extra) { this.log.push({ t: +(this.audio.ctx?.currentTime ?? 0).toFixed(3), kind, ...extra }); if (this.log.length > 32) this.log.shift(); for (const fn of this.listeners[kind] || []) if (kind !== 'beat' && kind !== 'bar') fn(extra); }

  info() {
    const pos = this.position();
    return {
      name: this.name, bus: this.bus, playing: this.playing, section: this.current?.spec.name || null, state: this.stateName, params: this.params,
      tempo: this.current ? 60 / this.secondsPerBeat() : this.tempo, beatsPerBar: this.barBeats(),
      bar: pos?.bar ?? null, beat: pos ? pos.beatInBar : null, sectionSeconds: this.current ? +this.current.length.toFixed(3) : null,
      stems: this.current ? Object.fromEntries(Object.entries(this.current.stems).map(([k, s]) => [k, { sound: s.sound, level: +s.level.toFixed(3), playing: !!s.src }])) : {},
      events: this.log.slice(-8),
    };
  }
}
