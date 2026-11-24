function curve(u, c) {
  if (!c) return u;
  return (1 - Math.exp(-c * u)) / (1 - Math.exp(-c));
}

export function envelope(points, { curve: def = 0 } = {}) {
  const pts = points.map((p) => (Array.isArray(p) ? { t: p[0], v: p[1], curve: p[2] ?? def } : { curve: def, ...p }));
  let k = 0;
  const at = (t) => {
    if (t <= pts[0].t) return pts[0].v;
    const last = pts[pts.length - 1];
    if (t >= last.t) return last.v;
    if (t < pts[k].t) k = 0;
    while (k < pts.length - 2 && t >= pts[k + 1].t) k++;
    const a = pts[k], b = pts[k + 1], u = (t - a.t) / (b.t - a.t || 1);
    return a.v + (b.v - a.v) * curve(u, b.curve);
  };
  at.duration = pts[pts.length - 1].t;
  at.render = (sr = 48000, seconds = at.duration) => { const n = Math.round(seconds * sr), o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = at(i / sr); return o; };
  return at;
}

export function adsr({ attack = 0.005, decay = 0.1, sustain = 0.7, release = 0.2, hold = 0.2, peak = 1, curve: c = 4 } = {}) {
  const off = Math.max(attack + decay, hold);
  return envelope([[0, 0, 0], [attack, peak, c], [attack + decay, sustain * peak, c], [off, sustain * peak, 0], [off + release, 0, c]]);
}

export function decay(t60, { attack = 0 } = {}) {
  const k = 6.907755 / Math.max(1e-4, t60);
  const at = (t) => (t < 0 ? 0 : attack && t < attack ? t / attack : Math.exp(-k * (t - attack)));
  at.duration = attack + t60;
  return at;
}

export function follower(attack = 0.005, release = 0.1, sr = 48000) {
  const ga = Math.exp(-1 / (attack * sr)), gr = Math.exp(-1 / (release * sr));
  let e = 0;
  return (x) => { const a = Math.abs(x); e = a > e ? a + ga * (e - a) : a + gr * (e - a); return e; };
}
