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
  const { quad } = CLEARING;
  const g = makeClearing(kit.noise);
  const { seg, half } = g;
  const P = (i, j) => [-half + i * quad, g.grid[j * (seg + 1) + i], -half + j * quad];
  const mesh = new kit.Mesh();
  const paint = (a, b, e) => {
    const x = (a[0] + b[0] + e[0]) / 3, y = (a[1] + b[1] + e[1]) / 3, z = (a[2] + b[2] + e[2]) / 3;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [e[0] - a[0], e[1] - a[1], e[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n); n = n.map((q) => q / l);
    if (n[1] < 0) n = n.map((q) => -q);
    const big = g.n2(x, z, 0.16, 5) * 0.5 + 0.5, patch = g.n2(x, z, 0.45, 9) * 0.5 + 0.5, jit = g.n2(x * 7.3, z * 7.3, 1, 13) * 0.5 + 0.5;
    const slope = 1 - n[1];
    let c = mix(mix(BASE, HOLLOW, Math.max(0, 0.55 - patch) * 1.2), TOP, Math.max(0, patch - 0.45) * 1.6 + Math.max(0, n[1] - 0.97) * 4 * big * 0.4);
    c = mix(c, HOLLOW, Math.min(0.5, slope * 0.8));
    const bare = Math.min(1, Math.max(0, (slope - 0.22) * 5 + (g.n2(x, z, 0.9, 21) * 0.5)));
    if (bare > 0 && y > 0.1) c = mix(c, mix(EARTH, EARTH_DARK, jit * 0.7), Math.min(1, bare));
    for (const s of shade) { const d = Math.hypot(x - s[0], z - s[1]); c = mix(c, HOLLOW, 0.5 * (1 - Math.min(1, d / s[2]))); }
    const lane = g.lane(x, z);
    if (lane > 0) c = mix(c, mix(LANE, TOP, jit * 0.4), Math.min(1, lane * 1.2) * 0.9);
    const d = g.dirt(x, z);
    if (d > 0.35) c = mix(c, mix(mix(DIRT, DIRT_OLIVE, big), DIRT_DARK, jit * 0.5), Math.min(1, (d - 0.35) * 2.5));
    const k = 0.94 + jit * 0.12;
    const col = [c[0] * k, c[1] * k, c[2] * k, 0];
    const ids = [a, b, e].map((p) => mesh.addVertex(p, n, [p[0], p[2]], col));
    mesh.addTri(ids[0], ids[2], ids[1]);
  };
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
    const a = P(i, j), b = P(i + 1, j), c = P(i, j + 1), d = P(i + 1, j + 1);
    if ((i + j) % 2 === 0) { paint(a, b, d); paint(a, d, c); } else { paint(a, b, c); paint(b, d, c); }
  }
  return {
    parts: [{ name: 'ground', mesh: mesh.named('ground'), material: { name: 'clearing ground', color: '#ffffff', roughness: 0.95, specular: 0.3, lod: false } }],
    collider: { type: 'mesh', mesh },
  };
}
