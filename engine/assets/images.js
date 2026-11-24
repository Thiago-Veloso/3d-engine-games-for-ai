// Image textures from files: PNG, JPEG, WebP (and anything createImageBitmap decodes) and KTX2 (BC, ETC2, ASTC, RGBA8),
// uploaded to the GPU with mip levels made on the GPU in the right color space, cached per file and use. Also composes an
// ao/rough/metal texture from separate images (kit.orm). Used by every material texture slot (albedoMap, normalMap,
// ormMap, emissiveMap, maps) and by the glTF loader, which registers the images embedded in a GLB as in-memory sources.
import { parseKtx2, srgbPair } from './ktx2.js';
import { warn } from '../core/validate.js';

// mode: what the texture is used for. albedo: sRGB color, mips keep cutout coverage (alpha grows a little per level);
// color: sRGB color (emissive, custom sRGB maps); normal: tangent-space normal (mips renormalized); data: linear values.
const SRGB = { albedo: true, color: true, normal: false, data: false };

const BLIT_WGSL = /* wgsl */ `
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let x = f32((i << 1u) & 2u); let y = f32(i & 2u);
  var o: V; o.p = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0); o.uv = vec2f(x, y); return o;
}
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
// downsample by one level: the bilinear tap at a destination texel's center averages the 2x2 source texels
// (filtering of sRGB views happens on linear values, and writing to an sRGB target encodes again)
@fragment fn albedo(in: V) -> @location(0) vec4f { let c = textureSampleLevel(src, smp, in.uv, 0.0); return vec4f(c.rgb, min(1.0, c.a * 1.15)); }
@fragment fn color(in: V) -> @location(0) vec4f { return textureSampleLevel(src, smp, in.uv, 0.0); }
@fragment fn normal(in: V) -> @location(0) vec4f {
  let c = textureSampleLevel(src, smp, in.uv, 0.0);
  let n = normalize(c.xyz * 2.0 - 1.0 + vec3f(0.0, 0.0, 1e-4));
  return vec4f(n * 0.5 + 0.5, c.a);
}
@fragment fn data(in: V) -> @location(0) vec4f { return textureSampleLevel(src, smp, in.uv, 0.0); }

// ao/rough/metal from up to three sources, each read through a channel mask, with glTF-style factors
struct Pack { ao: vec4f, rough: vec4f, metal: vec4f, k: vec4f }; // k: ao strength, roughness, metallic
@group(0) @binding(2) var aoTex: texture_2d<f32>;
@group(0) @binding(3) var roughTex: texture_2d<f32>;
@group(0) @binding(4) var metalTex: texture_2d<f32>;
@group(0) @binding(5) var<uniform> pack: Pack;
@fragment fn orm(in: V) -> @location(0) vec4f {
  let ao = dot(textureSampleLevel(aoTex, smp, in.uv, 0.0), pack.ao);
  let r = dot(textureSampleLevel(roughTex, smp, in.uv, 0.0), pack.rough);
  let m = dot(textureSampleLevel(metalTex, smp, in.uv, 0.0), pack.metal);
  return vec4f(mix(1.0, ao, pack.k.x), r * pack.k.y, m * pack.k.z, 1.0);
}
`;
const CHANNEL = { r: [1, 0, 0, 0], g: [0, 1, 0, 0], b: [0, 0, 1, 0], a: [0, 0, 0, 1] };

export class ImageLoader {
  constructor(renderer) {
    this.r = renderer; this.device = renderer.device;
    this.cache = new Map();   // key -> { job: Promise<GPUTexture>, refs } (each texture() call is one use until release())
    this.sources = new Map(); // in-memory sources (GLB images): key -> Blob | Promise<Blob>
    this.list = [];           // loaded textures, for the debug API
    this.pending = 0;
    this.resolve = (u) => u;  // relative path -> URL (set by the asset library: relative to the game folder)
  }
  /** An in-memory image (a Blob, a promise of one, or raw RGBA8 pixels { width, height, data }) that refs can name as { image: key }. */
  register(key, blob) { this.sources.set(key, blob); return key; }

  /**
   * GPU texture for a ref, in a mode (albedo | color | normal | data), at most `cap` pixels on its longest side.
   * ref: { image: path, fallback?, channel? } | { orm: { ao, roughness, metallic, aoStrength, ... } } | a URL string.
   */
  texture(ref, mode = 'color', cap = 4096) {
    if (typeof ref === 'string') ref = { image: ref };
    const key = JSON.stringify([ref, mode, cap]);
    let e = this.cache.get(key);
    if (!e) {
      this.pending++;
      const t0 = performance.now();
      const job = (ref.orm ? this.compose(ref.orm, cap) : this.load(ref, mode, cap)).then((tex) => {
        tex.motor.ms = Math.round(performance.now() - t0); tex.motor.mode = mode; tex.motor.key = key;
        this.r.trackTexture(tex, tex.motor.bytes || 0);
        this.list.push(tex.motor);
        return tex;
      });
      job.finally(() => this.pending--).catch(() => {});
      job.catch(() => { if (this.cache.get(key)?.job === job) this.cache.delete(key); }); // a missing file is fetched again next time
      this.cache.set(key, e = { job, refs: 0 });
    }
    e.refs++;
    return e.job;
  }
  /** Gives back one use of a texture from texture(); the last use destroys it (asking again loads it again). */
  release(tex) {
    const key = tex?.motor?.key, e = this.cache.get(key);
    if (!e || --e.refs > 0) return;
    this.cache.delete(key);
    const i = this.list.indexOf(tex.motor); if (i >= 0) this.list.splice(i, 1);
    tex.destroy();
  }
  get busy() { return this.pending > 0; }

  async load(ref, mode, cap) {
    const url = this.url(ref.image);
    if (/\.ktx2($|[?#])/i.test(ref.image) || ref.ktx2) {
      try { return await this.loadKtx2(url, mode, cap); } catch (e) {
        if (!ref.fallback) throw e;
        warn(`${e.message}; using the fallback ${ref.fallback}`);
        const tex = await this.loadRaster(this.url(ref.fallback), mode, cap);
        tex.motor.fallbackFor = ref.image;
        return tex;
      }
    }
    return this.loadRaster(url, mode, cap);
  }
  url(path) { return this.sources.has(path) ? path : this.resolve(path); }
  async blob(url) {
    if (this.sources.has(url)) return await this.sources.get(url);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`image ${url}: HTTP ${res.status}`);
    return res.blob();
  }

  /** PNG / JPEG / WebP...: decoded by the browser (off the main thread), copied to the GPU, mips rendered on the GPU. */
  async loadRaster(url, mode, cap) {
    const blob = await this.blob(url);
    if (blob && blob.data && blob.width) return this.loadPixels(url, blob, mode);
    const opts = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }; // raw values: normal and data maps stay exact
    let bmp = await createImageBitmap(blob, opts);
    const original = [bmp.width, bmp.height], max = Math.min(cap, this.device.limits.maxTextureDimension2D);
    if (Math.max(bmp.width, bmp.height) > max) {
      const s = max / Math.max(bmp.width, bmp.height), w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
      const big = bmp; bmp = await createImageBitmap(big, { ...opts, resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }); big.close();
    }
    const { width: w, height: h } = bmp, format = SRGB[mode] ? 'rgba8unorm-srgb' : 'rgba8unorm';
    const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
    const tex = this.device.createTexture({ size: [w, h, 1], format, mipLevelCount: levels, label: url,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT });
    this.device.queue.copyExternalImageToTexture({ source: bmp }, { texture: tex, premultipliedAlpha: false }, [w, h]);
    bmp.close();
    this.mips(tex, format, mode, levels);
    tex.motor = { url, source: (blob.type || '').replace('image/', '') || 'image', width: w, height: h, original, format, levels, bytes: Math.round(w * h * 4 * 4 / 3) };
    return tex;
  }

  /** Raw RGBA8 pixels (kit.pixels, kit.bake, terrain masks): written as they are, mips rendered on the GPU. */
  loadPixels(url, px, mode) {
    const { width: w, height: h } = px, format = SRGB[mode] ? 'rgba8unorm-srgb' : 'rgba8unorm';
    const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
    const tex = this.device.createTexture({ size: [w, h, 1], format, mipLevelCount: levels, label: url,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT });
    this.device.queue.writeTexture({ texture: tex }, px.data, { bytesPerRow: w * 4, rowsPerImage: h }, [w, h, 1]);
    this.mips(tex, format, mode, levels);
    tex.motor = { url, source: 'pixels', width: w, height: h, original: [w, h], format, levels, bytes: Math.round(w * h * 4 * 4 / 3) };
    return tex;
  }

  /** KTX2: the file's own mip levels in its GPU format (levels above the cap are skipped). */
  async loadKtx2(url, mode, cap) {
    const k = await parseKtx2(await (await this.blob(url)).arrayBuffer(), url);
    if (k.feature && !this.device.features.has(k.feature)) throw new Error(`${url}: ${k.format} needs ${k.feature}, which this device does not have`);
    let first = 0; // skip levels larger than the cap while the new base stays a whole number of blocks
    while (first + 1 < k.levels.length && Math.max(k.levels[first].width, k.levels[first].height) > cap
      && k.levels[first + 1].width % k.bw === 0 && k.levels[first + 1].height % k.bh === 0) first++;
    const levels = k.levels.slice(first), base = levels[0];
    // the slot decides the color encoding: a linear file in an albedo slot is viewed as sRGB (and back) when the format allows
    const want = SRGB[mode], has = k.format.endsWith('-srgb'), pair = want !== has ? srgbPair(k.format) : null;
    if (want !== has && !pair) warn(`${url}: ${k.format} has no ${want ? 'sRGB' : 'linear'} view; used as it is in a ${mode} slot`);
    const generate = levels.length === 1 && k.bw === 1 && Math.max(base.width, base.height) > 1; // RGBA8 without mips: make them
    const count = generate ? Math.floor(Math.log2(Math.max(base.width, base.height))) + 1 : levels.length;
    const tex = this.device.createTexture({ size: [base.width, base.height, 1], format: k.format, mipLevelCount: count, label: url,
      viewFormats: pair ? [pair] : [], usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | (generate ? GPUTextureUsage.RENDER_ATTACHMENT : 0) });
    levels.forEach((l, i) => {
      const bx = Math.ceil(l.width / k.bw), by = Math.ceil(l.height / k.bh);
      this.device.queue.writeTexture({ texture: tex, mipLevel: i }, l.data, { bytesPerRow: bx * k.bytes, rowsPerImage: by }, [bx * k.bw, by * k.bh, 1]);
    });
    if (generate) this.mips(tex, k.format, mode, count);
    if (pair) tex.viewFormat = pair;
    tex.motor = { url, source: 'ktx2', width: base.width, height: base.height, format: pair || k.format, levels: count, supercompression: k.supercompression,
      bytes: levels.reduce((n, l) => n + l.data.length, 0) };
    return tex;
  }

  /** One ao/rough/metal texture from separate sources (each { image, channel }); factors baked in. */
  async compose(o, cap) {
    const srcs = await Promise.all(['ao', 'roughness', 'metallic'].map((k) => (o[k] ? this.texture(typeof o[k] === 'string' ? { image: o[k] } : o[k], 'data', cap) : null)));
    const w = Math.max(1, ...srcs.map((t) => t?.width || 1)), h = Math.max(1, ...srcs.map((t) => t?.height || 1));
    const levels = Math.floor(Math.log2(Math.max(w, h))) + 1, format = 'rgba8unorm';
    const tex = this.device.createTexture({ size: [w, h, 1], format, mipLevelCount: levels, label: 'orm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT });
    const mask = (k, i) => (srcs[i] ? CHANNEL[(typeof o[k] === 'object' && o[k].channel) || (k === 'ao' ? 'r' : k === 'roughness' ? 'g' : 'b')] : CHANNEL.r);
    const u = new Float32Array([...mask('ao', 0), ...mask('roughness', 1), ...mask('metallic', 2),
      srcs[0] ? (o.aoStrength ?? 1) : 0, o.roughnessFactor ?? 1, o.metallicFactor ?? (srcs[2] ? 1 : 0), 0]);
    const buf = this.device.createBuffer({ size: u.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(buf, 0, u);
    const white = this.r.defaults.map, view = (t) => (t || white).createView({ dimension: '2d' });
    this.draw(tex, 0, 'orm', format, [{ binding: 1, resource: this.sampler() }, { binding: 2, resource: view(srcs[0]) },
      { binding: 3, resource: view(srcs[1]) }, { binding: 4, resource: view(srcs[2]) }, { binding: 5, resource: { buffer: buf } }]);
    this.mips(tex, format, 'data', levels);
    for (const t of srcs) if (t) this.release(t); // baked into this texture (the submitted passes keep them alive until done)
    buf.destroy();
    tex.motor = { url: 'orm(' + ['ao', 'roughness', 'metallic'].filter((k, i) => srcs[i]).map((k) => k + ':' + (o[k].image || o[k])).join(', ') + ')',
      source: 'compose', width: w, height: h, format, levels, bytes: Math.round(w * h * 4 * 4 / 3) };
    return tex;
  }

  // ---------------- GPU passes ----------------
  sampler() { return this.r.gpu.sampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' }); }
  pipeline(entry, format) {
    this.pipes = this.pipes || new Map();
    const key = entry + format;
    if (!this.pipes.has(key)) {
      this.module = this.module || this.r.compile(BLIT_WGSL, 'image blit');
      const d = this.device, F = GPUShaderStage.FRAGMENT;
      this.layouts = this.layouts || {
        blit: d.createBindGroupLayout({ label: 'blit', entries: [{ binding: 0, visibility: F, texture: {} }, { binding: 1, visibility: F, sampler: {} }] }),
        orm: d.createBindGroupLayout({ label: 'orm pack', entries: [{ binding: 1, visibility: F, sampler: {} }, { binding: 2, visibility: F, texture: {} },
          { binding: 3, visibility: F, texture: {} }, { binding: 4, visibility: F, texture: {} }, { binding: 5, visibility: F, buffer: { type: 'uniform' } }] }),
      };
      const layout = d.createPipelineLayout({ bindGroupLayouts: [entry === 'orm' ? this.layouts.orm : this.layouts.blit] });
      this.pipes.set(key, d.createRenderPipeline({ label: 'image ' + entry, layout, vertex: { module: this.module, entryPoint: 'vs' },
        fragment: { module: this.module, entryPoint: entry, targets: [{ format }] }, primitive: { topology: 'triangle-list' } }));
    }
    return this.pipes.get(key);
  }
  /** Renders one level of `tex` with a fragment entry point and its bind group entries. */
  draw(tex, level, entry, format, entries, enc) {
    const own = !enc; enc = enc || this.device.createCommandEncoder({ label: 'image ' + entry });
    const pipe = this.pipeline(entry, format);
    const bg = this.device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries });
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView({ dimension: '2d', baseMipLevel: level, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    pass.setPipeline(pipe); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
    if (own) this.device.queue.submit([enc.finish()]);
  }
  /** Fills mip levels 1..n-1 from level 0 (each from the one above), filtered for the mode. */
  mips(tex, format, mode, levels) {
    if (levels < 2) return;
    const enc = this.device.createCommandEncoder({ label: 'mips' });
    for (let l = 1; l < levels; l++) {
      this.draw(tex, l, mode, format, [{ binding: 0, resource: tex.createView({ dimension: '2d', baseMipLevel: l - 1, mipLevelCount: 1 }) },
        { binding: 1, resource: this.sampler() }], enc);
    }
    this.device.queue.submit([enc.finish()]);
  }
}
