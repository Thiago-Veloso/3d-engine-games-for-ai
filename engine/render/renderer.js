// Renderer: shadow cascades, planar water reflection, main HDR pass (MSAA), sky, bloom and tone mapping.
// Scene data comes from the World: `model` (+ `transform`) and `instances` components, plus one optional `water`.
import { m4, v3, frustumPlanes, sphereInFrustum, linearColor, quat, DEG } from '../core/math.js';
import { FRAME_FLOATS, MAX_LIGHTS, MAX_VOLUMES } from './shaders/common.js';
import { SHADOW_WGSL, meshWGSL, terrainWGSL, shadowWGSL } from './shaders/mesh.js';
import { SKY_DRAW_WGSL } from './shaders/sky.js';
import { WATER_WGSL } from './shaders/water.js';
import { BLOOM_DOWN_WGSL, BLOOM_UP_WGSL, TONEMAP_WGSL } from './shaders/post.js';
import { PARTICLES_WGSL } from './shaders/particles.js';
import { effectWGSL } from './shaders/effects.js';
import { Sky, sunDirection, sunColor } from './sky.js';
import { toHalf } from '../gpu/gpu.js';

const HDR = 'rgba16float', DEPTH = 'depth32float';
const VERTEX_LAYOUT = [{ arrayStride: 48, attributes: [
  { shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' },
  { shaderLocation: 2, offset: 24, format: 'float32x2' }, { shaderLocation: 3, offset: 32, format: 'float32x4' }] }];
const CELL = 24;

export const QUALITY = {
  low: { cloudOctaves: 4, shadowInterval: [1, 3, 4, 6], lodScale: 0.6, tinyPx: 2.5, renderScale: 0.75, maxDpr: 1, msaa: 4, shadowSize: 1024, cascades: 2, shadowDistance: 70, reflection: 0, textureSize: 512, density: 0.35, bloom: true },
  medium: { cloudOctaves: 6, shadowInterval: [1, 2, 3, 4], lodScale: 1, tinyPx: 1.5, renderScale: 1, maxDpr: 1, msaa: 4, shadowSize: 2048, cascades: 3, shadowDistance: 110, reflection: 0.5, textureSize: 1024, density: 0.6, bloom: true },
  high: { cloudOctaves: 6, shadowInterval: [1, 2, 2, 3], lodScale: 1.4, tinyPx: 1, renderScale: 1, maxDpr: 1.5, msaa: 4, shadowSize: 2048, cascades: 4, shadowDistance: 170, reflection: 0.5, textureSize: 1024, density: 1, bloom: true },
  ultra: { cloudOctaves: 6, shadowInterval: [1, 1, 1, 2], lodScale: 2, tinyPx: 0.6, renderScale: 1, maxDpr: 2, msaa: 4, shadowSize: 4096, cascades: 4, shadowDistance: 260, reflection: 1, textureSize: 2048, density: 1.5, bloom: true },
};

export class Renderer {
  constructor(gpu, textures, quality = 'medium') {
    this.gpu = gpu; this.device = gpu.device; this.textures = textures;
    this.q = { ...QUALITY[quality] }; this.qualityName = quality;
    this.pipelines = new Map();
    this.meshId = 1; this.matId = 1;
    this.stats = { draws: 0, triangles: 0, instances: 0, gpuMs: 0, cpuMs: 0 };
    this.staticVersion = -1;
    this.sky = new Sky(gpu);
    this.time = 0;
    this.initLayouts();
    this.initDefaults();
    this.frameMain = gpu.uniform(FRAME_FLOATS * 4, 'frame main');
    this.frameRefl = gpu.uniform(FRAME_FLOATS * 4, 'frame reflection');
    this.shadowViews = [0, 1, 2, 3].map((i) => gpu.uniform(112, 'shadow view ' + i));
    this.instanceBuffer = null; this.instanceCapacity = 0;
    this.lightBuffer = gpu.device.createBuffer({ size: MAX_LIGHTS * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'lights' });
    this.volumeBuffer = gpu.device.createBuffer({ size: MAX_VOLUMES * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'ambient volumes' });
    this.lightCount = 0; this.volumeCount = 0;
    this.skip = new Set(); // profiling: 'shadows' | 'reflection' | 'bloom' | 'foliage' | 'water' | 'grass'
    // GPU timestamp queries cost a readback every frame (heavy in Safari): only while measuring. On when `timing` is set
    // (?timing=1, the CLI, the benchmark), while `profiling`, or with env.dynamicResolution (it needs the GPU time).
    this.timing = false;
    this.initTimestamps();
    this.size = [0, 0];
  }

  // ---------------- setup ----------------
  initLayouts() {
    const d = this.device, VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, F = GPUShaderStage.FRAGMENT, V = GPUShaderStage.VERTEX;
    this.frameLayout = d.createBindGroupLayout({ label: 'frame', entries: [
      { binding: 0, visibility: VF, buffer: { type: 'uniform' } },
      { binding: 1, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
      { binding: 2, visibility: F, sampler: { type: 'comparison' } },
      { binding: 3, visibility: F, texture: { sampleType: 'float' } },
      { binding: 4, visibility: F, texture: { sampleType: 'float' } },
      { binding: 5, visibility: F, sampler: { type: 'filtering' } },
      { binding: 6, visibility: V, buffer: { type: 'read-only-storage' } },
      { binding: 7, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 8, visibility: F, buffer: { type: 'read-only-storage' } }] });
    this.matLayout = d.createBindGroupLayout({ label: 'material', entries: [
      { binding: 0, visibility: VF, buffer: { type: 'uniform' } },
      { binding: 1, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: 2, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: 3, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: 4, visibility: F, sampler: { type: 'filtering' } }] });
    this.shadowLayout = d.createBindGroupLayout({ label: 'shadow view', entries: [
      { binding: 0, visibility: V, buffer: { type: 'uniform' } },
      { binding: 6, visibility: V, buffer: { type: 'read-only-storage' } }] });
    this.waterLayout = d.createBindGroupLayout({ label: 'water', entries: [
      { binding: 0, visibility: VF, buffer: { type: 'uniform' } },
      { binding: 1, visibility: F, texture: { sampleType: 'float' } },
      { binding: 2, visibility: F, texture: { sampleType: 'float' } },
      { binding: 3, visibility: F, texture: { sampleType: 'float' } },
      { binding: 4, visibility: F, sampler: { type: 'filtering' } }] });
    this.postLayout = d.createBindGroupLayout({ label: 'post', entries: [
      { binding: 0, visibility: F, texture: { sampleType: 'float' } },
      { binding: 1, visibility: F, sampler: { type: 'filtering' } },
      { binding: 2, visibility: F, buffer: { type: 'uniform' } }] });
    this.toneLayout = d.createBindGroupLayout({ label: 'tonemap', entries: [
      { binding: 0, visibility: F, texture: { sampleType: 'float' } },
      { binding: 1, visibility: F, texture: { sampleType: 'float' } },
      { binding: 2, visibility: F, sampler: { type: 'filtering' } },
      { binding: 3, visibility: F, buffer: { type: 'uniform' } }] });
    this.mainPL = d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.matLayout] });
    this.shadowPL = d.createPipelineLayout({ bindGroupLayouts: [this.shadowLayout, this.matLayout] });
    this.waterPL = d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.waterLayout] });
    this.skyPL = d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout] });
    this.particleLayout = d.createBindGroupLayout({ label: 'emitter', entries: [{ binding: 0, visibility: VF, buffer: { type: 'uniform' } }] });
    this.particlePL = d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.particleLayout] });
    this.modules = {
      shadow: d.createShaderModule({ code: SHADOW_WGSL, label: 'shadow' }), sky: d.createShaderModule({ code: SKY_DRAW_WGSL, label: 'sky' }),
      water: d.createShaderModule({ code: WATER_WGSL, label: 'water' }), down: d.createShaderModule({ code: BLOOM_DOWN_WGSL }),
      up: d.createShaderModule({ code: BLOOM_UP_WGSL }), tone: d.createShaderModule({ code: TONEMAP_WGSL }),
      particles: d.createShaderModule({ code: PARTICLES_WGSL, label: 'particles' }),
    };
    for (const [name, mod] of Object.entries(this.modules)) {
      mod.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`[shader ${name}] ${m.lineNum}:${m.linePos} ${m.message}`); });
    }
  }
  initDefaults() {
    const g = this.gpu;
    this.defaults = { albedo: g.solidTexture([255, 255, 255, 255], 'rgba8unorm-srgb'), normal: g.solidTexture([128, 128, 255, 255]), orm: g.solidTexture([255, 255, 0, 255]) };
    this.samplerRepeat = g.sampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8 });
    this.samplerClamp = g.sampler({ addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear' });
    this.samplerSky = g.sampler({ addressModeU: 'repeat', addressModeV: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
    this.samplerShadow = g.sampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
    this.waveTex = null;
    this.flatHeight = this.device.createTexture({ size: [1, 1], format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.device.queue.writeTexture({ texture: this.flatHeight }, new Uint16Array([0xd640]), { bytesPerRow: 2 }, [1, 1]);
  }
  initTimestamps() {
    if (!this.gpu.features.has('timestamp-query')) return;
    const d = this.device;
    this.tsQuery = d.createQuerySet({ type: 'timestamp', count: 64 });
    this.tsResolve = d.createBuffer({ size: 512, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.tsRead = d.createBuffer({ size: 512, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    this.stats.passes = {};
    this.tsBusy = false;
  }

  setQuality(name) {
    if (!QUALITY[name]) throw new Error('unknown quality ' + name);
    this.q = { ...QUALITY[name] }; this.qualityName = name;
    if (this.prewarmList) this.prewarm(this.prewarmList);
    this.size = [0, 0]; this.shadowTex = null; this.staticVersion = -1;
  }

  // ---------------- resources ----------------
  createMesh(data, label) {
    const g = this.gpu;
    return {
      id: this.meshId++, label,
      vb: g.buffer(data.vertices, GPUBufferUsage.VERTEX, label), ib: g.buffer(data.indices, GPUBufferUsage.INDEX, label),
      indexCount: data.indices.length, triangles: data.triangles, bounds: data.bounds,
    };
  }

  /** Material spec -> GPU material. Textures are generated asynchronously; the material renders untextured meanwhile. */
  createMaterial(spec = {}) {
    const g = this.gpu;
    const mat = { id: this.matId++, spec, buffer: g.uniform(112, 'material ' + (spec.name || '')), hasTexture: false };
    if (spec.shader) mat.shaderKey = JSON.stringify(spec.shader);
    mat.kind = spec.layers ? 'terrain' : 'std';
    mat.alpha = (spec.alphaTest || 0) > 0;
    mat.doubleSided = !!spec.doubleSided || mat.alpha;
    mat.maxDistance = spec.maxDistance || 0;
    this.writeMaterial(mat);
    this.bindMaterial(mat, this.defaults.albedo, this.defaults.normal, this.defaults.orm);
    const size = Math.min(spec.textureSize || this.q.textureSize, this.q.textureSize * 2);
    const sets = spec.layers || (spec.texture ? [spec.texture] : null);
    if (sets) {
      const apply = (baked) => {
        const s = baked[0].size, n = baked.length;
        const mk = (fmt, key) => { const t = g.textureFromMips(baked[0][key], s, fmt, (spec.name || '') + key, n); baked.forEach((b, i) => g.uploadMips(t, b[key], s, i)); return t; };
        const old = mat.textures;
        mat.textures = [mk('rgba8unorm-srgb', 'albedo'), mk('rgba8unorm', 'normal'), mk('rgba8unorm', 'orm')];
        this.bindMaterial(mat, ...mat.textures);
        mat.hasTexture = true; this.writeMaterial(mat);
        if (old) setTimeout(() => old.forEach((t) => t.destroy()), 1000);
      };
      const fail = (e) => console.error('texture failed for material', spec.name, e);
      // a small preview first so the scene is visible in seconds, then the full resolution
      const preview = Math.min(256, size);
      if (preview < size) Promise.all(sets.map((s) => this.textures.get(s, preview, { preview: true }))).then((b) => { if (!mat.fullReady) apply(b); }).catch(fail);
      mat.ready = Promise.all(sets.map((s) => this.textures.get(s, size, { preview: preview >= size }))).then((b) => { mat.fullReady = true; apply(b); }).catch(fail);
    } else mat.ready = Promise.resolve();
    return mat;
  }
  writeMaterial(mat) {
    const s = mat.spec, c = linearColor(s.color || '#ffffff');
    const tiles = 1 / (s.scale || 1);
    const layerScale = (s.layerScales || [1, 1, 1, 1]).map((x) => 1 / x);
    const em = s.emissive ? linearColor(s.emissive).map((x) => x * (s.emissiveStrength ?? 1)) : [0, 0, 0];
    this.gpu.write(mat.buffer, new Float32Array([
      ...c, s.alphaTest || 0,
      s.roughness ?? 1, s.metallic || 0, s.normalScale ?? 1, tiles,
      s.triplanar ? 1 : 0, s.wind || 0, s.translucency || 0, s.maxDistance || 0,
      ...em, mat.hasTexture ? 1 : 0,
      ...layerScale, ...[...(s.params || []), 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 8)]));
  }
  bindMaterial(mat, albedo, normal, orm) {
    const view = (t) => t.createView({ dimension: '2d-array' });
    mat.bindGroup = this.device.createBindGroup({ layout: this.matLayout, entries: [
      { binding: 0, resource: { buffer: mat.buffer } }, { binding: 1, resource: view(albedo) }, { binding: 2, resource: view(normal) },
      { binding: 3, resource: view(orm) }, { binding: 4, resource: this.samplerRepeat }] });
  }

  // ---------------- pipelines ----------------
  /** Shader module for a material: the shared default, or one built from its custom hooks (cached by code). */
  // Variants: `clip` (the reflection pass's clip plane) and `alpha` (alpha test) are compiled in only where needed, so
  // opaque surfaces in the main and shadow passes have no `discard` (it disables hidden-surface removal on Apple GPUs).
  shaderModule(kind, mat, { clip = false, alpha = false } = {}) {
    if (kind === 'shadow' && !mat?.shaderKey) return this.modules.shadow;
    const key = 'mod|' + kind + '|' + clip + '|' + alpha + '|' + (mat?.shaderKey || '');
    if (!this.pipelines.has(key)) {
      const h = mat?.shaderKey ? mat.spec.shader : undefined, opts = { clip, alpha };
      const code = kind === 'terrain' ? terrainWGSL(h, opts) : kind === 'shadow' ? shadowWGSL(h) : meshWGSL(h, opts);
      const label = (mat?.shaderKey ? (mat.spec.name || 'material') + ' ' : '') + kind + (clip ? ' clip' : '') + (alpha ? ' alpha' : '');
      const mod = this.device.createShaderModule({ code, label });
      mod.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`[${label} shader] ${m.lineNum}:${m.linePos} ${m.message}`); });
      this.pipelines.set(key, mod);
    }
    return this.pipelines.get(key);
  }
  meshPipeline(kind, doubleSided, alpha, samples, mirrored, mat) {
    const key = `mesh|${kind}|${doubleSided}|${alpha}|${samples}|${mirrored}|${mat?.shaderKey || ''}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.shaderModule(kind, mat, { clip: mirrored, alpha });
    const p = this.device.createRenderPipeline({
      label: key, layout: this.mainPL,
      vertex: { module: mod, entryPoint: 'vs', buffers: VERTEX_LAYOUT },
      fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR }], constants: kind === 'terrain' ? {} : { MSAA: samples > 1 } },
      primitive: { topology: 'triangle-list', cullMode: doubleSided ? 'none' : 'back', frontFace: mirrored ? 'cw' : 'ccw' },
      depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'greater' },
      multisample: { count: samples, alphaToCoverageEnabled: alpha && samples > 1 },
    });
    this.pipelines.set(key, p); return p;
  }
  shadowPipeline(alpha, mat) {
    const key = `shadow|${alpha}|${mat?.shaderKey || ''}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.shaderModule('shadow', mat);
    const p = this.device.createRenderPipeline({
      label: key, layout: this.shadowPL,
      vertex: { module: mod, entryPoint: 'vs', buffers: VERTEX_LAYOUT },
      fragment: alpha ? { module: mod, entryPoint: 'fsAlpha', targets: [] } : undefined,
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2.0, depthBiasClamp: 0.01 },
    });
    this.pipelines.set(key, p); return p;
  }
  skyPipeline(samples) {
    const key = `sky|${samples}|${this.q.cloudOctaves}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const p = this.device.createRenderPipeline({
      label: key, layout: this.skyPL,
      vertex: { module: this.modules.sky, entryPoint: 'vs' }, fragment: { module: this.modules.sky, entryPoint: 'fs', targets: [{ format: HDR }], constants: { CLOUD_OCT: this.q.cloudOctaves || 6 } },
      depthStencil: { format: DEPTH, depthWriteEnabled: false, depthCompare: 'equal' }, multisample: { count: samples },
    });
    this.pipelines.set(key, p); return p;
  }
  waterPipeline(samples) {
    const key = `water|${samples}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const p = this.device.createRenderPipeline({
      label: key, layout: this.waterPL,
      vertex: { module: this.modules.water, entryPoint: 'vs', buffers: VERTEX_LAYOUT },
      fragment: { module: this.modules.water, entryPoint: 'fs', targets: [{ format: HDR, blend: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } } }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'greater' }, multisample: { count: samples },
    });
    this.pipelines.set(key, p); return p;
  }
  postPipeline(name, format, additive = false) {
    const key = `post|${name}|${format}|${additive}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.modules[name];
    const blend = additive ? { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } } : undefined;
    const p = this.device.createRenderPipeline({
      label: key, layout: this.device.createPipelineLayout({ bindGroupLayouts: [name === 'tone' ? this.toneLayout : this.postLayout] }),
      vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format, blend }] },
    });
    this.pipelines.set(key, p); return p;
  }

  // ---------------- targets ----------------
  ensureTargets(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, this.q.maxDpr);
    const scale = this.q.renderScale * (this.dynScale || 1);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr * scale)), h = Math.max(1, Math.round(canvas.clientHeight * dpr * scale));
    if (this.fixedSize) [this.w, this.h] = this.fixedSize; else [this.w, this.h] = [w, h];
    if (canvas.width !== this.w || canvas.height !== this.h) { canvas.width = this.w; canvas.height = this.h; }
    const layers = Math.max(1, this.q.cascades);
    if (this.size[0] === this.w && this.size[1] === this.h && this.shadowTex && this.shadowLayers.length === layers) return;
    this.size = [this.w, this.h];
    const d = this.device, U = GPUTextureUsage;
    const tex = (w2, h2, format, usage, samples = 1, label) => d.createTexture({ size: [w2, h2], format, usage, sampleCount: samples, label });
    for (const t of [this.color, this.resolved, this.depth, this.refl, this.reflDepth, this.shadowTex, ...(this.bloom || []).map((b) => b.tex)]) t?.destroy();
    this.color = tex(this.w, this.h, HDR, U.RENDER_ATTACHMENT, this.q.msaa, 'color msaa');
    this.colorView = this.color.createView();
    this.resolved = tex(this.w, this.h, HDR, U.RENDER_ATTACHMENT | U.TEXTURE_BINDING, 1, 'color');
    this.resolvedView = this.resolved.createView(); this.toneBG = null;
    this.depth = tex(this.w, this.h, DEPTH, U.RENDER_ATTACHMENT, this.q.msaa, 'depth');
    this.depthView = this.depth.createView();
    const rs = this.q.reflection;
    if (rs > 0) {
      const rw = Math.max(1, Math.round(this.w * rs)), rh = Math.max(1, Math.round(this.h * rs));
      this.refl = tex(rw, rh, HDR, U.RENDER_ATTACHMENT | U.TEXTURE_BINDING, 1, 'reflection');
      this.reflDepth = tex(rw, rh, DEPTH, U.RENDER_ATTACHMENT, 1, 'reflection depth');
    } else { this.refl = tex(1, 1, HDR, U.RENDER_ATTACHMENT | U.TEXTURE_BINDING, 1); this.reflDepth = null; }
    this.reflView = this.refl.createView(); this.reflDepthView = this.reflDepth?.createView();
    // one layer per cascade in use (the frame bind group sees a 2d-array either way)
    const ss = this.q.shadowSize;
    this.shadowTex = d.createTexture({ size: [ss, ss, layers], format: DEPTH, usage: U.RENDER_ATTACHMENT | U.TEXTURE_BINDING, label: 'shadows' });
    this.shadowLayers = Array.from({ length: layers }, (_, i) => this.shadowTex.createView({ dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1 }));
    this.cascadeCache = null;
    // bloom chain
    this.bloom = [];
    let bw = this.w, bh = this.h;
    for (let i = 0; i < 6; i++) {
      bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
      const t = tex(bw, bh, HDR, U.RENDER_ATTACHMENT | U.TEXTURE_BINDING, 1, 'bloom' + i);
      const buf = this.gpu.uniform(16);
      this.bloom.push({ tex: t, view: t.createView(), w: bw, h: bh, buf });
    }
    this.toneBuf = this.toneBuf || this.gpu.uniform(32, 'tone');
    this.frameBindGroups = null; this.waterBindGroup = null;
  }
  makeFrameBindGroups() {
    const d = this.device;
    const mk = (buf) => d.createBindGroup({ layout: this.frameLayout, entries: [
      { binding: 0, resource: { buffer: buf } }, { binding: 1, resource: this.shadowTex.createView({ dimension: '2d-array' }) },
      { binding: 2, resource: this.samplerShadow }, { binding: 3, resource: this.sky.texture.createView() },
      { binding: 4, resource: this.sky.irradiance.createView() }, { binding: 5, resource: this.samplerSky },
      { binding: 6, resource: { buffer: this.instanceBuffer } },
      { binding: 7, resource: { buffer: this.lightBuffer } }, { binding: 8, resource: { buffer: this.volumeBuffer } }] });
    this.frameBindGroups = { main: mk(this.frameMain), refl: mk(this.frameRefl) };
    this.shadowBindGroups = this.shadowViews.map((buf) => d.createBindGroup({ layout: this.shadowLayout, entries: [
      { binding: 0, resource: { buffer: buf } }, { binding: 6, resource: { buffer: this.instanceBuffer } }] }));
  }

  // ---------------- scene batching ----------------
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
        if (!g.cells.has(ck)) g.cells.set(ck, { mats: [], refs: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
        const c = g.cells.get(ck);
        c.mats.push(matrix); c.refs.push(t);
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
        const entry = { mesh: g.mesh, material: g.material, first: off, count: c.mats.length, center, radius: v3.dist(c.min, c.max) / 2, min: c.min, max: c.max, cell: ck };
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
  }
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
        for (let k = 0; k < 3; k++) { entry.min[k] = Math.min(entry.min[k], p[k] - r); entry.max[k] = Math.max(entry.max[k], p[k] + r); }
        entry.center = entry.min.map((v, k) => (v + entry.max[k]) / 2); entry.radius = v3.dist(entry.min, entry.max) / 2;
        // a copy moved far from its cell: regroup on the next frame so culling stays tight
        if (entry.max[0] - entry.min[0] > CELL * 4 || entry.max[2] - entry.min[2] > CELL * 4) this.rebuildPending = true;
      }
      const d = this.dirtyRange || (this.dirtyRange = [slot, slot + 1]);
      d[0] = Math.min(d[0], slot); d[1] = Math.max(d[1], slot + 1);
    }
    return true;
  }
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
  }
  uploadInstances(world) {
    const dyn = [];
    for (const [, t, m] of world.query('transform', 'model')) if (m.static === false && m.asset?.parts) dyn.push([t, m]);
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
      const data = new Float32Array(dynCount * 16);
      let i = 0;
      for (const [t, m] of dyn) {
        const mm = matrixOf(t);
        for (const part of m.asset.parts) {
          data.set(mm, i * 16);
          const center = m4.point(mm, part.mesh.bounds.center);
          this.dynamicGroups.push({ mesh: part.mesh, material: part.material, first: this.staticCount + i, count: 1, center, radius: part.mesh.bounds.radius * maxScale(t.scale) });
          i++;
        }
      }
      this.gpu.write(this.instanceBuffer, data, this.staticCount * 64);
    }
  }

  // ---------------- frame ----------------
  render(world, camera, env, canvas, dt) {
    const t0 = performance.now();
    this.time += dt;
    this.ensureTargets(canvas);
    this.watchStatic(world);
    if (world.renderVersion !== this.staticVersion || this.rebuildPending) { this.rebuildStatic(world); this.staticDirty = true; }
    this.uploadInstances(world);
    if (!this.frameBindGroups) this.makeFrameBindGroups();
    const d = this.device, enc = d.createCommandEncoder();
    const sunDir = sunDirection(env);
    const haze = env.haze ?? 1;
    this.sky.update(enc, sunDir, haze);
    const sunCol = env.sun === false ? [0, 0, 0] : sunColor(sunDir, haze).map((x) => x * (env.sunIntensity ?? 1));

    // camera
    const aspect = this.w / this.h, fov = camera.fov || 60 * DEG, near = camera.near || 0.1;
    this.fov = fov; this.frameNo = (this.frameNo || 0) + 1;
    const fwd = camera.forward();
    const view = m4.lookAt(camera.position, v3.add(camera.position, fwd));
    const proj = m4.perspectiveRevInf(fov, aspect, near);
    const viewProj = m4.mul(proj, view);
    const cullVP = m4.mul(m4.perspective(fov, aspect, near, env.drawDistance || 3000), view);
    const planes = frustumPlanes(cullVP);
    const water = [...world.query('water')][0]?.[1];

    this.uploadLights(world, camera.position);

    // shadows
    const cascades = this.computeCascades(camera, fwd, fov, aspect, near, sunDir);
    // far cascades are re-rendered every few frames; between renders they keep the matrix they were rendered with
    const sunKey = sunDir.map((v) => v.toFixed(3)).join() + this.qualityName + this.w;
    const force = this.cascadeKey !== sunKey || !this.cascadeCache; this.cascadeKey = sunKey;
    this.cascadeCache = force ? [] : this.cascadeCache;
    const renderCascade = cascades.list.map((c, i) => {
      const every = this.q.shadowInterval?.[i] || 1;
      const due = force || !this.cascadeCache[i] || (this.frameNo + i) % every === 0;
      if (due) this.cascadeCache[i] = c; else cascades.list[i] = this.cascadeCache[i];
      return due;
    });
    const frame = this.frameData(env, viewProj, view, camera.position, sunDir, sunCol, cascades, null);
    this.gpu.write(this.frameMain, frame);
    const stats = { draws: 0, triangles: 0, instances: 0 };
    this.tsActive = !!this.tsQuery && !this.tsBusy && (this.timing || this.profiling || env.dynamicResolution === true); this.tsNames = [];
    if (this.profiling) stats.byMaterial = {};
    for (let c = 0; c < (this.skip.has('shadows') ? 0 : Math.min(this.q.cascades, this.shadowLayers.length)); c++) {
      if (!renderCascade[c]) continue;
      const cs = cascades.list[c];
      this.gpu.write(this.shadowViews[c], new Float32Array([...cs.viewProj, ...camera.position, this.time, ...this.windVec(env), 0, 0, 0, 0]));
      const pass = enc.beginRenderPass({ label: 'shadow ' + c, colorAttachments: [], depthStencilAttachment: { view: this.shadowLayers[c], depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
        timestampWrites: this.tsw('shadows') });
      pass.setBindGroup(0, this.shadowBindGroups[c]);
      const cplanes = frustumPlanes(cs.viewProj);
      this.drawGroups(pass, cplanes, camera.position, (m) => this.shadowPipeline(m.alpha, m), stats, (m) => m.spec.castShadow !== false, 1, 'shadows');
      pass.end();
    }

    // planar reflection
    const reflOn = water && this.q.reflection > 0 && this.reflDepth && !this.skip.has('reflection');
    if (reflOn) {
      const R = m4.reflectY(water.level);
      const rView = m4.mul(view, R);
      const rVP = m4.mul(proj, rView);
      const rPos = [camera.position[0], 2 * water.level - camera.position[1], camera.position[2]];
      const rFrame = this.frameData(env, rVP, rView, rPos, sunDir, sunCol, cascades, [0, 1, 0, -water.level + 0.02]);
      this.gpu.write(this.frameRefl, rFrame);
      const pass = enc.beginRenderPass({ label: 'reflection', colorAttachments: [{ view: this.reflView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
        depthStencilAttachment: { view: this.reflDepthView, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' }, timestampWrites: this.tsw('reflection') });
      pass.setBindGroup(0, this.frameBindGroups.refl);
      const rPlanes = frustumPlanes(m4.mul(m4.perspective(fov, aspect, near, env.drawDistance || 3000), rView));
      this.drawGroups(pass, rPlanes, rPos, (m) => this.meshPipeline(m.kind, m.doubleSided, m.alpha, 1, true, m), stats, (m) => m.spec.reflect !== false, 0.5, 'reflection');
      pass.setPipeline(this.skyPipeline(1)); pass.setBindGroup(0, this.frameBindGroups.refl); pass.draw(3);
      pass.end();
    }

    // main pass
    const S = this.q.msaa;
    const main = enc.beginRenderPass({ label: 'main',
      colorAttachments: [{ ...(S > 1 ? { view: this.colorView, resolveTarget: this.resolvedView, storeOp: 'discard' } : { view: this.resolvedView, storeOp: 'store' }), loadOp: 'clear', clearValue: env.background ? [...linearColor(env.background), 1] : [0, 0, 0, 1] }],
      depthStencilAttachment: { view: this.depthView, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' }, timestampWrites: this.tsw('main') });
    main.setBindGroup(0, this.frameBindGroups.main);
    this.drawGroups(main, planes, camera.position, (m) => this.meshPipeline(m.kind, m.doubleSided, m.alpha, S, false, m), stats, null, 1, 'main');
    if (water && !this.skip.has('water')) this.drawWater(main, water, S, reflOn, stats);
    if (!env.background && !this.skip.has('sky')) { main.setPipeline(this.skyPipeline(S)); main.setBindGroup(0, this.frameBindGroups.main); main.draw(3); }
    if (!this.skip.has('particles')) this.drawParticles(main, world, S, stats);
    main.end();

    // bloom
    const bloomOn = this.q.bloom && !this.skip.has('bloom');
    if (bloomOn) this.drawBloom(enc, env);
    // tone map
    this.gpu.write(this.toneBuf, new Float32Array([
      env.exposure ?? 1.2, bloomOn ? (env.bloom ?? 0.06) : 0, env.vignette ?? 0.25, env.saturation ?? 1.05,
      env.contrast ?? 1.04, env.warmth ?? 0.3, this.time % 100, 0]));
    if (!this.toneBG) this.toneBG = this.device.createBindGroup({ layout: this.toneLayout, entries: [
      { binding: 0, resource: this.resolvedView }, { binding: 1, resource: this.bloom[0].view }, { binding: 2, resource: this.samplerClamp }, { binding: 3, resource: { buffer: this.toneBuf } }] });
    const toneBG = this.toneBG;
    const effects = (this.effects || []).filter((fx) => fx.enabled !== false);
    const screen = this.gpu.context.getCurrentTexture().createView();
    const ldr = effects.length ? this.effectTargets() : null;
    const out = enc.beginRenderPass({ label: 'tonemap', colorAttachments: [{ view: ldr ? ldr[0].view : screen, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
      timestampWrites: this.tsw('tonemap') });
    out.setPipeline(this.postPipeline('tone', ldr ? 'rgba8unorm' : this.gpu.format)); out.setBindGroup(0, toneBG); out.draw(3); out.end();
    effects.forEach((fx, i) => {
      const last = i === effects.length - 1, src = ldr[i % 2], dst = last ? screen : ldr[(i + 1) % 2].view;
      fx._buf = fx._buf || this.gpu.uniform(80, 'effect');
      const v = new Float32Array(20); v.set((fx.params || []).slice(0, 16)); v.set([this.time, this.w, this.h, 0], 16);
      this.gpu.write(fx._buf, v);
      const bg = this.device.createBindGroup({ layout: this.postLayout, entries: [{ binding: 0, resource: src.view }, { binding: 1, resource: this.samplerClamp }, { binding: 2, resource: { buffer: fx._buf } }] });
      const pass = enc.beginRenderPass({ label: 'effect ' + (fx.name || i), colorAttachments: [{ view: dst, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }], timestampWrites: this.tsw('effects') });
      pass.setPipeline(this.effectPipeline(fx, last ? this.gpu.format : 'rgba8unorm')); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
    });

    const names = this.tsActive ? this.tsNames.slice() : [];
    if (names.length) { enc.resolveQuerySet(this.tsQuery, 0, names.length * 2, this.tsResolve, 0); enc.copyBufferToBuffer(this.tsResolve, 0, this.tsRead, 0, names.length * 16); }
    d.queue.submit([enc.finish()]);
    if (names.length) {
      this.tsBusy = true;
      this.tsRead.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigInt64Array(this.tsRead.getMappedRange());
        const per = {};
        let t0n = t[0], t1n = t[1];
        names.forEach((n, i) => { const a = t[i * 2], b = t[i * 2 + 1]; if (a < t0n) t0n = a; if (b > t1n) t1n = b; per[n] = (per[n] || 0) + Number(b - a) / 1e6; });
        const total = Number(t1n - t0n) / 1e6;
        if (total > 0 && total < 1000) {
          this.stats.gpuMs = this.stats.gpuMs * 0.9 + total * 0.1;
          for (const [n, ms] of Object.entries(per)) this.stats.passes[n] = (this.stats.passes[n] ?? ms) * 0.9 + ms * 0.1;
        }
        this.tsRead.unmap(); this.tsBusy = false;
      }).catch(() => { this.tsBusy = false; });
    }
    this.adaptResolution(env);
    Object.assign(this.stats, stats, { gpuTiming: !!this.tsQuery && (this.timing || this.profiling || env.dynamicResolution === true), dynScale: this.dynScale || 1, cpuMs: this.stats.cpuMs * 0.9 + (performance.now() - t0) * 0.1, width: this.w, height: this.h });
  }

  /**
   * Game post effects, applied in order after tone mapping. Each: { name, code (WGSL body of effect()),
   * params: up to 16 floats, enabled }. Change params any frame (health tint, underwater, hit flash).
   */
  setEffects(list) { this.effects = list; return list; }
  effectTargets() {
    if (this.fxTargets && this.fxTargets.w === this.w && this.fxTargets.h === this.h) return this.fxTargets.list;
    const mk = () => { const t = this.device.createTexture({ size: [this.w, this.h], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }); return { tex: t, view: t.createView() }; };
    this.fxTargets?.list.forEach((x) => x.tex.destroy());
    this.fxTargets = { w: this.w, h: this.h, list: [mk(), mk()] };
    return this.fxTargets.list;
  }
  effectPipeline(fx, format) {
    const code = fx.code;
    if (!code) throw new Error('effect ' + (fx.name || '') + ' needs code (the WGSL body of effect(color, uv))');
    const key = 'fx|' + format + '|' + code;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.device.createShaderModule({ code: effectWGSL(code), label: 'effect ' + (fx.name || '') });
    mod.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`[effect ${fx.name || ''}] ${m.lineNum}:${m.linePos} ${m.message}`); });
    const p = this.device.createRenderPipeline({ label: key.slice(0, 40), layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.postLayout] }),
      vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] } });
    this.pipelines.set(key, p); return p;
  }

  /** Particle emitters from the world (`particles` component). Finished bursts are removed. */
  drawParticles(pass, world, samples, stats) {
    let bound = false;
    for (const [id, pe] of world.query('particles')) {
      const p = pe;
      const kind = p.kind === 'column' ? 1 : p.kind === 'burst' ? 2 : 0;
      if (kind === 2) {
        if (p.start === undefined) pe.start = p.start = this.time;
        if (this.time - p.start > (p.life ?? 1)) { world.destroy(id); continue; }
      }
      if (p.enabled === false) continue;
      if (!pe._gpu) {
        const buf = this.gpu.uniform(96, 'emitter');
        pe._gpu = { buf, bg: this.device.createBindGroup({ layout: this.particleLayout, entries: [{ binding: 0, resource: { buffer: buf } }] }) };
      }
      const count = Math.max(1, Math.round((p.count ?? 100) * (kind === 0 ? Math.min(1, this.q.density) : 1)));
      const c = linearColor(p.color || '#ffffff'), pos = p.position || [0, 0, 0];
      this.gpu.write(pe._gpu.buf, new Float32Array([
        ...pos, kind, p.size ?? 0.05, p.life ?? 2, p.speed ?? 1, p.spread ?? 0.3,
        ...c, p.opacity ?? 1, p.start ?? 0, count, p.gravity ?? 9.8, p.extent ?? 20,
        p.wind ?? 0.5, p.emissive ?? 0, p.seed ?? id, p.growth ?? 1, p.stretch ?? 0, p.wobble ?? 0, p.upward ?? 1, 0]));
      if (!bound) {
        pass.setPipeline(this.particlePipeline(samples)); pass.setBindGroup(0, this.frameBindGroups.main); bound = true;
      }
      pass.setBindGroup(1, pe._gpu.bg);
      pass.draw(6, count);
      stats.draws++; stats.triangles += count * 2;
    }
  }
  particlePipeline(samples) {
    const key = `particles|${samples}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const pm = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };
    const p = this.device.createRenderPipeline({
      label: key, layout: this.particlePL,
      vertex: { module: this.modules.particles, entryPoint: 'vs' },
      fragment: { module: this.modules.particles, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: pm, alpha: pm } }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH, depthWriteEnabled: false, depthCompare: 'greater' }, multisample: { count: samples },
    });
    this.pipelines.set(key, p); return p;
  }

  /**
   * Dynamic resolution: lowers the internal resolution when the GPU cannot hold the target frame time and raises it back
   * when there is room, so the game slows down in sharpness instead of in smoothness. Opt-in: env.dynamicResolution = true;
   * env.targetFps sets the goal (default 60). Off for fixed-size renders (CLI pictures).
   */
  adaptResolution(env) {
    if (env.dynamicResolution !== true || this.fixedSize || !this.tsQuery) { this.dynScale = 1; return; }
    this.dynFrames = (this.dynFrames || 0) + 1;
    if (this.dynFrames < 45) return;
    this.dynFrames = 0;
    const budget = 1000 / (env.targetFps || 60), gpu = this.stats.gpuMs, cur = this.dynScale || 1, min = env.minResolution || 0.6;
    let next = cur;
    if (gpu > budget * 0.92) next = Math.max(min, cur * Math.sqrt(budget * 0.85 / gpu));
    else if (gpu < budget * 0.65 && cur < 1) next = Math.min(1, cur * 1.08);
    next = Math.round(next * 20) / 20;
    if (next !== cur) { this.dynScale = next; }
  }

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
  }

  /**
   * Compiles every pipeline a material can need (main, reflection, shadow) ahead of time, so nothing compiles mid-game.
   * Shader compilation is the usual cause of hitches, especially in Safari.
   */
  prewarm(materials) {
    const S = this.q.msaa;
    for (const m of materials) {
      this.meshPipeline(m.kind, m.doubleSided, m.alpha, S, false, m);
      if (this.q.reflection > 0) this.meshPipeline(m.kind, m.doubleSided, m.alpha, 1, true, m);
      if (m.spec.castShadow !== false) this.shadowPipeline(m.alpha, m);
    }
    this.skyPipeline(S); if (this.q.reflection > 0) this.skyPipeline(1);
    this.waterPipeline(S); this.particlePipeline(S);
    this.postPipeline('down', HDR); this.postPipeline('up', HDR, true); this.postPipeline('tone', this.gpu.format);
  }

  /** Timestamp writes for one render pass (per-pass GPU timing in stats.passes). */
  tsw(name) {
    if (!this.tsActive || this.tsNames.length >= 32) return undefined;
    const k = this.tsNames.length; this.tsNames.push(name);
    return { querySet: this.tsQuery, beginningOfPassWriteIndex: k * 2, endOfPassWriteIndex: k * 2 + 1 };
  }

  drawGroups(pass, planes, camPos, pipelineFor, stats, filter, distanceScale = 1, passName = '') {
    let lastPipe = null, lastMat = null, lastMesh = null;
    const lists = this.dynamicGroups.length ? [this.staticGroups, this.dynamicGroups] : [this.staticGroups];
    // consecutive visible cells of the same mesh and material are contiguous in the instance buffer: one draw covers them
    let pend = null;
    const flush = () => {
      if (!pend) return;
      pass.drawIndexed(pend.mesh.indexCount, pend.count, 0, 0, pend.first);
      stats.draws++; stats.triangles += pend.mesh.triangles * pend.count; stats.instances += pend.count;
      pend = null;
    };
    // passes that only need coarse detail (shadows, reflections) switch to simpler meshes sooner
    const lodBias = passName === 'main' ? 1 : 2, q = this.q;
    const pxPerRad = (this.h / 2) / Math.tan((this.fov || 1.1) / 2);
    const occlusion = passName === 'main' && this.occluder && !this.skip.has('occlusion');
    const occCache = occlusion ? (this.occCache = this.occCache?.frame === this.frameNo && this.occCache.pass === passName ? this.occCache : { frame: this.frameNo, pass: passName, map: new Map() }) : null;
    for (const groups of lists) for (const g of groups) {
      const m = g.material;
      if (filter && !filter(m)) continue;
      if (this.skip.size && ((this.skip.has('foliage') && m.alpha) || (this.skip.has('grass') && m.maxDistance) || (this.skip.has('terrain') && m.kind === 'terrain') || (this.skip.has('opaque') && !m.alpha && m.kind !== 'terrain'))) continue;
      if (!sphereInFrustum(planes, g.center, g.radius)) continue;
      const near = Math.max(0, v3.dist(camPos, g.center) - g.radius);
      if (m.maxDistance && near > m.maxDistance * distanceScale) continue;
      // too small to see: a mesh that covers less than ~tinyPx pixels at the nearest point of its cell
      const r = g.mesh.bounds.radius;
      if (!this.skip.has('tiny') && near > 0 && (r / near) * pxPerRad < q.tinyPx * lodBias) continue;
      if (occCache && g.cell && near > 30) {
        let hidden = occCache.map.get(g.cell);
        if (hidden === undefined) { hidden = this.hiddenByTerrain(camPos, g.min, g.max); occCache.map.set(g.cell, hidden); }
        if (hidden) continue;
      }
      let mesh = g.mesh;
      if (mesh.lods && !this.skip.has('lod')) for (const l of mesh.lods) if (near * lodBias > l.distance * r * q.lodScale) mesh = l.mesh;
      const pipe = pipelineFor(m);
      if (pend && pend.pipe === pipe && pend.mat === m && pend.mesh === mesh && pend.first + pend.count === g.first) { pend.count += g.count; }
      else {
        flush();
        if (pipe !== lastPipe) { pass.setPipeline(pipe); lastPipe = pipe; }
        if (m !== lastMat) { pass.setBindGroup(1, m.bindGroup); lastMat = m; }
        if (mesh !== lastMesh) { pass.setVertexBuffer(0, mesh.vb); pass.setIndexBuffer(mesh.ib, 'uint32'); lastMesh = mesh; }
        pend = { pipe, mat: m, mesh, first: g.first, count: g.count };
      }
      if (stats.byMaterial) {
        const key = passName + ':' + (m.spec.name || 'material#' + m.id);
        const e = stats.byMaterial[key] || (stats.byMaterial[key] = { pass: passName, material: m.spec.name || 'material#' + m.id, draws: 0, triangles: 0, instances: 0, alpha: m.alpha });
        e.draws++; e.triangles += g.mesh.triangles * g.count; e.instances += g.count;
      }
    }
    flush();
  }

  drawWater(pass, water, samples, reflOn, stats) {
    if (!water.gpu) {
      const g = this.gpu;
      const size = water.size || 2000, n = 64;
      const verts = [], idx = [];
      const cx = water.center?.[0] || 0, cz = water.center?.[1] || 0;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) verts.push(cx - size / 2 + (size * i) / n, 0, cz - size / 2 + (size * j) / n, 0, 1, 0, 0, 0, 1, 1, 1, 1);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; idx.push(a, a + n + 1, a + n + 2, a, a + n + 2, a + 1); }
      water.gpu = { mesh: this.createMesh({ vertices: new Float32Array(verts), indices: new Uint32Array(idx), triangles: idx.length / 3, bounds: { center: [cx, water.level, cz], radius: size } }, 'water'), buf: g.uniform(64, 'water') };
      let height = this.flatHeight, area = [0, 0, 1, 0];
      if (water.heightmap) {
        const hm = water.heightmap;
        height = this.device.createTexture({ size: [hm.res, hm.res], format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
        this.device.queue.writeTexture({ texture: height }, toHalf(hm.data), { bytesPerRow: hm.res * 2 }, [hm.res, hm.res]);
        area = [-hm.size / 2, -hm.size / 2, hm.size, 1];
      }
      water.gpu.height = height; water.gpu.area = area;
      water.gpu.wave = this.textures.get({ recipe: 'waterNormal', seed: 3 }, 512).then((b) => {
        const t = g.textureFromMips(b.normal, b.size, 'rgba8unorm', 'water waves'); g.uploadMips(t, b.normal, b.size); water.gpu.waveTex = t; water.gpu.bg = null;
      });
    }
    const wg = water.gpu;
    const deep = linearColor(water.deep || '#0e2a33'), shallow = linearColor(water.shallow || '#2f6f6a');
    this.gpu.write(wg.buf, new Float32Array([...deep, water.level, ...shallow, water.clarity ?? 1.2, ...wg.area, water.waveScale ?? 1, water.waveStrength ?? 0.35, reflOn ? 1 : 0, water.foam ?? 0.6]));
    const reflKey = this.reflView; // the texture is recreated with the targets: rebind
    if (!wg.bg || wg.bgRefl !== reflKey || wg.bgSize !== this.size.join()) {
      wg.bg = this.device.createBindGroup({ layout: this.waterLayout, entries: [
        { binding: 0, resource: { buffer: wg.buf } }, { binding: 1, resource: (wg.waveTex || this.defaults.normal).createView() },
        { binding: 2, resource: wg.height.createView() }, { binding: 3, resource: this.reflView }, { binding: 4, resource: this.samplerRepeatClampless() }] });
      wg.bgRefl = reflKey; wg.bgSize = this.size.join();
    }
    pass.setPipeline(this.waterPipeline(samples));
    pass.setBindGroup(1, wg.bg);
    pass.setVertexBuffer(0, wg.mesh.vb); pass.setIndexBuffer(wg.mesh.ib, 'uint32');
    pass.drawIndexed(wg.mesh.indexCount);
    stats.draws++; stats.triangles += wg.mesh.triangles;
  }
  samplerRepeatClampless() { return this.gpu.sampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 4 }); }

  drawBloom(enc, env) {
    const levels = this.bloom;
    const run = (pipeline, src, srcW, srcH, dst, params, load = 'clear') => {
      const pk = params.join();
      if (dst.paramKey !== pk) { this.gpu.write(dst.buf, new Float32Array(params)); dst.paramKey = pk; }
      const bg = dst.downBG || (dst.downBG = this.device.createBindGroup({ layout: this.postLayout, entries: [{ binding: 0, resource: src }, { binding: 1, resource: this.samplerClamp }, { binding: 2, resource: { buffer: dst.buf } }] }));
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: dst.view, loadOp: load, storeOp: 'store', clearValue: [0, 0, 0, 0] }], timestampWrites: this.tsw('bloom') });
      pass.setPipeline(pipeline); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
    };
    const down = this.postPipeline('down', HDR), up = this.postPipeline('up', HDR, true);
    run(down, this.resolvedView, this.w, this.h, levels[0], [1 / this.w, 1 / this.h, env.bloomThreshold ?? 1.2, 1]);
    for (let i = 1; i < levels.length; i++) run(down, levels[i - 1].view, levels[i - 1].w, levels[i - 1].h, levels[i], [1 / levels[i - 1].w, 1 / levels[i - 1].h, 0, 0]);
    for (let i = levels.length - 1; i > 0; i--) {
      // separate uniform per upsample step to avoid overwriting the downsample params mid-frame
      const dst = levels[i - 1];
      if (!dst.upBuf) { dst.upBuf = this.gpu.uniform(16); this.gpu.write(dst.upBuf, new Float32Array([1 / levels[i].w, 1 / levels[i].h, 0, 0])); }
      const bg = dst.upBG || (dst.upBG = this.device.createBindGroup({ layout: this.postLayout, entries: [{ binding: 0, resource: levels[i].view }, { binding: 1, resource: this.samplerClamp }, { binding: 2, resource: { buffer: dst.upBuf } }] }));
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: dst.view, loadOp: 'load', storeOp: 'store' }], timestampWrites: this.tsw('bloom') });
      pass.setPipeline(up); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
    }
  }

  /** Local lights and ambient volumes from the world: `light` + `transform`, `ambientVolume`. Nearest lights win when over the limit. */
  uploadLights(world, camPos) {
    const list = [];
    for (const [, t, l] of world.query('transform', 'light')) {
      if (l.enabled === false) continue;
      const p = t.position || [0, 0, 0], off = l.offset || [0, 0, 0];
      const pos = [p[0] + off[0], p[1] + off[1], p[2] + off[2]];
      list.push({ l, pos, d: v3.dist(pos, camPos) - (l.range || 8) });
    }
    list.sort((a, b) => a.d - b.d);
    const n = Math.min(list.length, MAX_LIGHTS), data = new Float32Array(Math.max(1, n) * 16);
    for (let i = 0; i < n; i++) {
      const { l, pos } = list[i];
      const c = linearColor(l.color || '#ffd9a0');
      let intensity = l.intensity ?? 3;
      if (l.flicker) intensity *= 1 - l.flicker * (0.5 + 0.5 * Math.sin(this.time * 13.1 + i * 7) * Math.sin(this.time * 7.3 + i));
      const dir = v3.norm(l.direction || [0, -1, 0]);
      const outer = Math.cos(((l.angle ?? 45) / 2) * DEG), inner = Math.cos(((l.angle ?? 45) / 2) * DEG * (1 - (l.softness ?? 0.3)));
      data.set([...pos, l.range || 8, ...c, intensity, ...dir, outer, inner, 0, l.type === 'spot' ? 1 : 0, 0], i * 16);
    }
    if (n) this.gpu.write(this.lightBuffer, data);
    this.lightCount = n;
    const vols = [];
    for (const [, v] of world.query('ambientVolume')) if (vols.length < MAX_VOLUMES) vols.push(v);
    if (vols.length) {
      const vd = new Float32Array(vols.length * 8);
      vols.forEach((v, i) => vd.set([...v.center, v.ambient ?? 0.15, v.size[0] / 2, v.size[1] / 2, v.size[2] / 2, v.softness ?? 0.6], i * 8));
      this.gpu.write(this.volumeBuffer, vd);
    }
    this.volumeCount = vols.length;
  }

  windVec(env) {
    const w = env.wind || {}, a = (w.direction ?? 60) * DEG, s = w.strength ?? 0.25;
    const gust = Math.sin(this.time * 0.37) * Math.sin(this.time * 0.11) * (w.gust ?? 0.4);
    return [Math.cos(a), Math.sin(a), s, gust];
  }

  computeCascades(camera, fwd, fov, aspect, near, sunDir) {
    const n = this.q.cascades, far = this.q.shadowDistance, size = this.q.shadowSize;
    const splits = [];
    for (let i = 1; i <= n; i++) { const t = i / n; splits.push(0.6 * near * Math.pow(far / near, t) + 0.4 * (near + (far - near) * t)); }
    const up = Math.abs(sunDir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const lightView = m4.lookAt(sunDir, [0, 0, 0], up);
    const right = v3.norm(v3.cross(fwd, [0, 1, 0])), camUp = v3.cross(right, fwd);
    const th = Math.tan(fov / 2);
    const list = [];
    let prev = near;
    for (let i = 0; i < n; i++) {
      const dn = prev, df = splits[i];
      const corners = [];
      for (const dd of [dn, df]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        corners.push(v3.add(camera.position, v3.add(v3.scale(fwd, dd), v3.add(v3.scale(right, sx * th * aspect * dd), v3.scale(camUp, sy * th * dd)))));
      }
      const center = corners.reduce((a, c) => v3.add(a, c), [0, 0, 0]).map((x) => x / 8);
      let r = 0; for (const c of corners) r = Math.max(r, v3.dist(c, center));
      r = Math.ceil(r * 16) / 16;
      const lc = m4.point(lightView, center);
      const texel = (2 * r) / size;
      const sx = Math.floor(lc[0] / texel) * texel, sy = Math.floor(lc[1] / texel) * texel;
      const proj = m4.ortho(sx - r, sx + r, sy - r, sy + r, -lc[2] - r - 400, -lc[2] + r);
      list.push({ viewProj: m4.mul(proj, lightView), split: df, texel });
      prev = df;
    }
    return { list, splits };
  }

  frameData(env, viewProj, view, camPos, sunDir, sunCol, cascades, clip) {
    const f = new Float32Array(FRAME_FLOATS);
    f.set(viewProj, 0); f.set(view, 16); f.set(m4.invert(viewProj), 32);
    cascades.list.forEach((c, i) => f.set(c.viewProj, 48 + i * 16));
    f.set([...camPos, this.time], 112);
    f.set([...sunDir, env.groundAlbedo ?? 0.22], 116);
    f.set([...sunCol, env.exposure ?? 1], 120);
    const fog = env.fog || {};
    f.set([fog.density ?? 0.0025, fog.heightFalloff ?? 0.05, fog.height ?? 0, fog.max ?? 0.92], 124);
    const sp = [0, 0, 0, 0]; cascades.list.forEach((c, i) => (sp[i] = c.split));
    f.set(sp, 128);
    f.set([1 / this.q.shadowSize, 0.0004, 1.5, this.q.cascades], 132);
    f.set(clip || [0, 0, 0, 0], 136);
    f.set([this.w, this.h, 1 / this.w, 1 / this.h], 140);
    f.set(this.windVec(env), 144);
    const sky = env.sky || {};
    f.set([env.clouds ?? 0.45, env.cloudSpeed ?? 4, sky.ambient ?? 1.5, sky.reflections ?? 1], 148);
    const ct = [0, 0, 0, 0]; cascades.list.forEach((c, i) => (ct[i] = c.texel));
    f.set(ct, 152);
    f.set([this.lightCount || 0, this.volumeCount || 0, 0, 0], 156);
    return f;
  }
}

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
