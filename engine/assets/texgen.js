// GPU texture generation: runs the game's GPU recipes (tools/texture/wgsl.js) as fragment passes straight into the
// material's textures, and assembles texture sets (one layer per recipe) from GPU and JS recipes alike. JS recipes keep
// running in the worker pool (engine/assets/textures.js) with its IndexedDB cache and progressive previews; GPU recipes
// are made at full size in a few milliseconds each, so they skip both (reading a cached 1024 set back from IndexedDB
// takes longer than generating it).
//
// A set: albedo (rgba8unorm-srgb), normal (rgba8unorm), orm (rgba8unorm: ao, rough, metal, height), each a 2d array with
// one layer per recipe and a full mip chain. The bytes match what TexCanvas.bake() and mipChain() make on the CPU.
import { TEXGEN_WGSL, paramLayout, rngSeed, isGpuRecipe } from '../../tools/texture/wgsl.js';
import { checkKeys, reportError } from '../core/validate.js';
import { GPU_RECIPES } from '../../tools/texture/recipes.js';
import { TextureCompressor } from './texcompress.js';

const VS = /* wgsl */ `
struct V { @builtin(position) pos: vec4f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let x = f32((i << 1u) & 2u); let y = f32(i & 2u);
  var o: V; o.pos = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0); return o;
}`;

// recipe pass: Texel -> two float targets (color + alpha, height + rough + ao + metal); later passes read the previous one
const recipeWGSL = (layout, functions, code, first) => /* wgsl */ `${TEXGEN_WGSL}
${layout.struct}
@group(0) @binding(1) var<uniform> p: Params;
@group(0) @binding(2) var srcA: texture_2d<f32>;
@group(0) @binding(3) var srcB: texture_2d<f32>;
/** The previous pass's texel at integer pixel q (wraps around: textures tile). */
fn src(q: vec2i) -> Texel {
  let n = i32(tex.size); let w = vec2i(imod(q.x, n), imod(q.y, n));
  let a = textureLoad(srcA, w, 0); let b = textureLoad(srcB, w, 0);
  return Texel(a.rgb, b.x, b.y, b.z, b.w, a.a);
}
/** The previous pass's texel at uv, bilinear (wraps around). */
fn srcUV(uv: vec2f) -> Texel {
  let f = uv * tex.size - 0.5; let i = vec2i(floor(f)); let t = f - floor(f);
  let a = src(i); let b = src(i + vec2i(1, 0)); let c = src(i + vec2i(0, 1)); let d = src(i + vec2i(1, 1));
  let k = vec4f((1.0 - t.x) * (1.0 - t.y), t.x * (1.0 - t.y), (1.0 - t.x) * t.y, t.x * t.y);
  return Texel(a.color * k.x + b.color * k.y + c.color * k.z + d.color * k.w, a.height * k.x + b.height * k.y + c.height * k.z + d.height * k.w,
    a.rough * k.x + b.rough * k.y + c.rough * k.z + d.rough * k.w, a.ao * k.x + b.ao * k.y + c.ao * k.z + d.ao * k.w,
    a.metal * k.x + b.metal * k.y + c.metal * k.z + d.metal * k.w, a.alpha * k.x + b.alpha * k.y + c.alpha * k.z + d.alpha * k.w);
}
${functions || ''}
${VS}
struct O { @location(0) a: vec4f, @location(1) b: vec4f };
@fragment fn fs(in: V) -> O {
  let px = vec2i(i32(floor(in.pos.x)), imod(i32(floor(in.pos.y)) + tex.rowOffset, i32(tex.size))); // bands start at rowOffset
  let uv = (vec2f(px) + 0.5) / tex.size;
  var out = ${first ? 'texel()' : 'src(px)'};
  {
// --- recipe ---
${code}
  }
  return O(vec4f(out.color, out.alpha), vec4f(out.height, out.rough, out.ao, out.metal));
}`;

// bake: the float texel -> albedo (sRGB bytes), normal from height, orm with cavity AO and height; truncated to bytes like
// TexCanvas.bake() (Uint8Array stores), so CPU and GPU recipes give the same bytes
const BAKE_WGSL = /* wgsl */ `
struct Bake { size: f32, k: f32, ao: f32, radius: f32, row: f32 }; // row: the band's first row in the scratch targets (-1: whole set)
@group(0) @binding(0) var<uniform> bk: Bake;
@group(0) @binding(1) var A: texture_2d<f32>;
@group(0) @binding(2) var B: texture_2d<f32>;
fn imod(a: i32, n: i32) -> i32 { return ((a % n) + n) % n; }
// a texel of the scratch targets: wrapped on the whole set, or inside a band (made with its neighbour rows around it)
fn at(q: vec2i) -> vec2i { let n = i32(bk.size); if (bk.row < 0.0) { return vec2i(imod(q.x, n), imod(q.y, n)); } return vec2i(imod(q.x, n), q.y - i32(bk.row)); }
fn h(q: vec2i) -> f32 { return textureLoad(B, at(q), 0).x; }
fn srgb(x: f32) -> f32 { return select(1.055 * pow(x, 1.0 / 2.4) - 0.055, x * 12.92, x <= 0.0031308); }
fn byte(x: f32) -> f32 { return floor(clamp(x, 0.0, 1.0) * 255.0) / 255.0; }
${VS}
struct O { @location(0) albedo: vec4f, @location(1) normal: vec4f, @location(2) orm: vec4f };
@fragment fn fs(in: V) -> O {
  let q = vec2i(floor(in.pos.xy));
  let a = textureLoad(A, at(q), 0); let t = textureLoad(B, at(q), 0);
  let n0 = vec3f((h(q - vec2i(1, 0)) - h(q + vec2i(1, 0))) * bk.k, (h(q - vec2i(0, 1)) - h(q + vec2i(0, 1))) * bk.k, 1.0);
  let n = n0 / length(n0);
  var ao = t.z;
  if (bk.ao != 0.0) {
    let r = i32(bk.radius); var sum = 0.0;
    for (var dy = -1; dy <= 1; dy++) { for (var dx = -1; dx <= 1; dx++) { sum += h(q + vec2i(dx * r, dy * r)); } }
    ao *= clamp(1.0 - bk.ao * max(0.0, sum / 9.0 - t.x) * 4.0, 0.0, 1.0);
  }
  let c = clamp(a.rgb, vec3f(0.0), vec3f(1.0));
  var o: O;
  o.albedo = vec4f(byte(srgb(c.x)), byte(srgb(c.y)), byte(srgb(c.z)), byte(a.a));
  o.normal = vec4f(byte(n.x * 0.5 + 0.5), byte(n.y * 0.5 + 0.5), byte(n.z * 0.5 + 0.5), 1.0);
  o.orm = vec4f(byte(ao), byte(t.y), byte(t.w), byte(t.x));
  return o;
}`;

// mips: each level from the 2x2 bytes above it with mipChain()'s arithmetic and rounding (tools/texture/canvas.js), so a
// GPU-made set has the same bytes as a CPU-made one at every level; albedo averages in linear light and lets alpha grow
// 15% per level (cutouts keep their coverage at distance), normals are renormalized
const MIPS_WGSL = /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
fn lin(b: f32) -> f32 { let x = b / 255.0; return select(pow((x + 0.055) / 1.055, 2.4), x / 12.92, x <= 0.04045); }
fn srgb(x: f32) -> f32 { return select(1.055 * pow(x, 1.0 / 2.4) - 0.055, x * 12.92, x <= 0.0031308); }
fn quad(in: vec4f) -> mat4x4f {
  let q = vec2i(floor(in.xy)) * 2;
  return mat4x4f(round(textureLoad(src, q, 0) * 255.0), round(textureLoad(src, q + vec2i(1, 0), 0) * 255.0),
    round(textureLoad(src, q + vec2i(0, 1), 0) * 255.0), round(textureLoad(src, q + vec2i(1, 1), 0) * 255.0));
}
${VS}
@fragment fn albedo(in: V) -> @location(0) vec4f {
  let m = quad(in.pos); var o = vec4f(0.0);
  for (var c = 0; c < 3; c++) { o[c] = floor(srgb((lin(m[0][c]) + lin(m[1][c]) + lin(m[2][c]) + lin(m[3][c])) / 4.0) * 255.0 + 0.5); }
  o.w = floor(min(255.0, (m[0].w + m[1].w + m[2].w + m[3].w) / 4.0 * 1.15));
  return o / 255.0;
}
@fragment fn data(in: V) -> @location(0) vec4f { let m = quad(in.pos); return floor((m[0] + m[1] + m[2] + m[3]) / 4.0 + 0.5) / 255.0; }
@fragment fn normal(in: V) -> @location(0) vec4f {
  let m = quad(in.pos); let a = floor((m[0] + m[1] + m[2] + m[3]) / 4.0 + 0.5);
  let n = a.xyz / 127.5 - 1.0; var l = length(n); if (l == 0.0) { l = 1.0; }
  return vec4f(floor((n / l * 0.5 + 0.5) * 255.0), a.w) / 255.0;
}`;

const U = () => GPUTextureUsage;
export const mipCount = (size) => Math.floor(Math.log2(size)) + 1;
const BAND_ROWS = 512; // rows per band of a large single-pass set

export class TextureGen {
  /** renderer: the Renderer (device, compile, images for the mip passes); pool: the worker TexturePool (JS recipes). */
  constructor(renderer, pool) {
    this.r = renderer; this.device = renderer.device; this.pool = pool;
    this.modules = new Map();   // module URL -> Promise<module namespace>
    this.pipes = new Map();     // recipe key + pass -> Promise<GPURenderPipeline>
    this.shared = new Map();    // set key -> { job: Promise<{ albedo, normal, orm }>, refs } (sets made only of GPU recipes, counted per use)
    this.list = [];             // generated layers, for the debug API: { recipe, module, kind, size, ms, seed }
    this.gpuMs = 0; this.gpuJobs = 0;
  }

  /** What a texture ref is: { kind: 'gpu', recipe } for a GPU recipe, { kind: 'cpu' } for a JS one (worker pool). */
  async resolve(spec) {
    if (!spec.module) return GPU_RECIPES[spec.recipe] ? { kind: 'gpu', recipe: GPU_RECIPES[spec.recipe], url: 'engine' } : { kind: 'cpu' }; // the engine's own (solid, waterNormal)
    const url = new URL(spec.module, location.origin + '/').href;
    if (!this.modules.has(url)) this.modules.set(url, import(url));
    const lib = await this.modules.get(url), r = lib[spec.recipe];
    if (isGpuRecipe(r)) return { kind: 'gpu', recipe: r, url };
    if (typeof r === 'function' || (!r && typeof lib.default === 'function')) return { kind: 'cpu' };
    throw new Error(`texture recipe "${spec.recipe}" not found in ${spec.module} (a JS recipe is a function, a GPU recipe an object with wgsl)`);
  }
  /** True when every ref of a set is a GPU recipe (made at full size at once, shared between materials). */
  async allGpu(sets) { return (await Promise.all(sets.map((s) => this.resolve(s)))).every((k) => k.kind === 'gpu'); }

  /**
   * GPU textures for a set of recipe refs (one layer each) at `size`. opts.share: reuse the textures of an equal set
   * (counted: give each use back with unref(set); the last one frees them); opts.linearAlbedo: the albedo is read as data
   * (a mask map), not as color. Without share the caller owns the textures and destroys them.
   */
  set(sets, size, opts = {}) {
    if (!opts.share) return this.build(sets, size, opts);
    const key = JSON.stringify([sets.map((s) => [s.recipe, s.module || '', s.params || {}, s.seed ?? 1]), size, !!opts.linearAlbedo, !!opts.compress]);
    let e = this.shared.get(key);
    if (!e) {
      const job = this.build(sets, size, opts).then((t) => { t.shared = true; t.key = key; return t; });
      job.catch(() => { if (this.shared.get(key)?.job === job) this.shared.delete(key); }); // a failed set (a WGSL typo) is rebuilt once fixed
      this.shared.set(key, e = { job, refs: 0 });
    }
    e.refs++;
    return e.job;
  }
  /** Gives back one use of a shared set (from set(..., { share: true })); the last use destroys its textures. */
  unref(t) {
    const e = this.shared.get(t?.key);
    if (!e || --e.refs > 0) return;
    this.shared.delete(t.key);
    for (const x of [t.albedo, t.normal, t.orm]) x.destroy();
  }
  /** Shared sets alive and their uses (debug API). */
  sharedSets() { return [...this.shared.values()].reduce((o, e) => ({ sets: o.sets + 1, uses: o.uses + e.refs }), { sets: 0, uses: 0 }); }

  async build(sets, size, { label = '', linearAlbedo = false, preview = false, compress = false } = {}) {
    const d = this.device, n = sets.length, levels = mipCount(size);
    const bytes = Math.round(size * size * 4 * n * 4 / 3); // with its mips
    const mk = (format, key, viewFormats) => this.r.trackTexture(d.createTexture({ size: [size, size, n], format, mipLevelCount: levels, label: label + ' ' + key, viewFormats,
      usage: U().TEXTURE_BINDING | U().RENDER_ATTACHMENT | U().COPY_DST | U().COPY_SRC }), bytes);
    const t = { albedo: mk('rgba8unorm-srgb', 'albedo', ['rgba8unorm']), normal: mk('rgba8unorm', 'normal'), orm: mk('rgba8unorm', 'orm'), size, layers: n };
    if (linearAlbedo) t.albedo.viewFormat = 'rgba8unorm';
    try {
      const kinds = await Promise.all(sets.map((s) => this.resolve(s)));
      await Promise.all(sets.map(async (spec, i) => {
        if (kinds[i].kind === 'gpu') return this.render(kinds[i], spec, size, t, i, label);
        const baked = await this.pool.get(spec, size, { preview });
        for (const [key, tx] of [['albedo', t.albedo], ['normal', t.normal], ['orm', t.orm]]) this.r.gpu.uploadMips(tx, baked[key], size, i);
        this.note({ recipe: spec.recipe, module: spec.module || 'engine', kind: 'cpu', size, seed: spec.seed ?? 1 });
      }));
    } catch (err) { t.albedo.destroy(); t.normal.destroy(); t.orm.destroy(); throw err; }
    // block compression (opt-in, BC where the device has it): a quarter of the memory
    if (compress && !linearAlbedo && !preview && size >= 16) {
      this.compressor = this.compressor || new TextureCompressor(this.r);
      if (this.compressor.supported) return this.compressor.compress(t, label);
    }
    return t;
  }

  /** Runs one GPU recipe into layer `layer` of the set `t`, then fills its mips. Resolves when the GPU has finished. */
  async render({ recipe, url }, spec, size, t, layer, label) {
    const pool = this.pool, t0 = performance.now();
    pool.pending++;
    try {
      checkKeys(spec.params, recipe.params || {}, `texture recipe "${spec.recipe}" params`);
      const pk = url + '#' + spec.recipe, layout = this.layoutOf(pk, recipe);
      const passes = [recipe.wgsl, ...(recipe.passes || [])];
      const pipes = await Promise.all(passes.map((code, i) => this.recipePipeline(pk, i, layout, recipe.functions, code)));
      const merged = { ...(recipe.params || {}), ...(spec.params || {}) };
      const value = (v, dflt) => (typeof v === 'function' ? v(merged) : v ?? dflt);
      const d = this.device, seed = spec.seed ?? 1;
      const aoRadius = value(recipe.aoRadius, 3), pad = Math.ceil(Math.max(aoRadius, 1)) + 1;
      // sets larger than 2048 made of one pass render in bands of rows (each with its neighbour rows for the normal and
      // cavity AO), so the float scratch targets stay small (a whole 4096 pair is 512 MB); same bytes as one piece
      const band = passes.length === 1 && size > 2048 ? BAND_ROWS : size, bands = Math.ceil(size / band);
      const info = (row) => { const b = new ArrayBuffer(16); new Float32Array(b, 0, 1)[0] = size; new Int32Array(b, 4, 1)[0] = Math.trunc(seed); new Uint32Array(b, 8, 1)[0] = rngSeed(seed); new Int32Array(b, 12, 1)[0] = row; return b; };
      const paramBuf = this.buffer(layout.pack(merged)), bufs = [paramBuf];
      const temps = bands > 1 ? this.bandTemps(size, band + 2 * pad) : this.temps(size, passes.length > 1);
      const enc = d.createCommandEncoder({ label: 'texture ' + spec.recipe });
      const at = (tx, format) => tx.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1, format });
      for (let k = 0; k < bands; k++) {
        const y0 = k * band, rows = Math.min(band, size - y0), first = bands > 1 ? y0 - pad : 0;
        const infoBuf = this.buffer(info(first)), bakeBuf = this.buffer(new Float32Array([size, value(recipe.normalStrength, 1) * size / 256, value(recipe.ao, 0), aoRadius, bands > 1 ? first : -1, 0, 0, 0]));
        bufs.push(infoBuf, bakeBuf);
        let cur = 0;
        passes.forEach((_, i) => {
          const dst = passes.length > 1 && i % 2 === 1 ? 1 : 0, src = 1 - dst;
          const bg = d.createBindGroup({ layout: this.recipeLayout(), entries: [{ binding: 0, resource: { buffer: infoBuf } }, { binding: 1, resource: { buffer: paramBuf } },
            { binding: 2, resource: (i ? temps[src].a : this.dummy()).createView() }, { binding: 3, resource: (i ? temps[src].b : this.dummy()).createView() }] });
          const pass = enc.beginRenderPass({ colorAttachments: [temps[dst].a, temps[dst].b].map((x) => ({ view: x.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] })) });
          pass.setPipeline(pipes[i]); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
          cur = dst;
        });
        const bg = d.createBindGroup({ layout: this.bakePipe().getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: bakeBuf } },
          { binding: 1, resource: temps[cur].a.createView() }, { binding: 2, resource: temps[cur].b.createView() }] });
        const pass = enc.beginRenderPass({ colorAttachments: [at(t.albedo, 'rgba8unorm'), at(t.normal), at(t.orm)].map((view) => ({ view, loadOp: k ? 'load' : 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] })) });
        pass.setPipeline(this.bakePipe()); pass.setBindGroup(0, bg);
        if (bands > 1) pass.setScissorRect(0, y0, size, rows);
        pass.draw(3); pass.end();
      }
      this.mips(enc, t, layer, size);
      d.queue.submit([enc.finish()]);
      await d.queue.onSubmittedWorkDone();
      for (const b of bufs) b.destroy();
      const ms = performance.now() - t0;
      this.gpuMs += ms; this.gpuJobs++;
      this.note({ recipe: spec.recipe, module: spec.module, kind: 'gpu', size, seed, ms: +ms.toFixed(1), passes: passes.length, ...(bands > 1 ? { bands } : {}) });
      this.releaseLater();
    } catch (e) {
      reportError(`texture recipe "${spec.recipe}" (${spec.module}): ${e.message || e}`);
      throw e;
    } finally { pool.pending--; pool.done++; }
  }

  /** Mip levels 1..n of one layer of each texture, each from the level above (MIPS_WGSL: the CPU's arithmetic). */
  mips(enc, t, layer, size) {
    const levels = mipCount(size);
    for (const [tx, mode] of [[t.albedo, 'albedo'], [t.normal, 'normal'], [t.orm, 'data']]) {
      const pipe = this.mipPipe(mode), format = tx === t.albedo ? 'rgba8unorm' : undefined;
      for (let l = 1; l < levels; l++) {
        const view = (m) => tx.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1, format });
        const bg = this.device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: view(l - 1) }] });
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: view(l), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
        pass.setPipeline(pipe); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
      }
    }
  }
  mipPipe(mode) {
    this._mips = this._mips || {};
    if (!this._mips[mode]) {
      this._mipModule = this._mipModule || this.r.compile(MIPS_WGSL, 'texture mips');
      this._mips[mode] = this.device.createRenderPipeline({ label: 'texture mips ' + mode, layout: 'auto', vertex: { module: this._mipModule, entryPoint: 'vs' },
        fragment: { module: this._mipModule, entryPoint: mode, targets: [{ format: 'rgba8unorm' }] } });
    }
    return this._mips[mode];
  }

  /** Records a generated layer for the debug API (the most recent 2000: a streamed world makes them all along). */
  note(x) { this.list.push(x); if (this.list.length > 2400) this.list.splice(0, this.list.length - 2000); }

  // ---------------- resources ----------------
  buffer(data) {
    const b = this.device.createBuffer({ size: Math.max(16, data.byteLength), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(b, 0, data); return b;
  }
  layoutOf(key, recipe) {
    this.layouts = this.layouts || new Map();
    if (!this.layouts.has(key)) this.layouts.set(key, paramLayout(recipe.params || {}));
    return this.layouts.get(key);
  }
  recipeLayout() {
    const F = GPUShaderStage.FRAGMENT;
    return (this._recipeLayout = this._recipeLayout || this.device.createBindGroupLayout({ label: 'texture recipe', entries: [
      { binding: 0, visibility: F, buffer: { type: 'uniform' } }, { binding: 1, visibility: F, buffer: { type: 'uniform' } },
      { binding: 2, visibility: F, texture: { sampleType: 'unfilterable-float' } }, { binding: 3, visibility: F, texture: { sampleType: 'unfilterable-float' } }] }));
  }
  recipePipeline(key, i, layout, functions, code) {
    const k = key + ':' + i;
    if (!this.pipes.has(k)) {
      const src = recipeWGSL(layout, functions, code, i === 0), name = key.split('#').pop();
      const module = this.r.compile(src, 'texture recipe ' + key.split('/').pop() + (i ? ' pass ' + i : ''));
      // errors also named by the line of the recipe's own code (the generated shader wraps it in the toolkit)
      const start = src.split('\n').indexOf('// --- recipe ---') + 2;
      module.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error' && start > 1 && m.lineNum >= start)
        reportError(`texture recipe "${name}"${i ? ' pass ' + i : ''} wgsl line ${m.lineNum - start + 1}: ${m.message}`); }).catch(() => {});
      this.pipes.set(k, this.newPipe(k, () => this.device.createRenderPipelineAsync({ label: 'texture recipe ' + k, layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.recipeLayout()] }),
        vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba32float' }, { format: 'rgba32float' }] } })));
    }
    return this.pipes.get(k);
  }
  /** A pipeline promise that leaves the cache when it fails, so a fixed recipe compiles again. */
  newPipe(k, make) {
    const p = make();
    p.catch(() => { if (this.pipes.get(k) === p) this.pipes.delete(k); });
    return p;
  }
  /** 1x1 float texture bound as the previous pass of the first pass (which reads none). */
  dummy() { return (this._dummy = this._dummy || this.device.createTexture({ size: [1, 1], format: 'rgba32float', usage: U().TEXTURE_BINDING, label: 'texture recipe no source' })); }
  bakePipe() {
    if (!this._bake) {
      const module = this.r.compile(BAKE_WGSL, 'texture bake');
      this._bake = this.device.createRenderPipeline({ label: 'texture bake', layout: 'auto', vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }, { format: 'rgba8unorm' }, { format: 'rgba8unorm' }] } });
    }
    return this._bake;
  }
  /** Float scratch targets (one pair, two with extra passes) for the largest size asked; freed when generation stops. */
  temps(size, two) {
    const need = two ? 2 : 1;
    if (!this._temps || this._temps.size < size || this._temps.list.length < need) {
      this._temps?.list.forEach((p) => { p.a.destroy(); p.b.destroy(); });
      const s = Math.max(size, this._temps?.size || 0), mk = () => this.device.createTexture({ size: [s, s], format: 'rgba32float', usage: U().RENDER_ATTACHMENT | U().TEXTURE_BINDING, label: 'texture scratch' });
      this._temps = { size: s, list: Array.from({ length: Math.max(need, this._temps?.list.length || 0) }, () => ({ a: mk(), b: mk() })) };
    }
    if (this._temps.size === size) return this._temps.list;
    // a smaller texture: views of the corner would change the size the shader sees, so use its own pair
    this._small = this._small || new Map();
    const k = size + ':' + need;
    if (!this._small.has(k)) this._small.set(k, Array.from({ length: need }, () => ({ a: this.device.createTexture({ size: [size, size], format: 'rgba32float', usage: U().RENDER_ATTACHMENT | U().TEXTURE_BINDING }),
      b: this.device.createTexture({ size: [size, size], format: 'rgba32float', usage: U().RENDER_ATTACHMENT | U().TEXTURE_BINDING }) })));
    return this._small.get(k);
  }
  /** Float scratch pair for bands of rows (size x rows), kept like temps() until generation stops. */
  bandTemps(size, rows) {
    const k = size + 'x' + rows;
    this._bands = this._bands || new Map();
    if (!this._bands.has(k)) {
      const mk = () => this.device.createTexture({ size: [size, rows], format: 'rgba32float', usage: U().RENDER_ATTACHMENT | U().TEXTURE_BINDING, label: 'texture band scratch' });
      this._bands.set(k, [{ a: mk(), b: mk() }]);
    }
    return this._bands.get(k);
  }
  releaseLater() {
    clearTimeout(this._release);
    this._release = setTimeout(() => {
      if (this.pool.pending > 0) return this.releaseLater();
      this._temps?.list.forEach((p) => { p.a.destroy(); p.b.destroy(); }); this._temps = null;
      this._small?.forEach((l) => l.forEach((p) => { p.a.destroy(); p.b.destroy(); })); this._small = null;
      this._bands?.forEach((l) => l.forEach((p) => { p.a.destroy(); p.b.destroy(); })); this._bands = null;
    }, 1500);
  }
}
