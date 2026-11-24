// Renderer impostors (docs/rendering.md "Impostors"): an asset's far copies drawn as one camera-facing quad textured from an
// octahedral atlas baked from the asset itself (albedo with coverage, object-space normals, depth; full mips), crossfaded
// with the real parts over a distance band by a screen-door dither (complementary on both sides). The bake renders the
// asset's parts with the engine's own albedo and normal debug variants from N x N directions (shaders/impostor.js has the
// shared mapping), once its materials are ready, after a frame (the frame bindings must exist). Static copies only.
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { FRAME_FLOATS } from './shaders/common.js';
import { HDR, DEPTH } from './resources.js';
import { mipCount } from '../assets/texgen.js';
import { m4 } from '../core/math.js';
import { warn } from '../core/validate.js';

export const IMPOSTOR_DEFAULTS = { distance: 60, fade: 0.2, frames: 8, size: 1024, hemisphere: true, roughness: 0.8, translucency: null, translucencyColor: null, specular: 0.4 };

// the bake's last pass: atlas texels from the views (albedo stored as its sRGB bytes, coverage in alpha; normal; depth in the
// orm's alpha), with empty texels filled from the nearest covered one in the same view so filtering and mips never bleed dark
const CONVERT_WGSL = /* wgsl */ `
@group(0) @binding(0) var colA: texture_2d<f32>;
@group(0) @binding(1) var colN: texture_2d<f32>;
@group(0) @binding(2) var colD: texture_2d<f32>;
@group(0) @binding(3) var<uniform> P: vec4f; // x view size (px)
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return vec4f(p * 2.0 - 1.0, 0.0, 1.0); }
struct Out { @location(0) a: vec4f, @location(1) n: vec4f, @location(2) o: vec4f };
@fragment fn fs(@builtin(position) pos: vec4f) -> Out {
  let p = vec2i(pos.xy); let T = i32(P.x);
  let t0 = (p / T) * T;
  var q = p; var found = textureLoad(colA, p, 0).a > 0.5;
  for (var r = 1; r <= 8 && !found; r++) {
    for (var k = 0; k < 8 && !found; k++) {
      let dir = array<vec2i, 8>(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1), vec2i(1, 1), vec2i(-1, 1), vec2i(1, -1), vec2i(-1, -1))[k];
      let c = clamp(p + dir * r, t0, t0 + vec2i(T - 1));
      if (textureLoad(colA, c, 0).a > 0.5) { q = c; found = true; }
    }
  }
  let cover = select(0.0, 1.0, textureLoad(colA, p, 0).a > 0.5);
  var o: Out;
  o.a = vec4f(clamp(textureLoad(colA, q, 0).rgb, vec3f(0.0), vec3f(1.0)), cover);
  o.n = vec4f(clamp(textureLoad(colN, q, 0).rgb, vec3f(0.0), vec3f(1.0)), 1.0);
  o.o = vec4f(1.0, 1.0, 0.0, select(0.5, textureLoad(colD, q, 0).r, found));
  return o;
}`;
const DEPTH_WGSL = /* wgsl */ `
@group(0) @binding(0) var dep: texture_depth_2d;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return vec4f(p * 2.0 - 1.0, 0.0, 1.0); }
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f { return vec4f(textureLoad(dep, vec2i(pos.xy), 0), 0.0, 0.0, 1.0); }`;

// JS mirror of shaders/impostor.js octDir / viewRight
function octDir(u, v, hemi) {
  const ex = u * 2 - 1, ey = v * 2 - 1;
  let n;
  if (hemi) { const px = (ex + ey) / 2, pz = (ex - ey) / 2; n = [px, 1 - Math.abs(px) - Math.abs(pz), pz]; }
  else {
    n = [ex, 1 - Math.abs(ex) - Math.abs(ey), ey];
    if (n[1] < 0) { const tx = n[0], tz = n[2]; n = [(1 - Math.abs(tz)) * (tx >= 0 ? 1 : -1), n[1], (1 - Math.abs(tx)) * (tz >= 0 ? 1 : -1)]; }
  }
  const l = Math.hypot(...n); return n.map((x) => x / l);
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const viewRight = (d) => norm(cross(Math.abs(d[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0], d));

export const impostors = {
  initImpostors() { this.impostorQueue = []; this.impostorList = []; this.impostorBaking = false; },

  /**
   * Gives an asset an impostor (scene.impostor): its static copies beyond `distance` are drawn as the impostor. The bake
   * runs after a frame, once the asset's materials are ready; returns a promise of the impostor record.
   */
  addImpostor(asset, opts = {}) {
    const o = { ...IMPOSTOR_DEFAULTS, ...opts };
    o.frames = Math.max(2, Math.min(32, Math.round(o.frames)));
    const rec = { asset, opts: o };
    rec.ready = new Promise((res, rej) => { rec.resolve = res; rec.reject = rej; });
    rec.ready.catch(() => {}); // a failed bake warns; games need not await it
    this.impostorQueue.push(rec);
    return rec;
  },
  impostorStats() { return { assets: this.impostorList.length, pending: this.impostorQueue.length + (this.impostorBaking ? 1 : 0), list: this.impostorList.map((r) => ({ asset: r.asset.name, distance: r.opts.distance, frames: r.opts.frames, size: r.size })) }; },

  /** After a frame: bakes the first queued impostor whose materials are ready. */
  updateImpostors() {
    if (this.impostorBaking || !this.impostorQueue.length || !this.frameBindGroups) return;
    const rec = this.impostorQueue.shift();
    this.impostorBaking = true;
    const parts = rec.asset.parts.filter((p) => p.mesh && p.material && !p.material.transparent);
    Promise.all(parts.map((p) => p.material.ready)).then(() => this.bakeImpostor(rec, parts)).then(() => {
      this.impostorBaking = false; this.impostorList.push(rec); rec.resolve(rec);
    }).catch((e) => { this.impostorBaking = false; warn(`impostor of "${rec.asset.name}": ${e.message || e}`); rec.reject(e); });
  },

  async bakeImpostor(rec, parts) {
    const d = this.device, o = rec.opts, U = GPUTextureUsage, N = o.frames, hemi = o.hemisphere !== false;
    const T = Math.max(16, Math.floor(Math.min(o.size, 4096) / N)), S = T * N;
    // bounds of the parts (object space): the sphere around their boxes
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (const p of parts) { const b = p.mesh.bounds; for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], b.center[k] - b.radius); mx[k] = Math.max(mx[k], b.center[k] + b.radius); } }
    const c = [0, 1, 2].map((k) => (mn[k] + mx[k]) / 2);
    let R = 0;
    for (const p of parts) { const b = p.mesh.bounds; R = Math.max(R, Math.hypot(b.center[0] - c[0], b.center[1] - c[1], b.center[2] - c[2]) + b.radius); }
    R = Math.min(R, Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2) * 1.02;
    const tex = (format, label, extra = {}) => d.createTexture({ size: [S, S, 1], format, mipLevelCount: mipCount(S), usage: U.TEXTURE_BINDING | U.RENDER_ATTACHMENT | U.COPY_SRC, label, ...extra });
    const atlas = { albedo: tex('rgba8unorm-srgb', 'impostor albedo', { viewFormats: ['rgba8unorm'] }), normal: tex('rgba8unorm', 'impostor normal'), orm: tex('rgba8unorm', 'impostor depth') };
    const bytes = S * S * 4 * 4 / 3;
    for (const t of Object.values(atlas)) this.trackTexture(t, bytes);
    const tmp = (format, label, usage = U.RENDER_ATTACHMENT | U.TEXTURE_BINDING) => d.createTexture({ size: [S, S], format, usage, label });
    const colA = tmp(HDR, 'impostor bake albedo'), colN = tmp(HDR, 'impostor bake normal'), colD = tmp(HDR, 'impostor bake depth'), depth = tmp(DEPTH, 'impostor bake z');
    const ident = this.gpu.buffer(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), GPUBufferUsage.STORAGE, 'impostor bake instance');
    const ubuf = this.gpu.uniform(FRAME_FLOATS * 4, 'impostor bake frame');
    const bg = this.frameBindGroup(ubuf, { probe: true }, ident);
    const env = { ...(this.lastFrame?.env || {}), wind: { strength: 0, gust: 0 } };
    const depthPipe = this.impostorPipe('depth', DEPTH_WGSL, [{ format: HDR }]);
    const depthBG = d.createBindGroup({ layout: depthPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: depth.createView() }] });
    const draw = (pass, debug) => {
      pass.setBindGroup(0, bg);
      for (const p of parts) {
        const m = p.material, mesh = p.mesh;
        pass.setPipeline(this.meshPipeline(m.kind, m.doubleSided, m.alpha, 1, false, m, mesh.layout, debug));
        pass.setBindGroup(1, m.bindGroup); pass.setVertexBuffer(0, mesh.vb); pass.setIndexBuffer(mesh.ib, 'uint32');
        pass.drawIndexed(mesh.indexCount, 1, 0, 0, 0);
      }
    };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const dir = octDir(i / (N - 1), j / (N - 1), hemi), right = viewRight(dir), up = cross(dir, right), eye = c.map((x, k) => x + dir[k] * 2 * R);
      const view = new Float32Array([right[0], up[0], dir[0], 0, right[1], up[1], dir[1], 0, right[2], up[2], dir[2], 0, -dot(right, eye), -dot(up, eye), -dot(dir, eye), 1]);
      const proj = new Float32Array([1 / R, 0, 0, 0, 0, 1 / R, 0, 0, 0, 0, 1 / (2 * R), 0, 0, 0, 1.5, 1]);
      const vp = m4.mul(proj, view);
      this.gpu.write(ubuf, this.frameData(env, vp, view, eye, [0, 1, 0], [0, 0, 0], { list: [] }, null, { probes: false, dirs: false }));
      const enc = d.createCommandEncoder({ label: 'impostor bake' });
      const first = i === 0 && j === 0;
      for (const [target, debug] of [[colA, 'albedo'], [colN, 'normals']]) {
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: first ? 'clear' : 'load', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
          depthStencilAttachment: { view: depth.createView(), depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store' } });
        pass.setViewport(i * T, j * T, T, T, 0, 1); pass.setScissorRect(i * T, j * T, T, T);
        draw(pass, debug);
        pass.end();
      }
      const dp = enc.beginRenderPass({ colorAttachments: [{ view: colD.createView(), loadOp: first ? 'clear' : 'load', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
      dp.setViewport(i * T, j * T, T, T, 0, 1); dp.setScissorRect(i * T, j * T, T, T);
      dp.setPipeline(depthPipe); dp.setBindGroup(0, depthBG); dp.draw(3); dp.end();
      d.queue.submit([enc.finish()]);
    }
    // atlas level 0 from the views, then mips (texgen's arithmetic: albedo coverage grows with distance, normals renormalized)
    const convert = this.impostorPipe('convert', CONVERT_WGSL, [{ format: 'rgba8unorm' }, { format: 'rgba8unorm' }, { format: 'rgba8unorm' }]);
    const pbuf = this.gpu.uniform(16, 'impostor convert'); this.gpu.write(pbuf, new Float32Array([T, 0, 0, 0]));
    const cbg = d.createBindGroup({ layout: convert.getBindGroupLayout(0), entries: [{ binding: 0, resource: colA.createView() }, { binding: 1, resource: colN.createView() },
      { binding: 2, resource: colD.createView() }, { binding: 3, resource: { buffer: pbuf } }] });
    const lv = (t, f) => t.createView({ dimension: '2d', baseArrayLayer: 0, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1, ...(f ? { format: f } : {}) });
    const enc = d.createCommandEncoder({ label: 'impostor atlas' });
    const pass = enc.beginRenderPass({ colorAttachments: [lv(atlas.albedo, 'rgba8unorm'), lv(atlas.normal), lv(atlas.orm)].map((view) => ({ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] })) });
    pass.setPipeline(convert); pass.setBindGroup(0, cbg); pass.draw(3); pass.end();
    this.texgen.mips(enc, atlas, 0, S);
    d.queue.submit([enc.finish()]);
    await d.queue.onSubmittedWorkDone();
    for (const t of [colA, colN, colD, depth]) t.destroy();
    ident.destroy(); ubuf.destroy(); pbuf.destroy();
    // the quad and its material: the impostor kind, the atlas as its texture set; parameters in its user floats
    const leaf = parts.find((p) => (p.material.spec.translucency || 0) > 0)?.material.spec;
    const spec = { name: (rec.asset.name || 'asset') + ' impostor', alphaTest: 0.5, doubleSided: true, castShadow: false, lod: false,
      roughness: o.roughness, specular: o.specular, translucency: o.translucency ?? leaf?.translucency ?? 0, translucencyColor: o.translucencyColor ?? leaf?.translucencyColor,
      params: [N, R, hemi ? 1 : 0, o.fade, c[0], c[1], c[2], Math.round(o.distance)] };
    const mat = this.createMaterial(spec);
    mat.kind = 'impostor';
    mat.textures = [atlas.albedo, atlas.normal, atlas.orm]; mat.hasTexture = true;
    mat.holds.push(() => Object.values(atlas).forEach((t) => t.destroy()));
    this.bindMaterial(mat, atlas.albedo, atlas.normal, atlas.orm); this.writeMaterial(mat);
    const verts = new Float32Array([-1, -1, 0, 0, 0, 1, 0, 1, 1, 1, 1, 0, 1, -1, 0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 0, -1, 1, 0, 0, 0, 1, 0, 0, 1, 1, 1, 0]);
    const mesh = this.createMesh({ vertices: verts, indices: new Uint32Array([0, 1, 2, 0, 2, 3]), triangles: 2, bounds: { center: c, radius: R * 1.05 } }, spec.name);
    rec.size = S;
    rec.asset.impostor = { distance: o.distance, fade: o.fade, part: { mesh, material: mat }, encoded: Math.round(o.distance) + Math.min(0.99, Math.max(0.01, o.fade)) };
    if (this.prewarmList) this.prewarm([mat]);
    this.rebuildPending = true; // the asset's static copies regroup with the impostor part
  },
  impostorPipe(name, code, targets) {
    const key = 'impostor bake|' + name;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.compile(code, 'impostor ' + name);
    const p = this.device.createRenderPipeline({ label: key, layout: 'auto', vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets } });
    this.pipelines.set(key, p); return p;
  },
};
