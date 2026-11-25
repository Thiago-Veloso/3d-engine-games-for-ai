import { warn } from './validate.js';

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

export class Clock {
  constructor(engine = null) {
    this.engine = engine; this.scale = 1; this.paused = false;
    this.groups = new Map();
    this.effects = [];
    this.real = 0; this.now = 0; this.frame = 0; this.dt = 0; this.realDt = 0;
    this.rate = 0; this.tick = 0; this.acc = 0; this.alpha = 1; this.maxTicks = 8; this.dropped = 0; this.ticksLastFrame = 0; this.lockstep = true; this.deterministic = true;
    this.tickSystems = [];
    this.factors = new Map();
  }

  group(name, o) {
    let g = this.groups.get(name);
    if (!g) { g = { scale: 1, unscaled: false }; this.groups.set(name, g); }
    if (o !== undefined) {
      if (typeof o === 'number') g.scale = o;
      else { if (o.scale !== undefined) g.scale = o.scale; if (o.unscaled !== undefined) g.unscaled = !!o.unscaled; }
      this.factors.clear();
    }
    return g;
  }

  hitstop(seconds, { scale = 0, groups = null, fade = 0 } = {}) { return this.effect({ scale, seconds, fadeIn: 0, fadeOut: fade, groups }); }
  slow(scale, { seconds = Infinity, fadeIn = 0, fadeOut = 0, groups = null } = {}) { return this.effect({ scale, seconds, fadeIn, fadeOut, groups }); }
  effect({ scale, seconds, fadeIn, fadeOut, groups }) {
    if (!(scale >= 0)) { warn(`time: scale ${scale} must be 0 or more`); scale = 0; }
    const e = { scale, start: this.real, end: this.real + Math.max(0, seconds), fadeIn: Math.max(0, fadeIn), fadeOut: Math.max(0, fadeOut), groups: groups ? new Set([].concat(groups)) : null, stopped: false };
    e.stop = (fade = e.fadeOut) => { e.fadeOut = Math.max(0, fade); e.end = Math.min(e.end, this.real + e.fadeOut); return e; };
    this.effects.push(e); this.factors.clear();
    return e;
  }
  effectScale(e) {
    const t = this.real;
    let k = 1;
    if (e.fadeIn > 0) k = Math.min(k, smooth((t - e.start) / e.fadeIn));
    if (e.fadeOut > 0 && Number.isFinite(e.end)) k = Math.min(k, smooth((e.end - t) / e.fadeOut));
    return 1 + (e.scale - 1) * k;
  }

  advance(realDt) {
    this.realDt = realDt; this.real += realDt; this.frame++;
    if (this.effects.length) this.effects = this.effects.filter((e) => e.end > this.real);
    this.factors.clear();
    this.dt = this.dtFor('game', realDt);
    this.now += this.dt;
    return this.dt;
  }
  factor(group) {
    let f = this.factors.get(group);
    if (f !== undefined) return f;
    const g = this.groups.get(group);
    if (g?.unscaled) f = g.scale;
    else {
      f = this.paused ? 0 : this.scale * (g ? g.scale : 1);
      if (group !== 'game' && group !== undefined) { const gg = this.groups.get('game'); if (gg && !gg.unscaled) f *= gg.scale; }
      for (const e of this.effects) if (!e.groups || e.groups.has(group)) f *= this.effectScale(e);
    }
    this.factors.set(group, f);
    return f;
  }
  dtFor(group, realDt = this.realDt) { return realDt * this.factor(group); }

  fixed(rate, { maxTicks, lockstep, deterministic } = {}) {
    if (deterministic !== undefined) this.deterministic = !!deterministic;
    if (rate === false || rate === 0 || rate === null) { this.rate = 0; return this; }
    if (!(rate > 0)) { warn(`time.fixed: rate ${rate} must be ticks per second`); return this; }
    this.rate = rate;
    if (maxTicks !== undefined) this.maxTicks = Math.max(1, maxTicks | 0);
    if (lockstep !== undefined) this.lockstep = !!lockstep;
    return this;
  }
  addTick(fn, order = 0) { const s = { fn, order }; this.tickSystems.push(s); this.tickSystems.sort((a, b) => a.order - b.order); return () => { const i = this.tickSystems.indexOf(s); if (i >= 0) this.tickSystems.splice(i, 1); }; }

  runTicks(engine) {
    this.ticksLastFrame = 0;
    if (!this.rate) return;
    const h = 1 / this.rate;
    if (this.lockstep) { const st = engine.physics.stats; st.frameSteps = 0; st.frameMs = 0; }
    this.acc += this.dtFor('tick');
    let n = 0;
    while (this.acc >= h - 1e-9 && n < this.maxTicks) { this.step(); this.acc -= h; n++; }
    if (this.acc >= h) { this.dropped += this.acc - h * 0.5; this.acc = h * 0.5; }
    if (this.acc < 0) this.acc = 0;
    this.alpha = this.acc / h; this.ticksLastFrame = n;
  }
  step(n = 1) {
    const engine = this.engine, h = 1 / (this.rate || 60), w = engine.world, ph = engine.physics;
    for (let k = 0; k < n; k++) {
      for (const s of this.tickSystems) s.fn(w, h, this.tick);
      if (this.lockstep && ph.bodies.size) { if (this.deterministic) ph.ordered = true; ph.tick(h); }
      this.tick++;
    }
  }
  drivesPhysics() { return !!this.rate && this.lockstep; }

  info() {
    return { scale: this.scale, paused: this.paused, now: +this.now.toFixed(4), real: +this.real.toFixed(4), dt: this.dt, fixed: this.rate ? { rate: this.rate, tick: this.tick, alpha: +this.alpha.toFixed(3), ticksLastFrame: this.ticksLastFrame, dropped: +this.dropped.toFixed(4), lockstep: this.lockstep } : null,
      groups: Object.fromEntries([...this.groups].map(([k, g]) => [k, { ...g, factor: +this.factor(k).toFixed(4) }])), effects: this.effects.map((e) => ({ scale: e.scale, left: Number.isFinite(e.end) ? +(e.end - this.real).toFixed(3) : null, groups: e.groups ? [...e.groups] : null, now: +this.effectScale(e).toFixed(3) })) };
  }
  save() { return { scale: this.scale, paused: this.paused, real: this.real, now: this.now, frame: this.frame, tick: this.tick, acc: this.acc, alpha: this.alpha, dropped: this.dropped, groups: [...this.groups].map(([k, g]) => [k, { ...g }]), effects: this.effects.map((e) => ({ ...e })) }; }
  load(s) {
    Object.assign(this, { scale: s.scale, paused: s.paused, real: s.real, now: s.now, frame: s.frame, tick: s.tick, acc: s.acc, alpha: s.alpha, dropped: s.dropped });
    this.groups = new Map(s.groups.map(([k, g]) => [k, { ...g }]));
    this.effects = s.effects.map((e) => { const c = { ...e }; c.stop = (fade = c.fadeOut) => { c.fadeOut = Math.max(0, fade); c.end = Math.min(c.end, this.real + c.fadeOut); return c; }; return c; });
    this.factors.clear();
  }
}
