import { m4 } from '../core/math.js';
import { add, sub, scale, norm, qrot, basis } from './vec.js';

const COLORS = { static: '#c7ccd1', terrain: '#7fbf7f', dynamic: '#ff9f1c', sleeping: '#5b8ff9', kinematic: '#2ec4b6', character: '#00e5ff', trigger: '#ffd60a' };

export class PhysicsDebug {
  constructor(engine) { this.e = engine; this.physicsOn = false; this.canvas = null; this.range = 40; this.overlays = new Set(); }
  get on() { return this.physicsOn || this.overlays.size > 0; }
  overlay(fn, on = true) { if (on) this.overlays.add(fn); else this.overlays.delete(fn); this.show(); return on; }
  set(on) {
    this.physicsOn = !!on;
    this.show();
    return this.physicsOn;
  }
  show() {
    if (this.on && !this.canvas && typeof document !== 'undefined') {
      const c = this.canvas = document.createElement('canvas');
      Object.assign(c.style, { position: 'fixed', pointerEvents: 'none', zIndex: 5 });
      document.body.appendChild(c);
    }
    if (this.canvas) this.canvas.style.display = this.on ? 'block' : 'none';
  }
  projector(x0, y0, w, h) {
    const cam = this.e.camera, view = m4.lookAt([0, 0, 0], cam.forward()), C = cam.position;
    const M = m4.mul(m4.perspective(cam.viewFov ? cam.viewFov() : cam.fov, w / h, cam.near, 5000), view);
    const clip = (q) => { const p = [q[0] - C[0], q[1] - C[1], q[2] - C[2]]; return [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[3] * p[0] + M[7] * p[1] + M[11] * p[2] + M[15]]; };
    const toScreen = (c) => [x0 + (c[0] / c[2] * 0.5 + 0.5) * w, y0 + (1 - (c[1] / c[2] * 0.5 + 0.5)) * h];
    const point = (q) => { const c = clip(q); return c[2] < 0.05 ? null : toScreen(c); };
    return { clip, toScreen, point, camera: C, x0, y0, w, h };
  }
  frame() {
    if (!this.on || !this.canvas) return;
    const src = this.e.canvas, r = src.getBoundingClientRect(), c = this.canvas;
    Object.assign(c.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    if (c.width !== src.width || c.height !== src.height) { c.width = src.width; c.height = src.height; }
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    this.drawAll(g, 0, 0, c.width, c.height);
  }
  draw(g, x0, y0, w, h) {
    const e = this.e, cam = e.camera, ph = e.physics;
    const view = m4.lookAt([0, 0, 0], cam.forward()), C = cam.position;
    const M = m4.mul(m4.perspective(cam.viewFov ? cam.viewFov() : cam.fov, w / h, cam.near, 5000), view);
    const clip = (q) => { const p = [q[0] - C[0], q[1] - C[1], q[2] - C[2]]; return [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[3] * p[0] + M[7] * p[1] + M[11] * p[2] + M[15]]; };
    const toScreen = (c) => [x0 + (c[0] / c[2] * 0.5 + 0.5) * w, y0 + (1 - (c[1] / c[2] * 0.5 + 0.5)) * h];
    const line = (a, b) => {
      let ca = clip(a), cb = clip(b); const nw = 0.05;
      if (ca[2] < nw && cb[2] < nw) return;
      if (ca[2] < nw) { const t = (nw - ca[2]) / (cb[2] - ca[2]); ca = ca.map((v, k) => v + (cb[k] - v) * t); }
      else if (cb[2] < nw) { const t = (nw - cb[2]) / (ca[2] - cb[2]); cb = cb.map((v, k) => v + (ca[k] - v) * t); }
      const p = toScreen(ca), q = toScreen(cb);
      g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]);
    };
    const ring = (c, n, r, seg = 20) => { const [u, v] = basis(n); let prev = null; for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2, p = add(c, add(scale(u, Math.cos(a) * r), scale(v, Math.sin(a) * r))); if (prev) line(prev, p); prev = p; } };
    const arc = (c, u, v, r, a0, a1, seg = 10) => { let prev = null; for (let i = 0; i <= seg; i++) { const a = a0 + ((a1 - a0) * i) / seg, p = add(c, add(scale(u, Math.cos(a) * r), scale(v, Math.sin(a) * r))); if (prev) line(prev, p); prev = p; } };
    const R = this.range, cp = cam.position, box = [cp[0] - R, cp[1] - R, cp[2] - R, cp[0] + R, cp[1] + R, cp[2] + R];
    const shape = (col) => {
      const P = col.proxy();
      if (P.kind === 'poly') { for (const ed of P.edges) line(P.v[ed.a], P.v[ed.b]); return; }
      if (P.kind === 'core') {
        if (P.v.length === 1) { for (const n of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) ring(P.v[0], n, P.r); return; }
        const [a, b] = P.v, ax = norm(sub(b, a)), [u, v] = basis(ax);
        ring(a, ax, P.r); ring(b, ax, P.r);
        for (const d of [u, v, scale(u, -1), scale(v, -1)]) line(add(a, scale(d, P.r)), add(b, scale(d, P.r)));
        arc(b, u, ax, P.r, 0, Math.PI); arc(b, v, ax, P.r, 0, Math.PI); arc(a, u, scale(ax, -1), P.r, 0, Math.PI); arc(a, v, scale(ax, -1), P.r, 0, Math.PI);
        return;
      }
      if (P.kind === 'plane') {
        const step = 2, n = 10, cx = Math.round(cp[0] / step) * step, cz = Math.round(cp[2] / step) * step, y = col.p[1];
        for (let i = -n; i <= n; i++) { line([cx + i * step, y, cz - n * step], [cx + i * step, y, cz + n * step]); line([cx - n * step, y, cz + i * step], [cx + n * step, y, cz + i * step]); }
        return;
      }
      if (P.kind === 'tris') {
        const near = [cp[0] - 16, cp[1] - 60, cp[2] - 16, cp[0] + 16, cp[1] + 60, cp[2] + 16];
        P.each(near, 0, (T) => { line(T.v[0], T.v[1]); line(T.v[1], T.v[2]); line(T.v[2], T.v[0]); });
      }
    };
    const kindOf = (c) => c.trigger ? 'trigger' : c.character ? 'character' : c.terrain ? 'terrain' : !c.body ? 'static' : c.body.type === 'kinematic' ? 'kinematic' : c.body.awake ? 'dynamic' : 'sleeping';
    const groups = new Map();
    const visit = (c) => { if (!c._enabled) return; const k = kindOf(c); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); };
    let n = 0;
    ph.static.query(box, (c) => { if (n++ < 4000) visit(c); });
    ph.dynamic.query(box, visit);
    g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip(); g.lineWidth = Math.max(1, w / 900);
    for (const [k, list] of groups) {
      g.strokeStyle = COLORS[k]; g.globalAlpha = k === 'terrain' ? 0.45 : 0.9; g.setLineDash(k === 'trigger' ? [6, 4] : []);
      g.beginPath(); for (const c of list) shape(c); g.stroke();
    }
    g.setLineDash([]); g.globalAlpha = 1;
    g.strokeStyle = '#ff4fd8'; g.beginPath();
    for (const j of ph.joints) {
      const A = j.a, B = j.bodyB, pa = add(A.c, qrot(A.q, j.localA)), pb = add(B.c, qrot(B.q, j.localB));
      line(A.c, pa); line(pa, pb); if (j.b) line(pb, B.c);
      if (j.type === 'hinge') { const ax = qrot(A.q, j.axisA); line(sub(pa, scale(ax, 0.4)), add(pa, scale(ax, 0.4))); }
    }
    g.stroke();
    g.strokeStyle = '#ff3b30'; g.fillStyle = '#ff3b30'; g.beginPath();
    for (const ct of ph.pairs.values()) for (const p of ct.points) { if (p.sep > 0.01) continue; line(p.mid, add(p.mid, scale(p.n, -0.25))); }
    g.stroke();
    g.restore();
  }
  drawAll(g, x0, y0, w, h) {
    if (this.physicsOn) this.draw(g, x0, y0, w, h);
    if (!this.overlays.size) return;
    const P = this.projector(x0, y0, w, h);
    g.save(); g.beginPath(); g.rect(x0, y0, w, h); g.clip();
    for (const f of this.overlays) { try { f(g, P); } catch (err) { console.error(err); this.overlays.delete(f); } }
    g.restore();
  }
}
