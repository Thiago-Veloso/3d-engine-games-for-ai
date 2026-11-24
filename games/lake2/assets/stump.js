// Tree stump (a chopping block by the cabin, or an old cut in the forest): signed distances for a tapered trunk smoothly
// blended with roots, bark relief from noise, the saw cut its own region; moss climbs the roots as a layer on the bark.
// Params: seed, radius, height, roots, moss (0..1).
import { tex } from '../textures/tex.js';

export async function build({ seed = 1, radius = 0.32, height = 0.55, roots = 5, moss = 0.6 } = {}, kit) {
  const { sdf } = kit, r = kit.noise.rng(seed);
  const trunk = sdf.cone(radius * 1.2, radius, height + 0.25).move(0, (height + 0.25) / 2 - 0.15, 0);
  const limbs = [];
  for (let i = 0; i < roots; i++) {
    const a = (i / roots) * Math.PI * 2 + r.range(-0.35, 0.35), len = radius + r.range(0.3, 0.6);
    limbs.push(sdf.roundCone([Math.cos(a) * radius * 0.5, 0.25, Math.sin(a) * radius * 0.5], [Math.cos(a) * len, -0.03, Math.sin(a) * len], r.range(0.11, 0.15), r.range(0.025, 0.045)));
  }
  const shape = trunk.union(...limbs, 0.18)
    .displace({ amount: 0.012, frequency: 7, octaves: 3, seed })
    .intersect(sdf.plane([r.range(-0.08, 0.08), 1, r.range(-0.08, 0.08)], height).region('cut'))
    .intersect(sdf.plane([0, -1, 0], 0.1));
  const parts = await kit.sdf.regions(shape, { voxel: 0.014 });
  const bark = await kit.unwrap(parts.default, { layout: 'tile' });
  const cut = await kit.unwrap(parts.cut, { layout: 'tile' });
  return {
    parts: [
      { mesh: bark, material: { name: 'stump bark', texture: tex(kit, 'bark', { color: '#4e443a', light: '#857a6a', moss: 0.1 }, 9), scale: 0.6,
        layers: moss > 0 ? [{ name: 'moss', texture: tex(kit, 'moss'), scale: 0.5, heightBlend: 0.25, mask: { altitude: [0.35 * moss + 0.05, 0.0], noise: { scale: 0.35, range: [0.35, 0.55] }, space: 'object' } }] : [] } },
      { mesh: cut, material: { name: 'stump end grain', texture: tex(kit, 'endGrain', { color: '#9a8466', dark: '#5e4c38', cracks: 0.8 }, 2), scale: radius * 2.2 } },
    ],
    collider: { type: 'cylinder', radius: radius * 1.1, height, walkable: true },
  };
}
