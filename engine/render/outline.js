import { shadowWGSL } from './shaders/mesh.js';
import { drawLayout, slotInput } from './layouts.js';
import { splitLayout } from './pipelines.js';
import { DEPTH } from './resources.js';

const MASK = `
struct OutlineDraw { channel: vec4f, vis: vec4f };
@group(2) @binding(0) var<uniform> od: OutlineDraw;
struct MaskOut { @location(0) cov: vec4f, @location(1) vis: vec4f };
@fragment fn fsMask(in: VOut) -> MaskOut { var o: MaskOut; o.cov = od.channel; o.vis = od.channel * od.vis.x; return o; }
@fragment fn fsMaskCut(in: VOut) -> MaskOut {
  if (textureSample(albedoTex, matSampler, in.uv, 0).a < mat.color.a) { discard; }
  var o: MaskOut; o.cov = od.channel; o.vis = od.channel * od.vis.x; return o;
}`;

const FULL = `@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const SPREAD = FULL + `
@group(0) @binding(0) var cov: texture_2d<f32>;
@group(0) @binding(1) var vis: texture_2d<f32>;
@group(0) @binding(2) var<uniform> P: vec4f;
struct HOut { @location(0) d: vec4f, @location(1) v: vec4f };
@fragment fn fsH(@builtin(position) pos: vec4f) -> HOut {
  let y = i32(pos.y); let x0 = i32(pos.x); let R = i32(P.x); let W = i32(P.y);
  var best = vec4f(1e4); var bv = vec4f(0.0);
  for (var dx = -R; dx <= R; dx++) {
    let x = x0 + dx;
    if (x < 0 || x >= W) { continue; }
    var c = textureLoad(cov, vec2i(x, y), 0); var v = textureLoad(vis, vec2i(x, y), 0);
    let a = f32(abs(dx));
    for (var k = 0; k < 4; k++) { if (c[k] > 0.5 && a < best[k]) { best[k] = a; bv[k] = clamp(v[k] / max(c[k], 1e-3), 0.0, 1.0); } }
  }
  var o: HOut; o.d = best; o.v = bv; return o;
}`;

const RING = FULL + `
@group(0) @binding(0) var hd: texture_2d<f32>;
@group(0) @binding(1) var hv: texture_2d<f32>;
@group(0) @binding(2) var cov: texture_2d<f32>;
@group(0) @binding(3) var vis: texture_2d<f32>;
struct VP { colors: array<vec4f, 4>, width: vec4f, hidden: vec4f, fill: vec4f, misc: vec4f };
@group(0) @binding(4) var<uniform> S: VP;
@fragment fn fsV(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let x = i32(pos.x); let y0 = i32(pos.y); let R = i32(S.misc.x); let H = i32(S.misc.y);
  var best = vec4f(1e8); var bv = vec4f(0.0);
  for (var dy = -R; dy <= R; dy++) {
    let y = y0 + dy;
    if (y < 0 || y >= H) { continue; }
    var d = textureLoad(hd, vec2i(x, y), 0); var v = textureLoad(hv, vec2i(x, y), 0);
    let fy = f32(dy * dy);
    for (var k = 0; k < 4; k++) { let e = d[k] * d[k] + fy; if (e < best[k]) { best[k] = e; bv[k] = v[k]; } }
  }
  var c = textureLoad(cov, vec2i(x, y0), 0); var vh = textureLoad(vis, vec2i(x, y0), 0);
  var out = vec4f(0.0);
  for (var k = 0; k < 4; k++) {
    let col = S.colors[k];
    if (col.a <= 0.0) { continue; }
    let dist = sqrt(best[k]);
    let ring = clamp(S.width[k] + 0.5 - dist, 0.0, 1.0) * (1.0 - clamp(c[k], 0.0, 1.0)) * mix(S.hidden[k], 1.0, bv[k]);
    let here = clamp(vh[k] / max(c[k], 1e-3), 0.0, 1.0);
    let fill = S.fill[k] * clamp(c[k], 0.0, 1.0) * mix(S.hidden[k], 1.0, here);
    let a = clamp(ring + fill, 0.0, 1.0) * col.a;
    out = vec4f(col.rgb * a, a) + out * (1.0 - a);
  }
  return out;
}`;

const BLIT = `
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); var o: VOut; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o;
}
@group(0) @binding(0) var img: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var<uniform> B: vec4f;
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  var c = textureSample(img, smp, in.uv);
  if (B.x > 0.5) { let rgb = c.rgb / max(c.a, 1e-4); c = vec4f(pow(rgb, vec3f(2.2)) * c.a, c.a); }
  return c;
}`;

const PREMUL = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } };
const MAX = { color: { srcFactor: 'one', dstFactor: 'one', operation: 'max' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'max' } };

function colorOf(c) {
  if (Array.isArray(c)) return [c[0], c[1], c[2], c[3] ?? 1];
  const h = String(c || '#ffcc33').replace('#', ''), full = h.length <= 4 ? h.split('').map((x) => x + x).join('') : h;
  return [0, 2, 4, 6].map((i) => (i < full.length ? parseInt(full.slice(i, i + 2), 16) / 255 : 1));
}

export class OutlineGroup {
  constructor(outliner, opts = {}) {
    this.outliner = outliner; this.targets = new Map(); this.enabled = true;
    this.set(opts);
  }
  set({ color, width, hidden, fill, enabled, entities } = {}) {
    if (color !== undefined) this.color = color; else if (this.color === undefined) this.color = '#ffcc33';
    if (width !== undefined) this.width = width; else if (this.width === undefined) this.width = 2;
    if (hidden !== undefined) this.hidden = hidden; else if (this.hidden === undefined) this.hidden = 0;
    if (fill !== undefined) this.fill = fill; else if (this.fill === undefined) this.fill = 0;
    if (enabled !== undefined) this.enabled = !!enabled;
    if (entities !== undefined) { this.targets.clear(); this.add(...[].concat(entities)); }
    return this;
  }
  key(t) { return Array.isArray(t) ? t[0] + ':' + t[1] : String(t); }
  add(...list) { for (const t of list) this.targets.set(this.key(t), Array.isArray(t) ? [t[0], t[1]] : [t, null]); return this; }
  remove(...list) { for (const t of list) this.targets.delete(this.key(t)); return this; }
  has(t) { return this.targets.has(this.key(t)); }
  clear() { this.targets.clear(); return this; }
  get entities() { return [...this.targets.values()].map(([e, c]) => (c === null ? e : [e, c])); }
  dispose() { this.outliner.drop(this); }
}

export class Outliner {
  constructor(renderer) {
    this.r = renderer; this.groups = []; this.drawn = { groups: 0, items: 0 };
  }
  group(opts) { const g = new OutlineGroup(this, opts); this.groups.push(g); this.r.keepDepth = true; return g; }
  drop(g) { const i = this.groups.indexOf(g); if (i >= 0) this.groups.splice(i, 1); if (!this.groups.length) this.r.keepDepth = false; }

  itemsOf(g, world) {
    const r = this.r, out = [], dyn = this.dynIndex;
    for (const [id, copy] of g.targets.values()) {
      if (!world.alive.has(id)) { g.targets.delete(g.key(copy === null ? id : [id, copy])); continue; }
      const m = world.get(id, 'model'), t = world.get(id, 'transform');
      if (m && t) {
        if (m.static === false) { for (const k of dyn.get(r.dyn?.recs.get(t)) || []) out.push(r.dynamicGroups[k]); }
        else this.staticItems(t, out);
        continue;
      }
      const inst = world.get(id, 'instances');
      if (!inst) continue;
      if (copy === null) inst.list.forEach((ct) => !ct.removed && this.staticItems(ct, out));
      else if (inst.list[copy] && !inst.list[copy].removed) this.staticItems(inst.list[copy], out);
    }
    return out;
  }
  staticItems(t, out) {
    for (const { slot, entry } of this.r.staticSlots?.get(t) || []) {
      if (entry.impPart) continue;
      out.push({ mesh: entry.mesh, material: entry.material, first: slot, count: 1, center: entry.center, radius: entry.radius, scale: entry.scale, skin: false });
    }
  }

  draw(canvas) {
    const r = this.r, f = r.lastFrame, world = r.world;
    this.drawn = { groups: 0, items: 0 };
    if (!f || !world || r.inView || r.outputHdr || r.debugRaw?.()) return;
    const live = this.groups.filter((g) => g.enabled && g.targets.size && colorOf(g.color)[3] > 0);
    if (!live.length) return;
    this.dynIndex = new Map();
    const D = r.dyn;
    if (D) for (let i = 0; i < (r.dynamicGroups?.length || 0); i++) { const rec = D.items[i]?.rec; if (!rec) continue; const l = this.dynIndex.get(rec); if (l) l.push(i); else this.dynIndex.set(rec, [i]); }
    const cssW = canvas?.clientWidth || r.ow || r.w, px = r.w / Math.max(1, cssW);
    const sets = [];
    for (let i = 0; i < live.length; i += 4) sets.push(live.slice(i, i + 4));
    const d = r.device, S = r.mainSamples();
    this.ensure(S);
    const vp = f.viewProj;
    r.gpu.write(this.view, new Float32Array([...vp, ...f.camPos, r.time, ...r.windVec(f.env), ...r.origin, 0]));
    if (!this.viewBG || this.viewBG.inst !== r.instanceBuffer || this.viewBG.pal !== r.paletteBuffer) {
      this.viewBG = d.createBindGroup({ layout: r.shadowLayout, entries: [{ binding: 0, resource: { buffer: this.view } }, { binding: 6, resource: { buffer: r.instanceBuffer } }, { binding: 9, resource: { buffer: r.paletteBuffer } }] });
      this.viewBG.inst = r.instanceBuffer; this.viewBG.pal = r.paletteBuffer;
    }
    const enc = d.createCommandEncoder({ label: 'outlines' }), stats = { draws: 0, triangles: 0, instances: 0 };
    let first = true;
    for (const set of sets) {
      const lists = set.map((g) => r.cull({ groups: [this.itemsOf(g, world)], pass: 'capture', planes: f.planes, camPos: f.camPos }));
      const total = lists.reduce((n, l) => n + l.length, 0);
      if (!total) continue;
      const R = Math.max(1, Math.ceil(Math.max(...set.map((g) => Math.max(0, g.width) * px)) + 1));
      const rect = this.rectOf(lists, vp, R);
      if (!rect) continue;
      const mask = enc.beginRenderPass({ label: 'outline mask', colorAttachments: this.maskTargets(), depthStencilAttachment: { view: r.mainDepthView || r.depthView, depthReadOnly: true } });
      mask.setBindGroup(0, this.viewBG);
      lists.forEach((list, c) => {
        if (!list.length) return;
        for (const visible of [false, true]) {
          mask.setBindGroup(2, this.drawBG[c * 2 + (visible ? 1 : 0)]);
          r.drawList(mask, list, (m, mesh) => this.maskPipeline(m, mesh.layout, S, visible), stats, 'outline', true);
        }
      });
      mask.end();
      const [x0, y0, x1, y1] = rect, hx0 = x0, hy0 = Math.max(0, y0 - R), hx1 = x1, hy1 = Math.min(r.h, y1 + R);
      r.gpu.write(this.spreadU, new Float32Array([R, r.w, r.h, 0]));
      const h = enc.beginRenderPass({ label: 'outline spread', colorAttachments: [{ view: this.hd.view, loadOp: 'clear', storeOp: 'store', clearValue: [1e4, 1e4, 1e4, 1e4] }, { view: this.hv.view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      h.setScissorRect(hx0, hy0, Math.max(1, hx1 - hx0), Math.max(1, hy1 - hy0));
      h.setPipeline(this.spreadPipe); h.setBindGroup(0, this.spreadBG); h.draw(3); h.end();
      const u = new Float32Array(32);
      set.forEach((g, k) => { const c = colorOf(g.color); u.set(c, k * 4); u[16 + k] = Math.max(0, g.width) * px; u[20 + k] = Math.max(0, Math.min(1, g.hidden)); u[24 + k] = Math.max(0, Math.min(1, g.fill)); });
      u[28] = R; u[29] = r.h;
      r.gpu.write(this.ringU, u);
      const v = enc.beginRenderPass({ label: 'outline ring', colorAttachments: [{ view: this.img.view, loadOp: first ? 'clear' : 'load', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      v.setScissorRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
      v.setPipeline(this.ringPipe); v.setBindGroup(0, this.ringBG); v.draw(3); v.end();
      first = false;
      this.drawn.groups += set.length; this.drawn.items += total;
    }
    if (first) { d.queue.submit([enc.finish()]); return; }
    const fmt = r.outputFormat || r.gpu.format, screen = r.outputView || r.gpu.context.getCurrentTexture().createView();
    r.gpu.write(this.blitU, new Float32Array([fmt.endsWith('-srgb') ? 1 : 0, 0, 0, 0]));
    const b = enc.beginRenderPass({ label: 'outline composite', colorAttachments: [{ view: screen, loadOp: 'load', storeOp: 'store' }] });
    if (r.outRect) b.setViewport(r.outRect[0], r.outRect[1], r.outRect[2], r.outRect[3], 0, 1);
    b.setPipeline(this.blitPipeline(fmt)); b.setBindGroup(0, this.blitBG); b.draw(3); b.end();
    d.queue.submit([enc.finish()]);
  }

  rectOf(lists, vp, R) {
    const r = this.r;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const list of lists) for (const it of list) {
      const g = it.group || it, c = g.center, rad = g.radius;
      for (let k = 0; k < 8; k++) {
        const p = [c[0] + (k & 1 ? rad : -rad), c[1] + (k & 2 ? rad : -rad), c[2] + (k & 4 ? rad : -rad)];
        const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
        if (w <= 1e-4) return [0, 0, r.w, r.h];
        const x = (vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12]) / w, y = (vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13]) / w;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
    const px0 = Math.floor((x0 * 0.5 + 0.5) * r.w) - R - 2, px1 = Math.ceil((x1 * 0.5 + 0.5) * r.w) + R + 2;
    const py0 = Math.floor((0.5 - y1 * 0.5) * r.h) - R - 2, py1 = Math.ceil((0.5 - y0 * 0.5) * r.h) + R + 2;
    const a = [Math.max(0, px0), Math.max(0, py0), Math.min(r.w, px1), Math.min(r.h, py1)];
    return a[2] > a[0] && a[3] > a[1] ? a : null;
  }

  ensure(S) {
    const r = this.r, d = r.device, U = GPUTextureUsage, key = r.w + 'x' + r.h + '|' + S;
    if (!this.drawLayout) {
      this.drawLayout = d.createBindGroupLayout({ label: 'outline draw', entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }] });
      this.maskPL = d.createPipelineLayout({ bindGroupLayouts: [r.shadowLayout, r.matLayout, this.drawLayout] });
      this.drawBG = [];
      for (let c = 0; c < 4; c++) for (const vis of [0, 1]) {
        const buf = r.gpu.uniform(32, 'outline draw'), ch = [0, 0, 0, 0]; ch[c] = 1;
        r.gpu.write(buf, new Float32Array([...ch, vis, 0, 0, 0]));
        this.drawBG.push(d.createBindGroup({ layout: this.drawLayout, entries: [{ binding: 0, resource: { buffer: buf } }] }));
      }
      this.view = r.gpu.uniform(112, 'outline view'); this.spreadU = r.gpu.uniform(16, 'outline spread'); this.ringU = r.gpu.uniform(128, 'outline ring'); this.blitU = r.gpu.uniform(16, 'outline composite');
      const sm = r.compile(SPREAD, 'outline spread'), rm = r.compile(RING, 'outline ring');
      this.spreadPipe = d.createRenderPipeline({ label: 'outline spread', layout: 'auto', vertex: { module: sm, entryPoint: 'vs' }, fragment: { module: sm, entryPoint: 'fsH', targets: [{ format: 'rgba16float' }, { format: 'rgba8unorm' }] } });
      this.ringPipe = d.createRenderPipeline({ label: 'outline ring', layout: 'auto', vertex: { module: rm, entryPoint: 'vs' }, fragment: { module: rm, entryPoint: 'fsV', targets: [{ format: 'rgba8unorm', blend: PREMUL }] } });
    }
    if (this.key === key) return;
    this.key = key;
    for (const t of [this.cov, this.vis, this.covMS, this.visMS, this.hd, this.hv, this.img]) t?.tex.destroy();
    const mk = (format, label, samples = 1, usage = U.RENDER_ATTACHMENT | U.TEXTURE_BINDING) => { const tex = d.createTexture({ size: [r.w, r.h], format, sampleCount: samples, usage, label }); return { tex, view: tex.createView() }; };
    this.cov = mk('rgba8unorm', 'outline coverage'); this.vis = mk('rgba8unorm', 'outline visible');
    this.covMS = S > 1 ? mk('rgba8unorm', 'outline coverage msaa', S, U.RENDER_ATTACHMENT) : null; this.visMS = S > 1 ? mk('rgba8unorm', 'outline visible msaa', S, U.RENDER_ATTACHMENT) : null;
    this.hd = mk('rgba16float', 'outline distance'); this.hv = mk('rgba8unorm', 'outline nearest'); this.img = mk('rgba8unorm', 'outline image');
    this.spreadBG = d.createBindGroup({ layout: this.spreadPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: this.cov.view }, { binding: 1, resource: this.vis.view }, { binding: 2, resource: { buffer: this.spreadU } }] });
    this.ringBG = d.createBindGroup({ layout: this.ringPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: this.hd.view }, { binding: 1, resource: this.hv.view }, { binding: 2, resource: this.cov.view }, { binding: 3, resource: this.vis.view }, { binding: 4, resource: { buffer: this.ringU } }] });
    this.blitBG = null;
  }
  maskTargets() {
    const t = (ms, one) => (ms ? { view: ms.view, resolveTarget: one.view, loadOp: 'clear', storeOp: 'discard', clearValue: [0, 0, 0, 0] } : { view: one.view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] });
    return [t(this.covMS, this.cov), t(this.visMS, this.vis)];
  }
  maskPipeline(mat, layout, S, visible) {
    const r = this.r, cut = !!mat.alpha, key = `outline|${layout}|${mat.shaderKey || ''}|${cut}|${S}|${visible}`;
    return r.pipe(key, () => {
      const L = splitLayout(layout), h = mat.shaderKey ? (mat.layered ? { ...(mat.spec.shader || {}), layers: mat.layered } : mat.spec.shader) : undefined;
      const mkey = `outline mod|${L.skin}|${mat.shaderKey || ''}`;
      let mod = r.pipelines.get(mkey);
      if (!mod) { mod = r.compile(slotInput(shadowWGSL(h, { skin: L.skin }) + MASK), 'outline mask' + (L.skin ? ' skin' : '')); r.pipelines.set(mkey, mod); }
      return { label: key, layout: this.maskPL,
        vertex: { module: mod, entryPoint: 'vs', buffers: drawLayout(L.attrs) },
        fragment: { module: mod, entryPoint: cut ? 'fsMaskCut' : 'fsMask', targets: [{ format: 'rgba8unorm', blend: MAX }, { format: 'rgba8unorm', blend: MAX }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: visible ? { format: DEPTH, depthWriteEnabled: false, depthCompare: 'greater-equal', depthBias: 4, depthBiasSlopeScale: 1.5, depthBiasClamp: 0 } : { format: DEPTH, depthWriteEnabled: false, depthCompare: 'always' },
        multisample: { count: S } };
    }, false);
  }
  blitPipeline(fmt) {
    const r = this.r, d = r.device;
    if (!this.blit || this.blit.fmt !== fmt) {
      const mod = r.compile(BLIT, 'outline composite');
      this.blit = { fmt, pipe: d.createRenderPipeline({ label: 'outline composite', layout: 'auto', vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: fmt, blend: PREMUL }] } }) };
      this.blitBG = null;
    }
    if (!this.blitBG) this.blitBG = d.createBindGroup({ layout: this.blit.pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: this.img.view }, { binding: 1, resource: r.gpu.sampler({ magFilter: 'linear', minFilter: 'linear' }) }, { binding: 2, resource: { buffer: this.blitU } }] });
    return this.blit.pipe;
  }
}
