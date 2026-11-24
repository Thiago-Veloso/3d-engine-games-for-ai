// Renderer: owns the GPU state and runs one frame. Scene data comes from the World: `model` (+ `transform`) and
// `instances` components, plus one optional `water`, `light`s, `ambientVolume`s and `particles`.
// Frame: batching (batching.js) -> frame setup (passes.js) -> one visible list per view (visibility.js) -> shadow,
// reflection and main passes (passes.js) -> bloom, tone map, game effects (post.js). Resources and pipelines live in
// resources.js and pipelines.js. Each module adds its methods to Renderer.prototype, so `renderer.x` works for all.
import { FRAME_FLOATS, MAX_LIGHTS, MAX_VOLUMES } from './shaders/common.js';
import { Sky } from './sky.js';
import { resources } from './resources.js';
import { pipelines } from './pipelines.js';
import { batching } from './batching.js';
import { visibility } from './visibility.js';
import { passes } from './passes.js';
import { post } from './post.js';
import { skinning } from './skinning.js';
import { warn } from '../core/validate.js';

export const DEBUG_VIEWS = ['normals', 'uv', 'wire', 'overdraw', 'lod', 'cascades'];
export { matrixOf } from './batching.js';

export const QUALITY = {
  low: { cloudOctaves: 4, shadowInterval: [1, 3, 4, 6], lodScale: 0.6, tinyPx: 2.5, renderScale: 0.75, maxDpr: 1, msaa: 4, shadowSize: 1024, cascades: 2, shadowDistance: 70, reflection: 0, textureSize: 512, imageSize: 1024, density: 0.35 },
  medium: { cloudOctaves: 6, shadowInterval: [1, 2, 3, 4], lodScale: 1, tinyPx: 1.5, renderScale: 1, maxDpr: 1, msaa: 4, shadowSize: 2048, cascades: 3, shadowDistance: 110, reflection: 0.5, textureSize: 1024, imageSize: 2048, density: 0.6 },
  high: { cloudOctaves: 6, shadowInterval: [1, 2, 2, 3], lodScale: 1.4, tinyPx: 1, renderScale: 1, maxDpr: 1.5, msaa: 4, shadowSize: 2048, cascades: 4, shadowDistance: 170, reflection: 0.5, textureSize: 1024, imageSize: 4096, density: 1 },
  ultra: { cloudOctaves: 6, shadowInterval: [1, 1, 1, 2], lodScale: 2, tinyPx: 0.6, renderScale: 1, maxDpr: 2, msaa: 4, shadowSize: 4096, cascades: 4, shadowDistance: 260, reflection: 1, textureSize: 2048, imageSize: 8192, density: 1.5 },
};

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
    this.initPalette(); // skinned meshes' joint matrices (skinning.js)
    this.frameMain = gpu.uniform(FRAME_FLOATS * 4, 'frame main');
    this.frameRefl = gpu.uniform(FRAME_FLOATS * 4, 'frame reflection');
    this.shadowViews = [0, 1, 2, 3].map((i) => gpu.uniform(112, 'shadow view ' + i));
    this.instanceBuffer = null; this.instanceCapacity = 0;
    this.lightBuffer = gpu.device.createBuffer({ size: MAX_LIGHTS * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'lights' });
    this.volumeBuffer = gpu.device.createBuffer({ size: MAX_VOLUMES * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'ambient volumes' });
    this.lightCount = 0; this.volumeCount = 0;
    // profiling: turn parts off. Passes: 'shadows', 'reflection', 'water', 'sky', 'particles', 'bloom'. Material classes:
    // 'alphaTest', 'maxDistance', 'terrain', 'opaque'. Engine savings: 'lod', 'occlusion', 'tiny'.
    this.skip = new Set();
    // GPU timestamp queries cost a readback every frame (heavy in Safari): only while measuring. On when `timing` is set
    // (?timing=1, the CLI, the benchmark), while `profiling`, or with env.dynamicResolution (it needs the GPU time).
    this.timing = false;
    this.initTimestamps();
    this.size = [0, 0];
    this.visible = { main: [], reflection: null, shadows: [] };
    this.debug = ''; // debug view (setDebugView)
    // alpha-tested materials in the main pass: a depth prepass of their coverage, then shading with depth-equal (no
    // discard, no alpha-to-coverage in the shaded pass; passes.js mainPass). false: one pass with alpha-to-coverage.
    this.alphaPrepass = true;
  }

  /** Debug view: '' (off), 'normals', 'uv', 'wire', 'overdraw', 'lod', 'cascades' (shaders/mesh.js). Returns the active one. */
  setDebugView(name = '') {
    name = name || '';
    if (name && !DEBUG_VIEWS.includes(name)) { warn(`unknown debug view "${name}" (use ${DEBUG_VIEWS.join(', ')})`); return this.debug; }
    this.debug = name;
    return name;
  }

  initTimestamps() {
    if (!this.gpu.features.has('timestamp-query')) return;
    const d = this.device;
    this.tsQuery = d.createQuerySet({ type: 'timestamp', count: 64 });
    this.tsResolve = d.createBuffer({ size: 512, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    this.tsRead = d.createBuffer({ size: 512, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    this.stats.passes = {};
    this.tsBusy = false;
  }

  setQuality(name) {
    if (!QUALITY[name]) throw new Error('unknown quality ' + name);
    this.q = { ...QUALITY[name] }; this.qualityName = name;
    if (this.prewarmList) this.prewarm(this.prewarmList);
    this.size = [0, 0]; this.shadowTex = null; this.staticVersion = -1;
  }

  /** Renders one frame of the world from the camera. dt (s) advances the renderer's time (wind, particles, flicker). */
  render(world, camera, env, canvas, dt) {
    const t0 = performance.now();
    this.time += dt;
    this.ensureTargets(canvas);
    this.watchStatic(world);
    if (world.renderVersion !== this.staticVersion || this.rebuildPending) { this.rebuildStatic(world); this.staticDirty = true; }
    this.uploadInstances(world);
    this.uploadPalette();
    if (!this.frameBindGroups) this.makeFrameBindGroups();
    const enc = this.device.createCommandEncoder();
    const f = this.setupFrame(enc, world, camera, env);
    this.collectVisible(f);
    const stats = { draws: 0, triangles: 0, instances: 0 };
    this.tsActive = !!this.tsQuery && !this.tsBusy && (this.timing || this.profiling || env.dynamicResolution === true); this.tsNames = [];
    if (this.profiling) stats.byMaterial = {};
    this.shadowPasses(enc, f, stats);
    this.reflectionPass(enc, f, stats);
    this.mainPass(enc, f, world, stats);
    this.postPasses(enc, env);
    this.submit(enc);
    this.adaptResolution(env);
    Object.assign(this.stats, stats, { gpuTiming: !!this.tsQuery && (this.timing || this.profiling || env.dynamicResolution === true), dynScale: this.dynScale || 1, cpuMs: this.stats.cpuMs * 0.9 + (performance.now() - t0) * 0.1, width: this.w, height: this.h });
  }

  /** Submits the frame; while measuring, resolves the timestamps and reads them back (stats.gpuMs, stats.passes). */
  submit(enc) {
    const names = this.tsActive ? this.tsNames.slice() : [];
    if (names.length) { enc.resolveQuerySet(this.tsQuery, 0, names.length * 2, this.tsResolve, 0); enc.copyBufferToBuffer(this.tsResolve, 0, this.tsRead, 0, names.length * 16); }
    this.device.queue.submit([enc.finish()]);
    if (!names.length) return;
    this.tsBusy = true;
    this.tsRead.mapAsync(GPUMapMode.READ).then(() => {
      const t = new BigInt64Array(this.tsRead.getMappedRange());
      const per = {};
      let t0n = t[0], t1n = t[1];
      names.forEach((n, i) => { const a = t[i * 2], b = t[i * 2 + 1]; if (a < t0n) t0n = a; if (b > t1n) t1n = b; per[n] = (per[n] || 0) + Number(b - a) / 1e6; });
      const total = Number(t1n - t0n) / 1e6;
      if (total > 0 && total < 1000) {
        this.stats.gpuMs = this.stats.gpuMs * 0.9 + total * 0.1;
        for (const [n, ms] of Object.entries(per)) this.stats.passes[n] = (this.stats.passes[n] ?? ms) * 0.9 + ms * 0.1;
      }
      this.tsRead.unmap(); this.tsBusy = false;
    }).catch(() => { this.tsBusy = false; });
  }

  /** Timestamp writes for one render pass (per-pass GPU timing in stats.passes). */
  tsw(name) {
    if (!this.tsActive || this.tsNames.length >= 32) return undefined;
    const k = this.tsNames.length; this.tsNames.push(name);
    return { querySet: this.tsQuery, beginningOfPassWriteIndex: k * 2, endOfPassWriteIndex: k * 2 + 1 };
  }

  /**
   * Dynamic resolution: lowers the internal resolution when the GPU cannot hold the target frame time and raises it back
   * when there is room, so the game slows down in sharpness instead of in smoothness. Opt-in: env.dynamicResolution = true;
   * env.targetFps sets the goal (default 60). Off for fixed-size renders (CLI pictures).
   */
  adaptResolution(env) {
    if (env.dynamicResolution !== true || this.fixedSize || !this.tsQuery) { this.dynScale = 1; return; }
    this.dynFrames = (this.dynFrames || 0) + 1;
    if (this.dynFrames < 45) return;
    this.dynFrames = 0;
    const budget = 1000 / (env.targetFps || 60), gpu = this.stats.gpuMs, cur = this.dynScale || 1, min = env.minResolution || 0.6;
    let next = cur;
    if (gpu > budget * 0.92) next = Math.max(min, cur * Math.sqrt(budget * 0.85 / gpu));
    else if (gpu < budget * 0.65 && cur < 1) next = Math.min(1, cur * 1.08);
    next = Math.round(next * 20) / 20;
    if (next !== cur) { this.dynScale = next; }
  }
}

Object.assign(Renderer.prototype, resources, pipelines, batching, visibility, passes, post, skinning);
