import { lin, mix, plantMaterial } from '../shapes/plants.js';

const BASE = lin('#4a8a28');
const TIP = lin('#9ccc44');

export function build({ seed = 1, size = 0.7, fronds } = {}, kit) {
  const r = kit.noise.rng(seed);
  const n = fronds ?? Math.round(r.range(5, 7));
  const parts = [];
  for (let i = 0; i < n; i++) {
    const yaw = (i / n) * 360 + r.range(-18, 18);
    const len = size * r.range(0.75, 1.1);
    const rise = r.range(55, 70) * Math.PI / 180, droop = r.range(0.9, 1.3);
    const width = size * r.range(0.22, 0.3);
    const fold = r.range(14, 24);
    const segs = 7;
    const pts = [[0, 0.01]];
    for (let s = 1; s <= segs; s++) {
      const t = s / segs, a = rise - droop * t * 1.6;
      const [px, py] = pts[s - 1];
      pts.push([px + Math.cos(a) * len / segs, py + Math.sin(a) * len / segs]);
    }
    const m = new kit.Mesh();
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, w = width * Math.sin(Math.PI * Math.min(1, 0.1 + t * 0.95)) * (1 - t * 0.25);
      const c = mix(BASE, TIP, Math.pow(t, 0.7));
      const [x, y] = pts[s];
      const lift = Math.tan((fold * Math.PI) / 180) * w * 0.5;
      for (const side of [-1, 0, 1]) m.addVertex([x, y + (side ? lift : 0), side * w * 0.5], [0, 1, 0], [t, side * 0.5 + 0.5], [c[0], c[1], c[2], 0]);
    }
    for (let s = 0; s < segs; s++) {
      const a = s * 3, b = a + 3;
      m.addQuad(a, a + 1, b + 1, b);
      m.addQuad(a + 1, a + 2, b + 2, b + 1);
    }
    m.computeNormals({ flat: true });
    parts.push(m.rotate(r.range(-8, 8), yaw, 0));
  }
  const mesh = kit.Mesh.merge(...parts).wind((p) => Math.min(1, Math.hypot(p[0], p[2]) / size) * 0.8);
  return { parts: [{ name: 'fronds', mesh: mesh.named('fronds'), material: plantMaterial('fern', { doubleSided: true, translucency: 0.55, translucencyColor: '#e8f08a' }) }] };
}
