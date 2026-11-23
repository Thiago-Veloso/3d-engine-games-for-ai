// Gameplay kit: events, items and inventory, stats that change over time, the day clock, objectives, save/load.
// Plain data + small classes. Games use them through the scene API (scene.events, scene.inventory(), ...).

/** Minimal event bus: on(name, fn) returns an unsubscribe function; emit(name, data). */
export class Events {
  constructor() { this.map = new Map(); }
  on(name, fn) { if (!this.map.has(name)) this.map.set(name, new Set()); this.map.get(name).add(fn); return () => this.map.get(name)?.delete(fn); }
  once(name, fn) { const off = this.on(name, (d) => { off(); fn(d); }); return off; }
  emit(name, data) { for (const fn of [...(this.map.get(name) || [])]) fn(data); }
}

/**
 * Items and an inventory. defs: { wood: { name: 'Wood', icon: '🪵', stack: 99 }, ... }.
 * Emits 'inventory' { id, count, delta } on the event bus on every change.
 */
export class Inventory {
  constructor(defs = {}, events, { slots = 24 } = {}) { this.defs = defs; this.events = events; this.slots = slots; this.counts = new Map(); }
  define(id, def) { this.defs[id] = def; }
  count(id) { return this.counts.get(id) || 0; }
  has(id, n = 1) { return this.count(id) >= n; }
  /** Adds n of an item. Returns how many fit. */
  add(id, n = 1) {
    const stack = this.defs[id]?.stack ?? 999;
    if (!this.counts.has(id) && this.counts.size >= this.slots) return 0;
    const fit = Math.min(n, stack - this.count(id));
    if (fit <= 0) return 0;
    this.counts.set(id, this.count(id) + fit);
    this.events?.emit('inventory', { id, count: this.count(id), delta: fit });
    return fit;
  }
  /** Removes n if available. Returns true on success. */
  remove(id, n = 1) {
    if (!this.has(id, n)) return false;
    const c = this.count(id) - n;
    c > 0 ? this.counts.set(id, c) : this.counts.delete(id);
    this.events?.emit('inventory', { id, count: c, delta: -n });
    return true;
  }
  /** Crafting helper: consumes inputs { wood: 3, stone: 1 } and adds outputs { axe: 1 } if all inputs are there. */
  craft(inputs, outputs) {
    if (!Object.entries(inputs).every(([id, n]) => this.has(id, n))) return false;
    for (const [id, n] of Object.entries(inputs)) this.remove(id, n);
    for (const [id, n] of Object.entries(outputs)) this.add(id, n);
    return true;
  }
  /** [{ id, name, icon, count }] for UIs. */
  list() { return [...this.counts].map(([id, count]) => ({ id, count, name: this.defs[id]?.name || id, icon: this.defs[id]?.icon || '•' })); }
  toJSON() { return Object.fromEntries(this.counts); }
  load(data) { this.counts = new Map(Object.entries(data || {})); this.events?.emit('inventory', { reload: true }); }
}

/**
 * Stats that change over time (health, hunger, thirst, stamina, warmth).
 * defs: { hunger: { value: 100, max: 100, rate: -0.5 (per real second), min: 0 } }.
 * Emits 'stat' { id, value } when a value crosses an integer, and 'stat:empty' { id } once when it reaches min.
 */
export class Stats {
  constructor(defs = {}, events) {
    this.events = events; this.s = {};
    for (const [id, d] of Object.entries(defs)) this.define(id, d);
  }
  define(id, { value = 100, max = 100, min = 0, rate = 0 } = {}) { this.s[id] = { value, max, min, rate, empty: false, mods: new Map() }; }
  get(id) { return this.s[id]?.value ?? 0; }
  set(id, v) {
    const st = this.s[id]; if (!st) return;
    const before = st.value;
    st.value = Math.max(st.min, Math.min(st.max, v));
    if (Math.floor(before) !== Math.floor(st.value)) this.events?.emit('stat', { id, value: st.value });
    if (st.value <= st.min && !st.empty) { st.empty = true; this.events?.emit('stat:empty', { id }); }
    if (st.value > st.min) st.empty = false;
  }
  add(id, d) { this.set(id, this.get(id) + d); }
  /** Temporary rate change (e.g. 'cold': -0.5 while outside at night). Remove with modifier(id, name, 0). */
  modifier(id, name, rate) { const st = this.s[id]; if (!st) return; rate ? st.mods.set(name, rate) : st.mods.delete(name); }
  update(dt) {
    for (const [id, st] of Object.entries(this.s)) {
      let r = st.rate; for (const m of st.mods.values()) r += m;
      if (r) this.set(id, st.value + r * dt);
    }
  }
  toJSON() { return Object.fromEntries(Object.entries(this.s).map(([id, st]) => [id, st.value])); }
  load(data) { for (const [id, v] of Object.entries(data || {})) this.set(id, v); }
}

/**
 * Day clock: moves the sun (env.time) and counts days. dayMinutes = real minutes per game day.
 * Emits 'clock:hour' { hour, day } on every new game hour and 'clock:day' { day } at midnight.
 * scale: game seconds per real second, for stat rates in game time.
 */
export class Clock {
  constructor(env, events, { start = 8, dayMinutes = 12, day = 1, running = true } = {}) {
    Object.assign(this, { env, events, hours: start, dayMinutes, day, running });
    this.env.time = start;
  }
  get scale() { return (24 * 3600) / (this.dayMinutes * 60); }
  get isNight() { return this.hours < 6 || this.hours >= 20; }
  update(dt) {
    if (!this.running) return;
    const before = this.hours;
    this.hours += (dt * 24) / (this.dayMinutes * 60);
    if (Math.floor(this.hours) !== Math.floor(before)) this.events?.emit('clock:hour', { hour: Math.floor(this.hours) % 24, day: this.day });
    if (this.hours >= 24) { this.hours -= 24; this.day++; this.events?.emit('clock:day', { day: this.day }); }
    this.env.time = this.hours;
  }
  /** Jumps forward (sleep). */
  skip(hours) { this.update((hours * this.dayMinutes * 60) / 24); }
  toJSON() { return { hours: this.hours, day: this.day }; }
  load(d) { if (d) { this.hours = d.hours; this.day = d.day; this.env.time = d.hours; } }
}

/**
 * Objectives: an ordered list of steps, each with a check() or completed by name.
 * steps: [{ id, text, check?: () => bool, onDone?: () => void }]. Shows the current step in the UI.
 */
export class Objectives {
  constructor(steps, ui, events) { Object.assign(this, { steps, ui, events, index: 0 }); this.show(); }
  get current() { return this.steps[this.index] || null; }
  show() { this.ui?.objective(this.current ? this.current.text : ''); }
  complete(id) { if (this.current && (!id || this.current.id === id)) this.advance(); }
  advance() {
    const done = this.current; if (!done) return;
    this.index++;
    done.onDone?.();
    this.events?.emit('objective', { done: done.id, next: this.current?.id || null });
    this.show();
  }
  update() { const c = this.current; if (c?.check && c.check()) this.advance(); }
  toJSON() { return { index: this.index }; }
  load(d) { if (d) { this.index = d.index; this.show(); } }
}

/** Save and load to the browser (localStorage), per game and slot. parts: { name: obj with toJSON/load }. */
export class SaveGame {
  constructor(game) { this.key = (slot) => `motor:${game}:${slot}`; this.parts = {}; }
  register(name, obj) { this.parts[name] = obj; }
  save(slot = 'auto', extra = {}) {
    const data = { at: Date.now(), extra, ...Object.fromEntries(Object.entries(this.parts).map(([k, o]) => [k, o.toJSON()])) };
    try { localStorage.setItem(this.key(slot), JSON.stringify(data)); return true; } catch { return false; }
  }
  load(slot = 'auto') {
    let data; try { data = JSON.parse(localStorage.getItem(this.key(slot)) || 'null'); } catch { data = null; }
    if (!data) return null;
    for (const [k, o] of Object.entries(this.parts)) if (k in data) o.load(data[k]);
    return data;
  }
  exists(slot = 'auto') { try { return !!localStorage.getItem(this.key(slot)); } catch { return false; } }
  clear(slot = 'auto') { try { localStorage.removeItem(this.key(slot)); } catch {} }
}
