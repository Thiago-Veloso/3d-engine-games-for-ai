// Block compression of texture sets on the GPU (opt-in: scene.rendering({ textures: { compress: true } }), docs/assets.md
// "Texture resolution and memory"): a compute pass encodes every 4x4 block of every layer and mip level, then the blocks
// are copied into BC textures, a quarter of the memory of RGBA8. albedo -> bc3-rgba-unorm-srgb (BC1 color in sRGB plus a
// BC4 alpha for cutouts), normal -> bc5-rg-unorm (x and y; the shaders rebuild z), orm -> bc3-rgba-unorm (ao, roughness
// with 6 bits in green, metallic; height in the BC4 alpha). BC is in every desktop browser (Chrome, Edge, Safari and
// Firefox on Macs and PCs); without the feature (phones: ASTC/ETC2 only) sets stay RGBA8.
//
// Encoder: BC1 endpoints along the principal axis of the block's colors (power iteration), inset by 1/16 of the range,
// nearest of the four palette colors; BC4 endpoints at the channel's min and max, nearest of eight levels.
const ENCODE_WGSL = /* wgsl */ `
struct Params { blocksX: u32, blocksY: u32, rowWords: u32, mode: u32 }; // mode 0: BC3 (rgba), 1: BC5 (rg)
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> words: array<u32>;
@group(0) @binding(2) var<uniform> P: Params;

fn put3(w: ptr<function, vec2u>, i: u32, idx: u32) {
  let b = 16u + i * 3u;
  if (b + 3u <= 32u) { (*w).x |= idx << b; }
  else if (b >= 32u) { (*w).y |= idx << (b - 32u); }
  else { (*w).x |= idx << b; (*w).y |= idx >> (32u - b); }
}
fn bc4(v: array<f32, 16>) -> vec2u {
  var vv = v;
  var mn = 1.0; var mx = 0.0;
  for (var i = 0; i < 16; i++) { mn = min(mn, vv[i]); mx = max(mx, vv[i]); }
  let e0 = u32(round(clamp(mx, 0.0, 1.0) * 255.0)); let e1 = u32(round(clamp(mn, 0.0, 1.0) * 255.0));
  var w = vec2u(e0 | (e1 << 8u), 0u);
  if (e0 > e1) {
    let f0 = f32(e0) / 255.0; let f1 = f32(e1) / 255.0;
    for (var i = 0u; i < 16u; i++) {
      let k = u32(round(clamp((vv[i] - f1) / (f0 - f1), 0.0, 1.0) * 7.0));
      var idx = 8u - k; if (k == 7u) { idx = 0u; } if (k == 0u) { idx = 1u; }
      put3(&w, i, idx);
    }
  }
  return w;
}
fn q565(c: vec3f) -> u32 { let q = vec3u(round(clamp(c, vec3f(0.0), vec3f(1.0)) * vec3f(31.0, 63.0, 31.0))); return (q.x << 11u) | (q.y << 5u) | q.z; }
fn d565(q: u32) -> vec3f { return vec3f(f32(q >> 11u) / 31.0, f32((q >> 5u) & 63u) / 63.0, f32(q & 31u) / 31.0); }
fn bc1(c: array<vec3f, 16>) -> vec2u {
  var cc = c;
  var mean = vec3f(0.0);
  for (var i = 0; i < 16; i++) { mean += cc[i]; }
  mean /= 16.0;
  var xx = 0.0; var xy = 0.0; var xz = 0.0; var yy = 0.0; var yz = 0.0; var zz = 0.0;
  for (var i = 0; i < 16; i++) { let d = cc[i] - mean; xx += d.x * d.x; xy += d.x * d.y; xz += d.x * d.z; yy += d.y * d.y; yz += d.y * d.z; zz += d.z * d.z; }
  let C = mat3x3f(xx, xy, xz, xy, yy, yz, xz, yz, zz);
  var axis = vec3f(0.577, 0.577, 0.577);
  for (var k = 0; k < 6; k++) { let a = C * axis; let l = length(a); if (l < 1e-9) { break; } axis = a / l; }
  var t0 = 1e9; var t1 = -1e9;
  for (var i = 0; i < 16; i++) { let t = dot(cc[i] - mean, axis); t0 = min(t0, t); t1 = max(t1, t); }
  let inset = (t1 - t0) / 16.0;
  var q0 = q565(mean + axis * (t1 - inset)); var q1 = q565(mean + axis * (t0 + inset));
  if (q0 < q1) { let s = q0; q0 = q1; q1 = s; }
  var w = vec2u(q0 | (q1 << 16u), 0u);
  if (q0 == q1) { return w; }
  let p0 = d565(q0); let p1 = d565(q1);
  let pal = array<vec3f, 4>(p0, p1, (2.0 * p0 + p1) / 3.0, (p0 + 2.0 * p1) / 3.0);
  for (var i = 0u; i < 16u; i++) {
    var best = 0u; var bd = 1e9;
    for (var j = 0u; j < 4u; j++) { let d = cc[i] - pal[j]; let e = dot(d * d, vec3f(0.3, 0.59, 0.11)); if (e < bd) { bd = e; best = j; } }
    w.y |= best << (2u * i);
  }
  return w;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= P.blocksX || g.y >= P.blocksY) { return; }
  let dim = vec2i(textureDimensions(src));
  var rgb: array<vec3f, 16>; var a: array<f32, 16>; var r: array<f32, 16>; var gg: array<f32, 16>;
  for (var i = 0; i < 16; i++) {
    let q = min(vec2i(g.xy * 4u) + vec2i(i % 4, i / 4), dim - 1);
    let c = textureLoad(src, q, 0);
    rgb[i] = c.rgb; a[i] = c.a; r[i] = c.r; gg[i] = c.g;
  }
  let o = g.y * P.rowWords + g.x * 4u;
  var lo: vec2u; var hi: vec2u;
  if (P.mode == 0u) { lo = bc4(a); hi = bc1(rgb); } else { lo = bc4(r); hi = bc4(gg); }
  words[o] = lo.x; words[o + 1u] = lo.y; words[o + 2u] = hi.x; words[o + 3u] = hi.y;
}
`;

const FORMATS = { albedo: ['bc3-rgba-unorm-srgb', 0, 'rgba8unorm'], normal: ['bc5-rg-unorm', 1], orm: ['bc3-rgba-unorm', 0] };

export class TextureCompressor {
  constructor(renderer) { this.r = renderer; this.device = renderer.device; }
  get supported() { return this.device.features.has('texture-compression-bc'); }
  pipeline() {
    if (!this._pipe) {
      const module = this.r.compile(ENCODE_WGSL, 'texture block compression');
      this._pipe = this.device.createComputePipeline({ label: 'texture block compression', layout: 'auto', compute: { module, entryPoint: 'main' } });
    }
    return this._pipe;
  }
  /**
   * A compressed copy of a set { albedo, normal, orm, size, layers } (RGBA8 2d arrays with full mips). Resolves to the new
   * set (the RGBA8 one is destroyed) once the GPU has finished; the caller's sharing and counting stay the same.
   */
  async compress(t, label = '') {
    const d = this.device, size = t.size, n = t.layers, levels = Math.floor(Math.log2(size)) + 1, pipe = this.pipeline();
    const bytes = Math.round(size * size * n * 4 / 3); // one byte per texel (16 per 4x4 block) with mips
    const blocks0 = Math.ceil(size / 4), row0 = Math.ceil(blocks0 * 16 / 256) * 256;
    const scratch = d.createBuffer({ size: row0 * blocks0, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC, label: 'block scratch' });
    const out = { size, layers: n, compressed: true };
    const enc = d.createCommandEncoder({ label: 'compress ' + label }), uniforms = [];
    for (const key of ['albedo', 'normal', 'orm']) {
      const [format, mode, view] = FORMATS[key];
      const dst = this.r.trackTexture(d.createTexture({ size: [size, size, n], format, mipLevelCount: levels, label: label + ' ' + key + ' ' + format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }), bytes);
      for (let layer = 0; layer < n; layer++) for (let l = 0; l < levels; l++) {
        const w = Math.max(1, size >> l), bx = Math.ceil(w / 4), row = Math.ceil(bx * 16 / 256) * 256;
        const u = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        d.queue.writeBuffer(u, 0, new Uint32Array([bx, bx, row / 4, mode])); uniforms.push(u);
        const bg = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
          { binding: 0, resource: t[key].createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: l, mipLevelCount: 1, ...(view ? { format: view } : {}) }) },
          { binding: 1, resource: { buffer: scratch } }, { binding: 2, resource: { buffer: u } }] });
        const pass = enc.beginComputePass();
        pass.setPipeline(pipe); pass.setBindGroup(0, bg); pass.dispatchWorkgroups(Math.ceil(bx / 8), Math.ceil(bx / 8)); pass.end();
        enc.copyBufferToTexture({ buffer: scratch, bytesPerRow: row, rowsPerImage: bx }, { texture: dst, mipLevel: l, origin: [0, 0, layer] }, [bx * 4, bx * 4, 1]);
      }
      out[key] = dst;
    }
    d.queue.submit([enc.finish()]);
    await d.queue.onSubmittedWorkDone();
    scratch.destroy(); for (const u of uniforms) u.destroy();
    for (const k of ['albedo', 'normal', 'orm']) t[k].destroy();
    return out;
  }
}
