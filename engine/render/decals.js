// Renderer decals (docs/rendering.md "Decals"): boxes that project a texture set (the game's recipes or images) onto
// whatever opaque surface they enclose, terrain and meshes alike, changing albedo, normal, roughness, metallic and
// occlusion before the lighting. Uploaded sorted by order, assigned to the light clusters' froxels by a compute pass,
// applied in the main view's mesh and terrain shaders (shaders/decals.js). Methods installed on Renderer; `this` is it.
import { linearColor } from '../core/math.js';
import { matrixOf } from './batching.js';
import { DECAL_CLUSTER_WGSL, DECAL_FLOATS } from './shaders/decals.js';
import { CLUSTER_GRID, CLUSTER_NEAR, CLUSTER_FAR } from './lighting.js';
import { warn } from '../core/validate.js';

/** Defaults of a decal (scene.decal). */
export const DECAL_DEFAULTS = {
  position: [0, 0, 0], rotation: [0, 0, 0], size: [1, 0.5, 1], color: '#ffffff', opacity: 1,
  albedo: 1, normal: 1, roughness: 1, metallic: 0, occlusion: 0, angleFade: 0.25, edgeFade: 0.3, order: 0,
};

export const decals = {
  initDecals() {
    const d = this.device, C = GPUShaderStage.COMPUTE;
    this.decalList = []; this.decalRefs = []; this.decalDirty = true; this.decalId = 0; this.decalCount = 0;
    this.decalStats = { decals: 0, inView: 0, layers: 0 };
    this.decalLayout = d.createBindGroupLayout({ label: 'decal clusters', entries: [
      { binding: 0, visibility: C, buffer: { type: 'uniform' } }, { binding: 1, visibility: C, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: C, buffer: { type: 'storage' } }] });
    this.decalClusterPipeline = d.createComputePipeline({ label: 'decal clusters', layout: d.createPipelineLayout({ bindGroupLayouts: [this.decalLayout] }),
      compute: { module: this.compile(DECAL_CLUSTER_WGSL, 'decal clusters'), entryPoint: 'main' } });
    this.decalUniform = this.gpu.uniform(112, 'decal clusters');
    this.decalSampler = this.gpu.sampler({ addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8 });
  },

  /** Adds a decal; returns its record (setDecal changes it, removeDecal takes it away). */
  addDecal(opts) {
    if (!this.frameExt) { if (!this.decalWarned) { this.decalWarned = true; warn('decals need more than 16 sampled textures per shader stage; this device has ' + this.device.limits.maxSampledTexturesPerShaderStage + ': decals are off'); } }
    const rec = { id: ++this.decalId, opts: { ...DECAL_DEFAULTS } };
    this.setDecal(rec, opts);
    this.decalList.push(rec);
    return rec;
  },
  setDecal(rec, opts = {}) {
    Object.assign(rec.opts, opts);
    const t = rec.opts.texture;
    if (t) {
      const key = JSON.stringify(t);
      if (!this.decalRefs.some((r) => r.key === key)) { this.decalRefs.push({ key, ref: t }); this.decalSetPending = true; }
      rec.key = key;
    } else rec.key = null;
    this.decalDirty = true;
    return rec;
  },
  removeDecal(rec) { const i = this.decalList.indexOf(rec); if (i >= 0) { this.decalList.splice(i, 1); this.decalDirty = true; } },

  /** The texture set holding every decal texture (one layer each), rebuilt when a new texture appears (the old one stays meanwhile). */
  decalTextures() {
    if (!this.decalSetPending || this.decalSetBusy) return;
    this.decalSetPending = false; this.decalSetBusy = true;
    const refs = this.decalRefs.map((r) => r.ref), keys = this.decalRefs.map((r) => r.key);
    const size = Math.min(this.q.decalSize || this.q.textureSize, this.q.textureSize * 2);
    this.texgen.set(refs, size, { label: 'decals' }).then((t) => {
      const old = this.decalSet;
      this.decalSet = t; this.decalSetKeys = keys; this.decalSetBusy = false;
      this.frameBindGroups = null; this.decalDirty = true;
      if (old) setTimeout(() => [old.albedo, old.normal, old.orm].forEach((x) => x.destroy()), 1000);
    }).catch((e) => { this.decalSetBusy = false; warn('decal textures: ' + (e.message || e)); });
  },

  /** Uploads the decals (sorted by order, then age) when they changed: render-space boxes, their textures' layers. */
  uploadDecals() {
    this.decalTextures();
    const O = this.origin, okey = O.join();
    if (!this.decalDirty && this.decalOrigin === okey) return;
    this.decalDirty = false; this.decalOrigin = okey;
    const keys = this.decalSetKeys || [];
    const list = this.decalList.filter((r) => r.key && keys.includes(r.key) && r.opts.opacity > 0)
      .sort((a, b) => (a.opts.order - b.opts.order) || (a.id - b.id)).slice(0, this.q.maxDecals || 512);
    const n = list.length, data = new Float32Array(Math.max(1, n) * DECAL_FLOATS);
    list.forEach((r, i) => {
      const o = r.opts, p = o.position, [sx, sy, sz] = o.size;
      // world -> unit box: the inverse of translate * rotate * scale, in render space
      const rot = matrixOf({ position: [0, 0, 0], rotation: o.rotation, scale: 1 });
      const c = [p[0] - O[0], p[1] - O[1], p[2] - O[2]];
      const ax = [rot[0], rot[1], rot[2]], ay = [rot[4], rot[5], rot[6]], az = [rot[8], rot[9], rot[10]];
      const row = (a, s) => [a[0] / s, a[1] / s, a[2] / s, -(a[0] * c[0] + a[1] * c[1] + a[2] * c[2]) / s];
      const tint = linearColor(o.color);
      data.set([...row(ax, sx), ...row(ay, sy), ...row(az, sz), ...tint, o.opacity, o.albedo, o.normal, o.roughness, o.metallic,
        keys.indexOf(r.key), o.angleFade, o.edgeFade, o.occlusion, ...c, Math.hypot(sx, sy, sz) / 2], i * DECAL_FLOATS);
    });
    if (!this.decalBuffer || this.decalCapacity < n) {
      this.decalBuffer?.destroy();
      this.decalCapacity = Math.max(64, n);
      this.decalBuffer = this.device.createBuffer({ size: this.decalCapacity * DECAL_FLOATS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'decals' });
      this.decalBG = null; this.frameBindGroups = null;
    }
    if (n) this.gpu.write(this.decalBuffer, data);
    this.decalCount = n;
    this.decalStats = { decals: this.decalList.length, uploaded: n, layers: keys.length };
  },
  decalsOn() { return this.frameExt && this.decalCount > 0 && !this.skip.has('decals') && !!this.decalSet; },
  decalsPerCluster() { return this.q.decalsPerCluster || 24; },
  /** Decal lists per froxel of the main view (compute, on the lights' cluster grid). */
  decalPass(enc, f) {
    if (!this.frameExt) return;
    this.uploadDecals();
    if (!this.decalsOn()) return;
    const [gx, gy, gz] = CLUSTER_GRID, per = this.decalsPerCluster(), cells = gx * gy * gz;
    if (!this.decalLists || this.decalListPer !== per) {
      this.decalLists?.destroy();
      this.decalListPer = per;
      this.decalLists = this.device.createBuffer({ size: cells * (per + 1) * 4, usage: GPUBufferUsage.STORAGE, label: 'decal lists' });
      this.decalBG = null; this.frameBindGroups = null;
    }
    const u = new Float32Array(28);
    u.set(f.view, 0); u.set([f.proj[0], f.proj[5], this.w, this.h], 16); u.set([gx, gy, gz, per], 20); u.set([CLUSTER_NEAR, CLUSTER_FAR, this.decalCount, 0], 24);
    this.gpu.write(this.decalUniform, u);
    if (!this.decalBG) this.decalBG = this.device.createBindGroup({ layout: this.decalLayout, entries: [
      { binding: 0, resource: { buffer: this.decalUniform } }, { binding: 1, resource: { buffer: this.decalBuffer } }, { binding: 2, resource: { buffer: this.decalLists } }] });
    const pass = enc.beginComputePass({ label: 'decal clusters', timestampWrites: this.tsw('decals') });
    pass.setPipeline(this.decalClusterPipeline); pass.setBindGroup(0, this.decalBG); pass.dispatchWorkgroups(Math.ceil(cells / 64)); pass.end();
  },
};
