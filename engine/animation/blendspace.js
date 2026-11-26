export function blendWeights(a, st) {
  const pts = st.blend, out = st.parts || (st.parts = []);
  out.length = 0;
  if (!Array.isArray(st.param)) {
    const x = a.params[st.param] ?? 0;
    let i = 0; while (i < pts.length - 2 && x > pts[i + 1].at) i++;
    const A = pts[i], B = pts[Math.min(i + 1, pts.length - 1)], u = B === A ? 0 : Math.max(0, Math.min(1, (x - A.at) / (B.at - A.at)));
    if (u < 1 || B === A) out.push({ clip: A.clip, w: B === A ? 1 : 1 - u });
    if (u > 0 && B !== A) out.push({ clip: B.clip, w: u });
    return out;
  }
  const x = a.params[st.param[0]] ?? 0, y = a.params[st.param[1]] ?? 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [xi, yi] = pts[i].at, px = x - xi, py = y - yi;
    let w = 1;
    for (let j = 0; j < pts.length && w > 0; j++) {
      if (j === i) continue;
      const dx = pts[j].at[0] - xi, dy = pts[j].at[1] - yi, l2 = dx * dx + dy * dy;
      if (l2 < 1e-12) continue;
      w = Math.min(w, Math.max(0, Math.min(1, 1 - (px * dx + py * dy) / l2)));
    }
    if (w > 1e-4) { out.push({ clip: pts[i].clip, w }); sum += w; }
  }
  if (!out.length) {
    let best = pts[0], bd = Infinity;
    for (const p of pts) { const d = (p.at[0] - x) ** 2 + (p.at[1] - y) ** 2; if (d < bd) { bd = d; best = p; } }
    out.push({ clip: best.clip, w: 1 }); return out;
  }
  for (const p of out) p.w /= sum;
  out.sort((p, q) => q.w - p.w);
  return out;
}

export class StateMachine {
  constructor(anim, { layer = 'base', states, transitions = [], initial, fade = 0.25, inertialize = 0 }) {
    this.anim = anim; this.layer = layer; this.states = states; this.transitions = transitions;
    this.fade = fade; this.inertialize = inertialize;
    this.state = null; this.time = 0; this.handlers = new Set(); this.playing = null;
    this.go(initial || Object.keys(states)[0], { fade: 0, inertialize: 0 });
  }
  go(name, opts = {}) {
    const s = this.states[name];
    if (!s) throw new Error(`state machine: no state "${name}" (states: ${Object.keys(this.states).join(', ')})`);
    const from = this.state, a = this.anim;
    if (from && this.states[from].onExit) this.states[from].onExit(a, this);
    const o = { layer: this.layer, fade: opts.fade ?? s.fade ?? this.fade, inertialize: opts.inertialize ?? s.inertialize ?? this.inertialize, speed: s.speed, sync: opts.sync ?? s.sync };
    if (o.speed === undefined) delete o.speed;
    if (s.blend2d) this.playing = a.blend2d(s.blend2d, { ...o, params: s.params });
    else if (s.blend) this.playing = a.blend(s.blend, { ...o, param: s.param });
    else if (s.clip) this.playing = a.play(s.clip, { ...o, loop: s.loop, restart: true });
    else if (s.stop) { a.stop(this.layer, o.fade); this.playing = null; }
    this.state = name; this.time = 0;
    s.onEnter?.(a, this);
    for (const fn of this.handlers) fn(name, from, this);
    return this;
  }
  on(fn) { this.handlers.add(fn); return () => this.handlers.delete(fn); }
  phase() { const p = this.playing; if (!p) return 0; return p.blend ? p.phase % 1 : p.time / (p.clip.duration || 1); }
  update(dt) {
    this.time += dt;
    const a = this.anim, p = this.playing, ended = p && !p.blend && !p.loop && p.done;
    for (const t of this.transitions) {
      const from = [].concat(t.from ?? '*');
      if (!from.includes(this.state) && !from.includes('*')) continue;
      if (t.to === this.state) continue;
      if (t.exitTime !== undefined && (t.exitTime === 'end' ? !ended : this.phase() < t.exitTime)) continue;
      if (t.when && !t.when(a.params, a, this)) continue;
      if (!t.when && t.exitTime === undefined) continue;
      this.go(t.to, { fade: t.fade, inertialize: t.inertialize, sync: t.sync });
      return;
    }
  }
}
