// Terrain and scattering.
import { Mesh } from './mesh.js';
import { rng } from '../noise.js';

/**
 * Builds a heightfield terrain, split into chunks for culling.
 * opts: size (m), resolution (quads per side), chunks (per side), height(x,z) -> y (world coordinates), color(x,z,y,normal)
 * -> [r,g,b], center [x, z] (default [0, 0]: a tile of a larger world, e.g. one streamed cell), skirt (m: a vertical strip
 * hanging from every chunk edge, hiding cracks against neighbours built at another resolution), uv2 (true: a second uv
 * set spanning the whole terrain 0..1, for terrain-wide mask maps such as `t.mask()`).
 * Vertices are relative to the center (place the chunks at [center[0], 0, center[1]]; exact far from the world's center);
 * uvs and heights are world values.
 * Returns { chunks: Mesh[], heightAt(x,z), normalAt(x,z), heightmap: { data, res, size, center }, grid, center, mask } where
 * grid holds the mesh's own vertex heights ({ heights, columns, rows, cellSize, origin (world), chunkCells }) for an exact
 * collision heightfield, and mask(fn, resolution) samples fn(x, z, y, normal) -> [r, g, b, a] (0..1) over the terrain into
 * pixels ({ width, height, data }: hand them to kit.pixels for a mask map read on uv2).
 */
export function terrain({ size = 200, resolution = 256, chunks = 8, height, color, heightmapResolution = 256, center = [0, 0], skirt = 0, uv2 = false }) {
  const step = size / resolution, h = height, [ox, oz] = center;
  const normalAt = (x, z) => {
    const e = step * 0.5, dx = h(x + e, z) - h(x - e, z), dz = h(x, z + e) - h(x, z - e);
    const n = [-dx, 2 * e, -dz], l = Math.hypot(...n); return [n[0] / l, n[1] / l, n[2] / l];
  };
  const per = Math.ceil(resolution / chunks), out = [];
  const cols = resolution + 1, heights = new Float32Array(cols * cols);
  for (let cz = 0; cz < chunks; cz++) for (let cx = 0; cx < chunks; cx++) {
    const m = new Mesh();
    const i0 = cx * per, j0 = cz * per, i1 = Math.min(resolution, i0 + per), j1 = Math.min(resolution, j0 + per);
    const w = i1 - i0 + 1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const lx = -size / 2 + i * step, lz = -size / 2 + j * step, x = ox + lx, z = oz + lz, y = h(x, z), n = normalAt(x, z);
      heights[j * cols + i] = y;
      m.addVertex([lx, y, lz], n, [x, z], color ? [...color(x, z, y, n).slice(0, 3), 0] : [1, 1, 1, 0], uv2 ? { uv2: [i / resolution, j / resolution] } : undefined);
    }
    for (let j = 0; j < j1 - j0; j++) for (let i = 0; i < i1 - i0; i++) {
      const a = j * w + i;
      // alternate the diagonal to avoid directional artifacts
      if ((i + j) % 2) m.addQuad(a, a + w, a + w + 1, a + 1); else { m.addTri(a, a + w, a + 1); m.addTri(a + 1, a + w, a + w + 1); }
    }
    if (skirt > 0) {
      // the border loop, counter-clockwise seen from above, each vertex copied `skirt` m down; quads face outwards
      const hgt = j1 - j0, ring = [];
      for (let i = 0; i < w - 1; i++) ring.push(i);
      for (let j = 0; j < hgt; j++) ring.push(j * w + w - 1);
      for (let i = w - 1; i > 0; i--) ring.push(hgt * w + i);
      for (let j = hgt; j > 0; j--) ring.push(j * w);
      const base = m.vertexCount;
      for (const k of ring) { const p = m.p.slice(k * 3, k * 3 + 3); m.addVertex([p[0], p[1] - skirt, p[2]], m.n.slice(k * 3, k * 3 + 3), m.uv.slice(k * 2, k * 2 + 2), m.c.slice(k * 4, k * 4 + 4), uv2 ? { uv2: [(p[0] + size / 2) / size, (p[2] + size / 2) / size] } : undefined); }
      for (let r = 0; r < ring.length; r++) { const a = ring[r], b = ring[(r + 1) % ring.length], da = base + r, db = base + (r + 1) % ring.length; m.addQuad(a, b, db, da); }
    }
    out.push(m);
  }
  const res = heightmapResolution, data = new Float32Array(res * res);
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) data[j * res + i] = h(ox - size / 2 + (i / (res - 1)) * size, oz - size / 2 + (j / (res - 1)) * size);
  const grid = { heights, columns: cols, rows: cols, cellSize: step, origin: [ox - size / 2, oz - size / 2], chunkCells: per };
  // terrain-wide mask pixels: texel centers over the terrain, row 0 at the -z edge (uv2 v = 0)
  const mask = (fn, resolution = 512) => {
    const n = resolution, px = new Uint8Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = ox - size / 2 + (i + 0.5) / n * size, z = oz - size / 2 + (j + 0.5) / n * size, v = fn(x, z, h(x, z), normalAt(x, z)) || [];
      for (let c = 0; c < 4; c++) px[(j * n + i) * 4 + c] = Math.round(Math.min(1, Math.max(0, v[c] ?? (c === 3 ? 1 : 0))) * 255);
    }
    return { width: n, height: n, data: px };
  };
  return { chunks: out, heightAt: h, normalAt, size, center: [ox, oz], heightmap: { data, res, size, center: [ox, oz] }, grid, mask };
}

/**
 * Poisson-disk scatter: evenly spaced random points with a minimum distance.
 * opts: area { x:[min,max], z:[min,max] } or { center:[x,z], radius }, spacing (m), seed,
 * density(x,z) -> 0..1 acceptance, heightAt(x,z), scale: [min,max], tilt (degrees of random lean), max (count limit).
 * Returns [{ position:[x,y,z], rotation:[xDeg,yDeg,zDeg], scale }].
 */
export function scatter({ area, spacing = 2, seed = 1, density = () => 1, heightAt = () => 0, scale = [1, 1], tilt = 0, max = Infinity, sink = 0 }) {
  const r = rng(seed);
  let x0, x1, z0, z1, inside = () => true;
  if (area.center) {
    const [cx, cz] = area.center, R = area.radius;
    x0 = cx - R; x1 = cx + R; z0 = cz - R; z1 = cz + R; inside = (x, z) => (x - cx) ** 2 + (z - cz) ** 2 <= R * R;
  } else { [x0, x1] = area.x; [z0, z1] = area.z; }
  const cell = spacing / Math.SQRT2, gw = Math.ceil((x1 - x0) / cell), gh = Math.ceil((z1 - z0) / cell);
  const grid = new Int32Array(gw * gh).fill(-1), pts = [], active = [];
  const fits = (x, z) => {
    const gi = Math.floor((x - x0) / cell), gj = Math.floor((z - z0) / cell);
    for (let j = Math.max(0, gj - 2); j <= Math.min(gh - 1, gj + 2); j++) for (let i = Math.max(0, gi - 2); i <= Math.min(gw - 1, gi + 2); i++) {
      const k = grid[j * gw + i]; if (k >= 0 && (pts[k][0] - x) ** 2 + (pts[k][1] - z) ** 2 < spacing * spacing) return false;
    }
    return true;
  };
  const addPt = (x, z) => { pts.push([x, z]); active.push(pts.length - 1); grid[Math.floor((z - z0) / cell) * gw + Math.floor((x - x0) / cell)] = pts.length - 1; };
  for (let tries = 0; tries < 30 && !pts.length; tries++) { const x = r.range(x0, x1), z = r.range(z0, z1); if (inside(x, z)) addPt(x, z); }
  while (active.length) {
    const ai = Math.floor(r() * active.length), [px, pz] = pts[active[ai]];
    let found = false;
    for (let k = 0; k < 20; k++) {
      const a = r() * Math.PI * 2, d = spacing * (1 + r());
      const x = px + Math.cos(a) * d, z = pz + Math.sin(a) * d;
      if (x < x0 || x >= x1 || z < z0 || z >= z1 || !inside(x, z) || !fits(x, z)) continue;
      addPt(x, z); found = true; break;
    }
    if (!found) active.splice(ai, 1);
  }
  const out = [];
  for (const [x, z] of pts) {
    if (out.length >= max) break;
    if (r() > density(x, z)) continue;
    const s = r.range(scale[0], scale[1]);
    out.push({ position: [x, heightAt(x, z) - sink * s, z], rotation: [r.range(-tilt, tilt), r.range(0, 360), r.range(-tilt, tilt)], scale: s });
  }
  return out;
}
