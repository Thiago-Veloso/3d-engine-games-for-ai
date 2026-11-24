// Sandbox modeling check: a mushroom from signed distances with smooth blends and per-region colors: a bent stem, a cap
// shell (an ellipsoid hollowed from below), gills by polar repetition, white spots blended into the cap's color. Colors are
// vertex colors (no texture), cap and stem are separate regions (two materials). Params: seed, height, cap (radius), hue.
export async function build({ seed = 1, height = 0.34, cap = 0.16, color = '#b8322a' } = {}, kit) {
  const { sdf } = kit, r = kit.noise.rng(seed);
  const stem = sdf.roundCone([0, 0, 0], [0, height, 0], 0.035, 0.022).bend(r.range(-0.6, 0.6)).color('#e9e1cf');
  let capShape = sdf.ellipsoid(cap, cap * 0.62, cap).subtract(sdf.ellipsoid(cap * 0.9, cap * 0.42, cap * 0.9).move(0, -cap * 0.12, 0), 0.02)
    .intersect(sdf.plane([0, -1, 0], cap * 0.05)).color(color);
  const gills = sdf.box(cap * 1.7, cap * 0.16, cap * 0.045).move(cap * 0.85, -cap * 0.02, 0).repeatPolar(22).intersect(sdf.ellipsoid(cap * 0.88, cap * 0.4, cap * 0.88)).color('#efe4cf');
  const spots = sdf.sphere(cap * 0.13).move(cap * 0.62, cap * 0.38, 0).repeatPolar(7).union(sdf.sphere(cap * 0.12).move(0, cap * 0.62, 0)).color('#f4efe6');
  capShape = capShape.union(spots, cap * 0.08).union(gills, cap * 0.02).move(0, height, 0).region('cap');
  const shape = stem.region('stem').union(capShape, 0.03).displace({ amount: 0.0015, frequency: 25, octaves: 2, seed });
  const { cap: capMesh, stem: stemMesh } = await kit.sdf.regions(shape, { voxel: cap / 36, simplify: cap / 36 * 0.5 });
  return {
    parts: [
      { mesh: capMesh, material: { name: 'mushroom cap', color: '#ffffff', roughness: 0.45 } },
      { mesh: stemMesh, material: { name: 'mushroom stem', color: '#ffffff', roughness: 0.8, translucency: 0.2 } },
    ],
  };
}
