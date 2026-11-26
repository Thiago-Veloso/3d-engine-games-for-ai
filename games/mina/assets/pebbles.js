import { mix, STONE_LIT, STONE_MID, STONE_SHADE, STONE_MATERIAL } from '../shapes/stone.js';

export function build({ seed = 1, count = 7, spread = 0.5, size = 0.13 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const stones = [];
  for (let i = 0; i < count; i++) {
    const a = r.range(0, Math.PI * 2), d = spread * Math.sqrt(r.range(0, 1));
    const s = size * r.range(0.5, 1.4);
    const sy = s * r.range(0.45, 0.75);
    const c = mix(mix(STONE_SHADE, STONE_MID, r.range(0.2, 1)), STONE_LIT, r.range(0, 0.4));
    stones.push(kit.icosphere(1, 0)
      .scale(s * r.range(0.8, 1.3), sy, s * r.range(0.8, 1.2))
      .rotate(r.range(-10, 10), r.range(0, 360), r.range(-10, 10))
      .translate(Math.cos(a) * d, sy * r.range(0.25, 0.5), Math.sin(a) * d)
      .computeNormals({ flat: true })
      .colorize(() => [c[0], c[1], c[2], 0]));
  }
  return { parts: [{ name: 'pebbles', mesh: kit.Mesh.merge(...stones).named('pebbles'), material: { ...STONE_MATERIAL, name: 'pebbles', castShadow: false } }] };
}
