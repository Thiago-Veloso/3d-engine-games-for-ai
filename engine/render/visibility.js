// Renderer visibility: one visible list per view per frame (main, reflection, each shadow cascade due this frame),
// built before any pass is encoded. Culls batched groups by the view's filter, frustum, max distance, tiny-object size
// and terrain occlusion, and picks the level of detail. Passes only encode the lists (passes.js).
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { v3, sphereInFrustum, frustumPlanes } from '../core/math.js';

export const visibility = {
  /** Fills renderer.visible = { main, reflection, shadows: [list per cascade] } for the frame `f` (passes.js setupFrame). */
  collectVisible(f) {
    const vis = { main: null, reflection: null, shadows: [] };
    for (let c = 0; c < f.shadowCount; c++) {
      if (!f.renderCascade[c]) continue;
      vis.shadows[c] = this.cull({ name: 'shadow' + c, pass: 'shadows', planes: frustumPlanes(f.cascades.list[c].viewProj), camPos: f.camPos, filter: (m) => m.spec.castShadow !== false });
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
  cull({ pass, planes, camPos, filter, distanceScale = 1 }) {
    const out = [];
    const lists = this.dynamicGroups.length ? [this.staticGroups, this.dynamicGroups] : [this.staticGroups];
    // passes that only need coarse detail (shadows, reflections) switch to simpler meshes sooner
    const lodBias = pass === 'main' ? 1 : 2, q = this.q, skip = this.skip;
    const pxPerRad = (this.h / 2) / Math.tan((this.fov || 1.1) / 2);
    const occlusion = pass === 'main' && this.occluder && !skip.has('occlusion') ? new Map() : null;
    for (const groups of lists) for (const g of groups) {
      const m = g.material;
      if (filter && !filter(m)) continue;
      // renderer.skip names material classes by their fields: 'alphaTest' (cutouts: leaves, cards), 'maxDistance' (faded
      // detail: grass, small props), 'terrain', 'opaque' (everything else); 'foliage' and 'grass' are older aliases
      if (skip.size && (((skip.has('alphaTest') || skip.has('foliage')) && m.alpha) || ((skip.has('maxDistance') || skip.has('grass')) && m.maxDistance) || (skip.has('terrain') && m.kind === 'terrain') || (skip.has('opaque') && !m.alpha && m.kind !== 'terrain'))) continue;
      if (!sphereInFrustum(planes, g.center, g.radius)) continue;
      const near = Math.max(0, v3.dist(camPos, g.center) - g.radius);
      if (m.maxDistance && near > m.maxDistance * distanceScale) continue;
      // too small to see: a mesh that covers less than ~tinyPx pixels at the nearest point of its cell
      const r = g.mesh.bounds.radius;
      if (!skip.has('tiny') && near > 0 && (r / near) * pxPerRad < q.tinyPx * lodBias) continue;
      if (occlusion && g.cell && near > 30) {
        let hidden = occlusion.get(g.cell);
        if (hidden === undefined) { hidden = this.hiddenByTerrain(camPos, g.min, g.max); occlusion.set(g.cell, hidden); }
        if (hidden) continue;
      }
      let mesh = g.mesh;
      if (mesh.lods && !skip.has('lod')) for (const l of mesh.lods) if (near * lodBias > l.distance * r * q.lodScale) mesh = l.mesh;
      out.push({ group: g, material: m, mesh, first: g.first, count: g.count });
    }
    return out;
  },

  /** True when hills of the terrain block the view from the camera to the top of a cell box (all of its top corners). */
  hiddenByTerrain(cam, min, max) {
    const hm = this.occluder, res = hm.res, size = hm.size, data = hm.data;
    const h = (x, z) => {
      const fx = ((x / size) + 0.5) * (res - 1), fz = ((z / size) + 0.5) * (res - 1);
      if (fx < 0 || fz < 0 || fx > res - 1 || fz > res - 1) return -Infinity;
      const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, i = iz * res + ix;
      const a = data[i], b = data[i + (ix < res - 1 ? 1 : 0)], c = data[i + (iz < res - 1 ? res : 0)], d = data[i + (ix < res - 1 ? 1 : 0) + (iz < res - 1 ? res : 0)];
      return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
    };
    const top = max[1] + 0.5;
    const pts = [[min[0], min[2]], [max[0], min[2]], [min[0], max[2]], [max[0], max[2]], [(min[0] + max[0]) / 2, (min[2] + max[2]) / 2]];
    for (const [px, pz] of pts) {
      let blocked = false;
      for (let k = 1; k < 24 && !blocked; k++) {
        const u = k / 24, x = cam[0] + (px - cam[0]) * u, z = cam[2] + (pz - cam[2]) * u, y = cam[1] + (top - cam[1]) * u;
        if (h(x, z) > y + 0.3) blocked = true;
      }
      if (!blocked) return false;
    }
    return true;
  },
};
