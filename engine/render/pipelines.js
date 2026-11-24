// Renderer pipelines: shader module variants and render pipelines, cached by key in `renderer.pipelines`, plus prewarm.
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { meshWGSL, terrainWGSL, shadowWGSL } from './shaders/mesh.js';
import { effectWGSL } from './shaders/effects.js';
import { HDR, DEPTH, VERTEX_LAYOUT } from './resources.js';
import { vertexLayout } from './layouts.js';

export const pipelines = {
  /** Shader module for a material: the shared default, or one built from its custom hooks (cached by code). */
  // Variants: `clip` (the reflection pass's clip plane) and `alpha` (alpha test) are compiled in only where needed, so
  // opaque surfaces in the main and shadow passes have no `discard` (it disables hidden-surface removal on Apple GPUs).
  // `layout` (the mesh's optional vertex attributes, 'tangent,uv2') changes the vertex input; shadows ignore it.
  shaderModule(kind, mat, { clip = false, alpha = false, layout = '' } = {}) {
    if (kind === 'shadow' && !mat?.shaderKey) return this.modules.shadow;
    if (kind === 'shadow') layout = '';
    const key = 'mod|' + kind + '|' + clip + '|' + alpha + '|' + layout + '|' + (mat?.shaderKey || '');
    if (!this.pipelines.has(key)) {
      const h = mat?.shaderKey ? mat.spec.shader : undefined, opts = { clip, alpha, attrs: layout ? layout.split(',') : [] };
      const code = kind === 'terrain' ? terrainWGSL(h, opts) : kind === 'shadow' ? shadowWGSL(h) : meshWGSL(h, opts);
      const label = (mat?.shaderKey ? (mat.spec.name || 'material') + ' ' : '') + kind + (clip ? ' clip' : '') + (alpha ? ' alpha' : '') + (layout ? ' ' + layout : '');
      const mod = this.device.createShaderModule({ code, label });
      mod.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`[${label} shader] ${m.lineNum}:${m.linePos} ${m.message}`); });
      this.pipelines.set(key, mod);
    }
    return this.pipelines.get(key);
  },
  meshPipeline(kind, doubleSided, alpha, samples, mirrored, mat, layout = '') {
    const key = `mesh|${kind}|${doubleSided}|${alpha}|${samples}|${mirrored}|${layout}|${mat?.shaderKey || ''}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.shaderModule(kind, mat, { clip: mirrored, alpha, layout });
    const p = this.device.createRenderPipeline({
      label: key, layout: this.mainPL,
      vertex: { module: mod, entryPoint: 'vs', buffers: vertexLayout(layout ? layout.split(',') : []) },
      fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR }], constants: kind === 'terrain' ? {} : { MSAA: samples > 1 } },
      primitive: { topology: 'triangle-list', cullMode: doubleSided ? 'none' : 'back', frontFace: mirrored ? 'cw' : 'ccw' },
      depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'greater' },
      multisample: { count: samples, alphaToCoverageEnabled: alpha && samples > 1 },
    });
    this.pipelines.set(key, p); return p;
  },
  shadowPipeline(alpha, mat, layout = '') {
    const key = `shadow|${alpha}|${layout}|${mat?.shaderKey || ''}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const mod = this.shaderModule('shadow', mat);
    const p = this.device.createRenderPipeline({
      label: key, layout: this.shadowPL,
      vertex: { module: mod, entryPoint: 'vs', buffers: vertexLayout(layout ? layout.split(',') : []) },
      fragment: alpha ? { module: mod, entryPoint: 'fsAlpha', targets: [] } : undefined,
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2.0, depthBiasClamp: 0.01 },
    });
    this.pipelines.set(key, p); return p;
  },
  skyPipeline(samples) {
    const key = `sky|${samples}|${this.q.cloudOctaves}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const p = this.device.createRenderPipeline({
      label: key, layout: this.skyPL,
      vertex: { module: this.modules.sky, entryPoint: 'vs' }, fragment: { module: this.modules.sky, entryPoint: 'fs', targets: [{ format: HDR }], constants: { CLOUD_OCT: this.q.cloudOctaves || 6 } },
      depthStencil: { format: DEPTH, depthWriteEnabled: false, depthCompare: 'equal' }, multisample: { count: samples },
    });
    this.pipelines.set(key, p); return p;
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
  particlePipeline(samples) {
    const key = `particles|${samples}`;
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const pm = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };
    const p = this.device.createRenderPipeline({
      label: key, layout: this.particlePL,
      vertex: { module: this.modules.particles, entryPoint: 'vs' },
      fragment: { module: this.modules.particles, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: pm, alpha: pm } }] },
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
    const mod = this.device.createShaderModule({ code: effectWGSL(code), label: 'effect ' + (fx.name || '') });
    mod.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`[effect ${fx.name || ''}] ${m.lineNum}:${m.linePos} ${m.message}`); });
    const p = this.device.createRenderPipeline({ label: key.slice(0, 40), layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.postLayout] }),
      vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] } });
    this.pipelines.set(key, p); return p;
  },

  /**
   * Compiles every pipeline a material can need (main, reflection, shadow) ahead of time, so nothing compiles mid-game.
   * Shader compilation is the usual cause of hitches, especially in Safari.
   */
  prewarm(materials) {
    const S = this.q.msaa;
    for (const m of materials) for (const layout of m.layouts?.size ? m.layouts : ['']) {
      this.meshPipeline(m.kind, m.doubleSided, m.alpha, S, false, m, layout);
      if (this.q.reflection > 0) this.meshPipeline(m.kind, m.doubleSided, m.alpha, 1, true, m, layout);
      if (m.spec.castShadow !== false) this.shadowPipeline(m.alpha, m, layout);
    }
    this.skyPipeline(S); if (this.q.reflection > 0) this.skyPipeline(1);
    this.waterPipeline(S); this.particlePipeline(S);
    this.postPipeline('down', HDR); this.postPipeline('up', HDR, true); this.postPipeline('tone', this.gpu.format);
  },
};
