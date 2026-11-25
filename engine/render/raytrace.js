import { RT_BUILD_WGSL, RT_TRACE_WGSL, RT_BLIT_WGSL, RT_INST_VEC4 } from './shaders/raytrace.js';
import { vertexLayout } from './layouts.js';
import { buildBVH } from './bvh-worker.js';

export const RT_VIEWS = { rt: 0, rtdepth: 1, rtheat: 2, rtao: 3, rtshadow: 4 };
const KIND = { primary: 0, diffuse: 1, ao: 2, shadow: 3 };
const SU = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
const READBACK_BYTES = 48 * 1024 * 1024;
const PARAM_STRIDE = 256;
const nextPow2 = (x) => { let p = 512; while (p < x) p *= 2; return p; };

const SAH_BINS = 32;
export function sahTree(boxes, n) {
  const cen = new Float32Array(n * 3), order = new Uint32Array(n);
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) cen[i * 3 + k] = (boxes[i * 6 + k] + boxes[i * 6 + 3 + k]) * 0.5; order[i] = i; }
  const child = new Uint32Array(Math.max(1, n - 1) * 2), nodeParent = new Uint32Array(n), leafParent = new Uint32Array(n), leafOrder = new Uint32Array(n);
  const bc = new Uint32Array(SAH_BINS), bb = new Float32Array(SAH_BINS * 6), rA = new Float64Array(SAH_BINS), rC = new Uint32Array(SAH_BINS);
  const area = (b) => { const x = b[3] - b[0], y = b[4] - b[1], z = b[5] - b[2]; return x < 0 ? 0 : x * y + y * z + z * x; };
  const acc = new Float32Array(6);
  const reset = (b) => { b[0] = b[1] = b[2] = Infinity; b[3] = b[4] = b[5] = -Infinity; };
  const grow = (b, src, o) => { for (let k = 0; k < 3; k++) { if (src[o + k] < b[k]) b[k] = src[o + k]; if (src[o + 3 + k] > b[3 + k]) b[3 + k] = src[o + 3 + k]; } };
  let nextNode = 1, nextLeaf = 0;
  const stack = [[0, 0, n]];
  while (stack.length) {
    const [node, start, count] = stack.pop();
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < start + count; i++) for (let k = 0; k < 3; k++) { const c = cen[order[i] * 3 + k]; if (c < lo[k]) lo[k] = c; if (c > hi[k]) hi[k] = c; }
    let best = Infinity, bestAx = -1, bestBin = 0;
    for (let ax = 0; ax < 3; ax++) {
      const ext = hi[ax] - lo[ax]; if (!(ext > 0)) continue;
      const sc = SAH_BINS / ext;
      bc.fill(0); for (let b = 0; b < SAH_BINS; b++) reset(bb.subarray(b * 6, b * 6 + 6));
      for (let i = start; i < start + count; i++) { const t = order[i]; let b = ((cen[t * 3 + ax] - lo[ax]) * sc) | 0; if (b >= SAH_BINS) b = SAH_BINS - 1; bc[b]++; grow(bb.subarray(b * 6, b * 6 + 6), boxes, t * 6); }
      reset(acc); let cnt = 0;
      for (let b = SAH_BINS - 1; b > 0; b--) { if (bc[b]) grow(acc, bb, b * 6); cnt += bc[b]; rC[b] = cnt; rA[b] = area(acc); }
      reset(acc); cnt = 0;
      for (let b = 0; b < SAH_BINS - 1; b++) {
        if (bc[b]) grow(acc, bb, b * 6); cnt += bc[b];
        if (!cnt || !rC[b + 1]) continue;
        const cost = cnt * area(acc) + rC[b + 1] * rA[b + 1];
        if (cost < best) { best = cost; bestAx = ax; bestBin = b + 1; }
      }
    }
    let mid = start + (count >> 1);
    if (bestAx >= 0) {
      const sc = SAH_BINS / (hi[bestAx] - lo[bestAx]);
      let i = start, j = start + count - 1;
      while (i <= j) { let b = ((cen[order[i] * 3 + bestAx] - lo[bestAx]) * sc) | 0; if (b >= SAH_BINS) b = SAH_BINS - 1; if (b < bestBin) i++; else { const s = order[i]; order[i] = order[j]; order[j] = s; j--; } }
      if (i > start && i < start + count) mid = i;
    }
    const parts = [[start, mid - start], [mid, start + count - mid]];
    for (let side = 1; side >= 0; side--) {
      const [s, c] = parts[side];
      if (c === 1) { const inst = order[s], pos = nextLeaf++; leafOrder[pos] = inst; leafParent[pos] = (node << 1) | side; child[node * 2 + side] = (0x80000000 | inst) >>> 0; }
      else { const k = nextNode++; nodeParent[k] = (node << 1) | side; child[node * 2 + side] = k; stack.push([k, s, c]); }
    }
  }
  return { child, nodeParent, leafParent, leafOrder };
}

export class RayTracer {
  constructor(r) {
    this.r = r; this.device = r.device;
    this.blas = new Map(); this.entries = []; this.queue = []; this.pending = 0; this.waiters = [];
    this.nodes = { buf: null, used: 0, cap: 0, stride: 32, label: 'rt blas nodes' };
    this.tris = { buf: null, used: 0, cap: 0, stride: 48, label: 'rt triangles' };
    this.table = new Uint32Array(8 * 64); this.tableF = new Float32Array(this.table.buffer);
    this.blasVersion = 0; this.metaVersion = -1;
    this.list = new Uint32Array(0); this.n = 0; this.prevList = null; this.framesSinceBuild = 0;
    this.stats = { blasBuilt: 0, workerMs: 0, wallMs: 0, triangles: 0, firstQueued: 0, lastDone: 0, maxDepth: 0, leaves: 0, readbackMs: 0 };
    this.rebuildEvery = 30; this.frameNo = 0;
    this.workers = [];
    this.initPipelines();
  }

  initPipelines() {
    const d = this.device, C = GPUShaderStage.COMPUTE, F = GPUShaderStage.FRAGMENT;
    const st = (b, type = 'storage') => ({ binding: b, visibility: C, buffer: { type } });
    this.buildLayout = d.createBindGroupLayout({ label: 'rt build', entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform', hasDynamicOffset: true } },
      st(1, 'read-only-storage'), st(2, 'read-only-storage'), st(3), st(4), st(5), st(6), st(7)] });
    this.traceLayout = d.createBindGroupLayout({ label: 'rt trace', entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } },
      st(1, 'read-only-storage'), st(2, 'read-only-storage'), st(3, 'read-only-storage'), st(4, 'read-only-storage'), st(5),
      { binding: 6, visibility: C, storageTexture: { access: 'write-only', format: 'rgba8unorm' } }, st(7)] });
    const bm = this.r.compile(RT_BUILD_WGSL, 'rt build'), tm = this.r.compile(RT_TRACE_WGSL, 'rt trace');
    const bpl = d.createPipelineLayout({ bindGroupLayouts: [this.buildLayout] }), tpl = d.createPipelineLayout({ bindGroupLayouts: [this.traceLayout] });
    this.pipes = {};
    for (const e of ['bounds', 'morton', 'sortLocal', 'sortGlobal', 'hierarchy', 'refit']) this.pipes[e] = d.createComputePipeline({ label: 'rt ' + e, layout: bpl, compute: { module: bm, entryPoint: e } });
    for (const e of ['primary', 'secondary']) this.pipes[e] = d.createComputePipeline({ label: 'rt ' + e, layout: tpl, compute: { module: tm, entryPoint: e } });
    const blit = this.r.compile(RT_BLIT_WGSL, 'rt blit');
    this.blitPipe = d.createRenderPipeline({ label: 'rt blit', layout: 'auto', vertex: { module: blit, entryPoint: 'vs' }, fragment: { module: blit, entryPoint: 'fs', targets: [{ format: this.r.gpu.format }] }, primitive: { topology: 'triangle-list' } });
    this.traceParams = this.r.gpu.uniform(112, 'rt trace params');
    this.blitBuf = this.r.gpu.uniform(16, 'rt blit');
    this.rayCount = d.createBuffer({ size: 16, usage: SU, label: 'rt ray count' });
    this.sampler = this.r.gpu.sampler({ magFilter: 'linear', minFilter: 'linear' });
  }

  worker(i) {
    if (!this.workers[i]) {
      const w = new Worker(new URL('./bvh-worker.js', import.meta.url), { type: 'module' });
      w.onmessage = (e) => this.built(e.data);
      w.onerror = (e) => { console.error('bvh worker', e.message); };
      this.workers[i] = w;
    }
    return this.workers[i];
  }
  workerCount() { return Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2)); }

  entryFor(mesh) {
    const e = this.blas.get(mesh);
    if (e) return e.ready ? e : null;
    if (!mesh || mesh.destroyed || !mesh.indexCount || !mesh.vb) return null;
    this.blas.set(mesh, { mesh, ready: false });
    this.queue.push(mesh);
    if (!this.stats.firstQueued) this.stats.firstQueued = performance.now();
    return null;
  }

  pump() {
    if (!this.queue.length) return;
    const d = this.device, enc = d.createCommandEncoder({ label: 'rt readback' }), jobs = [];
    let bytes = 0;
    while (this.queue.length && (bytes < READBACK_BYTES || !jobs.length)) {
      const mesh = this.queue.shift();
      if (mesh.destroyed) { this.blas.delete(mesh); continue; }
      const stride = vertexLayout(mesh.attributes)[0].arrayStride, vbytes = mesh.vb.size, ibytes = mesh.indexCount * 4;
      const vs = d.createBuffer({ size: vbytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), is = d.createBuffer({ size: Math.ceil(ibytes / 4) * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      enc.copyBufferToBuffer(mesh.vb, 0, vs, 0, vbytes); enc.copyBufferToBuffer(mesh.ib, 0, is, 0, ibytes);
      jobs.push({ mesh, stride, vs, is, ibytes }); bytes += vbytes + ibytes;
    }
    if (!jobs.length) return;
    d.queue.submit([enc.finish()]);
    this.pending += jobs.length;
    const t0 = performance.now();
    for (const j of jobs) {
      Promise.all([j.vs.mapAsync(GPUMapMode.READ), j.is.mapAsync(GPUMapMode.READ)]).then(() => {
        const vertices = j.vs.getMappedRange().slice(0), indices = j.is.getMappedRange(0, j.ibytes).slice(0);
        j.vs.destroy(); j.is.destroy();
        this.stats.readbackMs = Math.max(this.stats.readbackMs, performance.now() - t0);
        const id = this.nextId = (this.nextId || 0) + 1;
        (this.jobs || (this.jobs = new Map())).set(id, j.mesh);
        if (this.inline) { const r = buildBVH(vertices, j.stride, new Uint32Array(indices), { maxLeaf: 4 }); this.built({ id, ...r }); return; }
        this.worker(id % this.workerCount()).postMessage({ id, vertices, stride: j.stride, indices, maxLeaf: 4 }, [vertices, indices]);
      }).catch((err) => { this.pending--; this.blas.delete(j.mesh); console.error('rt readback', err); this.settle(); });
    }
  }

  built(msg) {
    const mesh = this.jobs.get(msg.id); this.jobs.delete(msg.id);
    this.pending--;
    const e = this.blas.get(mesh);
    if (!e || mesh.destroyed) { this.settle(); return; }
    const nb = this.nodes.used, tb = this.tris.used;
    const nu = new Uint32Array(msg.nodes), nf = new Float32Array(msg.nodes);
    for (let k = 0; k < msg.nodeCount; k++) nu[k * 8 + 3] += nu[k * 8 + 7] ? tb : nb;
    this.append(this.nodes, msg.nodes, msg.nodeCount);
    this.append(this.tris, msg.tris, msg.triCount);
    const index = this.entries.length;
    if (this.table.length < (index + 1) * 8) { const t = new Uint32Array(this.table.length * 2); t.set(this.table); this.table = t; this.tableF = new Float32Array(t.buffer); }
    const o = index * 8;
    this.tableF[o] = nf[0]; this.tableF[o + 1] = nf[1]; this.tableF[o + 2] = nf[2]; this.table[o + 3] = nb;
    this.tableF[o + 4] = nf[4]; this.tableF[o + 5] = nf[5]; this.tableF[o + 6] = nf[6]; this.table[o + 7] = msg.triCount;
    Object.assign(e, { ready: true, index, root: nb, nodeCount: msg.nodeCount, triCount: msg.triCount, ms: msg.ms, depth: msg.depth });
    this.entries.push(e);
    this.blasVersion++;
    const s = this.stats;
    s.blasBuilt++; s.workerMs += msg.ms; s.triangles += msg.triCount; s.maxDepth = Math.max(s.maxDepth, msg.depth); s.leaves += msg.leaves;
    s.lastDone = performance.now(); s.wallMs = s.lastDone - s.firstQueued;
    this.settle();
  }
  settle() {
    if (this.queue.length && this.pending < 8) this.pump();
    if (!this.pending && !this.queue.length) { const w = this.waiters; this.waiters = []; w.forEach((f) => f()); }
  }
  idle() { if (this.queue.length && !this.pending) this.pump(); return !this.pending && !this.queue.length ? Promise.resolve() : new Promise((res) => this.waiters.push(res)); }

  grow(store, count) {
    const need = (store.used + count) * store.stride;
    if (store.buf && need <= store.cap) return;
    const cap = Math.max(need, Math.ceil(store.cap * 1.5), 1 << 20);
    const buf = this.device.createBuffer({ size: Math.ceil(cap / 16) * 16, usage: SU, label: store.label });
    if (store.buf) {
      const enc = this.device.createCommandEncoder();
      enc.copyBufferToBuffer(store.buf, 0, buf, 0, store.used * store.stride);
      this.device.queue.submit([enc.finish()]);
      store.buf.destroy();
    }
    store.buf = buf; store.cap = buf.size;
    this.traceBG = null;
  }
  append(store, data, count) {
    this.grow(store, count);
    this.device.queue.writeBuffer(store.buf, store.used * store.stride, data);
    store.used += count;
  }

  gather() {
    const r = this.r;
    if (this.staticKey !== r.layoutVersion || this.staticVersion !== this.blasVersion || this.staticGroupsRef !== r.staticGroups || this.staticMin !== (this.minSize || 0)) {
      this.staticMin = this.minSize || 0;
      const out = [];
      for (const g of r.staticGroups || []) {
        if (g.impPart || g.skin) continue;
        const e = this.entryFor(g.mesh); if (!e || this.small(e, g)) continue;
        for (let s = g.first; s < g.first + g.count; s++) out.push(s, e.index);
      }
      this.staticList = Uint32Array.from(out);
      this.staticKey = r.layoutVersion; this.staticVersion = this.blasVersion; this.staticGroupsRef = r.staticGroups;
    }
    const dyn = [];
    for (const g of r.dynamicGroups || []) {
      if (g.skin) continue;
      const e = this.entryFor(g.mesh); if (!e || this.small(e, g)) continue;
      for (let s = g.first; s < g.first + g.count; s++) dyn.push(s, e.index);
    }
    const sl = this.staticList;
    let n = (sl.length + dyn.length) >> 1;
    const words = n === 1 ? 4 : n * 2;
    if (this.list.length !== words) this.list = new Uint32Array(words);
    this.list.set(sl); this.list.set(dyn, sl.length);
    if (n === 1) { this.list[2] = this.list[0]; this.list[3] = this.list[1]; n = 2; }
    this.n = n;
    const changed = !this.prevList || this.prevList.length !== this.list.length || this.prevList.some((v, i) => v !== this.list[i]);
    if (changed) this.prevList = this.list.slice();
    this.listChanged = changed;
    this.writeMeta();
  }

  writeMeta() {
    const tableWords = this.table.length, words = tableWords + this.list.length;
    if (!this.meta || this.meta.size < words * 4 || this.metaTableWords !== tableWords) {
      this.meta?.destroy();
      this.meta = this.device.createBuffer({ size: Math.max(256, Math.ceil(words * 1.5) * 4), usage: SU, label: 'rt meta' });
      this.metaTableWords = tableWords; this.metaVersion = -1; this.buildBG = null; this.paramsM = 0;
    }
    if (this.metaVersion !== this.blasVersion) { this.device.queue.writeBuffer(this.meta, 0, this.table); this.metaVersion = this.blasVersion; }
    if (this.listChanged || this.listWritten !== this.list.length) { this.device.queue.writeBuffer(this.meta, tableWords * 4, this.list); this.listWritten = this.list.length; }
  }

  ensureBuild() {
    const n = this.n, m = nextPow2(n), d = this.device;
    const need = (key, bytes, label) => {
      const b = this[key];
      if (b && b.size >= bytes) return;
      b?.destroy();
      this[key] = d.createBuffer({ size: Math.max(256, Math.ceil(bytes * 1.25 / 16) * 16), usage: SU, label });
      this.buildBG = null; this.traceBG = null;
    };
    need('instBuf', n * RT_INST_VEC4 * 16, 'rt instances');
    need('sortBuf', m * 8, 'rt sort');
    need('tlasBuf', Math.max(1, n - 1) * 64, 'rt tlas');
    need('parentBuf', n * 8, 'rt parents');
    need('counterBuf', (8 + n) * 4, 'rt counters');
    if (this.paramsM !== m || this.paramsN !== n) {
      const entries = [[0, 0]];
      for (let k = 1024; k <= m; k *= 2) { for (let j = k / 2; j >= 512; j /= 2) entries.push([j, k]); entries.push([0, k]); }
      const data = new Uint32Array(entries.length * PARAM_STRIDE / 4);
      entries.forEach(([j, k], i) => data.set([n, m, j, k, this.metaTableWords, 0, 0, 0], i * PARAM_STRIDE / 4));
      if (!this.paramBuf || this.paramBuf.size < data.byteLength) { this.paramBuf?.destroy(); this.paramBuf = d.createBuffer({ size: Math.max(data.byteLength, 4096), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'rt build params' }); this.buildBG = null; }
      d.queue.writeBuffer(this.paramBuf, 0, data);
      this.paramEntries = entries; this.paramsM = m; this.paramsN = n;
    }
    const inst = this.r.instanceBuffer;
    if (!this.buildBG || this.buildBG.inst !== inst) {
      const B = (b, buffer, size) => ({ binding: b, resource: { buffer, ...(size ? { size } : {}) } });
      this.buildBG = d.createBindGroup({ layout: this.buildLayout, entries: [B(0, this.paramBuf, 32), B(1, inst), B(2, this.meta), B(3, this.instBuf), B(4, this.sortBuf), B(5, this.tlasBuf), B(6, this.parentBuf), B(7, this.counterBuf)] });
      this.buildBG.inst = inst;
    }
  }

  encodeBuild(enc, { full = true, ts = null } = {}) {
    this.ensureBuild();
    const n = this.n, m = this.paramsM, P = this.pipes, bg = this.buildBG;
    const g = (x, s) => Math.ceil(x / s);
    enc.clearBuffer(this.counterBuf, 0, (8 + n) * 4);
    const pass = (label, fn) => { const p = enc.beginComputePass({ label: 'rt ' + label, timestampWrites: ts?.(label) }); fn(p); p.end(); };
    pass('instances', (p) => { p.setBindGroup(0, bg, [0]); p.setPipeline(P.bounds); p.dispatchWorkgroups(g(n, 64)); });
    if (full) {
      pass('sort', (p) => {
        p.setBindGroup(0, bg, [0]); p.setPipeline(P.morton); p.dispatchWorkgroups(g(m, 64));
        p.setPipeline(P.sortLocal); p.dispatchWorkgroups(m / 512);
        this.paramEntries.forEach(([j, k], i) => {
          if (!i) return;
          p.setBindGroup(0, bg, [i * PARAM_STRIDE]);
          if (j) { p.setPipeline(P.sortGlobal); p.dispatchWorkgroups(m / 512); } else { p.setPipeline(P.sortLocal); p.dispatchWorkgroups(m / 512); }
        });
      });
      pass('hierarchy', (p) => { p.setBindGroup(0, bg, [0]); p.setPipeline(P.hierarchy); p.dispatchWorkgroups(g(Math.max(1, n - 1), 64)); });
    }
    pass('refit', (p) => { p.setBindGroup(0, bg, [0]); p.setPipeline(P.refit); p.dispatchWorkgroups(g(n, 64)); });
    this.built_n = n;
  }

  ensureTarget(w, h) {
    if (this.target && this.target.w === w && this.target.h === h) return this.target;
    this.target?.tex.destroy(); this.target?.hits.destroy();
    const tex = this.device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING, label: 'rt output' });
    this.target = { w, h, tex, view: tex.createView(), hits: this.device.createBuffer({ size: w * h * 16, usage: GPUBufferUsage.STORAGE, label: 'rt hits' }) };
    this.traceBG = null; this.blitBG = null;
    return this.target;
  }

  writeTrace(cam, w, h, { mode = 0, kind = 0, rays = 1, aoRadius = 1, frame = 0 } = {}) {
    const fwd = cam.fwd, rl = Math.hypot(fwd[2], fwd[0]) || 1;
    const right = [-fwd[2] / rl, 0, fwd[0] / rl];
    const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
    const sun = cam.sun || [0.3, 0.8, 0.2];
    const f = new Float32Array(28), u = new Uint32Array(f.buffer);
    f.set([...cam.pos, Math.tan(cam.fov / 2), ...fwd, w / h, ...right, w, ...up, h, ...sun, aoRadius]);
    u.set([this.n ? this.n : 0, rays, mode, kind], 20);
    f.set([120, 1000, 1e-4, frame], 24);
    this.device.queue.writeBuffer(this.traceParams, 0, f);
  }

  traceBindGroup() {
    if (this.traceBG && this.traceBG.target === this.target) return this.traceBG;
    const B = (b, buffer) => ({ binding: b, resource: { buffer } });
    this.traceBG = this.device.createBindGroup({ layout: this.traceLayout, entries: [B(0, this.traceParams), B(1, this.tlasBuf), B(2, this.instBuf), B(3, this.nodes.buf), B(4, this.tris.buf), B(5, this.target.hits), { binding: 6, resource: this.target.view }, B(7, this.rayCount)] });
    this.traceBG.target = this.target;
    return this.traceBG;
  }

  encodeTrace(enc, entry, ts = null) {
    const t = this.target, p = enc.beginComputePass({ label: 'rt ' + entry, timestampWrites: ts?.(entry) });
    p.setPipeline(this.pipes[entry]); p.setBindGroup(0, this.traceBindGroup()); p.dispatchWorkgroups(Math.ceil(t.w / 8), Math.ceil(t.h / 8)); p.end();
  }

  camera(f) {
    const c = f.camera, fwd = c.forward(), l = Math.hypot(...fwd) || 1;
    return { pos: c.position.slice(), fwd: fwd.map((v) => v / l), fov: f.fov, sun: f.sunDir };
  }

  small(e, g) {
    if (!this.minSize) return false;
    const t = this.tableF, o = e.index * 8;
    return Math.hypot(t[o + 4] - t[o], t[o + 5] - t[o + 1], t[o + 6] - t[o + 2]) * (g.scale || 1) < this.minSize;
  }

  ready() { return !!(this.nodes.buf && this.tris.buf && this.n > 0); }

  frame(enc, f, view) {
    this.frameNo++;
    this.pump();
    this.gather();
    this.lastCam = this.camera(f);
    const r = this.r, w = r.w, h = r.h, mode = RT_VIEWS[view] ?? 0;
    if (!view || !this.ready()) return;
    let full;
    if (this.tlasMode === 'sah') {
      const fresh = this.topo && this.topo.length === this.list.length && this.topo.every((v, i) => v === this.list[i]);
      if (!fresh && !this.topoBusy) this.sahTopology();
      full = !fresh;
    } else {
      full = this.listChanged || this.built_n !== this.n || ++this.framesSinceBuild >= this.rebuildEvery;
      if (full) this.framesSinceBuild = 0;
    }
    this.encodeBuild(enc, { full });
    this.ensureTarget(w, h);
    const kind = mode === 3 ? KIND.ao : mode === 4 ? KIND.shadow : KIND.primary;
    this.writeTrace(this.lastCam, w, h, { mode, kind, rays: mode === 3 ? 4 : 1, aoRadius: this.aoRadius || 1, frame: this.frameNo });
    this.encodeTrace(enc, 'primary');
    if (mode >= 3) this.encodeTrace(enc, 'secondary');
    if (!this.blitBG || this.blitBG.view !== this.target.view) {
      this.blitBG = this.device.createBindGroup({ layout: this.blitPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: this.target.view }, { binding: 1, resource: this.sampler }, { binding: 2, resource: { buffer: this.blitBuf } }] });
      this.blitBG.view = this.target.view;
    }
    const split = this.split ?? 0.5;
    this.device.queue.writeBuffer(this.blitBuf, 0, new Float32Array([split <= 0 ? -10 : r.ow * split, 0, 0, 0]));
    const screen = r.gpu.context.getCurrentTexture().createView();
    const pass = enc.beginRenderPass({ label: 'rt blit', colorAttachments: [{ view: screen, loadOp: 'load', storeOp: 'store' }] });
    pass.setPipeline(this.blitPipe); pass.setBindGroup(0, this.blitBG); pass.draw(3); pass.end();
  }

  memory() {
    const tri = this.tris.used, mb = (b) => +(b / 1048576).toFixed(2);
    const blasBytes = this.nodes.used * 32 + tri * 48, tlasBytes = Math.max(0, this.n - 1) * 64 + this.n * (RT_INST_VEC4 * 16 + 8 + 8 + 4) + nextPow2(this.n) * 8;
    return { blasMB: mb(blasBytes), nodesMB: mb(this.nodes.used * 32), trianglesMB: mb(tri * 48), tlasMB: mb(tlasBytes), totalMB: mb(blasBytes + tlasBytes),
      perMillionTrianglesMB: tri ? +((blasBytes / tri) * 1e6 / 1048576).toFixed(1) : 0, nodesPerTriangle: tri ? +(this.nodes.used / tri).toFixed(3) : 0 };
  }

  info() {
    const s = this.stats;
    return { meshes: this.entries.length, pending: this.pending + this.queue.length, instances: this.n, triangles: s.triangles, nodes: this.nodes.used,
      sceneTriangles: this.sceneTriangles(),
      build: { workers: this.workerCount(), workerMs: +s.workerMs.toFixed(1), wallMs: +s.wallMs.toFixed(1), readbackMs: +s.readbackMs.toFixed(1), msPerMillionTriangles: s.triangles ? +(s.workerMs / s.triangles * 1e6).toFixed(0) : 0,
        maxDepth: s.maxDepth, avgLeafTriangles: s.leaves ? +(s.triangles / s.leaves).toFixed(2) : 0 },
      memory: this.memory(), rebuildEvery: this.rebuildEvery };
  }
  sceneTriangles() {
    let t = 0;
    for (let i = 0; i < this.list.length; i += 2) { const e = this.entries[this.list[i + 1]]; if (e) t += e.triCount; }
    return t;
  }

  async time(fn, reps) {
    const d = this.device, tsq = this.r.gpu.features.has('timestamp-query');
    if (tsq) {
      if (!this.tq) { this.tq = d.createQuerySet({ type: 'timestamp', count: 256 }); this.tqResolve = d.createBuffer({ size: 2048, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }); this.tqRead = d.createBuffer({ size: 2048, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); }
      const samples = [], per = {};
      for (let r = 0; r < reps; r++) {
        const names = [], enc = d.createCommandEncoder();
        const ts = (label) => { if (names.length >= 120) return undefined; const k = names.length; names.push(label); return { querySet: this.tq, beginningOfPassWriteIndex: k * 2, endOfPassWriteIndex: k * 2 + 1 }; };
        fn(enc, ts);
        enc.resolveQuerySet(this.tq, 0, names.length * 2, this.tqResolve, 0);
        enc.copyBufferToBuffer(this.tqResolve, 0, this.tqRead, 0, names.length * 16);
        d.queue.submit([enc.finish()]);
        await this.tqRead.mapAsync(GPUMapMode.READ);
        const t = new BigInt64Array(this.tqRead.getMappedRange().slice(0, names.length * 16));
        this.tqRead.unmap();
        let total = 0;
        names.forEach((nm, i) => { const ms = Number(t[i * 2 + 1] - t[i * 2]) / 1e6; total += ms; (per[nm] || (per[nm] = [])).push(ms); });
        samples.push(total);
      }
      const med = (a) => { const s = a.slice().sort((x, y) => x - y); return +s[s.length >> 1].toFixed(3); };
      return { ms: med(samples), passes: Object.fromEntries(Object.entries(per).map(([k, v]) => [k, med(v)])), method: 'timestamps' };
    }
    const enc0 = d.createCommandEncoder(); fn(enc0, () => undefined); d.queue.submit([enc0.finish()]); await d.queue.onSubmittedWorkDone();
    const t0 = performance.now();
    const enc = d.createCommandEncoder();
    for (let r = 0; r < reps; r++) fn(enc, () => undefined);
    d.queue.submit([enc.finish()]);
    await d.queue.onSubmittedWorkDone();
    return { ms: +((performance.now() - t0) / reps).toFixed(3), method: 'wall clock' };
  }

  async validate(full = true) {
    const d = this.device, n = this.n, enc = d.createCommandEncoder();
    this.encodeBuild(enc, { full });
    const tb = Math.max(1, n - 1) * 64, ib = n * RT_INST_VEC4 * 16;
    const a = d.createBuffer({ size: tb, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), b = d.createBuffer({ size: ib, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), sb = d.createBuffer({ size: n * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyBufferToBuffer(this.tlasBuf, 0, a, 0, tb); enc.copyBufferToBuffer(this.instBuf, 0, b, 0, ib); enc.copyBufferToBuffer(this.sortBuf, 0, sb, 0, n * 4);
    d.queue.submit([enc.finish()]);
    await Promise.all([a.mapAsync(GPUMapMode.READ), b.mapAsync(GPUMapMode.READ), sb.mapAsync(GPUMapMode.READ)]);
    const keys = new Uint32Array(sb.getMappedRange().slice(0)); sb.destroy();
    let unsorted = 0; for (let i = 1; i < n; i++) if (keys[i] < keys[i - 1]) unsorted++;
    const tf = new Float32Array(a.getMappedRange().slice(0)), tu = new Uint32Array(tf.buffer), inf = new Float32Array(b.getMappedRange().slice(0));
    a.destroy(); b.destroy();
    const box = (node, side) => { const o = node * 16 + side * 8; return [tf[o], tf[o + 1], tf[o + 2], tf[o + 4], tf[o + 5], tf[o + 6]]; };
    const inside = (outer, lo, hi) => [0, 1, 2].every((k) => lo[k] > hi[k] || (outer[k] <= lo[k] + 1e-4 && outer[k + 3] >= hi[k] - 1e-4));
    let bad = 0, leaves = 0, seen = new Set();
    for (let i = 0; i < n - 1; i++) for (const s of [0, 1]) {
      const c = tu[i * 16 + 3 + s * 4], outer = box(i, s);
      if (c & 0x80000000) {
        const k = (c & 0x7fffffff) * RT_INST_VEC4 * 4; leaves++; seen.add(c & 0x7fffffff);
        if (!inside(outer, [inf[k + 16], inf[k + 17], inf[k + 18]], [inf[k + 20], inf[k + 21], inf[k + 22]])) bad++;
      } else for (const s2 of [0, 1]) { const q = box(c, s2); if (!inside(outer, q.slice(0, 3), q.slice(3))) bad++; }
    }
    const area = (q) => { const x = q[3] - q[0], y = q[4] - q[1], z = q[5] - q[2]; return x < 0 ? 0 : 2 * (x * y + y * z + z * x); };
    const r0 = box(0, 0), r1 = box(0, 1), root = area([Math.min(r0[0], r1[0]), Math.min(r0[1], r1[1]), Math.min(r0[2], r1[2]), Math.max(r0[3], r1[3]), Math.max(r0[4], r1[4]), Math.max(r0[5], r1[5])]);
    let sah = 0; for (let i = 0; i < n - 1; i++) sah += area(box(i, 0)) + area(box(i, 1));
    return { nodes: n - 1, leaves, distinctLeaves: seen.size, badBoxes: bad, unsortedKeys: unsorted, sahCost: +(sah / root).toFixed(1) };
  }

  async sahTopology() {
    this.topoBusy = true;
    try {
      this.ensureBuild();
      const d = this.device, n = this.n, m = this.paramsM, list = this.list.slice(), enc = d.createCommandEncoder();
      enc.clearBuffer(this.counterBuf, 0, (8 + n) * 4);
      const p = enc.beginComputePass({ label: 'rt instances' }); p.setBindGroup(0, this.buildBG, [0]); p.setPipeline(this.pipes.bounds); p.dispatchWorkgroups(Math.ceil(n / 64)); p.end();
      const rb = d.createBuffer({ size: n * RT_INST_VEC4 * 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      enc.copyBufferToBuffer(this.instBuf, 0, rb, 0, n * RT_INST_VEC4 * 16);
      d.queue.submit([enc.finish()]);
      await rb.mapAsync(GPUMapMode.READ);
      const f = new Float32Array(rb.getMappedRange()), boxes = new Float32Array(n * 6);
      for (let i = 0; i < n; i++) { const o = i * RT_INST_VEC4 * 4; boxes.set(f.subarray(o + 16, o + 19), i * 6); boxes.set(f.subarray(o + 20, o + 23), i * 6 + 3); }
      rb.unmap(); rb.destroy();
      if (this.n !== n || this.list.length !== list.length || this.list.some((v, i) => v !== list[i])) return;
      const t0 = performance.now(), t = sahTree(boxes, n);
      this.stats.sahMs = +(performance.now() - t0).toFixed(1);
      const words = new Uint32Array((n - 1) * 16);
      for (let i = 0; i < n - 1; i++) { words[i * 16 + 3] = t.child[i * 2]; words[i * 16 + 7] = t.child[i * 2 + 1]; }
      d.queue.writeBuffer(this.tlasBuf, 0, words);
      d.queue.writeBuffer(this.sortBuf, m * 4, t.leafOrder);
      d.queue.writeBuffer(this.parentBuf, 0, t.leafParent);
      d.queue.writeBuffer(this.parentBuf, n * 4, t.nodeParent);
      this.topo = list; this.built_n = n;
    } finally { this.topoBusy = false; }
  }

  async countRays(fn) {
    const d = this.device, enc = d.createCommandEncoder();
    enc.clearBuffer(this.rayCount);
    fn(enc);
    const rb = d.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyBufferToBuffer(this.rayCount, 0, rb, 0, 16);
    d.queue.submit([enc.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const n = new Uint32Array(rb.getMappedRange())[0]; rb.unmap(); rb.destroy();
    return n;
  }

  async bench({ width = 1280, height = 720, reps = 9, aoRadius = 1, rays = 1, tlas = this.tlasMode || 'lbvh', minSize = this.minSize || 0 } = {}) {
    this.minSize = minSize;
    this.gather();
    await this.idle();
    this.gather();
    if (!this.ready()) return { error: 'nothing to trace' };
    const cam = this.lastCam;
    if (!cam) return { error: 'no frame rendered yet' };
    this.ensureTarget(width, height);
    const out = { size: [width, height], instances: this.n, sceneTriangles: this.sceneTriangles(), blasTriangles: this.stats.triangles };
    const full = await this.time((enc, ts) => this.encodeBuild(enc, { full: true, ts }), reps);
    const refit = await this.time((enc, ts) => this.encodeBuild(enc, { full: false, ts }), reps);
    out.tlas = { mode: tlas, rebuildMs: full.ms, refitMs: refit.ms, rebuildPasses: full.passes, method: full.method, check: await this.validate() };
    if (tlas === 'sah') {
      await this.sahTopology();
      out.tlas.sahTopologyMs = this.stats.sahMs;
      out.tlas.check = await this.validate(false);
    }
    const kinds = [['primary', KIND.primary, 'primary'], ['diffuse', KIND.diffuse, 'secondary'], ['ao', KIND.ao, 'secondary'], ['shadow', KIND.shadow, 'secondary']];
    out.rays = {};
    for (const [name, kind, entry] of kinds) {
      this.writeTrace(cam, width, height, { mode: 5, kind, rays, aoRadius, frame: 7 });
      const count = await this.countRays((enc) => this.encodeTrace(enc, entry));
      const t = await this.time((enc, ts) => this.encodeTrace(enc, entry, ts), reps);
      const n = count * (entry === 'secondary' ? rays : 1);
      out.rays[name] = { ms: t.ms, rays: n, mraysPerSecond: t.ms > 0 ? +(n / t.ms / 1000).toFixed(1) : 0 };
    }
    if (aoRadius) out.rays.ao.radius = aoRadius;
    out.memory = this.memory();
    out.build = this.info().build;
    return out;
  }
}
