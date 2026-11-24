// Renderer resources: bind group layouts, built-in shader modules, default textures and samplers, meshes, materials and
// render targets. Methods installed on Renderer (renderer.js); `this` is the renderer.
import { linearColor } from '../core/math.js';
import { SHADOW_WGSL } from './shaders/mesh.js';
import { SKY_DRAW_WGSL } from './shaders/sky.js';
import { WATER_WGSL } from './shaders/water.js';
import { BLOOM_DOWN_WGSL, BLOOM_UP_WGSL, TONEMAP_WGSL } from './shaders/post.js';
import { PARTICLES_WGSL } from './shaders/particles.js';

export const HDR = 'rgba16float', DEPTH = 'depth32float';
export const VERTEX_LAYOUT = [{ arrayStride: 48, attributes: [
  { shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' },
  { shaderLocation: 2, offset: 24, format: 'float32x2' }, { shaderLocation: 3, offset: 32, format: 'float32x4' }] }];

export const resources = {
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
  },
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
  },

  createMesh(data, label) {
    const g = this.gpu;
    return {
      id: this.meshId++, label,
      vb: g.buffer(data.vertices, GPUBufferUsage.VERTEX, label), ib: g.buffer(data.indices, GPUBufferUsage.INDEX, label),
      indexCount: data.indices.length, triangles: data.triangles, bounds: data.bounds,
    };
  },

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
  },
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
  },
  bindMaterial(mat, albedo, normal, orm) {
    const view = (t) => t.createView({ dimension: '2d-array' });
    mat.bindGroup = this.device.createBindGroup({ layout: this.matLayout, entries: [
      { binding: 0, resource: { buffer: mat.buffer } }, { binding: 1, resource: view(albedo) }, { binding: 2, resource: view(normal) },
      { binding: 3, resource: view(orm) }, { binding: 4, resource: this.samplerRepeat }] });
  },

  /** Size-dependent targets: MSAA color, resolved color, depth, reflection, shadow array, bloom chain. */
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
  },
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
  },
};
