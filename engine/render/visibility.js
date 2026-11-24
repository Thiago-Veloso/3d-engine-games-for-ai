// Renderer visibility: one visible list per view per frame (main, reflection, each shadow cascade due this frame),
// built before any pass is encoded. Culls batched groups by the view's filter, frustum, max distance, tiny-object size
// and terrain occlusion, and picks the level of detail. Passes only encode the lists (passes.js).
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { v3, sphereInFrustum, frustumPlanes } from '../core/math.js';

/** Whether a material casts shadows: castShadow unless false; transparent materials only with castShadow: true. */
export const castsShadow = (m) => (m.transparent ? m.spec.castShadow === true : m.spec.castShadow !== false);

export const visibility = {
  /** Fills renderer.visible = { main, reflection, shadows: [list per cascade] } for the frame `f` (passes.js setupFrame). */
  collectVisible(f) {
    const vis = { main: null, reflection: null, shadows: [] };
    for (let c = 0; c < f.shadowCount; c++) {
      if (!f.renderCascade[c]) continue;
      vis.shadows[c] = this.cull({ name: 'shadow' + c, pass: 'shadows', planes: frustumPlanes(f.cascades.list[c].viewProj), camPos: f.camPos, filter: castsShadow });
    }
    if (f.reflOn) vis.reflection = this.cull({ name: 'reflection', pass: 'reflection', planes: f.rPlanes, camPos: f.rPos, filter: (m) => m.spec.reflect !== false, distanceScale: 0.5 });
    vis.main = this.cull({ name: 'main', pass: 'main', planes: f.planes, camPos: f.camPos });
    this.visible = vis;
    return vis;
  },

  /**
   * Visible list of one view: [{ group, material, mesh (the chosen level of detail), first, count }] in batch order.
   * view: { pass ('main' | 'reflection' | 'shadows'), planes, camPos, filter(material), distanceScale }.
   */
  cull({ pass, planes, camPos, filter, distanceScale = 1, groups }) {
    const out = [];
    const lists = groups || (this.dynamicGroups.length ? [this.staticGroups, this.dynamicGroups] : [this.staticGroups]);
    // passes that only need coarse detail (shadows, reflections) switch to simpler meshes sooner
    const lodBias = pass === 'main' || pass === 'capture' ? 1 : 2, q = this.q, skip = this.skip; // capture: the grass's ground (grass.js)
    const pxPerRad = (this.h / 2) / Math.tan((this.fov || 1.1) / 2);
    const occlusion = pass === 'main' && this.occluder && !skip.has('occlusion') ? new Map() : null;
    const gpuCulled = pass === 'main' && this.mlBatches?.length && this.meshletsActive(); // meshlet batches: culled and drawn on the GPU
    for (const groups of lists) for (const g of groups) {
      const m = g.material;
      if (filter && !filter(m)) continue;
      if (gpuCulled && g.meshlet) continue;
      // renderer.skip names material classes by their fields: 'alphaTest' (cutouts: leaves, cards), 'maxDistance' (faded
      // detail: grass, small props), 'terrain', 'opaque' (everything else); 'foliage' and 'grass' are older aliases
      if (skip.size && (((skip.has('alphaTest') || skip.has('foliage')) && m.alpha) || ((skip.has('maxDistance') || skip.has('grass')) && m.maxDistance) || (skip.has('terrain') && m.kind === 'terrain') || (skip.has('opaque') && !m.alpha && m.kind !== 'terrain'))) continue;
      if (!sphereInFrustum(planes, g.center, g.radius)) continue;
      const near = Math.max(0, v3.dist(camPos, g.center) - g.radius);
      if (m.maxDistance && near > m.maxDistance * distanceScale) continue;
      // impostors (impostors.js): the asset's parts until the impostor distance, the impostor from the start of its fade band
      // (shadows keep the parts: the impostor casts none); copies inside a cell fade per pixel
      if (g.imp && pass !== 'shadows' && pass !== 'capture') {
        if (g.impPart ? near + 2 * g.radius < g.imp.distance * (1 - g.imp.fade) : near > g.imp.distance) continue;
      } else if (g.impPart) continue;
      // too small to see: a mesh that covers less than ~tinyPx pixels at the nearest point of its cell
      const r = g.mesh.bounds.radius;
      if (!skip.has('tiny') && near > 0 && (r / near) * pxPerRad < q.tinyPx * lodBias) continue;
      if (occlusion && g.cell && near > 30) {
        let hidden = occlusion.get(g.cell);
        if (hidden === undefined) { hidden = this.hiddenByTerrain(camPos, g.min, g.max); occlusion.set(g.cell, hidden); }
        if (hidden) continue;
      }
      let mesh = g.mesh;
      if (mesh.lods && !skip.has('lod') && near > 0) {
        // levels with a measured error (QEM): the coarsest whose error projects under 1 / lodScale pixels at the cell's
        // nearest point (1 px at medium; twice that for shadows and reflections); others switch at multiples of the radius
        const pxPerUnit = pxPerRad * (g.scale || 1) / near, limit = lodBias / q.lodScale;
        for (const l of mesh.lods) if (l.error !== undefined ? l.error * pxPerUnit <= limit : near * lodBias > l.distance * r * q.lodScale) mesh = l.mesh;
      }
      out.push({ group: g, material: m, mesh, first: g.first, count: g.count, skin: g.skin });
    }
    return out;
  },

  /** True when hills of the terrain block the view from the camera to the top of a cell box (all of its top corners). */
  hiddenByTerrain(cam, min, max) {
    const top = max[1] + 0.5;
    const pts = [[min[0], min[2]], [max[0], min[2]], [min[0], max[2]], [max[0], max[2]], [(min[0] + max[0]) / 2, (min[2] + max[2]) / 2]];
    for (const [px, pz] of pts) if (!this.terrainBlocks(cam, px, top, pz)) return false;
    return true;
  },
  /** Terrain height at a render-space x, z, in render space (the occluder works in world coordinates); -Infinity outside it. */
  occluderHeight(x, z) {
    const O = this.origin;
    return O[0] || O[1] || O[2] ? this.occluderHeightWorld(x + O[0], z + O[2]) - O[1] : this.occluderHeightWorld(x, z);
  },
  /**
   * Terrain height (occluder heightmap, bilinear) at a world x, z; -Infinity outside it. The occluder is one heightmap
   * { data, res, size, center? } or an object with sample(x, z) (streamed terrain tiles: world/streaming.js).
   */
  occluderHeightWorld(x, z) {
    const hm = this.occluder;
    if (hm.sample) return hm.sample(x, z);
    const res = hm.res, size = hm.size, data = hm.data;
    if (hm.center) { x -= hm.center[0]; z -= hm.center[1]; }
    const fx = ((x / size) + 0.5) * (res - 1), fz = ((z / size) + 0.5) * (res - 1);
    if (fx < 0 || fz < 0 || fx > res - 1 || fz > res - 1) return -Infinity;
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, i = iz * res + ix;
    const a = data[i], b = data[i + (ix < res - 1 ? 1 : 0)], c = data[i + (iz < res - 1 ? res : 0)], d = data[i + (ix < res - 1 ? 1 : 0) + (iz < res - 1 ? res : 0)];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  },
  /** True when the terrain rises more than `margin` m above the straight line from the camera to the point (x, y, z). */
  terrainBlocks(cam, x, y, z, margin = 0.3) {
    for (let k = 1; k < 24; k++) {
      const u = k / 24;
      if (this.occluderHeight(cam[0] + (x - cam[0]) * u, cam[2] + (z - cam[2]) * u) > cam[1] + (y - cam[1]) * u + margin) return true;
    }
    return false;
  },

  /**
   * Where the water surface is on screen: null when none of it is in view, else the rectangle [x0, y0, x1, y1] in NDC
   * that covers every visible wet tile (where the terrain is below the water level), tested against the frustum and,
   * with a terrain, terrain occlusion. Without water in view the planar reflection and the water draw are skipped (a plane
   * that spans the whole map would cost a reflection pass even with the lake behind a hill); with it, the reflection
   * renders only what can land in that rectangle (passes.js).
   */
  waterRect(water, viewProj, planes, camPos) {
    const tiles = this.waterTiles(water), occl = this.occluder && !this.skip.has('occlusion');
    // terrain occlusion depends only on the camera position: kept per tile until the camera moves 0.2 m. The margin grows
    // with distance, since far terrain is drawn with simpler levels of detail whose ridges can sit lower than the heightmap
    const oc = water._occl || (water._occl = { pos: [Infinity, 0, 0], hidden: new Map() });
    if (occl && v3.dist(oc.pos, camPos) > 0.2) { oc.pos = [...camPos]; oc.hidden.clear(); }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const O = this.origin, rel = (p) => [p[0] - O[0], p[1] - O[1], p[2] - O[2]]; // tiles are in world space, views in render space
    for (const t of tiles) {
      if (!sphereInFrustum(planes, rel(t.center), t.radius)) continue;
      if (occl) {
        let hidden = oc.hidden.get(t);
        if (hidden === undefined) { hidden = t.points.every((w) => { const p = rel(w); return this.terrainBlocks(camPos, p[0], p[1], p[2], 0.3 + 0.008 * v3.dist(camPos, p)); }); oc.hidden.set(t, hidden); }
        if (hidden) continue;
      }
      for (let c = 0; c < 8; c++) {
        const x = (c & 1 ? t.max[0] : t.min[0]) - O[0], y = (c & 2 ? t.max[1] : t.min[1]) - O[1], z = (c & 4 ? t.max[2] : t.min[2]) - O[2], m = viewProj;
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (w < 0.05) return [-1, -1, 1, 1]; // a corner at or behind the camera: the whole screen
        const nx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w, ny = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
        if (nx < x0) x0 = nx; if (nx > x1) x1 = nx; if (ny < y0) y0 = ny; if (ny > y1) y1 = ny;
      }
      if (x0 <= -1 && y0 <= -1 && x1 >= 1 && y1 >= 1) break;
    }
    if (x0 === Infinity) return null;
    return [Math.max(-1, x0), Math.max(-1, y0), Math.min(1, x1), Math.min(1, y1)];
  },
  /**
   * Wet tiles of a water plane, cached per level and heightmap: a 32x32 grid over the plane; each tile with any point below
   * the level keeps its box and bounding sphere (terrain bottom to the level) and its wet points on a 5x5 grid of the surface as
   * occlusion targets (hidden only when every one is behind the terrain). Without a terrain heightmap the whole plane is wet.
   */
  waterTiles(water) {
    const size = water.size || 2000, cx = water.center?.[0] || 0, cz = water.center?.[1] || 0, level = water.level;
    const key = level + '|' + size + '|' + cx + '|' + cz + '|' + (this.occluder ? this.occluder.res : 0);
    if (water._tiles?.key === key) return water._tiles.list;
    const N = 32, ts = size / N, S = 9, list = [];
    const hAt = this.occluder ? (x, z) => this.occluderHeightWorld(x, z) : () => -Infinity; // tiles are kept in world space
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x0 = cx - size / 2 + i * ts, z0 = cz - size / 2 + j * ts;
      let low = Infinity, any = null; const points = [];
      for (let b = 0; b < S; b++) for (let a = 0; a < S; a++) {
        const x = x0 + (a / (S - 1)) * ts, z = z0 + (b / (S - 1)) * ts, h = hAt(x, z);
        if (h >= level) continue;
        low = Math.min(low, h); any = any || [x, level, z];
        if (a % 2 === 0 && b % 2 === 0) points.push([x, level, z]);
      }
      if (any && !points.length) points.push(any);
      if (low === Infinity) continue;
      const bottom = Math.max(low, level - 50), half = (level - bottom) / 2;
      list.push({ center: [x0 + ts / 2, bottom + half, z0 + ts / 2], radius: Math.hypot(ts / 2, ts / 2, half) + 0.5, points,
        min: [x0, bottom, z0], max: [x0 + ts, level, z0 + ts] });
    }
    water._tiles = { key, list };
    return list;
  },
};
