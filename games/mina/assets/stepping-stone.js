import { mix, STONE_LIT, STONE_MID, STONE_SHADE, STONE_MATERIAL } from '../shapes/stone.js';

export function build({ seed = 1, size = 0.55, sides } = {}, kit) {
  const r = kit.noise.rng(seed);
  const n = sides ?? (r.range(0, 1) < 0.5 ? 5 : 6);
  const turn = r.range(0, Math.PI * 2);
  const stretch = r.range(0.75, 1.35);
  const outline = Array.from({ length: n }, (_, i) => {
    const a = turn + (i / n) * Math.PI * 2 + r.range(-0.3, 0.3);
    const rad = size * r.range(0.65, 1.1);
    return [Math.cos(a) * rad * stretch, Math.sin(a) * rad / Math.sqrt(stretch)];
  });
  const thick = 0.18;
  const rise = r.range(0.03, 0.07);
  const tone = mix(STONE_MID, STONE_LIT, r.range(0.15, 0.7));
  const mesh = kit.extrude(outline, thick, { bevel: { front: 0.04, back: 0 }, bevelShape: 'chamfer' })
    .rotate(-90, 0, 0)
    .rotate(r.range(-4, 4), r.range(0, 360), r.range(-4, 4))
    .translate(0, rise - thick, 0)
    .colorize((p, nn) => {
      const v = kit.noise.noise3(p[0] * 2 + seed * 3.1, 0, p[2] * 2) * 0.5 + 0.5;
      const c = mix(mix(STONE_SHADE, tone, 0.6 + 0.4 * v), STONE_LIT, Math.max(0, nn[1]) * 0.15).map((x) => x * (p[1] < rise - 0.03 ? 0.8 : 1));
      return [c[0], c[1], c[2], 0];
    });
  return { parts: [{ name: 'stone', mesh: mesh.named('stone'), material: STONE_MATERIAL }], collider: { type: 'hull', mesh, surface: 'stone' } };
}
