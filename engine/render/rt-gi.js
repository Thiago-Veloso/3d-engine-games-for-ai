import { m4 } from '../core/math.js';
import { RT_GI_TRACE_WGSL, RT_GI_TEMPORAL_WGSL, RT_GI_ATROUS_WGSL, RT_GI_RESOLVE_WGSL } from './shaders/rt-gi.js';

const U = () => GPUTextureUsage;

export const rtGI = {
  initGI() {
    this.rgi = { frames: 0, stats: {} };
    this.rgiParams = this.device.createBuffer({ size: 384, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'rt gi params' });
    this.rgiData = new Float32Array(96); this.rgiDataU = new Uint32Array(this.rgiData.buffer);
    this.rgiSteps = [1, 2, 4, 8, 16].map((st) => { const b = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'rt gi step ' + st }); this.device.queue.writeBuffer(b, 0, new Float32Array([st, 4, 0, 0])); return b; });
  },

  rgiDescs(mk) {
    return [mk(RT_GI_TRACE_WGSL, 'trace', 'rt gi trace'), mk(RT_GI_TEMPORAL_WGSL, 'temporal', 'rt gi temporal'), mk(RT_GI_ATROUS_WGSL, 'atrous', 'rt gi filter'), mk(RT_GI_RESOLVE_WGSL, 'resolve', 'rt gi resolve')];
  },
  rgiPipes() {
    if (this.gpipes) return this.gpipes;
    const d = this.device, [trace, temporal, atrous, resolve] = this.rgiDescs((code, entry, label) => d.createComputePipeline({ label, layout: 'auto', compute: { module: this.r.compile(code, label), entryPoint: entry } }));
    this.gpipes = { trace, temporal, atrous, resolve };
    return this.gpipes;
  },
  prepareGI() {
    if (this.gpipes) return Promise.resolve(this.gpipes);
    return this.gprep || (this.gprep = this.compileGI());
  },
  async compileGI() {
    const d = this.device, [trace, temporal, atrous, resolve] = await Promise.all(this.rgiDescs((code, entry, label) => d.createComputePipelineAsync({ label, layout: 'auto', compute: { module: this.r.compile(code, label), entryPoint: entry } })));
    return this.gpipes || (this.gpipes = { trace, temporal, atrous, resolve });
  },

  rgiTargets(W, H, tw, th) {
    const G = this.rgi, key = W + 'x' + H + '/' + tw + 'x' + th;
    if (G.key === key) return G;
    if (G.textures) { const old = G.textures; (this.r.afterSubmit || (this.r.afterSubmit = [])).push(() => old.forEach((t) => t.destroy())); }
    const d = this.device, S = U().STORAGE_BINDING | U().TEXTURE_BINDING;
    const mk = (w, h, format, label) => d.createTexture({ size: [w, h], format, usage: S, label });
    G.raw = mk(tw, th, 'rgba16float', 'rt gi raw');
    G.geo = [mk(tw, th, 'rgba32float', 'rt gi geometry a'), mk(tw, th, 'rgba32float', 'rt gi geometry b')];
    G.hist = [mk(tw, th, 'rgba16float', 'rt gi history a'), mk(tw, th, 'rgba16float', 'rt gi history b')];
    G.mom = [mk(tw, th, 'rgba32float', 'rt gi moments a'), mk(tw, th, 'rgba32float', 'rt gi moments b')];
    G.acc = mk(tw, th, 'rgba16float', 'rt gi filter a'); G.tmp = mk(tw, th, 'rgba16float', 'rt gi filter b');
    G.out = mk(W, H, 'rgba16float', 'rt gi');
    G.outView = G.out.createView();
    G.textures = [G.raw, ...G.geo, ...G.hist, ...G.mom, G.acc, G.tmp, G.out];
    G.key = key; G.k = 0; G.reset = true; G.bgs = null;
    return G;
  },

  rgiBindGroups(r, G) {
    const sky = r.sky, vel = r.screen.velocity ? r.velView : null, dm = r.dummies();
    const key = [this.bindVersion, G.key, r.frameMain, sky.texture, sky.irradiance, r.lightBuffer, r.volumeBuffer, r.giView, r.gbufView, r.linDepthView, this.atlas?.surfView, vel];
    if (G.bgs && G.bgKey.every((v, i) => v === key[i])) return G.bgs;
    const d = this.device, P = this.rgiPipes(), B = (b, buffer) => ({ binding: b, resource: { buffer } }), T = (b, view) => ({ binding: b, resource: view }), v = (t) => t.createView();
    const f0 = d.createBindGroup({ layout: P.trace.getBindGroupLayout(0), entries: [B(0, r.frameMain), T(3, sky.texture.createView()), T(4, sky.irradiance.createView()), { binding: 5, resource: r.samplerSky },
      B(7, r.lightBuffer), B(8, r.volumeBuffer), ...(r.giBinding ? [T(27, r.giView || dm.black)] : [])] });
    G.bgs = [0, 1].map((k) => ({
      f0,
      t1: d.createBindGroup({ layout: P.trace.getBindGroupLayout(1), entries: [B(0, this.rgiParams), ...this.coreBindings(), T(9, r.linDepthView), T(10, r.gbufView), T(11, this.atlas.surfView), T(12, v(G.raw)), T(13, v(G.geo[k]))] }),
      temporal: d.createBindGroup({ layout: P.temporal.getBindGroupLayout(0), entries: [B(0, this.rgiParams), T(13, v(G.raw)), T(14, v(G.geo[k])), T(15, v(G.geo[k ^ 1])), T(16, v(G.hist[k ^ 1])),
        T(17, vel || this.dummyVel()), T(18, v(G.acc)), T(23, v(G.mom[k ^ 1])), T(24, v(G.mom[k]))] }),
      atrous: [[G.acc, G.hist[k]], [G.hist[k], G.tmp], [G.tmp, G.acc], [G.acc, G.tmp], [G.tmp, G.acc]].map(([a, b], i) => d.createBindGroup({ layout: P.atrous.getBindGroupLayout(0),
        entries: [B(0, this.rgiParams), T(14, v(G.geo[k])), T(19, v(a)), T(22, v(b)), B(25, this.rgiSteps[i])] })),
      resolve: d.createBindGroup({ layout: P.resolve.getBindGroupLayout(0), entries: [B(0, this.rgiParams), T(9, r.linDepthView), T(10, r.gbufView), T(14, v(G.geo[k])), T(19, v(G.acc)), T(22, G.outView)] }),
    }));
    G.bgKey = key;
    return G.bgs;
  },

  traceGI(enc, f, opt) {
    const r = this.r, s = r.screen;
    this.allMaterials = true;
    if (!this.gpipes) { this.prepareGI(); return false; }
    if (!this.update(enc, f) || !r.linDepthView || !r.gbufView || !this.atlas) return false;
    const W = r.w, H = r.h, sc = Math.min(1, Math.max(0.125, opt.scale)), tw = Math.max(1, Math.round(W * sc)), th = Math.max(1, Math.round(H * sc));
    const G = this.rgiTargets(W, H, tw, th);
    const P = this.rgiPipes(), bg = this.rgiBindGroups(r, G)[G.k];
    const D = this.rgiData, Du = this.rgiDataU, fr = this.frameNo;
    D.fill(0);
    const inv = m4.invert(f.viewProj);
    D.set(inv, 0);
    D.set(s.prevViewProj || f.viewProj, 16);
    const fwd = f.camera.forward(), fl = Math.hypot(...fwd) || 1, dir = [fwd[0] / fl, fwd[1] / fl, fwd[2] / fl, 0];
    D.set([...f.camPos, 2 * Math.tan(f.fov / 2 / Math.max(1, r.zoom || 1)) / H], 32);
    D.set([dir[0], dir[1], dir[2], Math.max(1, opt.history)], 36);
    D.set([...f.sunDir, 0], 40);
    D.set([W, H, tw, th], 44);
    D.set([opt.clamp, opt.distance, opt.intensity, opt.bounce], 48);
    const reset = G.reset || s.reset;
    Du.set([this.n, opt.rays, Math.max(1, opt.lights ?? 2), (s.velocity ? 4 : 0) | (reset ? 8 : 0)], 52);
    D.set([0, 0, 0, fr], 56);
    const R2 = [(0.5 + fr * 0.7548776662) % 1, (0.5 + fr * 0.5698402910) % 1];
    D.set(sc < 1 ? R2 : [0.5, 0.5], 60);
    const cam = [...f.camPos, 0];
    D.set(G.prevInv || inv, 64); D.set(G.prevCam || cam, 80); D.set(G.prevFwd || dir, 84);
    G.prevInv = inv; G.prevCam = cam; G.prevFwd = dir;
    this.device.queue.writeBuffer(this.rgiParams, 0, D);
    const g = (x) => Math.ceil(x / 8);
    let p = enc.beginComputePass({ label: 'rt gi', timestampWrites: r.tsw('rtGI') });
    p.setPipeline(P.trace); p.setBindGroup(0, bg.f0); p.setBindGroup(1, bg.t1); p.dispatchWorkgroups(g(tw), g(th)); p.end();
    p = enc.beginComputePass({ label: 'rt gi denoise', timestampWrites: r.tsw('rtGIDenoise') });
    p.setPipeline(P.temporal); p.setBindGroup(0, bg.temporal); p.dispatchWorkgroups(g(tw), g(th));
    p.setPipeline(P.atrous);
    for (const b of bg.atrous) { p.setBindGroup(0, b); p.dispatchWorkgroups(g(tw), g(th)); }
    p.setPipeline(P.resolve); p.setBindGroup(0, bg.resolve); p.dispatchWorkgroups(g(W), g(H));
    p.end();
    G.k ^= 1; G.reset = false; G.frames++;
    G.stats = { scale: sc, trace: [tw, th], rays: opt.rays, distance: opt.distance, intensity: opt.intensity, bounce: opt.bounce, history: opt.history };
    if (r.rtGIView !== G.outView) { r.rtGIView = G.outView; r.frameBindGroups = null; }
    return true;
  },

  traceGIInfo() { return this.rgi?.frames ? { frames: this.rgi.frames, ...this.rgi.stats } : null; },
};
