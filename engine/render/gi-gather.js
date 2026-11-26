import { GI_GATHER_WGSL, GI_UPSAMPLE_WGSL } from './shaders/gi-gather.js';

export const giGather = {
  giGatherWanted() {
    if (this.inView || !this.giSupported || !this.rtGIBinding || !this.features.gi || this.skip.has('gi') || this.skip.has('giGather')) return false;
    const S = this.giSettings();
    return !!S && S.gather !== false && this.gi.volumes.some((v) => v.enabled);
  },

  giGatherPipes() {
    if (this.ggPipes) return this.ggPipes;
    const d = this.device, mk = (code, entry, label) => d.createComputePipeline({ label, layout: 'auto', compute: { module: this.compile(code, label), entryPoint: entry } });
    this.ggPipes = { gather: mk(GI_GATHER_WGSL, 'gather', 'gi gather'), upsample: mk(GI_UPSAMPLE_WGSL, 'upsample', 'gi upsample') };
    return this.ggPipes;
  },

  giGatherTargets(w, h) {
    const G = this.gg || (this.gg = {}), key = w + 'x' + h;
    if (G.key === key) return G;
    if (G.textures) { const old = G.textures; (this.afterSubmit || (this.afterSubmit = [])).push(() => old.forEach((t) => t.destroy())); }
    const d = this.device, U = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING, hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    const mk = (W, H, label) => d.createTexture({ size: [W, H], format: 'rgba16float', usage: U, label });
    G.halfE = mk(hw, hh, 'gi gather irradiance'); G.halfR = mk(hw, hh, 'gi gather reflection');
    G.out = mk(w * 2, h, 'gi gather'); G.outView = G.out.createView();
    G.textures = [G.halfE, G.halfR, G.out];
    G.key = key; G.bgs = null;
    return G;
  },

  giGatherPass(enc) {
    const s = this.screen;
    if (!s.giGather || this.inView || !this.linDepthView || !this.gbufView) {
      if (this.giGatherView) { this.giGatherView = null; this.frameBindGroups = null; }
      return;
    }
    const P = this.giGatherPipes(), G = this.giGatherTargets(this.w, this.h), dm = this.dummies();
    const key = [G.key, this.frameMain, this.volumeBuffer, this.giView, this.linDepthView, this.gbufView];
    if (!G.bgs || G.bgKey.some((v, i) => v !== key[i])) {
      const d = this.device, T = (b, view) => ({ binding: b, resource: view });
      const f0 = (pipe) => d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.frameMain } }, T(5, this.samplerSky),
        { binding: 8, resource: { buffer: this.volumeBuffer } }, T(14, this.linDepthView), T(27, this.giView || dm.black)] });
      G.bgs = {
        g0: f0(P.gather), u0: f0(P.upsample),
        g1: d.createBindGroup({ layout: P.gather.getBindGroupLayout(1), entries: [T(0, this.gbufView), T(1, G.halfE.createView()), T(2, G.halfR.createView())] }),
        u1: d.createBindGroup({ layout: P.upsample.getBindGroupLayout(1), entries: [T(0, this.gbufView), T(3, G.halfE.createView()), T(4, G.halfR.createView()), T(5, G.outView)] }),
      };
      G.bgKey = key;
    }
    const p = enc.beginComputePass({ label: 'gi gather', timestampWrites: this.tsw('giGather') });
    p.setPipeline(P.gather); p.setBindGroup(0, G.bgs.g0); p.setBindGroup(1, G.bgs.g1); p.dispatchWorkgroups(Math.ceil(G.halfE.width / 8), Math.ceil(G.halfE.height / 8));
    p.setPipeline(P.upsample); p.setBindGroup(0, G.bgs.u0); p.setBindGroup(1, G.bgs.u1); p.dispatchWorkgroups(Math.ceil(this.w / 8), Math.ceil(this.h / 8));
    p.end();
    if (this.giGatherView !== G.outView) { this.giGatherView = G.outView; this.frameBindGroups = null; }
  },
};
