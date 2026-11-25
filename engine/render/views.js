import { FEATURE_DEFAULTS } from './screen.js';
import { HDR } from './resources.js';
import { warn, reportError } from '../core/validate.js';

export const VIEW_FIELDS = [
  'bloom', 'bloomSize', 'color', 'colorView', 'depth', 'depthView', 'display', 'w', 'h', 'ow', 'oh', 'pw', 'ph', 'detailH', 'resScale', 'upscaleMode', 'outRect',
  'refl', 'reflDepth', 'reflDepthView', 'reflView', 'resolved', 'resolvedView', 'samples', 'size', 'toneBG', 'frameBindGroups', 'frameBindRefs', 'screenKey',
  'shadowTex', 'shadowLayers', 'shadowBindGroups', 'cascadeCache', 'shadowCached', 'shadowDrawn', 'shadowCacheTex', 'shadowCacheFor', 'upTarget', 'upBG', 'fxTargets',
  'aoHist', 'aoHistView', 'aoOut', 'aoRaw', 'aoRawView', 'aoSize', 'aoView', 'gbuf', 'gbufView', 'linDepth', 'linDepthView', 'mipBGs', 'preDepth', 'preDepthView',
  'sceneColorFrame', 'sceneColorLevels', 'sceneColorMips', 'sceneColorTex', 'sceneColorView', 'screen', 'taaBGs', 'taaFlip', 'taaKey', 'taaOut', 'taaOutView', 'taaTex',
  'velTex', 'velView', 'transientTargets', 'keptTargets', 'gtaoBG', 'aoBlurBG', 'features', 'pendingFeatures', 'dynScale', 'rtLightView', 'vol',
  'lastFrame', 'framePlanes', 'fov', 'zoom', 'frameNo', 'ortho', 'visible', 'cullPools', 'dirFrame', 'dirShadowWanted', 'refractionCopiesUsed', 'transparentDrawn',
  'wqSet', 'wqResolve', 'wqRead', 'wqBusy', 'waterQuery', 'hzb', 'hzbPrev', 'hzbValid', 'hzbEnabled', 'clusterBuffer', 'clusterPer', 'clusterBG',
  'autoState', 'autoExposure', 'displayExposure', 'preExposure', 'exposureMeter', 'exposureFixed', 'viewGrading', 'shadowShare',
  'q', 'qualityName', 'fixedSize', 'effects', 'debug', 'rtView', 'viewRect', 'outCanvas', 'outputView', 'outputFormat', 'outputLoad', 'outputHdr', 'outputMips', 'inView', 'tsPrefix',
];

const VIEW_KEYS = ['name', 'camera', 'target', 'size', 'output', 'mips', 'every', 'enabled', 'order', 'quality', 'rendering', 'shadows', 'exposure', 'grading', 'effects', 'update'];
const same = (a, b) => { if (!a || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

export const views = {
  bindRefs() {
    return [this.instanceBuffer, this.prevInstanceBuffer, this.lightBuffer, this.volumeBuffer, this.paletteBuffer, this.prevPaletteBuffer, this.atlasView, this.lshadowBuffer,
      this.probeBuffer, this.probeCubeView, this.sky.texture, this.sky.irradiance, this.shadowTex, this.decalBuffer, this.decalLists, this.decalSet, this.grassTintField?.gpu?.tintView, this.giView];
  },
  checkBindRefs() {
    if (this.frameBindGroups && !same(this.frameBindRefs, this.bindRefs())) { this.frameBindGroups = null; this.clusterBG = null; }
  },

  addView(camera, opts = {}) {
    for (const k of Object.keys(opts)) if (opts[k] !== undefined && !VIEW_KEYS.includes(k)) warn(`view: unknown key "${k}" (use ${VIEW_KEYS.join(', ')})`);
    const list = this.views || (this.views = []);
    const screen = opts.target === 'screen' || (!opts.target && !opts.size && !!camera.viewport);
    const v = {
      isRenderView: true, id: (this.viewId = (this.viewId || 0) + 1), name: opts.name || 'view' + ((this.viewId || 0)), camera, screen,
      every: Math.max(1, Math.round(opts.every || 1)), enabled: opts.enabled !== false, order: opts.order || 0, frames: 0, rendered: 0, force: false,
      output: screen ? 'canvas' : opts.output === 'hdr' ? 'hdr' : 'color', mips: !screen && opts.output !== 'hdr' && opts.mips !== false,
      shadows: opts.shadows || (screen ? 'own' : 'main'), exposure: opts.exposure ?? 'main', users: new Set(), stats: {}, rc: { position: [0, 0, 0] },
      state: { size: [0, 0], visible: { main: [], reflection: null, shadows: [] }, screen: {}, debug: '', rtView: '', inView: true, hzbEnabled: false },
    };
    v.quality = opts.quality; v.rendering = opts.rendering; v.grading = opts.grading; v.effects = opts.effects; v.update = opts.update || null;
    if (!screen) this.viewOutput(v, opts.size || [512, 512]);
    const r = this;
    v.set = (o = {}) => {
      if (o.camera) camera.set(o.camera);
      if (o.every !== undefined) v.every = Math.max(1, Math.round(o.every));
      if (o.enabled !== undefined) v.enabled = o.enabled !== false;
      if (o.order !== undefined) { v.order = o.order; list.sort((a, b) => a.order - b.order); }
      if (o.exposure !== undefined) v.exposure = o.exposure;
      if (o.shadows !== undefined && o.shadows !== v.shadows) {
        const t = v.shadows === 'own' ? v.state.shadowTex : null;
        if (t) (r.afterSubmit || (r.afterSubmit = [])).push(() => t.destroy());
        v.shadows = o.shadows; v.state.shadowTex = null; v.state.shadowLayers = []; v.state.cascadeCache = null; v.qKey = null;
      }
      if (o.grading !== undefined) v.grading = o.grading;
      if (o.effects !== undefined) v.effects = o.effects;
      if (o.update !== undefined) v.update = o.update;
      if (o.quality !== undefined) { v.quality = o.quality; v.qKey = null; }
      if (o.rendering !== undefined) { v.rendering = o.rendering; v.featuresSet = false; }
      if (o.size && !screen) r.viewOutput(v, o.size);
      return v;
    };
    v.render = () => { v.force = true; return v; };
    v.remove = () => r.removeView(v);
    v.ray = (clientX, clientY, canvas = r.gpu.context.canvas) => {
      const b = canvas.getBoundingClientRect(), [x, y, w, h] = screen ? camera.rect(b.width, b.height) : [0, 0, b.width, b.height];
      return camera.ray(((clientX - b.left - x) / w) * 2 - 1, 1 - ((clientY - b.top - y) / h) * 2, w / h);
    };
    v.project = (p) => { const [w, h] = v.state.w ? [v.state.w, v.state.h] : v.size || [1, 1]; return camera.project(p, w / h); };
    Object.defineProperty(v, 'texture', { get: () => v.out?.tex || null });
    v.toJSON = () => ({ view: v.name, id: v.id });
    list.push(v); list.sort((a, b) => a.order - b.order);
    return v;
  },

  viewOutput(v, size) {
    const w = Math.max(1, Math.min(this.device.limits.maxTextureDimension2D, Math.round(size[0]))), h = Math.max(1, Math.min(this.device.limits.maxTextureDimension2D, Math.round(size[1])));
    if (v.out && v.out.w === w && v.out.h === h) return;
    const old = v.out, hdr = v.output === 'hdr', U = GPUTextureUsage;
    const mips = v.mips ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
    const tex = this.device.createTexture({ size: [w, h], format: hdr ? HDR : 'rgba8unorm', mipLevelCount: mips, usage: U.RENDER_ATTACHMENT | U.TEXTURE_BINDING | U.COPY_SRC,
      viewFormats: hdr ? [] : ['rgba8unorm-srgb'], label: 'view ' + v.name });
    if (!hdr) tex.viewFormat = 'rgba8unorm-srgb';
    v.out = { tex, w, h, mips, view: tex.createView({ format: tex.format, baseMipLevel: 0, mipLevelCount: 1 }),
      levels: hdr ? [] : Array.from({ length: mips }, (_, i) => tex.createView({ format: 'rgba8unorm-srgb', baseMipLevel: i, mipLevelCount: 1 })), bgs: null };
    v.size = [w, h];
    if (this.memory) this.memory.viewBytes = (this.memory.viewBytes || 0) + w * h * (hdr ? 8 : 4) * (mips > 1 ? 4 / 3 : 1) - (old ? old.bytes : 0);
    v.out.bytes = w * h * (hdr ? 8 : 4) * (mips > 1 ? 4 / 3 : 1);
    if (old) {
      for (const m of v.users) {
        if (m.destroyed) { v.users.delete(m); continue; }
        for (const k of Object.keys(m.images || {})) if (m.images[k] === old.tex) m.images[k] = tex;
        if (m.maps) m.maps = m.maps.map((t) => (t === old.tex ? tex : t));
        this.bindMaterial(m, ...m.base);
      }
      (this.afterSubmit || (this.afterSubmit = [])).push(() => old.tex.destroy());
    }
    v.force = true;
  },

  removeView(v) {
    const list = this.views || [], i = list.indexOf(v);
    if (i < 0) return;
    list.splice(i, 1); v.removed = true;
    const s = v.state, own = [s.color, s.resolved, s.depth, ...(s.keptTargets?.list || []), s.refl, s.reflDepth, s.gbuf, s.linDepth, s.velTex, s.preDepth, s.aoRaw, s.aoOut, s.aoHist, s.sceneColorTex,
      ...(s.bloom || []).flatMap((b) => [b.tex, b.up]), ...(s.taaTex || []).map((t) => t.tex), s.upTarget?.tex, ...(s.fxTargets?.list || []).map((t) => t.tex), s.hzb?.tex, s.shadowCacheTex];
    if (v.shadows === 'own') own.push(s.shadowTex);
    const out = v.out;
    (this.afterSubmit || (this.afterSubmit = [])).push(() => { for (const t of own) t?.destroy?.(); s.clusterBuffer?.destroy(); if (out) out.tex.destroy(); });
    if (out && this.memory) this.memory.viewBytes -= out.bytes;
    v.state = {};
  },

  renderViews(world, env, canvas, phase, camera) {
    const list = this.views;
    if (!list?.length || !this.shadowTex || this.skip.has('views') || (phase === 'screen' && (this.ptView || this.rtView))) return;
    for (const v of list) {
      if (v.removed || !v.enabled || (phase === 'screen') !== v.screen) continue;
      const due = v.force || v.frames % v.every === 0;
      v.frames++;
      if (!due) continue;
      v.force = false;
      if (v.update) { try { if (v.update(v, camera) === false) continue; } catch (e) { reportError(`view "${v.name}" update: ${e.message || e}`); } }
      if (!v.enabled || v.removed) continue;
      this.renderView(v, world, env, canvas);
    }
  },

  renderView(v, world, env, canvas) {
    const t0 = performance.now(), main = this.viewMain || (this.viewMain = {}), s = v.state;
    for (const k of VIEW_FIELDS) { main[k] = this[k]; this[k] = s[k]; }
    try {
      this.prepareView(v, main, canvas);
      this.checkBindRefs();
      if (!v.warmed && this.prewarmList && this.pipelinesReady) { v.warmed = true; this.warm(() => this.prewarm(this.prewarmList)); }
      const stats = this.renderScene(world, this.renderCamera(v.camera, v.rc), env, v.canvas);
      v.rendered++;
      v.stats = { draws: stats.draws, triangles: stats.triangles, width: this.w, height: this.h, cpuMs: +(performance.now() - t0).toFixed(3), frame: v.rendered };
    } catch (e) { reportError(`view "${v.name}": ${e.message || e}`); v.enabled = false; }
    finally {
      for (const k of VIEW_FIELDS) { s[k] = this[k]; this[k] = main[k]; }
      this.checkBindRefs();
    }
  },

  prepareView(v, main, canvas) {
    const share = v.shadows === 'main';
    const qKey = main.qualityName + '|' + share + '|' + JSON.stringify(v.quality ?? null);
    if (v.qKey !== qKey) {
      v.qKey = qKey;
      const Q = this.constructor.QUALITY, base = typeof v.quality === 'string' && Q[v.quality] ? v.quality : main.qualityName;
      if (typeof v.quality === 'string' && !Q[v.quality]) warn(`view "${v.name}": unknown quality "${v.quality}"`);
      this.q = { ...Q[base], ...(typeof v.quality === 'object' ? v.quality : {}) };
      if (share) Object.assign(this.q, { cascades: main.q.cascades, shadowSize: main.q.shadowSize, shadowDistance: main.q.shadowDistance, shadowInterval: main.q.shadowInterval });
      this.qualityName = base; this.size = [0, 0]; this.cascadeCache = null;
    }
    if (!v.featuresSet) {
      v.featuresSet = true;
      this.features = structuredClone(v.screen && !v.rendering ? main.features : FEATURE_DEFAULTS); this.pendingFeatures = null;
      if (v.rendering) { const list = this.prewarmList; this.prewarmList = null; this.setFeatures(v.rendering); this.prewarmList = list; }
      v.warmed = false; this.size = [0, 0];
    }
    this.inView = true; this.tsPrefix = 'view ' + v.name + ' '; this.debug = ''; this.rtView = ''; this.hzbEnabled = false;
    this.effects = v.effects || [];
    this.viewGrading = v.grading || (v.screen ? null : { vignette: 0 });
    const ex = v.exposure;
    this.exposureFixed = ex === 'own' ? undefined : typeof ex === 'number' ? ex : main.displayExposure ?? main.preExposure ?? 1.2;
    if (share) {
      this.shadowTex = main.shadowTex; this.shadowLayers = main.shadowLayers;
      this.shadowShare = { cascades: main.lastFrame?.cascades || { list: [], splits: [] }, dirFrame: main.dirFrame, dirShadowWanted: main.dirShadowWanted };
    } else { this.shadowShare = null; if (this.shadowTex && this.shadowTex === main.shadowTex) { this.shadowTex = null; this.shadowLayers = []; } }
    if (v.screen) {
      this.fixedSize = null; this.viewRect = v.camera.viewport || [0, 0, 1, 1]; this.outCanvas = canvas; this.outputView = null; this.outputFormat = null; this.outputLoad = 'load';
      this.outputHdr = false; this.outputMips = null;
      v.canvas = v.canvas || {}; v.canvas.clientWidth = canvas.clientWidth; v.canvas.clientHeight = canvas.clientHeight;
    } else {
      const o = v.out;
      this.fixedSize = [o.w, o.h]; this.viewRect = null; this.outCanvas = null; this.outputView = o.view; this.outputFormat = o.tex.format; this.outputLoad = 'clear';
      this.outputHdr = v.output === 'hdr'; this.outputMips = o.mips > 1 ? (enc) => this.viewMips(enc, v) : null;
      v.canvas = v.canvas || {}; v.canvas.clientWidth = o.w; v.canvas.clientHeight = o.h;
    }
  },

  viewMips(enc, v) {
    const o = v.out;
    if (!o.bgs) o.bgs = o.levels.slice(0, -1).map((lv) => this.device.createBindGroup({ layout: this.mipLayout, entries: [{ binding: 0, resource: lv }, { binding: 1, resource: this.samplerClamp }] }));
    const pipe = this.screenPipeline('mip', 'rgba8unorm-srgb', this.mipLayout);
    for (let i = 1; i < o.mips; i++) {
      const pass = enc.beginRenderPass({ label: 'view mip', colorAttachments: [{ view: o.levels[i], loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }], timestampWrites: this.tsw('mips') });
      pass.setPipeline(pipe); pass.setBindGroup(0, o.bgs[i - 1]); pass.draw(3); pass.end();
    }
  },

  viewsInfo() {
    return (this.views || []).map((v) => ({ name: v.name, target: v.screen ? 'screen' : 'texture', output: v.output, size: v.size || null, viewport: v.camera.viewport || null,
      projection: v.camera.projection, enabled: v.enabled, every: v.every, shadows: v.shadows, exposure: v.exposure, quality: v.state.qualityName, rendered: v.rendered,
      features: v.state.features ? { antialias: v.state.features.antialias, ao: !!v.state.features.ao, ssr: !!v.state.features.ssr } : null, ...v.stats }));
  },
};
