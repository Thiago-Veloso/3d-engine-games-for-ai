// Renderer grass (docs/rendering.md "Grass"): fields of GPU-generated blades around the camera. Per field and frame:
// the ground is captured from above when needed (a depth render of terrain and `ground: true` materials, so it follows
// any terrain, streamed tiles and ground meshes), a tint map of the far field is made from the same density, then a
// compute pass generates the visible blades into a near and a far bucket (indirect instanced strips) drawn in the sun
// cascades (near blades), the prepass and the main pass. Methods installed on Renderer (renderer.js); `this` is the renderer.
import { frustumPlanes, linearColor } from '../core/math.js';
import { grassComputeWGSL, grassTintWGSL, grassDrawWGSL, GRASS_FLOATS, GRASS_KINDS, GRASS_BENDERS } from './shaders/grass.js';
import { DEPTH, HDR, GBUF, LINDEPTH, VELOCITY } from './resources.js';
import { vertexLayout } from './layouts.js';
import { warn } from '../core/validate.js';

const NEAR_SEGMENTS = 5, FAR_SEGMENTS = 2;
/** Defaults of a grass field (scene.grass); the game's values replace them. */
export const GRASS_DEFAULTS = {
  radius: 40, density: 300, near: 6, tile: 2, minWidthPx: 0.8, widen: 0.6, nearBucket: 12, fadeStart: 0.8, seed: 1,
  clump: { size: 0.7, follow: 0.35, lean: 0.25, heightVariation: 0.3 },
  wind: { strength: 1, scale: 0.08, speed: 1.6, flutter: 1 },
  bend: { strength: 1 },
  tint: { distance: 120, start: 0.35, strength: 1, rootShade: 0.75 },
  castShadow: true, shadowCascades: 1,
  kinds: [{ weight: 1, height: [0.25, 0.55], width: [0.003, 0.006], bend: 0.5, lean: 0.25, base: '#24330f', tip: '#8c9147', translucency: 0.7, roughness: 0.55, specular: 0.45, sheen: 0 }],
};
const KIND_DEFAULTS = GRASS_DEFAULTS.kinds[0];

export const grass = {
  initGrass() {
    const d = this.device, C = GPUShaderStage.COMPUTE, V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
    this.grassFields = [];
    this.grassGenLayout = d.createBindGroupLayout({ label: 'grass generation', entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } },
      { binding: 1, visibility: C, buffer: { type: 'storage' } }, { binding: 2, visibility: C, buffer: { type: 'storage' } },
      { binding: 3, visibility: C, buffer: { type: 'storage' } },
      { binding: 4, visibility: C, texture: { sampleType: 'depth' } },
      { binding: 5, visibility: C, sampler: { type: 'filtering' } },
      { binding: 6, visibility: C, texture: { sampleType: 'float' } }, { binding: 7, visibility: C, texture: { sampleType: 'float' } },
      { binding: 8, visibility: C, buffer: { type: 'uniform' } }] });
    this.grassTintLayout = d.createBindGroupLayout({ label: 'grass tint out', entries: [{ binding: 0, visibility: C, storageTexture: { access: 'write-only', format: 'rgba8unorm' } }] });
    this.grassDrawLayout = d.createBindGroupLayout({ label: 'grass draw', entries: [
      { binding: 0, visibility: V | F, buffer: { type: 'uniform' } }, { binding: 1, visibility: V, buffer: { type: 'read-only-storage' } }] });
    this.grassGenPL = d.createPipelineLayout({ bindGroupLayouts: [this.grassGenLayout] });
    this.grassTintPL = d.createPipelineLayout({ bindGroupLayouts: [this.grassGenLayout, this.grassTintLayout] });
    this.grassMainPL = d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.grassDrawLayout] });
    this.grassShadowPL = d.createPipelineLayout({ bindGroupLayouts: [this.shadowLayout, this.grassDrawLayout] });
  },

  /** Adds a grass field (scene.grass). Returns the field record; its options can change later (setGrass). */
  addGrass(opts = {}) {
    const field = { id: (this.grassId = (this.grassId || 0) + 1), opts: {}, enabled: true, benders: () => [], stats: { near: 0, far: 0 } };
    this.setGrass(field, opts);
    this.grassFields.push(field);
    return field;
  },
  /** Changes a field's options (merged); WGSL hooks or masks recompile its generation, other values apply next frame. */
  setGrass(field, opts = {}) {
    const D = GRASS_DEFAULTS, o = field.opts, prev = JSON.stringify([o.wgsl, (o.masks || []).map((m) => m.map)]);
    for (const [k, v] of Object.entries(opts)) {
      if (['clump', 'wind', 'bend', 'tint'].includes(k)) o[k] = { ...D[k], ...(o[k] || {}), ...(v || {}) };
      else o[k] = v;
    }
    for (const k of Object.keys(D)) if (o[k] === undefined) o[k] = typeof D[k] === 'object' && !Array.isArray(D[k]) ? { ...D[k] } : D[k];
    if (o.kinds.length > GRASS_KINDS) warn(`grass: ${o.kinds.length} kinds, only the first ${GRASS_KINDS} are used`);
    o.kinds = o.kinds.slice(0, GRASS_KINDS).map((k) => ({ ...KIND_DEFAULTS, ...k }));
    if (JSON.stringify([o.wgsl, (o.masks || []).map((m) => m.map)]) !== prev) { field.pipes = null; field.masks = null; }
    field.captureKey = null; field.tintKey = null; field.viewKey = null;
    return field;
  },
  removeGrass(field) {
    const i = this.grassFields.indexOf(field);
    if (i < 0) return;
    this.grassFields.splice(i, 1);
    const g = field.gpu;
    if (g) for (const x of [g.params, g.near, g.far, g.args, g.read, g.maskArea, g.capture, g.tint]) x?.destroy();
    field.gpu = null;
    if (this.grassTintField === field) { this.grassTintField = null; this.frameBindGroups = null; }
  },
  /** Grass settings of the current quality: blade density and radius multipliers, capture size, bucket capacity. */
  grassQuality() {
    return this.q.grass || { density: 0.7, radius: 0.85, capture: 1024, capacity: 160000 };
  },

  /** Resources of a field (buffers sized by the quality, the capture and tint textures) and its pipelines. */
  grassResources(field) {
    const d = this.device, Q = this.grassQuality(), o = field.opts, U = GPUBufferUsage;
    const cap = Q.capacity, capRes = Q.capture, tintRes = 256;
    let g = field.gpu;
    if (!g || g.cap !== cap || g.capRes !== capRes) {
      if (g) for (const x of [g.params, g.near, g.far, g.args, g.read, g.maskArea, g.capture, g.tint]) x?.destroy();
      g = field.gpu = { cap, capRes, tintRes };
      g.params = this.gpu.uniform(GRASS_FLOATS * 4, 'grass params');
      g.near = d.createBuffer({ size: cap * 32, usage: U.STORAGE, label: 'grass near blades' });
      g.far = d.createBuffer({ size: cap * 32, usage: U.STORAGE, label: 'grass far blades' });
      g.args = d.createBuffer({ size: 32, usage: U.STORAGE | U.INDIRECT | U.COPY_DST | U.COPY_SRC, label: 'grass draw args' });
      g.read = d.createBuffer({ size: 32, usage: U.MAP_READ | U.COPY_DST, label: 'grass counts' });
      g.maskArea = this.gpu.uniform(32, 'grass mask areas');
      g.capture = d.createTexture({ size: [capRes, capRes], format: DEPTH, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC, label: 'grass ground capture' });
      g.captureView = g.capture.createView();
      g.tint = d.createTexture({ size: [tintRes, tintRes], format: 'rgba8unorm', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING, label: 'grass tint' });
      g.tintView = g.tint.createView();
      g.drawNear = d.createBindGroup({ layout: this.grassDrawLayout, entries: [{ binding: 0, resource: { buffer: g.params } }, { binding: 1, resource: { buffer: g.near } }] });
      g.drawFar = d.createBindGroup({ layout: this.grassDrawLayout, entries: [{ binding: 0, resource: { buffer: g.params } }, { binding: 1, resource: { buffer: g.far } }] });
      g.tintBG = d.createBindGroup({ layout: this.grassTintLayout, entries: [{ binding: 0, resource: g.tintView }] });
      g.genBG = null; field.captureKey = null; field.tintKey = null; field.viewKey = null;
      this.frameBindGroups = null; // the tint map is a frame binding
    }
    // masks: images or recipe outputs mapped over world rectangles (texture refs as material maps take them)
    if (!field.masks) {
      field.masks = [null, null]; g.genBG = null;
      (o.masks || []).slice(0, 2).forEach((m, i) => {
        const ref = m.map;
        this.slotTexture((ref.image || ref.orm) ? ref : { ...ref, map: ref.channel || 'albedo' }, 'data', { name: 'grass mask' })
          .then(({ tex, release }) => { if (field.gpu !== g) { release(); return; } field.masks[i] = tex; field.maskRelease = [...(field.maskRelease || []), release]; g.genBG = null; field.captureKey = null; })
          .catch((e) => warn(`grass mask ${i}: ${e.message || e}`));
      });
      const area = new Float32Array(8);
      (o.masks || []).slice(0, 2).forEach((m, i) => { const [x0, z0, x1, z1] = m.area; area.set([x0, z0, 1 / (x1 - x0), 1 / (z1 - z0)], i * 4); });
      this.gpu.write(g.maskArea, area);
    }
    if (!field.pipes) {
      const masks = Math.min(2, (o.masks || []).length), hooks = o.wgsl || {}, label = 'grass ' + field.id;
      const gen = this.compile(grassComputeWGSL(hooks, masks), label + ' generation'), tint = this.compile(grassTintWGSL(hooks, masks), label + ' tint');
      field.pipes = {
        gen: d.createComputePipeline({ label, layout: this.grassGenPL, compute: { module: gen, entryPoint: 'main' } }),
        clamp: d.createComputePipeline({ label: label + ' clamp', layout: this.grassGenPL, compute: { module: gen, entryPoint: 'clampCounts' } }),
        tint: d.createComputePipeline({ label: label + ' tint', layout: this.grassTintPL, compute: { module: tint, entryPoint: 'tint' } }),
      };
    }
    if (!g.genBG) {
      const white = this.dummies().white;
      g.genBG = d.createBindGroup({ layout: this.grassGenLayout, entries: [
        { binding: 0, resource: { buffer: g.params } }, { binding: 1, resource: { buffer: g.near } }, { binding: 2, resource: { buffer: g.far } },
        { binding: 3, resource: { buffer: g.args } }, { binding: 4, resource: g.captureView }, { binding: 5, resource: this.samplerClamp },
        { binding: 6, resource: field.masks[0] ? field.masks[0].createView() : white }, { binding: 7, resource: field.masks[1] ? field.masks[1].createView() : white },
        { binding: 8, resource: { buffer: g.maskArea } }] });
    }
    return g;
  },

  /** Grass draw pipelines, cached: mode 'main' | 'equal' | 'pre' | 'shadow', near or far segments. */
  grassPipeline(mode, segments, samples, vel = false) {
    const key = `grass|${mode}|${segments}|${samples}|${vel}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const smode = mode === 'equal' ? 'main' : mode;
    const mod = this.compile(grassDrawWGSL({ mode: smode, segments, vel }), 'grass ' + smode + (vel ? ' motion' : ''));
    const shadow = mode === 'shadow', pre = mode === 'pre';
    const p = this.device.createRenderPipeline({
      label: key, layout: shadow ? this.grassShadowPL : this.grassMainPL,
      vertex: { module: mod, entryPoint: 'vs' },
      fragment: shadow ? undefined : pre ? { module: mod, entryPoint: 'fsPre', targets: vel ? [{ format: GBUF }, { format: LINDEPTH }, { format: VELOCITY }] : [{ format: GBUF }, { format: LINDEPTH }] }
        : { module: mod, entryPoint: 'fs', targets: [{ format: HDR }] },
      primitive: { topology: 'triangle-strip', cullMode: 'none' },
      depthStencil: shadow ? { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less', depthBias: 1, depthBiasSlopeScale: 1.5, depthBiasClamp: 0.01 }
        : { format: DEPTH, depthWriteEnabled: mode !== 'equal', depthCompare: mode === 'equal' ? 'equal' : 'greater' },
      multisample: { count: shadow || pre ? 1 : samples },
    });
    this.pipelines.set(key, p); return p;
  },
  /** Depth-only pipeline of the ground capture (the shadow pass's vertex code, no depth bias: heights stay exact). */
  capturePipeline(mat, layout = '') {
    const key = `capture|${layout}|${mat?.shaderKey || ''}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.shaderModule('shadow', mat, { layout });
    const p = this.device.createRenderPipeline({ label: key, layout: this.shadowPL,
      vertex: { module: mod, entryPoint: 'vs', buffers: vertexLayout((layout.split('+')[0] || '').split(',').filter(Boolean)) },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less' } });
    this.pipelines.set(key, p); return p;
  },

  grassActive() { return this.grassFields?.length && !this.skip.has('grass') && !this.debugRaw?.(); },

  /** Per frame, before the shadow passes: captures, tints and generates every field's visible blades. */
  grassPass(enc, f) {
    if (!this.grassActive()) { this.grassTintField = this.grassTintField || null; return; }
    const Q = this.grassQuality(), O = this.origin, cam = f.camera.world?.position || f.camPos.map((v, i) => v + O[i]);
    for (const field of this.grassFields) {
      if (!field.enabled) continue;
      const o = field.opts, g = this.grassResources(field);
      const R = o.radius * Q.radius, tile = o.tile;
      // the capture covers the blades and the tint map; recentred in steps of a sixteenth of its size
      const tintSize = Math.max(2 * R + 8, 2 * (o.tint.distance || 0));
      const E = tintSize + 16, snap = E / 16;
      const cx = Math.round(cam[0] / snap) * snap, cz = Math.round(cam[2] / snap) * snap;
      const version = (this.stats.rebuilds || 0) + '|' + (this.stats.regionBuilds || 0) + '|' + O.join() + '|' + (this.frameNo % 240 < 1 ? this.frameNo : '');
      const capKey = cx + ',' + cz + '|' + E + '|' + version + '|' + g.capRes;
      const top = cam[1] + 600, range = 1600;
      const x0 = cx - E / 2 - O[0], z0 = cz - E / 2 - O[2], topR = top - O[1];
      if (field.captureKey !== capKey) { field.captureKey = capKey; this.grassCapture(enc, f, g, x0, z0, E, topR, range); field.tintKey = null; }
      // parameters
      const P = new Float32Array(GRASS_FLOATS);
      const N = Math.ceil(2 * R / tile) + 1;
      const tx = Math.floor((cam[0] - R) / tile), tz = Math.floor((cam[2] - R) / tile);
      const pxPerRad = (this.h / 2) / Math.tan((this.fov || 1.1) / 2);
      const w = this.windVec(f.env);
      const tintX = cx - tintSize / 2 - O[0], tintZ = cz - tintSize / 2 - O[2];
      P.set([...f.camPos, this.time], 0);
      P.set([tile, N, R, o.near], 4);
      P.set([tx * tile - O[0], tz * tile - O[2], tx, tz], 8);
      P.set([o.density * Q.density, o.minWidthPx, pxPerRad, 0], 12);
      P.set([x0, z0, E, g.capRes], 16);
      P.set([topR, range, 0, 0], 20);
      P.set([o.clump.size, o.clump.follow, o.clump.lean, o.clump.heightVariation], 24);
      P.set([o.wind.strength, o.wind.scale, o.wind.speed, o.wind.flutter], 28);
      const benders = field.benders().slice(0, GRASS_BENDERS);
      P.set([o.widen + 0.5 * (1 - Math.min(1, Q.density)), o.nearBucket, o.bend.strength, benders.length], 32);
      P.set([...O, g.cap], 36);
      P.set([tintX, tintZ, tintSize, g.tintRes], 40);
      P.set([0, 0, o.fadeStart, o.seed], 44);
      P.set([w[0], w[1], w[2] / 0.25, w[3]], 48);
      f.planes.forEach((pl, i) => P.set(pl, 52 + i * 4));
      benders.forEach((b, i) => P.set([b[0] - O[0], b[1] - O[1], b[2] - O[2], b[3]], 76 + i * 4));
      o.kinds.forEach((k, i) => {
        const b = 140 + i * 20;
        P.set([k.height[0], k.height[1], k.width[0], k.width[1]], b);
        P.set([k.bend, k.lean, k.translucency, k.roughness], b + 4);
        P.set([...linearColor(k.base), k.weight], b + 8);
        P.set([...linearColor(k.tip), k.specular], b + 12);
        P.set([k.sheen || 0, 0, 0, i === 0 ? o.kinds.length : 0], b + 16);
      });
      this.gpu.write(g.params, P);
      const pass = () => enc.beginComputePass({ label: 'grass', timestampWrites: this.tsw('grass') });
      if (field.tintKey !== field.captureKey && o.tint.strength > 0) {
        field.tintKey = field.captureKey;
        field.tintArea = [tintX, tintZ, tintSize];
        const cp = pass(); cp.setPipeline(field.pipes.tint); cp.setBindGroup(0, g.genBG); cp.setBindGroup(1, g.tintBG);
        cp.dispatchWorkgroups(Math.ceil(g.tintRes / 8), Math.ceil(g.tintRes / 8)); cp.end();
      }
      // generation: again only when the view or the capture changed (wind and benders move blades in the vertex shader)
      const viewKey = f.viewProj.join() + '|' + field.captureKey + '|' + Q.density;
      if (field.viewKey !== viewKey) {
        field.viewKey = viewKey;
        this.device.queue.writeBuffer(g.args, 0, new Uint32Array([2 * (NEAR_SEGMENTS + 1), 0, 0, 0, 2 * (FAR_SEGMENTS + 1), 0, 0, 0]));
        field.generations = (field.generations || 0) + 1;
        const cp = pass(); cp.setPipeline(field.pipes.gen); cp.setBindGroup(0, g.genBG); cp.dispatchWorkgroups(N, N);
        cp.setPipeline(field.pipes.clamp); cp.dispatchWorkgroups(1); cp.end();
        field.countsDirty = true;
      }
      this.grassReadback(enc, field, g);
    }
    // the terrain tint comes from the first field that has one
    const tf = this.grassFields.find((x) => x.enabled && x.gpu && x.tintArea && x.opts.tint.strength > 0) || null;
    if (tf !== this.grassTintField) { this.grassTintField = tf; this.frameBindGroups = null; }
  },
  /** Counts of generated blades (info().grass), read back now and then. */
  grassReadback(enc, field, g) {
    // the counts stay in the args buffer until the next generation: read them at most every 10 frames after a change
    if (g.reading || !field.countsDirty || this.frameNo - (field.stats.frame || -99) < 10) return;
    field.countsDirty = false;
    enc.copyBufferToBuffer(g.args, 0, g.read, 0, 32);
    g.reading = true;
    this.afterSubmit = this.afterSubmit || [];
    this.afterSubmit.push(() => g.read.mapAsync(GPUMapMode.READ).then(() => {
      const a = new Uint32Array(g.read.getMappedRange().slice(0));
      g.read.unmap(); g.reading = false;
      field.stats = { near: a[1], far: a[5], frame: this.frameNo, capacity: g.cap };
    }).catch(() => { g.reading = false; }));
  },
  /** Depth of the ground seen from above (terrain and ground materials) over the capture square. */
  grassCapture(enc, f, g, x0, z0, E, top, range) {
    const vp = new Float32Array([2 / E, 0, 0, 0, 0, 0, -1 / range, 0, 0, -2 / E, 0, 0, -2 * x0 / E - 1, 1 + 2 * z0 / E, top / range, 1]);
    if (!this.captureView) this.captureView = this.gpu.uniform(112, 'grass capture view');
    this.gpu.write(this.captureView, new Float32Array([...vp, ...f.camPos, this.time, 0, 0, 0, 0, ...this.origin, 0]));
    if (this.captureBGKey !== this.instanceBuffer || this.captureBGPal !== this.paletteBuffer) {
      this.captureBG = this.device.createBindGroup({ layout: this.shadowLayout, entries: [{ binding: 0, resource: { buffer: this.captureView } },
        { binding: 6, resource: { buffer: this.instanceBuffer } }, { binding: 9, resource: { buffer: this.paletteBuffer } }] });
      this.captureBGKey = this.instanceBuffer; this.captureBGPal = this.paletteBuffer;
    }
    const list = this.cull({ pass: 'capture', planes: frustumPlanes(vp), camPos: f.camPos, filter: (m) => m.kind === 'terrain' || !!m.spec.ground });
    const pass = enc.beginRenderPass({ label: 'grass capture', colorAttachments: [], depthStencilAttachment: { view: g.captureView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    pass.setBindGroup(0, this.captureBG);
    this.drawList(pass, list, (m, mesh) => this.capturePipeline(m, mesh.layout), { draws: 0, triangles: 0, instances: 0 }, 'capture');
    pass.end();
  },

  /** Draws every field's blades: mode 'main' | 'equal' (after a shared-depth prepass) | 'pre'. */
  drawGrass(pass, mode, samples, stats, vel = false) {
    if (!this.grassActive()) return;
    for (const field of this.grassFields) {
      const g = field.gpu;
      if (!field.enabled || !g || !field.viewKey) continue;
      pass.setPipeline(this.grassPipeline(mode, NEAR_SEGMENTS, samples, vel)); pass.setBindGroup(1, g.drawNear); pass.drawIndirect(g.args, 0);
      pass.setPipeline(this.grassPipeline(mode, FAR_SEGMENTS, samples, vel)); pass.setBindGroup(1, g.drawFar); pass.drawIndirect(g.args, 16);
      if (stats && mode !== 'pre') { stats.draws += 2; stats.triangles += (field.stats.near || 0) * 2 * NEAR_SEGMENTS + (field.stats.far || 0) * 2 * FAR_SEGMENTS; }
    }
  },
  /** Near blades into a sun cascade (bind group 0 is the cascade's shadow view). */
  drawGrassShadow(pass, cascade) {
    if (!this.grassActive()) return;
    for (const field of this.grassFields) {
      const g = field.gpu;
      if (!field.enabled || !g || !field.viewKey || !field.opts.castShadow || cascade >= field.opts.shadowCascades) continue;
      pass.setPipeline(this.grassPipeline('shadow', NEAR_SEGMENTS, 1)); pass.setBindGroup(1, g.drawNear); pass.drawIndirect(g.args, 0);
    }
  },
  /** Pipelines of the grass for the current features (prewarm). */
  prewarmGrass(S, prepass, shared, vel) {
    if (!this.grassFields?.length) return;
    for (const seg of [NEAR_SEGMENTS, FAR_SEGMENTS]) {
      if (prepass) this.grassPipeline('pre', seg, 1, vel);
      this.grassPipeline(shared ? 'equal' : 'main', seg, S);
    }
    this.grassPipeline('shadow', NEAR_SEGMENTS, 1);
  },
};
