import { m4 } from '../core/math.js';
import { PATHTRACE_WGSL, PATH_COMPOSITE_WGSL, PATH_CAPTURE_WGSL, PATH_TABLE_WGSL, PATH_DENOISE_WGSL, PT_SKY_X, PT_SKY_N, PT_PIXEL_VEC4, PT_EMIT_VEC4, PT_FLAGS } from './shaders/pathtrace.js';
import { HDR } from './resources.js';
import { MATERIAL_FIELDS } from './layouts.js';

const MAX_EMITTERS = 1 << 18;
const PARAM_BYTES = 144;
const DENOISE_STEPS = [1, 2, 4, 8, 16];
const INDIRECT_STRENGTH = 2;
const EMISSIVE_FIELD = MATERIAL_FIELDS.find((f) => f.name === 'emissive');
const lumOf = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

export const PATH_DEFAULTS = { bounces: 8, clamp: 0, emissive: true, sky: true, denoise: true, cleanBelow: 4 };

export const pathTracing = {
  ptState() {
    return this.pt || (this.pt = { samples: 0, key: '', log: [], ...PATH_DEFAULTS, ...(this.r.ptBounces ? { bounces: this.r.ptBounces } : {}), ...(this.r.ptOptions || {}) });
  },

  ptPipes() {
    if (this.ptp) return this.ptp;
    const d = this.device, C = GPUShaderStage.COMPUTE, F = GPUShaderStage.FRAGMENT;
    const st = (b, type = 'read-only-storage', dyn = false) => ({ binding: b, visibility: C, buffer: { type, ...(dyn ? { hasDynamicOffset: true } : {}) } });
    const tex = (b, viewDimension = '2d') => ({ binding: b, visibility: C, texture: { sampleType: 'float', viewDimension } });
    const uni = (b, dyn = false) => ({ binding: b, visibility: C, buffer: { type: 'uniform', ...(dyn ? { hasDynamicOffset: true } : {}) } });
    const samp = (b) => ({ binding: b, visibility: C, sampler: { type: 'filtering' } });
    const g0 = d.createBindGroupLayout({ label: 'path trace frame', entries: [uni(0), tex(3), tex(4), samp(5), st(7)] });
    const g1 = d.createBindGroupLayout({ label: 'path trace scene', entries: [uni(0, true), st(1), st(2), st(3), st(4), st(5), st(6), tex(7, '2d-array'), samp(8), st(9, 'storage'), tex(10, '2d-array'), tex(11, '2d-array')] });
    const t0 = d.createBindGroupLayout({ label: 'path trace light table frame', entries: [uni(0), tex(3), tex(4), samp(5), st(6)] });
    const t1 = d.createBindGroupLayout({ label: 'path trace light table', entries: [uni(0), st(1), st(2), st(3, 'storage')] });
    const dl = d.createBindGroupLayout({ label: 'path trace denoise', entries: [uni(0, true), st(1), st(2, 'storage'), st(3), st(4, 'storage'), st(5, 'storage')] });
    const cl = d.createBindGroupLayout({ label: 'path trace composite', entries: [{ binding: 0, visibility: F, buffer: { type: 'uniform' } }, { binding: 1, visibility: F, buffer: { type: 'read-only-storage' } }, { binding: 2, visibility: F, buffer: { type: 'read-only-storage' } }] });
    const r = this.r, tm = r.compile(PATHTRACE_WGSL, 'path trace'), cm = r.compile(PATH_COMPOSITE_WGSL, 'path trace composite'), km = r.compile(PATH_CAPTURE_WGSL, 'path trace capture');
    const lm = r.compile(PATH_TABLE_WGSL, 'path trace light table'), dm = r.compile(PATH_DENOISE_WGSL, 'path trace denoise');
    const comp = (label, layouts, module, entryPoint) => d.createComputePipeline({ label, layout: d.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint } });
    this.ptp = {
      g0, g1, t0, t1, dl, cl,
      trace: comp('path trace', [g0, g1], tm, 'trace'),
      skyCells: comp('path trace sky table', [t0, t1], lm, 'skyCells'),
      emitters: comp('path trace emitters', [t0, t1], lm, 'emitters'),
      scan: comp('path trace light scan', [t0, t1], lm, 'scan'),
      prep: comp('path trace denoise prep', [dl], dm, 'prep'),
      atrous: comp('path trace denoise filter', [dl], dm, 'atrous'),
      finish: comp('path trace denoise finish', [dl], dm, 'finish'),
      composite: d.createRenderPipeline({ label: 'path trace composite', layout: d.createPipelineLayout({ bindGroupLayouts: [cl] }), vertex: { module: cm, entryPoint: 'vs' },
        fragment: { module: cm, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'zero' } } }] } }),
      capture: d.createRenderPipeline({ label: 'path trace capture', layout: 'auto', vertex: { module: km, entryPoint: 'vs' }, fragment: { module: km, entryPoint: 'fs', targets: [{ format: HDR }] } }),
      params: d.createBuffer({ size: 256 * 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'path trace params' }),
      cparams: d.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'path trace composite params' }),
      tparams: d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'path trace light table params' }),
      dparams: d.createBuffer({ size: 256 * 12, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'path trace denoise params' }),
    };
    return this.ptp;
  },

  ptEmitters() {
    const byIndex = new Map(), seen = new Set(), ranges = [];
    for (const e of this.entries) byIndex.set(e.index, e);
    for (const c of this.skinCopies.values()) byIndex.set(c.index, { triBase: c.triBase, triCount: c.e.triCount });
    let count = 0, power = 0;
    for (let i = 0; i < this.n; i++) {
      const ws = this.list[i * 3], bi = this.list[i * 3 + 1], flags = this.list[i * 3 + 2], slot = flags >>> 16;
      if (!(flags & 2) || slot === 0xffff) continue;
      const mat = this.slotMats[slot];
      if (!mat || mat.destroyed) continue;
      const em = EMISSIVE_FIELD.pack(mat.spec || {}, mat), l = lumOf(em);
      if (!(l > 0)) continue;
      const e = byIndex.get(bi), id = ws + ':' + bi;
      if (!e || e.triBase === undefined || seen.has(id)) continue;
      seen.add(id);
      ranges.push([ws, slot, e.triBase, e.triCount]); count += e.triCount; power += l;
    }
    const sampled = count > 0 && count <= MAX_EMITTERS;
    return { ranges, count: sampled ? count : 0, triangles: count, copies: ranges.length, sampled };
  },

  ptReset(pt, key) {
    pt.resets = (pt.resets || 0) + 1; pt.key = key; pt.samples = 0; pt.row = 0; pt.t0 = performance.now();
    pt.log = []; pt.prev = null; pt.clean = null; pt.noise = null; pt.denAt = -1; pt.checked = 0;
  },

  ptBuffers(pt, W, H) {
    const d = this.device, pix = W * H, tableVec = 2 + PT_SKY_N + PT_EMIT_VEC4 * pt.table.count, bytes = (pix * PT_PIXEL_VEC4 + tableVec) * 16;
    if (pt.accum && pt.W === W && pt.H === H && pt.accum.size >= bytes) return false;
    pt.accum?.destroy(); pt.gd?.destroy(); pt.xa?.destroy(); pt.xb?.destroy(); pt.den?.destroy();
    const S = GPUBufferUsage.STORAGE;
    pt.accum = d.createBuffer({ size: Math.ceil(bytes * (pt.accum ? 1.25 : 1) / 16) * 16, usage: S | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, label: 'path trace accumulation' });
    pt.gd = d.createBuffer({ size: pix * 32, usage: S, label: 'path trace denoise guides' });
    pt.xa = d.createBuffer({ size: pix * 32, usage: S, label: 'path trace denoise a' });
    pt.xb = d.createBuffer({ size: pix * 32, usage: S, label: 'path trace denoise b' });
    pt.den = d.createBuffer({ size: pix * 16, usage: S, label: 'path trace denoised' });
    pt.W = W; pt.H = H; pt.bgs = null; pt.dbg = null;
    return true;
  },

  ptTable(enc, pt, f) {
    const r = this.r, d = this.device, P = this.ptPipes(), T = pt.table.count, base = pt.W * pt.H * PT_PIXEL_VEC4;
    if (T) {
      const words = new Uint32Array(T * PT_EMIT_VEC4 * 4);
      let k = 0;
      for (const [ws, slot, first, n] of pt.table.ranges) for (let t = first; t < first + n; t++, k++) { const o = k * 16; words[o + 3] = ws; words[o + 11] = slot; words[o + 15] = t; }
      d.queue.writeBuffer(pt.accum, (base + 2 + PT_SKY_N) * 16, words);
    }
    const sky = r.sky, lod = Math.max(0, Math.log2((sky.texture.width || 256) / PT_SKY_X) + 1);
    d.queue.writeBuffer(P.tparams, 0, new Uint32Array([T, base, Math.round(lod), 0]));
    const B = (b, buffer) => ({ binding: b, resource: { buffer } });
    const b0 = d.createBindGroup({ layout: P.t0, entries: [B(0, r.frameMain), { binding: 3, resource: sky.texture.createView() }, { binding: 4, resource: sky.irradiance.createView() }, { binding: 5, resource: r.samplerSky }, B(6, r.instanceBuffer)] });
    const b1 = d.createBindGroup({ layout: P.t1, entries: [B(0, P.tparams), B(1, this.tris.buf), B(2, this.matBuf), B(3, pt.accum)] });
    const p = enc.beginComputePass({ label: 'path trace light table' });
    p.setBindGroup(0, b0); p.setBindGroup(1, b1);
    p.setPipeline(P.skyCells); p.dispatchWorkgroups(Math.ceil(PT_SKY_N / 64));
    if (T) { p.setPipeline(P.emitters); p.dispatchWorkgroups(Math.ceil(T / 64)); }
    p.setPipeline(P.scan); p.dispatchWorkgroups(2);
    p.end();
    pt.tableBuilt = pt.tableKey;
  },

  ptDenoise(enc, pt) {
    const d = this.device, P = this.ptPipes(), W = pt.W, H = pt.H;
    if (!pt.dbg) {
      const B = (b, buffer, size) => ({ binding: b, resource: { buffer, ...(size ? { size } : {}) } });
      const mk = (xin, xout) => d.createBindGroup({ layout: P.dl, entries: [B(0, P.dparams, 32), B(1, pt.accum), B(2, pt.gd), B(3, xin), B(4, xout), B(5, pt.den)] });
      pt.dbg = { a: mk(pt.xb, pt.xa), b: mk(pt.xa, pt.xb) };
    }
    const STEPS = DENOISE_STEPS, strength = typeof pt.denoise === 'number' ? pt.denoise : 1, steps = [0, ...STEPS, 0];
    const data = new ArrayBuffer(256 * steps.length), u = new Uint32Array(data), fl = new Float32Array(data);
    steps.forEach((s, i) => { const o = i * 64; u.set([W, H, s, i], o); fl.set([Math.max(1, pt.samples), 4 * strength, 4 * strength * INDIRECT_STRENGTH], o + 4); });
    d.queue.writeBuffer(P.dparams, 0, data);
    const gx = Math.ceil(W / 8), gy = Math.ceil(H / 8);
    const p = enc.beginComputePass({ label: 'path trace denoise', timestampWrites: this.r.tsw('pathDenoise') });
    p.setPipeline(P.prep); p.setBindGroup(0, pt.dbg.a, [0]); p.dispatchWorkgroups(gx, gy);
    p.setPipeline(P.atrous);
    STEPS.forEach((_, i) => { p.setBindGroup(0, i % 2 === 0 ? pt.dbg.b : pt.dbg.a, [(i + 1) * 256]); p.dispatchWorkgroups(gx, gy); });
    p.setPipeline(P.finish); p.setBindGroup(0, STEPS.length % 2 === 1 ? pt.dbg.a : pt.dbg.b, [(steps.length - 1) * 256]); p.dispatchWorkgroups(gx, gy);
    p.end();
  },

  pathTrace(enc, f, image, imageSize) {
    const r = this.r, P = this.ptPipes(), d = this.device;
    const pt = this.ptState();
    this.allMaterials = true;
    pt.bands = pt.bands || 16; pt.perFrame = pt.perFrame || 2; pt.row = pt.row || 0;
    if (pt.capturing) return;
    if (!this.update(enc, f) || !this.allMaterialsReady()) { pt.samples = 0; pt.key = ''; return; }
    const W = r.w, H = r.h;
    const inv = m4.invert(r.screen.viewProjNJ || f.viewProj);
    const key = [...inv].map((v) => v.toFixed(5)).join(',') + '|' + f.sunDir.map((v) => v.toFixed(5)).join(',') + '|' + this.blasVersion + '|' + this.slotVersion + '|' + this.n + '|' + (this.matsVersion ?? 0) + '|' + pt.bounces + '|' + r.lightCount + '|' + (f.env.time ?? '')
      + '|' + pt.clamp + '|' + !!pt.emissive + '|' + !!pt.sky + '|' + W + 'x' + H;
    if (pt.wantCapture) { pt.wantCapture = false; pt.capFor = key; pt.key = ''; }
    if (key !== pt.key) this.ptReset(pt, key);
    const tableKey = this.blasVersion + '|' + this.slotVersion + '|' + this.n + '|' + (this.matsVersion ?? 0) + '|' + !!pt.emissive + '|' + f.sunDir.map((v) => v.toFixed(5)).join(',') + '|' + (f.env.time ?? '') + '|' + r.sky.updates;
    if (pt.tableKey !== tableKey) { pt.table = pt.emissive ? this.ptEmitters() : { ranges: [], count: 0, triangles: 0, copies: 0, sampled: false }; pt.tableBuilt = null; pt.tableKey = tableKey; }
    if (this.ptBuffers(pt, W, H)) pt.tableBuilt = null;
    if (pt.tableBuilt !== tableKey) this.ptTable(enc, pt, f);
    const half = (r.shadowFilter().softness) * Math.PI / 360;
    const capOn = !!(pt.cap && pt.capFor === pt.key && pt.capW === W && pt.capH === H);
    const rows = Math.ceil(H / pt.bands / 8) * 8, jobs = [];
    const data = new Float32Array(64 * 64), u = new Uint32Array(data.buffer);
    const flags = (pt.emissive && pt.table.sampled ? PT_FLAGS.emissive : 0) | (pt.sky ? PT_FLAGS.sky : 0);
    const clampL = pt.clamp > 0 ? pt.clamp / (r.preExposure || 1) : 0;
    let row = pt.row, samples = pt.samples;
    const reached = !!pt.target && samples >= pt.target && row === 0;
    for (let k = 0; k < (reached ? 0 : Math.min(64, pt.perFrame || 1)); k++) {
      const n = Math.min(H - row, rows), o = k * 64;
      data.set(inv, o);
      u.set([this.n, samples + 1, pt.bounces, samples], o + 16);
      data.set([W, H, 1e-4, samples], o + 20);
      data.set([...f.sunDir, Math.cos(half)], o + 24);
      data.set([clampL, row, n, capOn ? 1 : 0], o + 28);
      u.set([pt.table.count, W * H * PT_PIXEL_VEC4, flags, 0], o + 32);
      jobs.push(n);
      row += n; if (row >= H) { row = 0; samples++; }
      if ((pt.target && samples >= pt.target) || (row === 0 && samples >= 16 && (samples & (samples - 1)) === 0)) break;
    }
    if (jobs.length) d.queue.writeBuffer(P.params, 0, data, 0, jobs.length * 64);
    const sky = r.sky;
    const capView = pt.capView || this.ptBlankCapture();
    if (!pt.bgs || pt.bgCap !== capView || pt.bgVersion !== this.bindVersion || pt.light !== r.lightBuffer || pt.skyTex !== sky.texture || pt.irr !== sky.irradiance) {
      const B = (b, buffer) => ({ binding: b, resource: { buffer } });
      pt.bgs = {
        g0: d.createBindGroup({ layout: P.g0, entries: [B(0, r.frameMain), { binding: 3, resource: sky.texture.createView() }, { binding: 4, resource: sky.irradiance.createView() }, { binding: 5, resource: r.samplerSky }, B(7, r.lightBuffer)] }),
        g1: d.createBindGroup({ layout: P.g1, entries: [{ binding: 0, resource: { buffer: P.params, size: PARAM_BYTES } }, ...this.coreBindings(), B(9, pt.accum), { binding: 10, resource: this.atlas.surfView }, { binding: 11, resource: capView }] }),
        c: d.createBindGroup({ layout: P.cl, entries: [B(0, P.cparams), B(1, pt.accum), B(2, pt.den)] }),
      };
      pt.bgCap = capView; pt.bgVersion = this.bindVersion; pt.light = r.lightBuffer; pt.skyTex = sky.texture; pt.irr = sky.irradiance;
    }
    if (jobs.length) {
      const p = enc.beginComputePass({ label: 'path trace', timestampWrites: r.tsw('pathTrace') });
      p.setPipeline(P.trace); p.setBindGroup(0, pt.bgs.g0);
      jobs.forEach((n, k) => { p.setBindGroup(1, pt.bgs.g1, [k * 256]); p.dispatchWorkgroups(Math.ceil(W / 8), Math.ceil(n / 8)); });
      p.end();
    }
    pt.row = row; pt.samples = samples;
    const at = pt.samples * 65536 + pt.row;
    if (pt.denoise && !pt.busy && pt.samples > 0 && pt.denAt !== at) { this.ptDenoise(enc, pt); pt.denAt = at; }
    const useDen = !!pt.denoise && pt.denAt >= 0 && !(pt.busy && pt.denAt !== at);
    pt.shown = useDen ? 'denoised' : 'raw';
    const split = this.split ?? 0, [tw, th] = imageSize;
    d.queue.writeBuffer(P.cparams, 0, new Float32Array([W, H, split > 0 ? tw * split : -10, pt.samples, tw, th, r.preExposure || 1, pt.row, useDen ? 1 : 0, 0, 0, 0]));
    const pass = enc.beginRenderPass({ label: 'path trace composite', colorAttachments: [{ view: image, loadOp: 'load', storeOp: 'store' }] });
    pass.setPipeline(P.composite); pass.setBindGroup(0, pt.bgs.c); pass.draw(3); pass.end();
    if (pt.row === 0 && pt.samples >= 16 && (pt.samples & (pt.samples - 1)) === 0 && !pt.reading && pt.checked !== pt.samples) { pt.checked = pt.samples; this.ptCheck(pt.samples); }
  },

  ptBlankCapture() {
    if (!this.ptBlank) this.ptBlank = this.device.createTexture({ size: [1, 1, 4], format: HDR, usage: GPUTextureUsage.TEXTURE_BINDING, label: 'path trace no capture' }).createView({ dimension: '2d-array' });
    return this.ptBlank;
  },

  capturePrimary(render) {
    const r = this.r, pt = this.ptState(), d = this.device, P = this.ptPipes();
    pt.capturing = true;
    const was = r.debug;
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

  ptCheck(n) {
    const pt = this.pt, d = this.device, px = pt.W * pt.H, bytes = px * PT_PIXEL_VEC4 * 16, key = pt.key;
    pt.reading = true;
    const rb = d.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    pt.checking = new Promise((done) => (this.r.afterSubmit || (this.r.afterSubmit = [])).push(async () => {
      try {
        const enc = d.createCommandEncoder(); enc.copyBufferToBuffer(pt.accum, 0, rb, 0, bytes); d.queue.submit([enc.finish()]);
        const ms = performance.now() - pt.t0;
        await rb.mapAsync(GPUMapMode.READ);
        const a = new Float32Array(rb.getMappedRange()), avg = new Float32Array(px * 3), se = new Float32Array(px).fill(-1);
        let sumL = 0, hits = 0;
        for (let i = 0; i < px; i++) {
          const o = i * PT_PIXEL_VEC4 * 4, w = a[o + 3];
          if (!(w > 0)) continue;
          const ld = (0.2126 * a[o] + 0.7152 * a[o + 1] + 0.0722 * a[o + 2]) / w, li = (0.2126 * a[o + 4] + 0.7152 * a[o + 5] + 0.0722 * a[o + 6]) / w;
          const r0 = (a[o] + a[o + 4]) / w, g0 = (a[o + 1] + a[o + 5]) / w, b0 = (a[o + 2] + a[o + 6]) / w, l = ld + li;
          avg[i * 3] = r0; avg[i * 3 + 1] = g0; avg[i * 3 + 2] = b0;
          sumL += l; hits++;
          se[i] = w > 1 ? Math.sqrt((Math.max(a[o + 7] / w - ld * ld, 0) + Math.max(a[o + 11] / w - li * li, 0)) / (w - 1)) : Infinity;
        }
        rb.unmap();
        if (pt.key !== key) return;
        let delta = null;
        if (pt.prev && pt.prev.length === avg.length) {
          let diff = 0, sum = 0;
          for (let i = 0; i < avg.length; i++) { diff += Math.abs(avg[i] - pt.prev[i]); sum += avg[i]; }
          delta = sum > 0 ? diff / sum : 0;
        }
        pt.prev = avg;
        const meanL = hits ? sumL / hits : 0, floor = 0.1 * meanL + 1e-12, rel = [];
        for (let i = 0; i < px; i += 3) { if (se[i] < 0) continue; const l = 0.2126 * avg[i * 3] + 0.7152 * avg[i * 3 + 1] + 0.0722 * avg[i * 3 + 2]; rel.push(se[i] / (l + floor)); }
        rel.sort((x, y) => x - y);
        const q = (t) => (rel.length ? +(Math.min(rel[Math.min(rel.length - 1, Math.floor(t * rel.length))], 10) * 100).toFixed(2) : null);
        pt.noise = { median: q(0.5), p95: q(0.95), p99: q(0.99), meanExposed: +(meanL * (this.r.preExposure || 1)).toFixed(4) };
        pt.log.push({ samples: n, ms: Math.round(ms), change: delta === null ? null : +(delta * 100).toFixed(2), noise: pt.noise.median, noiseP95: pt.noise.p95 });
        if (delta !== null && delta * 100 < (pt.cleanBelow || 4) && !pt.clean) pt.clean = { samples: n, ms: Math.round(ms) };
      } catch (err) { console.error('path trace check', err); }
      finally { rb.destroy(); pt.reading = false; done(); }
    }));
    return pt.checking;
  },

  pathInfo() {
    const pt = this.pt; if (!pt) return null;
    return { samples: pt.samples, primary: pt.capFor && pt.capFor === pt.key ? 'raster materials' : 'atlas materials', resets: pt.resets || 0, bounces: pt.bounces, bands: pt.bands, size: [pt.W, pt.H], elapsedMs: pt.t0 ? Math.round(performance.now() - pt.t0) : 0, msPerSample: pt.samples ? Math.round((performance.now() - pt.t0) / pt.samples) : 0, perFrame: pt.perFrame,
      image: pt.shown || 'raw', denoise: pt.denoise, denoiseMs: pt.denoiseMs ?? null, clamp: pt.clamp, sampling: { emissive: pt.emissive ? (pt.table?.sampled ? { triangles: pt.table.triangles, copies: pt.table.copies } : pt.table?.triangles ? `off: ${pt.table.triangles} emissive triangles, over ${MAX_EMITTERS}` : 'none in view') : false, sky: !!pt.sky },
      noise: pt.noise, clean: pt.clean, convergence: pt.log.slice() };
  },
};
