import { m4 } from '../core/math.js';
import { RT_SURF_TRACE_WGSL, RT_SURF_TEMPORAL_WGSL, RT_SURF_RESOLVE_WGSL } from './shaders/rt-surface.js';
import { MATERIAL_FIELDS } from './layouts.js';

const U = () => GPUTextureUsage;
const GLASS = MATERIAL_FIELDS.find((f) => f.name === 'glass'), TRANSMIT = MATERIAL_FIELDS.find((f) => f.name === 'transmit');
const LAYERS = 3;

export const rtSurface = {
  initSurface() {
    this.surf = { frames: 0, stats: {} };
    this.surfParams = this.device.createBuffer({ size: 384, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'rt surface params' });
    this.surfData = new Float32Array(96); this.surfDataU = new Uint32Array(this.surfData.buffer);
    this.surfMatBuf = this.device.createBuffer({ size: 64 * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'rt surface materials' });
    this.tintShadows = false;
  },

  surfLayouts() {
    if (this.surfL) return this.surfL;
    const d = this.device, C = GPUShaderStage.COMPUTE;
    const st = (b) => ({ binding: b, visibility: C, buffer: { type: 'read-only-storage' } }), tex = (b, sampleType = 'float', viewDimension = '2d') => ({ binding: b, visibility: C, texture: { sampleType, viewDimension } });
    const g0 = d.createBindGroupLayout({ label: 'rt surface frame', entries: [{ binding: 0, visibility: C, buffer: { type: 'uniform' } }, tex(3), tex(4), { binding: 5, visibility: C, sampler: { type: 'filtering' } }, st(7), st(8)] });
    const g1 = d.createBindGroupLayout({ label: 'rt surface trace', entries: [{ binding: 0, visibility: C, buffer: { type: 'uniform' } }, ...this.coreEntries, st(9), tex(10, 'unfilterable-float'), tex(11), tex(12, 'float', '2d-array'),
      { binding: 13, visibility: C, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } },
      { binding: 14, visibility: C, storageTexture: { access: 'write-only', format: 'rgba32float', viewDimension: '2d-array' } }] });
    this.surfL = { g0, g1, layout: d.createPipelineLayout({ bindGroupLayouts: [g0, g1] }) };
    return this.surfL;
  },
  surfDescs(mk) {
    const L = this.surfLayouts(), trace = this.r.compile(RT_SURF_TRACE_WGSL, 'rt surface trace');
    return [mk(trace, 'glass', 'rt refraction trace', L.layout), mk(trace, 'tint', 'rt colored shadow trace', L.layout), mk(trace, 'thin', 'rt translucency trace', L.layout),
      mk(this.r.compile(RT_SURF_TEMPORAL_WGSL, 'rt surface temporal'), 'temporal', 'rt surface temporal', 'auto'), mk(this.r.compile(RT_SURF_RESOLVE_WGSL, 'rt surface resolve'), 'resolve', 'rt surface resolve', 'auto')];
  },
  surfPipes() {
    if (this.spipes) return this.spipes;
    const d = this.device, [glass, tint, thin, temporal, resolve] = this.surfDescs((module, entryPoint, label, layout) => d.createComputePipeline({ label, layout, compute: { module, entryPoint } }));
    this.spipes = { glass, tint, thin, temporal, resolve };
    return this.spipes;
  },
  prepareSurface() {
    if (this.spipes) return Promise.resolve(this.spipes);
    return this.sprep || (this.sprep = this.compileSurface());
  },
  async compileSurface() {
    const d = this.device, [glass, tint, thin, temporal, resolve] = await Promise.all(this.surfDescs((module, entryPoint, label, layout) => d.createComputePipelineAsync({ label, layout, compute: { module, entryPoint } })));
    return this.spipes || (this.spipes = { glass, tint, thin, temporal, resolve });
  },

  surfTargets(W, H) {
    const S0 = this.surf, key = W + 'x' + H;
    if (S0.key === key) return S0;
    if (S0.textures) { const old = S0.textures; (this.r.afterSubmit || (this.r.afterSubmit = [])).push(() => old.forEach((t) => t.destroy())); }
    const d = this.device, S = U().STORAGE_BINDING | U().TEXTURE_BINDING;
    const mk = (format, label) => d.createTexture({ size: [W, H, LAYERS], format, usage: S, label });
    S0.raw = mk('rgba16float', 'rt surface raw');
    S0.geo = [mk('rgba32float', 'rt surface geometry a'), mk('rgba32float', 'rt surface geometry b')];
    S0.hist = [mk('rgba16float', 'rt surface history a'), mk('rgba16float', 'rt surface history b')];
    S0.out = mk('rgba16float', 'rt surface');
    S0.outView = S0.out.createView({ dimension: '2d-array' });
    S0.textures = [S0.raw, ...S0.geo, ...S0.hist, S0.out];
    S0.key = key; S0.k = 0; S0.reset = true; S0.bgs = null;
    return S0;
  },

  surfMaterials() {
    const r = this.r;
    if (this.surfMatsKey === r.materialVersion + '|' + this.slotVersion) return;
    this.surfMatsKey = r.materialVersion + '|' + this.slotVersion;
    const n = Math.max(1, this.slotMats.length), data = new Float32Array(n * 8);
    this.slotMats.forEach((m, i) => {
      if (m.destroyed) return;
      const s = m.spec || {};
      data.set(GLASS.pack(s, m), i * 8);
      data.set([...TRANSMIT.pack(s, m).slice(0, 3), s.translucency || 0], i * 8 + 4);
    });
    if (this.surfMatBuf.size < data.byteLength) { this.surfMatBuf.destroy(); this.surfMatBuf = this.device.createBuffer({ size: data.byteLength * 2, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'rt surface materials' }); this.surf.bgs = null; }
    this.device.queue.writeBuffer(this.surfMatBuf, 0, data);
  },

  surfBindGroups(r, S0) {
    const sky = r.sky, key = [this.bindVersion, S0.key, r.frameMain, sky.texture, sky.irradiance, r.lightBuffer, r.volumeBuffer, r.gbufView, r.linDepthView, this.atlas?.surfView, this.surfMatBuf];
    if (S0.bgs && S0.bgKey.every((v, i) => v === key[i])) return S0.bgs;
    const d = this.device, P = this.surfPipes(), L = this.surfLayouts(), B = (b, buffer) => ({ binding: b, resource: { buffer } }), T = (b, view) => ({ binding: b, resource: view }), v = (t) => t.createView({ dimension: '2d-array' });
    const f0 = d.createBindGroup({ layout: L.g0, entries: [B(0, r.frameMain), T(3, sky.texture.createView()), T(4, sky.irradiance.createView()), { binding: 5, resource: r.samplerSky }, B(7, r.lightBuffer), B(8, r.volumeBuffer)] });
    S0.bgs = [0, 1].map((k) => ({
      f0,
      t1: d.createBindGroup({ layout: L.g1, entries: [B(0, this.surfParams), ...this.coreBindings(), B(9, this.surfMatBuf), T(10, r.linDepthView), T(11, r.gbufView), T(12, this.atlas.surfView), T(13, v(S0.raw)), T(14, v(S0.geo[k]))] }),
      temporal: d.createBindGroup({ layout: P.temporal.getBindGroupLayout(0), entries: [B(0, this.surfParams), T(13, v(S0.raw)), T(14, v(S0.geo[k])), T(15, v(S0.geo[k ^ 1])), T(16, v(S0.hist[k ^ 1])), T(18, v(S0.hist[k]))] }),
      resolve: d.createBindGroup({ layout: P.resolve.getBindGroupLayout(0), entries: [B(0, this.surfParams), T(14, v(S0.geo[k])), T(19, v(S0.hist[k])), T(20, r.linDepthView), T(21, r.gbufView), T(22, S0.outView)] }),
    }));
    S0.bgKey = key;
    return S0.bgs;
  },

  tintCount() {
    if (this.tintKey === this.listVersion + '|' + this.n) return this.tintN;
    let c = 0;
    for (let i = 2; i < this.n * 3; i += 3) if (this.list[i] & 32) c++;
    this.tintKey = this.listVersion + '|' + this.n; this.tintN = c;
    return c;
  },

  surfaceFx(enc, f, opt) {
    const r = this.r, s = r.screen;
    this.allMaterials = true;
    this.tintShadows = opt.coloredShadows ? (opt.coloredShadows.leaves ? 'leaves' : true) : false;
    if (!this.spipes) { this.prepareSurface(); return 0; }
    if (!this.update(enc, f) || !r.linDepthView || !r.gbufView || !this.atlas) return 0;
    const vis = r.visible?.main || [];
    let mask = 0;
    if (opt.refraction && vis.some((it) => it.material.transparent && (it.material.spec.transmission || 0) > 0)) mask |= 1;
    if (opt.coloredShadows && this.tintCount() > 0) mask |= 2;
    if (opt.translucency && vis.some((it) => (it.material.spec.translucency || 0) > 0)) mask |= 4;
    if (!mask) return 0;
    this.surfMaterials();
    const W = r.w, H = r.h, sc = Math.min(1, Math.max(0.1, opt.scale || 0.5)), tw = Math.max(1, Math.ceil(W * sc)), th = Math.max(1, Math.ceil(H * sc));
    const S0 = this.surfTargets(W, H), P = this.surfPipes(), bg = this.surfBindGroups(r, S0)[S0.k];
    const D = this.surfData, Du = this.surfDataU, fr = this.frameNo;
    const rf = opt.refraction || {}, cs = opt.coloredShadows || {}, tl = opt.translucency || {};
    D.fill(0);
    const inv = m4.invert(f.viewProj);
    D.set(inv, 0);
    D.set(s.prevViewProj || f.viewProj, 16);
    const fwd = f.camera.forward(), fl = Math.hypot(...fwd) || 1, dir = [fwd[0] / fl, fwd[1] / fl, fwd[2] / fl, 0];
    D.set([...f.camPos, 2 * Math.tan(f.fov / 2 / Math.max(1, r.zoom || 1)) / H], 32);
    D.set(dir, 36);
    D.set([...f.sunDir, Math.cos(((cs.softness ?? opt.softness ?? 0.53) * Math.PI) / 360)], 40);
    D.set([W, H, tw, th], 44);
    D.set([rf.bounces ?? 8, rf.distance ?? 1000, tl.intensity ?? 1, cs.layers ?? 4], 48);
    Du.set([this.n, mask, 0, (S0.reset || s.reset) ? 8 : 0], 52);
    D.set([cs.distance ?? opt.distance ?? 10000, tl.distance ?? 20, 0, fr], 56);
    D.set([Math.max(1, rf.history ?? 16), Math.max(1, cs.history ?? 16), Math.max(1, tl.history ?? 32), 0], 60);
    const cam = [...f.camPos, 0];
    D.set(S0.prevInv || inv, 64); D.set(S0.prevCam || cam, 80); D.set(S0.prevFwd || dir, 84);
    S0.prevInv = inv; S0.prevCam = cam; S0.prevFwd = dir;
    this.device.queue.writeBuffer(this.surfParams, 0, D);
    const g = (x) => Math.ceil(x / 8);
    let p = enc.beginComputePass({ label: 'rt surface trace', timestampWrites: r.tsw('rtSurface') });
    p.setBindGroup(0, bg.f0); p.setBindGroup(1, bg.t1);
    if (mask & 1) { p.setPipeline(P.glass); p.dispatchWorkgroups(g(W), g(H)); }
    if (mask & 2) { p.setPipeline(P.tint); p.dispatchWorkgroups(g(tw), g(th)); }
    if (mask & 4) { p.setPipeline(P.thin); p.dispatchWorkgroups(g(tw), g(th)); }
    p.end();
    p = enc.beginComputePass({ label: 'rt surface denoise', timestampWrites: r.tsw('rtSurfaceDenoise') });
    p.setPipeline(P.temporal); p.setBindGroup(0, bg.temporal); p.dispatchWorkgroups(g(W), g(H), LAYERS);
    p.setPipeline(P.resolve); p.setBindGroup(0, bg.resolve); p.dispatchWorkgroups(g(W), g(H), LAYERS);
    p.end();
    S0.k ^= 1; S0.reset = false; S0.frames++;
    S0.stats = { refraction: !!(mask & 1), coloredShadows: !!(mask & 2), translucency: !!(mask & 4), scale: sc, size: [W, H], trace: [tw, th], tinted: this.tintCount() };
    if (r.rtSurfView !== S0.outView) { r.rtSurfView = S0.outView; r.frameBindGroups = null; }
    return mask;
  },

  surfaceInfo() { return this.surf?.frames ? { frames: this.surf.frames, ...this.surf.stats } : null; },
};
