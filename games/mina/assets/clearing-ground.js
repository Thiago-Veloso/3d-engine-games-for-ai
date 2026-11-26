import { CLEARING, REPLICA, MAP, makeClearing } from '../world/clearing.js';
import { lin, mix } from '../shapes/stone.js';

const GRASS_DARK = lin('#4a7428');
const GRASS = lin('#5c8a30');
const GRASS_LIGHT = lin('#74a03a');
const GRASS_YELLOW = lin('#86a63c');
const OLIVE = lin('#6a6a34');
const EARTH_LIGHT = lin('#7a6440');
const EARTH = lin('#62502f');
const EARTH_DARK = lin('#4a3c24');
const DIRT = lin('#8f7448');
const DIRT_DARK = lin('#735c38');
const LANE = lin('#78a640');

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function build({ shade = [], layout = 'clearing' } = {}, kit) {
  const L = layout === 'replica' ? REPLICA : layout === 'map' ? MAP : CLEARING;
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
    const sq = g.n2(x * 5.1, z * 5.1, 1, 13) * 0.5 + 0.5, organic = g.n2(x, z, 0.22, 17) * 0.5 + 0.5;
    let grass = mix(mix(GRASS_DARK, GRASS, slow), GRASS_LIGHT, Math.max(0, mid - 0.4) * 1.3);
    const tone = g.n2(x * 2.3, z * 2.3, 1, 31) * 0.5 + 0.5;
    grass = tone > 0.72 ? mix(grass, GRASS_YELLOW, 0.35) : tone > 0.55 ? mix(grass, GRASS_LIGHT, 0.2) : tone < 0.3 ? mix(grass, GRASS_DARK, 0.3) : grass;
    for (const s of shade) { const d = Math.hypot(x - s[0], z - s[1]); grass = mix(grass, GRASS_DARK, 0.6 * (1 - Math.min(1, d / s[2]))); }
    let earth = mix(mix(EARTH_DARK, EARTH, slow * 0.6 + sq * 0.4), EARTH_LIGHT, Math.max(0, mid - 0.5) * 1.2);
    const toEarth = smooth(0.03, 0.15, slope + (organic - 0.5) * 0.02);
    let c = mix(grass, mix(OLIVE, earth, smooth(0.3, 1, toEarth)), toEarth);
    c = mix(c, toEarth > 0.5 ? EARTH_LIGHT : GRASS_LIGHT, (organic - 0.5) * 0.25 + (sq - 0.5) * 0.06);
    const lane = g.lane(x, z);
    if (lane > 0) c = mix(c, mix(LANE, GRASS_LIGHT, sq * 0.4), Math.min(1, lane * 1.2) * 0.85);
    const d = g.dirt(x, z);
    if (d > 0.3) c = mix(c, mix(DIRT, DIRT_DARK, sq * 0.6), smooth(0.3, 0.7, d));
    const speck = sq > 0.82 ? 0.9 : 1;
    const k = (0.96 + sq * 0.08) * speck;
    return [c[0] * k, c[1] * k, c[2] * k, 0];
  };
  const Q = (x, z) => [x, g.facet(x, z).y, z];
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
    const even = (i + j) % 2 === 0;
    const pcx = -half + (i + 0.5) * quad, pcz = -half + (j + 0.5) * quad;
    const pd = g.pathDistance(pcx, pcz), nearPath = pd > 0.15 && pd < 1.9 && pcz > g.laneRange[0] - 1 && pcz < g.laneRange[1] + 1;
    const n = nearPath ? 4 : 2, h = quad / n;
    for (let sj = 0; sj < n; sj++) for (let si = 0; si < n; si++) {
      const x0 = -half + i * quad + si * h, z0 = -half + j * quad + sj * h;
      const a = Q(x0, z0), b = Q(x0 + h, z0), c = Q(x0, z0 + h), d = Q(x0 + h, z0 + h);
      const cx = x0 + h / 2, cz = z0 + h / 2, e = 0.9;
      const sx = (g.smoothHeight(cx + e, cz) - g.smoothHeight(cx - e, cz)) / (2 * e) - L.tilt[0], sz = (g.smoothHeight(cx, cz + e) - g.smoothHeight(cx, cz - e)) / (2 * e) - L.tilt[1];
      const slope = 1 - 1 / Math.sqrt(1 + sx * sx + sz * sz);
      const col = colorAt(cx, cz, slope, (a[1] + d[1]) / 2);
      if (even) { tri(a, b, d, col); tri(a, d, c, col); } else { tri(a, b, c, col); tri(b, d, c, col); }
    }
  }
  return {
    parts: [{ name: 'ground', mesh: mesh.named('ground'), material: { name: 'clearing ground', color: '#ffffff', roughness: 0.95, specular: 0.3, lod: false } }],
    collider: { type: 'mesh', mesh },
  };
}
