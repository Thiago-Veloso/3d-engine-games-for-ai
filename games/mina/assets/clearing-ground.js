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
    const sq = (Math.sin(x * 91.7 + z * 47.3) * 43758.5453 % 1 + 1) % 1, organic = g.n2(x, z, 0.22, 17) * 0.5 + 0.5;
    let grass = mix(mix(GRASS_DARK, GRASS, slow), GRASS_LIGHT, Math.max(0, mid - 0.4) * 1.3);
    const tone = g.n2(x, z, 0.9, 31) * 0.5 + 0.5;
    grass = mix(mix(grass, GRASS_DARK, smooth(0.45, 0.15, tone) * 0.3), GRASS_YELLOW, smooth(0.6, 0.9, tone) * 0.35);
    for (const s of shade) { const d = Math.hypot(x - s[0], z - s[1]); grass = mix(grass, GRASS_DARK, 0.6 * (1 - Math.min(1, d / s[2]))); }
    let earth = mix(mix(EARTH_DARK, EARTH, slow * 0.6 + sq * 0.4), EARTH_LIGHT, Math.max(0, mid - 0.5) * 1.2);
    const toEarth = smooth(0.03, 0.15, slope + (organic - 0.5) * 0.02);
    let c = mix(grass, mix(OLIVE, earth, smooth(0.3, 1, toEarth)), toEarth);
    c = mix(c, toEarth > 0.5 ? EARTH_LIGHT : GRASS_LIGHT, (organic - 0.5) * 0.25 + (sq - 0.5) * 0.06);
    const lane = g.lane(x, z);
    if (lane > 0) c = mix(c, mix(LANE, GRASS_LIGHT, sq * 0.4), Math.min(1, lane * 1.2) * 0.85);
    const d = g.dirt(x, z);
    if (d > 0.3) c = mix(c, mix(DIRT, DIRT_DARK, sq * 0.6), smooth(0.3, 0.7, d));
    const k = 0.965 + sq * 0.07;
    return [c[0] * k, c[1] * k, c[2] * k, 0];
  };
  for (const t of g.tris) {
    const cx = (t[0][0] + t[1][0] + t[2][0]) / 3, cz = (t[0][2] + t[1][2] + t[2][2]) / 3, cy = (t[0][1] + t[1][1] + t[2][1]) / 3, e = 0.9;
    const sx = (g.smoothHeight(cx + e, cz) - g.smoothHeight(cx - e, cz)) / (2 * e) - L.tilt[0], sz = (g.smoothHeight(cx, cz + e) - g.smoothHeight(cx, cz - e)) / (2 * e) - L.tilt[1];
    const slope = 1 - 1 / Math.sqrt(1 + sx * sx + sz * sz);
    tri(t[0], t[1], t[2], colorAt(cx, cz, slope, cy));
  }
  return {
    parts: [{ name: 'ground', mesh: mesh.named('ground'), material: { name: 'clearing ground', color: '#ffffff', roughness: 0.95, specular: 0.3, lod: false } }],
    collider: { type: 'mesh', mesh },
  };
}
