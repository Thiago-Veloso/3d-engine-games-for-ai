// Renderer batching: static models and instance sets grouped by (mesh, material) and 24 m world cells into one instance
// storage buffer, in-place updates of single copies, promotion of moving static models, and the per-frame dynamic models.
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { m4, v3, quat, DEG } from '../core/math.js';

export const CELL = 24;

export const batching = {
  /** Rebuilds static instance batches when what is batched changed (world.renderVersion). */
  rebuildStatic(world) {
    const groups = new Map();
    const add = (asset, matrix, scaleMax, t) => {
      for (const part of asset.parts) {
        const key = part.mesh.id + ':' + part.material.id;
        if (!groups.has(key)) groups.set(key, { mesh: part.mesh, material: part.material, cells: new Map() });
        const g = groups.get(key);
        const pos = m4.point(matrix, part.mesh.bounds.center);
        const r = part.mesh.bounds.radius * scaleMax;
        const ck = Math.floor(pos[0] / CELL) + ',' + Math.floor(pos[2] / CELL);
        if (!g.cells.has(ck)) g.cells.set(ck, { mats: [], refs: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], scale: 0 });
        const c = g.cells.get(ck);
        c.mats.push(matrix); c.refs.push(t); c.scale = Math.max(c.scale, scaleMax);
        for (let k = 0; k < 3; k++) { c.min[k] = Math.min(c.min[k], pos[k] - r); c.max[k] = Math.max(c.max[k], pos[k] + r); }
      }
    };
    // static models are watched for transform changes (a static model that moves is promoted to dynamic, see watchStatic)
    const models = [];
    for (const [id, t, m] of world.query('transform', 'model')) if (m.static !== false && m.asset?.parts) { add(m.asset, matrixOf(t), maxScale(t.scale), t); models.push({ id, t, m, snap: trsSnap(t) }); }
    for (const [, inst] of world.query('instances')) {
      if (!inst.asset?.parts) continue;
      for (const t of inst.list) if (!t.removed) add(inst.asset, matrixOf(t), maxScale(t.scale), t);
    }
    const list = [];
    let total = 0;
    for (const g of groups.values()) for (const c of g.cells.values()) total += c.mats.length;
    const data = new Float32Array(Math.max(1, total) * 16);
    const slots = new Map(); // transform (model transform or instance copy) -> [{ slot, entry }]: in-place updates
    let off = 0;
    for (const g of groups.values()) {
      for (const [ck, c] of g.cells) {
        const center = [(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, (c.min[2] + c.max[2]) / 2];
        const entry = { mesh: g.mesh, material: g.material, first: off, count: c.mats.length, center, radius: v3.dist(c.min, c.max) / 2, min: c.min, max: c.max, cell: ck, scale: c.scale };
        c.mats.forEach((mm, i) => {
          data.set(mm, (off + i) * 16);
          const t = c.refs[i]; if (!slots.has(t)) slots.set(t, []); slots.get(t).push({ slot: off + i, entry });
        });
        list.push(entry);
        off += c.mats.length;
      }
    }
    list.sort((a, b) => (a.material.kind + a.material.doubleSided + a.material.alpha).localeCompare(b.material.kind + b.material.doubleSided + b.material.alpha) || a.material.id - b.material.id || a.mesh.id - b.mesh.id);
    this.staticGroups = list;
    this.staticData = data;
    this.staticCount = total;
    this.staticSlots = slots;
    this.staticModels = models; this.watchAt = 0;
    this.staticVersion = world.renderVersion;
    this.rebuildPending = false; this.dirtyRange = null;
    this.stats.rebuilds = (this.stats.rebuilds || 0) + 1;
  },
  /**
   * Writes one batched copy in place (instance copy or static model transform), without rebuilding the batches:
   * its matrix (zero while `removed`, so it draws nothing) and the bounds of its cells. Returns false when the
   * transform is not in the current batches (the caller then asks for a rebuild).
   */
  updateStatic(t) {
    const refs = this.staticSlots?.get(t);
    if (!refs || this.staticVersion < 0) return false;
    const m = t.removed ? ZERO_MATRIX : matrixOf(t), sc = maxScale(t.scale);
    for (const { slot, entry } of refs) {
      this.staticData.set(m, slot * 16);
      if (!t.removed) {
        const b = entry.mesh.bounds, p = m4.point(m, b.center), r = b.radius * sc;
        entry.scale = Math.max(entry.scale, sc);
        for (let k = 0; k < 3; k++) { entry.min[k] = Math.min(entry.min[k], p[k] - r); entry.max[k] = Math.max(entry.max[k], p[k] + r); }
        entry.center = entry.min.map((v, k) => (v + entry.max[k]) / 2); entry.radius = v3.dist(entry.min, entry.max) / 2;
        // a copy moved far from its cell: regroup on the next frame so culling stays tight
        if (entry.max[0] - entry.min[0] > CELL * 4 || entry.max[2] - entry.min[2] > CELL * 4) this.rebuildPending = true;
      }
      const d = this.dirtyRange || (this.dirtyRange = [slot, slot + 1]);
      d[0] = Math.min(d[0], slot); d[1] = Math.max(d[1], slot + 1);
    }
    return true;
  },
  /**
   * Static models are batched once; one whose transform changes anyway (a system or game code moving it) is promoted
   * to dynamic with a one-time warning. Checks a bounded slice per frame, so large scenes pay a fixed small cost.
   */
  watchStatic(world) {
    const list = this.staticModels; if (!list?.length) return;
    const n = Math.min(list.length, 256);
    for (let k = 0; k < n; k++) {
      const e = list[this.watchAt = (this.watchAt + 1) % list.length];
      if (e.m.static === false || trsSame(e.t, e.snap)) continue;
      e.m.static = false;
      if (!this.warned?.has(e.id)) {
        (this.warned = this.warned || new Set()).add(e.id);
        console.warn(`[motor] entity ${e.id} (${world.get(e.id, 'name') || 'model'}) is static but its transform changed: it is now dynamic. Place things that move with static: false.`);
      }
      world.renderVersion++;
    }
  },
  /**
   * Uploads the static batches (whole, or only the dirty slot range) and this frame's dynamic models after them. Dynamic
   * copies are ordered by part (mesh, material), so copies of one part sit next to each other and draw as one instanced
   * call when they are visible together (crowds of one character). Skinned parts carry their palette start in m[0].w.
   */
  uploadInstances(world) {
    const dyn = [], skel = world.stores.get('skeleton');
    for (const [id, t, m] of world.query('transform', 'model')) if (m.static === false && m.asset?.parts) dyn.push([t, m, skel?.get(id)]);
    let dynCount = 0; for (const [, m] of dyn) dynCount += m.asset.parts.length;
    const need = this.staticCount + dynCount;
    if (!this.instanceBuffer || need > this.instanceCapacity || this.staticDirty) {
      if (need > this.instanceCapacity || !this.instanceBuffer) {
        this.instanceCapacity = Math.max(64, Math.ceil(need * 1.5));
        this.instanceBuffer?.destroy();
        this.instanceBuffer = this.device.createBuffer({ size: this.instanceCapacity * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'instances' });
        this.frameBindGroups = null;
      }
      this.gpu.write(this.instanceBuffer, this.staticData.subarray(0, this.staticCount * 16));
      this.staticDirty = false; this.dirtyRange = null;
    } else if (this.dirtyRange) { // in-place copy updates: only the changed slots
      const [a, b] = this.dirtyRange;
      this.gpu.write(this.instanceBuffer, this.staticData.subarray(a * 16, b * 16), a * 64);
      this.dirtyRange = null;
    }
    this.dynamicGroups = [];
    if (dynCount) {
      const data = new Float32Array(dynCount * 16), items = [];
      for (const [t, m, sk] of dyn) {
        const mm = matrixOf(t), sc = maxScale(t.scale);
        // skinned: bounds follow the pose (joints + skin reach); the palette start rides in m[0].w
        const sb = sk && sk.base >= 0 ? { center: m4.point(mm, sk.bounds.center), radius: sk.bounds.radius * sc } : null;
        for (const part of m.asset.parts) {
          const skin = !!(sb && part.skinned);
          items.push({ t, mm, part, skin, scale: sc, base: skin ? sk.base : 0, center: skin ? sb.center : m4.point(mm, part.mesh.bounds.center), radius: skin ? sb.radius : part.mesh.bounds.radius * sc });
        }
      }
      items.sort((a, b) => a.part.mesh.id - b.part.mesh.id || a.part.material.id - b.part.material.id);
      // motion vectors (TAA): last frame's matrix of each dynamic copy, in the same slot order (prevInstanceBuffer)
      const vel = this.screen?.velocity, prev = vel ? new Float32Array(dynCount * 16) : null, seen = vel ? new Map() : null;
      items.forEach((it, i) => {
        data.set(it.mm, i * 16);
        if (it.skin) data[i * 16 + 3] = it.base;
        if (vel) { const pm = this.prevMats?.get(it.t) || it.mm; prev.set(pm, i * 16); if (it.skin) prev[i * 16 + 3] = it.base; seen.set(it.t, it.mm); }
        this.dynamicGroups.push({ mesh: it.part.mesh, material: it.part.material, first: this.staticCount + i, count: 1, center: it.center, radius: it.radius, skin: it.skin, scale: it.scale });
      });
      this.gpu.write(this.instanceBuffer, data, this.staticCount * 64);
      if (vel) {
        if (!this.prevInstanceBuffer || this.prevInstanceBuffer.size < prev.byteLength) {
          this.prevInstanceBuffer?.destroy();
          this.prevInstanceBuffer = this.device.createBuffer({ size: Math.max(256, Math.ceil(prev.byteLength * 1.5 / 64) * 64), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'previous instances' });
          this.frameBindGroups = null;
        }
        this.gpu.write(this.prevInstanceBuffer, prev);
        this.prevMats = seen;
      }
    }
  },
};

export function matrixOf(t) {
  const r = t.rotation ? (t.rotation.length === 4 ? t.rotation : quat.euler(t.rotation[0] * DEG, t.rotation[1] * DEG, t.rotation[2] * DEG)) : undefined;
  return m4.trs(t.position || [0, 0, 0], r, t.scale ?? 1);
}
const ZERO_MATRIX = new Float32Array(16);
/** Raw transform values (position, rotation, scale) to notice a change without building matrices. */
function trsSnap(t) { return [...(t.position || [0, 0, 0]), ...(t.rotation || [0, 0, 0]), ...(typeof t.scale === 'number' || t.scale === undefined ? [t.scale ?? 1] : t.scale)]; }
function trsSame(t, snap) {
  const p = t.position || [0, 0, 0], r = t.rotation || [0, 0, 0], s = t.scale ?? 1, sl = typeof s === 'number' ? 1 : s.length;
  if (snap.length !== p.length + r.length + sl) return false;
  let i = 0;
  for (const v of p) if (v !== snap[i++]) return false;
  for (const v of r) if (v !== snap[i++]) return false;
  if (typeof s === 'number') return s === snap[i];
  for (const v of s) if (v !== snap[i++]) return false;
  return true;
}
function maxScale(s) { return s === undefined ? 1 : typeof s === 'number' ? Math.abs(s) : Math.max(...s.map(Math.abs)); }
