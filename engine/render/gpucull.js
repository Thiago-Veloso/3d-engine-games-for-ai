import { GPU_CULL_WGSL, HZB_REDUCE_WGSL } from './shaders/gpucull.js';
import { sphereInFrustum } from '../core/math.js';

const BATCH_FLOATS = 32, MAX_LEVELS = 9, VIEW_FLOATS = 120, EXTRA_PLANES = 16, MIN_COPIES = 16, READ_EVERY = 30;

export const gpuCulling = {
  gpuCullActive() { return this.gpuCullEnabled !== false && !this.debug && this.lodForce == null && !this.skip.has('gpuCulling'); },

  gpuBatches() {
    if (this.gc && this.gc.version === this.layoutVersion) return this.gc;
    const byKey = new Map();
    for (const g of this.staticGroups || []) {
      g.gpu = false;
      const m = g.material;
      if (m.transparent) continue;
      const key = g.mesh.id + ':' + m.id;
      let b = byKey.get(key);
      if (!b) byKey.set(key, b = { mesh: g.mesh, material: m, groups: [], count: 0, imp: g.imp || null, impPart: !!g.impPart });
      b.groups.push(g); b.count += g.count;
    }
    const list = [];
    let items = 0, region = 0, levels = 0;
    for (const b of byKey.values()) {
      const lods = b.mesh.lods || [];
      if (b.count < MIN_COPIES || lods.length + 1 > MAX_LEVELS) continue;
      b.levels = [b.mesh, ...lods.map((l) => l.mesh)];
      b.lods = lods; b.ind = []; b.index = list.length; b.region = region; b.argsBase = levels; b.itemBase = items;
      region += b.count * b.levels.length; levels += b.levels.length; items += b.count;
      for (const g of b.groups) g.gpu = true;
      list.push(b);
    }
    const gc = { version: this.layoutVersion, list, items, region, levels, boundsVersion: -1 };
    this.gc = gc;
    if (!list.length) return gc;
    const R = this.gcRes || (this.gcRes = { gen: 0, views: [] });
    const grow = (name, Type, n) => (R[name]?.length >= n ? R[name] : (R[name] = new Type(Math.ceil(n * 1.5) + 8)));
    const it = grow('it', Uint32Array, items * 2), bu = grow('bu', Uint32Array, list.length * BATCH_FLOATS), tmpl = grow('tmpl', Uint32Array, levels * 5);
    const bf = R.bf?.buffer === bu.buffer ? R.bf : (R.bf = new Float32Array(bu.buffer));
    tmpl.fill(0, 0, levels * 5);
    for (const b of list) {
      let k = b.itemBase;
      for (const g of b.groups) for (let i = 0; i < g.count; i++, k++) { it[k * 2] = g.first + i; it[k * 2 + 1] = b.index; }
      const o = b.index * BATCH_FLOATS, bb = b.mesh.bounds;
      bf[o] = bb.center[0]; bf[o + 1] = bb.center[1]; bf[o + 2] = bb.center[2]; bf[o + 3] = bb.radius;
      for (let l = 1; l < 9; l++) { const lod = b.lods[l - 1]; bf[o + 3 + l] = lod?.error ?? -1; bf[o + 11 + l] = lod?.distance ?? 0; }
      bu[o + 20] = b.levels.length; bu[o + 21] = (b.imp ? 4 : 0) | (b.impPart ? 8 : 0); bu[o + 22] = b.region; bu[o + 23] = b.argsBase;
      bu[o + 24] = b.count; bu[o + 25] = 0; bu[o + 26] = 0; bu[o + 27] = 0;
      bf[o + 28] = b.material.maxDistance || 0; bf[o + 29] = b.imp?.distance || 0; bf[o + 30] = b.imp?.fade || 0; bf[o + 31] = bb.radius;
      for (let l = 0; l < b.levels.length; l++) tmpl[(b.argsBase + l) * 5] = b.levels[l].indexCount;
    }
    const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
    gc.itemBuf = this.gcBuffer('itemBuf', items * 8, S, 'culling items');
    gc.batchBuf = this.gcBuffer('batchBuf', list.length * BATCH_FLOATS * 4, S, 'culling batches');
    gc.template = this.gcBuffer('template', levels * 20, GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, 'culling args template');
    this.gpu.write(gc.itemBuf, it.subarray(0, items * 2));
    this.gpu.write(gc.batchBuf, bu.subarray(0, list.length * BATCH_FLOATS));
    this.gpu.write(gc.template, tmpl.subarray(0, levels * 5));
    return gc;
  },
  gcBuffer(name, bytes, usage, label) {
    const R = this.gcRes, cur = R[name];
    if (cur && cur.size >= bytes) return cur;
    cur?.destroy(); R.gen++;
    return (R[name] = this.device.createBuffer({ size: Math.max(16, Math.ceil((bytes * 1.5) / 16) * 16), usage, label }));
  },
  destroyGpuBatches() {
    const R = this.gcRes; if (!R) return;
    for (const k of ['itemBuf', 'batchBuf', 'template']) R[k]?.destroy();
    for (const v of R.views) for (const k of ['args', 'vis', 'rangeBuf', 'params', 'read']) v?.[k]?.destroy();
    this.gcRes = null; this.gc = null;
  },

  gpuBounds(gc) {
    if (gc.boundsVersion === (this.staticBoundsVersion || 0)) return;
    gc.boundsVersion = this.staticBoundsVersion || 0;
    const data = this.staticData;
    for (const b of gc.list) {
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      let smin = Infinity, smax = 0;
      for (const g of b.groups) {
        for (let k = 0; k < 3; k++) { if (g.min[k] < mn[k]) mn[k] = g.min[k]; if (g.max[k] > mx[k]) mx[k] = g.max[k]; }
        for (let i = 0; i < g.count; i++) {
          const s = (g.first + i) * 16;
          const sc = Math.sqrt(Math.max(data[s] ** 2 + data[s + 1] ** 2 + data[s + 2] ** 2, data[s + 4] ** 2 + data[s + 5] ** 2 + data[s + 6] ** 2, data[s + 8] ** 2 + data[s + 9] ** 2 + data[s + 10] ** 2));
          if (sc > 0) { if (sc < smin) smin = sc; if (sc > smax) smax = sc; }
        }
      }
      b.min = mn; b.max = mx; b.center = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
      b.radius = Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2;
      b.scaleMin = smin === Infinity ? 1 : smin; b.scaleMax = smax || 1;
    }
  },

  gpuLevel(b, near, scale, pxPerRad, lodBias) {
    if (near <= 0) return 0;
    const q = this.q, pxPerUnit = pxPerRad * scale / near, limit = lodBias / q.lodScale, r = b.mesh.bounds.radius;
    let level = 0;
    b.lods.forEach((l, i) => { if (l.error !== undefined ? l.error * pxPerUnit <= limit : near * lodBias > l.distance * r * q.lodScale) level = i + 1; });
    return level;
  },

  gpuView(index) {
    const gc = this.gc, R = this.gcRes, d = this.device;
    let v = R.views[index];
    if (v && (v.levelCap < gc.levels || v.regionCap < gc.region || v.batchCap < gc.list.length || (v.twoPhase && v.itemCap < gc.items))) { for (const k of ['args', 'vis', 'rangeBuf', 'params', 'read']) v[k].destroy(); v = null; }
    if (!v) {
      const levelCap = Math.ceil(gc.levels * 1.5) + 8, regionCap = Math.ceil(gc.region * 1.5) + 64, batchCap = Math.ceil(gc.list.length * 1.5) + 8, itemCap = Math.ceil(gc.items * 1.5) + 64, twoPhase = index === 0;
      v = R.views[index] = { index, levelCap, regionCap, batchCap, itemCap, twoPhase, counts: new Uint32Array(levelCap), params: this.gpu.uniform(VIEW_FLOATS * 4, 'culling view ' + index), p: new Float32Array(VIEW_FLOATS), frame: -1, gc: null };
      v.u = new Uint32Array(v.p.buffer);
      v.args = d.createBuffer({ size: levelCap * 20 * (twoPhase ? 2 : 1), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, label: 'culling args ' + index });
      v.vis = d.createBuffer({ size: (twoPhase ? regionCap * 2 + itemCap : regionCap) * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX, label: 'culling visible ' + index });
      v.rangeBuf = d.createBuffer({ size: batchCap * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'culling ranges ' + index });
      v.ranges = new Uint32Array(batchCap * 2);
      v.read = d.createBuffer({ size: levelCap * 20, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ, label: 'culling readback ' + index });
    }
    if (v.gc !== gc) { v.gc = gc; v.counts.fill(0); }
    return v;
  },

  gpuViewItems(index, { pass, planes, camPos, filter, distanceScale = 1, pxPerRad, lodBias, fogDist = 0 }, put) {
    const gc = this.gc;
    if (!gc?.list.length) return;
    this.gpuBounds(gc);
    const v = this.gpuView(index), skip = this.skip, q = this.q, R = v.ranges, shadow = pass === 'shadows';
    const mlMain = pass === 'main' && this.mlBatches?.length && this.meshletsActive();
    const tiny = skip.has('tiny') ? 0 : q.tinyPx * lodBias;
    const hz = pass === 'main' && v.twoPhase ? this.hzbMode() : 0;
    v.hz = hz;
    for (const b of gc.list) {
      const m = b.material;
      let lo = 1, hi = 0;
      const off = (filter && !filter(m)) || (shadow && b.impPart) || (mlMain && b.groups[0].meshlet)
        || (skip.size && (((skip.has('alphaTest') || skip.has('foliage')) && m.alpha) || ((skip.has('maxDistance') || skip.has('grass')) && m.maxDistance) || (skip.has('terrain') && m.kind === 'terrain') || (skip.has('opaque') && !m.alpha && m.kind !== 'terrain')));
      if (!off && sphereInFrustum(planes, b.center, b.radius)) {
        let dn = 0, df = 0;
        for (let k = 0; k < 3; k++) {
          const c = camPos[k], a = b.min[k], z = b.max[k], e = c < a ? a - c : c > z ? c - z : 0, f = Math.max(Math.abs(c - a), Math.abs(c - z));
          dn += e * e; df += f * f;
        }
        const dNear = Math.sqrt(dn), near = this.lodNear(dNear), far = this.lodNear(Math.sqrt(df)), rMax = b.mesh.bounds.radius * b.scaleMax;
        let draw = !(m.maxDistance && dNear > m.maxDistance * distanceScale) && !(fogDist && dNear > fogDist);
        if (draw && b.imp && !shadow) draw = b.impPart ? Math.sqrt(df) + 2 * rMax >= b.imp.distance * (1 - b.imp.fade) : dNear <= b.imp.distance;
        if (draw && tiny && near > 0 && (rMax / near) * pxPerRad < tiny) draw = false;
        if (draw) {
          if (skip.has('lod')) { lo = 0; hi = 0; }
          else { lo = this.gpuLevel(b, near, b.scaleMax, pxPerRad, lodBias); hi = Math.max(lo, this.gpuLevel(b, far, b.scaleMin, pxPerRad, lodBias)); }
          for (let l = lo; l <= hi; l++) {
            const ind = b.ind[index * MAX_LEVELS + l] || (b.ind[index * MAX_LEVELS + l] = {});
            ind.view = v; ind.offset = (b.region + l * b.count) * 4; ind.args = (b.argsBase + l) * 20;
            if (hz) { ind.offsetB = (v.regionCap + b.region + l * b.count) * 4; ind.argsB = (v.levelCap + b.argsBase + l) * 20; } else { ind.offsetB = undefined; ind.argsB = undefined; }
            put(b, m, b.levels[l], 0, v.counts[b.argsBase + l], false, ind);
          }
        }
      }
      R[b.index * 2] = lo; R[b.index * 2 + 1] = hi;
    }
    const p = v.p, u = v.u, occ = !shadow && pass === 'main' && !this.ortho && this.gpuOccluder();
    p.fill(0);
    const extra = Math.min(Math.max(0, planes.length - 6), EXTRA_PLANES);
    for (let i = 0; i < Math.min(planes.length, 6 + extra); i++) { const pl = planes[i], o = i < 6 ? i * 4 : 56 + (i - 6) * 4; p[o] = pl[0]; p[o + 1] = pl[1]; p[o + 2] = pl[2]; p[o + 3] = pl[3]; }
    u[52] = extra;
    p.set([camPos[0], camPos[1], camPos[2], pxPerRad], 24);
    p.set([lodBias / q.lodScale, lodBias, q.lodScale, tiny], 28);
    u.set([0, skip.has('lod') ? 1 : 0, occ ? 1 : 0, gc.items], 32);
    p.set([distanceScale, shadow ? 1 : 0, 30, this.ortho ? 1 : 0], 36);
    if (occ) { const hm = this.occluder; p.set([hm.res, hm.size, hm.center?.[0] || 0, hm.center?.[1] || 0], 40); }
    p.set([this.origin[0], this.origin[1], this.origin[2], fogDist], 44);
    if (v.twoPhase) u.set([v.levelCap, v.regionCap, v.regionCap * 2, hz], 48);
    v.frame = this.frameNo;
    (this.gcPending || (this.gcPending = [])).push(v);
  },

  gpuOccluder() {
    const hm = this.occluder;
    if (!hm || hm.sample || !hm.data || this.skip.has('occlusion')) return false;
    if (this.gcHeights?.src !== hm.data) {
      this.gcHeights?.buf.destroy();
      this.gcHeights = { src: hm.data, buf: this.gpu.buffer(hm.data instanceof Float32Array ? hm.data : new Float32Array(hm.data), GPUBufferUsage.STORAGE, 'culling heights') };
    }
    return true;
  },

  gpuCullPass(enc) {
    const views = this.gcPending;
    if (!views?.length) return;
    const gc = this.gc, d = this.device;
    if (!this.gcPipe) {
      const B = (type) => ({ visibility: GPUShaderStage.COMPUTE, buffer: { type } });
      this.gcLayout = d.createBindGroupLayout({ label: 'culling', entries: [B('uniform'), B('read-only-storage'), B('read-only-storage'), B('read-only-storage'), B('read-only-storage'), B('storage'), B('storage'), B('read-only-storage'), B('uniform'),
        { visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } }].map((e, i) => ({ binding: i, ...e })) });
      const layout = d.createPipelineLayout({ bindGroupLayouts: [this.gcLayout] }), module = this.compile(GPU_CULL_WGSL, 'instance culling');
      this.gcPipe = d.createComputePipeline({ label: 'instance culling', layout, compute: { module, entryPoint: 'cull' } });
      this.gcRetest = d.createComputePipeline({ label: 'occlusion retest', layout, compute: { module, entryPoint: 'retest' } });
      this.hzbOcc = this.gpu.uniform(272, 'occlusion views'); this.hzbOccData = new Float32Array(68);
      this.hzbNone = d.createTexture({ size: [1, 1], format: 'r32float', usage: GPUTextureUsage.TEXTURE_BINDING, label: 'no depth pyramid' });
      this.gcDummy = this.gpu.buffer(new Float32Array(4), GPUBufferUsage.STORAGE, 'culling no heights');
    }
    const heights = this.gcHeights?.buf || this.gcDummy;
    for (const v of views) {
      this.gpu.write(v.params, v.p);
      this.gpu.write(v.rangeBuf, v.ranges.subarray(0, gc.list.length * 2));
      enc.copyBufferToBuffer(gc.template, 0, v.args, 0, gc.levels * 20);
      if (v.hz) { enc.copyBufferToBuffer(gc.template, 0, v.args, v.levelCap * 20, gc.levels * 20); this.writeOcclusionViews(); }
      const hzb = this.hzb?.tex || this.hzbNone;
      if (!v.bg || v.inst !== this.instanceBuffer || v.heights !== heights || v.gen !== this.gcRes.gen || v.hzbTex !== hzb) {
        v.bg = d.createBindGroup({ layout: this.gcLayout, entries: [...[v.params, this.instanceBuffer, gc.itemBuf, gc.batchBuf, v.rangeBuf, v.args, v.vis, heights, this.hzbOcc].map((buffer, i) => ({ binding: i, resource: { buffer } })), { binding: 9, resource: hzb.createView() }] });
        v.inst = this.instanceBuffer; v.heights = heights; v.gen = this.gcRes.gen; v.hzbTex = hzb;
      }
    }
    const pass = enc.beginComputePass({ label: 'instance culling', timestampWrites: this.tsw('culling') });
    pass.setPipeline(this.gcPipe);
    const groups = Math.ceil(gc.items / 64), gx = Math.min(groups, 65535), gy = Math.ceil(groups / 65535);
    for (const v of views) { pass.setBindGroup(0, v.bg); pass.dispatchWorkgroups(gx, gy); }
    pass.end();
    this.gcFrame = (this.gcFrame || 0) + 1;
    if (!this.gcMapping && (this.tsActive || this.gcFrame % READ_EVERY === 0)) {
      this.gcMapping = views.slice();
      for (const v of views) if (!v.hz) enc.copyBufferToBuffer(v.args, 0, v.read, 0, gc.levels * 20);
      this.gcReadLate = views.find((v) => v.hz) || null;
      this.afterSubmit = this.afterSubmit || [];
      const reading = this.gcMapping;
      this.afterSubmit.push(() => this.readGpuCounts(gc, reading));
    }
    views.length = 0;
  },
  readGpuCounts(gc, views) {
    Promise.all(views.map((v) => v.read.mapAsync(GPUMapMode.READ).then(() => {
      const a = new Uint32Array(v.read.getMappedRange());
      for (let i = 0; i < gc.levels; i++) v.counts[i] = a[i * 5 + 1];
      v.read.unmap();
    }))).catch(() => {}).finally(() => {
      this.gcMapping = null;
      if (this.gc !== gc) return;
      const main = this.gcRes?.views[0];
      let instances = 0, triangles = 0;
      if (main) for (const b of gc.list) b.levels.forEach((mesh, l) => { const n = main.counts[b.argsBase + l]; instances += n; triangles += n * mesh.triangles; });
      this.gpuCullStats = { batches: gc.list.length, copies: gc.items, levels: gc.levels, visible: instances, triangles };
    });
  },

  hzbMode() {
    const sc = this.screen;
    if (!sc?.prepass || this.skip.has('occlusion') || this.skip.has('hzb') || this.hzbEnabled === false || this.ortho) { this.hzbValid = false; return 0; }
    return this.hzbValid && !sc.reset && this.hzb?.w === Math.ceil(this.w / 2) && this.hzb?.h === Math.ceil(this.h / 2) ? 2 : 1;
  },
  writeOcclusionViews() {
    const o = this.hzbOccData, f = this.lastFrame, sc = this.screen, prev = this.hzbPrev;
    o.set(prev ? prev.vp : sc.viewProjNJ, 0); o.set(sc.viewProjNJ, 16);
    o.set(prev ? prev.view : f.view, 32); o.set(f.view, 48);
    o[64] = this.w; o[65] = this.h; o[66] = this.hzb?.levels || 1; o[67] = f.near;
    this.gpu.write(this.hzbOcc, o);
  },
  ensureHzb() {
    const w = Math.ceil(this.w / 2), h = Math.ceil(this.h / 2), d = this.device;
    let z = this.hzb;
    if (!z || z.w !== w || z.h !== h) {
      if (z) { const old = z.tex; (this.afterSubmit || (this.afterSubmit = [])).push(() => old.destroy()); }
      const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
      const tex = d.createTexture({ size: [w, h], format: 'r32float', mipLevelCount: levels, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING, label: 'depth pyramid' });
      z = this.hzb = { tex, w, h, levels, mips: Array.from({ length: levels }, (_, i) => tex.createView({ baseMipLevel: i, mipLevelCount: 1 })), src: null };
      this.hzbValid = false;
    }
    if (!this.hzbReduce) {
      this.hzbLayout = d.createBindGroupLayout({ label: 'depth pyramid', entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float' } }, { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'r32float' } }] });
      this.hzbReduce = d.createComputePipeline({ label: 'depth pyramid', layout: d.createPipelineLayout({ bindGroupLayouts: [this.hzbLayout] }), compute: { module: this.compile(HZB_REDUCE_WGSL, 'depth pyramid'), entryPoint: 'reduce' } });
    }
    if (z.src !== this.linDepthView) {
      z.src = this.linDepthView;
      z.bgs = z.mips.map((dst, i) => d.createBindGroup({ layout: this.hzbLayout, entries: [{ binding: 0, resource: i ? z.mips[i - 1] : this.linDepthView }, { binding: 1, resource: dst }] }));
    }
    return z;
  },
  hzbPass(enc) {
    const v = this.gcRes?.views[0];
    if (!v?.hz || v.frame !== this.frameNo || !this.linDepthView) return false;
    const z = this.ensureHzb(), gc = this.gc;
    const pass = enc.beginComputePass({ label: 'depth pyramid', timestampWrites: this.tsw('occlusion') });
    pass.setPipeline(this.hzbReduce);
    let w = z.w, h = z.h;
    for (let i = 0; i < z.levels; i++) { pass.setBindGroup(0, z.bgs[i]); pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8)); w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); }
    const retest = v.hz === 2 && v.bg && v.hzbTex === z.tex;
    if (retest) {
      pass.setPipeline(this.gcRetest); pass.setBindGroup(0, v.bg);
      const groups = Math.ceil(gc.items / 64);
      pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
    }
    pass.end();
    if (this.gcReadLate === v) { enc.copyBufferToBuffer(v.args, 0, v.read, 0, gc.levels * 20); this.gcReadLate = null; }
    const prev = this.hzbPrev || (this.hzbPrev = { vp: new Float32Array(16), view: new Float32Array(16) });
    prev.vp.set(this.screen.viewProjNJ); prev.view.set(this.lastFrame.view);
    this.hzbValid = true;
    return retest;
  },
};
