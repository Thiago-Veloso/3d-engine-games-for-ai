import { CLEARING, makeClearing } from '../world/clearing.js';
import { lin, mix } from '../shapes/stone.js';

const BASE = lin('#4e7a2a');
const HOLLOW = lin('#36571f');
const TOP = lin('#6a9234');
const DIRT = lin('#8a7248');
const DIRT_DARK = lin('#6e5a38');
const DIRT_OLIVE = lin('#857e4a');
const LANE = lin('#7aa846');
const EARTH = lin('#7a5a36');
const EARTH_DARK = lin('#5e4429');

export function build({ shade = [] } = {}, kit) {
  const { size, quad } = CLEARING;
  const g = makeClearing(kit.noise);
  const seg = Math.round(size / quad);
  const mesh = kit.plane(size, size, { segX: seg, segZ: seg });
  mesh.deform(([x, y, z]) => [x, g.height(x, z), z], { normals: false });
  mesh.computeNormals();
  mesh.colorize((p, n) => {
    const [x, , z] = p;
    const big = g.n2(x, z, 0.25, 5) * 0.5 + 0.5, fine = g.n2(x, z, 1.3, 9) * 0.5 + 0.5;
    const hollow = Math.max(0, Math.min(1, 0.5 - (g.height(x, z) * 4 - (g.height(x + 0.6, z) + g.height(x - 0.6, z) + g.height(x, z + 0.6) + g.height(x, z - 0.6))) * 3));
    const slope = 1 - n[1];
    let c = mix(BASE, TOP, Math.max(0, n[1] - 0.9) * 4 * 0.5 + big * 0.35);
    c = mix(c, HOLLOW, Math.min(0.6, slope * 1.2 + (1 - hollow) * 0.15 + (1 - fine) * 0.1));
    const bare = Math.min(1, Math.max(0, (slope - 0.28) * 4 + (g.n2(x, z, 1.1, 21) * 0.5) - 0.1));
    if (bare > 0) c = mix(c, mix(EARTH, EARTH_DARK, fine * 0.6), bare * 0.9);
    const lane = g.lane(x, z);
    if (lane > 0) c = mix(c, mix(LANE, TOP, fine * 0.3), lane * 0.9);
    for (const s of shade) { const d = Math.hypot(x - s[0], z - s[1]); c = mix(c, HOLLOW, 0.55 * (1 - Math.min(1, d / s[2]))); }
    const d = g.dirt(x, z);
    if (d > 0) c = mix(c, mix(mix(DIRT, DIRT_OLIVE, big), DIRT_DARK, fine * 0.5), d);
    return [c[0], c[1], c[2], 0];
  });
  return {
    parts: [{ name: 'ground', mesh: mesh.named('ground'), material: { name: 'clearing ground', color: '#ffffff', roughness: 0.95, specular: 0.3, lod: false } }],
    collider: { type: 'mesh', mesh },
  };
}
