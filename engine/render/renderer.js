import { FRAME_FLOATS, MAX_VOLUMES, MAX_GI_VOLUMES } from './shaders/common.js';
import { Sky } from './sky.js';
import { resources } from './resources.js';
import { pipelines } from './pipelines.js';
import { batching } from './batching.js';
import { visibility } from './visibility.js';
import { passes } from './passes.js';
import { post } from './post.js';
import { skinning } from './skinning.js';
import { lighting } from './lighting.js';
import { screen } from './screen.js';
import { probes } from './probes.js';
import { meshlets } from './meshlets.js';
import { grass } from './grass.js';
import { decals } from './decals.js';
import { impostors } from './impostors.js';
import { exposure } from './exposure.js';
import { gpuCulling } from './gpucull.js';
import { views } from './views.js';
import { volumetric } from './volumetric.js';
import { lightStats } from './lightstats.js';
import { irradiance } from './irradiance.js';
import { giGather } from './gi-gather.js';
import { pathTraceMode } from './pathtrace-mode.js';
import { warn } from '../core/validate.js';

export const DEBUG_VIEWS = ['normals', 'uv', 'wire', 'wirelod', 'wireframe', 'overdraw', 'lod', 'cascades', 'lights', 'atlas', 'ao', 'velocity', 'gbuffer', 'scenecolor',
  'albedo', 'roughness', 'metallic', 'occlusion', 'height', 'mip', 'texel', 'tiling', 'layers', 'sunshadow', 'pathtrace', 'gi', 'giprobes', 'rt', 'rtdepth', 'rtheat', 'rtao', 'rtshadow'];
const RAYTRACE_MODULE = './raytrace.js';
export { matrixOf } from './batching.js';

export const QUALITY = {
  low: { gi: { rays: 64, probes: 64, camera: [{ spacing: 1, counts: [12, 6, 12] }] }, volumetric: [64, 32], rtScale: 0.5, rtRays: 1, rtGIScale: 0.25, rtReflRays: 1, shadowFilter: { samples: 8, blockers: 0 }, localShadowFilter: { samples: 6, blockers: 0 }, cloudOctaves: 4, shadowInterval: [1, 3, 4, 6], lodScale: 0.6, tinyPx: 2.5, pixelDensity: Infinity, msaa: 4, shadowSize: 1024, cascades: 2, shadowDistance: 70, reflection: 0, textureBudgetMB: 384, textureSize: 512, imageSize: 1024, density: 0.35,
    maxLights: 128, lightsPerCluster: 32, lightShadows: { count: 2, atlas: 1024, maxTile: 256, updates: 6 }, ao: 0, ssr: 0, probeSize: 64, refractionCopies: 0,
    grass: { density: 0.45, radius: 0.6, capture: 512, capacity: 60000 }, maxDecals: 128, decalsPerCluster: 16 },
  medium: { gi: { rays: 96, probes: 128, camera: [{ spacing: 0.5, counts: [16, 8, 16] }, { spacing: 2, counts: [12, 6, 12] }] }, volumetric: [128, 64], rtScale: 0.5, rtRays: 1, rtGIScale: 0.25, rtReflRays: 1, shadowFilter: { samples: 12, blockers: 8 }, localShadowFilter: { samples: 12, blockers: 8 }, cloudOctaves: 6, shadowInterval: [1, 2, 3, 4], lodScale: 1, tinyPx: 1.5, pixelDensity: Infinity, msaa: 4, shadowSize: 2048, cascades: 3, shadowDistance: 110, reflection: 0.5, textureBudgetMB: 1024, textureSize: 1024, imageSize: 2048, density: 0.6,
    maxLights: 256, lightsPerCluster: 64, lightShadows: { count: 8, atlas: 2048, maxTile: 512, updates: 12 }, ao: { scale: 0.5, slices: 2, steps: 6 }, ssr: 24, probeSize: 128, refractionCopies: 2,
    grass: { density: 0.7, radius: 0.85, capture: 1024, capacity: 160000 }, maxDecals: 256, decalsPerCluster: 24 },
  high: { gi: { rays: 128, probes: 256, camera: [{ spacing: 0.5, counts: [16, 8, 16] }, { spacing: 2, counts: [16, 8, 16] }] }, volumetric: [160, 96], rtScale: 0.75, rtRays: 1, rtGIScale: 0.35, rtReflRays: 2, shadowFilter: { samples: 16, blockers: 12 }, localShadowFilter: { samples: 16, blockers: 12 }, cloudOctaves: 6, shadowInterval: [1, 2, 2, 3], lodScale: 1.4, tinyPx: 1, pixelDensity: Infinity, msaa: 4, shadowSize: 2048, cascades: 4, shadowDistance: 170, reflection: 0.5, textureBudgetMB: 1536, textureSize: 1024, imageSize: 4096, density: 1,
    maxLights: 1024, lightsPerCluster: 64, lightShadows: { count: 16, atlas: 4096, maxTile: 1024, updates: 24 }, ao: { scale: 0.5, slices: 3, steps: 8 }, ssr: 40, probeSize: 256, refractionCopies: 4,
    grass: { density: 1, radius: 1, capture: 1024, capacity: 300000 }, maxDecals: 512, decalsPerCluster: 32 },
  ultra: { gi: { rays: 192, probes: 512, camera: [{ spacing: 0.5, counts: [20, 10, 20] }, { spacing: 2, counts: [16, 8, 16] }] }, volumetric: [192, 128], rtScale: 1, rtRays: 1, rtGIScale: 0.5, rtReflRays: 2, shadowFilter: { samples: 24, blockers: 16 }, localShadowFilter: { samples: 24, blockers: 16 }, cloudOctaves: 6, shadowInterval: [1, 1, 1, 2], lodScale: 2, tinyPx: 0.6, pixelDensity: Infinity, msaa: 4, shadowSize: 4096, cascades: 4, shadowDistance: 260, reflection: 1, textureBudgetMB: 3072, textureSize: 2048, imageSize: 8192, density: 1.5,
    maxLights: 1024, lightsPerCluster: 96, lightShadows: { count: 32, atlas: 4096, maxTile: 1024, updates: 48 }, ao: { scale: 1, slices: 4, steps: 8 }, ssr: 64, probeSize: 256, refractionCopies: 8,
    grass: { density: 1.3, radius: 1.25, capture: 2048, capacity: 500000 }, maxDecals: 1024, decalsPerCluster: 32 },
  max: { gi: { rays: 224, probes: 4096, camera: [{ spacing: 0.5, counts: [20, 10, 20] }, { spacing: 2, counts: [16, 8, 16] }] }, volumetric: [256, 128], rtScale: 1, rtRays: 2, rtGIScale: 0.5, rtReflRays: 4, shadowFilter: { samples: 32, blockers: 24 }, localShadowFilter: { samples: 32, blockers: 24 }, cloudOctaves: 8, shadowInterval: [1, 1, 1, 1], lodScale: 3, tinyPx: 0.4, pixelDensity: Infinity, msaa: 4, shadowSize: 4096, cascades: 4, shadowDistance: 400, reflection: 1, textureBudgetMB: 4096, textureSize: 2048, imageSize: 8192, density: 1.5,
    maxLights: 1024, lightsPerCluster: 128, lightShadows: { count: 48, atlas: 4096, maxTile: 1024, updates: 96 }, ao: { scale: 1, slices: 6, steps: 12 }, ssr: 96, probeSize: 512, refractionCopies: 16,
    grass: { density: 1.5, radius: 1.5, capture: 2048, capacity: 800000 }, maxDecals: 1024, decalsPerCluster: 48 },
};

export const QUALITY_PARTS = {
  shadows: ['shadowSize', 'cascades', 'shadowDistance', 'shadowFilter', 'shadowInterval', 'localShadowFilter', 'lightShadows'],
  textures: ['textureSize', 'imageSize', 'textureBudgetMB'],
};
export function qualityOf(name, parts = {}) {
  const q = { ...QUALITY[name] };
  for (const [part, level] of Object.entries(parts)) if (QUALITY_PARTS[part] && QUALITY[level]) for (const k of QUALITY_PARTS[part]) q[k] = QUALITY[level][k];
  return q;
}

export class Renderer {
  constructor(gpu, textures, quality = 'medium') {
    this.gpu = gpu; this.device = gpu.device; this.textures = textures;
    this.q = { ...QUALITY[quality] }; this.qualityName = quality;
    this.pipelines = new Map();
    this.meshId = 1; this.matId = 1;
    this.stats = { draws: 0, triangles: 0, instances: 0, gpuMs: 0, cpuMs: 0 };
    this.staticVersion = -1;
    this.sky = new Sky(gpu);
    this.time = 0;
    this.initLayouts();
    this.initDefaults();
    this.initPalette();
    this.frameMain = gpu.uniform(FRAME_FLOATS * 4, 'frame main');
    this.frameRefl = gpu.uniform(FRAME_FLOATS * 4, 'frame reflection');
    this.frameProbe = gpu.uniform(FRAME_FLOATS * 4, 'frame probe');
    this.shadowViews = Array.from({ length: 12 }, (_, i) => gpu.uniform(112, 'shadow view ' + i));
    this.instanceBuffer = null; this.instanceCapacity = 0;
    this.initBatching();
    this.originAuto = { threshold: 1024, snap: 256 };
    this.memory = { meshes: 0, meshBytes: 0, materials: 0, textures: 0, textureBytes: 0 };
    this.shaderRefs = new Map();
    this.volumeBuffer = gpu.device.createBuffer({ size: (MAX_VOLUMES + 1 + 2 * MAX_GI_VOLUMES) * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'ambient volumes' });
    this.lightCount = 0; this.volumeCount = 0;
    this.initLighting();
    this.initIrradiance();
    this.initScreen();
    this.initProbes();
    this.initGrass();
    this.initDecals();
    this.initImpostors();
    this.skip = new Set();
    this.exposureInstant = true;
    this.timing = false;
    this.initTimestamps();
    this.size = [0, 0];
    this.visible = { main: [], reflection: null, shadows: [] };
    this.debug = '';
    this.alphaPrepass = true;
  }

  setDebugView(name = '') {
    name = name || '';
    if (name && !DEBUG_VIEWS.includes(name)) { warn(`unknown debug view "${name}" (use ${DEBUG_VIEWS.join(', ')})`); return this.debug; }
    this.rtView = name.startsWith('rt') ? name : '';
    this.ptView = name === 'pathtrace';
    const gi = this.giDebugView(name);
    this.debug = this.rtView ? (name === 'rt' ? 'normals' : '') : this.ptView || gi ? '' : name;
    if (this.rtView || this.ptView) this.rayTracer();
    if (!this.ptView && this.rt && !this.giActive()) this.rt.allMaterials = false;
    return name;
  }

  rayTracer() {
    return this.rtLoad || (this.rtLoad = import(RAYTRACE_MODULE).then(async (m) => { const rt = new m.RayTracer(this); await rt.compiled; return (this.rt = rt); }));
  }

  prepareRayTracing() {
    if (this.rtPrep) return this.rtPrep;
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    return this.rtPrep = this.rayTracer().then(async (rt) => {
      this.rtPreparing = true;
      await Promise.all([rt.prepareLighting(), rt.prepareReflect(), rt.prepareGI(), rt.prepareSurface()]);
      for (let i = 0; i < 600 && !rt.warm(); i++) await frame();
      return rt;
    }).finally(() => { this.rtPreparing = false; this.rtPrep = null; });
  }

  rayTracingState() {
    const p = this.pendingFeatures, F = this.features, s = this.screen || {};
    if (p && !!p.rayTracing !== !!F.rayTracing) return p.rayTracing ? 'starting' : 'stopping';
    if (F.pathTrace) return 'pathtrace';
    if (!F.rayTracing) return 'off';
    return s.rtShadows || s.rtAO || s.rtRefl || s.rtGI || s.rtLocal || s.rtGlass || s.rtThin ? [s.rtShadows && 'shadows', s.rtAO && 'ao', s.rtRefl && 'reflections', s.rtGI && 'gi', s.rtLocal && 'lights', s.rtGlass && 'refraction', s.rtTint && 'coloredShadows', s.rtThin && 'translucency'].filter(Boolean).join('+') : 'starting';
  }

  initTimestamps() {
    if (!this.gpu.features.has('timestamp-query')) return;
    const d = this.device;
    this.tsQuery = d.createQuerySet({ type: 'timestamp', count: 192 });
    this.tsResolve = d.createBuffer({ size: 1536, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.tsRead = d.createBuffer({ size: 1536, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    this.stats.passes = {};
    this.tsBusy = false;
  }

  setQuality(name, { defer = false } = {}) {
    if (!QUALITY[name]) throw new Error('unknown quality ' + name);
    const apply = () => {
      if (this.pendingQuality !== name) return;
      this.pendingQuality = null;
      this.q = qualityOf(name, this.qParts); this.qualityName = name;
      if (this.prewarmList && !defer) this.prewarm(this.prewarmList = this.prewarmList.filter((m) => !m.destroyed));
      this.size = [0, 0]; this.shadowTex?.destroy(); this.shadowTex = null; this.staticVersion = -1;
      this.bakeProbes?.();
    };
    this.pendingQuality = name;
    if (!defer || !this.pipelinesReady || !this.prewarmList || this.asyncPipelines === false) { defer = false; apply(); return null; }
    const q0 = this.q;
    this.q = qualityOf(name, this.qParts);
    const ready = this.warm(() => this.prewarm(this.prewarmList = this.prewarmList.filter((m) => !m.destroyed)));
    this.q = q0;
    if (!this.pipelinesPending()) { apply(); return null; }
    return ready.then(apply);
  }

  setQualityParts(parts, opts) {
    this.qParts = { ...(this.qParts || {}), ...parts };
    for (const k of Object.keys(this.qParts)) if (!this.qParts[k]) delete this.qParts[k];
    return this.setQuality(this.pendingQuality || this.qualityName, opts);
  }

  render(world, camera, env, canvas, dt, gameDt = dt) {
    const t0 = performance.now();
    this.time += gameDt; this.frameDt = dt;
    this.world = world;
    this.followOrigin(camera);
    this.watchStatic(world);
    if (world.renderVersion !== this.staticVersion || this.rebuildPending) this.rebuildStatic(world);
    this.rebuildRegions(world);
    this.flushReleases(world);
    this.uploadInstances(world);
    this.uploadPalette();
    if (this.meshletMeshes) this.meshletBatches();
    this.tsActive = !!this.tsQuery && !this.tsBusy && (this.timing || this.profiling || !!this.dynamicTarget(env)); this.tsNames = [];
    if (this.views?.length) this.renderViews(world, env, canvas, 'texture', camera);
    this.viewRect = camera.viewport || null;
    const stats = this.renderScene(world, this.renderCamera(camera), env, canvas);
    if (this.outliner) this.outliner.draw(canvas);
    if (this.views?.length) this.renderViews(world, env, canvas, 'screen', camera);
    this.finishTimestamps();
    if (this.afterSubmit?.length) { const l = this.afterSubmit; this.afterSubmit = []; for (const fn of l) fn(); }
    this.updateImpostors();
    this.updateProbes(world);
    this.adaptResolution(env, dt);
    Object.assign(this.stats, stats, { gpuTiming: !!this.tsQuery && (this.timing || this.profiling || !!this.dynamicTarget(env)), dynScale: this.dynScale || 1, cpuMs: this.stats.cpuMs * 0.9 + (performance.now() - t0) * 0.1,
      width: this.w, height: this.h, pixels: this.w * this.h, output: [this.ow, this.oh], display: this.display, scale: +this.resScale.toFixed(3), upscale: this.upscaleMode });
  }

  renderScene(world, camera, env, canvas) {
    this.ensureTargets(canvas);
    const enc = this.device.createCommandEncoder();
    const f = this.setupFrame(enc, world, camera, env);
    this.collectVisible(f);
    const stats = { draws: 0, triangles: 0, instances: 0 };
    if (this.profiling && !this.inView) stats.byMaterial = {};
    this.clusterPass(enc, f);
    if (this.meshletMeshes) this.meshletPass(enc, f);
    this.gpuCullPass(enc);
    this.decalPass(enc, f);
    if (!this.inView) this.grassPass(enc, f);
    if (this.screen.ssr || (this.q.refractionCopies > 0 && this.visible.main.some((it) => it.material.transparent))) this.ensureSceneColor();
    if (!this.frameBindGroups) this.makeFrameBindGroups();
    this.shadowPasses(enc, f, stats);
    if (!this.inView) this.lightShadowPass(enc, f, stats);
    this.reflectionPass(enc, f, stats);
    this.prepass(enc, f, stats);
    this.aoPasses(enc, f);
    this.giPass(enc, f);
    this.giGatherPass(enc);
    this.rtLightingPass(enc, f);
    if (!this.frameBindGroups) this.makeFrameBindGroups();
    this.mainPass(enc, f, world, stats);
    this.volumetricPass(enc, f);
    const image = this.taaPass(enc, f);
    if ((this.ptView || this.pathTraceTop()) && this.rt && !this.inView) this.rt.pathTrace(enc, f, image, this.screen.taa ? [this.taaTex[0].tex.width, this.taaTex[0].tex.height] : [this.w, this.h]);
    this.postPasses(enc, env, image);
    if (this.outputMips) this.outputMips(enc);
    if (!this.inView && this.rt && (this.rtView || this.rt.keep || this.rtPreparing)) this.rt.frame(enc, f, this.rtView);
    this.device.queue.submit([enc.finish()]);
    return stats;
  }

  followOrigin(camera) {
    const a = this.originAuto, p = camera.position, O = this.origin;
    if (!a || Math.max(Math.abs(p[0] - O[0]), Math.abs(p[1] - O[1]), Math.abs(p[2] - O[2])) <= a.threshold) return;
    this.setOrigin(p.map((v) => Math.round(v / a.snap) * a.snap));
  }
  renderCamera(camera, rc = this.rcam || (this.rcam = { position: [0, 0, 0] })) {
    const O = this.origin;
    rc.position[0] = camera.position[0] - O[0]; rc.position[1] = camera.position[1] - O[1]; rc.position[2] = camera.position[2] - O[2];
    rc.yaw = camera.yaw; rc.pitch = camera.pitch; rc.fov = camera.fov; rc.zoom = camera.zoom; rc.near = camera.near; rc.world = camera;
    rc.projection = camera.projection; rc.orthoSize = camera.orthoSize; rc.far = camera.far; rc.clip = camera.clip || null;
    rc.forward = () => camera.forward(); rc.up = () => camera.up ? camera.up() : [0, 1, 0];
    return rc;
  }
  toRender(p) { const O = this.origin; return [p[0] - O[0], p[1] - O[1], p[2] - O[2]]; }

  submit(enc) { this.device.queue.submit([enc.finish()]); }
  finishTimestamps() {
    const names = this.tsActive ? this.tsNames.slice() : [];
    if (!names.length) return;
    const enc = this.device.createCommandEncoder();
    enc.resolveQuerySet(this.tsQuery, 0, names.length * 2, this.tsResolve, 0); enc.copyBufferToBuffer(this.tsResolve, 0, this.tsRead, 0, names.length * 16);
    this.device.queue.submit([enc.finish()]);
    this.tsBusy = true;
    this.tsRead.mapAsync(GPUMapMode.READ).then(() => {
      const t = new BigInt64Array(this.tsRead.getMappedRange());
      const per = {};
      let t0n = t[0], t1n = t[1];
      let prevEnd = t[0];
      names.forEach((n, i) => { const a = t[i * 2], b = t[i * 2 + 1]; if (a < t0n) t0n = a; if (b > t1n) t1n = b; const from = a > prevEnd ? a : prevEnd; per[n] = (per[n] || 0) + (b > from ? Number(b - from) / 1e6 : 0); if (b > prevEnd) prevEnd = b; });
      const total = Number(t1n - t0n) / 1e6;
      if (this.passLog && total > 0 && total < 1000) this.passLog.push({ total, per: { ...per } });
      this.stats.passSpans = names.map((n, i) => [n, +(Number(t[i * 2] - t0n) / 1e6).toFixed(3), +(Number(t[i * 2 + 1] - t0n) / 1e6).toFixed(3)]);
      if (total > 0 && total < 1000) {
        this.stats.gpuMs = this.stats.gpuMs * 0.9 + total * 0.1;
        const gs = this.gpuSamples || (this.gpuSamples = []); gs.push(total); if (gs.length > 240) gs.shift();
        for (const n of Object.keys(this.stats.passes)) if (!(n in per)) per[n] = 0;
        for (const [n, ms] of Object.entries(per)) this.stats.passes[n] = (this.stats.passes[n] ?? ms) * 0.9 + ms * 0.1;
      }
      this.tsRead.unmap(); this.tsBusy = false;
    }).catch(() => { this.tsBusy = false; });
  }

  tsw(name) {
    if (!this.tsActive || this.tsNames.length >= 96) return undefined;
    const k = this.tsNames.length; this.tsNames.push(this.tsPrefix ? this.tsPrefix + name : name);
    return { querySet: this.tsQuery, beginningOfPassWriteIndex: k * 2, endOfPassWriteIndex: k * 2 + 1 };
  }

  dynamicTarget(env) {
    const R = this.features.resolution;
    if (this.fixedSize) return 0;
    if (R?.mode === 'frameMs') return R.frameMs;
    return env.dynamicResolution === true && (!R || R.mode === 'quality') ? 1000 / (env.targetFps || 60) : 0;
  }
  adaptResolution(env, dt) {
    const budget = this.dynamicTarget(env), R = this.features.resolution;
    if (!budget) { this.dynScale = 0; return; }
    const min = R?.mode === 'frameMs' ? R.min : env.minResolution || 0.75, max = R?.mode === 'frameMs' ? R.max : 1;
    if (!this.dynScale) this.dynScale = max;
    const dts = this.dynDts || (this.dynDts = []);
    if (dt > 0) dts.push(dt * 1000);
    this.dynFrames = (this.dynFrames || 0) + 1;
    if (this.dynFrames < (this.dynWindow || 45)) return;
    this.dynFrames = 0;
    const cur = this.dynScale;
    let next = cur;
    if (this.tsQuery) {
      const gpu = this.stats.gpuMs;
      if (gpu > budget * 0.92) next = cur * Math.sqrt(budget * 0.85 / gpu);
      else if (gpu < budget * 0.7) next = cur * Math.min(1.1, Math.sqrt(budget * 0.8 / Math.max(gpu, 0.1)));
    } else if (dts.length > 20) {
      const sorted = dts.slice().sort((x, y) => x - y), frame = sorted[sorted.length >> 1];
      this.stats.frameEstMs = frame;
      const wait = this.dynWait || 3;
      this.dynCalm = (this.dynCalm || 0) + 1;
      if (frame > budget * 1.1) { next = cur * Math.max(0.8, Math.sqrt(budget / frame)); if (this.dynRose) this.dynWait = Math.min(16, wait * 2); this.dynRose = false; this.dynCalm = 0; }
      else if (frame < budget * 0.7) { next = cur * 1.1; this.dynRose = true; this.dynCalm = 0; }
      else if (frame <= budget * 1.03 && this.dynCalm >= wait) { next = cur + 0.05; this.dynRose = true; this.dynCalm = 0; }
      else this.dynRose = false;
    }
    dts.length = 0;
    next = Math.min(max, Math.max(min, Math.round(next * 20) / 20));
    this.dynScale = next;
  }
}

Object.assign(Renderer.prototype, resources, pipelines, batching, visibility, passes, post, skinning, lighting, screen, probes, meshlets, grass, decals, impostors, exposure, gpuCulling, views, volumetric, lightStats, irradiance, giGather, pathTraceMode);
Renderer.QUALITY = QUALITY;
