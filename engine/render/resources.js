import { vertexLayout, slotInput, packMaterial, MATERIAL_BYTES, MATERIAL_MAPS, EMISSIVE_BINDING, LAYER_BINDING } from './layouts.js';
import { layerPlan, packLayers, isTerrainLayers, hasSurfaceFeatures, LAYER_FLOATS, DETAIL_BINDING } from './shaders/layers.js';
import { ImageLoader } from '../assets/images.js';
import { TextureGen } from '../assets/texgen.js';
import { checkKeys, reportError, warn, MATERIAL_SCHEMA } from '../core/validate.js';
import { SHADOW_WGSL } from './shaders/mesh.js';
import { skyDrawWGSL } from './shaders/sky.js';
import { WATER_WGSL } from './shaders/water.js';
import { BLOOM_DOWN_WGSL, BLOOM_UP_WGSL, TONEMAP_WGSL, UPSCALE_WGSL } from './shaders/post.js';
import { PARTICLES_WGSL } from './shaders/particles.js';
import { GI_ACCESS, GI_STUB, RT_REFL_ACCESS, RT_REFL_STUB, RT_GI_ACCESS, RT_GI_STUB, RT_LOCAL_ACCESS, RT_LOCAL_STUB } from './shaders/common.js';
import { RT_SURF_ACCESS, RT_SURF_STUB, RT_SURF_BINDING } from './shaders/rt-surface-access.js';

export const HDR = 'rgba16float', DEPTH = 'depth32float', GBUF = 'rgba8unorm', LINDEPTH = 'r32float', VELOCITY = 'rg16float';
export const VERTEX_LAYOUT = vertexLayout([]);

export const resources = {
  initLayouts() {
    const d = this.device, VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, F = GPUShaderStage.FRAGMENT, V = GPUShaderStage.VERTEX;
    this.frameLayout = d.createBindGroupLayout({ label: 'frame', entries: this.frameEntries = [
      { binding: 0, visibility: VF, buffer: { type: 'uniform' } },
      { binding: 1, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d-array' } },
      { binding: 2, visibility: F, sampler: { type: 'comparison' } },
      { binding: 3, visibility: F, texture: { sampleType: 'float' } },
      { binding: 4, visibility: F, texture: { sampleType: 'float' } },
      { binding: 5, visibility: F, sampler: { type: 'filtering' } },
      { binding: 6, visibility: V, buffer: { type: 'read-only-storage' } },
      { binding: 7, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 8, visibility: VF, buffer: { type: 'read-only-storage' } },
      { binding: 9, visibility: V, buffer: { type: 'read-only-storage' } },
      { binding: 10, visibility: F, texture: { sampleType: 'depth' } },
      { binding: 11, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 12, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 13, visibility: F, texture: { sampleType: 'float' } },
      { binding: 14, visibility: F, texture: { sampleType: 'unfilterable-float' } },
      { binding: 15, visibility: F, texture: { sampleType: 'float' } },
      { binding: 16, visibility: F, buffer: { type: 'read-only-storage' } },
      { binding: 17, visibility: F, texture: { sampleType: 'float', viewDimension: 'cube-array' } },
      { binding: 18, visibility: V, buffer: { type: 'read-only-storage' } },
      { binding: 19, visibility: V, buffer: { type: 'read-only-storage' } },
      ...((this.giBinding = d.limits.maxSampledTexturesPerShaderStage >= (d.limits.maxSampledTexturesPerShaderStage >= 20 ? 21 : 17)) ? [{ binding: 27, visibility: VF, texture: { sampleType: 'float' } }] : []),
      ...((this.rtReflBinding = d.limits.maxSampledTexturesPerShaderStage >= 25) ? [{ binding: 28, visibility: F, texture: { sampleType: 'float' } }] : []),
      ...((this.rtGIBinding = d.limits.maxSampledTexturesPerShaderStage >= 26) ? [{ binding: 29, visibility: F, texture: { sampleType: 'float' } }] : []),
      ...((this.rtLocalBinding = d.limits.maxSampledTexturesPerShaderStage >= 27) ? [{ binding: 30, visibility: F, texture: { sampleType: 'float' } }] : []),
      ...((this.rtSurfBinding = d.limits.maxSampledTexturesPerShaderStage >= 27 + (this.rtLocalBinding ? 1 : 0)) ? [{ binding: RT_SURF_BINDING, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } }] : []),
      ...((this.frameExt = d.limits.maxSampledTexturesPerShaderStage >= 20 + (this.giBinding ? 1 : 0) && d.limits.maxStorageBuffersPerShaderStage >= 8) ? [
        { binding: 20, visibility: F, texture: { sampleType: 'float' } }, { binding: 21, visibility: F, buffer: { type: 'read-only-storage' } },
        { binding: 22, visibility: F, buffer: { type: 'read-only-storage' } },
        { binding: 23, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } }, { binding: 24, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 25, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } }, { binding: 26, visibility: F, sampler: { type: 'filtering' } }] : [])] });
    this.matLayout = d.createBindGroupLayout({ label: 'material', entries: this.matEntries = [
      { binding: 0, visibility: VF, buffer: { type: 'uniform' } },
      { binding: 1, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: 2, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: 3, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: 4, visibility: F, sampler: { type: 'filtering' } },
      ...Array.from({ length: MATERIAL_MAPS }, (_, i) => ({ binding: 5 + i, visibility: F, texture: { sampleType: 'float' } })),
      { binding: EMISSIVE_BINDING, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      { binding: LAYER_BINDING, visibility: F, buffer: { type: 'uniform' } },
      ...((this.detailExt = d.limits.maxSampledTexturesPerShaderStage >= (this.frameExt ? 23 : 19) + (this.giBinding ? 1 : 0)) ? [0, 1, 2].map((k) => ({ binding: DETAIL_BINDING + k, visibility: F, texture: { sampleType: 'float', viewDimension: '2d-array' } })) : [])] });
    this.shadowLayout = d.createBindGroupLayout({ label: 'shadow view', entries: [
      { binding: 0, visibility: V, buffer: { type: 'uniform' } },
      { binding: 6, visibility: V, buffer: { type: 'read-only-storage' } },
      { binding: 9, visibility: V, buffer: { type: 'read-only-storage' } }] });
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
    this.checkStageLimits('main pass', [this.frameEntries, this.matEntries]);
    this.mainPL = d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.matLayout] });
    this.shadowPL = d.createPipelineLayout({ bindGroupLayouts: [this.shadowLayout, this.matLayout] });
    this.waterPL = d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.waterLayout] });
    this.skyLayout = d.createBindGroupLayout({ label: 'sky', entries: [
      { binding: 0, visibility: F, buffer: { type: 'uniform' } },
      { binding: 1, visibility: F, texture: { sampleType: 'float' } }] });
    this.skyPL = d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.skyLayout] });
    this.skyUser = this.gpu.uniform(320, 'sky user');
    this.skyBG = d.createBindGroup({ layout: this.skyLayout, entries: [{ binding: 0, resource: { buffer: this.skyUser } }, { binding: 1, resource: this.sky.transmittance.createView() }] });
    this.particleLayout = d.createBindGroupLayout({ label: 'emitter', entries: [{ binding: 0, visibility: VF, buffer: { type: 'uniform' } }] });
    this.particlePL = d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.particleLayout] });
    this.modules = {
      shadow: this.compile(slotInput(SHADOW_WGSL), 'shadow'), sky: this.compile(skyDrawWGSL(), 'sky'), water: this.compile(WATER_WGSL, 'water'),
      down: this.compile(BLOOM_DOWN_WGSL, 'bloom down'), up: this.compile(BLOOM_UP_WGSL, 'bloom up'), tone: this.compile(TONEMAP_WGSL, 'tone map'), upscale: this.compile(UPSCALE_WGSL, 'upscale'),
      particles: this.compile(PARTICLES_WGSL, 'particles'),
    };
  },
  checkStageLimits(label, entryLists) {
    const L = this.device.limits, count = {};
    for (const entries of entryLists) for (const e of entries) for (const [stage, bit] of [['vertex', GPUShaderStage.VERTEX], ['fragment', GPUShaderStage.FRAGMENT], ['compute', GPUShaderStage.COMPUTE]]) {
      if (!(e.visibility & bit)) continue;
      const kind = e.texture ? 'maxSampledTexturesPerShaderStage' : e.buffer?.type === 'read-only-storage' || e.buffer?.type === 'storage' ? 'maxStorageBuffersPerShaderStage' : e.buffer ? 'maxUniformBuffersPerShaderStage' : e.sampler ? 'maxSamplersPerShaderStage' : null;
      if (kind) count[stage + ' ' + kind] = (count[stage + ' ' + kind] || 0) + 1;
    }
    for (const [k, n] of Object.entries(count)) { const lim = L[k.split(' ')[1]]; if (n > lim) throw new Error(`${label}: ${n} bindings of ${k} but this device allows ${lim}; move rarely used bindings to their own bind group`); }
    return count;
  },
  compile(code, label) {
    if (!this.giBinding && code.includes(GI_ACCESS)) code = code.replaceAll(GI_ACCESS, GI_STUB);
    if (!this.rtReflBinding && code.includes(RT_REFL_ACCESS)) code = code.replaceAll(RT_REFL_ACCESS, RT_REFL_STUB);
    if (!this.rtGIBinding && code.includes(RT_GI_ACCESS)) code = code.replaceAll(RT_GI_ACCESS, RT_GI_STUB);
    if (!this.rtLocalBinding && code.includes(RT_LOCAL_ACCESS)) code = code.replaceAll(RT_LOCAL_ACCESS, RT_LOCAL_STUB);
    if (!this.rtSurfBinding && code.includes(RT_SURF_ACCESS)) code = code.replaceAll(RT_SURF_ACCESS, RT_SURF_STUB);
    const mod = this.device.createShaderModule({ code, label });
    mod.getCompilationInfo().then((info) => {
      const lines = code.split('\n');
      for (const m of info.messages) if (m.type === 'error') reportError(`shader "${label}" ${m.lineNum}:${m.linePos} ${m.message} | ${(lines[m.lineNum - 1] || '').trim().slice(0, 160)}`);
    }).catch(() => {});
    return mod;
  },
  initDefaults() {
    const g = this.gpu;
    this.defaults = { albedo: g.solidTexture([255, 255, 255, 255], 'rgba8unorm-srgb'), normal: g.solidTexture([128, 128, 255, 255]), orm: g.solidTexture([255, 255, 0, 255]), map: g.solidTexture([255, 255, 255, 255]) };
    this.samplerRepeat = g.sampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8 });
    this.samplerClamp = g.sampler({ addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear' });
    this.samplerSky = g.sampler({ addressModeU: 'repeat', addressModeV: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
    this.samplerShadow = g.sampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
    this.flatHeight = this.device.createTexture({ size: [1, 1], format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.device.queue.writeTexture({ texture: this.flatHeight }, new Uint16Array([0xd640]), { bytesPerRow: 2 }, [1, 1]);
    this.images = new ImageLoader(this);
    this.texgen = new TextureGen(this, this.textures);
  },

  dummies() {
    if (this._dummies) return this._dummies;
    const d = this.device, U = GPUTextureUsage;
    const t = (format, data, bytes) => { const x = d.createTexture({ size: [1, 1], format, usage: U.TEXTURE_BINDING | U.COPY_DST }); d.queue.writeTexture({ texture: x }, data, { bytesPerRow: bytes }, [1, 1]); return x.createView(); };
    const cube = d.createTexture({ size: [1, 1, 6], format: 'rgba8unorm', usage: U.TEXTURE_BINDING | U.COPY_DST });
    this._dummies = {
      atlas: this.atlasDummy.createView(), white: t('rgba8unorm', new Uint8Array([255, 255, 255, 255]), 4), black: t('rgba8unorm', new Uint8Array([0, 0, 0, 255]), 4), clear: t('rgba8unorm', new Uint8Array([0, 0, 0, 0]), 4),
      gbuf: t('rgba8unorm', new Uint8Array([128, 128, 128, 0]), 4), depth: t('r32float', new Float32Array([65000]), 4), cube: cube.createView({ dimension: 'cube-array' }),
      storage: d.createBuffer({ size: 256, usage: GPUBufferUsage.STORAGE, label: 'empty' }),
      array: (() => { const a = d.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: U.TEXTURE_BINDING | U.COPY_DST }); return a.createView({ dimension: '2d-array' }); })(),
    };
    return this._dummies;
  },

  createMesh(data, label) {
    const g = this.gpu, attributes = data.attributes || [];
    if (this.memory) { this.memory.meshes++; this.memory.meshBytes += data.vertices.byteLength + data.indices.byteLength; }
    return {
      bytes: data.vertices.byteLength + data.indices.byteLength,
      id: this.meshId++, label,
      vb: g.buffer(data.vertices, GPUBufferUsage.VERTEX, label), ib: g.buffer(data.indices, GPUBufferUsage.INDEX, label),
      indexCount: data.indices.length, triangles: data.triangles, bounds: data.bounds,
      attributes, layout: attributes.join(','),
    };
  },

  destroyMesh(mesh) {
    if (!mesh || mesh.destroyed) return;
    mesh.destroyed = true;
    mesh.vb?.destroy(); mesh.ib?.destroy(); mesh.wire?.ib?.destroy();
    if (mesh.meshletGPU) { mesh.meshletGPU.buffer?.destroy(); mesh.meshletGPU.info?.destroy(); this.meshletMeshes = Math.max(0, (this.meshletMeshes || 0) - 1); }
    if (this.memory) { this.memory.meshes--; this.memory.meshBytes -= mesh.bytes || 0; }
    for (const l of mesh.lods || []) this.destroyMesh(l.mesh);
  },

  createMaterial(spec = {}, { geometry = null, geometryKey = '' } = {}) {
    const g = this.gpu;
    checkKeys(spec, MATERIAL_SCHEMA, `material "${spec.name || 'unnamed'}"`);
    if ((spec.params?.length || 0) > 16) warn(`material "${spec.name || 'unnamed'}" has ${spec.params.length} params: only the first 16 reach the shader`);
    if ((spec.maps?.length || 0) > MATERIAL_MAPS) warn(`material "${spec.name || 'unnamed'}" has ${spec.maps.length} maps: only the first ${MATERIAL_MAPS} are bound`);
    const mat = { id: this.matId++, spec, buffer: g.uniform(MATERIAL_BYTES, 'material ' + (spec.name || '')), hasTexture: false, layouts: new Set(), images: {}, holds: [] };
    if (this.memory) this.memory.materials++;
    if (spec.shader) mat.shaderKey = JSON.stringify(spec.shader);
    mat.kind = isTerrainLayers(spec.layers) ? 'terrain' : 'std';
    if ((spec.layers?.length || hasSurfaceFeatures(spec)) && mat.kind === 'std') {
      mat.layered = layerPlan(spec, { ownDetail: this.detailExt });
      mat.shaderKey = (mat.shaderKey || '') + '|layers ' + mat.layered.key;
      mat.layerBuffer = g.uniform(LAYER_FLOATS * 4, 'layers ' + (spec.name || ''));
      mat.baseTexture = !!spec.texture;
    }
    if (mat.shaderKey) this.shaderRefs.set(mat.shaderKey, (this.shaderRefs.get(mat.shaderKey) || 0) + 1);
    mat.transparent = (spec.opacity ?? 1) < 1 || (spec.transmission || 0) > 0;
    mat.alpha = (spec.alphaTest || 0) > 0 && !mat.transparent;
    mat.doubleSided = !!spec.doubleSided || mat.alpha;
    mat.maxDistance = spec.maxDistance || 0;
    this.writeMaterial(mat);
    this.bindMaterial(mat, this.defaults.albedo, this.defaults.normal, this.defaults.orm);
    this.loadMaps(mat);
    const imagesReady = this.loadImages(mat);
    const sets = mat.layered ? (mat.layered.textures.length ? mat.layered.textures : null) : spec.layers || (spec.texture ? [spec.texture] : null);
    const compress = spec.compress ?? !!this.features?.textures?.compress;
    const size = this.fitTextureBudget(Math.min(spec.textureSize || this.q.textureSize, this.q.textureSize * 2), sets?.length || 0, compress, spec.name);
    if (sets) {
      const own = (t) => () => [t.albedo, t.normal, t.orm].forEach((x) => x.destroy()), shared = (t) => () => this.texgen.unref(t);
      const apply = (t, release) => {
        if (mat.destroyed) return release();
        const old = mat.textureHold;
        mat.textures = [t.albedo, t.normal, t.orm];
        mat.normalFormat = t.normal.format;
        mat.textureSet = t; mat.textureHold = release;
        this.bindMaterial(mat, ...mat.textures);
        mat.hasTexture = true; this.writeMaterial(mat);
        if (old) setTimeout(old, 1000);
      };
      const fail = (e) => console.error('texture failed for material', spec.name, e);
      const label = spec.name || '';
      mat.ready = Promise.all([imagesReady, this.texgen.allGpu(sets).then((gpu) => {
        if (gpu) return this.texgen.set(sets, size, { share: true, label, compress, geometry, geometryKey }).then((t) => { mat.fullReady = true; apply(t, shared(t)); });
        const preview = Math.min(256, size);
        if (preview < size) this.texgen.set(sets, preview, { label, preview: true }).then((t) => { if (!mat.fullReady) apply(t, own(t)); else own(t)(); }).catch(fail);
        return this.texgen.set(sets, size, { label, preview: preview >= size, compress }).then((t) => { mat.fullReady = true; apply(t, own(t)); });
      }).catch(fail)]);
    } else mat.ready = imagesReady;
    if (mat.layered?.ownDetails.length) {
      const dsize = Math.min(mat.layered.ownSize, this.q.textureSize * 2), label = (spec.name || '') + ' detail';
      mat.ready = Promise.all([mat.ready, this.texgen.set(mat.layered.ownDetails, dsize, { share: true, label }).then((t) => {
        if (!this.hold(mat, () => this.texgen.unref(t))) return;
        mat.detail = [t.albedo, t.normal, t.orm];
        mat.extraTextures = ['albedo', 'normal', 'orm'].map((k, i) => ({ role: `detail ${k}${t.layers > 1 ? ' x' + t.layers : ''}`, tex: mat.detail[i] }));
        this.bindMaterial(mat, ...mat.base);
      }).catch((e) => console.error('detail texture failed for material', spec.name, e))]);
    }
    return mat;
  },
  destroyMaterial(mat) {
    if (!mat || mat.destroyed) return;
    mat.destroyed = true;
    mat.buffer.destroy(); mat.layerBuffer?.destroy();
    mat.textureHold?.(); mat.textureHold = null;
    for (const release of mat.holds) release();
    mat.holds = []; mat.textures = mat.textureSet = mat.base = mat.maps = mat.detail = mat.extraTextures = null; mat.images = {}; mat.bindGroup = null;
    if (this.memory) this.memory.materials--;
    const k = mat.shaderKey;
    if (k) {
      const n = (this.shaderRefs.get(k) || 1) - 1;
      if (n > 0) this.shaderRefs.set(k, n);
      else { this.shaderRefs.delete(k); for (const key of [...this.pipelines.keys()]) if (key.endsWith('|' + k)) this.pipelines.delete(key); }
    }
  },
  fitTextureBudget(size, layers, compress, name) {
    if (!layers || !this.memory) return size;
    const budget = (this.features?.textures?.budgetMB ?? this.q.textureBudgetMB ?? Infinity) * 1048576, bpp = compress && this.device.features.has('texture-compression-bc') ? 1 : 4;
    const need = (s) => s * s * layers * 3 * bpp * 4 / 3;
    let s = size;
    while (s > 256 && this.memory.textureBytes + need(s) > budget) s /= 2;
    if (s < size) warn(`material "${name || 'unnamed'}": textures at ${s} instead of ${size}: the texture budget (${Math.round(budget / 1048576)} MB) is full (${Math.round(this.memory.textureBytes / 1048576)} MB in use); raise rendering({ textures: { budgetMB } }), compress, or share sets`);
    return s;
  },
  trackTexture(tex, bytes) {
    const m = this.memory, destroy = tex.destroy.bind(tex);
    m.textures++; m.textureBytes += bytes;
    tex.destroy = () => { if (!tex.freed) { tex.freed = true; m.textures--; m.textureBytes -= bytes; } destroy(); };
    return tex;
  },
  writeMaterial(mat) { if (mat.destroyed) return; this.gpu.write(mat.buffer, packMaterial(mat.spec, mat)); if (mat.layerBuffer) this.gpu.write(mat.layerBuffer, packLayers(mat.spec)); },
  bindMaterial(mat, albedo, normal, orm) {
    if (mat.destroyed) return;
    const view = (t, dimension = '2d-array') => t.createView({ dimension, ...(t.viewFormat ? { format: t.viewFormat } : {}) });
    mat.base = [albedo, normal, orm];
    const im = mat.images || {};
    const maps = Array.from({ length: MATERIAL_MAPS }, (_, i) => ({ binding: 5 + i, resource: view(mat.maps?.[i] || this.defaults.map, '2d') }));
    this.materialVersion = (this.materialVersion || 0) + 1;
    mat.bindGroup = this.device.createBindGroup({ layout: this.matLayout, entries: [
      { binding: 0, resource: { buffer: mat.buffer } }, { binding: 1, resource: view(im.albedo || albedo) }, { binding: 2, resource: view(im.normal || normal) },
      { binding: 3, resource: view(im.orm || orm) }, { binding: 4, resource: this.samplerRepeat }, ...maps,
      { binding: EMISSIVE_BINDING, resource: view(im.emissive || this.defaults.albedo) },
      { binding: LAYER_BINDING, resource: { buffer: mat.layerBuffer || (this.noLayers = this.noLayers || this.gpu.uniform(LAYER_FLOATS * 4, 'no layers')) } },
      ...(this.detailExt ? [0, 1, 2].map((k) => ({ binding: DETAIL_BINDING + k, resource: view(mat.detail?.[k] || [this.defaults.albedo, this.defaults.normal, this.defaults.orm][k]) })) : [])] });
  },
  hold(mat, release) { if (mat.destroyed) { release(); return false; } mat.holds.push(release); return true; },
  imageCap(spec) { return Math.min(spec.textureSize || this.q.imageSize, this.device.limits.maxTextureDimension2D); },
  loadImages(mat) {
    const SLOTS = { albedo: 'albedo', normal: 'normal', orm: 'data', emissive: 'color' };
    const jobs = Object.entries(SLOTS).filter(([slot]) => mat.spec[slot + 'Map']).map(([slot, mode]) => {
      const ref = mat.spec[slot + 'Map'];
      return this.slotTexture(ref, mode, mat.spec).then(({ tex, release, view }) => {
        if (!this.hold(mat, release)) return;
        if (view) view.users.add(mat);
        mat.images[slot] = view ? view.texture : tex;
        if (slot !== 'emissive') mat.hasTexture = true;
        this.writeMaterial(mat);
        this.bindMaterial(mat, ...mat.base);
      }).catch((e) => warn(`material "${mat.spec.name || 'unnamed'}" ${slot}Map: ${e.message || e}`));
    });
    return Promise.all(jobs);
  },
  slotTexture(ref, mode, spec) {
    if (ref.isRenderView) {
      if (!ref.texture) return Promise.reject(new Error(`view "${ref.name}" draws to the screen, not a texture`));
      return Promise.resolve({ tex: ref.texture, view: ref, release: () => {} });
    }
    if (ref.image || ref.orm || typeof ref === 'string') return this.images.texture(ref, mode, this.imageCap(spec)).then((tex) => ({ tex, release: () => this.images.release(tex) }));
    const size = Math.min(spec.textureSize || this.q.textureSize, this.q.textureSize * 2);
    const key = ref.map || ({ albedo: 'albedo', color: 'albedo', normal: 'normal', data: 'orm' })[mode];
    const linearAlbedo = key === 'albedo' && !(mode === 'albedo' || mode === 'color' || ref.srgb);
    const { map, srgb, ...recipe } = ref;
    return this.texgen.set([recipe], size, { share: true, linearAlbedo, label: (spec.name || '') + ' ' + key }).then((t) => ({ tex: t[key], release: () => this.texgen.unref(t) }));
  },
  loadMaps(mat) {
    const list = [...(mat.spec.maps || []).slice(0, MATERIAL_MAPS), ...(mat.layered?.maskMaps || [])];
    if (!list.length) return;
    mat.maps = [];
    list.slice(0, MATERIAL_MAPS).forEach((ref, i) => {
      const mode = ref.as || (ref.srgb ? 'color' : (ref.image || ref.orm) ? 'data' : ({ normal: 'normal', orm: 'data' })[ref.map] || 'data');
      this.slotTexture((ref.image || ref.orm || ref.isRenderView) ? ref : { ...ref, map: ref.map || 'albedo' }, mode, mat.spec)
        .then(({ tex, release, view }) => { if (!this.hold(mat, release)) return; if (view) view.users.add(mat); mat.maps[i] = view ? view.texture : tex; this.bindMaterial(mat, ...mat.base); })
        .catch((e) => console.error('texture failed for material map', mat.spec.name, i, e));
    });
  },

  fitResolution(canvas) {
    const dpr = window.devicePixelRatio || 1, R = this.features.resolution || { mode: 'quality' };
    const [fw, fh] = this.fixedSize || [Math.max(1, Math.round(canvas.clientWidth * dpr)), Math.max(1, Math.round(canvas.clientHeight * dpr))];
    const vr = this.viewRect, dw = vr ? Math.max(1, Math.round(fw * vr[2])) : fw, dh = vr ? Math.max(1, Math.round(fh * vr[3])) : fh;
    let scale = R.mode === 'pixels' ? Math.sqrt(R.pixels / (dw * dh)) : R.mode === 'scale' ? R.scale : R.mode === 'frameMs' ? 1 : this.fixedSize ? 1 : Math.min(1, (this.q.pixelDensity ?? 1) / dpr);
    if (this.dynScale) scale *= this.dynScale;
    scale = Math.min(1, Math.max(1 / 16, scale));
    const w = Math.max(1, Math.round(dw * scale)), h = Math.max(1, Math.round(dh * scale)), up = R.upscale || 'browser';
    this.w = w; this.h = h; this.display = [dw, dh]; this.resScale = scale;
    this.upscaleMode = up === 'temporal' && this.taaWanted() ? (w === dw && h === dh ? 'none' : 'temporal') : w === dw && h === dh ? 'none' : up === 'browser' ? 'browser' : 'sharp';
    const full = this.upscaleMode === 'sharp' || this.upscaleMode === 'temporal' || (up === 'temporal' && this.taaWanted());
    [this.ow, this.oh] = full ? [fw, fh] : vr ? [Math.max(1, Math.round(fw * scale)), Math.max(1, Math.round(fh * scale))] : [w, h];
    const cw = this.outCanvas ? this.outCanvas.width : this.ow, ch = this.outCanvas ? this.outCanvas.height : this.oh;
    this.outRect = vr ? [Math.round(vr[0] * cw), Math.round(vr[1] * ch), Math.max(1, Math.min(cw - Math.round(vr[0] * cw), Math.round(vr[2] * cw))), Math.max(1, Math.min(ch - Math.round(vr[1] * ch), Math.round(vr[3] * ch)))] : null;
    [this.pw, this.ph] = this.upscaleMode === 'temporal' || (up === 'temporal' && this.taaWanted()) ? [dw, dh] : [w, h];
    this.detailH = this.ph;
  },
  ensureTargets(canvas) {
    this.fitResolution(canvas);
    if (!this.inView && (canvas.width !== this.ow || canvas.height !== this.oh)) { canvas.width = this.ow; canvas.height = this.oh; this.fitResolution(canvas); }
    const d = this.device, U = GPUTextureUsage;
    const tex = (w2, h2, format, usage, samples = 1, label) => d.createTexture({ size: [w2, h2], format, usage, sampleCount: samples, label });
    const layers = Math.max(1, this.q.cascades) * (1 + Math.min(2, this.dirShadowWanted || 0)), ss = this.q.shadowSize;
    if (!this.shadowShare && (!this.shadowTex || this.shadowLayers.length !== layers || this.shadowTex.width !== ss)) {
      this.shadowTex?.destroy();
      this.shadowTex = d.createTexture({ size: [ss, ss, layers], format: DEPTH, usage: U.RENDER_ATTACHMENT | U.TEXTURE_BINDING | U.COPY_SRC | U.COPY_DST, label: 'shadows' });
      this.shadowLayers = Array.from({ length: layers }, (_, i) => this.shadowTex.createView({ dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1 }));
      this.cascadeCache = null; this.frameBindGroups = null;
    }
    if (!this.bloom || this.bloomSize !== this.w + 'x' + this.h) {
      for (const b of this.bloom || []) { b.tex.destroy(); b.buf.destroy?.(); b.upBuf?.destroy?.(); }
      this.bloom = []; this.bloomSize = this.w + 'x' + this.h; this.toneBG = null;
      let bw = this.w, bh = this.h;
      for (let i = 0; i < 6; i++) {
        bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
        const t = tex(bw, bh, HDR, U.RENDER_ATTACHMENT | U.TEXTURE_BINDING, 1, 'bloom' + i);
        this.bloom.push({ tex: t, view: t.createView(), w: bw, h: bh, buf: this.gpu.uniform(16) });
      }
    }
    const S = this.mainSamples();
    if (this.size[0] === this.w && this.size[1] === this.h && this.samples === S) return;
    this.size = [this.w, this.h]; this.samples = S;
    for (const t of [this.color, this.resolved, this.depth, this.refl, this.reflDepth, ...(this.keptTargets?.list || [])]) t?.destroy();
    const T = S > 1 && typeof U.TRANSIENT_ATTACHMENT === 'number' ? U.TRANSIENT_ATTACHMENT : 0;
    this.transientTargets = !!T; this.keptTargets = null;
    this.color = S > 1 ? tex(this.w, this.h, HDR, U.RENDER_ATTACHMENT | T, S, 'color msaa') : null;
    this.colorView = this.color?.createView();
    this.resolved = tex(this.w, this.h, HDR, U.RENDER_ATTACHMENT | U.TEXTURE_BINDING | U.COPY_SRC, 1, 'color');
    this.resolvedView = this.resolved.createView(); this.toneBG = null;
    this.depth = tex(this.w, this.h, DEPTH, U.RENDER_ATTACHMENT | T, S, 'depth');
    this.depthView = this.depth.createView();
    const rs = this.q.reflection;
    if (rs > 0) {
      const rw = Math.max(1, Math.round(this.w * rs)), rh = Math.max(1, Math.round(this.h * rs));
      this.refl = tex(rw, rh, HDR, U.RENDER_ATTACHMENT | U.TEXTURE_BINDING, 1, 'reflection');
      this.reflDepth = tex(rw, rh, DEPTH, U.RENDER_ATTACHMENT, 1, 'reflection depth');
    } else { this.refl = tex(1, 1, HDR, U.RENDER_ATTACHMENT | U.TEXTURE_BINDING, 1); this.reflDepth = null; }
    this.reflView = this.refl.createView(); this.reflDepthView = this.reflDepth?.createView();
    this.toneBuf = this.toneBuf || this.gpu.uniform(80, 'tone');
    this.frameBindGroups = null; this.screenKey = null;
  },
  mainTargets(keep) {
    if (!keep || !this.transientTargets) return { color: this.colorView, depth: this.depthView };
    if (!this.keptTargets) {
      const U = GPUTextureUsage, S = this.samples, mk = (format, label) => this.device.createTexture({ size: [this.w, this.h], format, usage: U.RENDER_ATTACHMENT, sampleCount: S, label });
      const color = mk(HDR, 'color msaa kept'), depth = mk(DEPTH, 'depth kept');
      this.keptTargets = { list: [color, depth], color: color.createView(), depth: depth.createView() };
    }
    return this.keptTargets;
  },
  frameExtEntries(dm) {
    const ds = this.decalSet, arr = (t, f) => t ? t.createView({ dimension: '2d-array', ...(f ? { format: f } : {}) }) : dm.array;
    return [
      { binding: 20, resource: this.grassTintField?.gpu?.tintView || dm.black }, { binding: 21, resource: { buffer: this.decalBuffer || dm.storage } },
      { binding: 22, resource: { buffer: this.decalLists || dm.storage } }, { binding: 23, resource: arr(ds?.albedo) },
      { binding: 24, resource: arr(ds?.normal) }, { binding: 25, resource: arr(ds?.orm) }, { binding: 26, resource: this.decalSampler }];
  },
  makeFrameBindGroups() {
    const d = this.device, dm = this.dummies();
    const mk = (buf, own = {}) => this.frameBindGroup(buf, own);
    this.frameBindGroups = { main: mk(this.frameMain), pre: mk(this.frameMain, { pre: true }), refl: mk(this.frameRefl), probe: mk(this.frameProbe, { probe: true }) };
    this.frameBindRefs = this.bindRefs();
    this.shadowBindGroups = this.shadowViews.map((buf) => d.createBindGroup({ layout: this.shadowLayout, entries: [
      { binding: 0, resource: { buffer: buf } }, { binding: 6, resource: { buffer: this.instanceBuffer } }, { binding: 9, resource: { buffer: this.paletteBuffer } }] }));
  },
  frameBindGroup(buf, own = {}, instances = this.instanceBuffer) {
    const d = this.device, dm = this.dummies();
    return d.createBindGroup({ layout: this.frameLayout, entries: [
      { binding: 0, resource: { buffer: buf } }, { binding: 1, resource: this.shadowTex.createView({ dimension: '2d-array' }) },
      { binding: 2, resource: this.samplerShadow }, { binding: 3, resource: this.sky.texture.createView() },
      { binding: 4, resource: this.sky.irradiance.createView() }, { binding: 5, resource: this.samplerSky },
      { binding: 6, resource: { buffer: instances } },
      { binding: 7, resource: { buffer: this.lightBuffer } }, { binding: 8, resource: { buffer: this.volumeBuffer } },
      { binding: 9, resource: { buffer: this.paletteBuffer } },
      { binding: 10, resource: this.atlasView || dm.atlas }, { binding: 11, resource: { buffer: this.lshadowBuffer } },
      { binding: 12, resource: { buffer: this.clusterBuffer || dm.storage } },
      { binding: 13, resource: (!own.pre && (this.rtLightView || this.aoView)) || dm.white }, { binding: 14, resource: (!own.pre && this.linDepthView) || dm.depth },
      { binding: 15, resource: this.sceneColorView || dm.black }, { binding: 16, resource: { buffer: this.probeBuffer || dm.storage } },
      { binding: 17, resource: (!own.probe && this.probeCubeView) || dm.cube },
      { binding: 18, resource: { buffer: this.prevInstanceBuffer || dm.storage } }, { binding: 19, resource: { buffer: this.prevPaletteBuffer || dm.storage } },
      ...(this.giBinding ? [{ binding: 27, resource: this.giView || dm.black }] : []),
      ...(this.rtReflBinding ? [{ binding: 28, resource: (!own.pre && this.rtReflView) || dm.clear }] : []),
      ...(this.rtGIBinding ? [{ binding: 29, resource: (!own.pre && (this.rtGIView || this.giGatherView)) || dm.clear }] : []),
      ...(this.rtLocalBinding ? [{ binding: 30, resource: (!own.pre && this.rtLocalView) || dm.white }] : []),
      ...(this.rtSurfBinding ? [{ binding: RT_SURF_BINDING, resource: (buf === this.frameMain && !own.pre && this.rtSurfView) || dm.array }] : []),
      ...(this.frameExt ? this.frameExtEntries(dm) : [])] });
  },
};
