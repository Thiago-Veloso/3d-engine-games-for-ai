import { RT_BUILD_WGSL, RT_TRACE_WGSL, RT_BLIT_WGSL, RT_SKIN_WGSL, RT_INST_VEC4, RT_MASK, rtHookWGSL } from './shaders/raytrace.js';
import { vertexLayout, VERTEX_BASE, VERTEX_EXTRA, MATERIAL_FIELDS, materialWGSL } from './layouts.js';
import { vertexHook } from './shaders/mesh.js';
import { buildBVH } from './bvh-worker.js';
import { castsShadow } from './visibility.js';
import { rtLighting } from './rt-lighting.js';
import { rtReflect } from './rt-reflect.js';
import { rtSurface } from './rt-surface.js';
import { rtGI } from './rt-gi.js';
import { pathTracing } from './pathtrace.js';
import { rtIrradiance } from './rt-irradiance.js';

export const RT_VIEWS = { rt: 0, rtdepth: 1, rtheat: 2, rtao: 3, rtshadow: 4 };
const KIND = { primary: 0, diffuse: 1, ao: 2, shadow: 3 };
const SU = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
const READBACK_BYTES = 48 * 1024 * 1024;
const PARAM_STRIDE = 256;
const JOB_STRIDE = 64;
const NO_SLOT = 0xffff;
const nextPow2 = (x) => { let p = 512; while (p < x) p *= 2; return p; };
const sameList = (a, b) => { if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

const ATLAS_WGSL = /* wgsl */`
struct Fill { lod: vec4f };
@group(0) @binding(0) var albedoTex: texture_2d_array<f32>;
@group(0) @binding(1) var ormTex: texture_2d_array<f32>;
@group(0) @binding(2) var emissiveTex: texture_2d_array<f32>;
@group(0) @binding(3) var samp: sampler;
@group(0) @binding(4) var<uniform> F: Fill;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: VO; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o;
}
struct FO { @location(0) albedo: vec4f, @location(1) surf: vec4f };
@fragment fn fs(v: VO) -> FO {
  var o: FO;
  o.albedo = textureSampleLevel(albedoTex, samp, v.uv, 0, F.lod.x);
  let orm = textureSampleLevel(ormTex, samp, v.uv, 0, F.lod.y);
  let e = textureSampleLevel(emissiveTex, samp, v.uv, 0, F.lod.z).rgb;
  o.surf = vec4f(orm.x, orm.y, orm.z, max(e.r, max(e.g, e.b)));
  return o;
}
`;

export class RayTracer {
  constructor(r) {
    this.r = r; this.device = r.device;
    this.blas = new Map(); this.entries = []; this.queue = []; this.pending = 0; this.waiters = [];
    this.nodes = { buf: null, used: 0, cap: 0, stride: 32, label: 'rt blas nodes' };
    this.tris = { buf: null, used: 0, cap: 0, stride: 48, label: 'rt triangles' };
    this.attrs = { buf: null, used: 0, cap: 0, stride: 24, label: 'rt triangle attributes' };
    this.skinVerts = { buf: null, used: 0, cap: 0, stride: 4, label: 'rt skin vertices' };
    this.skinTris = { buf: null, used: 0, cap: 0, stride: 16, label: 'rt skin triangles' };
    this.skinLinks = { buf: null, used: 0, cap: 0, stride: 4, label: 'rt skin links' };
    this.table = new Uint32Array(8 * 64); this.tableF = new Float32Array(this.table.buffer); this.tableCount = 0;
    this.blasVersion = 0; this.metaVersion = -1;
    this.list = new Uint32Array(0); this.n = 0; this.listVersion = 0; this.framesSinceBuild = 0;
    this.stats = { blasBuilt: 0, workerMs: 0, wallMs: 0, triangles: 0, firstQueued: 0, lastDone: 0, maxDepth: 0, leaves: 0, readbackMs: 0, sahMs: 0, sahBuilds: 0, skinned: 0, skinTriangles: 0 };
    this.rebuildEvery = 30; this.frameNo = 0; this.tlasMode = 'auto'; this.sahEvery = 120;
    this.workers = [];
    this.skinCopies = new Map(); this.skinJobs = []; this.hookJobs = []; this.hookStatic = []; this.hookPipes = new Map(); this.deformHooks = true; this.windStatic = []; this.windRange = 30; this.windCopies = 128; this.patches = new Uint32Array(0); this.entryVersion = 0;
    this.matSlots = new Map(); this.slotMats = []; this.slotVersion = 0; this.atlasSize = 256; this.allMaterials = false;
    this.compiled = this.initPipelines();
    this.initLighting();
    this.initReflect();
    this.initGI();
    this.initSurface();
  }

  initPipelines() {
    const d = this.device, C = GPUShaderStage.COMPUTE;
    const st = (b, type = 'storage') => ({ binding: b, visibility: C, buffer: { type } });
    this.buildLayout = d.createBindGroupLayout({ label: 'rt build', entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform', hasDynamicOffset: true } },
      st(1, 'read-only-storage'), st(2, 'read-only-storage'), st(3), st(4), st(5), st(6), st(7), st(8, 'read-only-storage')] });
    this.coreEntries = [st(1, 'read-only-storage'), st(2, 'read-only-storage'), st(3, 'read-only-storage'), st(4, 'read-only-storage'), st(5, 'read-only-storage'), st(6, 'read-only-storage'),
      { binding: 7, visibility: C, texture: { sampleType: 'float', viewDimension: '2d-array' } }, { binding: 8, visibility: C, sampler: { type: 'filtering' } }];
    this.traceLayout = d.createBindGroupLayout({ label: 'rt trace', entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } }, ...this.coreEntries, st(9),
      { binding: 10, visibility: C, storageTexture: { access: 'write-only', format: 'rgba8unorm' } }, st(11)] });
    this.skinLayout = d.createBindGroupLayout({ label: 'rt skin', entries: [
      st(0, 'read-only-storage'), st(1, 'read-only-storage'), st(2, 'read-only-storage'), st(3, 'read-only-storage'), st(4, 'read-only-storage'), st(5), st(6), st(7)] });
    const bm = this.r.compile(RT_BUILD_WGSL, 'rt build'), tm = this.r.compile(RT_TRACE_WGSL, 'rt trace'), sm = this.r.compile(RT_SKIN_WGSL, 'rt skin');
    const bpl = d.createPipelineLayout({ bindGroupLayouts: [this.buildLayout] }), tpl = d.createPipelineLayout({ bindGroupLayouts: [this.traceLayout] }), spl = d.createPipelineLayout({ bindGroupLayouts: [this.skinLayout] });
    const r = this.r, later = r.asyncPipelines !== false && r.pipelinesReady && r.live?.() && !r.toolRender, waits = [];
    const make = (set, kind, desc) => { if (!later) return set(d[`create${kind}Pipeline`](desc)); waits.push(d[`create${kind}PipelineAsync`](desc).then(set)); };
    this.pipes = {};
    for (const e of ['bounds', 'morton', 'sortLocal', 'sortGlobal', 'hierarchy', 'refit']) make((p) => (this.pipes[e] = p), 'Compute', { label: 'rt ' + e, layout: bpl, compute: { module: bm, entryPoint: e } });
    for (const e of ['primary', 'secondary']) make((p) => (this.pipes[e] = p), 'Compute', { label: 'rt ' + e, layout: tpl, compute: { module: tm, entryPoint: e } });
    for (const e of ['skinTris', 'skinRefit']) make((p) => (this.pipes[e] = p), 'Compute', { label: 'rt ' + e, layout: spl, compute: { module: sm, entryPoint: e } });
    const blit = this.r.compile(RT_BLIT_WGSL, 'rt blit');
    make((p) => (this.blitPipe = p), 'Render', { label: 'rt blit', layout: 'auto', vertex: { module: blit, entryPoint: 'vs' }, fragment: { module: blit, entryPoint: 'fs', targets: [{ format: this.r.gpu.format }] }, primitive: { topology: 'triangle-list' } });
    const am = this.r.compile(ATLAS_WGSL, 'rt material atlas');
    make((p) => (this.fillPipe = p), 'Render', { label: 'rt material atlas', layout: 'auto', vertex: { module: am, entryPoint: 'vs' },
      fragment: { module: am, entryPoint: 'fs', targets: [{ format: 'rgba8unorm-srgb' }, { format: 'rgba8unorm' }] }, primitive: { topology: 'triangle-list' } });
    this.fillBuf = this.r.gpu.uniform(16, 'rt atlas fill');
    this.traceParams = this.r.gpu.uniform(112, 'rt trace params');
    this.blitBuf = this.r.gpu.uniform(16, 'rt blit');
    this.rayCount = d.createBuffer({ size: 16, usage: SU, label: 'rt ray count' });
    this.sampler = this.r.gpu.sampler({ magFilter: 'linear', minFilter: 'linear' });
    this.atlasSampler = d.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
    this.jobBuf = d.createBuffer({ size: JOB_STRIDE * 64, usage: SU, label: 'rt skin jobs' });
    this.matBuf = d.createBuffer({ size: 64 * 64, usage: SU, label: 'rt materials' });
    this.ensureAtlas(16);
    return Promise.all(waits);
  }

  worker(i) {
    if (!this.workers[i]) {
      const w = new Worker(new URL('./bvh-worker.js', import.meta.url), { type: 'module' });
      w.onmessage = (e) => (e.data.tlas ? this.tlasBuilt(e.data) : this.built(e.data));
      w.onerror = (e) => { console.error('bvh worker', e.message); };
      this.workers[i] = w;
    }
    return this.workers[i];
  }
  workerCount() { return Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2)); }

  entryFor(mesh, skin = false) {
    const e = this.blas.get(mesh);
    if (e) return e.ready ? e : null;
    if (!mesh || mesh.destroyed || !mesh.indexCount || !mesh.vb) return null;
    this.blas.set(mesh, { mesh, ready: false, skin });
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
      jobs.push({ mesh, stride, vs, is, ibytes, skin: !!this.blas.get(mesh)?.skin }); bytes += vbytes + ibytes;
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
        (this.jobs || (this.jobs = new Map())).set(id, { mesh: j.mesh, stride: j.stride });
        if (this.inline) { const r = buildBVH(vertices, j.stride, new Uint32Array(indices), { maxLeaf: 4, skin: j.skin }); if (j.skin) r.vertices = vertices; this.built({ id, ...r }); return; }
        this.worker(id % this.workerCount()).postMessage({ id, vertices, stride: j.stride, indices, maxLeaf: 4, skin: j.skin }, [vertices, indices]);
      }).catch((err) => { this.pending--; this.blas.delete(j.mesh); console.error('rt readback', err); this.settle(); });
    }
  }

  tableEntry(index, nf, root, triCount) {
    if (this.table.length < (index + 1) * 8) { const t = new Uint32Array(Math.max(this.table.length * 2, (index + 1) * 8)); t.set(this.table); this.table = t; this.tableF = new Float32Array(t.buffer); }
    const o = index * 8;
    this.tableF[o] = nf[0]; this.tableF[o + 1] = nf[1]; this.tableF[o + 2] = nf[2]; this.table[o + 3] = root;
    this.tableF[o + 4] = nf[4]; this.tableF[o + 5] = nf[5]; this.tableF[o + 6] = nf[6]; this.table[o + 7] = triCount;
  }

  appendBlas(nodesRel, trisData, attrsData, nodeCount, triCount, at = null) {
    const nb = at ? at.nodeBase : this.nodes.used, tb = at ? at.triBase : this.tris.used;
    const nodes = nodesRel.slice(0), nu = new Uint32Array(nodes);
    for (let k = 0; k < nodeCount; k++) nu[k * 8 + 3] += nu[k * 8 + 7] ? tb : nb;
    if (at) {
      this.device.queue.writeBuffer(this.nodes.buf, nb * 32, nodes);
      this.device.queue.writeBuffer(this.tris.buf, tb * 48, trisData);
    } else {
      this.append(this.nodes, nodes, nodeCount);
      this.append(this.tris, trisData, triCount);
      this.append(this.attrs, attrsData, triCount);
    }
    return { nodeBase: nb, triBase: tb };
  }

  built(msg) {
    const job = this.jobs.get(msg.id); this.jobs.delete(msg.id);
    const mesh = job.mesh;
    this.pending--;
    const e = this.blas.get(mesh);
    if (!e || mesh.destroyed) { this.settle(); return; }
    const { nodeBase, triBase } = this.appendBlas(msg.nodes, msg.tris, msg.attrs, msg.nodeCount, msg.triCount);
    const index = this.tableCount++;
    const nf = new Float32Array(msg.nodes);
    this.tableEntry(index, nf, nodeBase, msg.triCount);
    Object.assign(e, { ready: true, index, root: nodeBase, triBase, nodeCount: msg.nodeCount, triCount: msg.triCount, ms: msg.ms, depth: msg.depth, box: nf.slice(0, 8) });
    if (msg.skin) this.skinSource(e, msg, job.stride);
    if (!this.entries.includes(e)) this.entries.push(e);
    this.entryVersion++;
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
      enc.copyBufferToBuffer(store.buf, 0, buf, 0, Math.ceil(store.used * store.stride / 4) * 4);
      this.device.queue.submit([enc.finish()]);
      store.buf.destroy();
    }
    store.buf = buf; store.cap = buf.size;
    this.bindVersion = (this.bindVersion || 0) + 1;
  }
  append(store, data, count) {
    this.grow(store, count);
    this.device.queue.writeBuffer(store.buf, store.used * store.stride, data);
    store.used += count;
  }

  skinSource(e, msg, stride) {
    const sw = stride / 4, attrs = e.mesh.attributes || [];
    let off = VERTEX_BASE.reduce((a, x) => a + x.floats, 0), jointsAt = -1, weightsAt = -1;
    for (const name of attrs) { if (name === 'joints') jointsAt = off; if (name === 'weights') weightsAt = off; off += VERTEX_EXTRA[name].floats; }
    if (jointsAt < 0 || weightsAt < 0) jointsAt = weightsAt = -1;
    const verts = new Float32Array(msg.vertices), tris = new Uint32Array(msg.skin.tris), parents = new Uint32Array(msg.skin.parents), leaves = new Uint32Array(msg.skin.leaves);
    const srcVert = this.skinVerts.used, srcTri = this.skinTris.used, srcParent = this.skinLinks.used;
    this.append(this.skinVerts, verts, verts.length);
    this.append(this.skinTris, tris, msg.triCount);
    this.append(this.skinLinks, parents, parents.length);
    const srcLeaf = this.skinLinks.used;
    this.append(this.skinLinks, leaves, leaves.length);
    e.skinSrc = { nodesRel: msg.nodes, trisData: msg.tris, attrsData: msg.attrs, srcVert, srcTri, srcParent, srcLeaf, leafCount: leaves.length, stride: sw, jointsAt, weightsAt, free: [] };
  }

  skinCopy(e, key, base = 0) {
    let c = this.skinCopies.get(key);
    if (!c) {
      const s = e.skinSrc, reuse = s.free.pop();
      let at;
      if (reuse) { at = this.appendBlas(s.nodesRel, s.trisData, s.attrsData, e.nodeCount, e.triCount, reuse); at.index = reuse.index; }
      else { at = this.appendBlas(s.nodesRel, s.trisData, s.attrsData, e.nodeCount, e.triCount); at.index = this.tableCount++; }
      this.tableEntry(at.index, e.box, at.nodeBase, e.triCount);
      c = { e, base, key, ...at };
      this.skinCopies.set(key, c);
      this.blasVersion++;
    }
    c.seen = this.frameNo;
    return c;
  }
  releaseSkins() {
    for (const [key, c] of this.skinCopies) if (this.frameNo - c.seen > 60) { c.e.skinSrc.free.push({ nodeBase: c.nodeBase, triBase: c.triBase, index: c.index }); this.skinCopies.delete(key); }
  }

  ensureAtlas(layers) {
    const max = this.device.limits.maxTextureArrayLayers || 256;
    layers = Math.min(max, layers);
    if (this.atlas && this.atlas.layers >= layers) return;
    const S = this.atlasSize, d = this.device, U = GPUTextureUsage;
    const mk = (format, label) => d.createTexture({ size: [S, S, layers], format, usage: U.RENDER_ATTACHMENT | U.TEXTURE_BINDING | U.COPY_SRC | U.COPY_DST, label });
    const albedo = mk('rgba8unorm-srgb', 'rt material albedo'), surf = mk('rgba8unorm', 'rt material surface');
    if (this.atlas) {
      const enc = d.createCommandEncoder(), n = this.atlas.layers;
      enc.copyTextureToTexture({ texture: this.atlas.albedo }, { texture: albedo }, [S, S, n]);
      enc.copyTextureToTexture({ texture: this.atlas.surf }, { texture: surf }, [S, S, n]);
      d.queue.submit([enc.finish()]);
      this.atlas.albedo.destroy(); this.atlas.surf.destroy();
    }
    this.atlas = { albedo, surf, layers, view: albedo.createView({ dimension: '2d-array' }), surfView: surf.createView({ dimension: '2d-array' }) };
    this.bindVersion = (this.bindVersion || 0) + 1;
  }

  matSlot(mat) {
    let rec = this.matSlots.get(mat);
    if (rec) return rec.slot;
    const max = Math.min(NO_SLOT, this.device.limits.maxTextureArrayLayers || 256);
    if (this.slotMats.length >= max) return NO_SLOT;
    rec = { slot: this.slotMats.length, src: null };
    this.slotMats.push(mat); this.matSlots.set(mat, rec);
    this.ensureAtlas(Math.max(16, 2 ** Math.ceil(Math.log2(rec.slot + 1))));
    this.slotVersion++; this.matsVersion = -1;
    return rec.slot;
  }

  updateMaterials() {
    const r = this.r;
    if (this.matsVersion === r.materialVersion && !this.slotDirty) return;
    this.matsVersion = r.materialVersion; this.slotDirty = false;
    const n = this.slotMats.length, data = new Float32Array(Math.max(1, n) * 16);
    const views = [];
    this.slotMats.forEach((m, i) => {
      if (m.destroyed) return;
      let o = i * 16;
      for (const f of MATERIAL_FIELDS.slice(0, 4)) { data.set(f.pack(m.spec, m), o); o += 4; }
      const im = m.images || {}, src = [im.albedo || m.base?.[0], im.orm || m.base?.[2], im.emissive || r.defaults.albedo];
      const rec = this.matSlots.get(m);
      if (src[0] && (!rec.src || rec.src.some((t, k) => t !== src[k]))) { rec.src = src; views.push([i, src]); }
    });
    if (this.matBuf.size < data.byteLength) { this.matBuf.destroy(); this.matBuf = this.device.createBuffer({ size: data.byteLength * 2, usage: SU, label: 'rt materials' }); this.bindVersion = (this.bindVersion || 0) + 1; }
    this.device.queue.writeBuffer(this.matBuf, 0, data);
    if (views.length) this.fillAtlas(views);
  }

  fillAtlas(list) {
    const d = this.device, S = this.atlasSize, enc = d.createCommandEncoder({ label: 'rt material atlas' });
    const view = (t) => t.createView({ dimension: '2d-array', ...(t.viewFormat ? { format: t.viewFormat } : {}) });
    const lod = (t) => Math.max(0, Math.log2(Math.max(t.width, t.height) / S));
    for (const [slot, [a, o, e]] of list) {
      const buf = this.r.gpu.uniform(16, 'rt atlas fill');
      d.queue.writeBuffer(buf, 0, new Float32Array([lod(a), lod(o), lod(e), 0]));
      const bg = d.createBindGroup({ layout: this.fillPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: view(a) }, { binding: 1, resource: view(o) }, { binding: 2, resource: view(e) },
        { binding: 3, resource: this.sampler }, { binding: 4, resource: { buffer: buf } }] });
      const layer = (t) => t.createView({ dimension: '2d', baseArrayLayer: slot, arrayLayerCount: 1 });
      const pass = enc.beginRenderPass({ label: 'rt atlas layer', colorAttachments: [{ view: layer(this.atlas.albedo), loadOp: 'clear', storeOp: 'store', clearValue: [1, 1, 1, 1] }, { view: layer(this.atlas.surf), loadOp: 'clear', storeOp: 'store', clearValue: [1, 1, 0, 0] }] });
      pass.setPipeline(this.fillPipe); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
      (this.fillBufs || (this.fillBufs = [])).push(buf);
    }
    d.queue.submit([enc.finish()]);
    const bufs = this.fillBufs; this.fillBufs = [];
    d.queue.onSubmittedWorkDone().then(() => bufs.forEach((b) => b.destroy()));
    this.stats.atlasFills = (this.stats.atlasFills || 0) + list.length;
  }

  flagsOf(m) {
    let f = 0;
    const tinted = !!this.tintShadows && (m.transparent ? m.spec.castShadow !== false : this.tintShadows === 'leaves' && castsShadow(m) && (m.spec.translucency || 0) > 0);
    if (castsShadow(m)) f |= RT_MASK.shadow;
    if (tinted) f |= RT_MASK.tint; else if (castsShadow(m)) f |= RT_MASK.solid;
    if (!m.transparent) f |= RT_MASK.opaque; else f |= RT_MASK.transparent;
    if (m.doubleSided) f |= RT_MASK.twoSided;
    let slot = NO_SLOT;
    const textured = !!(m.hasTexture && m.baseTexture !== false) || !!m.images?.albedo;
    if (m.alpha && textured && this.alphaTest !== false) { slot = this.matSlot(m); if (slot !== NO_SLOT) f |= RT_MASK.alpha; }
    else if (this.allMaterials) slot = this.matSlot(m);
    return (f | (slot << 16)) >>> 0;
  }

  gather() {
    const r = this.r;
    const key = r.layoutVersion + '|' + this.entryVersion + '|' + this.slotVersion + '|' + (this.minSize || 0) + '|' + this.allMaterials + '|' + r.materialVersion + '|' + this.alphaTest + '|' + this.tintShadows;
    let staticChanged = false;
    if (this.staticKey !== key || this.staticGroupsRef !== r.staticGroups) {
      staticChanged = true;
      const out = [];
      this.hookStatic = []; this.windStatic = [];
      for (const g of r.staticGroups || []) {
        if (g.impPart || g.skin) continue;
        if (this.hooked(g.material)) { this.hookStatic.push(g); continue; }
        const e = this.entryFor(g.mesh); if (!e || this.small(e, g)) continue;
        const flags = this.flagsOf(g.material);
        if (this.windy(g.material)) this.windStatic.push({ g, pos: out.length / 3, flags });
        for (let s = g.first; s < g.first + g.count; s++) out.push(s, e.index, flags);
      }
      this.staticList = Uint32Array.from(out);
      this.staticKey = key; this.staticGroupsRef = r.staticGroups;
    }
    const dyn = this.dynScratch || (this.dynScratch = []);
    dyn.length = 0;
    this.skinJobs.length = 0; this.hookJobs.length = 0;
    let dynamic = 0;
    const copyFor = (e, mesh, s, material) => {
      if (!e.skin) { e.skin = true; this.queue.push(mesh); }
      if (!e.skinSrc) return -1;
      const c = this.skinCopy(e, mesh.id + ':h' + s);
      this.hookJobs.push({ c, slot: s, material });
      return c.index;
    };
    const bend = (g) => {
      const e = this.entryFor(g.mesh, true); if (!e || this.small(e, g)) return;
      const flags = this.flagsOf(g.material);
      for (let s = g.first; s < g.first + g.count; s++) {
        const ci = copyFor(e, g.mesh, s, g.material);
        dyn.push(s, ci < 0 ? e.index : ci, flags); dynamic++;
      }
    };
    for (const g of this.hookStatic) bend(g);
    const near = this.nearWind();
    for (const g of r.dynamicGroups || []) {
      if (g.skin) {
        const e = this.entryFor(g.mesh, true); if (!e || !e.skinSrc || e.skinSrc.jointsAt < 0) continue;
        const c = this.skinCopy(e, g.mesh.id + ':' + g.base, g.base);
        this.skinJobs.push(c);
        dyn.push(g.first, c.index, this.flagsOf(g.material)); dynamic++;
        continue;
      }
      if (this.hooked(g.material)) { bend(g); continue; }
      if (this.windy(g.material) && near.dyn(g)) {
        const e = this.entryFor(g.mesh, true); if (!e || this.small(e, g)) continue;
        const ci = copyFor(e, g.mesh, g.first, g.material);
        dyn.push(g.first, ci < 0 ? e.index : ci, this.flagsOf(g.material)); dynamic++;
        continue;
      }
      const e = this.entryFor(g.mesh); if (!e || this.small(e, g)) continue;
      dyn.push(g.first, e.index, this.flagsOf(g.material)); dynamic++;
    }
    const patch = this.patchScratch || (this.patchScratch = []);
    patch.length = 0;
    for (const [w, s] of near.list) {
      const e = this.entryFor(w.g.mesh); if (!e) continue;
      const ci = copyFor(e, w.g.mesh, s, w.g.material);
      if (ci >= 0) patch.push(w.pos + s - w.g.first, ci);
    }
    let patchChanged = patch.length !== this.patches.length;
    for (let i = 0; !patchChanged && i < patch.length; i++) if (patch[i] !== this.patches[i]) patchChanged = true;
    if (patchChanged) this.patches = Uint32Array.from(patch);
    this.dynamicCount = dynamic + (patch.length ? 1 : 0);
    const pd = this.prevDyn;
    let dynChanged = !pd || pd.length !== dyn.length;
    for (let i = 0; !dynChanged && i < dyn.length; i++) if (pd[i] !== dyn[i]) dynChanged = true;
    let changed = false;
    if (staticChanged || dynChanged || patchChanged || !this.listVersion) {
      let sl = this.staticList;
      if (this.patches.length) { sl = sl.slice(); const P = this.patches; for (let i = 0; i < P.length; i += 2) sl[P[i] * 3 + 1] = P[i + 1]; }
      let n = (sl.length + dyn.length) / 3;
      const words = n === 1 ? 6 : n * 3, list = new Uint32Array(words);
      list.set(sl); for (let i = 0; i < dyn.length; i++) list[sl.length + i] = dyn[i];
      if (n === 1) { list.copyWithin(3, 0, 3); n = 2; }
      changed = !sameList(this.list, list) || !this.listVersion;
      if (changed) { this.list = list; this.listVersion = (this.listVersion || 0) + 1; }
      this.n = n;
      if (dynChanged) this.prevDyn = Uint32Array.from(dyn);
    }
    this.listChanged = changed;
    this.updateMaterials();
    this.writeMeta();
  }

  hooked(m) { return !!(this.deformHooks && m?.spec?.shader?.vertex); }
  windy(m) { return !!(this.deformWind !== false && this.windRange > 0 && m?.spec?.wind > 0 && !this.hooked(m)); }
  nearWind() {
    const c = this.camNow || [0, 0, 0], R2 = this.windRange * this.windRange, sd = this.r.staticData, cand = this.windCand || (this.windCand = []);
    cand.length = 0;
    for (const w of this.windStatic) {
      const g = w.g;
      for (let s = g.first; s < g.first + g.count; s++) {
        const o = s * 16, dx = sd[o + 12] - c[0], dy = sd[o + 13] - c[1], dz = sd[o + 14] - c[2], d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < R2) cand.push([d2, w, s]);
      }
    }
    if (cand.length > this.windCopies) { cand.sort((a, b) => a[0] - b[0]); cand.length = this.windCopies; }
    let budget = this.windCopies - cand.length;
    const list = cand.map(([, w, s]) => [w, s]);
    return { list, dyn: (g) => { if (budget <= 0) return false; const p = g.center, d2 = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d2 >= R2) return false; budget--; return true; } };
  }

  hookPipe(m) {
    const sh = m.spec.shader?.vertex ? m.spec.shader : null, key = sh ? m.shaderKey || sh.vertex : 'wind';
    let h = this.hookPipes.get(key);
    if (!h) {
      h = { pipe: null };
      this.hookPipes.set(key, h);
      const code = rtHookWGSL(materialWGSL(), vertexHook(sh ? { vertex: sh.vertex, functions: sh.functions || '' } : { vertex: '', functions: '' }));
      this.device.createComputePipelineAsync({ label: 'rt hook ' + (m.spec.name || ''), layout: 'auto', compute: { module: this.r.compile(code, 'rt hook'), entryPoint: 'hookTris' } })
        .then((p) => { h.pipe = p; }).catch((err) => { h.failed = true; console.error('rt hook', err); });
    }
    return h.pipe;
  }

  writeMeta() {
    const tableWords = this.table.length, words = tableWords + this.list.length;
    if (!this.meta || this.meta.size < words * 4 || this.metaTableWords !== tableWords) {
      this.meta?.destroy();
      this.meta = this.device.createBuffer({ size: Math.max(256, Math.ceil(words * 1.5) * 4), usage: SU, label: 'rt meta' });
      this.metaTableWords = tableWords; this.metaVersion = -1; this.buildBG = null; this.paramsM = 0; this.listWritten = -1;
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
      this.buildBG = null; this.bindVersion = (this.bindVersion || 0) + 1;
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
    if (!this.buildBG || this.buildBG.inst !== inst || this.buildBG.version !== this.bindVersion) {
      const B = (b, buffer, size) => ({ binding: b, resource: { buffer, ...(size ? { size } : {}) } });
      this.buildBG = d.createBindGroup({ layout: this.buildLayout, entries: [B(0, this.paramBuf, 32), B(1, inst), B(2, this.meta), B(3, this.instBuf), B(4, this.sortBuf), B(5, this.tlasBuf), B(6, this.parentBuf), B(7, this.counterBuf), B(8, this.nodes.buf)] });
      this.buildBG.inst = inst; this.buildBG.version = this.bindVersion;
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

  encodeSkin(enc, ts = null) {
    const skins = this.skinJobs, hooks = [];
    for (const j of this.hookJobs) if (this.hookPipe(j.material)) hooks.push(j);
    if (!skins.length && !hooks.length) return;
    hooks.sort((a, b) => a.material.id - b.material.id);
    const jobs = [...skins, ...hooks.map((j) => j.c)];
    const d = this.device;
    if (this.jobBuf.size < jobs.length * JOB_STRIDE) { this.jobBuf.destroy(); this.jobBuf = d.createBuffer({ size: jobs.length * 2 * JOB_STRIDE, usage: SU, label: 'rt skin jobs' }); this.skinBG = null; this.jobVersion = (this.jobVersion || 0) + 1; }
    let counters = 0;
    const data = new Uint32Array(jobs.length * JOB_STRIDE / 4);
    jobs.forEach((c, i) => {
      const s = c.e.skinSrc, slot = i >= skins.length ? hooks[i - skins.length].slot : c.base;
      data.set([c.triBase, c.e.triCount, c.nodeBase, s.srcVert, s.srcTri, s.srcParent, s.srcLeaf, s.leafCount, slot, s.stride, s.jointsAt, s.weightsAt, counters, c.e.nodeCount], i * JOB_STRIDE / 4);
      counters += c.e.nodeCount;
    });
    d.queue.writeBuffer(this.jobBuf, 0, data);
    if (!this.skinCounters || this.skinCounters.size < counters * 4) { this.skinCounters?.destroy(); this.skinCounters = d.createBuffer({ size: Math.max(256, Math.ceil(counters * 1.5) * 4), usage: SU, label: 'rt skin counters' }); this.skinBG = null; }
    const pal = this.r.paletteBuffer || this.dummyPalette || (this.dummyPalette = d.createBuffer({ size: 256, usage: SU, label: 'rt no palette' }));
    if (!this.skinBG || this.skinBG.version !== this.bindVersion || this.skinBG.pal !== pal) {
      const B = (b, buffer, size) => ({ binding: b, resource: { buffer, ...(size ? { size } : {}) } });
      this.skinBG = d.createBindGroup({ layout: this.skinLayout, entries: [B(0, this.jobBuf), B(1, pal), B(2, this.skinVerts.buf), B(3, this.skinTris.buf), B(4, this.skinLinks.buf), B(5, this.tris.buf), B(6, this.nodes.buf), B(7, this.skinCounters)] });
      this.skinBG.version = this.bindVersion; this.skinBG.pal = pal;
    }
    enc.clearBuffer(this.skinCounters, 0, Math.ceil(counters * 4 / 4) * 4);
    const p = enc.beginComputePass({ label: 'rt skin', timestampWrites: ts?.('skin') });
    let maxTri = 0, maxLeaf = 0;
    for (const c of skins) maxTri = Math.max(maxTri, c.e.triCount);
    for (const c of jobs) maxLeaf = Math.max(maxLeaf, c.e.skinSrc.leafCount);
    if (skins.length) { p.setBindGroup(0, this.skinBG); p.setPipeline(this.pipes.skinTris); p.dispatchWorkgroups(Math.ceil(maxTri / 64), skins.length); }
    for (let i = 0; i < hooks.length;) {
      const m = hooks[i].material; let k = i, tri = 0;
      while (k < hooks.length && hooks[k].material === m) { tri = Math.max(tri, hooks[k].c.e.triCount); k++; }
      const g = this.hookGroups(m);
      d.queue.writeBuffer(g.params, 0, new Float32Array([...this.r.origin, this.r.time, ...(this.windNow || [0, 0, 0, 0])]));
      d.queue.writeBuffer(g.params, 32, new Uint32Array([skins.length + i, 0, 0, 0]));
      p.setPipeline(this.hookPipe(m)); p.setBindGroup(0, g.bg0); p.setBindGroup(1, g.bg1); p.dispatchWorkgroups(Math.ceil(tri / 64), k - i);
      i = k;
    }
    p.setBindGroup(0, this.skinBG); p.setPipeline(this.pipes.skinRefit); p.dispatchWorkgroups(Math.ceil(maxLeaf / 64), jobs.length);
    p.end();
    this.stats.skinned = skins.length; this.stats.skinTriangles = skins.reduce((a, c) => a + c.e.triCount, 0);
    const hk = hooks.filter((j) => j.material.spec.shader?.vertex), wd = hooks.filter((j) => !j.material.spec.shader?.vertex);
    this.stats.hooked = hk.length; this.stats.hookTriangles = hk.reduce((a, j) => a + j.c.e.triCount, 0);
    this.stats.wind = wd.length; this.stats.windTriangles = wd.reduce((a, j) => a + j.c.e.triCount, 0);
  }

  hookGroups(m) {
    const d = this.device, pipe = this.hookPipe(m), inst = this.r.instanceBuffer;
    const cache = this.hookBGs || (this.hookBGs = new Map());
    let g = cache.get(m);
    if (g && g.pipe === pipe && g.version === this.bindVersion && g.inst === inst && g.jobs === this.jobBuf && g.buf === m.buffer) return g;
    const params = g?.params || d.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'rt hook params' });
    const B = (b, buffer) => ({ binding: b, resource: { buffer } });
    g = { pipe, params, version: this.bindVersion, inst, jobs: this.jobBuf, buf: m.buffer,
      bg0: d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [B(0, this.jobBuf), B(1, inst), B(2, this.skinVerts.buf), B(3, this.skinTris.buf), B(5, this.tris.buf), B(8, params)] }),
      bg1: d.createBindGroup({ layout: pipe.getBindGroupLayout(1), entries: [B(0, m.buffer)] }) };
    cache.set(m, g);
    return g;
  }

  update(enc, f) {
    if (this.updatedFrame === this.r.frameNo) return this.ready();
    this.updatedFrame = this.r.frameNo;
    this.frameNo++;
    this.pump();
    this.camNow = f.camPos; this.windNow = f.env ? this.r.windVec(f.env) : null;
    this.gather();
    this.releaseSkins();
    this.lastCam = this.camera(f);
    if (!this.ready()) return false;
    this.encodeSkin(enc);
    let full;
    const fresh = this.tlasMode !== 'lbvh' && this.topoFresh();
    if (fresh) {
      full = false;
      if (this.dynamicCount && ++this.topoAge >= this.sahEvery) this.requestTopology();
    } else {
      full = this.listChanged || this.built_n !== this.n || ++this.framesSinceBuild >= this.rebuildEvery;
      if (full) this.framesSinceBuild = 0;
      if (this.tlasMode !== 'lbvh' && (this.listChanged || !this.topoBusy)) this.requestTopology();
    }
    const moving = this.skinJobs.length > 0 || this.hookJobs.length > 0;
    const key = (this.r.instanceVersion || 0) + '|' + this.listVersion + '|' + this.n + '|' + (fresh ? 's' + this.topoVersion + ':' + this.built_n : 'l') + '|' + this.bindVersion + '|' + this.r.origin.join();
    this.tlasKind = fresh ? 'sah' : 'lbvh';
    if (!moving && key === this.builtKey && !this.listChanged && this.built_n === this.n) { this.stats.idleUpdates = (this.stats.idleUpdates || 0) + 1; return true; }
    this.encodeBuild(enc, { full });
    this.builtKey = key;
    return true;
  }

  requestTopology() {
    if (this.topoBusy || this.n < 3) return;
    this.topoBusy = true; this.topoAge = 0;
    const list = this.list, n = this.n, ver = this.listVersion;
    (this.r.afterSubmit || (this.r.afterSubmit = [])).push(() => this.readTopology(list, n, ver));
  }
  topoFresh() { return !!this.topo && this.topoVersion === this.listVersion && this.topoN === this.n; }
  async readTopology(list, n, ver) {
    const d = this.device, bytes = n * RT_INST_VEC4 * 16;
    const rb = d.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
      const enc = d.createCommandEncoder();
      enc.copyBufferToBuffer(this.instBuf, 0, rb, 0, bytes);
      d.queue.submit([enc.finish()]);
      await rb.mapAsync(GPUMapMode.READ);
      const f = new Float32Array(rb.getMappedRange()), boxes = new Float32Array(n * 6);
      for (let i = 0; i < n; i++) { const o = i * RT_INST_VEC4 * 4; boxes.set(f.subarray(o + 16, o + 19), i * 6); boxes.set(f.subarray(o + 20, o + 23), i * 6 + 3); }
      rb.unmap();
      if (this.listVersion !== ver) { this.topoBusy = false; return; }
      this.topoReq = { list, n, ver, t0: performance.now() };
      const id = this.nextId = (this.nextId || 0) + 1;
      this.topoReq.id = id;
      this.worker(0).postMessage({ id, tlas: true, boxes: boxes.buffer, n }, [boxes.buffer]);
    } catch (err) { this.topoBusy = false; console.error('rt top level', err); }
    finally { rb.destroy(); }
  }
  tlasBuilt(msg) {
    const req = this.topoReq; this.topoBusy = false;
    if (!req || req.id !== msg.id || this.listVersion !== req.ver || this.n !== req.n) return;
    const d = this.device, n = req.n, m = nextPow2(n);
    this.ensureBuild();
    const child = new Uint32Array(msg.child), words = new Uint32Array((n - 1) * 16);
    for (let i = 0; i < n - 1; i++) { words[i * 16 + 3] = child[i * 2]; words[i * 16 + 7] = child[i * 2 + 1]; }
    d.queue.writeBuffer(this.tlasBuf, 0, words);
    d.queue.writeBuffer(this.sortBuf, m * 4, new Uint32Array(msg.leafOrder));
    d.queue.writeBuffer(this.parentBuf, 0, new Uint32Array(msg.leafParent));
    d.queue.writeBuffer(this.parentBuf, n * 4, new Uint32Array(msg.nodeParent));
    this.topo = req.list; this.topoVersion = req.ver; this.topoN = n; this.built_n = n;
    this.stats.sahMs = +msg.ms.toFixed(1); this.stats.sahWallMs = +(performance.now() - req.t0).toFixed(1); this.stats.sahBuilds++;
  }

  coreBindings() {
    const B = (b, buffer) => ({ binding: b, resource: { buffer } });
    return [B(1, this.tlasBuf), B(2, this.instBuf), B(3, this.nodes.buf), B(4, this.tris.buf), B(5, this.attrs.buf), B(6, this.matBuf),
      { binding: 7, resource: this.atlas.view }, { binding: 8, resource: this.atlasSampler }];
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
    if (this.traceBG && this.traceBG.target === this.target && this.traceBG.version === this.bindVersion) return this.traceBG;
    const B = (b, buffer) => ({ binding: b, resource: { buffer } });
    this.traceBG = this.device.createBindGroup({ layout: this.traceLayout, entries: [B(0, this.traceParams), ...this.coreBindings(), B(9, this.target.hits), { binding: 10, resource: this.target.view }, B(11, this.rayCount)] });
    this.traceBG.target = this.target; this.traceBG.version = this.bindVersion;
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
    const r = this.r, w = r.w, h = r.h, mode = RT_VIEWS[view] ?? 0;
    if (!this.update(enc, f) || !view) return;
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
    const blasBytes = this.nodes.used * 32 + tri * 48 + this.attrs.used * 24, tlasBytes = Math.max(0, this.n - 1) * 64 + this.n * (RT_INST_VEC4 * 16 + 8 + 12 + 4) + nextPow2(this.n) * 8;
    const skinBytes = this.skinVerts.used * 4 + this.skinTris.used * 16 + this.skinLinks.used * 4, atlasBytes = this.atlas ? this.atlasSize * this.atlasSize * 8 * this.atlas.layers : 0;
    return { blasMB: mb(blasBytes), nodesMB: mb(this.nodes.used * 32), trianglesMB: mb(tri * 48), attributesMB: mb(this.attrs.used * 24), tlasMB: mb(tlasBytes), skinMB: mb(skinBytes), materialAtlasMB: mb(atlasBytes),
      totalMB: mb(blasBytes + tlasBytes + skinBytes + atlasBytes), perMillionTrianglesMB: tri ? +((blasBytes / tri) * 1e6 / 1048576).toFixed(1) : 0, nodesPerTriangle: tri ? +(this.nodes.used / tri).toFixed(3) : 0 };
  }

  info() {
    const s = this.stats;
    let alpha = 0, shadowless = 0;
    for (let i = 2; i < this.list.length; i += 3) { if (this.list[i] & RT_MASK.alpha) alpha++; if (!(this.list[i] & RT_MASK.shadow)) shadowless++; }
    return { meshes: this.entries.length, pending: this.pending + this.queue.length, instances: this.n, triangles: s.triangles, nodes: this.nodes.used,
      sceneTriangles: this.sceneTriangles(), idleUpdates: s.idleUpdates || 0, alphaTested: alpha, noShadow: shadowless, materials: this.slotMats.length,
      skinned: { copies: s.skinned || 0, triangles: s.skinTriangles },
      hooked: { copies: s.hooked || 0, triangles: s.hookTriangles || 0 },
      wind: { copies: s.wind || 0, triangles: s.windTriangles || 0, range: this.windRange, max: this.windCopies },
      tlas: { kind: this.tlasKind || 'none', mode: this.tlasMode, sahBuilds: s.sahBuilds, sahWorkerMs: s.sahMs, sahWallMs: s.sahWallMs || 0, rebuildEvery: this.rebuildEvery, sahEvery: this.sahEvery },
      build: { workers: this.workerCount(), workerMs: +s.workerMs.toFixed(1), wallMs: +s.wallMs.toFixed(1), readbackMs: +s.readbackMs.toFixed(1), msPerMillionTriangles: s.triangles ? +(s.workerMs / s.triangles * 1e6).toFixed(0) : 0,
        maxDepth: s.maxDepth, avgLeafTriangles: s.leaves ? +(s.triangles / s.leaves).toFixed(2) : 0 },
      memory: this.memory(), lighting: this.lightingInfo?.() || null, reflections: this.reflectInfo?.() || null, gi: this.traceGIInfo?.() || null, surface: this.surfaceInfo?.() || null, ...(this.lastBench ? { bench: this.lastBench } : {}) };
  }
  sceneTriangles() {
    let t = 0;
    const tri = this.table;
    for (let i = 0; i < this.list.length; i += 3) t += tri[this.list[i + 1] * 8 + 7] || 0;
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
        if (names.length) {
          enc.resolveQuerySet(this.tq, 0, names.length * 2, this.tqResolve, 0);
          enc.copyBufferToBuffer(this.tqResolve, 0, this.tqRead, 0, names.length * 16);
        }
        d.queue.submit([enc.finish()]);
        if (!names.length) { await d.queue.onSubmittedWorkDone(); samples.push(0); continue; }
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
    const a = d.createBuffer({ size: tb, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), b = d.createBuffer({ size: ib, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyBufferToBuffer(this.tlasBuf, 0, a, 0, tb); enc.copyBufferToBuffer(this.instBuf, 0, b, 0, ib);
    d.queue.submit([enc.finish()]);
    await Promise.all([a.mapAsync(GPUMapMode.READ), b.mapAsync(GPUMapMode.READ)]);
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
    return { nodes: n - 1, leaves, distinctLeaves: seen.size, badBoxes: bad, sahCost: +(sah / root).toFixed(1) };
  }

  async waitTopology(timeoutMs = 20000) {
    const t0 = performance.now();
    while (!this.topoFresh() && performance.now() - t0 < timeoutMs) {
      if (!this.topoBusy) this.requestTopology();
      const cbs = this.r.afterSubmit || []; this.r.afterSubmit = []; cbs.forEach((fn) => fn());
      await new Promise((res) => setTimeout(res, 20));
    }
    return this.topoFresh();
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

  async bench({ width = 1280, height = 720, reps = 9, aoRadius = 1, rays = 1, tlas = this.tlasMode === 'lbvh' ? 'lbvh' : 'sah', minSize = this.minSize || 0 } = {}) {
    this.minSize = minSize;
    if (!this.lastCam) return { error: 'no frame rendered yet' };
    this.gather();
    await this.idle();
    this.gather();
    if (!this.ready()) return { error: 'nothing to trace' };
    const cam = this.lastCam;
    this.ensureTarget(width, height);
    const out = { size: [width, height], instances: this.n, sceneTriangles: this.sceneTriangles(), blasTriangles: this.stats.triangles, alphaTested: this.info().alphaTested };
    const skin = this.skinJobs.length ? await this.time((enc, ts) => this.encodeSkin(enc, ts), reps) : null;
    const full = await this.time((enc, ts) => this.encodeBuild(enc, { full: true, ts }), reps);
    const refit = await this.time((enc, ts) => this.encodeBuild(enc, { full: false, ts }), reps);
    out.tlas = { mode: tlas, lbvhRebuildMs: full.ms, refitMs: refit.ms, rebuildPasses: full.passes, method: full.method, lbvhCheck: await this.validate() };
    if (skin) out.skinRefitMs = skin.ms;
    if (tlas !== 'lbvh') {
      this.topo = null; this.topoBusy = false; this.requestTopology();
      const ok = await this.waitTopology();
      out.tlas.sahWorkerMs = this.stats.sahMs; out.tlas.sahWallMs = this.stats.sahWallMs;
      out.tlas.check = ok ? await this.validate(false) : { error: 'top level not built' };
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
    this.lastBench = out;
    return out;
  }
}

Object.assign(RayTracer.prototype, rtLighting, rtReflect, rtGI, pathTracing, rtIrradiance, rtSurface);
