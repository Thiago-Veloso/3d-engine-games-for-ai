import { CLEARING, makeClearing } from '../world/clearing.js';
import { lin, mix } from '../shapes/stone.js';

const BASE = lin('#4e7a2a');
const HOLLOW = lin('#36571f');
const TOP = lin('#6a9234');
const DIRT = lin('#6a5838');
const DIRT_DARK = lin('#544529');
const DIRT_OLIVE = lin('#6d6a3c');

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
    let c = mix(BASE, TOP, Math.max(0, n[1] - 0.9) * 4 * 0.5 + big * 0.35);
    c = mix(c, HOLLOW, Math.min(1, (1 - n[1]) * 2.2 + (1 - hollow) * 0.2 + (1 - fine) * 0.12));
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
