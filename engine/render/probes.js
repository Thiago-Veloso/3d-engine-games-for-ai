// Renderer reflection probes: cube maps baked from a point (the scene's opaque surfaces, sky and lights; no transparent
// surfaces, water or particles), prefiltered by roughness into their mips (GGX), and looked up by surfaces inside the
// probe's box with parallax correction (the box stands for the room's walls). Baked once textures are ready, one probe per
// frame, again on bake(). Methods installed on Renderer (renderer.js); `this` is the renderer.
import { m4, v3, frustumPlanes } from '../core/math.js';
import { HDR, DEPTH } from './resources.js';
import { FULLSCREEN } from './shaders/post.js';
import { warn } from '../core/validate.js';

export const MAX_PROBES = 16;
const FACES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const UPS = [[0, 1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [0, 1, 0], [0, 1, 0]];
// cube faces are rendered with x mirrored (cube map texel layout); the mirrored pipelines draw them (front faces clockwise)
const FLIP_X = new Float32Array([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

const PREFILTER_WGSL = FULLSCREEN + /* wgsl */ `
struct P { face: vec4f }; // x face, y roughness, z source size
@group(0) @binding(0) var src: texture_cube<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> U: P;
fn dirOf(face: i32, uv: vec2f) -> vec3f {
  let s = uv.x * 2.0 - 1.0; let t = uv.y * 2.0 - 1.0;
  switch face {
    case 0: { return normalize(vec3f(1.0, -t, -s)); }
    case 1: { return normalize(vec3f(-1.0, -t, s)); }
    case 2: { return normalize(vec3f(s, 1.0, t)); }
    case 3: { return normalize(vec3f(s, -1.0, -t)); }
    case 4: { return normalize(vec3f(s, -t, 1.0)); }
    default: { return normalize(vec3f(-s, -t, -1.0)); }
  }
}
fn hammersley(i: u32, n: u32) -> vec2f { var b = i; b = (b << 16u) | (b >> 16u); b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u);
  b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u); b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u);
  b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u); return vec2f(f32(i) / f32(n), f32(b) * 2.3283064365386963e-10); }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let N = dirOf(i32(U.face.x), in.uv);
  let a = U.face.y * U.face.y;
  let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(N.y) < 0.99);
  let T = normalize(cross(up, N)); let B = cross(N, T);
  var sum = vec3f(0.0); var w = 0.0;
  let n = 48u;
  for (var i = 0u; i < n; i++) {
    let xi = hammersley(i, n);
    let phi = 6.2831853 * xi.x;
    let ct = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y)); let st = sqrt(1.0 - ct * ct);
    let H = T * (st * cos(phi)) + B * (st * sin(phi)) + N * ct;
    let L = 2.0 * dot(N, H) * H - N;
    let nl = dot(N, L);
    if (nl > 0.0) {
      // filtered importance sampling: a coarser level for less likely directions (no fireflies from few samples)
      let d = (a * a - 1.0) * ct * ct + 1.0; let pdf = a * a / (3.14159 * d * d) * 0.25;
      let lod = 0.5 * log2(max(1.0 / (f32(n) * pdf) / (4.0 * 3.14159 / (6.0 * U.face.z * U.face.z)), 1.0));
      sum += textureSampleLevel(src, samp, L, lod).rgb * nl; w += nl;
    }
  }
  return vec4f(sum / max(w, 1e-4), 1.0);
}
`;

export const probes = {
  initProbes() {
    this.probes = []; this.probeCount = 0;
    this.probeBuffer = this.device.createBuffer({ size: MAX_PROBES * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'reflection probes' });
    this.prefilterLayout = this.device.createBindGroupLayout({ label: 'probe prefilter', entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }] });
    this.prefilterBuf = this.gpu.uniform(16, 'probe prefilter');
  },
  /**
   * Adds a probe: { position, size: [w, h, d] (box centered on `center`, default the position) | min / max (the box: surfaces in it use
   * the probe with full weight and parallax against its walls), blend (m of fade outside the box, default 0.5), intensity
   * (default 1) }. Returns { bake() } (bake again after the scene or
   * the light changed).
   */
  addProbe(o) {
    if (this.probes.length >= MAX_PROBES) { warn(`reflectionProbe: at most ${MAX_PROBES} probes; this one is ignored`); return { bake() {} }; }
    const c = o.center || o.position, sz = o.size || [10, 4, 10];
    const min = o.min || [c[0] - sz[0] / 2, c[1] - sz[1] / 2, c[2] - sz[2] / 2], max = o.max || [c[0] + sz[0] / 2, c[1] + sz[1] / 2, c[2] + sz[2] / 2];
    const p = { position: o.position.slice(), min, max, blend: o.blend ?? 0.5, intensity: o.intensity ?? 1, layer: this.probes.length, baked: false };
    this.probes.push(p);
    p.bake = () => { p.baked = false; };
    return p;
  },
  /** Marks every probe for baking again (after a change of time of day, quality or the scene). */
  bakeProbes() { for (const p of this.probes) p.baked = false; },
  probeStats() { return { count: this.probes.length, baked: this.probes.filter((p) => p.baked).length, size: this.probeSize || 0 }; },

  ensureProbeTexture() {
    const size = this.q.probeSize || 128, layers = Math.max(1, this.probes.length);
    if (this.probeTex && this.probeSize === size && this.probeLayers === layers) return;
    this.probeTex?.destroy(); this.probeDepth?.destroy();
    this.probeSize = size; this.probeLayers = layers;
    this.probeMips = Math.max(1, Math.log2(size) - 2);
    this.probeTex = this.device.createTexture({ size: [size, size, layers * 6], format: HDR, mipLevelCount: this.probeMips, label: 'reflection probes',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC });
    this.probeCubeView = this.probeTex.createView({ dimension: 'cube-array' });
    this.probeDepth = this.device.createTexture({ size: [size, size], format: DEPTH, usage: GPUTextureUsage.RENDER_ATTACHMENT, label: 'probe depth' });
    for (const p of this.probes) p.baked = false;
    this.frameBindGroups = null;
  },
  /** Bakes the next probe that needs it (one per frame), once textures and images have loaded. Called after a frame. */
  updateProbes(world) {
    if (!this.probes?.length || this.skip.has('probes')) { this.probeCount = this.skip.has('probes') ? 0 : this.probeCount; return; }
    const p = this.probes.find((x) => !x.baked);
    if (!p) { this.probeCount = this.probes.length; this.writeProbes(); return; }
    if (this.textures.busy || this.images?.busy || !this.lastFrame) return;
    this.ensureProbeTexture();
    if (!this.frameBindGroups) this.makeFrameBindGroups();
    this.bakeProbe(p);
    p.baked = true;
    this.writeProbes();
  },
  writeProbes() {
    const baked = this.probes.filter((p) => p.baked), d = new Float32Array(Math.max(1, baked.length) * 16);
    baked.forEach((p, i) => d.set([...this.toRender(p.min), p.intensity, ...this.toRender(p.max), p.blend, ...this.toRender(p.position), p.layer, 0, 0, 0, 0], i * 16)); // render space
    this.gpu.write(this.probeBuffer, d);
    this.probeCount = baked.length;
  },
  bakeProbe(p) {
    const f = this.lastFrame, S = this.probeSize, stats = { draws: 0, triangles: 0, instances: 0 }, pos = this.toRender(p.position);
    const proj = m4.mul(FLIP_X, m4.perspectiveRevInf(Math.PI / 2, 1, 0.05));
    for (let face = 0; face < 6; face++) {
      const view = m4.lookAt(pos, v3.add(pos, FACES[face]), UPS[face]), vp = m4.mul(proj, view);
      const cullVP = m4.mul(m4.perspective(Math.PI / 2, 1, 0.05, f.env.drawDistance || 3000), view);
      this.gpu.write(this.frameProbe, this.frameData(f.env, vp, view, pos, f.sunDir, f.sunCol, f.cascades, null, { probes: false }));
      const enc = this.device.createCommandEncoder();
      const pass = enc.beginRenderPass({ label: 'probe face', colorAttachments: [{ view: this.probeTex.createView({ dimension: '2d', baseArrayLayer: p.layer * 6 + face, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }),
        loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }], depthStencilAttachment: { view: this.probeDepth.createView(), depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' } });
      pass.setBindGroup(0, this.frameBindGroups.probe);
      const planes = frustumPlanes(cullVP);
      const list = this.cull({ pass: 'reflection', planes, camPos: pos, filter: (m) => !m.transparent && m.spec.reflect !== false });
      this.drawList(pass, list, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, m.alpha, 1, true, m, mesh.layout), stats, 'probes');
      if (!f.env.background) { pass.setPipeline(this.skyPipeline(1)); pass.setBindGroup(0, this.frameBindGroups.probe); pass.setBindGroup(1, this.skyBG); pass.draw(3); }
      pass.end();
      this.device.queue.submit([enc.finish()]);
    }
    // prefilter: each mip from the one above, for the roughness that mip stands for
    const enc = this.device.createCommandEncoder();
    if (!this.prefilterPipe) {
      const mod = this.compile(PREFILTER_WGSL, 'probe prefilter');
      this.prefilterPipe = this.device.createRenderPipeline({ label: 'probe prefilter', layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.prefilterLayout] }),
        vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR }] } });
    }
    const bufs = [];
    for (let m = 1; m < this.probeMips; m++) {
      const src = this.probeTex.createView({ dimension: 'cube', baseArrayLayer: p.layer * 6, arrayLayerCount: 6, baseMipLevel: m - 1, mipLevelCount: 1 });
      for (let face = 0; face < 6; face++) {
        const buf = this.gpu.uniform(16, 'prefilter'); bufs.push(buf);
        this.gpu.write(buf, new Float32Array([face, m / (this.probeMips - 1), S >> (m - 1), 0]));
        const bg = this.device.createBindGroup({ layout: this.prefilterLayout, entries: [{ binding: 0, resource: src }, { binding: 1, resource: this.samplerClamp }, { binding: 2, resource: { buffer: buf } }] });
        const pass = enc.beginRenderPass({ label: 'probe prefilter', colorAttachments: [{ view: this.probeTex.createView({ dimension: '2d', baseArrayLayer: p.layer * 6 + face, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
        pass.setPipeline(this.prefilterPipe); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
      }
    }
    this.device.queue.submit([enc.finish()]);
    setTimeout(() => bufs.forEach((b) => b.destroy()), 2000);
  },
};
