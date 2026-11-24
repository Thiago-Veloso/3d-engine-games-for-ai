// Grass clump (or reeds): curved, tapered blades with a darker base and a dry tip, wind in the vertex alpha; reeds add
// cattail heads. Rendered by the thousands with instances() and faded out by maxDistance. Params: seed, kind 'grass' | 'reeds',
// blades, height, width, spread, color, tip.
import { tex } from '../textures/tex.js';

export function build({ seed = 1, kind = 'grass', blades = 22, height = 0.45, width = 0.018, spread = 0.22, color = '#4f6c28', tip = '#a09a58' } = {}, kit) {
  const r = kit.noise.rng(seed), m = new kit.Mesh(), heads = new kit.Mesh();
  const reeds = kind === 'reeds', bend = reeds ? 0.12 : 0.28;
  for (let b = 0; b < blades; b++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * spread, bx = Math.cos(a) * d, bz = Math.sin(a) * d;
    const h = height * r.range(0.55, 1.2), w = width * r.range(0.7, 1.3), yaw = r() * Math.PI, lean = r.range(0.2, 1) * bend;
    const dx = Math.cos(yaw), dz = Math.sin(yaw), lx = Math.cos(a), lz = Math.sin(a);
    const segs = 4, base = m.vertexCount;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, ww = w * (1 - t * 0.9), off = lean * h * t * t;
      const cx = bx + lx * off, cz = bz + lz * off, y = h * t * (1 - lean * 0.25 * t);
      const tint = 0.85 + r.range(-0.08, 0.08);
      m.addVertex([cx - dx * ww, y, cz - dz * ww], [lx * 0.3, 1, lz * 0.3], [0, t], [tint, tint, tint, t * t]);
      m.addVertex([cx + dx * ww, y, cz + dz * ww], [lx * 0.3, 1, lz * 0.3], [1, t], [tint, tint, tint, t * t]);
    }
    for (let s = 0; s < segs; s++) { const i = base + s * 2; m.addQuad(i, i + 1, i + 3, i + 2); }
    if (reeds && b % 5 === 0) { // a cattail: a stalk tip with a brown head
      const hy = h * 1.05, top = [bx + lx * lean * h, hy, bz + lz * lean * h];
      heads.merge(kit.cylinder(0.014, 0.16, { segments: 6, radiusTop: 0.012 }).translate(top[0], hy - 0.08, top[2]));
    }
  }
  for (let i = 0; i < m.n.length; i += 3) { const l = Math.hypot(m.n[i], m.n[i + 1], m.n[i + 2]); m.n[i] /= l; m.n[i + 1] /= l; m.n[i + 2] /= l; }
  const parts = [{ mesh: m, material: { name: reeds ? 'reed blades' : 'grass blades ' + (seed % 2), texture: tex(kit, 'blade', { color, tip }, seed % 2 + 1), scale: 1,
    doubleSided: true, wind: reeds ? 0.8 : 1.2, translucency: reeds ? 0.55 : 0.7, translucencyColor: reeds ? '#e2da92' : '#eef08c', specular: 0.4, maxDistance: reeds ? 70 : 45, castShadow: false, lod: false } }];
  if (reeds && heads.vertexCount) parts.push({ mesh: heads.wind({ from: 0, to: height * 1.2, strength: 0.8 }), material: { name: 'cattails', color: '#4a3424', roughness: 0.9, wind: 0.8, maxDistance: 70, castShadow: false } });
  return { parts };
}
