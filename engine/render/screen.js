import { m4, v3 } from '../core/math.js';
import { TAA_WGSL, TAAU_WGSL, GTAO_WGSL, AO_BLUR_WGSL, MIP_WGSL, SCREEN_DEBUG_WGSL } from './shaders/screen.js';
import { HDR, DEPTH, GBUF, LINDEPTH, VELOCITY } from './resources.js';
import { warn } from '../core/validate.js';
import { GI_KEYS } from './irradiance.js';
import { pathTraceOf } from './pathtrace-mode.js';

const HALTON = Array.from({ length: 32 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5]);
function halton(i, b) { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }
export const AA_MODES = ['msaa', 'taa', 'none'];
export const UPSCALE_MODES = ['sharp', 'browser', 'temporal'];
export const RESOLUTION_KEYS = ['scale', 'pixels', 'frameMs', 'min', 'max', 'upscale', 'sharpness'];
export const FEATURE_DEFAULTS = { antialias: 'msaa', taa: { feedback: 0.9, sharpness: 0.15 }, ao: false, ssr: false, contactShadows: false, fogCulling: true, rayTracing: false, pathTrace: false, gi: true, volumetric: true, resolution: null, shadows: { softness: 0.53, minRadius: 1.5, split: 0.97 }, localShadows: { minRadius: 1.5, maxRadius: 24, search: 3 } };
export const SHADOW_KEYS = ['samples', 'blockers', 'softness', 'minRadius', 'split', 'distance', 'cache'];
export const LOCAL_SHADOW_KEYS = ['samples', 'blockers', 'minRadius', 'maxRadius', 'search'];
export const RT_KEYS = ['shadows', 'ao', 'reflections', 'gi', 'lights', 'refraction', 'coloredShadows', 'translucency', 'scale', 'history'];
export const RT_ALL = { shadows: true, ao: true, reflections: true, gi: true, lights: true, refraction: true, coloredShadows: true, translucency: true };
const RT_REFRACT_DEFAULTS = { bounces: 8, distance: 1000, history: 16 }, RT_TINT_DEFAULTS = { layers: 4, history: 16, leaves: false }, RT_THIN_DEFAULTS = { intensity: 1, distance: 20, history: 32 };
const RT_SHADOW_DEFAULTS = { rays: null, softness: null, distance: 10000 }, RT_AO_DEFAULTS = { rays: null, radius: 1, intensity: 1 }, RT_REFL_DEFAULTS = { rays: null, roughness: 0.5, intensity: 1, distance: 1000, history: 32 }, RT_LOCAL_DEFAULTS = { count: 4 }, RT_GI_DEFAULTS = { rays: 1, scale: null, intensity: 1, bounce: 1, lights: 2, distance: 200, history: 64, clamp: 1e4 };
const AO_DEFAULTS = { intensity: 1, radius: 1, thickness: 0.1 }, SSR_DEFAULTS = { intensity: 1, maxDistance: 40, thickness: 0.35 }, CONTACT_DEFAULTS = { length: 0.3, thickness: 0.02, lights: false };

function resolutionOf(v, prev) {
  if (v === null || v === false || v === 'quality') return prev ? { ...prev, mode: 'quality' } : null;
  if (typeof v === 'number') v = { scale: v };
  if (typeof v !== 'object') { warn(`rendering.resolution: use a number (scale), { scale | pixels | frameMs, min, max, upscale, sharpness } or 'quality'`); return prev; }
  for (const k of Object.keys(v)) if (!RESOLUTION_KEYS.includes(k)) warn(`rendering.resolution: unknown key "${k}" (use ${RESOLUTION_KEYS.join(', ')})`);
  const r = { mode: 'quality', min: 0.5, max: 1, upscale: 'browser', sharpness: 0.25, ...(prev || {}) };
  const num = (k, lo, hi) => { if (v[k] === undefined) return; if (!(v[k] >= lo && v[k] <= hi)) warn(`rendering.resolution.${k}: ${v[k]} is outside ${lo}..${hi}`); r[k] = Math.min(hi, Math.max(lo, Number(v[k]) || lo)); };
  num('min', 0.1, 1); num('max', 0.1, 1); num('sharpness', 0, 1);
  if (v.scale !== undefined) { num('scale', 0.1, 1); r.mode = 'scale'; }
  if (v.pixels !== undefined) { num('pixels', 1e4, 1e9); r.mode = 'pixels'; }
  if (v.frameMs !== undefined) { num('frameMs', 1, 200); r.mode = 'frameMs'; }
  if (v.upscale !== undefined) { if (UPSCALE_MODES.includes(v.upscale)) r.upscale = v.upscale; else warn(`rendering.resolution.upscale: unknown "${v.upscale}" (use ${UPSCALE_MODES.join(', ')})`); }
  if (r.min > r.max) r.min = r.max;
  return r;
}

export const screen = {
  initScreen() {
    this.features = structuredClone(FEATURE_DEFAULTS);
    this.screen = {};
    const d = this.device, F = GPUShaderStage.FRAGMENT;
    const tex = (binding, sampleType = 'float') => ({ binding, visibility: F, texture: { sampleType } });
    this.taaLayout = d.createBindGroupLayout({ label: 'taa', entries: [tex(0, 'unfilterable-float'), tex(1), tex(2, 'unfilterable-float'), tex(3, 'unfilterable-float'),
      { binding: 4, visibility: F, sampler: { type: 'filtering' } }, { binding: 5, visibility: F, buffer: { type: 'uniform' } }] });
    this.gtaoLayout = d.createBindGroupLayout({ label: 'gtao', entries: [tex(0, 'unfilterable-float'), { binding: 1, visibility: F, buffer: { type: 'uniform' } }, tex(2, 'unfilterable-float')] });
    this.aoBlurLayout = d.createBindGroupLayout({ label: 'ao blur', entries: [tex(0, 'unfilterable-float'), tex(1), { binding: 2, visibility: F, sampler: { type: 'filtering' } }, { binding: 3, visibility: F, buffer: { type: 'uniform' } }] });
    this.mipLayout = d.createBindGroupLayout({ label: 'mip', entries: [tex(0), { binding: 1, visibility: F, sampler: { type: 'filtering' } }] });
    this.dbgLayout = d.createBindGroupLayout({ label: 'screen debug', entries: [tex(0, 'unfilterable-float'), tex(1, 'depth'), { binding: 2, visibility: F, sampler: { type: 'non-filtering' } }, { binding: 3, visibility: F, buffer: { type: 'uniform' } }] });
    this.modules.taa = this.compile(TAA_WGSL, 'taa'); this.modules.taau = this.compile(TAAU_WGSL, 'taa upscale'); this.modules.gtao = this.compile(GTAO_WGSL, 'gtao');
    this.modules.aoBlur = this.compile(AO_BLUR_WGSL, 'ao blur'); this.modules.mip = this.compile(MIP_WGSL, 'scene color mip');
    this.modules.screenDebug = this.compile(SCREEN_DEBUG_WGSL, 'screen debug');
    this.taaBuf = this.gpu.uniform(176, 'taa'); this.taauBuf = this.gpu.uniform(208, 'taa upscale'); this.gtaoBuf = this.gpu.uniform(128, 'gtao'); this.aoBlurBuf = this.gpu.uniform(176, 'ao blur'); this.dbgBuf = this.gpu.uniform(16, 'screen debug');
    this.samplerPoint = this.gpu.sampler({ magFilter: 'nearest', minFilter: 'nearest' });
  },

  setFeatures(opts = {}, { defer = false } = {}) {
    const f = structuredClone(this.pendingFeatures || this.features);
    if (opts.antialias !== undefined) {
      if (!AA_MODES.includes(opts.antialias)) warn(`rendering: unknown antialias "${opts.antialias}" (use ${AA_MODES.join(', ')})`);
      else f.antialias = opts.antialias;
    }
    if (opts.taa) f.taa = { ...f.taa, ...opts.taa };
    if (opts.textures) f.textures = { ...(f.textures || {}), ...opts.textures };
    if (opts.shadows) {
      for (const k of Object.keys(opts.shadows)) if (!SHADOW_KEYS.includes(k)) warn(`rendering.shadows: unknown key "${k}" (use ${SHADOW_KEYS.join(', ')})`);
      f.shadows = { ...f.shadows, ...opts.shadows };
    }
    if (opts.localShadows) {
      for (const k of Object.keys(opts.localShadows)) if (!LOCAL_SHADOW_KEYS.includes(k)) warn(`rendering.localShadows: unknown key "${k}" (use ${LOCAL_SHADOW_KEYS.join(', ')})`);
      f.localShadows = { ...f.localShadows, ...opts.localShadows };
    }
    if (opts.fogCulling !== undefined) f.fogCulling = !!opts.fogCulling;
    if (opts.volumetric !== undefined) f.volumetric = !!opts.volumetric;
    if (opts.resolution !== undefined) f.resolution = resolutionOf(opts.resolution, f.resolution);
    if (opts.rayTracing === 'pathtrace') opts = { ...opts, rayTracing: false, pathTrace: opts.pathTrace ?? true };
    if (opts.pathTrace !== undefined) { f.pathTrace = pathTraceOf(opts.pathTrace, f.pathTrace); if (f.pathTrace) this.rayTracer?.(); }
    if (opts.rayTracing !== undefined) {
      const v = opts.rayTracing, prev = f.rayTracing || {};
      if (!v) f.rayTracing = false;
      else {
        const o = v === true ? RT_ALL : v;
        for (const k of Object.keys(o)) if (!RT_KEYS.includes(k)) warn(`rendering.rayTracing: unknown key "${k}" (use ${RT_KEYS.join(', ')})`);
        const part = (x, old, defs) => (x === undefined ? old ?? false : x === false ? false : { ...defs, ...(typeof old === 'object' ? old : {}), ...(x === true ? {} : x) });
        f.rayTracing = { shadows: part(o.shadows, prev.shadows, RT_SHADOW_DEFAULTS), ao: part(o.ao, prev.ao, RT_AO_DEFAULTS), reflections: part(o.reflections, prev.reflections, RT_REFL_DEFAULTS), gi: part(o.gi, prev.gi, RT_GI_DEFAULTS), lights: part(o.lights, prev.lights, RT_LOCAL_DEFAULTS), refraction: part(o.refraction, prev.refraction, RT_REFRACT_DEFAULTS), coloredShadows: part(o.coloredShadows, prev.coloredShadows, RT_TINT_DEFAULTS), translucency: part(o.translucency, prev.translucency, RT_THIN_DEFAULTS), scale: 'scale' in o ? o.scale ?? null : prev.scale ?? null, history: o.history ?? prev.history ?? 24 };
        if (!Object.keys(RT_ALL).some((k) => f.rayTracing[k])) f.rayTracing = false;
      }
      if (f.rayTracing) this.rayTracer?.();
    }
    if (opts.gi !== undefined) {
      const v = opts.gi;
      if (v && typeof v === 'object') for (const k of Object.keys(v)) if (!GI_KEYS.includes(k)) warn(`rendering.gi: unknown key "${k}" (use ${GI_KEYS.join(', ')})`);
      f.gi = !v ? false : { ...(typeof f.gi === 'object' ? f.gi : {}), ...(v === true ? {} : v) };
    }
    const defs = { ao: AO_DEFAULTS, ssr: SSR_DEFAULTS, contactShadows: CONTACT_DEFAULTS };
    for (const k of ['ao', 'ssr', 'contactShadows']) if (opts[k] !== undefined) f[k] = opts[k] === false ? false : { ...defs[k], ...(typeof f[k] === 'object' ? f[k] : {}), ...(opts[k] === true ? {} : opts[k]) };
    const apply = () => {
      if (this.pendingFeatures !== f) return;
      this.pendingFeatures = null; this.features = f; this.size = [0, 0];
      if (opts.resolution !== undefined) this.dynScale = 0;
    };
    this.pendingFeatures = f;
    if (!defer || !this.pipelinesReady || !this.prewarmList || this.asyncPipelines === false) { apply(); if (this.prewarmList) this.prewarm(this.prewarmList); return f; }
    const f0 = this.features, rt = f.rayTracing && !f0.rayTracing && !(this.rt?.warm() && this.rt.lpipes) ? this.prepareRayTracing() : null;
    this.features = f;
    const ready = this.warm(() => this.prewarm(this.prewarmList));
    this.features = f0;
    if (!this.pipelinesPending() && !rt) apply(); else Promise.all([ready, rt]).then(apply, apply);
    return f;
  },
  taaWanted() { return this.features.antialias === 'taa' || this.features.resolution?.upscale === 'temporal'; },
  mainSamples() { return this.features.antialias === 'msaa' && !this.taaWanted() ? this.q.msaa : 1; },
  shadowFilter() {
    const o = { ...(this.q.shadowFilter || { samples: 12, blockers: 8 }), ...this.features.shadows };
    return { samples: Math.max(1, Math.round(o.samples)), blockers: Math.max(0, Math.round(o.blockers)), softness: Math.max(0, o.softness), minRadius: Math.max(0, o.minRadius), split: Math.min(1, Math.max(0, o.split)), distance: o.distance > 0 ? o.distance : 0 };
  },

  localShadowFilter() {
    const o = { ...(this.q.localShadowFilter || { samples: 12, blockers: 8 }), ...this.features.localShadows };
    return { samples: Math.max(1, Math.round(o.samples)), blockers: Math.max(0, Math.round(o.blockers)), minRadius: Math.max(0, o.minRadius), maxRadius: Math.max(0.5, o.maxRadius), search: Math.max(0, o.search) };
  },

  screenState(env, viewProjNJ, camPos) {
    const F = this.features, Q = this.q, raw = this.debugRaw?.(), prev = this.screen || {};
    const taa = this.taaWanted() && !this.skip.has('taa') && !raw, tu = taa && this.upscaleMode === 'temporal';
    const RT = F.rayTracing && !this.skip.has('rayTracing') && !raw && !this.inView ? F.rayTracing : null, rtOn = !!(RT && this.rt?.warm());
    const rtShadows = rtOn && !!RT.shadows, rtAO = rtOn && !!RT.ao, rtRefl = rtOn && !!RT.reflections && !!this.rtReflBinding, rtGI = rtOn && !!RT.gi && !!this.rtGIBinding, rtLocal = rtOn && !!RT.lights && !!this.rtLocalBinding && !!this.rtLocalPick?.length;
    const rtGlass = rtOn && !!RT.refraction && !!this.rtSurfBinding, rtTint = rtShadows && !!RT.coloredShadows && !!this.rtSurfBinding, rtThin = rtOn && !!RT.translucency && !!this.rtSurfBinding;
    const ao = !!(F.ao && Q.ao && !this.skip.has('ao') && !raw && !rtAO);
    const ssr = !!(F.ssr && Q.ssr && !this.skip.has('ssr') && !raw && !this.ortho);
    const sunContact = !!(F.contactShadows && !this.skip.has('contactShadows') && !raw);
    const localContact = !!(this.localContact && !this.skip.has('contactShadows') && !this.skip.has('localContact') && !raw);
    const contact = sunContact || localContact;
    const vol = !raw && !!this.volumeOn?.();
    const giGather = !raw && !rtGI && !!this.giGatherWanted?.();
    const s = { taa, ao, ssr, contact, localContact, rtShadows, rtAO, rtRefl, rtGI, giGather, rtLocal, rtGlass, rtTint, rtThin, rt: RT, vol, prepass: taa || ao || ssr || contact || !!RT || vol || giGather, velocity: taa, singleSample: this.mainSamples() === 1 };
    s.sharedDepth = s.prepass && s.singleSample && !(this.debug && !this.debugScreen());
    s.jitter = [0, 0];
    if (taa) { const n = tu ? Math.min(32, Math.max(8, Math.round(8 / (this.resScale * this.resScale)))) : 8, h = HALTON[(this.frameNo || 0) % n]; s.jitter = [(2 * h[0]) / this.w, (2 * h[1]) / this.h]; }
    s.upscale = tu;
    s.viewProjNJ = viewProjNJ;
    const sizeKey = tu ? this.pw + 'x' + this.ph + 'u' : this.w + 'x' + this.h;
    const cut = !prev.camPos || v3.dist(prev.camPos, camPos) > 4 || prev.size !== sizeKey || prev.taa !== taa;
    s.reset = cut; s.camPos = [...camPos]; s.size = sizeKey;
    s.prevViewProj = cut || !prev.viewProjNJ ? viewProjNJ : prev.viewProjNJ;
    s.prevTime = prev.time ?? this.time; s.time = this.time;
    if (ssr) { const o = F.ssr; s.ssrParams = [o.intensity, o.maxDistance, o.thickness, Q.ssr]; }
    if (ao || rtAO || rtShadows || rtRefl) s.aoParams = [rtAO ? RT.ao.intensity : ao ? F.ao.intensity : 0, rtAO ? RT.ao.radius : ao ? F.ao.radius : 0, rtShadows ? 1 : 0, rtRefl ? Math.max(0.001, RT.reflections.roughness) : 0];
    s.contactParams = contact ? [sunContact ? F.contactShadows.length : 0, F.contactShadows?.thickness ?? CONTACT_DEFAULTS.thickness] : [0, 0];
    s.colorMips = this.sceneColorMips || 1;
    this.screen = s;
    return s;
  },

  ensureScreenTargets() {
    const s = this.screen, d = this.device, U = GPUTextureUsage, w = this.w, h = this.h;
    const mk = (W, H, format, label, usage = U.RENDER_ATTACHMENT | U.TEXTURE_BINDING, mips = 1) => d.createTexture({ size: [W, H], format, usage, label, mipLevelCount: mips });
    const tw = s.upscale ? this.pw : w, th = s.upscale ? this.ph : h, taaKey = s.taa ? tw + 'x' + th : '';
    if (this.taaKey !== taaKey) {
      this.taaKey = taaKey; for (const t of this.taaTex || []) t.tex.destroy(); this.taaTex = null; this.taaBGs = null;
      if (s.taa) this.taaTex = [0, 1].map((i) => { const tex = mk(tw, th, HDR, 'taa ' + i, U.RENDER_ATTACHMENT | U.TEXTURE_BINDING | U.COPY_SRC); return { tex, view: tex.createView() }; });
    }
    const key = w + 'x' + h + '|' + s.prepass + s.velocity + s.ao + (s.ao ? this.q.ao.scale : 0) + s.sharedDepth + !!this.needSceneColor;
    if (this.screenKey === key) return;
    this.screenKey = key;
    for (const t of [this.gbuf, this.linDepth, this.velTex, this.preDepth, this.aoRaw, this.aoOut, this.aoHist]) t?.destroy();
    this.gbuf = this.linDepth = this.velTex = this.preDepth = this.aoRaw = this.aoOut = this.aoHist = null;
    this.gbufView = this.linDepthView = this.aoView = null;
    if (s.prepass) {
      this.gbuf = mk(w, h, GBUF, 'gbuffer normals'); this.gbufView = this.gbuf.createView();
      this.linDepth = mk(w, h, LINDEPTH, 'linear depth'); this.linDepthView = this.linDepth.createView();
      if (!s.sharedDepth) { this.preDepth = mk(w, h, DEPTH, 'prepass depth', U.RENDER_ATTACHMENT); this.preDepthView = this.preDepth.createView(); }
    }
    if (s.velocity) { this.velTex = mk(w, h, VELOCITY, 'motion vectors', U.RENDER_ATTACHMENT | U.TEXTURE_BINDING | U.COPY_SRC); this.velView = this.velTex.createView(); }
    if (s.ao) {
      const sc = this.q.ao.scale, aw = Math.max(1, Math.round(w * sc)), ah = Math.max(1, Math.round(h * sc));
      this.aoSize = [aw, ah];
      this.aoRaw = mk(aw, ah, 'rg16float', 'ao raw'); this.aoRawView = this.aoRaw.createView();
      this.aoOut = mk(aw, ah, 'rg16float', 'ao', U.RENDER_ATTACHMENT | U.TEXTURE_BINDING | U.COPY_SRC); this.aoView = this.aoOut.createView();
      this.aoHist = mk(aw, ah, 'rg16float', 'ao history', U.TEXTURE_BINDING | U.COPY_DST); this.aoHistView = this.aoHist.createView();
    }
    this.taaBGs = null; this.gtaoBG = this.aoBlurBG = null;
    this.frameBindGroups = null;
  },
  ensureSceneColor() {
    const w = this.w, h = this.h;
    if (this.sceneColorTex && this.sceneColorTex.width === w && this.sceneColorTex.height === h) return;
    this.sceneColorTex?.destroy();
    const mips = Math.max(1, Math.min(6, Math.floor(Math.log2(Math.min(w, h))) - 3));
    this.sceneColorTex = this.device.createTexture({ size: [w, h], format: HDR, mipLevelCount: mips, label: 'scene color',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.sceneColorMips = mips;
    this.sceneColorView = this.sceneColorTex.createView();
    this.sceneColorLevels = Array.from({ length: mips }, (_, i) => this.sceneColorTex.createView({ baseMipLevel: i, mipLevelCount: 1 }));
    this.mipBGs = null;
    this.frameBindGroups = null;
  },
  copySceneColor(enc) {
    this.ensureSceneColor();
    if (!this.frameBindGroups) this.makeFrameBindGroups();
    enc.copyTextureToTexture({ texture: this.resolved }, { texture: this.sceneColorTex, mipLevel: 0 }, [this.w, this.h]);
    if (!this.mipBGs) this.mipBGs = this.sceneColorLevels.slice(0, -1).map((v) => this.device.createBindGroup({ layout: this.mipLayout, entries: [{ binding: 0, resource: v }, { binding: 1, resource: this.samplerClamp }] }));
    for (let i = 1; i < this.sceneColorMips; i++) {
      const pass = enc.beginRenderPass({ label: 'scene color mip', colorAttachments: [{ view: this.sceneColorLevels[i], loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }], timestampWrites: this.tsw('sceneColor') });
      pass.setPipeline(this.screenPipeline('mip', HDR, this.mipLayout)); pass.setBindGroup(0, this.mipBGs[i - 1]); pass.draw(3); pass.end();
    }
    this.sceneColorFrame = this.frameNo;
  },
  screenPipeline(name, format, layout) {
    const key = 'screen|' + name + '|' + format;
    return this.pipe(key, () => {
      const mod = this.modules[name];
      return ({ label: key, layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] } });
    }, true);
  },

  prepass(enc, f, stats) {
    const s = this.screen;
    if (!s.prepass) return;
    const v0 = this.gcRes?.views[0], hz = v0?.frame === this.frameNo ? v0.hz : 0;
    const begin = (first, keepDepth) => {
      const load = first ? 'clear' : 'load';
      const color = [{ view: this.gbufView, loadOp: load, storeOp: 'store', clearValue: [0.5, 0.5, 0.5, 0] }, { view: this.linDepthView, loadOp: load, storeOp: 'store', clearValue: [65000, 0, 0, 0] }];
      if (s.velocity) color.push({ view: this.velView, loadOp: load, storeOp: 'store', clearValue: [0, 0, 0, 0] });
      const pass = enc.beginRenderPass({ label: first ? 'prepass' : 'prepass revealed', colorAttachments: color, timestampWrites: this.tsw('prepass'),
        depthStencilAttachment: { view: s.sharedDepth ? this.depthView : this.preDepthView, depthClearValue: 0, depthLoadOp: load, depthStoreOp: s.sharedDepth || keepDepth ? 'store' : 'discard' } });
      pass.setBindGroup(0, this.frameBindGroups.pre);
      return pass;
    };
    const pipe = (m, mesh) => this.prePipeline(m.kind, m.doubleSided, m.alpha, s.velocity, m, mesh.layout);
    let pass = begin(true, hz === 2);
    const list = this.visible.main.filter((it) => !it.material.transparent);
    this.drawList(pass, list, pipe, stats, 'prepass', true);
    this.drawMeshlets(pass, 'pre', 1);
    this.drawGrass(pass, 'pre', 1, null, s.velocity);
    pass.end();
    if (hz && this.hzbPass(enc)) {
      const revealed = [];
      for (const it of list) if (it.indirect?.argsB !== undefined) revealed.push({ ...it, indirect: { view: it.indirect.view, offset: it.indirect.offsetB, args: it.indirect.argsB } });
      pass = begin(false, false);
      this.drawList(pass, revealed, pipe, stats, 'prepass', true);
      pass.end();
    }
  },

  aoPasses(enc, f) {
    const s = this.screen;
    if (!s.ao) return;
    const Q = this.q.ao, [aw, ah] = this.aoSize, o = this.features.ao;
    const u = new Float32Array(32);
    u.set(f.view, 0); u.set([f.proj[0], f.proj[5], s.jitter[0], s.jitter[1]], 16); u.set([this.w, this.h, aw, ah], 20);
    u.set([o.radius, Q.slices, Q.steps, (this.frameNo || 0) % 64], 24); u.set([this.ortho ? 1 : 0, o.thickness ?? AO_DEFAULTS.thickness, 0, 0], 28);
    this.gpu.write(this.gtaoBuf, u);
    if (!this.gtaoBG) this.gtaoBG = this.device.createBindGroup({ layout: this.gtaoLayout, entries: [{ binding: 0, resource: this.gbufView }, { binding: 1, resource: { buffer: this.gtaoBuf } }, { binding: 2, resource: this.linDepthView }] });
    let pass = enc.beginRenderPass({ label: 'gtao', colorAttachments: [{ view: this.aoRawView, loadOp: 'clear', storeOp: 'store', clearValue: [1, 0, 0, 1] }], timestampWrites: this.tsw('ao') });
    pass.setPipeline(this.screenPipeline('gtao', 'rg16float', this.gtaoLayout)); pass.setBindGroup(0, this.gtaoBG); pass.draw(3); pass.end();
    const b = new Float32Array(44);
    b.set(m4.invert(f.view), 0); b.set(s.prevViewProj, 16); b.set([f.proj[0], f.proj[5], s.jitter[0], s.jitter[1]], 32);
    b.set([aw, ah, 1 / aw, 1 / ah], 36); b.set([0.85, s.reset || this.ortho ? 1 : 0, 0, 0], 40);
    this.gpu.write(this.aoBlurBuf, b);
    if (!this.aoBlurBG) this.aoBlurBG = this.device.createBindGroup({ layout: this.aoBlurLayout, entries: [{ binding: 0, resource: this.aoRawView }, { binding: 1, resource: this.aoHistView },
      { binding: 2, resource: this.samplerClamp }, { binding: 3, resource: { buffer: this.aoBlurBuf } }] });
    pass = enc.beginRenderPass({ label: 'ao denoise', colorAttachments: [{ view: this.aoView, loadOp: 'clear', storeOp: 'store', clearValue: [1, 0, 0, 1] }], timestampWrites: this.tsw('ao') });
    pass.setPipeline(this.screenPipeline('aoBlur', 'rg16float', this.aoBlurLayout)); pass.setBindGroup(0, this.aoBlurBG); pass.draw(3); pass.end();
    enc.copyTextureToTexture({ texture: this.aoOut }, { texture: this.aoHist }, [aw, ah]);
  },

  taaPass(enc, f) {
    const s = this.screen;
    if (!s.taa) return this.resolvedView;
    const t = this.features.taa, up = s.upscale, u = new Float32Array(up ? 52 : 44), T = this.taaTex, ow = T[0].tex.width, oh = T[0].tex.height;
    u.set(m4.invert(s.viewProjNJ), 0); u.set(s.prevViewProj, 16); u.set([...f.camPos, 0], 32);
    u.set([ow, oh, 1 / ow, 1 / oh], 36);
    u.set([t.feedback ?? 0.9, s.reset ? 1 : 0, Math.min(t.feedback ?? 0.9, 0.82), (t.sharpness ?? 0.15) * (up ? 2 : 1)], 40);
    if (up) { const sc = this.w / ow; u.set([this.w, this.h, 1 / this.w, 1 / this.h], 44); u.set([s.jitter[0] * 0.5 * this.w, -s.jitter[1] * 0.5 * this.h, sc, 1 / Math.min(1, 1.37 * sc * sc)], 48); }
    const buf = up ? this.taauBuf : this.taaBuf;
    this.gpu.write(buf, u);
    const k = (this.taaFlip = (this.taaFlip || 0) ^ 1), dst = T[k], src = T[k ^ 1];
    if (!this.taaBGs || this.taaBGs.res !== this.resolvedView || this.taaBGs.up !== up) {
      const mkBG = (hist) => this.device.createBindGroup({ layout: this.taaLayout, entries: [{ binding: 0, resource: this.resolvedView }, { binding: 1, resource: hist.view },
        { binding: 2, resource: this.velView }, { binding: 3, resource: this.linDepthView }, { binding: 4, resource: this.samplerClamp }, { binding: 5, resource: { buffer: buf } }] });
      this.taaBGs = { res: this.resolvedView, up, list: [mkBG(T[1]), mkBG(T[0])] };
    }
    const pass = enc.beginRenderPass({ label: 'taa', colorAttachments: [{ view: dst.view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }], timestampWrites: this.tsw('taa') });
    pass.setPipeline(this.screenPipeline(up ? 'taau' : 'taa', HDR, this.taaLayout)); pass.setBindGroup(0, this.taaBGs.list[k]); pass.draw(3); pass.end();
    this.taaOut = dst.tex; this.taaOutView = dst.view;
    return dst.view;
  },
  async renderPaced(render, n) { for (let i = 0; i < n; i++) { render(); if ((i & 1) || i === n - 1) await this.device.queue.onSubmittedWorkDone(); } },
  settleFrames() { const s = this.screen || {}; if (this.ptView) return 1; if (this.features.pathTrace) return this.pathTraceSettle(); return Math.max(this.giSettleFrames?.() || 0, this.screenSettle(s)); },
  screenSettle(s) { return s.rtShadows || s.rtAO || s.rtRefl || s.rtGI || s.rtLocal || s.rtGlass || s.rtThin ? Math.max(s.upscale ? 32 : 0, Math.max(s.rt?.history || 24, s.rtGI ? s.rt.gi.history : 0) + 4) : (s.taa || s.ao || s.ssr) && this.debug !== 'velocity' ? (s.upscale ? 32 : 12) : 1; },
  rtLightingPass(enc, f) {
    const s = this.screen, RT = this.features.rayTracing;
    if (!RT || !this.rt || this.inView) { if (!this.inView) this.rtWaterView = null; if (!RT && this.rt) this.rt.tintShadows = false; this.rtGlassOn = false;
      if (this.rtLightView || this.rtReflView || this.rtGIView || this.rtLocalView || this.rtSurfView) { this.rtLightView = this.rtReflView = this.rtGIView = this.rtLocalView = this.rtSurfView = null; this.frameBindGroups = null; } return; }
    if (s.rtRefl) this.rt.reflect(enc, f, { ...RT.reflections, water: RT.reflections.water !== false, rays: RT.reflections.rays ?? this.q.rtReflRays ?? 1 });
    else { this.rtWaterView = null; if (this.rtReflView) { this.rtReflView = null; this.frameBindGroups = null; } }
    if (s.rtGI) this.rt.traceGI(enc, f, { ...RT.gi, rays: Math.max(1, Math.round(RT.gi.rays)), scale: RT.gi.scale ?? this.q.rtGIScale ?? 0.25 });
    else if (this.rtGIView) { this.rtGIView = null; this.frameBindGroups = null; }
    const sm = s.rtGlass || s.rtTint || s.rtThin ? this.rt.surfaceFx(enc, f, { refraction: s.rtGlass && RT.refraction, coloredShadows: s.rtTint && RT.coloredShadows, translucency: s.rtThin && RT.translucency, scale: RT.scale ?? this.q.rtScale ?? 0.5, softness: RT.shadows?.softness ?? this.shadowFilter().softness, distance: RT.shadows?.distance }) : (this.rt.tintShadows = false, 0);
    this.rtGlassOn = !!(sm & 1);
    if (!sm && this.rtSurfView) { this.rtSurfView = null; this.frameBindGroups = null; }
    if (!(s.rtShadows || s.rtAO || s.rtLocal)) { this.rt.update(enc, f); if (this.rtLightView || this.rtLocalView) { this.rtLightView = this.rtLocalView = null; this.frameBindGroups = null; } return; }
    const sh = s.rtShadows ? { ...RT.shadows, softness: RT.shadows.softness ?? this.shadowFilter().softness, rays: Math.max(1, Math.round(RT.shadows.rays ?? this.q.rtRays ?? 1)) } : null;
    const ao = s.rtAO ? { ...RT.ao, rays: Math.max(1, Math.round(RT.ao.rays ?? this.q.rtRays ?? 1)) } : null;
    this.rtLocalUsed = s.rtLocal ? this.rtLocalPick.slice(0, Math.max(0, Math.min(4, RT.lights.count ?? 4))) : [];
    this.rt.lighting(enc, f, { shadows: sh, ao, local: this.rtLocalUsed, scale: RT.scale ?? this.q.rtScale ?? 0.5, history: RT.history });
  },

  screenDebug(enc, view, format = this.gpu.format) {
    const dbg = this.debug, mode = { ao: 0, velocity: 1, atlas: 2, gbuffer: 3, scenecolor: 4, sunshadow: 5 }[dbg];
    if (mode === undefined) return false;
    const dm = this.dummies();
    const tex = mode === 0 ? this.rtLightView || this.aoView : mode === 5 ? this.rtLightView : mode === 1 ? this.velView : mode === 3 ? this.gbufView : mode === 4 ? this.sceneColorLevels?.[0] : null;
    this.gpu.write(this.dbgBuf, new Float32Array([mode, 1, 0, 0]));
    const bg = this.device.createBindGroup({ layout: this.dbgLayout, entries: [{ binding: 0, resource: tex || dm.gbuf }, { binding: 1, resource: this.atlasView || dm.atlas },
      { binding: 2, resource: this.samplerPoint }, { binding: 3, resource: { buffer: this.dbgBuf } }] });
    const pass = enc.beginRenderPass({ label: 'screen debug', colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
    pass.setPipeline(this.screenPipeline('screenDebug', format, this.dbgLayout)); pass.setBindGroup(0, bg); pass.draw(3); pass.end();
    if (!tex && mode !== 2) warn(`debug view "${dbg}" shows nothing: turn on the feature that makes it (scene.rendering)`);
    return true;
  },
};
