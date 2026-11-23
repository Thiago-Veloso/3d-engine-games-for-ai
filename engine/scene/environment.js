// Environment animation: smooth transitions between environment settings, and keyframes over game time.
// Works on any numeric field and on '#rrggbb' colors, at any depth (fog.density, wind.strength, sky.ambient...).

const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const hexToRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgbToHex = (c) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');

/** Blends two environment objects. Fields only in `b` are taken from `b` when t >= 0.5. */
export function lerpEnv(a = {}, b = {}, t) {
  const out = { ...a };
  for (const [k, vb] of Object.entries(b)) {
    const va = a[k];
    if (typeof vb === 'number' && typeof va === 'number') out[k] = va + (vb - va) * t;
    else if (isHex(vb) && isHex(va)) { const ca = hexToRgb(va), cb = hexToRgb(vb); out[k] = rgbToHex(ca.map((x, i) => x + (cb[i] - x) * t)); }
    else if (vb && typeof vb === 'object' && !Array.isArray(vb)) out[k] = lerpEnv(va && typeof va === 'object' ? va : {}, vb, t);
    else out[k] = t < 0.5 && va !== undefined ? va : vb;
  }
  return out;
}

const deepAssign = (dst, src) => { for (const [k, v] of Object.entries(src)) { if (v && typeof v === 'object' && !Array.isArray(v)) { dst[k] = dst[k] && typeof dst[k] === 'object' ? dst[k] : {}; deepAssign(dst[k], v); } else dst[k] = v; } return dst; };
const pick = (src, shape) => { const o = {}; for (const k of Object.keys(shape)) { const v = src[k]; o[k] = shape[k] && typeof shape[k] === 'object' && !Array.isArray(shape[k]) ? pick(v || {}, shape[k]) : v; } return o; };

export class EnvAnimator {
  constructor(engine) { this.engine = engine; this.transitions = []; this.keys = null; }
  /** Moves the current environment towards `target` over `seconds` (real time). Resolves when done. ease: 'smooth' | 'linear'. */
  transition(target, seconds = 3, { ease = 'smooth' } = {}) {
    return new Promise((resolve) => {
      const from = structuredClone(pick(this.engine.env, target));
      this.transitions = this.transitions.filter((tr) => { tr.resolve(); return false; });
      this.transitions.push({ from, target, t: 0, seconds: Math.max(1e-3, seconds), ease, resolve });
    });
  }
  /**
   * Keyframes over game time: [{ day, hour, env }] (day defaults to any day: then it repeats daily). The environment between
   * two keys is blended. Uses the game clock (scene.clock) when there is one, otherwise env.time as the hour of day 1.
   */
  keyframes(list) { this.keys = list.slice().map((k) => ({ ...k, at: (k.day ?? 0) * 24 + k.hour })).sort((a, b) => a.at - b.at); this.daily = list.every((k) => k.day === undefined); }
  update(dt) {
    const env = this.engine.env;
    for (const tr of this.transitions) {
      tr.t = Math.min(1, tr.t + dt / tr.seconds);
      const u = tr.ease === 'linear' ? tr.t : tr.t * tr.t * (3 - 2 * tr.t);
      deepAssign(env, lerpEnv(tr.from, tr.target, u));
      if (tr.t >= 1) tr.resolve();
    }
    this.transitions = this.transitions.filter((tr) => tr.t < 1);
    if (this.keys?.length) {
      const c = this.engine.clock, hour = c ? c.hours : env.time ?? 12, day = c ? c.day : 1;
      let now = this.daily ? hour : day * 24 + hour;
      const ks = this.keys;
      let i = ks.findIndex((k) => k.at > now);
      let a, b;
      if (i === -1) { a = ks[ks.length - 1]; b = this.daily ? { ...ks[0], at: ks[0].at + 24 } : a; }
      else if (i === 0) { b = ks[0]; a = this.daily ? { ...ks[ks.length - 1], at: ks[ks.length - 1].at - 24 } : b; }
      else { a = ks[i - 1]; b = ks[i]; }
      const span = b.at - a.at, t = span > 0 ? Math.min(1, Math.max(0, (now - a.at) / span)) : 1;
      const s = t * t * (3 - 2 * t);
      deepAssign(env, lerpEnv(a.env, b.env, s));
    }
  }
}
