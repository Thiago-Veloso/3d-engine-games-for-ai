// Renderer meshlets ("Nanite lite"): GPU culling of clusters for meshes whose material asks for it (`meshlets: true`).
// Each static (mesh, material) batch gets, every frame, three compute dispatches (shaders/meshlets.js: per copy a level of
// detail by projected error and the frustum, per cluster the frustum and the normal cone; indirect arguments; the
// surviving triangles written to an index buffer) and one drawIndexedIndirect in the prepass and the main pass, whose
// vertex shader pulls its vertex from storage (shaders/mesh.js `meshlet` variant). Shadows, reflections, debug views and
// dynamic copies draw the same meshes the usual way (their levels of detail chosen per cell on the CPU).
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { MESHLET_CULL_WGSL } from './shaders/meshlets.js';
import { HDR, DEPTH, GBUF, LINDEPTH, VELOCITY } from './resources.js';

const CLUSTER_WORDS = 12, PARAM_BYTES = 192, MAX_TRIS = 2_000_000; // index buffer cap per batch (24 MB)

export const meshlets = {
  /**
   * GPU geometry of a mesh's meshlets: levels [{ data, meshlets: { meshlets, vertices, triangles }, error }], level 0 the
   * mesh itself. One storage buffer of u32 words (layout in shaders/meshlets.js).
   */
  createMeshlets(levels, label) {
    const S = levels[0].data.stride || 12;
    let vWords = 0, clusters = 0, mv = 0, tris = 0;
    for (const l of levels) { vWords += l.data.vertices.length; clusters += l.meshlets.meshlets.length; mv += l.meshlets.vertices.length; tris += l.meshlets.triangles.length; }
    const clusterAt = vWords, mvAt = clusterAt + clusters * CLUSTER_WORDS, triAt = mvAt + mv, levelAt = triAt + tris;
    const words = new Uint32Array(levelAt + levels.length * 4), f = new Float32Array(words.buffer);
    let vBase = 0, vOff = 0, c = 0, mvOff = mvAt, triOff = triAt;
    levels.forEach((l, li) => {
      f.set(l.data.vertices, vOff);
      words.set([c, l.meshlets.meshlets.length, 0, 0], levelAt + li * 4); f[levelAt + li * 4 + 2] = l.error || 0;
      const mvStart = mvOff, triStart = triOff;
      for (let i = 0; i < l.meshlets.vertices.length; i++) words[mvOff++] = l.meshlets.vertices[i] + vBase;
      words.set(l.meshlets.triangles, triOff); triOff += l.meshlets.triangles.length;
      for (const m of l.meshlets.meshlets) {
        const o = clusterAt + c * CLUSTER_WORDS;
        f.set([...m.center, m.radius, ...m.axis, m.cutoff], o);
        words.set([mvStart + m.vertexOffset, m.vertexCount, triStart + m.triangleOffset, m.triangleCount], o + 8);
        c++;
      }
      vOff += l.data.vertices.length; vBase += l.data.vertices.length / S;
    });
    const buffer = this.gpu.buffer(words, GPUBufferUsage.STORAGE, 'meshlets ' + (label || ''));
    const info = this.gpu.uniform(16, 'meshlet info'); this.gpu.write(info, new Uint32Array([S, clusterAt, 0, 0]));
    return { buffer, info, stride: S, clusterAt, levelAt, levels: levels.length, clusters, maxTriangles: levels[0].data.triangles,
      clusterCounts: levels.map((l) => l.meshlets.meshlets.length), bytes: words.byteLength };
  },

  /** Whether the GPU path draws this frame (off in debug views and with skip 'meshlets' / ?meshlets=0). */
  meshletsActive() { return !this.debug && !this.skip.has('meshlets') && this.meshletsEnabled !== false; },

  /** Batches of the static copies of meshlet meshes, rebuilt with the static batches. */
  meshletBatches() {
    if (this.mlVersion === this.layoutVersion && this.mlBatches) return this.mlBatches;
    for (const b of this.mlBatches || []) for (const k of ['copies', 'params', 'counters', 'records', 'indices', 'args', 'read']) b[k]?.destroy();
    const byKey = new Map();
    for (const g of this.staticGroups || []) {
      const ml = g.mesh.meshletGPU;
      if (!ml || g.material.transparent || g.material.alpha || g.material.kind !== 'std') { g.meshlet = false; continue; }
      g.meshlet = true;
      const key = g.mesh.id + ':' + g.material.id;
      if (!byKey.has(key)) byKey.set(key, { mesh: g.mesh, material: g.material, ml, slots: [] });
      const b = byKey.get(key);
      for (let i = 0; i < g.count; i++) b.slots.push(g.first + i);
    }
    const d = this.device, list = [];
    for (const b of byKey.values()) {
      const n = b.slots.length;
      b.copies = this.gpu.buffer(new Uint32Array(b.slots), GPUBufferUsage.STORAGE, 'meshlet copies');
      const indexCap = Math.min(MAX_TRIS, b.ml.maxTriangles * n) * 3, recordCap = Math.min(1 << 24, Math.ceil(indexCap / 3 / 16) + 64);
      b.indexCap = indexCap; b.recordCap = recordCap;
      b.params = this.gpu.uniform(PARAM_BYTES, 'meshlet params');
      b.counters = d.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, label: 'meshlet counters' });
      b.records = d.createBuffer({ size: recordCap * 16, usage: GPUBufferUsage.STORAGE, label: 'meshlet records' });
      b.indices = d.createBuffer({ size: indexCap * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDEX, label: 'meshlet indices' });
      b.args = d.createBuffer({ size: 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_SRC, label: 'meshlet args' });
      b.read = d.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ, label: 'meshlet readback' });
      b.count = n;
      list.push(b);
    }
    this.mlBatches = list; this.mlVersion = this.layoutVersion; this.mlInstanceBuffer = null;
    return list;
  },

  /** Compute passes of this frame (main view): culling, arguments, index expansion per batch. */
  meshletPass(enc, f) {
    const batches = this.meshletBatches();
    if (!batches.length || !this.meshletsActive()) return;
    const d = this.device;
    if (!this.mlCull) {
      const mod = this.compile(MESHLET_CULL_WGSL, 'meshlet culling');
      const B = (type) => ({ visibility: GPUShaderStage.COMPUTE, buffer: { type } });
      this.mlCullLayout = d.createBindGroupLayout({ label: 'meshlet culling', entries: [B('uniform'), B('read-only-storage'), B('read-only-storage'), B('read-only-storage'), B('storage'), B('storage'), B('storage'), B('storage')].map((e, i) => ({ binding: i, ...e })) });
      const layout = d.createPipelineLayout({ bindGroupLayouts: [this.mlCullLayout] });
      this.mlCull = ['cull', 'finalize', 'expand'].map((entryPoint) => d.createComputePipeline({ label: 'meshlets ' + entryPoint, layout, compute: { module: mod, entryPoint } }));
    }
    if (this.mlInstanceBuffer !== this.instanceBuffer) { for (const b of batches) b.cullBG = null; this.mlInstanceBuffer = this.instanceBuffer; }
    const pxPerRad = (this.h / 2) / Math.tan((this.fov || 1.1) / 2), skip = this.skip;
    const pass = enc.beginComputePass({ label: 'meshlet culling', timestampWrites: this.tsw('meshlets') });
    for (const b of batches) {
      const p = new Float32Array(PARAM_BYTES / 4), u = new Uint32Array(p.buffer);
      f.planes.forEach((pl, i) => p.set(pl, i * 4));
      p.set([...f.camPos, pxPerRad], 24);
      p.set([1 / this.q.lodScale, skip.has('lod') ? 1 : 0, skip.has('cones') ? 1 : 0, skip.has('tiny') ? 0 : this.q.tinyPx], 28);
      u.set([b.count, b.ml.levelAt, b.ml.levels, b.recordCap], 32);
      u.set([b.indexCap, b.ml.clusterAt, 0, 0], 36);
      const bb = b.mesh.bounds; p.set([...bb.center, bb.radius], 40);
      this.gpu.write(b.params, p);
      this.gpu.write(b.counters, new Uint32Array(4));
      if (!b.cullBG) {
        const bg = (args) => d.createBindGroup({ layout: this.mlCullLayout, entries: [b.params, this.instanceBuffer, b.ml.buffer, b.copies, b.counters, b.records, b.indices, args].map((buffer, i) => ({ binding: i, resource: { buffer } })) });
        // expand reads its arguments as an indirect dispatch: its bind group must not also hold them writable
        this.mlDummy = this.mlDummy || d.createBuffer({ size: 48, usage: GPUBufferUsage.STORAGE, label: 'meshlet dummy' });
        b.cullBG = bg(b.args); b.expandBG = bg(this.mlDummy);
      }
      pass.setBindGroup(0, b.cullBG);
      pass.setPipeline(this.mlCull[0]); pass.dispatchWorkgroups(Math.min(b.count, 65535), Math.ceil(b.count / 65535));
      pass.setPipeline(this.mlCull[1]); pass.dispatchWorkgroups(1);
      pass.setBindGroup(0, b.expandBG);
      pass.setPipeline(this.mlCull[2]); pass.dispatchWorkgroupsIndirect(b.args, 0);
    }
    pass.end();
    // counts for info() and profile: read back now and then (a readback per frame is costly in Safari)
    this.mlFrame = (this.mlFrame || 0) + 1;
    // batches regrouped (a static rebuild) between the copy and its read: that read never comes, start over
    if (this.mlReading && this.mlReading !== batches && !this.mlMapping) this.mlReading = null;
    if (!this.mlReading && (this.tsActive || this.mlFrame % 30 === 0)) {
      this.mlReading = batches;
      for (const b of batches) enc.copyBufferToBuffer(b.counters, 0, b.read, 0, 16);
    } else if (this.mlReading === batches && !this.mlMapping) this.readMeshletCounts(batches);
  },
  readMeshletCounts(batches) {
    this.mlMapping = true;
    Promise.all(batches.map((b) => b.read.mapAsync(GPUMapMode.READ).then(() => { const c = new Uint32Array(b.read.getMappedRange()).slice(); b.read.unmap(); return c; })))
      .then((cs) => { this.meshletStats = { batches: batches.length, copies: batches.reduce((s, b) => s + b.count, 0), clusters: cs.reduce((s, c) => s + c[0], 0), triangles: cs.reduce((s, c) => s + c[1] / 3, 0) }; })
      .catch(() => {}).finally(() => { this.mlReading = null; this.mlMapping = false; });
  },

  /** Draws every meshlet batch: mode 'main' (the main pass), 'equal' (after a shared-depth prepass) or 'pre' (prepass). */
  drawMeshlets(pass, mode, samples, stats) {
    if (!this.mlBatches?.length || !this.meshletsActive()) return;
    const vel = !!this.screen?.velocity;
    for (const b of this.mlBatches) {
      const m = b.material, layout = b.mesh.layout;
      pass.setPipeline(this.meshletPipeline(m, mode, samples, layout, vel));
      pass.setBindGroup(0, mode === 'pre' ? this.frameBindGroups.pre : this.frameBindGroups.main);
      pass.setBindGroup(1, m.bindGroup);
      if (!b.drawBG) b.drawBG = this.device.createBindGroup({ layout: this.mlDrawLayout, entries: [b.ml.buffer, b.records, b.ml.info].map((buffer, i) => ({ binding: i, resource: { buffer } })) });
      pass.setBindGroup(2, b.drawBG);
      pass.setIndexBuffer(b.indices, 'uint32');
      pass.drawIndexedIndirect(b.args, 16);
      if (stats && mode !== 'pre') stats.draws++;
    }
    if (stats && mode !== 'pre') stats.triangles += Math.round(this.meshletStats?.triangles || 0); // last read back
  },

  /** Meshlet render pipelines: no vertex buffers, group 2 = the batch's geometry and records. */
  meshletPipeline(m, mode, samples, layout, vel) {
    const key = `ml|${mode}|${m.doubleSided}|${samples}|${layout}|${mode === 'pre' ? vel : ''}|${m.shaderKey || ''}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const d = this.device;
    if (!this.mlDrawLayout) {
      this.mlDrawLayout = d.createBindGroupLayout({ label: 'meshlet draw', entries: this.mlDrawEntries = [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }] });
      this.checkStageLimits('meshlet pass', [this.frameEntries, this.matEntries, this.mlDrawEntries]);
      this.mlPL = d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.matLayout, this.mlDrawLayout] });
    }
    const pre = mode === 'pre';
    // 'equal' shades the prepass's depth: the same @invariant positions as the prepass (the 'prepass' alpha variant)
    const mod = this.shaderModule('std', m, { layout, meshlet: true, pre, vel: pre && vel, alpha: mode === 'equal' ? 'prepass' : false });
    const p = d.createRenderPipeline({
      label: key, layout: this.mlPL,
      vertex: { module: mod, entryPoint: 'vs', buffers: [] },
      fragment: pre ? { module: mod, entryPoint: 'fsPre', targets: vel ? [{ format: GBUF }, { format: LINDEPTH }, { format: VELOCITY }] : [{ format: GBUF }, { format: LINDEPTH }] }
        : { module: mod, entryPoint: 'fs', targets: [{ format: HDR }], constants: { MSAA: samples > 1 } },
      primitive: { topology: 'triangle-list', cullMode: m.doubleSided ? 'none' : 'back', frontFace: 'ccw' },
      depthStencil: { format: DEPTH, depthWriteEnabled: mode !== 'equal', depthCompare: mode === 'equal' ? 'equal' : 'greater' },
      multisample: { count: pre ? 1 : samples },
    });
    this.pipelines.set(key, p); return p;
  },
};
