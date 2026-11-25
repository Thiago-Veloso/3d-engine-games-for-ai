import { GI_TRACE_WGSL, GI_BLEND_WGSL } from './shaders/irradiance.js';
import { GI_IRR, GI_DIST } from './shaders/common.js';
import { GI_FIXED_RAYS, GI_MAX_RAYS } from './irradiance.js';

const SU = () => GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;

function rotation(seed) {
  let s = (seed * 2654435761) >>> 0;
  const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const u1 = rnd(), u2 = rnd() * 2 * Math.PI, u3 = rnd() * 2 * Math.PI, a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
  const x = a * Math.sin(u2), y = a * Math.cos(u2), z = b * Math.sin(u3), w = b * Math.cos(u3);
  return [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), 0, 2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), 0,
    2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y), 0, 0, 0, 0, 1];
}

export const rtIrradiance = {
  giPipes() {
    if (this.gip) return this.gip;
    const d = this.device, C = GPUShaderStage.COMPUTE;
    const st = (b, type = 'read-only-storage') => ({ binding: b, visibility: C, buffer: { type } });
    const tex = (b, viewDimension = '2d') => ({ binding: b, visibility: C, texture: { sampleType: 'float', viewDimension } });
    const uni = (b) => ({ binding: b, visibility: C, buffer: { type: 'uniform' } });
    const f0 = d.createBindGroupLayout({ label: 'gi trace frame', entries: [uni(0), tex(3), tex(4), { binding: 5, visibility: C, sampler: { type: 'filtering' } }, st(7), st(8), tex(27)] });
    const t1 = d.createBindGroupLayout({ label: 'gi trace scene', entries: [uni(0), st(1), st(2), st(3), st(4), st(5), st(6), tex(7, '2d-array'), { binding: 8, visibility: C, sampler: { type: 'filtering' } },
      st(9), st(10, 'storage'), tex(11, '2d-array')] });
    const b0 = d.createBindGroupLayout({ label: 'gi blend frame', entries: [st(8)] });
    const b1 = d.createBindGroupLayout({ label: 'gi blend', entries: [uni(0), st(9), st(10), st(12, 'storage'), st(13, 'storage'), st(14, 'storage'),
      { binding: 15, visibility: C, storageTexture: { access: 'write-only', format: 'rgba16float' } }] });
    const r = this.r, blendMod = r.compile(GI_BLEND_WGSL, 'gi blend');
    this.gip = {
      f0, t1, b0, b1,
      trace: d.createComputePipeline({ label: 'gi trace', layout: d.createPipelineLayout({ bindGroupLayouts: [f0, t1] }), compute: { module: r.compile(GI_TRACE_WGSL, 'gi trace'), entryPoint: 'trace' } }),
      blend: d.createComputePipeline({ label: 'gi blend', layout: d.createPipelineLayout({ bindGroupLayouts: [b0, b1] }), compute: { module: blendMod, entryPoint: 'blend' } }),
      reset: d.createComputePipeline({ label: 'gi reset', layout: d.createPipelineLayout({ bindGroupLayouts: [b0, b1] }), compute: { module: blendMod, entryPoint: 'reset' } }),
      params: d.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'gi params' }),
    };
    return this.gip;
  },

  giBuffers(layout, slots) {
    const G = this.giState || (this.giState = {}), d = this.device;
    if (G.layoutId !== layout.id) {
      for (const b of [G.probes, G.irr, G.dist]) b?.destroy();
      const n = Math.max(1, layout.total);
      G.probes = d.createBuffer({ size: n * 32, usage: SU(), label: 'gi probes' });
      G.irr = d.createBuffer({ size: n * GI_IRR * GI_IRR * 16, usage: SU(), label: 'gi irradiance history' });
      G.dist = d.createBuffer({ size: n * GI_DIST * GI_DIST * 8, usage: SU(), label: 'gi distance history' });
      G.layoutId = layout.id; G.bgs = null; G.n = n;
      G.states = null;
    }
    if (!G.rays || G.slots < slots) {
      G.rays?.destroy(); G.sched?.destroy();
      G.slots = Math.max(slots, 64);
      G.rays = d.createBuffer({ size: G.slots * GI_MAX_RAYS * 16, usage: SU(), label: 'gi rays' });
      G.sched = d.createBuffer({ size: G.slots * 4, usage: SU(), label: 'gi schedule' });
      G.bgs = null;
    }
    return G;
  },

  giBindGroups(G, atlas) {
    const r = this.r, sky = r.sky;
    const key = [this.bindVersion, r.frameMain, sky.texture, sky.irradiance, r.lightBuffer, r.volumeBuffer, r.giView, atlas, G.rays, G.probes];
    if (G.bgs && G.bgKey.every((v, i) => v === key[i])) return G.bgs;
    const d = this.device, P = this.giPipes(), B = (b, buffer) => ({ binding: b, resource: { buffer } });
    G.bgs = {
      f0: d.createBindGroup({ layout: P.f0, entries: [B(0, r.frameMain), { binding: 3, resource: sky.texture.createView() }, { binding: 4, resource: sky.irradiance.createView() }, { binding: 5, resource: r.samplerSky },
        B(7, r.lightBuffer), B(8, r.volumeBuffer), { binding: 27, resource: r.giView }] }),
      t1: d.createBindGroup({ layout: P.t1, entries: [B(0, P.params), ...this.coreBindings(), B(9, G.sched), B(10, G.rays), { binding: 11, resource: this.atlas.surfView }] }),
      b0: d.createBindGroup({ layout: P.b0, entries: [B(8, r.volumeBuffer)] }),
      b1: d.createBindGroup({ layout: P.b1, entries: [B(0, P.params), B(9, G.sched), B(10, G.rays), B(12, G.probes), B(13, G.irr), B(14, G.dist), { binding: 15, resource: atlas }] }),
    };
    G.bgKey = key;
    return G.bgs;
  },

  giUpdate(enc, f, { layout, atlas, sched, scheds, settings: S, epoch, frame }) {
    const r = this.r, P = this.giPipes(), list = (scheds || [sched]).filter((x) => x && x.length);
    if (!list.length || !this.atlas) return false;
    const slots = Math.max(...list.map((x) => x.length));
    const G = this.giBuffers(layout, slots), bg = this.giBindGroups(G, atlas), d = this.device;
    const fixed = S.relocate || S.classify ? GI_FIXED_RAYS : 0, rays = S.rays;
    const params = (k, n) => {
      const data = new Float32Array(36), u = new Uint32Array(data.buffer);
      data.set(rotation(frame * 131 + k + 1), 0);
      u.set([this.n, n, rays, fixed], 16);
      data.set([S.distance, S.sharpness, 1e-4, frame * 131 + k], 20);
      data.set([S.hysteresis, S.relocate ? 1 : 0, S.classify ? 1 : 0, S.lights], 24);
      data.set([epoch, -Math.round(S.settle * 0.5), S.change, 0.2], 28);
      data.set([S.bounce, S.bounce, 0, 0], 32);
      return data;
    };
    const many = list.length > 1;
    if (many) {
      const need = list.length * 256, schedBytes = list.length * slots * 4;
      if (!G.stage || G.stage.size < need) { G.stage?.destroy(); G.stage = d.createBuffer({ size: need, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, label: 'gi params stage' }); }
      if (!G.stageSched || G.stageSched.size < schedBytes) { G.stageSched?.destroy(); G.stageSched = d.createBuffer({ size: schedBytes, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST, label: 'gi schedule stage' }); }
      list.forEach((x, k) => { d.queue.writeBuffer(G.stage, k * 256, params(k, x.length)); d.queue.writeBuffer(G.stageSched, k * slots * 4, x); });
    } else { d.queue.writeBuffer(P.params, 0, params(0, list[0].length)); d.queue.writeBuffer(G.sched, 0, list[0]); }
    list.forEach((x, k) => {
      const n = x.length, last = k === list.length - 1;
      if (many) { enc.copyBufferToBuffer(G.stage, k * 256, P.params, 0, 144); enc.copyBufferToBuffer(G.stageSched, k * slots * 4, G.sched, 0, n * 4); }
      let p;
      if (x.some((v) => v > 0x7fffffff)) { p = enc.beginComputePass({ label: 'gi reset' }); p.setPipeline(P.reset); p.setBindGroup(0, bg.b0); p.setBindGroup(1, bg.b1); p.dispatchWorkgroups(Math.ceil(n / 64)); p.end(); }
      p = enc.beginComputePass({ label: 'gi trace', timestampWrites: last ? r.tsw('giTrace') : undefined });
      p.setPipeline(P.trace); p.setBindGroup(0, bg.f0); p.setBindGroup(1, bg.t1); p.dispatchWorkgroups(Math.ceil((rays + fixed) / 64), n); p.end();
      p = enc.beginComputePass({ label: 'gi blend', timestampWrites: last ? r.tsw('giBlend') : undefined });
      p.setPipeline(P.blend); p.setBindGroup(0, bg.b0); p.setBindGroup(1, bg.b1); p.dispatchWorkgroups(n); p.end();
    });
    G.frames = (G.frames || 0) + 1; G.lastSlots = list.reduce((a, x) => a + x.length, 0); G.lastRays = G.lastSlots * (rays + fixed);
    if (!G.reading && (!G.statesAt || performance.now() - G.statesAt > 1000)) this.giReadStates(G);
    return true;
  },

  giReadStates(G) {
    G.reading = true;
    const d = this.device, bytes = G.n * 32, id = G.layoutId;
    (this.r.afterSubmit || (this.r.afterSubmit = [])).push(async () => {
      const rb = d.createBuffer({ size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      try {
        const enc = d.createCommandEncoder(); enc.copyBufferToBuffer(G.probes, 0, rb, 0, bytes); d.queue.submit([enc.finish()]);
        await rb.mapAsync(GPUMapMode.READ);
        if (G.layoutId === id) G.states = new Float32Array(rb.getMappedRange().slice(0));
        rb.unmap();
      } catch (err) { console.error('gi probe states', err); }
      finally { rb.destroy(); G.reading = false; G.statesAt = performance.now(); }
    });
  },

  giProbeStates(vol) {
    const s = this.giState?.states;
    if (!s || vol.first === undefined) return null;
    let inside = 0, moved = 0, maxMove = 0, updated = 0;
    const sp = Math.min(...vol.spacing);
    for (let i = vol.first; i < vol.first + vol.total; i++) {
      const o = i * 8, m = Math.hypot(s[o], s[o + 1], s[o + 2]);
      if (s[o + 3] > 0.5) inside++;
      if (m > sp * 0.01) moved++;
      if (s[o + 4] > 0) updated++;
      maxMove = Math.max(maxMove, m);
    }
    return { active: vol.total - inside, inside, relocated: moved, maxOffset: +maxMove.toFixed(3), updatedOnGPU: updated };
  },
};
