import { linearColor } from '../core/math.js';
import { skyDrawWGSL } from './shaders/sky.js';
import { CLOUD_DEFAULTS } from './sky.js';
import { meshWGSL, terrainWGSL, shadowWGSL } from './shaders/mesh.js';
import { impostorWGSL } from './shaders/impostor.js';
import { effectWGSL } from './shaders/effects.js';
import { particlesWGSL } from './shaders/particles.js';
import { HDR, DEPTH, VERTEX_LAYOUT, GBUF, LINDEPTH, VELOCITY } from './resources.js';
import { drawLayout, slotInput } from './layouts.js';
import { castsShadow } from './visibility.js';
import { reportError } from '../core/validate.js';

export function splitLayout(layout = '') {
  const [a, flag] = layout.split('+');
  return { attrs: a ? a.split(',') : [], skin: flag === 'skin' };
}

export const pipelines = {
  pipe(key, build, essential) {
    const have = this.pipelines.get(key);
    if (have) return have;
    const C = this.compiles || (this.compiles = { async: 0, sync: 0, syncAfterReady: 0, asyncMs: 0, pending: new Map(), lastSync: [] });
    const pending = C.pending.has(key);
    if (this.warming) { if (!pending) this.compileAsync(key, build); return null; }
    if (essential || this.asyncPipelines === false || !this.live?.() || this.toolRender) {
      const p = this.device.createRenderPipeline(build());
      this.pipelines.set(key, p); C.sync++;
      if (this.pipelinesReady) { C.syncAfterReady++; C.lastSync.push(key.slice(0, 80)); if (C.lastSync.length > 8) C.lastSync.shift(); }
      return p;
    }
    if (!pending) this.compileAsync(key, build);
    return null;
  },
  compileAsync(key, build) {
    const C = this.compiles, Q = C.queue || (C.queue = []);
    C.pending.set(key, new Promise((resolve) => { Q.push({ key, build, resolve }); this.pumpCompiles(); }));
  },
  pumpCompiles() {
    const C = this.compiles, Q = C.queue, limit = this.pipelinesReady ? 1 : 8;
    while (Q.length && (C.inFlight || 0) < limit) {
      const { key, build, resolve } = Q.shift(), t0 = performance.now();
      C.inFlight = (C.inFlight || 0) + 1;
      let desc;
      try { desc = build(); } catch (e) { reportError(`pipeline "${key}": ${e.message || e}`); C.pending.delete(key); C.inFlight--; resolve(); continue; }
      this.device.createRenderPipelineAsync(desc).then((p) => {
        if (!this.pipelines.has(key)) this.pipelines.set(key, p);
        C.async++; C.asyncMs += performance.now() - t0;
      }, (e) => reportError(`pipeline "${desc.label}": ${e.message || e}`)).finally(() => {
        C.pending.delete(key); C.inFlight--; resolve(); this.pumpCompiles();
      });
    }
  },
  warm(fn) {
    this.warming = true;
    try { fn(); } finally { this.warming = false; }
    return Promise.all([...(this.compiles?.pending.values() || [])]);
  },
  prewarmAsync(materials) { return this.warm(() => this.prewarm(materials)); },
  pipelinesPending() { return this.compiles?.pending.size || 0; },
  shaderModule(kind, mat, { clip = false, alpha = false, layout = '', debug = '', pre = false, vel = false, meshlet = false } = {}) {
    const L = splitLayout(layout);
    if (kind === 'shadow' && !mat?.shaderKey && !L.skin) return this.modules.shadow;
    if (kind === 'shadow') layout = L.skin ? 'joints,weights+skin' : '';
    const key = 'mod|' + kind + '|' + clip + '|' + alpha + '|' + layout + '|' + debug + '|' + (pre ? (vel ? 'preV' : 'pre') : '') + (meshlet ? '|ml' : '') + '|' + (mat?.shaderKey || '');
    if (!this.pipelines.has(key)) {
      const { attrs, skin } = splitLayout(layout), h = mat?.shaderKey ? (mat.layered ? { ...(mat.spec.shader || {}), layers: mat.layered } : mat.spec.shader) : undefined;
      const ext = !!this.frameExt && !pre, decals = ext && !clip && alpha !== 'blend' && !['normals', 'uv', 'overdraw'].includes(debug) && !debug.startsWith('wire') && !debug.startsWith('lod');
      const opts = { clip, alpha, attrs, skin, debug, pre, vel: pre && vel, meshlet, ext, decals };
      const code = kind === 'terrain' ? terrainWGSL(h, opts) : kind === 'shadow' ? shadowWGSL(h, { skin }) : kind === 'impostor' ? impostorWGSL(h, opts) : meshWGSL(h, opts);
      const label = (mat?.shaderKey ? (mat.spec.name || 'material') + ' ' : '') + kind + (pre ? (vel ? ' prepass+motion' : ' prepass') : '') + (clip ? ' clip' : '') + (alpha ? ' alpha ' + alpha : '') + (layout ? ' ' + layout : '') + (debug ? ' debug ' + debug : '') + (meshlet ? ' meshlets' : '');
      this.pipelines.set(key, this.compile(meshlet ? code : slotInput(code), label));
    }
    return this.pipelines.get(key);
  },
  meshPipeline(kind, doubleSided, alpha, samples, mirrored, mat, layout = '', debug = '') {
    const key = `mesh|${kind}|${doubleSided}|${alpha}|${samples}|${mirrored}|${layout}|${debug}|${mat?.shaderKey || ''}`;
    return this.pipe(key, () => {
      const pre = alpha === 'depth' || alpha === 'equal', blend = alpha === 'blend' || alpha === 'blendBack';
      const mod = this.shaderModule(kind, mat, { clip: mirrored, alpha: pre ? 'prepass' : blend ? 'blend' : alpha, layout, debug });
      const pm = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };
      const add = { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, over = debug === 'overdraw', wire = debug.startsWith('wire') && debug !== 'wirefill', tint = wire && debug !== 'wireframe';
      const mul = { srcFactor: 'dst', dstFactor: 'one-minus-src-alpha', operation: 'add' };
      return ({
        label: key, layout: this.mainPL,
        vertex: { module: mod, entryPoint: 'vs', buffers: drawLayout(splitLayout(layout).attrs) },
        fragment: { module: mod, entryPoint: alpha === 'depth' ? 'fsDepth' : 'fs', targets: [{ format: HDR, blend: over ? { color: add, alpha: add } : tint ? { color: mul, alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' } } : blend ? { color: pm, alpha: pm } : undefined, writeMask: alpha === 'depth' ? 0 : GPUColorWrite.ALL }], constants: kind === 'terrain' ? {} : { MSAA: samples > 1 } },
        primitive: wire ? { topology: 'line-list' } : { topology: 'triangle-list', cullMode: alpha === 'blendBack' ? 'front' : blend ? 'back' : doubleSided || over ? 'none' : 'back', frontFace: mirrored ? 'cw' : 'ccw' },
        depthStencil: { format: DEPTH, depthWriteEnabled: !over && !wire && alpha !== 'equal' && !blend, depthCompare: over ? 'always' : wire ? 'greater-equal' : alpha === 'equal' ? 'equal' : 'greater' },
        multisample: { count: samples, alphaToCoverageEnabled: alpha === true && samples > 1 && !over && !wire },
      });
    }, false);
  },
  prePipeline(kind, doubleSided, alphaTest, vel, mat, layout = '') {
    const key = `pre|${kind}|${doubleSided}|${alphaTest}|${vel}|${layout}|${mat?.shaderKey || ''}`;
    return this.pipe(key, () => {
      const mod = this.shaderModule(kind, mat, { alpha: alphaTest, layout, pre: true, vel });
      return ({
        label: key, layout: this.mainPL,
        vertex: { module: mod, entryPoint: 'vs', buffers: drawLayout(splitLayout(layout).attrs) },
        fragment: { module: mod, entryPoint: 'fsPre', targets: vel ? [{ format: GBUF }, { format: LINDEPTH }, { format: VELOCITY }] : [{ format: GBUF }, { format: LINDEPTH }] },
        primitive: { topology: 'triangle-list', cullMode: doubleSided ? 'none' : 'back', frontFace: 'ccw' },
        depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'greater' },
      });
    }, false);
  },
  shadowPipeline(alpha, mat, layout = '', sun = false) {
    const key = `shadow|${alpha}|${layout}|${mat?.shaderKey || ''}|${sun ? 'sun' : 'local'}`;
    return this.pipe(key, () => {
      const mod = this.shaderModule('shadow', mat, { layout });
      return ({
        label: key, layout: this.shadowPL,
        vertex: { module: mod, entryPoint: 'vs', buffers: drawLayout(splitLayout(layout).attrs) },
        fragment: alpha ? { module: mod, entryPoint: 'fsAlpha', targets: [] } : undefined,
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: sun ? { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less' } : { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2.0, depthBiasClamp: 0.01 },
      });
    }, false);
  },
  skyPipeline(samples) {
    const hook = this.skyHook, hv = hook ? hook.version : 0;
    const oct = this.q.cloudOctaves || 6, key = `sky|${samples}|${oct}|${hv}`;
    return this.pipe(key, () => {
      const mod = hook ? (hook.module || (hook.module = this.compile(skyDrawWGSL(hook), 'sky ' + (hook.name || 'hook')))) : this.modules.sky;
      return ({
        label: key, layout: this.skyPL,
        vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR }], constants: { CLOUD_OCT: oct } },
        depthStencil: { format: DEPTH, depthWriteEnabled: false, depthCompare: 'equal' }, multisample: { count: samples },
      });
    }, true);
  },
  setSky(hook) {
    if (hook && this.skyHook && ['code', 'functions', 'clouds', 'after'].every((k) => hook[k] === this.skyHook[k])) { hook.version = this.skyHook.version; hook.module = this.skyHook.module; }
    else if (hook) hook.version = (this.skyVersion = (this.skyVersion || 0) + 1);
    this.skyHook = hook || null;
    this.sky?.setGlow(hook?.glow || '', hook?.glowFunctions || '');
    if (hook) { this.skyPipeline(this.mainSamples ? this.mainSamples() : 4); if (this.q.reflection > 0) this.skyPipeline(1); }
    return hook;
  },
  writeSkyParams() {
    const h = this.skyHook, v = this.skyParamData || (this.skyParamData = new Float32Array(80));
    v.fill(0); if (h?.params) v.set(Array.from(h.params).slice(0, 64));
    const A = this.atmosphere; if (A) v.set([A.planet, A.top, 0, 0], 64);
    const env = this.lastEnv || {}, c = { ...CLOUD_DEFAULTS, ...(env.cloud || {}) }, tint = typeof c.color === 'string' ? linearColor(c.color) : c.color, cs = this.cloudState;
    v.set([c.height, c.scale, c.opacity, c.skyLight, ...tint, c.silver], 68);
    v.set([cs?.mean || 0, cs?.tau || 0, 0, 0], 76);
    this.gpu.write(this.skyUser, v);
  },
  waterPipeline(samples) {
    const key = `water|${samples}`;
    return this.pipe(key, () => {
      return ({
        label: key, layout: this.waterPL,
        vertex: { module: this.modules.water, entryPoint: 'vs', buffers: VERTEX_LAYOUT },
        fragment: { module: this.modules.water, entryPoint: 'fs', targets: [{ format: HDR, blend: {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' } } }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'greater' }, multisample: { count: samples },
      });
    }, true);
  },
  waterProxyPipeline(samples) {
    return this.pipe(`waterProxy|${samples}`, () => ({
      label: 'water visibility', layout: this.waterPL,
      vertex: { module: this.modules.water, entryPoint: 'vsProxy', buffers: VERTEX_LAYOUT },
      fragment: { module: this.modules.water, entryPoint: 'fsProxy', targets: [{ format: HDR, writeMask: 0 }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: DEPTH, depthWriteEnabled: false, depthCompare: 'greater' }, multisample: { count: samples },
    }), true);
  },
  particlePipeline(samples, shader) {
    const code = shader ? JSON.stringify(shader) : '';
    const key = `particles|${samples}|${code}`;
    return this.pipe(key, () => {
      const pm = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };
      const mod = shader ? this.compile(particlesWGSL(shader), 'particles ' + code.slice(0, 40)) : this.modules.particles;
      return ({
        label: key.slice(0, 80), layout: this.particlePL,
        vertex: { module: mod, entryPoint: 'vs' },
        fragment: { module: mod, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: pm, alpha: pm } }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: DEPTH, depthWriteEnabled: false, depthCompare: 'greater' }, multisample: { count: samples },
      });
    }, !shader);
  },
  postPipeline(name, format, additive = false) {
    const key = `post|${name}|${format}|${additive}`;
    return this.pipe(key, () => {
      const mod = this.modules[name];
      const blend = additive ? { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } } : undefined;
      return ({
        label: key, layout: this.device.createPipelineLayout({ bindGroupLayouts: [name === 'tone' ? this.toneLayout : this.postLayout] }),
        vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format, blend }] },
      });
    }, true);
  },
  effectPipeline(fx, format) {
    const code = fx.code;
    if (!code) throw new Error('effect ' + (fx.name || '') + ' needs code (the WGSL body of effect(color, uv))');
    const key = 'fx|' + format + '|' + code;
    return this.pipe(key, () => {
      const mod = this.compile(effectWGSL(code), 'effect ' + (fx.name || ''));
      return ({ label: key.slice(0, 40), layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.postLayout] }),
        vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] } });
    }, true);
  },

  prewarm(materials) {
    const S = this.mainSamples(), F = this.features, Q = this.q;
    const prepass = this.taaWanted() || (F.ao && Q.ao) || (F.ssr && Q.ssr) || !!F.contactShadows || !!this.localContact || !!F.rayTracing || !!this.volumeOn?.() || (!!F.gi && !!this.rtGIBinding && !this.skip.has('gi')), shared = prepass && S === 1, vel = this.taaWanted();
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
      if (castsShadow(m)) { this.shadowPipeline(m.alpha, m, layout); this.shadowPipeline(m.alpha, m, layout, true); }
    }
    this.prewarmGrass(S, prepass, shared, vel);
    this.skyPipeline(S); if (this.q.reflection > 0) this.skyPipeline(1);
    this.waterPipeline(S); this.waterProxyPipeline(S); this.particlePipeline(S);
    if (this.taaWanted()) { this.screenPipeline('taa', HDR, this.taaLayout); this.screenPipeline('taau', HDR, this.taaLayout); }
    if (F.ao && Q.ao) { this.screenPipeline('gtao', 'rg16float', this.gtaoLayout); this.screenPipeline('aoBlur', 'rg16float', this.aoBlurLayout); }
    if (F.ssr || Q.refractionCopies > 0) this.screenPipeline('mip', HDR, this.mipLayout);
    for (const fx of this.effects || []) if (fx.code) { this.effectPipeline(fx, 'rgba8unorm'); this.effectPipeline(fx, this.gpu.format); }
    this.postPipeline('down', HDR); this.postPipeline('up', HDR, true); this.postPipeline('tone', this.gpu.format); this.postPipeline('tone', 'rgba8unorm'); this.postPipeline('upscale', this.gpu.format);
  },
};
