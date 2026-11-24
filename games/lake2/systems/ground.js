// What is underfoot, for footsteps: a collider's surface tag (wood: porch, pier, floor), water when the feet are below the
// lake's surface (with its depth, 0 ankle .. 1 waist), else the terrain's own layers as level/world.js paints them: the worn
// path and the yard (dirt), the wet shore (sand), the forest floor, grass. makeGround(kit) -> (x, z, feetY, ground) -> { surface, depth }.
import { WATER, CABIN, pathDistance } from '../level/terrain.js';

export const WADE = { ankle: 0.06, waist: 1.0 };   // water deeper than ankle at the feet is wading; depth 1 at the waist

export function makeGround(kit) {
  const { fbm2 } = kit.noise, { smoothstep } = kit.math;
  return (x, z, feetY, ground) => {
    const wet = WATER - feetY;
    if (wet > WADE.ankle) return { surface: 'water', depth: Math.min(1, wet / WADE.waist) };
    if (ground) return { surface: ground.surface === 'wood' || ground.surface === 'cloth' ? 'wood' : 'dirt', depth: 0 };   // rocks, the stove: hard ground
    if (feetY < 0.9) return { surface: 'sand', depth: 0 };
    const ragged = fbm2(x * 0.6, z * 0.6, { seed: 41 }) * 0.35;
    if (pathDistance(x, z) + ragged < 0.9 || Math.hypot(x - CABIN.x, z - CABIN.z) + ragged * 3 < 5.5) return { surface: 'dirt', depth: 0 };
    const forest = smoothstep(0.42, 0.62, fbm2(x * 0.015, z * 0.015, { seed: 31 }) * 0.5 + 0.5);
    const litter = forest * 0.75 * smoothstep(0.2, 0.7, fbm2(x * 0.08, z * 0.08, { seed: 23 }) * 0.5 + 0.5 + forest * 0.4);
    return { surface: litter > 0.45 ? 'forest' : 'grass', depth: 0 };
  };
}
