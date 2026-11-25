import { bloomWGSL } from './shaders/post.js';

export const post = {
  postPasses(enc, env, input = this.resolvedView) {
    const raw = this.debugRaw(), hdrOut = !!this.outputHdr, up = this.upscaleMode === 'sharp' && !hdrOut;
    const screen = this.outputView || this.gpu.context.getCurrentTexture().createView(), outFormat = this.outputFormat || this.gpu.format;
    const final = up ? this.upscaleSource() : screen, finalFormat = up ? 'rgba8unorm' : outFormat;
    const load = (v) => (v === screen ? this.outputLoad || 'clear' : 'clear'), place = (pass, v) => { if (v === screen && this.outRect) pass.setViewport(this.outRect[0], this.outRect[1], this.outRect[2], this.outRect[3], 0, 1); };
    const renderSized = this.screen?.upscale ? this.resolvedView : input;
    if (this.lightArm) this.measureLight(enc, renderSized);
    if (this.debugScreen() && this.screenDebug(enc, final, finalFormat)) { if (up) this.upscalePass(enc, screen); return; }
    if (this.viewGrading) env = { ...env, ...this.viewGrading };
    const bloomOn = !this.skip.has('bloom') && !raw && !hdrOut && !this.debug?.startsWith('wire');
    const meter = raw ? null : this.meterExposure(enc, renderSized);
    if (bloomOn || meter) {
      const pass = enc.beginComputePass({ label: bloomOn ? 'bloom' : 'exposure histogram', timestampWrites: this.tsw(bloomOn ? 'bloom' : 'exposure') });
      meter?.dispatch(pass);
      if (bloomOn) this.bloomDispatches(pass, env, renderSized);
      pass.end();
      meter?.finish();
    }
    this.gpu.write(this.toneBuf, new Float32Array([
      hdrOut ? 1 / (this.preExposure ?? 1) : (this.displayExposure ?? 1) / (this.preExposure ?? 1), bloomOn ? (env.bloom ?? 0.06) : 0, env.vignette ?? 0, env.saturation ?? 1,
      env.contrast ?? 1, env.warmth ?? 0, this.time % 100, hdrOut ? 2 : raw ? 1 : 0, ...this.nightVisionParams(env, raw), env.toe ?? 0.45, 0, 0, 0]));
    const bloomView = this.bloom[0].upView || this.bloom[0].view;
    if (!this.toneBG || this.toneBG.bloom !== bloomView) this.toneBG = { bloom: bloomView, map: new Map() };
    let toneBG = this.toneBG.map.get(input);
    if (!toneBG) {
      if (this.toneBG.map.size > 3) this.toneBG.map.clear();
      toneBG = this.device.createBindGroup({ layout: this.toneLayout, entries: [
        { binding: 0, resource: input }, { binding: 1, resource: bloomView }, { binding: 2, resource: this.samplerClamp }, { binding: 3, resource: { buffer: this.toneBuf } }] });
      this.toneBG.map.set(input, toneBG);
    }
    const effects = raw || hdrOut ? [] : (this.effects || []).filter((fx) => fx.enabled !== false);
    const ldr = effects.length ? this.effectTargets() : null, toneDst = ldr ? ldr[0].view : final;
    const out = enc.beginRenderPass({ label: 'tonemap', colorAttachments: [{ view: toneDst, loadOp: load(toneDst), storeOp: 'store', clearValue: [0, 0, 0, 1] }],
      timestampWrites: this.tsw('tonemap') });
    place(out, toneDst);
    out.setPipeline(this.postPipeline('tone', ldr ? 'rgba8unorm' : finalFormat)); out.setBindGroup(0, toneBG); out.draw(3); out.end();
    effects.forEach((fx, i) => {
      const last = i === effects.length - 1, src = ldr[i % 2], dst = last ? final : ldr[(i + 1) % 2].view;
      fx._buf = fx._buf || this.gpu.uniform(80, 'effect');
      const v = new Float32Array(20); v.set((fx.params || []).slice(0, 16)); v.set([this.time, this.pw, this.ph, 0], 16);
      this.gpu.write(fx._buf, v);
      const bg = this.device.createBindGroup({ layout: this.postLayout, entries: [{ binding: 0, resource: src.view }, { binding: 1, resource: this.samplerClamp }, { binding: 2, resource: { buffer: fx._buf } }] });
      const pass = enc.beginRenderPass({ label: 'effect ' + (fx.name || i), colorAttachments: [{ view: dst, loadOp: load(dst), storeOp: 'store', clearValue: [0, 0, 0, 1] }], timestampWrites: this.tsw('effects') });
      place(pass, dst);
      pass.setPipeline(this.effectPipeline(fx, last ? finalFormat : 'rgba8unorm')); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
    });
    if (up) this.upscalePass(enc, screen);
  },

  upscaleSource() {
    const u = this.upTarget;
    if (u && u.w === this.w && u.h === this.h) return u.view;
    u?.tex.destroy();
    const tex = this.device.createTexture({ size: [this.w, this.h], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, label: 'upscale source' });
    this.upTarget = { w: this.w, h: this.h, tex, view: tex.createView() };
    this.upBG = null;
    return this.upTarget.view;
  },
  upscalePass(enc, screen) {
    const R = this.features.resolution;
    this.upBuf = this.upBuf || this.gpu.uniform(32, 'upscale');
    this.gpu.write(this.upBuf, new Float32Array([this.w, this.h, 1 / this.w, 1 / this.h, R?.sharpness ?? 0.25, 0, 0, 0]));
    if (!this.upBG) this.upBG = this.device.createBindGroup({ layout: this.postLayout, entries: [{ binding: 0, resource: this.upTarget.view }, { binding: 1, resource: this.samplerClamp }, { binding: 2, resource: { buffer: this.upBuf } }] });
    const pass = enc.beginRenderPass({ label: 'upscale', colorAttachments: [{ view: screen, loadOp: this.outputLoad || 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }], timestampWrites: this.tsw('upscale') });
    if (this.outRect) pass.setViewport(this.outRect[0], this.outRect[1], this.outRect[2], this.outRect[3], 0, 1);
    pass.setPipeline(this.postPipeline('upscale', this.outputFormat || this.gpu.format)); pass.setBindGroup(0, this.upBG); pass.draw(3); pass.end();
  },

  bloomPipelines() {
    if (this.bloomPipes) return this.bloomPipes;
    const d = this.device, f16 = d.features.has('shader-f16');
    const module = d.createShaderModule({ code: bloomWGSL(f16), label: 'bloom' + (f16 ? ' f16' : '') });
    const make = (entryPoint) => d.createComputePipeline({ label: 'bloom ' + entryPoint, layout: 'auto', compute: { module, entryPoint } });
    this.bloomPipes = { down: make('down'), up: make('up'), f16 };
    return this.bloomPipes;
  },
  bloomDispatches(pass, env, input) {
    const levels = this.bloom, P = this.bloomPipelines(), d = this.device;
    const params = (lv, key, buf, values) => { const k = values.join(); if (lv[key] !== k) { this.gpu.write(buf, new Float32Array(values)); lv[key] = k; } };
    const group = (pipe, src, dst, buf, base) => d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: src }, { binding: 1, resource: this.samplerClamp }, { binding: 2, resource: { buffer: buf } }, { binding: 3, resource: dst },
      ...(base ? [{ binding: 4, resource: base }] : [])] });
    const run = (pipe, bg, lv) => { pass.setPipeline(pipe); pass.setBindGroup(0, bg); pass.dispatchWorkgroups(Math.ceil(lv.w / 8), Math.ceil(lv.h / 8)); };
    const first = levels[0];
    params(first, 'paramKey', first.buf, [0.5 / first.w, 0.5 / first.h, env.bloomThreshold ?? 1.2, 1]);
    const cache = first.inputBGs || (first.inputBGs = new Map());
    if (cache.size > 3 && !cache.has(input)) cache.clear();
    if (!cache.has(input)) cache.set(input, group(P.down, input, first.view, first.buf));
    run(P.down, cache.get(input), first);
    for (let i = 1; i < levels.length; i++) {
      const lv = levels[i], src = levels[i - 1];
      params(lv, 'paramKey', lv.buf, [1 / src.w, 1 / src.h, 0, 0]);
      run(P.down, lv.downBG || (lv.downBG = group(P.down, src.view, lv.view, lv.buf)), lv);
    }
    const spread = Math.min(1, Math.max(0, env.bloomRadius ?? 0.6));
    for (let i = levels.length - 1; i > 0; i--) {
      const dst = levels[i - 1], src = levels[i], srcView = src.upView || src.view;
      if (!dst.upBuf) dst.upBuf = this.gpu.uniform(16);
      params(dst, 'upKey', dst.upBuf, [1 / src.w, 1 / src.h, spread, 0]);
      run(P.up, dst.upBG || (dst.upBG = group(P.up, srcView, dst.upView, dst.upBuf, dst.view)), dst);
    }
  },

  setEffects(list) { this.effects = list; return list; },
  effectTargets() {
    if (this.fxTargets && this.fxTargets.w === this.pw && this.fxTargets.h === this.ph) return this.fxTargets.list;
    const mk = () => { const t = this.device.createTexture({ size: [this.pw, this.ph], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }); return { tex: t, view: t.createView() }; };
    this.fxTargets?.list.forEach((x) => x.tex.destroy());
    this.fxTargets = { w: this.pw, h: this.ph, list: [mk(), mk()] };
    return this.fxTargets.list;
  },
};
