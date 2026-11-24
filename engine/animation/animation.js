// Animation tool: animates any numeric property (or array of numbers, or '#rrggbb' color) of any component of any entity,
// with easing, keyframes, delay, loop, ping-pong, speed, events and promises. One system updates every animation.
// Examples of paths: 'transform.rotation', 'transform.position', 'transform.scale', 'light.intensity', 'light.color',
// 'particles.opacity', 'myComponent.openness'. Games build their own motion (doors, lifts, cutscenes) on top of it.
export const EASE = {
  linear: (t) => t,
  smooth: (t) => t * t * (3 - 2 * t),
  in: (t) => t * t, out: (t) => 1 - (1 - t) * (1 - t), inOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: (t) => t * t * t, outCubic: (t) => 1 - Math.pow(1 - t, 3),
  back: (t) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
  elastic: (t) => (t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1),
  bounce: (t) => { const n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75; if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375; return n * (t -= 2.625 / d) * t + 0.984375; },
  step: (t) => (t < 1 ? 0 : 1),
};
const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgbHex = (c) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
function mixValue(a, b, t) {
  if (typeof a === 'number') return a + (b - a) * t;
  if (Array.isArray(a)) return a.map((x, i) => x + (b[i] - x) * t);
  if (isHex(a) && isHex(b)) { const ca = hexRgb(a), cb = hexRgb(b); return rgbHex(ca.map((x, i) => x + (cb[i] - x) * t)); }
  return t < 1 ? a : b;
}
const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
function setPath(obj, path, v) { const ks = path.split('.'); let o = obj; for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]] ?? (o[ks[i]] = {}); o[ks[ks.length - 1]] = v; }
const clone = (v) => (Array.isArray(v) ? v.slice() : v);

export class Animator {
  constructor(engine) {
    this.engine = engine; this.list = new Set();
    engine.world.addSystem((world, dt) => this.update(dt), -10);
  }
  /**
   * Animates properties of an entity. props: { 'component.path': target | [[time, value], ...] (keyframes, seconds) }.
   * opts: duration, delay, ease (name or fn, per animation or per key [time, value, ease]), loop (true | count),
   * yoyo (ping-pong), speed, from ({ path: value }, default: current), onUpdate(t), onDone, events: [[time, fn]].
   * Returns a handle: { promise (then-able), pause(), resume(), stop(), reverse(), seek(t), speed, done }.
   * Animating `transform` paths of a static model makes it dynamic (static: false) first, so it follows the animation.
   */
  animate(entity, props, opts = {}) {
    const w = this.engine.world;
    const model = w.get(entity, 'model');
    if (model && model.static !== false && Object.keys(props).some((p) => p.startsWith('transform.'))) { model.static = false; w.touchRender(entity); }
    const tracks = Object.entries(props).map(([path, spec]) => {
      const [comp, ...rest] = path.split('.'), field = rest.join('.');
      const target = w.get(entity, comp);
      if (!target) throw new Error(`animate: entity ${entity} has no component "${comp}"`);
      const cur = clone(getPath(target, field));
      let keys;
      if (Array.isArray(spec) && Array.isArray(spec[0]) && typeof spec[0][0] === 'number' && spec[0].length >= 2 && (spec.length > 1 || spec[0].length === 3)) keys = spec.map((k) => ({ t: k[0], v: k[1], ease: k[2] }));
      else keys = [{ t: 0, v: opts.from?.[path] ?? cur }, { t: opts.duration ?? 1, v: spec }];
      if (keys[0].t > 0) keys.unshift({ t: 0, v: cur });
      return { target, field, keys, length: keys[keys.length - 1].t };
    });
    const length = Math.max(1e-6, ...tracks.map((t) => t.length));
    let resolveFn; const promise = new Promise((r) => (resolveFn = r));
    const a = { entity, tracks, length, time: -(opts.delay || 0), dir: 1, speed: opts.speed ?? 1, loop: opts.loop || false, yoyo: !!opts.yoyo, loops: 0,
      ease: typeof opts.ease === 'function' ? opts.ease : EASE[opts.ease || 'smooth'], events: (opts.events || []).map(([t, fn]) => ({ t, fn, fired: false })),
      onUpdate: opts.onUpdate, onDone: opts.onDone, paused: false, done: false, resolve: resolveFn };
    a.promise = promise; a.then = promise.then.bind(promise);
    a.pause = () => { a.paused = true; return a; }; a.resume = () => { a.paused = false; return a; };
    a.stop = (finish = false) => { if (finish) { a.time = a.dir > 0 ? a.length : 0; this.apply(a); } this.finish(a); return a; };
    a.reverse = () => { a.dir *= -1; a.done = false; a.events.forEach((e) => (e.fired = false)); if (!this.list.has(a)) { this.list.add(a); a.promise = new Promise((r) => (a.resolve = r)); a.then = a.promise.then.bind(a.promise); } return a; };
    a.seek = (t) => { a.time = t; this.apply(a); return a; };
    this.list.add(a);
    if (a.time >= 0) this.apply(a);
    return a;
  }
  /** Stops every animation of an entity (optionally only those touching a path). */
  stopAll(entity, path) { for (const a of [...this.list]) if (a.entity === entity && (!path || a.tracks.some((t) => path.endsWith(t.field)))) this.finish(a); }
  update(dt) {
    for (const a of [...this.list]) {
      if (a.paused) continue;
      if (!this.engine.world.alive.has(a.entity)) { this.finish(a); continue; }
      a.time += dt * a.speed * a.dir;
      if (a.time < 0 && a.dir > 0) continue; // still in its delay
      let end = false;
      if (a.dir > 0 && a.time >= a.length) {
        if (a.loop === true || a.loops + 1 < (a.loop || 0)) { a.loops++; if (a.yoyo) { a.dir = -1; a.time = a.length; } else a.time -= a.length; a.events.forEach((e) => (e.fired = false)); }
        else { a.time = a.length; end = true; }
      } else if (a.dir < 0 && a.time <= 0) {
        if (a.yoyo && (a.loop === true || a.loops + 1 < (a.loop || 0))) { a.loops++; a.dir = 1; a.time = 0; a.events.forEach((e) => (e.fired = false)); }
        else { a.time = 0; end = true; }
      }
      this.apply(a);
      for (const ev of a.events) if (!ev.fired && (a.dir > 0 ? a.time >= ev.t : a.time <= ev.t)) { ev.fired = true; ev.fn(this.engine, a); }
      if (end) this.finish(a);
    }
  }
  apply(a) {
    for (const tr of a.tracks) {
      const t = Math.max(0, Math.min(tr.length, a.time));
      let i = 0; while (i < tr.keys.length - 2 && tr.keys[i + 1].t < t) i++;
      const k0 = tr.keys[i], k1 = tr.keys[Math.min(i + 1, tr.keys.length - 1)];
      const span = k1.t - k0.t, u = span > 0 ? (t - k0.t) / span : 1;
      const ease = k1.ease ? (typeof k1.ease === 'function' ? k1.ease : EASE[k1.ease]) : a.ease;
      setPath(tr.target, tr.field, mixValue(k0.v, k1.v, ease(Math.max(0, Math.min(1, u)))));
    }
    a.onUpdate?.(a.time / a.length, a);
  }
  finish(a) { if (!this.list.has(a)) return; this.list.delete(a); a.done = true; a.onDone?.(this.engine, a); a.resolve?.(a); }
}
