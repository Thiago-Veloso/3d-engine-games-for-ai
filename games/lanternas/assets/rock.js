const TEX = '/games/lanternas/textures/island.js';

export function build({ seed = 1, size = 1.5, flat = 0.7, stretch = 1.3, detail = 2, tone = '#8c8276' } = {}, kit) {
  const r = kit.noise.rng(seed);
  const tex = (name, params) => kit.tex(name, params, { module: TEX, seed: (seed % 5) + 1 });
  const h = size * flat;
  const mesh = kit.icosphere(1, detail)
    .noiseDisplace({ amount: 0.22, frequency: 1.3, octaves: 2, seed })
    .scale(size * stretch * 0.5, h * 0.62, size * 0.5)
    .rotate(r.range(-6, 6), r.range(0, 360), r.range(-6, 6));
  const b = mesh.bounds();
  mesh.translate(0, -b.min[1] - h * 0.18, 0).flattenBelow(-0.05);
  mesh.computeNormals({ flat: true });
  return {
    parts: [{ name: 'rock', mesh, material: { name: 'rock ' + tone, texture: tex('cliff', { color: tone }), triplanar: true, scale: Math.max(1.5, size * 0.9),
      layers: [{ color: '#6f7a3a', roughness: 1, mask: { facing: [0.55, 0.85], noise: { scale: 2, range: [0.45, 0.7] } } }] } }],
    collider: { type: 'hull', mesh },
    compress: true,
  };
}
