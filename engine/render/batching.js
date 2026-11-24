// Renderer batching: static models and instance sets grouped by (mesh, material) and 24 m world cells into one instance
// storage buffer, in-place updates of single copies, promotion of moving static models, and the per-frame dynamic models.
// Static content lives in blocks of that buffer: one for the base world, one per region (a streamed cell: entities with a
// `region` component), so loading or unloading a region rebuilds only its own block. Matrices are stored relative to the
// render origin (renderer.origin: floating origin for large worlds), from double-precision positions kept per block.
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { m4, v3, quat, DEG } from '../core/math.js';
import { warn } from '../core/validate.js';

export const CELL = 24;

export const batching = {
  initBatching() {
    this.origin = [0, 0, 0]; // render origin (floating origin): GPU positions are world minus this, kept in doubles on the CPU
    this.blocks = new Map(); // null (the base world) or region key -> { key, first, count, groups, refs, models, trans }
    this.freeRanges = []; // [first, count] holes in the static area, sorted by first
    this.staticData = new Float32Array(16 * 64); this.staticCount = 0; this.staticGroups = []; this.staticSlots = new Map(); this.staticModels = [];
    this.dirtyRanges = []; this.layoutVersion = 0; this.regionBudgetMs = 3;
    this.releaseQueue = []; // GPU meshes released by regions that unloaded: destroyed once no batch refers to them
  },
  /** Rebuilds the base world's static batches when what is batched changed (world.renderVersion). */
  rebuildStatic(world) {
    const region = world.stores.get('region'), models = [], sets = [];
    for (const [id, t, m] of world.query('transform', 'model')) if (m.static !== false && m.asset?.parts && !region?.has(id)) models.push([id, t, m]);
    for (const [id, inst] of world.query('instances')) if (inst.asset?.parts && !region?.has(id)) sets.push(inst);
    this.setBlock(null, models, sets);
    this.staticVersion = world.renderVersion;
    this.rebuildPending = false;
    this.stats.rebuilds = (this.stats.rebuilds || 0) + 1;
  },
  /** Rebuilds the blocks of regions whose content changed, within a time budget per frame (the rest wait a frame). */
  rebuildRegions(world) {
    const dirty = world.renderDirty; if (!dirty.size) return;
    const t0 = performance.now();
    for (const key of [...dirty]) {
      dirty.delete(key);
      const ids = world.regions.get(key), models = [], sets = [];
      if (ids) for (const id of ids) {
        const t = world.get(id, 'transform'), m = world.get(id, 'model'), inst = world.get(id, 'instances');
        if (t && m && m.static !== false && m.asset?.parts) models.push([id, t, m]);
        if (inst?.asset?.parts) sets.push(inst);
      }
      this.setBlock(key, models, sets, false);
      this.stats.regionBuilds = (this.stats.regionBuilds || 0) + 1;
      if (performance.now() - t0 > this.regionBudgetMs) break;
    }
    this.relist();
    this.stats.regionMs = performance.now() - t0;
  },
  /** Groups one block's copies by (mesh, material) and 24 m cells, places them in the static area and lists them. */
  setBlock(key, models, sets, relist = true) {
    const old = this.blocks.get(key);
    if (old) this.freeBlock(old);
    if (!models.length && !sets.length) { this.blocks.delete(key); if (relist) this.relist(); return; }
    const groups = new Map(), O = this.origin;
    const add = (asset, matrix, scaleMax, t, cs = CELL) => {
      // an asset with an impostor (impostors.js) adds its quad as one more part; every part's group knows the impostor
      const imp = asset.impostor;
      for (const part of imp ? [...asset.parts, imp.part] : asset.parts) {
        const gk = part.mesh.id + ':' + part.material.id;
        if (!groups.has(gk)) groups.set(gk, { mesh: part.mesh, material: part.material, cells: new Map(), ...(imp ? { imp, impPart: part === imp.part } : {}) });
        const g = groups.get(gk);
        const pos = m4.point(matrix, part.mesh.bounds.center);
        const r = part.mesh.bounds.radius * scaleMax;
        // cells follow world coordinates (not the render origin), so the grouping does not change when the origin moves
        const ck = (cs === CELL ? '' : cs + ':') + Math.floor((pos[0] + O[0]) / cs) + ',' + Math.floor((pos[2] + O[2]) / cs);
        if (!g.cells.has(ck)) g.cells.set(ck, { cs, mats: [], refs: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], scale: 0 });
        const c = g.cells.get(ck);
        c.mats.push(matrix); c.refs.push(t); c.scale = Math.max(c.scale, scaleMax);
        for (let k = 0; k < 3; k++) { c.min[k] = Math.min(c.min[k], pos[k] - r); c.max[k] = Math.max(c.max[k], pos[k] + r); }
      }
    };
    // static models are watched for transform changes (a static model that moves is promoted to dynamic, see watchStatic)
    const watch = [];
    for (const [id, t, m] of models) { add(m.asset, matrixOf(t, O), maxScale(t.scale), t); watch.push({ id, t, m, snap: trsSnap(t) }); }
    for (const inst of sets) for (const t of inst.list) if (!t.removed) add(inst.asset, matrixOf(t, O), maxScale(t.scale), t, inst.cell || CELL);
    let total = 0;
    for (const g of groups.values()) for (const c of g.cells.values()) total += c.mats.length;
    const first = this.allocSlots(total), data = this.staticData, trans = new Float64Array(total * 3), list = [], refs = new Set();
    let off = first;
    for (const g of groups.values()) {
      for (const [ck, c] of g.cells) {
        const center = [(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, (c.min[2] + c.max[2]) / 2];
        const entry = { mesh: g.mesh, material: g.material, first: off, count: c.mats.length, center, radius: v3.dist(c.min, c.max) / 2, min: c.min, max: c.max, cell: ck, scale: c.scale, block: key, ...(c.cs !== CELL ? { cs: c.cs } : {}), ...(g.imp ? { imp: g.imp, impPart: g.impPart } : {}) };
        c.mats.forEach((mm, i) => {
          const slot = off + i, t = c.refs[i], p = t.position || ZERO3, k = (slot - first) * 3;
          data.set(mm, slot * 16);
          if (g.imp && !g.impPart) data[slot * 16 + 7] = g.imp.encoded; // m[1].w: the impostor's distance and fade (mesh shader)
          trans[k] = p[0]; trans[k + 1] = p[1]; trans[k + 2] = p[2];
          if (!this.staticSlots.has(t)) this.staticSlots.set(t, []);
          this.staticSlots.get(t).push({ slot, entry }); refs.add(t);
        });
        list.push(entry);
        off += c.mats.length;
      }
    }
    this.blocks.set(key, { key, first, count: total, groups: list, refs, models: watch, trans });
    this.markSlots(first, first + total);
    if (relist) this.relist();
  },
  /** Returns a block's slots to the free list and forgets its copies. */
  freeBlock(b) {
    for (const t of b.refs) {
      const r = this.staticSlots.get(t); if (!r) continue;
      const keep = r.filter((x) => x.entry.block !== b.key);
      if (keep.length) this.staticSlots.set(t, keep); else this.staticSlots.delete(t);
    }
    if (!b.count) return;
    this.staticData.fill(0, b.first * 16, (b.first + b.count) * 16); // nothing draws from a freed slot
    this.markSlots(b.first, b.first + b.count);
    const fr = this.freeRanges;
    fr.push([b.first, b.count]); fr.sort((a, c) => a[0] - c[0]);
    for (let i = fr.length - 2; i >= 0; i--) if (fr[i][0] + fr[i][1] === fr[i + 1][0]) { fr[i][1] += fr[i + 1][1]; fr.splice(i + 1, 1); }
    const last = fr[fr.length - 1];
    if (last && last[0] + last[1] === this.staticCount) { this.staticCount = last[0]; fr.pop(); }
  },
  /** First fit in the holes, else at the end of the static area (growing its CPU copy). */
  allocSlots(n) {
    if (!n) return this.staticCount;
    const fr = this.freeRanges;
    for (let i = 0; i < fr.length; i++) if (fr[i][1] >= n) {
      const at = fr[i][0]; fr[i][0] += n; fr[i][1] -= n; if (!fr[i][1]) fr.splice(i, 1);
      return at;
    }
    const at = this.staticCount;
    this.staticCount += n;
    if (this.staticCount * 16 > this.staticData.length) {
      const grown = new Float32Array(Math.ceil(this.staticCount * 1.5) * 16 + 1024);
      grown.set(this.staticData); this.staticData = grown;
    }
    return at;
  },
  markSlots(a, b) { if (b > a) this.dirtyRanges.push([a, b]); },
  /** The draw list of every block in draw order (by material class, material, mesh), the watch list, and a new layout version. */
  relist() {
    const list = [], models = [];
    for (const b of this.blocks.values()) { for (const g of b.groups) list.push(g); for (const m of b.models) models.push(m); }
    list.sort((a, b) => (a.material.kind + a.material.doubleSided + a.material.alpha).localeCompare(b.material.kind + b.material.doubleSided + b.material.alpha) || a.material.id - b.material.id || a.mesh.id - b.mesh.id);
    this.staticGroups = list; this.staticModels = models; this.watchAt = 0;
    this.layoutVersion++;
  },
  /**
   * Writes one batched copy in place (instance copy or static model transform), without rebuilding the batches:
   * its matrix (zero while `removed`, so it draws nothing) and the bounds of its cells. Returns false when the
   * transform is not in the current batches (the caller then asks for a rebuild).
   */
  updateStatic(t) {
    const refs = this.staticSlots?.get(t);
    if (!refs || this.staticVersion < 0) return false;
    const m = t.removed ? ZERO_MATRIX : matrixOf(t, this.origin), sc = maxScale(t.scale), p = t.position || ZERO3;
    for (const { slot, entry } of refs) {
      this.staticData.set(m, slot * 16);
      if (entry.imp && !entry.impPart && !t.removed) this.staticData[slot * 16 + 7] = entry.imp.encoded; // impostor fade (mesh shader)
      const b = this.blocks.get(entry.block);
      if (b) { const k = (slot - b.first) * 3; b.trans[k] = p[0]; b.trans[k + 1] = p[1]; b.trans[k + 2] = p[2]; }
      if (!t.removed) {
        const bb = entry.mesh.bounds, q = m4.point(m, bb.center), r = bb.radius * sc;
        entry.scale = Math.max(entry.scale, sc);
        for (let k = 0; k < 3; k++) { entry.min[k] = Math.min(entry.min[k], q[k] - r); entry.max[k] = Math.max(entry.max[k], q[k] + r); }
        entry.center = entry.min.map((v, k) => (v + entry.max[k]) / 2); entry.radius = v3.dist(entry.min, entry.max) / 2;
        // a copy moved far from its cell: regroup its block on the next frame so culling stays tight
        const lim = (entry.cs || CELL) * 4;
        if (entry.max[0] - entry.min[0] > lim || entry.max[2] - entry.min[2] > lim) {
          if (entry.block === null) this.rebuildPending = true; else this.world?.renderDirty.add(entry.block);
        }
      }
      this.markSlots(slot, slot + 1);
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
      world.touchRender(e.id);
    }
  },
  /**
   * Moves the render origin (floating origin): every static matrix is rewritten from its double-precision position, cell
   * bounds, last frame's matrices and view (motion vectors) and cached shadow cascades follow, so nothing jumps.
   */
  setOrigin(O) {
    const d = [O[0] - this.origin[0], O[1] - this.origin[1], O[2] - this.origin[2]];
    if (!d[0] && !d[1] && !d[2]) return;
    const t0 = performance.now();
    this.origin = [O[0], O[1], O[2]];
    const data = this.staticData;
    for (const b of this.blocks.values()) {
      for (let i = 0; i < b.count; i++) {
        const s = (b.first + i) * 16; if (data[s + 15] === 0) continue; // a removed copy stays zero
        data[s + 12] = b.trans[i * 3] - O[0]; data[s + 13] = b.trans[i * 3 + 1] - O[1]; data[s + 14] = b.trans[i * 3 + 2] - O[2];
      }
      for (const g of b.groups) for (const v of [g.center, g.min, g.max]) { v[0] -= d[0]; v[1] -= d[1]; v[2] -= d[2]; }
    }
    this.staticDirty = true;
    for (const m of this.prevMats?.values() || []) { m[12] -= d[0]; m[13] -= d[1]; m[14] -= d[2]; }
    const s = this.screen;
    if (s?.viewProjNJ) { s.viewProjNJ = m4.mul(s.viewProjNJ, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1])); s.camPos = s.camPos.map((v, k) => v - d[k]); }
    this.cascadeCache = null;
    this.probesDirty = true;
    this.stats.rebases = (this.stats.rebases || 0) + 1;
    this.stats.rebaseMs = performance.now() - t0;
  },
  /**
   * GPU meshes and materials of released assets: destroyed once the batches that drew them were rebuilt (their region is
   * not dirty) and nothing else draws them (a copy placed outside its cell, a dynamic copy): those wait, with one warning,
   * until it goes.
   */
  flushReleases(world) {
    if (!this.releaseQueue.length) return;
    const keep = [], ready = [], frame = this.frameNo || 0;
    for (const r of this.releaseQueue) ((r.region !== undefined && world.renderDirty.has(r.region)) || r.frame >= frame ? keep : ready).push(r);
    if (ready.length) {
      const used = this.inUse(world);
      for (const r of ready) {
        const x = r.mesh || r.material;
        if (!used.has(x)) { if (r.mesh) this.destroyMesh(x); else this.destroyMaterial(x); continue; }
        if (!r.warned) warn(r.mesh ? `a mesh released with its streamed cell (${x.label || x.id}) is still placed elsewhere (scene.add from a cell, or a dynamic copy): it stays until nothing draws it. Place cell content with ctx.add / ctx.instances.`
          : `material "${x.spec.name || x.id}" was released with its last asset but something still draws it: it stays until nothing does`);
        keep.push({ ...r, warned: true, frame: frame + 120 }); // look again in about two seconds
      }
    }
    this.releaseQueue = keep;
  },
  /** Every mesh and material some batch, dynamic copy or not yet rebuilt region still draws. */
  inUse(world) {
    const used = new Set(), addParts = (asset) => { for (const p of asset?.parts || []) { used.add(p.mesh); used.add(p.material); } };
    for (const b of this.blocks.values()) for (const g of b.groups) { used.add(g.mesh); used.add(g.material); }
    if (this.mlVersion === this.layoutVersion) for (const b of this.mlBatches || []) used.add(b.material); // stale meshlet batches are rebuilt before they draw
    for (const [, , m] of world.query('transform', 'model')) if (m.static === false) addParts(m.asset);
    for (const key of world.renderDirty) for (const id of world.regions.get(key) || []) { addParts(world.get(id, 'model')?.asset); addParts(world.get(id, 'instances')?.asset); }
    return used;
  },
  /**
   * Uploads the static batches (whole, or only the changed slot ranges) and this frame's dynamic models after them.
   * Dynamic copies are ordered by part (mesh, material), so copies of one part sit next to each other and draw as one
   * instanced call when they are visible together (crowds of one character). Skinned parts carry their palette start in m[0].w.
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
      if (this.staticCount) this.gpu.write(this.instanceBuffer, this.staticData.subarray(0, this.staticCount * 16));
      this.staticDirty = false; this.dirtyRanges = [];
    } else if (this.dirtyRanges.length) { // regions loaded or unloaded, in-place copy updates: only the changed slots
      const rs = this.dirtyRanges.sort((a, b) => a[0] - b[0]), merged = [];
      for (const r of rs) { const l = merged[merged.length - 1]; if (l && r[0] <= l[1] + 64) l[1] = Math.max(l[1], r[1]); else merged.push([r[0], r[1]]); }
      for (const [a, b0] of merged) { const b = Math.min(b0, this.staticCount); if (b > a) this.gpu.write(this.instanceBuffer, this.staticData.subarray(a * 16, b * 16), a * 64); }
      this.dirtyRanges = [];
    }
    this.dynamicGroups = [];
    if (dynCount) {
      const data = new Float32Array(dynCount * 16), items = [], O = this.origin;
      for (const [t, m, sk] of dyn) {
        const mm = matrixOf(t, O), sc = maxScale(t.scale);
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

/**
 * The model matrix of a transform { position, rotation (degrees or a quaternion), scale }. With `origin`, the translation
 * is relative to it, computed in doubles before it becomes float32 (the renderer's floating origin).
 */
export function matrixOf(t, origin, out) {
  const r = t.rotation ? (t.rotation.length === 4 ? t.rotation : quat.euler(t.rotation[0] * DEG, t.rotation[1] * DEG, t.rotation[2] * DEG)) : undefined;
  const p = t.position || ZERO3;
  return m4.trs(origin && (origin[0] || origin[1] || origin[2]) ? [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]] : p, r, t.scale ?? 1, out);
}
const ZERO3 = [0, 0, 0];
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
