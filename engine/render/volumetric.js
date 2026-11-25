import { m4, linearColor } from '../core/math.js';
import { volumeInjectWGSL, VOLUME_INTEGRATE_WGSL, VOLUME_APPLY_WGSL } from './shaders/volumetric.js';
import { HDR } from './resources.js';
import { warn } from '../core/validate.js';

export const VOLUMETRIC_KEYS = ['enabled', 'density', 'heightFalloff', 'height', 'anisotropy', 'albedo', 'ambient', 'sun', 'lights', 'distance', 'near', 'temporal', 'shader', 'params'];
const DEFAULTS = { enabled: true, density: 0.02, heightFalloff: 0, height: 0, anisotropy: 0.5, albedo: '#ffffff', ambient: 1, sun: 1, lights: 1, distance: 96, near: 0.4, temporal: 0.9, shader: null };
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
const HALTON = Array.from({ length: 16 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5, halton(i + 1, 5) - 0.5]);

export const volumetric = {
  setVolumetric(opts = {}) {
    for (const k of Object.keys(opts)) if (!VOLUMETRIC_KEYS.includes(k)) warn(`volumetric: unknown key "${k}" (use ${VOLUMETRIC_KEYS.join(', ')})`);
    const prev = this.volume;
    const o = { ...DEFAULTS, ...(prev?.opts || {}), ...opts };
    const params = prev?.params || new Float32Array(16);
    if (opts.params) params.set([...opts.params].slice(0, 16));
    const shader = o.shader ? { density: o.shader.density || '', functions: o.shader.functions || '' } : null;
    this.volume = { opts: o, params, shader, key: shader ? JSON.stringify(shader) : '', stats: prev?.stats || {} };
    return this.volume;
  },
  volumeOn() { return !!(this.volume && this.volume.opts.enabled && this.features?.volumetric !== false && this.volume.opts.density !== undefined && this.q.volumetric && !this.skip.has('volumetric')); },

  volumeLayouts() {
    if (this.volLayouts) return this.volLayouts;
    const d = this.device, F = GPUShaderStage.FRAGMENT, C = GPUShaderStage.COMPUTE;
    const inject = d.createBindGroupLayout({ label: 'volume inject', entries: [{ binding: 0, visibility: F, buffer: { type: 'uniform' } }, { binding: 1, visibility: F, texture: { sampleType: 'float' } }, { binding: 2, visibility: F, sampler: { type: 'filtering' } }] });
    const integ = d.createBindGroupLayout({ label: 'volume integrate', entries: [{ binding: 0, visibility: C, buffer: { type: 'uniform' } }, { binding: 1, visibility: C, texture: { sampleType: 'unfilterable-float' } },
      { binding: 2, visibility: C, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '3d' } }] });
    const apply = d.createBindGroupLayout({ label: 'volume apply', entries: [{ binding: 0, visibility: F, buffer: { type: 'uniform' } }, { binding: 1, visibility: F, texture: { sampleType: 'float', viewDimension: '3d' } },
      { binding: 2, visibility: F, sampler: { type: 'filtering' } }, { binding: 3, visibility: F, texture: { sampleType: 'unfilterable-float' } }] });
    this.volLayouts = { inject, integ, apply, injectPL: d.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, inject] }) };
    this.volIntegrate = d.createComputePipeline({ label: 'volume integrate', layout: d.createPipelineLayout({ bindGroupLayouts: [integ] }), compute: { module: this.compile(VOLUME_INTEGRATE_WGSL, 'volume integrate'), entryPoint: 'integrate' } });
    return this.volLayouts;
  },
  volumeInjectPipeline() {
    const V = this.volume, key = 'volume inject|' + V.key;
    return this.pipe(key, () => {
      const mod = this.compile(volumeInjectWGSL(V.shader || {}), 'volume inject');
      return { label: 'volume inject', layout: this.volLayouts.injectPL, vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] } };
    }, true);
  },
  volumeApplyPipeline() {
    return this.pipe('volume apply', () => {
      const mod = this.compile(VOLUME_APPLY_WGSL, 'volume apply');
      return { label: 'volume apply', layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.volLayouts.apply] }), vertex: { module: mod, entryPoint: 'vs' },
        fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: { srcFactor: 'one', dstFactor: 'src-alpha', operation: 'add' }, alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' } } }] } };
    }, true);
  },

  volumeTargets() {
    const [gx, gz] = this.q.volumetric, gy = Math.max(8, Math.round(gx * this.h / this.w)), tiles = Math.ceil(Math.sqrt(gz)), rows = Math.ceil(gz / tiles);
    const key = gx + 'x' + gy + 'x' + gz;
    let s = this.vol;
    if (s && s.key === key) return s;
    if (s) { const old = s; (this.afterSubmit || (this.afterSubmit = [])).push(() => { old.atlas.forEach((t) => t.tex.destroy()); old.tex3.destroy(); }); }
    const d = this.device, U = GPUTextureUsage;
    const atlas = [0, 1].map((i) => { const tex = d.createTexture({ size: [gx * tiles, gy * rows], format: 'rgba16float', usage: U.RENDER_ATTACHMENT | U.TEXTURE_BINDING, label: 'froxels ' + i }); return { tex, view: tex.createView() }; });
    const tex3 = d.createTexture({ size: [gx, gy, gz], dimension: '3d', format: 'rgba16float', usage: U.STORAGE_BINDING | U.TEXTURE_BINDING, label: 'froxels integrated' });
    s = this.vol = { key, gx, gy, gz, tiles, rows, atlas, tex3, view3: tex3.createView({ dimension: '3d' }), flip: 0, frame: 0, buf: s?.buf || this.gpu.uniform(304, 'volume'), data: new Float32Array(76), prevVP: null, origin: null, bgs: null, applyBG: null, bytes: gx * gy * gz * 8 * 3 };
    return s;
  },

  volumetricPass(enc, f) {
    if (!this.screen.vol || !this.linDepthView) return;
    const t0 = performance.now(), V = this.volume, o = V.opts;
    this.volumeLayouts();
    const s = this.volumeTargets(), D = s.data, near = Math.max(0.05, o.near), far = Math.max(near * 2, o.distance);
    const sc = this.screen, O = this.origin, moved = !s.origin || s.origin[0] !== O[0] || s.origin[1] !== O[1] || s.origin[2] !== O[2];
    const reset = !s.prevVP || sc.reset || moved || s.farKey !== far + '|' + near;
    const j = HALTON[(s.frame++) % 16];
    D.set([s.gx, s.gy, s.gz, s.tiles], 0);
    D.set([near, far, Math.log(far / near), this.ortho ? 1 : 0], 4);
    D.set([j[0] * 0.9, j[1] * 0.9, j[2] * 0.9, reset ? 0 : Math.min(0.98, Math.max(0, o.temporal))], 8);
    D.set([o.density, o.heightFalloff, o.height, Math.max(-0.95, Math.min(0.95, o.anisotropy))], 12);
    D.set([...(typeof o.albedo === 'string' ? linearColor(o.albedo) : o.albedo), 0], 16);
    D.set([o.ambient, o.sun, o.lights, 0], 20);
    D.set([f.proj[0], f.proj[5], 1, 1], 24);
    D.set(m4.invert(f.view), 28);
    D.set(s.prevVP || sc.viewProjNJ, 44);
    D.set(V.params, 60);
    this.gpu.write(s.buf, D);
    s.prevVP = sc.viewProjNJ.slice(); s.origin = O.slice(); s.farKey = far + '|' + near;
    const L = this.volLayouts, src = s.atlas[s.flip], dst = s.atlas[1 - s.flip];
    if (!s.bgs) s.bgs = [0, 1].map((i) => this.device.createBindGroup({ layout: L.inject, entries: [{ binding: 0, resource: { buffer: s.buf } }, { binding: 1, resource: s.atlas[i].view }, { binding: 2, resource: this.samplerClamp }] }));
    let pass = enc.beginRenderPass({ label: 'volume inject', colorAttachments: [{ view: dst.view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }], timestampWrites: this.tsw('volumetric') });
    pass.setPipeline(this.volumeInjectPipeline()); pass.setBindGroup(0, this.frameBindGroups.main); pass.setBindGroup(1, s.bgs[s.flip]); pass.draw(3); pass.end();
    s.ibg = s.ibg || [];
    const ibg = s.ibg[1 - s.flip] || (s.ibg[1 - s.flip] = this.device.createBindGroup({ layout: L.integ, entries: [{ binding: 0, resource: { buffer: s.buf } }, { binding: 1, resource: dst.view }, { binding: 2, resource: s.view3 }] }));
    const cp = enc.beginComputePass({ label: 'volume integrate', timestampWrites: this.tsw('volumetric') });
    cp.setPipeline(this.volIntegrate); cp.setBindGroup(0, ibg); cp.dispatchWorkgroups(Math.ceil(s.gx / 8), Math.ceil(s.gy / 8)); cp.end();
    s.flip = 1 - s.flip;
    if (!s.applyBG || s.applyDepth !== this.linDepthView) { s.applyDepth = this.linDepthView; s.applyBG = this.device.createBindGroup({ layout: L.apply, entries: [{ binding: 0, resource: { buffer: s.buf } }, { binding: 1, resource: s.view3 }, { binding: 2, resource: this.samplerClamp }, { binding: 3, resource: this.linDepthView }] }); }
    pass = enc.beginRenderPass({ label: 'volume apply', colorAttachments: [{ view: this.resolvedView, loadOp: 'load', storeOp: 'store' }], timestampWrites: this.tsw('volumetric') });
    pass.setPipeline(this.volumeApplyPipeline()); pass.setBindGroup(0, s.applyBG); pass.draw(3); pass.end();
    V.stats = { grid: [s.gx, s.gy, s.gz], froxels: s.gx * s.gy * s.gz, memoryMB: +(s.bytes / 1048576).toFixed(1), cpuMs: +(performance.now() - t0).toFixed(3) };
  },
};
