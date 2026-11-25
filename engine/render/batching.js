import { m4, v3, quat, DEG } from '../core/math.js';
import { warn } from '../core/validate.js';

export const CELL = 24;

export const batching = {
  initBatching() {
    this.origin = [0, 0, 0];
    this.blocks = new Map();
    this.freeRanges = [];
    this.staticData = new Float32Array(16 * 64); this.staticCount = 0; this.staticGroups = []; this.staticSlots = new Map(); this.staticModels = [];
    this.dirtyRanges = []; this.layoutVersion = 0; this.regionBudgetMs = 3;
    this.releaseQueue = [];
  },
  rebuildStatic(world) {
    const region = world.stores.get('region'), models = [], sets = [];
    for (const [id, t, m] of world.query('transform', 'model')) if (m.static !== false && m.asset?.parts && !region?.has(id)) models.push([id, t, m]);
    for (const [id, inst] of world.query('instances')) if (inst.asset?.parts && !region?.has(id)) sets.push(inst);
    this.setBlock(null, models, sets);
    this.staticVersion = world.renderVersion;
    this.rebuildPending = false;
    this.stats.rebuilds = (this.stats.rebuilds || 0) + 1;
  },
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
  setBlock(key, models, sets, relist = true) {
    const old = this.blocks.get(key);
    if (old) this.freeBlock(old);
    if (!models.length && !sets.length) { this.blocks.delete(key); if (relist) this.relist(); return; }
    const groups = new Map(), O = this.origin;
    const add = (asset, matrix, scaleMax, t, cs = CELL) => {
      const imp = asset.impostor;
      for (const part of imp ? [...asset.parts, imp.part] : asset.parts) {
        const gk = part.mesh.id + ':' + part.material.id;
        if (!groups.has(gk)) groups.set(gk, { mesh: part.mesh, material: part.material, cells: new Map(), ...(imp ? { imp, impPart: part === imp.part } : {}) });
        const g = groups.get(gk);
        const pos = m4.point(matrix, part.mesh.bounds.center);
        const r = part.mesh.bounds.radius * scaleMax;
        const ck = (cs === CELL ? '' : cs + ':') + Math.floor((pos[0] + O[0]) / cs) + ',' + Math.floor((pos[2] + O[2]) / cs);
        if (!g.cells.has(ck)) g.cells.set(ck, { cs, mats: [], refs: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], scale: 0 });
        const c = g.cells.get(ck);
        c.mats.push(matrix); c.refs.push(t); c.scale = Math.max(c.scale, scaleMax);
        for (let k = 0; k < 3; k++) { c.min[k] = Math.min(c.min[k], pos[k] - r); c.max[k] = Math.max(c.max[k], pos[k] + r); }
      }
    };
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
          if (g.imp && !g.impPart) data[slot * 16 + 7] = g.imp.encoded;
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
  freeBlock(b) {
    for (const t of b.refs) {
      const r = this.staticSlots.get(t); if (!r) continue;
      const keep = r.filter((x) => x.entry.block !== b.key);
      if (keep.length) this.staticSlots.set(t, keep); else this.staticSlots.delete(t);
    }
    if (!b.count) return;
    this.staticData.fill(0, b.first * 16, (b.first + b.count) * 16);
    this.markSlots(b.first, b.first + b.count);
    const fr = this.freeRanges;
    fr.push([b.first, b.count]); fr.sort((a, c) => a[0] - c[0]);
    for (let i = fr.length - 2; i >= 0; i--) if (fr[i][0] + fr[i][1] === fr[i + 1][0]) { fr[i][1] += fr[i + 1][1]; fr.splice(i + 1, 1); }
    const last = fr[fr.length - 1];
    if (last && last[0] + last[1] === this.staticCount) { this.staticCount = last[0]; fr.pop(); }
  },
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
  ensureSlotBuffer(n) {
    if (this.slotBuffer && this.slotCapacity >= n) return this.slotBuffer;
    this.slotBuffer?.destroy();
    this.slotCapacity = Math.max(64, n);
    const ids = new Uint32Array(this.slotCapacity);
    for (let i = 0; i < ids.length; i++) ids[i] = i;
    this.slotBuffer = this.gpu.buffer(ids, GPUBufferUsage.VERTEX, 'instance slots');
    return this.slotBuffer;
  },
  markSlots(a, b) { if (b > a) this.dirtyRanges.push([a, b]); },
  relist() {
    const list = [], models = [];
    for (const b of this.blocks.values()) { for (const g of b.groups) list.push(g); for (const m of b.models) models.push(m); }
    list.sort((a, b) => (a.material.kind + a.material.doubleSided + a.material.alpha).localeCompare(b.material.kind + b.material.doubleSided + b.material.alpha) || a.material.id - b.material.id || a.mesh.id - b.mesh.id);
    this.staticGroups = list; this.staticModels = models; this.watchAt = 0;
    this.layoutVersion++;
  },
  updateStatic(t) {
    const refs = this.staticSlots?.get(t);
    if (!refs || this.staticVersion < 0) return false;
    const m = t.removed ? ZERO_MATRIX : matrixOf(t, this.origin), sc = maxScale(t.scale), p = t.position || ZERO3;
    for (const { slot, entry } of refs) {
      this.staticData.set(m, slot * 16);
      if (entry.imp && !entry.impPart && !t.removed) this.staticData[slot * 16 + 7] = entry.imp.encoded;
      const b = this.blocks.get(entry.block);
      if (b) { const k = (slot - b.first) * 3; b.trans[k] = p[0]; b.trans[k + 1] = p[1]; b.trans[k + 2] = p[2]; }
      if (!t.removed) {
        const bb = entry.mesh.bounds, q = m4.point(m, bb.center), r = bb.radius * sc;
        entry.scale = Math.max(entry.scale, sc);
        for (let k = 0; k < 3; k++) { entry.min[k] = Math.min(entry.min[k], q[k] - r); entry.max[k] = Math.max(entry.max[k], q[k] + r); }
        entry.center = entry.min.map((v, k) => (v + entry.max[k]) / 2); entry.radius = v3.dist(entry.min, entry.max) / 2;
        this.staticBoundsVersion = (this.staticBoundsVersion || 0) + 1;
        const lim = (entry.cs || CELL) * 4;
        if (entry.max[0] - entry.min[0] > lim || entry.max[2] - entry.min[2] > lim) {
          if (entry.block === null) this.rebuildPending = true; else this.world?.renderDirty.add(entry.block);
        }
      }
      this.markSlots(slot, slot + 1);
    }
    return true;
  },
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
  setOrigin(O) {
    const d = [O[0] - this.origin[0], O[1] - this.origin[1], O[2] - this.origin[2]];
    if (!d[0] && !d[1] && !d[2]) return;
    const t0 = performance.now();
    this.origin = [O[0], O[1], O[2]];
    const data = this.staticData;
    for (const b of this.blocks.values()) {
      for (let i = 0; i < b.count; i++) {
        const s = (b.first + i) * 16; if (data[s + 15] === 0) continue;
        data[s + 12] = b.trans[i * 3] - O[0]; data[s + 13] = b.trans[i * 3 + 1] - O[1]; data[s + 14] = b.trans[i * 3 + 2] - O[2];
      }
      for (const g of b.groups) for (const v of [g.center, g.min, g.max]) { v[0] -= d[0]; v[1] -= d[1]; v[2] -= d[2]; }
    }
    this.staticDirty = true;
    this.staticBoundsVersion = (this.staticBoundsVersion || 0) + 1;
    for (const r of this.dyn?.recs.values() || []) for (const m of [r.cur, r.prev]) { m[12] -= d[0]; m[13] -= d[1]; m[14] -= d[2]; }
    const s = this.screen;
    if (s?.viewProjNJ) { s.viewProjNJ = m4.mul(s.viewProjNJ, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0], d[1], d[2], 1])); s.camPos = s.camPos.map((v, k) => v - d[k]); }
    this.cascadeCache = null;
    this.probesDirty = true;
    this.stats.rebases = (this.stats.rebases || 0) + 1;
    this.stats.rebaseMs = performance.now() - t0;
  },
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
        keep.push({ ...r, warned: true, frame: frame + 120 });
      }
    }
    this.releaseQueue = keep;
  },
  inUse(world) {
    const used = new Set(), addParts = (asset) => { for (const p of asset?.parts || []) { used.add(p.mesh); used.add(p.material); } };
    for (const b of this.blocks.values()) for (const g of b.groups) { used.add(g.mesh); used.add(g.material); }
    if (this.mlVersion === this.layoutVersion) for (const b of this.mlBatches || []) used.add(b.material);
    for (const [, , m] of world.query('transform', 'model')) if (m.static === false) addParts(m.asset);
    for (const key of world.renderDirty) for (const id of world.regions.get(key) || []) { addParts(world.get(id, 'model')?.asset); addParts(world.get(id, 'instances')?.asset); }
    return used;
  },
  uploadInstances(world) {
    const D = this.dyn || (this.dyn = { t: [], m: [], sk: [], items: [], groups: [], recs: new Map(), data: new Float32Array(16 * 64), prev: new Float32Array(16 * 64), frame: 0 });
    const skel = world.stores.get('skeleton'), models = world.stores.get('model'), transforms = world.stores.get('transform');
    let n = 0, dynCount = 0;
    if (models && transforms) models.forEach((m, id) => {
      if (m.static !== false || !m.asset?.parts) return;
      const t = transforms.get(id); if (!t) return;
      D.t[n] = t; D.m[n] = m; D.sk[n] = skel?.get(id); n++; dynCount += m.asset.parts.length;
    });
    const need = this.staticCount + dynCount;
    if (!this.instanceBuffer || need > this.instanceCapacity || this.staticDirty) {
      if (need > this.instanceCapacity || !this.instanceBuffer) {
        this.instanceCapacity = Math.max(64, Math.ceil(need * 1.5));
        this.instanceBuffer?.destroy();
        this.instanceBuffer = this.device.createBuffer({ size: this.instanceCapacity * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'instances' });
        this.ensureSlotBuffer(this.instanceCapacity);
        this.frameBindGroups = null;
      }
      if (this.staticCount) this.gpu.write(this.instanceBuffer, this.staticData.subarray(0, this.staticCount * 16));
      this.staticDirty = false; this.dirtyRanges.length = 0; this.instanceVersion = (this.instanceVersion || 0) + 1;
    } else if (this.dirtyRanges.length) {
      const rs = this.dirtyRanges.sort((x, y) => x[0] - y[0]);
      let w = 0;
      for (const r of rs) { const l = w ? rs[w - 1] : null; if (l && r[0] <= l[1] + 64) l[1] = Math.max(l[1], r[1]); else rs[w++] = r; }
      for (let i = 0; i < w; i++) { const a = rs[i][0], b = Math.min(rs[i][1], this.staticCount); if (b > a) this.gpu.write(this.instanceBuffer, this.staticData.subarray(a * 16, b * 16), a * 64); }
      this.dirtyRanges.length = 0; this.instanceVersion = (this.instanceVersion || 0) + 1;
    }
    const groups = D.groups; groups.length = 0;
    this.dynamicGroups = groups;
    D.frame++;
    const moved = this.movedRegions || (this.movedRegions = []);
    moved.length = 0;
    if (!dynCount) { if (D.lastK) { D.lastK = 0; this.instanceVersion = (this.instanceVersion || 0) + 1; } return; }
    if (D.data.length < dynCount * 16) { D.data = new Float32Array(Math.ceil(dynCount * 1.5) * 16); D.prev = new Float32Array(D.data.length); }
    const O = this.origin, items = D.items, vel = this.screen?.velocity;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const t = D.t[i], m = D.m[i], sk = D.sk[i];
      let rec = D.recs.get(t);
      if (!rec) { rec = { cur: new Float32Array(16), prev: new Float32Array(16), frame: -2, center: [0, 0, 0] }; D.recs.set(t, rec); }
      const fresh = rec.frame !== D.frame - 1;
      if (!fresh) rec.prev.set(rec.cur);
      const mm = matrixOf(t, O, rec.cur);
      if (fresh) rec.prev.set(mm);
      rec.frame = D.frame;
      const sc = maxScale(t.scale), skinned = !!(sk && sk.base >= 0);
      if (skinned) pointInto(mm, sk.bounds.center, rec.center);
      for (const part of m.asset.parts) {
        const it = items[k] || (items[k] = { center: [0, 0, 0] });
        const skin = skinned && !!part.skinned;
        it.rec = rec; it.part = part; it.skin = skin; it.scale = sc; it.base = skin ? sk.base : 0;
        if (skin) { it.center[0] = rec.center[0]; it.center[1] = rec.center[1]; it.center[2] = rec.center[2]; it.radius = sk.bounds.radius * sc; }
        else { pointInto(mm, part.mesh.bounds.center, it.center); it.radius = part.mesh.bounds.radius * sc; }
        k++;
      }
    }
    if (items.length > k) items.length = k;
    items.sort(byMeshMaterial);
    const data = D.data, prev = D.prev;
    if (!D.last || D.last.length < data.length) D.last = new Float32Array(data.length);
    const last = D.last;
    let same = D.lastK === k;
    for (let i = 0; i < k; i++) {
      const it = items[i];
      data.set(it.rec.cur, i * 16);
      if (it.skin) data[i * 16 + 3] = it.base;
      let diff = !same || it.skin;
      for (let j = i * 16, e = j + 16; !diff && j < e; j++) if (data[j] !== last[j]) diff = true;
      if (diff && moved.length < 64) moved.push({ c: it.center, r: it.radius });
      if (vel) { prev.set(it.rec.prev, i * 16); if (it.skin) prev[i * 16 + 3] = it.base; }
      const g = D.groups[i] || {};
      g.mesh = it.part.mesh; g.material = it.part.material; g.first = this.staticCount + i; g.count = 1; g.center = it.center; g.radius = it.radius; g.skin = it.skin; g.base = it.base; g.scale = it.scale;
      groups[i] = g;
    }
    if (moved.length || !same) { this.instanceVersion = (this.instanceVersion || 0) + 1; last.set(data.subarray(0, k * 16)); D.lastK = k; }
    this.gpu.write(this.instanceBuffer, data.subarray(0, k * 16), this.staticCount * 64);
    if (vel) {
      if (!this.prevInstanceBuffer || this.prevInstanceBuffer.size < k * 64) {
        this.prevInstanceBuffer?.destroy();
        this.prevInstanceBuffer = this.device.createBuffer({ size: Math.max(256, Math.ceil(k * 1.5) * 64), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'previous instances' });
        this.frameBindGroups = null;
      }
      this.gpu.write(this.prevInstanceBuffer, prev.subarray(0, k * 16));
    }
    if (D.recs.size > n * 2 + 64) for (const [t, r] of D.recs) if (r.frame !== D.frame) D.recs.delete(t);
  },
};

const byMeshMaterial = (a, b) => a.part.mesh.id - b.part.mesh.id || a.part.material.id - b.part.material.id;
function pointInto(m, p, out) {
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15] || 1;
  out[0] = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w; out[1] = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w; out[2] = (m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]) / w;
  return out;
}

export function matrixOf(t, origin, out) {
  const r = t.rotation ? (t.rotation.length === 4 ? t.rotation : eulerInto(t.rotation, out ? SQ : [0, 0, 0, 1])) : undefined;
  const p = t.position || ZERO3;
  let pos = p;
  if (origin && (origin[0] || origin[1] || origin[2])) { pos = out ? SP : [0, 0, 0]; pos[0] = p[0] - origin[0]; pos[1] = p[1] - origin[1]; pos[2] = p[2] - origin[2]; }
  return m4.trs(pos, r, t.scale ?? 1, out);
}
const SP = [0, 0, 0], SQ = [0, 0, 0, 1];
function eulerInto(e, q) {
  const hx = e[0] * DEG / 2, hy = e[1] * DEG / 2, hz = e[2] * DEG / 2;
  const sx = Math.sin(hx), cx = Math.cos(hx), sy = Math.sin(hy), cy = Math.cos(hy), sz = Math.sin(hz), cz = Math.cos(hz);
  const ax = cy * sx, ay = sy * cx, az = -sy * sx, aw = cy * cx;
  q[0] = ax * cz + ay * sz; q[1] = ay * cz - ax * sz; q[2] = aw * sz + az * cz; q[3] = aw * cz - az * sz;
  return q;
}
const ZERO3 = [0, 0, 0];
const ZERO_MATRIX = new Float32Array(16);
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
