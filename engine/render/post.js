// Renderer post processing: bloom chain, tone mapping to the screen and the game's post effects after it.
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { HDR } from './resources.js';

export const post = {
  /** Bloom (when on), tone map, then the game's effects in order; the last one writes to the canvas. */
  postPasses(enc, env, input = this.resolvedView) {
    const raw = this.debugRaw(); // debug views that write display values: shown as they are
    if (this.debugScreen() && this.screenDebug(enc, this.gpu.context.getCurrentTexture().createView())) return;
    const bloomOn = !this.skip.has('bloom') && !raw;
    if (bloomOn) this.drawBloom(enc, env, input);
    // neutral by default: grading (warmth, vignette, saturation, contrast) is the game's choice
    this.gpu.write(this.toneBuf, new Float32Array([
      env.exposure ?? 1.2, bloomOn ? (env.bloom ?? 0.06) : 0, env.vignette ?? 0, env.saturation ?? 1,
      env.contrast ?? 1, env.warmth ?? 0, this.time % 100, raw ? 1 : 0]));
    if (!this.toneBG || this.toneInput !== input) this.toneInput = input, this.toneBG = this.device.createBindGroup({ layout: this.toneLayout, entries: [
      { binding: 0, resource: input }, { binding: 1, resource: this.bloom[0].view }, { binding: 2, resource: this.samplerClamp }, { binding: 3, resource: { buffer: this.toneBuf } }] });
    const toneBG = this.toneBG;
    const effects = raw ? [] : (this.effects || []).filter((fx) => fx.enabled !== false);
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
  },

  drawBloom(enc, env, input) {
    const levels = this.bloom;
    const run = (pipeline, src, dst, params, load = 'clear') => {
      const pk = params.join();
      if (dst.paramKey !== pk) { this.gpu.write(dst.buf, new Float32Array(params)); dst.paramKey = pk; }
      if (dst.downSrc !== src) { dst.downSrc = src; dst.downBG = null; }
      const bg = dst.downBG || (dst.downBG = this.device.createBindGroup({ layout: this.postLayout, entries: [{ binding: 0, resource: src }, { binding: 1, resource: this.samplerClamp }, { binding: 2, resource: { buffer: dst.buf } }] }));
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: dst.view, loadOp: load, storeOp: 'store', clearValue: [0, 0, 0, 0] }], timestampWrites: this.tsw('bloom') });
      pass.setPipeline(pipeline); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
    };
    const down = this.postPipeline('down', HDR), up = this.postPipeline('up', HDR, true);
    run(down, input, levels[0], [1 / this.w, 1 / this.h, env.bloomThreshold ?? 1.2, 1]);
    for (let i = 1; i < levels.length; i++) run(down, levels[i - 1].view, levels[i], [1 / levels[i - 1].w, 1 / levels[i - 1].h, 0, 0]);
    for (let i = levels.length - 1; i > 0; i--) {
      // separate uniform per upsample step to avoid overwriting the downsample params mid-frame
      const dst = levels[i - 1];
      if (!dst.upBuf) { dst.upBuf = this.gpu.uniform(16); this.gpu.write(dst.upBuf, new Float32Array([1 / levels[i].w, 1 / levels[i].h, 0, 0])); }
      const bg = dst.upBG || (dst.upBG = this.device.createBindGroup({ layout: this.postLayout, entries: [{ binding: 0, resource: levels[i].view }, { binding: 1, resource: this.samplerClamp }, { binding: 2, resource: { buffer: dst.upBuf } }] }));
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: dst.view, loadOp: 'load', storeOp: 'store' }], timestampWrites: this.tsw('bloom') });
      pass.setPipeline(up); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
    }
  },

  /**
   * Game post effects, applied in order after tone mapping. Each: { name, code (WGSL body of effect()),
   * params: up to 16 floats, enabled }. Change params any frame (health tint, underwater, hit flash).
   */
  setEffects(list) { this.effects = list; return list; },
  effectTargets() {
    if (this.fxTargets && this.fxTargets.w === this.w && this.fxTargets.h === this.h) return this.fxTargets.list;
    const mk = () => { const t = this.device.createTexture({ size: [this.w, this.h], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }); return { tex: t, view: t.createView() }; };
    this.fxTargets?.list.forEach((x) => x.tex.destroy());
    this.fxTargets = { w: this.w, h: this.h, list: [mk(), mk()] };
    return this.fxTargets.list;
  },
};
