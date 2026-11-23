// Reference asset: a weathered boulder. Shows the pattern every asset follows: build(params, kit) -> { parts, collider }.
export function build({ seed = 1, size = 1.2, flat = 0.55, roughness = 0.35 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const mesh = kit.icosphere(size, 4)
    .scale(r.range(0.9, 1.3), flat + r.range(0, 0.25), r.range(0.85, 1.2))
    .noiseDisplace({ amount: size * roughness, frequency: 1.4 / size, octaves: 5, seed })
    .noiseDisplace({ amount: size * 0.05, frequency: 6 / size, octaves: 2, seed: seed + 7 })
    .flattenBelow(-size * 0.2)
    .computeNormals();
  const b = mesh.bounds();
  mesh.translate(0, -b.min[1] - size * 0.08, 0); // sink slightly into the ground
  return {
    parts: [{ mesh, material: { name: 'rock', texture: kit.tex('rock', { lichenAmount: 0.3 }), triplanar: true, scale: 1.6 } }],
    collider: { type: 'cylinder', radius: Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) * 0.42, height: b.max[1] - b.min[1] },
  };
}
