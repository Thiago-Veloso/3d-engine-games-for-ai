import { v3, m4, sphereInFrustum, frustumPlanes } from '../core/math.js';

const FOG_HIDE = 1 / 255;
const spread = (x) => (Math.abs(x) > 1e-4 ? -Math.expm1(-x) / x : 1);

function highestUp(dirs) {
  let top = Math.max(...dirs.map((d) => d[1]));
  const mid = v3.norm(dirs.reduce((a, d) => v3.add(a, d), [0, 0, 0]));
  let inside = true;
  for (let i = 0; i < dirs.length; i++) {
    const a = dirs[i], b = dirs[(i + 1) % dirs.length], c = v3.cross(a, b), l = v3.len(c);
    if (l < 1e-9) continue;
    const n = v3.scale(c, 1 / l), side = Math.sign(v3.dot(mid, n));
    if (Math.sign(n[1]) !== side && Math.abs(n[1]) > 1e-9) inside = false;
    const u = [-n[1] * n[0], 1 - n[1] * n[1], -n[1] * n[2]], ul = v3.len(u);
    if (ul < 1e-9) continue;
    const w = v3.scale(u, 1 / ul);
    if (v3.dot(v3.cross(a, w), n) >= 0 && v3.dot(v3.cross(w, b), n) >= 0) top = Math.max(top, w[1]);
  }
  return inside ? 1 : top;
}


export const castsShadow = (m) => (m.transparent ? m.spec.castShadow === true : m.spec.castShadow !== false);

export const visibility = {
  pxPerRad() { return this.ortho ? this.ortho.pxPerM : ((this.detailH || this.h) / 2) / Math.tan((this.fov || 1.1) / 2); },
  lodNear(d) { return this.ortho ? (d > 0 ? 1 : 0) : d; },
  collectVisible(f) {
    const vis = { main: null, reflection: null, shadows: [] };
    (this.gcPending || (this.gcPending = [])).length = 0;
    for (const job of f.shadowJobs) {
      this.planShadowCache(job);
      const planes = frustumPlanes(job.viewProj);
      if (job.entry.hull) planes.push(...job.entry.hull.planes);
      if (job.unchanged && !job.cached) {
        const moving = this.cull({ name: 'moving' + job.layer, pass: 'shadows', planes, camPos: f.camPos, filter: castsShadow, movingOnly: true });
        if (!moving.length) { job.skip = true; vis.shadows[job.layer] = moving; continue; }
      }
      vis.shadows[job.layer] = this.cull({ name: 'shadow' + job.layer, pass: 'shadows', planes, camPos: f.camPos, filter: job.cached ? this.castsMovingShadow || (this.castsMovingShadow = (m) => castsShadow(m) && this.movesInShadow(m)) : castsShadow, gpuView: 1 + job.layer, movingOnly: job.cached });
    }
    if (f.reflOn) vis.reflection = this.cull({ name: 'reflection', pass: 'reflection', planes: f.rPlanes, camPos: f.rPos, filter: (m) => m.spec.reflect !== false, distanceScale: 0.5, gpuView: 13 });
    vis.main = this.cull({ name: 'main', pass: 'main', planes: f.planes, camPos: f.camPos, gpuView: 0, fogDist: f.fogDist || 0 });
    this.visible = vis;
    return vis;
  },

  fogCullDistance(f, cullVP, far, vol) {
    if (this.features.fogCulling === false || this.fogCullEnabled === false || this.skip.has('fogCulling') || this.debug || this.ortho) return 0;
    const env = f.env, fog = env.fog || {}, cam = f.camPos, O = this.origin;
    const inv = m4.invert(cullVP);
    const dirs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => v3.norm(v3.sub(m4.point(inv, [x, y, 1]), cam)));
    const vy = Math.min(1, highestUp(dirs) + 0.005);
    const density = Math.max(0, fog.density ?? 0.0025), b = Math.max(fog.heightFalloff ?? 0.05, 1e-5), floor = 1 - Math.min(1, fog.max ?? 0.92);
    const base = density * Math.exp(-(cam[1] - ((fog.height ?? 0) - O[1])) * b);
    const heightT = (d) => (density > 0 ? Math.max(Math.exp(-base * d * spread(vy * d * b)), floor) : 1);
    const V = vol && !this.volume?.shader ? this.volume.opts : null;
    const vNear = V ? Math.max(0.05, V.near) : 0, vFar = V ? Math.max(vNear * 2, V.distance) : 0, vb = V ? Math.max(0, V.heightFalloff || 0) : 0;
    const vBase = V ? Math.max(0, V.density) * Math.exp(-Math.max(cam[1] + O[1] - V.height, 0) * vb) : 0;
    const volT = (d) => { const s = Math.max(0, Math.min(d, vFar) - vNear); return vBase > 0 && s > 0 ? Math.exp(-0.5 * vBase * s * spread(Math.max(vy, 0) * s * vb)) : 1; };
    const T = (d) => heightT(d) * volT(d);
    if (!(T(far) < FOG_HIDE)) return 0;
    let lo = 0, hi = far;
    for (let i = 0; i < 40 && hi - lo > 0.01; i++) { const m = (lo + hi) / 2; if (T(m) < FOG_HIDE) hi = m; else lo = m; }
    return hi;
  },

  cull({ name, pass, planes, camPos, filter, distanceScale = 1, groups, gpuView, movingOnly = false, fogDist = 0 }) {
    const pool = name ? ((this.cullPools || (this.cullPools = new Map())).get(name) || this.cullPools.set(name, { out: [], items: [] }).get(name)) : null;
    const out = pool ? pool.out : [];
    out.length = 0;
    const put = pool ? (group, material, mesh, first, count, skin, indirect) => {
      const it = pool.items[out.length] || (pool.items[out.length] = {});
      it.group = group; it.material = material; it.mesh = mesh; it.first = first; it.count = count; it.skin = skin; it.indirect = indirect;
      out.push(it);
    } : (group, material, mesh, first, count, skin, indirect) => out.push(indirect ? { group, material, mesh, first, count, skin, indirect } : { group, material, mesh, first, count, skin });
    const lists = groups || (this.dynamicGroups.length ? [this.staticGroups, this.dynamicGroups] : [this.staticGroups]);
    const lodBias = pass === 'main' || pass === 'capture' ? 1 : 2, q = this.q, skip = this.skip;
    const pxPerRad = this.pxPerRad(), O3 = !!this.ortho;
    const occlusion = pass === 'main' && this.occluder && !skip.has('occlusion') && !O3 ? new Map() : null;
    const gpuCulled = pass === 'main' && this.mlBatches?.length && this.meshletsActive();
    const gpu = gpuView !== undefined && !groups && this.gpuCullActive() ? this.gpuBatches() : null;
    for (const groups of lists) for (const g of groups) {
      const m = g.material;
      if (movingOnly) { if (!castsShadow(m) || (groups !== this.dynamicGroups && !this.movesInShadow(m))) continue; }
      else if (filter && !filter(m)) continue;
      if (gpuCulled && g.meshlet) continue;
      if (gpu && g.gpu) continue;
      if (skip.size && (((skip.has('alphaTest') || skip.has('foliage')) && m.alpha) || ((skip.has('maxDistance') || skip.has('grass')) && m.maxDistance) || (skip.has('terrain') && m.kind === 'terrain') || (skip.has('opaque') && !m.alpha && m.kind !== 'terrain'))) continue;
      if (!sphereInFrustum(planes, g.center, g.radius)) continue;
      const near = Math.max(0, v3.dist(camPos, g.center) - g.radius), ln = O3 ? (near > 0 ? 1 : 0) : near;
      if (m.maxDistance && near > m.maxDistance * distanceScale) continue;
      if (fogDist && near > fogDist) continue;
      if (g.imp && pass !== 'shadows' && pass !== 'capture') {
        if (g.impPart ? near + 2 * g.radius < g.imp.distance * (1 - g.imp.fade) : near > g.imp.distance) continue;
      } else if (g.impPart) continue;
      const r = g.mesh.bounds.radius;
      if (!skip.has('tiny') && ln > 0 && (r / ln) * pxPerRad < q.tinyPx * lodBias) continue;
      if (occlusion && g.cell && near > 30) {
        let hidden = occlusion.get(g.cell);
        if (hidden === undefined) { hidden = this.hiddenByTerrain(camPos, g.min, g.max); occlusion.set(g.cell, hidden); }
        if (hidden) continue;
      }
      let mesh = g.mesh;
      if (mesh.lods && this.lodForce != null) { const k = Math.min(this.lodForce, mesh.lods.length); if (k > 0) mesh = mesh.lods[k - 1].mesh; }
      else if (mesh.lods && !skip.has('lod') && ln > 0) {
        const pxPerUnit = pxPerRad * (g.scale || 1) / ln, limit = lodBias / q.lodScale;
        for (const l of mesh.lods) if (l.error !== undefined ? l.error * pxPerUnit <= limit : ln * lodBias > l.distance * r * q.lodScale) mesh = l.mesh;
      }
      put(g, m, mesh, g.first, g.count, g.skin, undefined);
    }
    if (gpu) this.gpuViewItems(gpuView, { pass, planes, camPos, filter, distanceScale, pxPerRad, lodBias, fogDist }, put);
    return out;
  },

  hiddenByTerrain(cam, min, max) {
    const top = max[1] + 0.5;
    const pts = [[min[0], min[2]], [max[0], min[2]], [min[0], max[2]], [max[0], max[2]], [(min[0] + max[0]) / 2, (min[2] + max[2]) / 2]];
    for (const [px, pz] of pts) if (!this.terrainBlocks(cam, px, top, pz)) return false;
    return true;
  },
  occluderHeight(x, z) {
    const O = this.origin;
    return O[0] || O[1] || O[2] ? this.occluderHeightWorld(x + O[0], z + O[2]) - O[1] : this.occluderHeightWorld(x, z);
  },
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
  terrainBlocks(cam, x, y, z, margin = 0.3) {
    for (let k = 1; k < 24; k++) {
      const u = k / 24;
      if (this.occluderHeight(cam[0] + (x - cam[0]) * u, cam[2] + (z - cam[2]) * u) > cam[1] + (y - cam[1]) * u + margin) return true;
    }
    return false;
  },

  waterRect(water, viewProj, planes, camPos) {
    const tiles = this.waterTiles(water), occl = this.occluder && !this.skip.has('occlusion');
    const oc = water._occl || (water._occl = { pos: [Infinity, 0, 0], hidden: new Map() });
    if (occl && v3.dist(oc.pos, camPos) > 0.2) { oc.pos = [...camPos]; oc.hidden.clear(); }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const O = this.origin, rel = (p) => [p[0] - O[0], p[1] - O[1], p[2] - O[2]];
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
        if (w < 0.05) return [-1, -1, 1, 1];
        const nx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w, ny = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
        if (nx < x0) x0 = nx; if (nx > x1) x1 = nx; if (ny < y0) y0 = ny; if (ny > y1) y1 = ny;
      }
      if (x0 <= -1 && y0 <= -1 && x1 >= 1 && y1 >= 1) break;
    }
    if (x0 === Infinity) return null;
    return [Math.max(-1, x0), Math.max(-1, y0), Math.min(1, x1), Math.min(1, y1)];
  },
  waterTiles(water) {
    const size = water.size || 2000, cx = water.center?.[0] || 0, cz = water.center?.[1] || 0, level = water.level;
    const key = level + '|' + size + '|' + cx + '|' + cz + '|' + (this.occluder ? this.occluder.res : 0);
    if (water._tiles?.key === key) return water._tiles.list;
    const N = 32, ts = size / N, S = 9, list = [];
    const hAt = this.occluder ? (x, z) => this.occluderHeightWorld(x, z) : () => -Infinity;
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
