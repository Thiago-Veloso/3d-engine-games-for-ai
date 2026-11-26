import { m4 } from '../core/math.js';
import { RT_LIGHT_TRACE_WGSL, RT_LIGHT_TEMPORAL_WGSL, RT_LIGHT_RESOLVE_WGSL } from './shaders/rt-lighting.js';
import { RT_LOCAL_TEMPORAL_WGSL, RT_LOCAL_RESOLVE_WGSL } from './shaders/rt-local.js';

const U = () => GPUTextureUsage;

export const rtLighting = {
  initLighting() {
    this.light = { frames: 0, stats: {} };
    this.lightParams = this.device.createBuffer({ size: 384, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'rt lighting params' });
    this.lightData = new Float32Array(96); this.lightDataU = new Uint32Array(this.lightData.buffer);
  },

  lightPipes() {
    if (this.lpipes) return this.lpipes;
    const d = this.device, mk = (code, entry, label) => d.createComputePipeline({ label, layout: 'auto', compute: { module: this.r.compile(code, label), entryPoint: entry } });
    this.lpipes = { trace: mk(RT_LIGHT_TRACE_WGSL, 'trace', 'rt light trace'), temporal: mk(RT_LIGHT_TEMPORAL_WGSL, 'temporal', 'rt light temporal'), resolve: mk(RT_LIGHT_RESOLVE_WGSL, 'resolve', 'rt light resolve'),
      ltemporal: mk(RT_LOCAL_TEMPORAL_WGSL, 'temporal', 'rt local temporal'), lresolve: mk(RT_LOCAL_RESOLVE_WGSL, 'resolve', 'rt local resolve') };
    return this.lpipes;
  },
  async prepareLighting() {
    if (this.lpipes) return this.lpipes;
    const d = this.device, mk = (code, entry, label) => d.createComputePipelineAsync({ label, layout: 'auto', compute: { module: this.r.compile(code, label), entryPoint: entry } });
    const [trace, temporal, resolve, ltemporal, lresolve] = await Promise.all([mk(RT_LIGHT_TRACE_WGSL, 'trace', 'rt light trace'), mk(RT_LIGHT_TEMPORAL_WGSL, 'temporal', 'rt light temporal'), mk(RT_LIGHT_RESOLVE_WGSL, 'resolve', 'rt light resolve'),
      mk(RT_LOCAL_TEMPORAL_WGSL, 'temporal', 'rt local temporal'), mk(RT_LOCAL_RESOLVE_WGSL, 'resolve', 'rt local resolve')]);
    return this.lpipes || (this.lpipes = { trace, temporal, resolve, ltemporal, lresolve });
  },

  warm() {
    if (this.isWarm) return true;
    if (this.ready() && !this.pending && !this.queue.length && this.stats.blasBuilt > 0) this.isWarm = true;
    return !!this.isWarm;
  },

  lightTargets(W, H, tw, th) {
    const L = this.light, key = W + 'x' + H + '/' + tw + 'x' + th;
    if (L.key === key) return L;
    if (L.textures) { const old = L.textures; (this.r.afterSubmit || (this.r.afterSubmit = [])).push(() => old.forEach((t) => t.destroy())); }
    const d = this.device, S = U().STORAGE_BINDING | U().TEXTURE_BINDING;
    const mk = (w, h, format, label) => d.createTexture({ size: [w, h], format, usage: S, label });
    L.raw = mk(tw, th, 'rgba16float', 'rt light raw');
    L.geo = [mk(tw, th, 'rgba32float', 'rt light geometry a'), mk(tw, th, 'rgba32float', 'rt light geometry b')];
    L.hist = [mk(tw, th, 'rgba16float', 'rt light history a'), mk(tw, th, 'rgba16float', 'rt light history b')];
    L.out = mk(W, H, 'rgba16float', 'rt light');
    L.outView = L.out.createView();
    L.lraw = mk(tw, th, 'rgba16float', 'rt local raw');
    L.lhist = [mk(tw, th, 'rgba16float', 'rt local history a'), mk(tw, th, 'rgba16float', 'rt local history b')];
    L.lout = mk(W, H, 'rgba16float', 'rt local shadows');
    L.loutView = L.lout.createView();
    L.textures = [L.raw, ...L.geo, ...L.hist, L.out, L.lraw, ...L.lhist, L.lout];
    L.key = key; L.k = 0; L.reset = true; L.bgs = null;
    return L;
  },

  lightBindGroups(r, L) {
    const vel = r.screen.velocity ? r.velView : null, gtao = r.screen.ao ? r.aoView : null, key = [this.bindVersion, r.linDepthView?.label, L.key, !!vel, !!gtao, r.gbufView, r.linDepthView, r.velView, r.aoView, r.lightBuffer];
    if (L.bgs && L.bgKey.every((v, i) => v === key[i])) return L.bgs;
    const d = this.device, P = this.lightPipes(), dm = r.dummies();
    const B = (b, buffer) => ({ binding: b, resource: { buffer } }), T = (b, view) => ({ binding: b, resource: view });
    const v = (t) => t.createView();
    L.bgs = [0, 1].map((k) => ({
      trace: d.createBindGroup({ layout: P.trace.getBindGroupLayout(0), entries: [B(0, this.lightParams), ...this.coreBindings(), T(9, r.linDepthView), T(10, r.gbufView), T(11, v(L.raw)), T(12, v(L.geo[k])), T(13, v(L.lraw)), B(14, r.lightBuffer)] }),
      ltemporal: d.createBindGroup({ layout: P.ltemporal.getBindGroupLayout(0), entries: [B(0, this.lightParams), T(13, v(L.lraw)), T(14, v(L.geo[k])), T(15, v(L.geo[k ^ 1])), T(16, v(L.lhist[k ^ 1])),
        T(17, vel || dm.velocity || this.dummyVel()), T(18, v(L.lhist[k])), T(19, v(L.hist[k]))] }),
      lresolve: d.createBindGroup({ layout: P.lresolve.getBindGroupLayout(0), entries: [B(0, this.lightParams), T(9, r.linDepthView), T(10, r.gbufView), T(14, v(L.geo[k])), T(19, v(L.lhist[k])), T(20, v(L.hist[k])), T(22, L.loutView)] }),
      temporal: d.createBindGroup({ layout: P.temporal.getBindGroupLayout(0), entries: [B(0, this.lightParams), T(13, v(L.raw)), T(14, v(L.geo[k])), T(15, v(L.geo[k ^ 1])), T(16, v(L.hist[k ^ 1])),
        T(17, vel || dm.velocity || this.dummyVel()), T(18, v(L.hist[k]))] }),
      resolve: d.createBindGroup({ layout: P.resolve.getBindGroupLayout(0), entries: [B(0, this.lightParams), T(9, r.linDepthView), T(10, r.gbufView), T(14, v(L.geo[k])), T(19, v(L.hist[k])),
        T(20, gtao || dm.white), { binding: 21, resource: r.samplerClamp }, T(22, L.outView)] }),
    }));
    L.bgKey = key;
    return L.bgs;
  },
  dummyVel() {
    if (!this.dvel) this.dvel = this.device.createTexture({ size: [1, 1], format: 'rg16float', usage: U().TEXTURE_BINDING, label: 'rt no velocity' }).createView();
    return this.dvel;
  },

  lighting(enc, f, opt) {
    const r = this.r, s = r.screen;
    if (!this.update(enc, f) || !r.linDepthView || !r.gbufView) return false;
    const W = r.w, H = r.h, sc = Math.min(1, Math.max(0.25, opt.scale)), tw = Math.max(1, Math.round(W * sc)), th = Math.max(1, Math.round(H * sc));
    const L = this.lightTargets(W, H, tw, th);
    const P = this.lightPipes(), bg = this.lightBindGroups(r, L)[L.k];
    const sh = opt.shadows, ao = opt.ao;
    const D = this.lightData, Du = this.lightDataU, fr = this.frameNo;
    D.fill(0);
    const inv = m4.invert(f.viewProj);
    D.set(inv, 0);
    D.set(s.prevViewProj || f.viewProj, 16);
    const fwd = f.camera.forward(), fl = Math.hypot(...fwd) || 1;
    D.set([...f.camPos, 2 * Math.tan(f.fov / 2 / Math.max(1, r.zoom || 1)) / H], 32);
    D.set([fwd[0] / fl, fwd[1] / fl, fwd[2] / fl, Math.max(1, opt.history)], 36);
    const half = (sh ? sh.softness : 0.53) * Math.PI / 360;
    D.set([...f.sunDir, Math.cos(half)], 40);
    D.set([W, H, tw, th], 44);
    D.set([ao ? ao.radius : 1, 0, Math.tan(half), sh ? sh.distance : 1e4], 48);
    const reset = L.reset || s.reset;
    Du.set([this.n, sh ? sh.rays : 0, ao ? ao.rays : 0, (sh ? 1 : 0) | (ao ? 2 : 0) | (s.velocity ? 4 : 0) | (reset ? 8 : 0) | (s.ao ? 16 : 0)], 52);
    D.set([0, 0, 1e-4, fr], 56);
    const R2 = [(0.5 + fr * 0.7548776662) % 1, (0.5 + fr * 0.5698402910) % 1];
    D.set(sc < 1 ? R2 : [0.5, 0.5], 60);
    const cam = [...f.camPos, 0], dir = [fwd[0] / fl, fwd[1] / fl, fwd[2] / fl, 0];
    D.set(L.prevInv || inv, 64); D.set(L.prevCam || cam, 80); D.set(L.prevFwd || dir, 84);
    L.prevInv = inv; L.prevCam = cam; L.prevFwd = dir;
    const loc = opt.local || [];
    Du.set([loc[0] ?? 0, loc[1] ?? 0, loc[2] ?? 0, loc[3] ?? 0, loc.length, 0, 0, 0], 88);
    this.device.queue.writeBuffer(this.lightParams, 0, D);
    const g = (x) => Math.ceil(x / 8);
    let p = enc.beginComputePass({ label: 'rt trace', timestampWrites: r.tsw('rtTrace') });
    p.setPipeline(P.trace); p.setBindGroup(0, bg.trace); p.dispatchWorkgroups(g(tw), g(th)); p.end();
    p = enc.beginComputePass({ label: 'rt denoise', timestampWrites: r.tsw('rtDenoise') });
    p.setPipeline(P.temporal); p.setBindGroup(0, bg.temporal); p.dispatchWorkgroups(g(tw), g(th));
    p.setPipeline(P.resolve); p.setBindGroup(0, bg.resolve); p.dispatchWorkgroups(g(W), g(H));
    if (loc.length) {
      p.setPipeline(P.ltemporal); p.setBindGroup(0, bg.ltemporal); p.dispatchWorkgroups(g(tw), g(th));
      p.setPipeline(P.lresolve); p.setBindGroup(0, bg.lresolve); p.dispatchWorkgroups(g(W), g(H));
    }
    p.end();
    const lv = loc.length ? L.loutView : null;
    if (r.rtLocalView !== lv) { r.rtLocalView = lv; r.frameBindGroups = null; }
    L.k ^= 1; L.reset = false; L.frames++;
    L.stats = { scale: sc, trace: [tw, th], shadows: sh ? { rays: sh.rays, softness: sh.softness } : false, ao: ao ? { rays: ao.rays, radius: ao.radius } : false, lights: loc.length, history: opt.history };
    if (r.rtLightView !== L.outView) { r.rtLightView = L.outView; r.frameBindGroups = null; }
    return true;
  },

  lightingInfo() { return this.light?.frames ? { frames: this.light.frames, ...this.light.stats } : null; },
};
