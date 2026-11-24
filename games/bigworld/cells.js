// Bigworld's cells, built in the engine's workers (scene.stream build { module, export }): the terrain tile at the cell's
// level of detail and where trees and rocks go. Pure data: kit meshes come back as mesh data, lists as plain arrays.
import { makeHeight, makeColor } from './land.js';

// level 0: 2 m quads, trees and rocks with colliders; level 1: 8 m quads, sparser trees; level 2: 32 m quads, bare ground
const RES = [128, 32, 8];

export function buildCell(cell, params, kit) {
  const height = makeHeight(kit.noise), color = makeColor(kit.noise), s = cell.size;
  const tile = kit.terrain({ size: s, resolution: RES[cell.level], chunks: 1, center: cell.center, height, color, heightmapResolution: 33, skirt: cell.level ? 6 : 2 });
  const seed = (cell.ix * 73856093) ^ (cell.iz * 19349663);
  const out = { tile, trees: [], rocks: [], seed };
  if (cell.level > 1) return out;
  const area = { x: [cell.x0, cell.x0 + s], z: [cell.z0, cell.z0 + s] };
  const lush = (x, z) => { const y = height(x, z), e = 1.5; const slope = Math.abs(height(x + e, z) - height(x - e, z)) / (2 * e) + Math.abs(height(x, z + e) - height(x, z - e)) / (2 * e);
    return y > 300 || slope > 0.7 ? 0 : 0.85 * Math.min(1, Math.max(0, kit.noise.fbm2(x * 0.003, z * 0.003, { seed: 4 }) + 0.6)); };
  out.trees = kit.scatter({ area, spacing: cell.level ? 18 : 9, seed, density: lush, heightAt: height, scale: [0.8, 1.3], tilt: 3, sink: 0.2 });
  if (cell.level === 0) out.rocks = kit.scatter({ area, spacing: 34, seed: seed + 1, heightAt: height, scale: [0.6, 1.8], tilt: 25, sink: 0.3 });
  return out;
}
