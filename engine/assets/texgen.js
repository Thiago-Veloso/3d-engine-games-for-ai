import { TEXGEN_WGSL, paramLayout, rngSeed, isGpuRecipe } from '../../tools/texture/wgsl.js';
import { checkKeys, reportError } from '../core/validate.js';
import { GPU_RECIPES } from '../../tools/texture/recipes.js';
import { TextureCompressor } from './texcompress.js';

const VS = `
struct V { @builtin(position) pos: vec4f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let x = f32((i << 1u) & 2u); let y = f32(i & 2u);
  var o: V; o.pos = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0); return o;
}`;

const recipeWGSL = (layout, functions, code, first, solid) => `${TEXGEN_WGSL}
${layout.struct}
@group(0) @binding(1) var<uniform> p: Params;
@group(0) @binding(2) var srcA: texture_2d<f32>;
@group(0) @binding(3) var srcB: texture_2d<f32>;
${solid ? '@group(0) @binding(4) var posMap: texture_2d<f32>;\n@group(0) @binding(5) var nrmMap: texture_2d<f32>;\n@group(0) @binding(6) var colMap: texture_2d<f32>;' : ''}
fn src(q: vec2i) -> Texel {
  let n = i32(tex.size); let w = vec2i(imod(q.x, n), imod(q.y, n));
  let a = textureLoad(srcA, w, 0); let b = textureLoad(srcB, w, 0);
  return Texel(a.rgb, b.x, b.y, b.z, b.w, a.a);
}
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
  let px = vec2i(i32(floor(in.pos.x)), imod(i32(floor(in.pos.y)) + tex.rowOffset, i32(tex.size)));
  let uv = (vec2f(px) + 0.5) / tex.size;
  var out = ${first ? 'texel()' : 'src(px)'};
  ${solid ? 'let g0 = textureLoad(posMap, px, 0); let pos = g0.xyz; let inside = g0.w; let nrm = normalize(textureLoad(nrmMap, px, 0).xyz + vec3f(0.0, 1e-6, 0.0)); let col = textureLoad(colMap, px, 0);' : ''}
  {
${code}
  }
  return O(vec4f(out.color, out.alpha), vec4f(out.height, out.rough, out.ao, out.metal));
}`;

const BAKE_WGSL = `
struct Bake { size: f32, k: f32, ao: f32, radius: f32, row: f32 };
@group(0) @binding(0) var<uniform> bk: Bake;
@group(0) @binding(1) var A: texture_2d<f32>;
@group(0) @binding(2) var B: texture_2d<f32>;
fn imod(a: i32, n: i32) -> i32 { return ((a % n) + n) % n; }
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

const GEOM_WGSL = `
struct V { @builtin(position) pos: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) c: vec4f };
@vertex fn vs(@location(0) uv: vec2f, @location(1) p: vec3f, @location(2) n: vec3f, @location(3) c: vec4f) -> V {
  var o: V; o.pos = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0); o.p = p; o.n = n; o.c = c; return o;
}
struct O { @location(0) p: vec4f, @location(1) n: vec4f, @location(2) c: vec4f };
@fragment fn fs(in: V) -> O { return O(vec4f(in.p, 1.0), vec4f(normalize(in.n), 1.0), in.c); }`;

const DILATE_WGSL = `
@group(0) @binding(0) var P: texture_2d<f32>;
@group(0) @binding(1) var N: texture_2d<f32>;
@group(0) @binding(2) var C: texture_2d<f32>;
${VS}
struct O { @location(0) p: vec4f, @location(1) n: vec4f, @location(2) c: vec4f };
@fragment fn fs(in: V) -> O {
  let q = vec2i(floor(in.pos.xy)); let n = i32(textureDimensions(P).x);
  let c = textureLoad(P, q, 0);
  if (c.w > 0.5) { return O(c, textureLoad(N, q, 0), textureLoad(C, q, 0)); }
  var best = vec2i(-1); var bd = 1e9;
  for (var r = 1; r <= 12 && best.x < 0; r++) {
    for (var y = -r; y <= r; y++) { for (var x = -r; x <= r; x++) {
      if (max(abs(x), abs(y)) != r) { continue; }
      let k = q + vec2i(x, y);
      if (k.x < 0 || k.y < 0 || k.x >= n || k.y >= n) { continue; }
      let d = f32(x * x + y * y);
      if (d < bd && textureLoad(P, k, 0).w > 0.5) { bd = d; best = k; }
    } }
  }
  if (best.x < 0) { return O(vec4f(0.0), vec4f(0.0, 1.0, 0.0, 0.0), vec4f(1.0)); }
  return O(vec4f(textureLoad(P, best, 0).xyz, 0.0), vec4f(textureLoad(N, best, 0).xyz, 0.0), textureLoad(C, best, 0));
}`;

const SOLID_BAKE_WGSL = `
struct Bake { size: f32, relief: f32, ao: f32, radius: f32 };
@group(0) @binding(0) var<uniform> bk: Bake;
@group(0) @binding(1) var A: texture_2d<f32>;
@group(0) @binding(2) var B: texture_2d<f32>;
@group(0) @binding(3) var P: texture_2d<f32>;
fn cl(q: vec2i) -> vec2i { let n = i32(bk.size) - 1; return clamp(q, vec2i(0), vec2i(n)); }
fn srgb(x: f32) -> f32 { return select(1.055 * pow(x, 1.0 / 2.4) - 0.055, x * 12.92, x <= 0.0031308); }
fn byte(x: f32) -> f32 { return floor(clamp(x, 0.0, 1.0) * 255.0) / 255.0; }
fn slope(q: vec2i, d: vec2i) -> f32 {
  let c = textureLoad(B, q, 0).x; let pc = textureLoad(P, q, 0);
  let a = cl(q - d); let b = cl(q + d);
  let pa = textureLoad(P, a, 0); let pb = textureLoad(P, b, 0);
  let ha = textureLoad(B, a, 0).x; let hb = textureLoad(B, b, 0).x;
  let ia = pa.w > 0.5 && any(a != q); let ib = pb.w > 0.5 && any(b != q);
  var dh = 0.0; var dl = 0.0;
  if (ia && ib) { dh = hb - ha; dl = length(pb.xyz - pa.xyz); }
  else if (ib) { dh = hb - c; dl = length(pb.xyz - pc.xyz); }
  else if (ia) { dh = c - ha; dl = length(pc.xyz - pa.xyz); }
  return select(0.0, dh / dl, dl > 1e-7);
}
${VS}
struct O { @location(0) albedo: vec4f, @location(1) normal: vec4f, @location(2) orm: vec4f };
@fragment fn fs(in: V) -> O {
  let q = vec2i(floor(in.pos.xy));
  let a = textureLoad(A, q, 0); let t = textureLoad(B, q, 0);
  let n0 = vec3f(-slope(q, vec2i(1, 0)) * bk.relief, -slope(q, vec2i(0, 1)) * bk.relief, 1.0);
  let n = n0 / length(n0);
  let c = clamp(a.rgb, vec3f(0.0), vec3f(1.0));
  var o: O;
  o.albedo = vec4f(byte(srgb(c.x)), byte(srgb(c.y)), byte(srgb(c.z)), byte(a.a));
  o.normal = vec4f(byte(n.x * 0.5 + 0.5), byte(n.y * 0.5 + 0.5), byte(n.z * 0.5 + 0.5), 1.0);
  o.orm = vec4f(byte(t.z), byte(t.y), byte(t.w), byte(t.x));
  return o;
}`;

const MIPS_WGSL = `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var nrm: texture_2d<f32>;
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
@fragment fn orm(in: V) -> @location(0) vec4f {
  let m = quad(in.pos); var o = floor((m[0] + m[1] + m[2] + m[3]) / 4.0 + 0.5);
  let q = vec2i(floor(in.pos.xy)) * 2;
  var mean = vec3f(0.0); var a2 = 0.0;
  for (var i = 0; i < 4; i++) {
    let c = textureLoad(nrm, q + vec2i(i % 2, i / 2), 0).xyz * 2.0 - 1.0;
    mean += c / max(length(c), 1e-6) * 0.25;
    let r = m[i].y / 255.0; a2 += r * r * r * r * 0.25;
  }
  let len = min(length(mean), 1.0);
  o.y = floor(sqrt(sqrt(min(1.0, a2 + 2.0 * (1.0 - len) / max(len, 1e-3)))) * 255.0 + 0.5);
  return o / 255.0;
}
@fragment fn normal(in: V) -> @location(0) vec4f {
  let m = quad(in.pos); let a = floor((m[0] + m[1] + m[2] + m[3]) / 4.0 + 0.5);
  let n = a.xyz / 127.5 - 1.0; var l = length(n); if (l == 0.0) { l = 1.0; }
  return vec4f(floor((n / l * 0.5 + 0.5) * 255.0), a.w) / 255.0;
}`;

const U = () => GPUTextureUsage;
export const mipCount = (size) => Math.floor(Math.log2(size)) + 1;
const BAND_ROWS = 512;

export class TextureGen {
  constructor(renderer, pool) {
    this.r = renderer; this.device = renderer.device; this.pool = pool;
    this.modules = new Map();
    this.pipes = new Map();
    this.shared = new Map();
    this.list = [];
    this.gpuMs = 0; this.gpuJobs = 0;
  }

  async resolve(spec) {
    if (!spec.module) return GPU_RECIPES[spec.recipe] ? { kind: 'gpu', recipe: GPU_RECIPES[spec.recipe], url: 'engine' } : { kind: 'cpu' };
    const url = new URL(spec.module, location.origin + '/').href;
    if (!this.modules.has(url)) this.modules.set(url, import(url));
    const lib = await this.modules.get(url), r = lib[spec.recipe];
    if (isGpuRecipe(r)) return { kind: 'gpu', recipe: r, url };
    if (typeof r === 'function' || (!r && typeof lib.default === 'function')) return { kind: 'cpu' };
    throw new Error(`texture recipe "${spec.recipe}" not found in ${spec.module} (a JS recipe is a function, a GPU recipe an object with wgsl)`);
  }
  async allGpu(sets) { return (await Promise.all(sets.map((s) => this.resolve(s)))).every((k) => k.kind === 'gpu'); }

  set(sets, size, opts = {}) {
    if (!opts.share) return this.build(sets, size, opts);
    const key = JSON.stringify([sets.map((s) => [s.recipe, s.module || '', s.params || {}, s.seed ?? 1, s.solid || '']), size, !!opts.linearAlbedo, !!opts.compress, opts.geometryKey || '']);
    let e = this.shared.get(key);
    if (!e) {
      const job = this.build(sets, size, opts).then((t) => { t.shared = true; t.key = key; return t; });
      job.catch(() => { if (this.shared.get(key)?.job === job) this.shared.delete(key); });
      this.shared.set(key, e = { job, refs: 0 });
    }
    e.refs++;
    return e.job;
  }
  unref(t) {
    const e = this.shared.get(t?.key);
    if (!e || --e.refs > 0) return;
    this.shared.delete(t.key);
    for (const x of [t.albedo, t.normal, t.orm]) x.destroy();
  }
  sharedSets() { return [...this.shared.values()].reduce((o, e) => ({ sets: o.sets + 1, uses: o.uses + e.refs }), { sets: 0, uses: 0 }); }

  async build(sets, size, { label = '', linearAlbedo = false, preview = false, compress = false, geometry = null } = {}) {
    const d = this.device, n = sets.length, levels = mipCount(size);
    const bytes = Math.round(size * size * 4 * n * 4 / 3);
    const mk = (format, key, viewFormats) => this.r.trackTexture(d.createTexture({ size: [size, size, n], format, mipLevelCount: levels, label: label + ' ' + key, viewFormats,
      usage: U().TEXTURE_BINDING | U().RENDER_ATTACHMENT | U().COPY_DST | U().COPY_SRC }), bytes);
    const t = { albedo: mk('rgba8unorm-srgb', 'albedo', ['rgba8unorm']), normal: mk('rgba8unorm', 'normal'), orm: mk('rgba8unorm', 'orm'), size, layers: n };
    if (linearAlbedo) t.albedo.viewFormat = 'rgba8unorm';
    try {
      const kinds = await Promise.all(sets.map((s) => this.resolve(s)));
      await Promise.all(sets.map(async (spec, i) => {
        if (spec.solid) {
          if (kinds[i].kind !== 'gpu') throw new Error(`texture recipe "${spec.recipe}": solid textures are GPU recipes`);
          if (!geometry) throw new Error(`texture recipe "${spec.recipe}" is solid (it reads pos): it needs a mesh, so use it on an asset's material`);
          return this.render(kinds[i], spec, size, t, i, label, geometry);
        }
        if (kinds[i].kind === 'gpu') return this.render(kinds[i], spec, size, t, i, label);
        const baked = await this.pool.get(spec, size, { preview });
        for (const [key, tx] of [['albedo', t.albedo], ['normal', t.normal], ['orm', t.orm]]) this.r.gpu.uploadMips(tx, baked[key], size, i);
        this.note({ recipe: spec.recipe, module: spec.module || 'engine', kind: 'cpu', size, seed: spec.seed ?? 1 });
      }));
    } catch (err) { t.albedo.destroy(); t.normal.destroy(); t.orm.destroy(); throw err; }
    if (compress && !linearAlbedo && !preview && size >= 16) {
      this.compressor = this.compressor || new TextureCompressor(this.r);
      if (this.compressor.supported) return this.compressor.compress(t, label);
    }
    return t;
  }

  async render({ recipe, url }, spec, size, t, layer, label, geometry = null) {
    const pool = this.pool, t0 = performance.now();
    pool.pending++;
    try {
      checkKeys(spec.params, recipe.params || {}, `texture recipe "${spec.recipe}" params`);
      const pk = url + '#' + spec.recipe, layout = this.layoutOf(pk, recipe);
      const passes = [recipe.wgsl, ...(recipe.passes || [])];
      const solid = !!geometry;
      const pipes = await Promise.all(passes.map((code, i) => this.recipePipeline(pk, i, layout, recipe.functions, code, solid)));
      const merged = { ...(recipe.params || {}), ...(spec.params || {}) };
      const value = (v, dflt) => (typeof v === 'function' ? v(merged) : v ?? dflt);
      const d = this.device, seed = spec.seed ?? 1;
      const aoRadius = value(recipe.aoRadius, 3), pad = Math.ceil(Math.max(aoRadius, 1)) + 1;
      const band = passes.length === 1 && size > 2048 && !solid ? BAND_ROWS : size, bands = Math.ceil(size / band);
      const info = (row) => { const b = new ArrayBuffer(16); new Float32Array(b, 0, 1)[0] = size; new Int32Array(b, 4, 1)[0] = Math.trunc(seed); new Uint32Array(b, 8, 1)[0] = rngSeed(seed); new Int32Array(b, 12, 1)[0] = row; return b; };
      const paramBuf = this.buffer(layout.pack(merged)), bufs = [paramBuf];
      const temps = bands > 1 ? this.bandTemps(size, band + 2 * pad) : this.temps(size, passes.length > 1);
      const enc = d.createCommandEncoder({ label: 'texture ' + spec.recipe });
      const G = solid ? this.solidMaps(enc, geometry, spec.solid, size, temps[0]) : null;
      const at = (tx, format) => tx.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1, format });
      for (let k = 0; k < bands; k++) {
        const y0 = k * band, rows = Math.min(band, size - y0), first = bands > 1 ? y0 - pad : 0;
        const infoBuf = this.buffer(info(first)), bakeBuf = this.buffer(new Float32Array([size, value(recipe.normalStrength, 1) * size / 256, value(recipe.ao, 0), aoRadius, bands > 1 ? first : -1, 0, 0, 0]));
        bufs.push(infoBuf, bakeBuf);
        let cur = 0;
        passes.forEach((_, i) => {
          const dst = passes.length > 1 && i % 2 === 1 ? 1 : 0, src = 1 - dst;
          const bg = d.createBindGroup({ layout: this.recipeLayout(solid), entries: [{ binding: 0, resource: { buffer: infoBuf } }, { binding: 1, resource: { buffer: paramBuf } },
            { binding: 2, resource: (i ? temps[src].a : this.dummy()).createView() }, { binding: 3, resource: (i ? temps[src].b : this.dummy()).createView() },
            ...(G ? [{ binding: 4, resource: G.p.createView() }, { binding: 5, resource: G.n.createView() }, { binding: 6, resource: G.c.createView() }] : [])] });
          const pass = enc.beginRenderPass({ colorAttachments: [temps[dst].a, temps[dst].b].map((x) => ({ view: x.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] })) });
          pass.setPipeline(pipes[i]); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
          cur = dst;
        });
        if (G) d.queue.writeBuffer(bakeBuf, 0, new Float32Array([size, value(recipe.relief, 0.001), 0, 0]));
        const bake = G ? this.solidBakePipe() : this.bakePipe();
        const bg = d.createBindGroup({ layout: bake.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: bakeBuf } },
          { binding: 1, resource: temps[cur].a.createView() }, { binding: 2, resource: temps[cur].b.createView() }, ...(G ? [{ binding: 3, resource: G.p.createView() }] : [])] });
        const pass = enc.beginRenderPass({ colorAttachments: [at(t.albedo, 'rgba8unorm'), at(t.normal), at(t.orm)].map((view) => ({ view, loadOp: k ? 'load' : 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] })) });
        pass.setPipeline(bake); pass.setBindGroup(0, bg);
        if (bands > 1) pass.setScissorRect(0, y0, size, rows);
        pass.draw(3); pass.end();
      }
      this.mips(enc, t, layer, size);
      d.queue.submit([enc.finish()]);
      await d.queue.onSubmittedWorkDone();
      for (const b of bufs) b.destroy();
      if (G) G.destroy();
      const ms = performance.now() - t0;
      this.gpuMs += ms; this.gpuJobs++;
      this.note({ recipe: spec.recipe, module: spec.module, kind: 'gpu', size, seed, ms: +ms.toFixed(1), passes: passes.length, ...(bands > 1 ? { bands } : {}), ...(solid ? { solid: spec.solid } : {}) });
      this.releaseLater();
    } catch (e) {
      reportError(`texture recipe "${spec.recipe}" (${spec.module}): ${e.message || e}`);
      throw e;
    } finally { pool.pending--; pool.done++; }
  }

  mips(enc, t, layer, size) {
    const levels = mipCount(size);
    for (const [tx, mode] of [[t.albedo, 'albedo'], [t.normal, 'normal'], [t.orm, 'orm']]) {
      const pipe = this.mipPipe(mode), format = tx === t.albedo ? 'rgba8unorm' : undefined;
      for (let l = 1; l < levels; l++) {
        const view = (m, x = tx, f = format) => x.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1, format: f });
        const entries = [{ binding: 0, resource: view(l - 1) }];
        if (mode === 'orm') entries.push({ binding: 1, resource: view(l - 1, t.normal, undefined) });
        const bg = this.device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries });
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

  note(x) { this.list.push(x); if (this.list.length > 2400) this.list.splice(0, this.list.length - 2000); }

  buffer(data) {
    const b = this.device.createBuffer({ size: Math.max(16, data.byteLength), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(b, 0, data); return b;
  }
  layoutOf(key, recipe) {
    this.layouts = this.layouts || new Map();
    if (!this.layouts.has(key)) this.layouts.set(key, paramLayout(recipe.params || {}));
    return this.layouts.get(key);
  }
  recipeLayout(solid = false) {
    const F = GPUShaderStage.FRAGMENT, k = solid ? '_recipeLayoutSolid' : '_recipeLayout', tx = (binding) => ({ binding, visibility: F, texture: { sampleType: 'unfilterable-float' } });
    return (this[k] = this[k] || this.device.createBindGroupLayout({ label: 'texture recipe' + (solid ? ' solid' : ''), entries: [
      { binding: 0, visibility: F, buffer: { type: 'uniform' } }, { binding: 1, visibility: F, buffer: { type: 'uniform' } }, tx(2), tx(3), ...(solid ? [tx(4), tx(5), tx(6)] : [])] }));
  }
  solidMaps(enc, geo, set, size, scratch) {
    const d = this.device, S = geo.stride, V = geo.vertices, attrs = geo.attributes || [];
    let off = 6;
    if (set === 'uv2') { if (!attrs.includes('uv2')) throw new Error('solid texture on uv2: the mesh has no uv2 (kit.unwrap(mesh, { target: "uv2" }))'); off = 12; for (const a of attrs) { if (a === 'uv2') break; off += { tangent: 4, joints: 4, weights: 4 }[a] || 0; } }
    const n = V.length / S, buf = new Float32Array(n * 12);
    for (let i = 0; i < n; i++) { const o = i * S; buf.set([V[o + off], V[o + off + 1], V[o], V[o + 1], V[o + 2], V[o + 3], V[o + 4], V[o + 5], V[o + 8], V[o + 9], V[o + 10], V[o + 11]], i * 12); }
    const vb = d.createBuffer({ size: buf.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }), ib = d.createBuffer({ size: Math.ceil(geo.indices.byteLength / 4) * 4, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(vb, 0, buf); d.queue.writeBuffer(ib, 0, geo.indices.buffer, geo.indices.byteOffset, geo.indices.byteLength);
    if (!this._geom) {
      const m = this.r.compile(GEOM_WGSL, 'solid texture geometry');
      this._geom = d.createRenderPipeline({ label: 'solid texture geometry', layout: 'auto', primitive: { topology: 'triangle-list', cullMode: 'none' },
        vertex: { module: m, entryPoint: 'vs', buffers: [{ arrayStride: 48, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }, { shaderLocation: 1, offset: 8, format: 'float32x3' }, { shaderLocation: 2, offset: 20, format: 'float32x3' }, { shaderLocation: 3, offset: 32, format: 'float32x4' }] }] },
        fragment: { module: m, entryPoint: 'fs', targets: [{ format: 'rgba32float' }, { format: 'rgba16float' }, { format: 'rgba16float' }] } });
      const dm = this.r.compile(DILATE_WGSL, 'solid texture dilate');
      this._dilate = d.createRenderPipeline({ label: 'solid texture dilate', layout: 'auto', vertex: { module: dm, entryPoint: 'vs' }, fragment: { module: dm, entryPoint: 'fs', targets: [{ format: 'rgba32float' }, { format: 'rgba16float' }, { format: 'rgba16float' }] } });
    }
    const mk = (label, format = 'rgba16float') => d.createTexture({ size: [size, size], format, usage: U().RENDER_ATTACHMENT | U().TEXTURE_BINDING, label });
    const raw = { p: scratch.a, n: mk('solid normals raw'), c: mk('solid colors raw') };
    const G = { p: mk('solid positions', 'rgba32float'), n: mk('solid normals'), c: mk('solid colors') };
    const view = (x) => x.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 });
    let pass = enc.beginRenderPass({ colorAttachments: [raw.p, raw.n, raw.c].map((x) => ({ view: view(x), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] })) });
    pass.setViewport(0, 0, size, size, 0, 1); pass.setScissorRect(0, 0, size, size);
    pass.setPipeline(this._geom); pass.setVertexBuffer(0, vb); pass.setIndexBuffer(ib, 'uint32'); pass.drawIndexed(geo.indices.length); pass.end();
    const bg = d.createBindGroup({ layout: this._dilate.getBindGroupLayout(0), entries: [{ binding: 0, resource: view(raw.p) }, { binding: 1, resource: view(raw.n) }, { binding: 2, resource: view(raw.c) }] });
    pass = enc.beginRenderPass({ colorAttachments: [G.p, G.n, G.c].map((x) => ({ view: view(x), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] })) });
    pass.setPipeline(this._dilate); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
    G.destroy = () => { for (const x of [G.p, G.n, G.c, raw.n, raw.c]) x.destroy(); vb.destroy(); ib.destroy(); };
    return G;
  }
  solidBakePipe() {
    if (!this._solidBake) {
      const module = this.r.compile(SOLID_BAKE_WGSL, 'solid texture bake');
      this._solidBake = this.device.createRenderPipeline({ label: 'solid texture bake', layout: 'auto', vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }, { format: 'rgba8unorm' }, { format: 'rgba8unorm' }] } });
    }
    return this._solidBake;
  }
  recipePipeline(key, i, layout, functions, code, solid = false) {
    const k = key + ':' + i + (solid ? ':solid' : '');
    if (!this.pipes.has(k)) {
      const src = recipeWGSL(layout, functions, code, i === 0, solid), name = key.split('#').pop();
      const module = this.r.compile(src, 'texture recipe ' + key.split('/').pop() + (i ? ' pass ' + i : ''));
      const start = src.split('\n').indexOf('// --- recipe ---') + 2;
      module.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error' && start > 1 && m.lineNum >= start)
        reportError(`texture recipe "${name}"${i ? ' pass ' + i : ''} wgsl line ${m.lineNum - start + 1}: ${m.message}`); }).catch(() => {});
      this.pipes.set(k, this.newPipe(k, () => this.device.createRenderPipelineAsync({ label: 'texture recipe ' + k, layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.recipeLayout(solid)] }),
        vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba32float' }, { format: 'rgba32float' }] } })));
    }
    return this.pipes.get(k);
  }
  newPipe(k, make) {
    const p = make();
    p.catch(() => { if (this.pipes.get(k) === p) this.pipes.delete(k); });
    return p;
  }
  dummy() { return (this._dummy = this._dummy || this.device.createTexture({ size: [1, 1], format: 'rgba32float', usage: U().TEXTURE_BINDING, label: 'texture recipe no source' })); }
  bakePipe() {
    if (!this._bake) {
      const module = this.r.compile(BAKE_WGSL, 'texture bake');
      this._bake = this.device.createRenderPipeline({ label: 'texture bake', layout: 'auto', vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }, { format: 'rgba8unorm' }, { format: 'rgba8unorm' }] } });
    }
    return this._bake;
  }
  temps(size, two) {
    const need = two ? 2 : 1;
    if (!this._temps || this._temps.size < size || this._temps.list.length < need) {
      this._temps?.list.forEach((p) => { p.a.destroy(); p.b.destroy(); });
      const s = Math.max(size, this._temps?.size || 0), mk = () => this.device.createTexture({ size: [s, s], format: 'rgba32float', usage: U().RENDER_ATTACHMENT | U().TEXTURE_BINDING, label: 'texture scratch' });
      this._temps = { size: s, list: Array.from({ length: Math.max(need, this._temps?.list.length || 0) }, () => ({ a: mk(), b: mk() })) };
    }
    if (this._temps.size === size) return this._temps.list;
    this._small = this._small || new Map();
    const k = size + ':' + need;
    if (!this._small.has(k)) this._small.set(k, Array.from({ length: need }, () => ({ a: this.device.createTexture({ size: [size, size], format: 'rgba32float', usage: U().RENDER_ATTACHMENT | U().TEXTURE_BINDING }),
      b: this.device.createTexture({ size: [size, size], format: 'rgba32float', usage: U().RENDER_ATTACHMENT | U().TEXTURE_BINDING }) })));
    return this._small.get(k);
  }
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
