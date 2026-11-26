import { m4 } from '../core/math.js';
import { RT_REFLECT_TRACE_WGSL, RT_REFLECT_TEMPORAL_WGSL, RT_REFLECT_RESOLVE_WGSL, RT_WATER_WGSL } from './shaders/rt-reflect.js';

const U = () => GPUTextureUsage;

export const rtReflect = {
  initReflect() {
    this.refl = { frames: 0, stats: {} };
    this.reflParams = this.device.createBuffer({ size: 384, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'rt reflection params' });
    this.reflData = new Float32Array(96); this.reflDataU = new Uint32Array(this.reflData.buffer);
  },

  reflDescs(mk) {
    return [mk(RT_REFLECT_TRACE_WGSL, 'trace', 'rt reflection trace'), mk(RT_REFLECT_TEMPORAL_WGSL, 'temporal', 'rt reflection temporal'), mk(RT_REFLECT_RESOLVE_WGSL, 'resolve', 'rt reflection resolve'), mk(RT_WATER_WGSL, 'water', 'rt water reflection')];
  },
  reflPipes() {
    if (this.rpipes) return this.rpipes;
    const d = this.device, [trace, temporal, resolve, water] = this.reflDescs((code, entry, label) => d.createComputePipeline({ label, layout: 'auto', compute: { module: this.r.compile(code, label), entryPoint: entry } }));
    this.rpipes = { trace, temporal, resolve, water };
    return this.rpipes;
  },
  prepareReflect() {
    if (this.rpipes) return Promise.resolve(this.rpipes);
    return this.rprep || (this.rprep = this.compileReflect());
  },
  async compileReflect() {
    const d = this.device, [trace, temporal, resolve, water] = await Promise.all(this.reflDescs((code, entry, label) => d.createComputePipelineAsync({ label, layout: 'auto', compute: { module: this.r.compile(code, label), entryPoint: entry } })));
    return this.rpipes || (this.rpipes = { trace, temporal, resolve, water });
  },

  reflTargets(W, H) {
    const R = this.refl, key = W + 'x' + H;
    if (R.key === key) return R;
    if (R.textures) { const old = R.textures; (this.r.afterSubmit || (this.r.afterSubmit = [])).push(() => old.forEach((t) => t.destroy())); }
    const d = this.device, S = U().STORAGE_BINDING | U().TEXTURE_BINDING;
    const mk = (format, label) => d.createTexture({ size: [W, H], format, usage: S, label });
    R.raw = mk('rgba16float', 'rt reflection raw');
    R.geo = [mk('rgba32float', 'rt reflection geometry a'), mk('rgba32float', 'rt reflection geometry b')];
    R.hist = [mk('rgba16float', 'rt reflection history a'), mk('rgba16float', 'rt reflection history b')];
    R.hit = mk('r32float', 'rt reflection hit distance');
    R.out = mk('rgba16float', 'rt reflection');
    R.outView = R.out.createView();
    R.water = d.createTexture({ size: [Math.max(1, W >> 1), Math.max(1, H >> 1)], format: 'rgba16float', usage: S, label: 'rt water reflection' });
    R.waterView = R.water.createView();
    R.textures = [R.raw, ...R.geo, ...R.hist, R.hit, R.out, R.water];
    R.key = key; R.k = 0; R.reset = true; R.bgs = null;
    return R;
  },

  reflBindGroups(r, R) {
    const sky = r.sky, key = [this.bindVersion, R.key, r.frameMain, sky.texture, sky.irradiance, r.lightBuffer, r.volumeBuffer, r.gbufView, r.linDepthView, this.atlas?.surfView];
    if (R.bgs && R.bgKey.every((v, i) => v === key[i])) return R.bgs;
    const d = this.device, P = this.reflPipes(), B = (b, buffer) => ({ binding: b, resource: { buffer } }), T = (b, view) => ({ binding: b, resource: view }), v = (t) => t.createView();
    const f0 = d.createBindGroup({ layout: P.trace.getBindGroupLayout(0), entries: [B(0, r.frameMain), T(3, sky.texture.createView()), T(4, sky.irradiance.createView()), { binding: 5, resource: r.samplerSky },
      B(7, r.lightBuffer), B(8, r.volumeBuffer)] });
    R.bgs = [0, 1].map((k) => ({
      f0,
      t1: d.createBindGroup({ layout: P.trace.getBindGroupLayout(1), entries: [B(0, this.reflParams), ...this.coreBindings(), T(9, r.linDepthView), T(10, r.gbufView), T(11, this.atlas.surfView), T(12, v(R.raw)), T(13, v(R.geo[k]))] }),
      temporal: d.createBindGroup({ layout: P.temporal.getBindGroupLayout(0), entries: [B(0, this.reflParams), T(13, v(R.raw)), T(14, v(R.geo[k])), T(15, v(R.geo[k ^ 1])), T(16, v(R.hist[k ^ 1])), T(18, v(R.hist[k])), T(24, v(R.hit))] }),
      w1: d.createBindGroup({ layout: P.water.getBindGroupLayout(1), entries: [B(0, this.reflParams), ...this.coreBindings(), T(9, r.linDepthView), T(11, this.atlas.surfView), T(14, R.waterView)] }),
      w0: d.createBindGroup({ layout: P.water.getBindGroupLayout(0), entries: [B(0, r.frameMain), T(3, sky.texture.createView()), T(4, sky.irradiance.createView()), { binding: 5, resource: r.samplerSky }, B(7, r.lightBuffer), B(8, r.volumeBuffer)] }),
      resolve: d.createBindGroup({ layout: P.resolve.getBindGroupLayout(0), entries: [B(0, this.reflParams), T(14, v(R.geo[k])), T(19, v(R.hist[k])), T(20, v(R.hit)), T(22, R.outView)] }),
    }));
    R.bgKey = key;
    return R.bgs;
  },

  reflect(enc, f, opt) {
    const r = this.r, s = r.screen;
    this.allMaterials = true;
    if (!this.rpipes) { this.prepareReflect(); return false; }
    if (!this.update(enc, f) || !r.linDepthView || !r.gbufView || !this.atlas) return false;
    const W = r.w, H = r.h, R = this.reflTargets(W, H);
    const P = this.reflPipes(), bg = this.reflBindGroups(r, R)[R.k];
    const D = this.reflData, Du = this.reflDataU, fr = this.frameNo;
    D.fill(0);
    const inv = m4.invert(f.viewProj);
    D.set(inv, 0);
    D.set(s.prevViewProj || f.viewProj, 16);
    const fwd = f.camera.forward(), fl = Math.hypot(...fwd) || 1, dir = [fwd[0] / fl, fwd[1] / fl, fwd[2] / fl, 0];
    D.set([...f.camPos, 2 * Math.tan(f.fov / 2 / Math.max(1, r.zoom || 1)) / H], 32);
    D.set([dir[0], dir[1], dir[2], Math.max(1, opt.history)], 36);
    D.set([...f.sunDir, 0], 40);
    D.set([W, H, W, H], 44);
    D.set([opt.roughness, opt.distance, opt.intensity, 0], 48);
    Du.set([this.n, Math.max(1, Math.round(opt.rays || 1)), 0, (R.reset || s.reset) ? 8 : 0], 52);
    D.set([0, 0, 0, fr], 56);
    const cam = [...f.camPos, 0];
    D.set(R.prevInv || inv, 64); D.set(R.prevCam || cam, 80); D.set(R.prevFwd || dir, 84);
    R.prevInv = inv; R.prevCam = cam; R.prevFwd = dir;
    const wt = opt.water && f.waterOn && f.water ? f.water : null, O = r.origin || [0, 0, 0];
    if (wt) { D.set([f.waterLevel, (wt.center?.[0] || 0) - O[0], (wt.center?.[1] || 0) - O[2], (wt.size || 2000) / 2], 88); Du[93] = 1; }
    this.device.queue.writeBuffer(this.reflParams, 0, D);
    const g = (x) => Math.ceil(x / 8);
    let p = enc.beginComputePass({ label: 'rt reflections', timestampWrites: r.tsw('rtReflect') });
    p.setPipeline(P.trace); p.setBindGroup(0, bg.f0); p.setBindGroup(1, bg.t1); p.dispatchWorkgroups(g(W), g(H)); p.end();
    p = enc.beginComputePass({ label: 'rt reflection denoise', timestampWrites: r.tsw('rtReflectDenoise') });
    p.setPipeline(P.temporal); p.setBindGroup(0, bg.temporal); p.dispatchWorkgroups(g(W), g(H));
    p.setPipeline(P.resolve); p.setBindGroup(0, bg.resolve); p.dispatchWorkgroups(g(W), g(H));
    p.end();
    if (wt) {
      p = enc.beginComputePass({ label: 'rt water reflection', timestampWrites: r.tsw('rtWater') });
      p.setPipeline(P.water); p.setBindGroup(0, bg.w0); p.setBindGroup(1, bg.w1); p.dispatchWorkgroups(g(Math.max(1, W >> 1)), g(Math.max(1, H >> 1))); p.end();
    }
    r.rtWaterView = wt ? R.waterView : null;
    R.k ^= 1; R.reset = false; R.frames++;
    R.stats = { rays: Math.max(1, Math.round(opt.rays || 1)), roughness: opt.roughness, distance: opt.distance, intensity: opt.intensity, history: opt.history };
    if (r.rtReflView !== R.outView) { r.rtReflView = R.outView; r.frameBindGroups = null; }
    return true;
  },

  reflectInfo() { return this.refl?.frames ? { frames: this.refl.frames, ...this.refl.stats } : null; },
};
