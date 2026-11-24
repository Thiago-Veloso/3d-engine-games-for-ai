import { linearColor } from '../core/math.js';
// Renderer pipelines: shader module variants and render pipelines, cached by key in `renderer.pipelines`, plus prewarm.
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { skyDrawWGSL } from './shaders/sky.js';
import { meshWGSL, terrainWGSL, shadowWGSL } from './shaders/mesh.js';
import { impostorWGSL } from './shaders/impostor.js';
import { effectWGSL } from './shaders/effects.js';
import { particlesWGSL } from './shaders/particles.js';
import { HDR, DEPTH, VERTEX_LAYOUT, GBUF, LINDEPTH, VELOCITY } from './resources.js';
import { vertexLayout } from './layouts.js';
import { castsShadow } from './visibility.js';

/** A pipeline layout key: the mesh's optional attributes ('tangent,joints,weights'), plus '+skin' when drawn skinned. */
export function splitLayout(layout = '') {
  const [a, flag] = layout.split('+');
  return { attrs: a ? a.split(',') : [], skin: flag === 'skin' };
}

export const pipelines = {
  /** Shader module for a material: the shared default, or one built from its custom hooks (cached by code). */
  // Variants: `clip` (the reflection pass's clip plane) and `alpha` (alpha test) are compiled in only where needed, so
  // opaque surfaces in the main and shadow passes have no `discard` (it disables hidden-surface removal on Apple GPUs).
  // `layout` (the mesh's optional vertex attributes, 'tangent,uv2') changes the vertex input; shadows ignore it except
  // '+skin' (drawn with the joint palette: positions, normals and tangents skinned in the vertex shader).
  // `debug` compiles a debug view variant (renderer.debug; shaders/mesh.js).
  // `pre` builds the prepass variant (gbuffer, and motion vectors with `vel`). `meshlet` pulls vertices from storage (meshlets.js).
  shaderModule(kind, mat, { clip = false, alpha = false, layout = '', debug = '', pre = false, vel = false, meshlet = false } = {}) {
    const L = splitLayout(layout);
    if (kind === 'shadow' && !mat?.shaderKey && !L.skin) return this.modules.shadow;
    if (kind === 'shadow') layout = L.skin ? 'joints,weights+skin' : '';
    const key = 'mod|' + kind + '|' + clip + '|' + alpha + '|' + layout + '|' + debug + '|' + (pre ? (vel ? 'preV' : 'pre') : '') + (meshlet ? '|ml' : '') + '|' + (mat?.shaderKey || '');
    if (!this.pipelines.has(key)) {
      const { attrs, skin } = splitLayout(layout), h = mat?.shaderKey ? (mat.layered ? { ...(mat.spec.shader || {}), layers: mat.layered } : mat.spec.shader) : undefined;
      // frame extension (grass tint, decals) when the device has it; decals only in the main view's shaded variants
      const ext = !!this.frameExt && !pre, decals = ext && !clip && alpha !== 'blend' && !['normals', 'uv', 'wire', 'overdraw'].includes(debug) && !debug.startsWith('lod');
      const opts = { clip, alpha, attrs, skin, debug, pre, vel: pre && vel, meshlet, ext, decals };
      const code = kind === 'terrain' ? terrainWGSL(h, opts) : kind === 'shadow' ? shadowWGSL(h, { skin }) : kind === 'impostor' ? impostorWGSL(h, opts) : meshWGSL(h, opts);
      const label = (mat?.shaderKey ? (mat.spec.name || 'material') + ' ' : '') + kind + (pre ? (vel ? ' prepass+motion' : ' prepass') : '') + (clip ? ' clip' : '') + (alpha ? ' alpha ' + alpha : '') + (layout ? ' ' + layout : '') + (debug ? ' debug ' + debug : '') + (meshlet ? ' meshlets' : '');
      this.pipelines.set(key, this.compile(code, label));
    }
    return this.pipelines.get(key);
  },
  // alpha: false (opaque), true (alpha test in one pass, alpha-to-coverage with MSAA), 'depth' (the alpha prepass: coverage
  // into depth only), 'equal' (shades with depth-equal after a prepass: no discard, no alpha-to-coverage), 'blend' and
  // 'blendBack' (transparent, premultiplied over, no depth write; blendBack draws only back faces, before the front ones).
  meshPipeline(kind, doubleSided, alpha, samples, mirrored, mat, layout = '', debug = '') {
    const key = `mesh|${kind}|${doubleSided}|${alpha}|${samples}|${mirrored}|${layout}|${debug}|${mat?.shaderKey || ''}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const pre = alpha === 'depth' || alpha === 'equal', blend = alpha === 'blend' || alpha === 'blendBack';
    const mod = this.shaderModule(kind, mat, { clip: mirrored, alpha: pre ? 'prepass' : blend ? 'blend' : alpha, layout, debug });
    const pm = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };
    // debug views: overdraw adds every rasterized fragment (no depth test), wire draws edge lines over the shaded scene
    const add = { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, over = debug === 'overdraw', wire = debug === 'wire';
    const p = this.device.createRenderPipeline({
      label: key, layout: this.mainPL,
      vertex: { module: mod, entryPoint: 'vs', buffers: vertexLayout(splitLayout(layout).attrs) },
      fragment: { module: mod, entryPoint: alpha === 'depth' ? 'fsDepth' : 'fs', targets: [{ format: HDR, blend: over ? { color: add, alpha: add } : blend ? { color: pm, alpha: pm } : undefined, writeMask: alpha === 'depth' ? 0 : GPUColorWrite.ALL }], constants: kind === 'terrain' ? {} : { MSAA: samples > 1 } },
      primitive: wire ? { topology: 'line-list' } : { topology: 'triangle-list', cullMode: alpha === 'blendBack' ? 'front' : blend ? 'back' : doubleSided || over ? 'none' : 'back', frontFace: mirrored ? 'cw' : 'ccw' },
      depthStencil: { format: DEPTH, depthWriteEnabled: !over && !wire && alpha !== 'equal' && !blend, depthCompare: over ? 'always' : wire ? 'greater-equal' : alpha === 'equal' ? 'equal' : 'greater' },
      multisample: { count: samples, alphaToCoverageEnabled: alpha === true && samples > 1 && !over && !wire },
    });
    this.pipelines.set(key, p); return p;
  },
  /**
   * Prepass pipeline (single sample): depth, the gbuffer (world normal, linear depth) and, with `vel`, motion vectors.
   * alphaTest: the cutout is tested here (with discard) so the main pass can shade with depth-equal.
   */
  prePipeline(kind, doubleSided, alphaTest, vel, mat, layout = '') {
    const key = `pre|${kind}|${doubleSided}|${alphaTest}|${vel}|${layout}|${mat?.shaderKey || ''}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.shaderModule(kind, mat, { alpha: alphaTest, layout, pre: true, vel });
    const p = this.device.createRenderPipeline({
      label: key, layout: this.mainPL,
      vertex: { module: mod, entryPoint: 'vs', buffers: vertexLayout(splitLayout(layout).attrs) },
      fragment: { module: mod, entryPoint: 'fsPre', targets: vel ? [{ format: GBUF }, { format: LINDEPTH }, { format: VELOCITY }] : [{ format: GBUF }, { format: LINDEPTH }] },
      primitive: { topology: 'triangle-list', cullMode: doubleSided ? 'none' : 'back', frontFace: 'ccw' },
      depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'greater' },
    });
    this.pipelines.set(key, p); return p;
  },
  shadowPipeline(alpha, mat, layout = '') {
    const key = `shadow|${alpha}|${layout}|${mat?.shaderKey || ''}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.shaderModule('shadow', mat, { layout });
    const p = this.device.createRenderPipeline({
      label: key, layout: this.shadowPL,
      vertex: { module: mod, entryPoint: 'vs', buffers: vertexLayout(splitLayout(layout).attrs) },
      fragment: alpha ? { module: mod, entryPoint: 'fsAlpha', targets: [] } : undefined,
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2.0, depthBiasClamp: 0.01 },
    });
    this.pipelines.set(key, p); return p;
  },
  skyPipeline(samples) {
    const hook = this.skyHook, hv = hook ? hook.version : 0;
    const key = `sky|${samples}|${this.q.cloudOctaves}|${hv}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = hook ? (hook.module || (hook.module = this.compile(skyDrawWGSL(hook), 'sky ' + (hook.name || 'hook')))) : this.modules.sky;
    const p = this.device.createRenderPipeline({
      label: key, layout: this.skyPL,
      vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR }], constants: { CLOUD_OCT: this.q.cloudOctaves || 6 } },
      depthStencil: { format: DEPTH, depthWriteEnabled: false, depthCompare: 'equal' }, multisample: { count: samples },
    });
    this.pipelines.set(key, p); return p;
  },
  /**
   * The game's sky content (docs/scene.md, Sky hook): { name, functions (WGSL at module scope), code (WGSL statements that
   * change `col` in direction `V`, run before the clouds), params (up to 64 floats, read as sky.user[i]; change them any
   * frame) }. null removes it. Compiles once per code; returns the hook.
   */
  setSky(hook) {
    if (hook && this.skyHook && ['code', 'functions', 'clouds', 'after'].every((k) => hook[k] === this.skyHook[k])) { hook.version = this.skyHook.version; hook.module = this.skyHook.module; }
    else if (hook) hook.version = (this.skyVersion = (this.skyVersion || 0) + 1);
    this.skyHook = hook || null;
    if (hook) { this.skyPipeline(this.mainSamples ? this.mainSamples() : 4); if (this.q.reflection > 0) this.skyPipeline(1); }
    return hook;
  },
  /** Uploads the sky hook's params (each frame). */
  writeSkyParams() {
    const h = this.skyHook, v = this.skyParamData || (this.skyParamData = new Float32Array(76));
    v.fill(0); if (h?.params) v.set(Array.from(h.params).slice(0, 64));
    const A = this.atmosphere; if (A) v.set([A.planet, A.top, 0, 0], 64);
    const env = this.lastEnv || {}, c = env.cloud || {}, tint = typeof c.color === 'string' ? linearColor(c.color) : (c.color || [1, 1, 1]);
    v.set([c.height ?? 1800, c.scale ?? 0.00035, c.opacity ?? 0.95, c.skyLight ?? 0.9, ...tint, c.silver ?? 0.25], 68);
    this.gpu.write(this.skyUser, v);
  },
  waterPipeline(samples) {
    const key = `water|${samples}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const p = this.device.createRenderPipeline({
      label: key, layout: this.waterPL,
      vertex: { module: this.modules.water, entryPoint: 'vs', buffers: VERTEX_LAYOUT },
      fragment: { module: this.modules.water, entryPoint: 'fs', targets: [{ format: HDR, blend: {
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } } }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'greater' }, multisample: { count: samples },
    });
    this.pipelines.set(key, p); return p;
  },
  /** Particle pipeline: the built-in shader, or one built from an emitter's hooks (particles.shader; cached by code). */
  particlePipeline(samples, shader) {
    const code = shader ? JSON.stringify(shader) : '';
    const key = `particles|${samples}|${code}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const pm = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };
    const mod = shader ? this.compile(particlesWGSL(shader), 'particles ' + code.slice(0, 40)) : this.modules.particles;
    const p = this.device.createRenderPipeline({
      label: key.slice(0, 80), layout: this.particlePL,
      vertex: { module: mod, entryPoint: 'vs' },
      fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: pm, alpha: pm } }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH, depthWriteEnabled: false, depthCompare: 'greater' }, multisample: { count: samples },
    });
    this.pipelines.set(key, p); return p;
  },
  postPipeline(name, format, additive = false) {
    const key = `post|${name}|${format}|${additive}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.modules[name];
    const blend = additive ? { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } } : undefined;
    const p = this.device.createRenderPipeline({
      label: key, layout: this.device.createPipelineLayout({ bindGroupLayouts: [name === 'tone' ? this.toneLayout : this.postLayout] }),
      vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format, blend }] },
    });
    this.pipelines.set(key, p); return p;
  },
  effectPipeline(fx, format) {
    const code = fx.code;
    if (!code) throw new Error('effect ' + (fx.name || '') + ' needs code (the WGSL body of effect(color, uv))');
    const key = 'fx|' + format + '|' + code;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.compile(effectWGSL(code), 'effect ' + (fx.name || ''));
    const p = this.device.createRenderPipeline({ label: key.slice(0, 40), layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.postLayout] }),
      vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] } });
    this.pipelines.set(key, p); return p;
  },

  /**
   * Compiles every pipeline a material can need (main, reflection, shadow) ahead of time, so nothing compiles mid-game.
   * Shader compilation is the usual cause of hitches, especially in Safari.
   */
  prewarm(materials) {
    const S = this.mainSamples(), F = this.features, Q = this.q;
    const prepass = (F.antialias === 'taa') || (F.ao && Q.ao) || (F.ssr && Q.ssr), shared = prepass && S === 1, vel = F.antialias === 'taa';
    for (const m of materials) for (const layout of m.layouts?.size ? m.layouts : ['']) {
      if (m.transparent) {
        for (const mode of m.doubleSided ? ['blendBack', 'blend'] : ['blend']) { this.meshPipeline(m.kind, m.doubleSided, mode, S, false, m, layout); if (Q.reflection > 0) this.meshPipeline(m.kind, m.doubleSided, mode, 1, true, m, layout); }
      } else {
        if (prepass) this.prePipeline(m.kind, m.doubleSided, m.alpha, vel, m, layout);
        if (shared) this.meshPipeline(m.kind, m.doubleSided, 'equal', S, false, m, layout);
        else if (m.alpha && this.alphaPrepass) { this.meshPipeline(m.kind, m.doubleSided, 'depth', S, false, m, layout); this.meshPipeline(m.kind, m.doubleSided, 'equal', S, false, m, layout); }
        else this.meshPipeline(m.kind, m.doubleSided, m.alpha, S, false, m, layout);
        if (Q.reflection > 0) this.meshPipeline(m.kind, m.doubleSided, m.alpha, 1, true, m, layout);
      }
      if (m.spec.meshlets && !m.transparent && !m.alpha && m.kind === 'std' && !layout.includes('+skin')) {
        if (prepass) this.meshletPipeline(m, 'pre', 1, layout, vel);
        this.meshletPipeline(m, shared ? 'equal' : 'main', S, layout, vel);
      }
      if (castsShadow(m)) this.shadowPipeline(m.alpha, m, layout);
    }
    this.prewarmGrass(S, prepass, shared, vel);
    this.skyPipeline(S); if (this.q.reflection > 0) this.skyPipeline(1);
    this.waterPipeline(S); this.particlePipeline(S);
    this.postPipeline('down', HDR); this.postPipeline('up', HDR, true); this.postPipeline('tone', this.gpu.format);
  },
};
