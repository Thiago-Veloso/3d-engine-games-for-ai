// Interaction: things the player can use. Each frame the engine finds the interactable the camera looks at within
// reach (not hidden behind a box collider), shows its hint, and calls its onInteract on the key (E) or a click.
import { DEG } from '../core/math.js';
import { inside } from './player.js';

export class Interaction {
  constructor(engine) {
    this.engine = engine;
    this.items = [];
    this.focused = null;
    this.key = 'KeyE';
    this.nextId = 1;
    this.el = null;
  }

  /** Registers an interactable. Returns the live record (change hint/enabled/reach, call remove()). */
  add({ position = [0, 0, 0], entity, offset = [0, 0, 0], radius = 0.5, reach = 2.5, hint = 'E', onInteract, enabled = true, name } = {}) {
    const it = {
      id: this.nextId++, name, position: position.slice(), entity, offset: offset.slice(), radius, reach, hint, onInteract, enabled,
      remove: () => { this.items = this.items.filter((o) => o !== it); if (this.focused === it) this.focused = null; },
    };
    this.items.push(it);
    return it;
  }

  /** World position of an interactable (follows its entity's transform when attached). */
  worldPos(it) {
    if (it.entity === undefined) return it.position;
    const t = this.engine.world.get(it.entity, 'transform');
    if (!t) return it.position;
    const p = t.position || [0, 0, 0], yaw = ((t.rotation && t.rotation[1]) || 0) * DEG;
    const s = typeof t.scale === 'number' ? t.scale : 1, [ox, oy, oz] = it.offset;
    return [p[0] + (ox * Math.cos(yaw) + oz * Math.sin(yaw)) * s, p[1] + oy * s, p[2] + (-ox * Math.sin(yaw) + oz * Math.cos(yaw)) * s];
  }

  /** Finds the focused interactable. Only in walk mode, with the player enabled. */
  update() {
    const e = this.engine, cam = e.camera;
    let best = null, bestT = Infinity;
    if (e.player.mode === 'walk' && e.player.enabled) {
      const o = cam.position, d = cam.forward();
      for (const it of this.items) {
        if (!it.enabled) continue;
        const p = this.worldPos(it);
        const v = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
        const t = v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
        const dist = Math.hypot(...v);
        if (dist > it.reach + it.radius || t < 0) continue;
        const miss = Math.hypot(v[0] - d[0] * t, v[1] - d[1] * t, v[2] - d[2] * t);
        if (dist > it.radius && miss > it.radius) continue; // not looked at (unless the eye is inside the target)
        if (t >= bestT || this.blocked(o, d, Math.max(0, t - it.radius), p)) continue;
        best = it; bestT = t;
      }
    }
    if (best) best.distance = +bestT.toFixed(3);
    this.focused = best;
    this.show(best);
  }

  /** True when a box collider (that does not contain the target) cuts the ray before maxT. */
  blocked(o, d, maxT, target) {
    for (const col of this.engine.colliders) {
      if (col.type !== 'box' || col.enabled === false) continue;
      if (inside(col, target[0], target[2], 0) && target[1] >= col.bottom && target[1] <= col.top) continue;
      const c = Math.cos(col.yaw), s = Math.sin(col.yaw);
      const ox = (o[0] - col.x) * c - (o[2] - col.z) * s, oz = (o[0] - col.x) * s + (o[2] - col.z) * c;
      const dx = d[0] * c - d[2] * s, dz = d[0] * s + d[2] * c;
      let t0 = 0, t1 = maxT;
      for (const [p, v, lo, hi] of [[ox, dx, -col.hx, col.hx], [o[1], d[1], col.bottom, col.top], [oz, dz, -col.hz, col.hz]]) {
        if (Math.abs(v) < 1e-9) { if (p < lo || p > hi) { t0 = 1; t1 = 0; break; } continue; }
        let a = (lo - p) / v, b = (hi - p) / v;
        if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a); t1 = Math.min(t1, b);
        if (t0 > t1) break;
      }
      if (t0 <= t1) return true;
    }
    return false;
  }

  /** Calls the focused interactable. Returns its id, or null when nothing is focused. */
  trigger() {
    const it = this.focused;
    if (!it || !it.enabled) return null;
    try { it.onInteract?.(it, this.engine); } catch (err) { console.error(err); }
    return it.id;
  }

  /** Minimal hint under the screen center (a DOM overlay: not part of screenshots). */
  show(it) {
    if (typeof document === 'undefined') return;
    if (!this.el) {
      this.el = document.createElement('div');
      this.el.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,28px);font:600 14px/1 system-ui,sans-serif;letter-spacing:.04em;color:#f3efe6;background:rgba(12,14,16,.5);padding:7px 12px;border-radius:4px;pointer-events:none;z-index:4;display:none;text-shadow:0 1px 2px rgba(0,0,0,.6)';
      this.dot = document.createElement('div');
      this.dot.style.cssText = 'position:fixed;left:50%;top:50%;width:4px;height:4px;margin:-2px 0 0 -2px;border-radius:50%;background:rgba(255,255,255,.85);pointer-events:none;z-index:4;display:none';
      document.body.append(this.el, this.dot);
    }
    const text = it ? String(it.hint ?? '') : '';
    if (this.el.textContent !== text) this.el.textContent = text;
    const on = it ? '' : 'none';
    this.el.style.display = it && text ? '' : 'none';
    this.dot.style.display = on;
  }

  get hintVisible() { return !!(this.el && this.el.style.display !== 'none'); }
}
