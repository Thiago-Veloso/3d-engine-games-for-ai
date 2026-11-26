import { CLEARING, REPLICA, makeClearing } from '../world/clearing.js';
import { lin, mix } from '../shapes/stone.js';

const GRASS_DARK = lin('#4a7428');
const GRASS = lin('#5c8a30');
const GRASS_LIGHT = lin('#74a03a');
const OLIVE = lin('#7a7a3a');
const EARTH_LIGHT = lin('#977048');
const EARTH = lin('#7e5a38');
const EARTH_DARK = lin('#634630');
const DIRT = lin('#8f7448');
const DIRT_DARK = lin('#735c38');
const LANE = lin('#78a640');

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function build({ shade = [], layout = 'clearing' } = {}, kit) {
  const L = layout === 'replica' ? REPLICA : CLEARING;
  const { quad } = L;
  const g = makeClearing(kit.noise, L);
  const { seg, half } = g;
  const P = (i, j) => [-half + i * quad, g.grid[j * (seg + 1) + i], -half + j * quad];
  const mesh = new kit.Mesh();
  const normalOf = (a, b, e) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [e[0] - a[0], e[1] - a[1], e[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n); n = n.map((q) => q / l);
    return n[1] < 0 ? n.map((q) => -q) : n;
  };
  const tri = (a, b, e, col) => {
    const n = normalOf(a, b, e);
    const ids = [a, b, e].map((p) => mesh.addVertex(p, n, [p[0], p[2]], col));
    mesh.addTri(ids[0], ids[2], ids[1]);
  };
  const colorAt = (x, z, slope, y) => {
    const slow = g.n2(x, z, 0.12, 5) * 0.5 + 0.5, mid = g.n2(x, z, 0.35, 9) * 0.5 + 0.5;
    const sq = g.n2(x * 5.1, z * 5.1, 1, 13) * 0.5 + 0.5;
    let grass = mix(mix(GRASS_DARK, GRASS, slow), GRASS_LIGHT, Math.max(0, mid - 0.4) * 1.3);
    for (const s of shade) { const d = Math.hypot(x - s[0], z - s[1]); grass = mix(grass, GRASS_DARK, 0.6 * (1 - Math.min(1, d / s[2]))); }
    let earth = mix(mix(EARTH_DARK, EARTH, slow * 0.6 + sq * 0.4), EARTH_LIGHT, Math.max(0, mid - 0.5) * 1.2);
    const hill = smooth(0.15, 0.6, y - (L.tilt[0] * x + L.tilt[1] * z));
    const toEarth = smooth(0.012, 0.06, slope + (mid - 0.5) * 0.02) * hill;
    let c = mix(grass, mix(OLIVE, earth, smooth(0.025, 0.08, slope)), toEarth);
    c = mix(c, toEarth > 0.5 ? EARTH_LIGHT : GRASS_LIGHT, (sq - 0.5) * 0.35);
    const lane = g.lane(x, z);
    if (lane > 0) c = mix(c, mix(LANE, GRASS_LIGHT, sq * 0.4), Math.min(1, lane * 1.2) * 0.85);
    const d = g.dirt(x, z);
    if (d > 0.3) c = mix(c, mix(DIRT, DIRT_DARK, sq * 0.6), smooth(0.3, 0.7, d));
    const k = 0.92 + sq * 0.16;
    return [c[0] * k, c[1] * k, c[2] * k, 0];
  };
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
    const a = P(i, j), b = P(i + 1, j), c = P(i, j + 1), d = P(i + 1, j + 1);
    const n1 = (i + j) % 2 === 0 ? normalOf(a, b, d) : normalOf(a, b, c), n2 = (i + j) % 2 === 0 ? normalOf(a, d, c) : normalOf(b, d, c);
    const slope = 1 - (n1[1] + n2[1]) / 2;
    const col = colorAt(a[0] + quad / 2, a[2] + quad / 2, slope, (a[1] + d[1]) / 2);
    if ((i + j) % 2 === 0) { tri(a, b, d, col); tri(a, d, c, col); } else { tri(a, b, c, col); tri(b, d, c, col); }
  }
  return {
    parts: [{ name: 'ground', mesh: mesh.named('ground'), material: { name: 'clearing ground', color: '#ffffff', roughness: 0.95, specular: 0.3, lod: false } }],
    collider: { type: 'mesh', mesh },
  };
}
