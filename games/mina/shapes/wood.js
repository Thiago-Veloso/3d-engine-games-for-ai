import { lin, mix } from './stone.js';

export const BARK = lin('#3b2a1f');
export const BARK_LIGHT = lin('#57402e');
export const RING_LIGHT = lin('#dcc08e');
export const RING_DARK = lin('#bf9763');
export const HEART = lin('#a8794a');

export function ringCap(kit, radius, y, { rings = 4, sides = 8, seed = 1, up = 1 } = {}) {
  const r = kit.noise.rng(seed);
  const m = new kit.Mesh();
  const jitter = Array.from({ length: sides }, () => r.range(0.94, 1.04));
  const center = m.addVertex([0, y, 0], [0, up, 0], [0.5, 0.5], [...HEART, 0]);
  let prev = null;
  for (let k = 1; k <= rings; k++) {
    const t = k / rings;
    const ring = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2, rr = radius * t * jitter[i];
      const c = k === rings ? BARK_LIGHT : k % 2 ? RING_DARK : RING_LIGHT;
      ring.push(m.addVertex([Math.cos(a) * rr, y, Math.sin(a) * rr], [0, up, 0], [0, 0], [c[0], c[1], c[2], 0]));
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if (!prev) up > 0 ? m.addTri(center, ring[j], ring[i]) : m.addTri(center, ring[i], ring[j]);
      else up > 0 ? m.addQuad(prev[i], prev[j], ring[j], ring[i]) : m.addQuad(prev[i], ring[i], ring[j], prev[j]);
    }
    prev = ring;
  }
  return { mesh: m, rim: prev, jitter };
}

export const WARM_BARK = lin('#8a4e28');
export const WARM_BARK_LIGHT = lin('#b06a36');

export function barkTint(mesh, kit, seed, height, warm = false) {
  return mesh.colorize((p) => {
    const v = kit.noise.noise3(p[0] * 7 + seed, p[1] * 3, p[2] * 7) * 0.5 + 0.5;
    const c = warm ? mix(WARM_BARK, WARM_BARK_LIGHT, v * 0.7) : mix(BARK, BARK_LIGHT, v * 0.6);
    const s = 0.78 + 0.22 * Math.min(1, p[1] / Math.max(0.2, height));
    return [c[0] * s, c[1] * s, c[2] * s, 0];
  });
}
