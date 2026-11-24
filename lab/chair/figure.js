export async function build({ pose = 'stand', height = 1.8 } = {}, kit) {
  const { sdf } = kit, s = height / 1.8;
  const P = (x, y, z) => [x * s, y * s, z * s];
  const limb = (a, b, r1, r2) => sdf.roundCone(a, b, r1 * s, r2 * s);
  let parts;
  if (pose === 'sit') {
    parts = [
      sdf.ellipsoid(0.17 * s, 0.11 * s, 0.13 * s).move(...P(0, 0.545, -0.1)),
      limb(P(0, 0.6, -0.12), P(0, 0.82, -0.15), 0.15, 0.15),
      limb(P(0, 0.85, -0.15), P(0, 1.02, -0.18), 0.17, 0.12),
      limb(P(0, 1.1, -0.17), P(0, 1.16, -0.16), 0.055, 0.055),
      sdf.ellipsoid(0.085 * s, 0.11 * s, 0.1 * s).move(...P(0, 1.27, -0.14)),
      ...[1, -1].flatMap((k) => [
        limb(P(k * 0.095, 0.545, -0.06), P(k * 0.1, 0.53, 0.45), 0.085, 0.06),
        limb(P(k * 0.1, 0.52, 0.47), P(k * 0.1, 0.09, 0.5), 0.055, 0.04),
        limb(P(k * 0.1, 0.04, 0.47), P(k * 0.1, 0.04, 0.68), 0.045, 0.04),
        limb(P(k * 0.2, 1.06, -0.16), P(k * 0.22, 0.79, -0.08), 0.05, 0.04),
        limb(P(k * 0.22, 0.78, -0.08), P(k * 0.15, 0.62, 0.22), 0.04, 0.033),
      ]),
    ];
  } else {
    parts = [
      sdf.ellipsoid(0.17 * s, 0.12 * s, 0.11 * s).move(...P(0, 0.95, 0)),
      limb(P(0, 1.0, 0), P(0, 1.25, 0), 0.14, 0.15),
      limb(P(0, 1.28, 0), P(0, 1.44, 0), 0.17, 0.12),
      limb(P(0, 1.5, 0), P(0, 1.56, 0), 0.055, 0.055),
      sdf.ellipsoid(0.085 * s, 0.11 * s, 0.1 * s).move(...P(0, 1.69, 0.01)),
      ...[1, -1].flatMap((k) => [
        limb(P(k * 0.095, 0.93, 0), P(k * 0.1, 0.5, 0.01), 0.085, 0.06),
        limb(P(k * 0.1, 0.48, 0.01), P(k * 0.1, 0.07, -0.01), 0.055, 0.04),
        limb(P(k * 0.1, 0.04, -0.03), P(k * 0.1, 0.04, 0.17), 0.045, 0.04),
        limb(P(k * 0.2, 1.46, 0), P(k * 0.24, 1.15, 0), 0.05, 0.04),
        limb(P(k * 0.24, 1.13, 0), P(k * 0.25, 0.85, 0.04), 0.04, 0.033),
      ]),
    ];
  }
  const shape = sdf.union(...parts, 0.03 * s).intersect(sdf.plane([0, -1, 0], 0));
  const mesh = await kit.sdf.mesh(shape, { voxel: 0.012 * s });
  return { parts: [{ mesh, material: { name: 'figure', color: '#6f7f95', roughness: 0.8 } }] };
}
