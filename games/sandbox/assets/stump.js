// Sandbox modeling check: a sawn tree stump modeled with signed distances (kit.sdf): a tapered trunk smoothly blended
// with roots, bark relief from noise displacement, a flat saw cut as its own region (end grain), meshed by dual contouring
// and given uvs by kit.unwrap so the bark and end grain recipes land without stretching. Params: seed, radius, height, roots.
const TEX = '/games/sandbox/textures/surfaces.js';

export async function build({ seed = 1, radius = 0.36, height = 0.8, roots = 5, voxel = 0.012 } = {}, kit) {
  const { sdf } = kit, r = kit.noise.rng(seed);
  const trunk = sdf.cone(radius * 1.18, radius, height + 0.2).move(0, (height + 0.2) / 2 - 0.1, 0);
  const limbs = [];
  for (let i = 0; i < roots; i++) {
    const a = (i / roots) * Math.PI * 2 + r.range(-0.35, 0.35), len = radius + r.range(0.35, 0.65);
    limbs.push(sdf.roundCone([Math.cos(a) * radius * 0.5, 0.3, Math.sin(a) * radius * 0.5], [Math.cos(a) * len, -0.02, Math.sin(a) * len], r.range(0.13, 0.17), r.range(0.03, 0.05)));
  }
  const tilt = [r.range(-0.12, 0.12), 1, r.range(-0.12, 0.12)];
  const shape = trunk.union(...limbs, 0.2)
    .displace({ amount: 0.014, frequency: 6, octaves: 3, seed })                       // bark relief
    .intersect(sdf.plane(tilt, height).region('cut'))                                 // the saw cut: its own region
    .intersect(sdf.plane([0, -1, 0], 0.08));                                          // below the ground: removed
  const parts = await kit.sdf.regions(shape, { voxel });
  const bark = await kit.unwrap(parts.default, { layout: 'tile' });
  const cut = await kit.unwrap(parts.cut, { layout: 'tile' });
  return {
    parts: [
      { mesh: bark, material: { name: 'stump bark', texture: kit.tex('bark', { ridges: 9 }, { module: TEX, seed }), scale: 0.7 } },
      { mesh: cut, material: { name: 'stump end grain', texture: kit.tex('endGrain', {}, { module: TEX, seed }), scale: 1 } },
    ],
    collider: { type: 'hull', mesh: bark },
  };
}
