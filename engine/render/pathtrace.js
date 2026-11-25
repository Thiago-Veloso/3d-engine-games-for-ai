import { m4 } from '../core/math.js';
import { PATHTRACE_WGSL, PATH_COMPOSITE_WGSL, PATH_CAPTURE_WGSL } from './shaders/pathtrace.js';
import { HDR } from './resources.js';

export const pathTracing = {
  ptPipes() {
    if (this.ptp) return this.ptp;
    const d = this.device, C = GPUShaderStage.COMPUTE, F = GPUShaderStage.FRAGMENT;
    const st = (b, type = 'read-only-storage') => ({ binding: b, visibility: C, buffer: { type } });
    const tex = (b, viewDimension = '2d') => ({ binding: b, visibility: C, texture: { sampleType: 'float', viewDimension } });
    const g0 = d.createBindGroupLayout({ label: 'path trace frame', entries: [{ binding: 0, visibility: C, buffer: { type: 'uniform' } }, tex(3), tex(4), { binding: 5, visibility: C, sampler: { type: 'filtering' } }, st(7)] });
    const g1 = d.createBindGroupLayout({ label: 'path trace scene', entries: [{ binding: 0, visibility: C, buffer: { type: 'uniform', hasDynamicOffset: true } }, st(1), st(2), st(3), st(4), st(5), st(6), tex(7, '2d-array'),
      { binding: 8, visibility: C, sampler: { type: 'filtering' } }, st(9, 'storage'), tex(10, '2d-array'), tex(11, '2d-array')] });
    const cl = d.createBindGroupLayout({ label: 'path trace composite', entries: [{ binding: 0, visibility: F, buffer: { type: 'uniform' } }, { binding: 1, visibility: F, buffer: { type: 'read-only-storage' } }] });
    const tm = this.r.compile(PATHTRACE_WGSL, 'path trace'), cm = this.r.compile(PATH_COMPOSITE_WGSL, 'path trace composite'), km = this.r.compile(PATH_CAPTURE_WGSL, 'path trace capture');
    this.ptp = {
      g0, g1, cl,
      trace: d.createComputePipeline({ label: 'path trace', layout: d.createPipelineLayout({ bindGroupLayouts: [g0, g1] }), compute: { module: tm, entryPoint: 'trace' } }),
      composite: d.createRenderPipeline({ label: 'path trace composite', layout: d.createPipelineLayout({ bindGroupLayouts: [cl] }), vertex: { module: cm, entryPoint: 'vs' },
        fragment: { module: cm, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'zero' } } }] } }),
      capture: d.createRenderPipeline({ label: 'path trace capture', layout: 'auto', vertex: { module: km, entryPoint: 'vs' }, fragment: { module: km, entryPoint: 'fs', targets: [{ format: HDR }] } }),
      params: d.createBuffer({ size: 256 * 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'path trace params' }),
      cparams: d.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'path trace composite params' }),
    };
    return this.ptp;
  },

  pathTrace(enc, f, image, imageSize) {
    const r = this.r, P = this.ptPipes(), d = this.device;
    if (!this.allMaterials) { this.allMaterials = true; }
    const pt = this.pt || (this.pt = { samples: 0, bounces: 4, clamp: 1e5, split: 0, key: '', log: [] });
    pt.bands = pt.bands || 16; pt.perFrame = pt.perFrame || 2; pt.row = pt.row || 0;
    if (pt.capturing) return;
    if (!this.update(enc, f) || !this.allMaterialsReady()) { pt.samples = 0; pt.key = ''; return; }
    const W = r.w, H = r.h;
    if (!pt.accum || pt.W !== W || pt.H !== H) {
      pt.accum?.destroy();
      pt.accum = d.createBuffer({ size: W * H * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC, label: 'path trace accumulation' });
      pt.W = W; pt.H = H; pt.key = ''; pt.bgs = null;
    }
    const inv = m4.invert(r.screen.viewProjNJ || f.viewProj);
    const key = [...inv].map((v) => v.toFixed(5)).join(',') + '|' + f.sunDir.map((v) => v.toFixed(5)).join(',') + '|' + this.blasVersion + '|' + this.slotVersion + '|' + this.n + '|' + (this.matsVersion ?? 0) + '|' + pt.bounces + '|' + r.lightCount + '|' + (f.env.time ?? '');
    if (pt.wantCapture) { pt.wantCapture = false; pt.capFor = key; pt.key = ''; }
    if (key !== pt.key) { pt.resets = (pt.resets || 0) + 1; pt.key = key; pt.samples = 0; pt.row = 0; pt.t0 = performance.now(); pt.log = []; pt.prev = null; pt.clean = null; }
    const half = (r.shadowFilter().softness) * Math.PI / 360;
    const capOn = !!(pt.cap && pt.capFor === pt.key && pt.capW === W && pt.capH === H);
    const rows = Math.ceil(H / pt.bands / 8) * 8, jobs = [];
    const data = new Float32Array(64 * 64), u = new Uint32Array(data.buffer);
    let row = pt.row, samples = pt.samples;
    for (let k = 0; k < Math.min(64, pt.perFrame || 1); k++) {
      const n = Math.min(H - row, rows), o = k * 64;
      data.set(inv, o);
      u.set([this.n, samples + 1, pt.bounces, samples], o + 16);
      data.set([W, H, 1e-4, samples], o + 20);
      data.set([...f.sunDir, Math.cos(half)], o + 24);
      data.set([pt.clamp, row, n, capOn ? 1 : 0], o + 28);
      jobs.push(n);
      row += n; if (row >= H) { row = 0; samples++; }
      if ((pt.target && samples >= pt.target) || (row === 0 && samples >= 16 && (samples & (samples - 1)) === 0)) break;
    }
    d.queue.writeBuffer(P.params, 0, data, 0, jobs.length * 64);
    const sky = r.sky;
    const capView = pt.capView || this.ptBlankCapture();
    if (!pt.bgs || pt.bgCap !== capView || pt.bgVersion !== this.bindVersion || pt.light !== r.lightBuffer || pt.skyTex !== sky.texture || pt.irr !== sky.irradiance) {
      const B = (b, buffer) => ({ binding: b, resource: { buffer } });
      pt.bgs = {
        g0: d.createBindGroup({ layout: P.g0, entries: [B(0, r.frameMain), { binding: 3, resource: sky.texture.createView() }, { binding: 4, resource: sky.irradiance.createView() }, { binding: 5, resource: r.samplerSky }, B(7, r.lightBuffer)] }),
        g1: d.createBindGroup({ layout: P.g1, entries: [{ binding: 0, resource: { buffer: P.params, size: 128 } }, ...this.coreBindings(), B(9, pt.accum), { binding: 10, resource: this.atlas.surfView }, { binding: 11, resource: capView }] }),
        c: d.createBindGroup({ layout: P.cl, entries: [B(0, P.cparams), B(1, pt.accum)] }),
      };
      pt.bgCap = capView; pt.bgVersion = this.bindVersion; pt.light = r.lightBuffer; pt.skyTex = sky.texture; pt.irr = sky.irradiance;
    }
    const p = enc.beginComputePass({ label: 'path trace', timestampWrites: r.tsw('pathTrace') });
    p.setPipeline(P.trace); p.setBindGroup(0, pt.bgs.g0);
    jobs.forEach((n, k) => { p.setBindGroup(1, pt.bgs.g1, [k * 256]); p.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(n / 8)); });
    p.end();
    pt.row = row; pt.samples = samples;
    const split = this.split ?? 0, [tw, th] = imageSize;
    d.queue.writeBuffer(P.cparams, 0, new Float32Array([W, H, split > 0 ? tw * split : -10, pt.samples, tw, th, r.preExposure || 1, pt.row]));
    const pass = enc.beginRenderPass({ label: 'path trace composite', colorAttachments: [{ view: image, loadOp: 'load', storeOp: 'store' }] });
    pass.setPipeline(P.composite); pass.setBindGroup(0, pt.bgs.c); pass.draw(3); pass.end();
    if (pt.row === 0 && pt.samples >= 16 && (pt.samples & (pt.samples - 1)) === 0 && !pt.reading && pt.checked !== pt.samples) { pt.checked = pt.samples; this.ptCheck(pt.samples); }
  },

  ptBlankCapture() {
    if (!this.ptBlank) this.ptBlank = this.device.createTexture({ size: [1, 1, 4], format: HDR, usage: GPUTextureUsage.TEXTURE_BINDING, label: 'path trace no capture' }).createView({ dimension: '2d-array' });
    return this.ptBlank;
  },

  capturePrimary(render) {
    const r = this.r, pt = this.pt, d = this.device, P = this.ptPipes(), was = r.debug;
    pt.capturing = true;
    try {
      render();
      const W = r.w, H = r.h;
      if (!pt.cap || pt.capW !== W || pt.capH !== H) {
        pt.cap?.destroy();
        pt.cap = d.createTexture({ size: [W, H, 4], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, label: 'path trace primary surfaces' });
        pt.capView = pt.cap.createView({ dimension: '2d-array' }); pt.capW = W; pt.capH = H;
      }
      ['albedo', 'roughness', 'metallic', 'normals'].forEach((ch, i) => {
        r.debug = ch; render();
        if (r.w !== W || r.h !== H) return;
        const enc = d.createCommandEncoder({ label: 'path trace capture' });
        const bg = d.createBindGroup({ layout: P.capture.getBindGroupLayout(0), entries: [{ binding: 0, resource: r.resolvedView }] });
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: pt.cap.createView({ dimension: '2d', baseArrayLayer: i, arrayLayerCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
        pass.setPipeline(P.capture); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
        d.queue.submit([enc.finish()]);
      });
    } finally { r.debug = was; pt.capturing = false; }
    pt.capFor = null; pt.wantCapture = true;
  },

  allMaterialsReady() {
    for (const m of this.slotMats) { const rec = this.matSlots.get(m); if (!m.destroyed && !rec.src) return false; }
    return true;
  },

  async ptCheck(n) {
    const pt = this.pt, d = this.device, bytes = pt.W * pt.H * 16, key = pt.key;
    pt.reading = true;
    const rb = d.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    (this.r.afterSubmit || (this.r.afterSubmit = [])).push(async () => {
      try {
        const enc = d.createCommandEncoder(); enc.copyBufferToBuffer(pt.accum, 0, rb, 0, bytes); d.queue.submit([enc.finish()]);
        const ms = performance.now() - pt.t0;
        await rb.mapAsync(GPUMapMode.READ);
        const a = new Float32Array(rb.getMappedRange()), avg = new Float32Array(pt.W * pt.H * 3);
        for (let i = 0, j = 0; i < a.length; i += 4, j += 3) { const w = a[i + 3] || 1; avg[j] = a[i] / w; avg[j + 1] = a[i + 1] / w; avg[j + 2] = a[i + 2] / w; }
        rb.unmap();
        if (pt.key !== key) return;
        let delta = null;
        if (pt.prev && pt.prev.length === avg.length) {
          let diff = 0, sum = 0;
          for (let i = 0; i < avg.length; i++) { diff += Math.abs(avg[i] - pt.prev[i]); sum += avg[i]; }
          delta = sum > 0 ? diff / sum : 0;
        }
        pt.prev = avg;
        pt.log.push({ samples: n, ms: Math.round(ms), change: delta === null ? null : +(delta * 100).toFixed(2) });
        if (delta !== null && delta * 100 < (pt.cleanBelow || 4) && !pt.clean) pt.clean = { samples: n, ms: Math.round(ms) };
      } catch (err) { console.error('path trace check', err); }
      finally { rb.destroy(); pt.reading = false; }
    });
  },

  pathInfo() {
    const pt = this.pt; if (!pt) return null;
    const r = this.r;
    return { samples: pt.samples, primary: pt.capFor && pt.capFor === pt.key ? 'raster materials' : 'atlas materials', resets: pt.resets || 0, bounces: pt.bounces, bands: pt.bands, size: [pt.W, pt.H], elapsedMs: pt.t0 ? Math.round(performance.now() - pt.t0) : 0, msPerSample: pt.samples ? Math.round((performance.now() - pt.t0) / pt.samples) : 0, perFrame: pt.perFrame,
      clean: pt.clean, convergence: pt.log.slice() };
  },
};
