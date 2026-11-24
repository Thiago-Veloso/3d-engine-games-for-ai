// Boulder: a displaced, flattened icosphere sunk into the ground, granite texture in triplanar, moss grown on what faces
// the sky (a layer masked by facing and noise) and a damp dark foot. Params: seed, size, flat, moss (0..1).
import { tex } from '../textures/tex.js';

export function build({ seed = 1, size = 1.2, flat = 0.55, roughness = 0.35, moss = 0.6 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const mesh = kit.icosphere(size, 4)
    .scale(r.range(0.9, 1.3), flat + r.range(0, 0.25), r.range(0.85, 1.2))
    .noiseDisplace({ amount: size * roughness, frequency: 1.4 / size, octaves: 5, seed })
    .noiseDisplace({ amount: size * 0.05, frequency: 6 / size, octaves: 2, seed: seed + 7 })
    .flattenBelow(-size * 0.2)
    .computeNormals();
  const b = mesh.bounds();
  mesh.translate(0, -b.min[1] - size * 0.12, 0);
  const hgt = b.max[1] - b.min[1];
  mesh.colorize((q) => { const k = Math.min(1, Math.max(0, (q[1] + 0.05) / 0.35)); const s = 0.55 + 0.45 * k; return [s, s, s * 0.97]; });
  return {
    parts: [{ mesh, material: { name: 'granite ' + (seed % 2), texture: tex(kit, 'rock', { lichenAmount: 0.3 }, seed % 2 + 1), triplanar: true, scale: 1.8,
      layers: moss > 0 ? [{ name: 'moss', texture: tex(kit, 'moss'), scale: 0.8, mapping: 'triplanar', heightBlend: 0.25,
        mask: { facing: [0.55 - moss * 0.25, 0.85 - moss * 0.2], noise: { scale: 0.9, range: [0.42 - moss * 0.15, 0.6] } } }] : [] } }],
    collider: { type: 'cylinder', radius: Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) * 0.42, height: hgt - size * 0.12 },
  };
}
