import { lin, mix, STONE_LIT, STONE_MID, STONE_MATERIAL } from '../shapes/stone.js';

const COPPER = lin('#e08a3c');
const COPPER_DARK = lin('#9a4c20');

export function build({ seed = 1, kind = 'stone', size = 0.22 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const s = size * r.range(0.85, 1.15);
  const copper = kind === 'copper';
  const c = copper ? mix(COPPER_DARK, COPPER, r.range(0.5, 0.9)) : mix(STONE_MID, STONE_LIT, r.range(0.2, 0.7));
  const mesh = kit.icosphere(1, 0).scale(s * r.range(0.9, 1.2), s * r.range(0.7, 0.9), s * r.range(0.85, 1.1))
    .rotate(r.range(0, 360), r.range(0, 360), r.range(0, 360))
    .computeNormals({ flat: true })
    .colorize(() => [c[0], c[1], c[2], 0]);
  const material = copper ? { name: 'copper nugget', color: '#ffffff', roughness: 0.38, metallic: 0.75 } : STONE_MATERIAL;
  return { parts: [{ name: kind, mesh: mesh.named(kind), material }], collider: { type: 'hull', mesh: mesh.clone().scale(0.9), restitution: 0.35, friction: 0.8 } };
}
