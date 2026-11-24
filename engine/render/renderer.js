// Renderer: owns the GPU state and runs one frame. Scene data comes from the World: `model` (+ `transform`) and
// `instances` components, plus one optional `water`, `light`s, `ambientVolume`s and `particles`.
// Frame: batching (batching.js) -> frame setup (passes.js) -> meshlet culling on the GPU (meshlets.js) -> one visible list
// per view (visibility.js) -> shadow,
// reflection and main passes (passes.js) -> bloom, tone map, game effects (post.js). Resources and pipelines live in
// resources.js and pipelines.js. Each module adds its methods to Renderer.prototype, so `renderer.x` works for all.
import { FRAME_FLOATS, MAX_VOLUMES } from './shaders/common.js';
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
import { warn } from '../core/validate.js';

export const DEBUG_VIEWS = ['normals', 'uv', 'wire', 'overdraw', 'lod', 'cascades', 'lights', 'atlas', 'ao', 'velocity', 'gbuffer', 'scenecolor',
  'albedo', 'roughness', 'metallic', 'occlusion', 'height', 'mip', 'texel', 'tiling', 'layers'];
export { matrixOf } from './batching.js';

// Rendering features per quality (docs/rendering.md): maxLights (nearest kept), lightsPerCluster, lightShadows (spot and
// point shadow atlas: lights, atlas size, largest tile, tile renders per frame), ao (scale of the AO buffer, slices,
// steps per side; 0 = off), ssr (ray steps; 0 = off), probeSize (reflection probe face size), refractionCopies (scene color
// refreshes for overlapping glass).
export const QUALITY = {
  low: { cloudOctaves: 4, shadowInterval: [1, 3, 4, 6], lodScale: 0.6, tinyPx: 2.5, renderScale: 0.75, maxDpr: 1, msaa: 4, shadowSize: 1024, cascades: 2, shadowDistance: 70, reflection: 0, textureBudgetMB: 384, textureSize: 512, imageSize: 1024, density: 0.35,
    maxLights: 128, lightsPerCluster: 32, lightShadows: { count: 2, atlas: 1024, maxTile: 256, updates: 6 }, ao: 0, ssr: 0, probeSize: 64, refractionCopies: 0,
    grass: { density: 0.45, radius: 0.6, capture: 512, capacity: 60000 }, maxDecals: 128, decalsPerCluster: 16 },
  medium: { cloudOctaves: 6, shadowInterval: [1, 2, 3, 4], lodScale: 1, tinyPx: 1.5, renderScale: 1, maxDpr: 1, msaa: 4, shadowSize: 2048, cascades: 3, shadowDistance: 110, reflection: 0.5, textureBudgetMB: 1024, textureSize: 1024, imageSize: 2048, density: 0.6,
    maxLights: 256, lightsPerCluster: 64, lightShadows: { count: 8, atlas: 2048, maxTile: 512, updates: 12 }, ao: { scale: 0.5, slices: 2, steps: 6 }, ssr: 24, probeSize: 128, refractionCopies: 2,
    grass: { density: 0.7, radius: 0.85, capture: 1024, capacity: 160000 }, maxDecals: 256, decalsPerCluster: 24 },
  high: { cloudOctaves: 6, shadowInterval: [1, 2, 2, 3], lodScale: 1.4, tinyPx: 1, renderScale: 1, maxDpr: 1.5, msaa: 4, shadowSize: 2048, cascades: 4, shadowDistance: 170, reflection: 0.5, textureBudgetMB: 1536, textureSize: 1024, imageSize: 4096, density: 1,
    maxLights: 1024, lightsPerCluster: 64, lightShadows: { count: 16, atlas: 4096, maxTile: 1024, updates: 24 }, ao: { scale: 0.5, slices: 3, steps: 8 }, ssr: 40, probeSize: 256, refractionCopies: 4,
    grass: { density: 1, radius: 1, capture: 1024, capacity: 300000 }, maxDecals: 512, decalsPerCluster: 32 },
  ultra: { cloudOctaves: 6, shadowInterval: [1, 1, 1, 2], lodScale: 2, tinyPx: 0.6, renderScale: 1, maxDpr: 2, msaa: 4, shadowSize: 4096, cascades: 4, shadowDistance: 260, reflection: 1, textureBudgetMB: 3072, textureSize: 2048, imageSize: 8192, density: 1.5,
    maxLights: 1024, lightsPerCluster: 96, lightShadows: { count: 32, atlas: 4096, maxTile: 1024, updates: 48 }, ao: { scale: 1, slices: 4, steps: 8 }, ssr: 64, probeSize: 256, refractionCopies: 8,
    grass: { density: 1.3, radius: 1.25, capture: 2048, capacity: 500000 }, maxDecals: 1024, decalsPerCluster: 32 },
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
    this.frameProbe = gpu.uniform(FRAME_FLOATS * 4, 'frame probe');
    this.shadowViews = Array.from({ length: 12 }, (_, i) => gpu.uniform(112, 'shadow view ' + i)); // 4 cascades x (sun + 2 directional lights)
    this.instanceBuffer = null; this.instanceCapacity = 0;
    this.initBatching(); // static blocks (base world and regions), render origin
    // floating origin: when the camera gets farther than `threshold` m from the render origin (any axis), the origin moves to
    // the camera rounded to `snap` m; false keeps it where it is (setOrigin moves it by hand)
    this.originAuto = { threshold: 1024, snap: 256 };
    this.memory = { meshes: 0, meshBytes: 0, materials: 0, textures: 0, textureBytes: 0 };
    this.shaderRefs = new Map(); // custom shader key -> live materials using it (their pipelines leave the cache with the last one)
    this.volumeBuffer = gpu.device.createBuffer({ size: MAX_VOLUMES * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'ambient volumes' });
    this.lightCount = 0; this.volumeCount = 0;
    this.initLighting(); // lights buffer, clusters, light shadow atlas (lighting.js)
    this.initScreen(); // TAA, AO, SSR, scene color (screen.js)
    this.initProbes(); // baked reflection probes (probes.js)
    this.initGrass(); // GPU grass fields (grass.js)
    this.initDecals(); // projected decals (decals.js)
    this.initImpostors(); // octahedral impostors of far copies (impostors.js)
    // profiling: turn parts off. Passes: 'shadows', 'reflection', 'water', 'sky', 'particles', 'bloom', 'lightShadows', 'ao',
    // 'ssr', 'taa', 'transparent', 'probes', 'grass', 'decals'. Material classes: 'alphaTest', 'maxDistance', 'terrain', 'opaque'. Engine
    // savings: 'lod', 'occlusion', 'tiny', 'clusters' (without them every pixel loops the nearest 64 lights).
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
    if (this.prewarmList) this.prewarm(this.prewarmList = this.prewarmList.filter((m) => !m.destroyed));
    this.size = [0, 0]; this.shadowTex?.destroy(); this.shadowTex = null; this.staticVersion = -1;
    this.bakeProbes?.(); // probe resolution follows the quality
  }

  /** Renders one frame of the world from the camera. dt (s) advances the renderer's time (wind, particles, flicker). */
  render(world, camera, env, canvas, dt) {
    const t0 = performance.now();
    this.time += dt;
    this.ensureTargets(canvas);
    this.world = world;
    this.followOrigin(camera);
    this.watchStatic(world);
    if (world.renderVersion !== this.staticVersion || this.rebuildPending) this.rebuildStatic(world);
    this.rebuildRegions(world); // streamed regions whose content changed (within a time budget)
    this.flushReleases(world);
    this.uploadInstances(world);
    this.uploadPalette();
    const enc = this.device.createCommandEncoder();
    const f = this.setupFrame(enc, world, this.renderCamera(camera), env);
    if (this.meshletMeshes) this.meshletBatches(); // meshlet batches (meshlets.js): the CPU lists leave them out
    this.collectVisible(f);
    const stats = { draws: 0, triangles: 0, instances: 0 };
    this.tsActive = !!this.tsQuery && !this.tsBusy && (this.timing || this.profiling || env.dynamicResolution === true); this.tsNames = [];
    if (this.profiling) stats.byMaterial = {};
    this.clusterPass(enc, f);
    if (this.meshletMeshes) this.meshletPass(enc, f); // their clusters culled on the GPU
    this.decalPass(enc, f); // decal lists per cluster (decals.js)
    this.grassPass(enc, f); // grass: ground capture, tint, blades of this view (grass.js)
    if (this.screen.ssr || (this.q.refractionCopies > 0 && this.visible.main.some((it) => it.material.transparent))) this.ensureSceneColor();
    if (!this.frameBindGroups) this.makeFrameBindGroups(); // after anything this frame may have recreated (lights, atlas, clusters)
    this.shadowPasses(enc, f, stats);
    this.lightShadowPass(enc, f, stats);
    this.reflectionPass(enc, f, stats);
    this.prepass(enc, f, stats);
    this.aoPasses(enc, f);
    this.mainPass(enc, f, world, stats);
    const image = this.taaPass(enc, f); // HDR image of this frame (TAA output, or the main pass's resolved color)
    this.postPasses(enc, env, image);
    this.submit(enc);
    if (this.afterSubmit?.length) { const l = this.afterSubmit; this.afterSubmit = []; for (const fn of l) fn(); }
    this.updateImpostors(); // bakes a queued impostor once its asset's materials are ready (impostors.js)
    this.updateProbes(world); // bakes a reflection probe that needs it (after the frame: it uses this frame's sun and shadows)
    this.adaptResolution(env);
    Object.assign(this.stats, stats, { gpuTiming: !!this.tsQuery && (this.timing || this.profiling || env.dynamicResolution === true), dynScale: this.dynScale || 1, cpuMs: this.stats.cpuMs * 0.9 + (performance.now() - t0) * 0.1, width: this.w, height: this.h });
  }

  /** Moves the render origin near the camera when it got too far (originAuto); positions on the GPU stay small and exact. */
  followOrigin(camera) {
    const a = this.originAuto, p = camera.position, O = this.origin;
    if (!a || Math.max(Math.abs(p[0] - O[0]), Math.abs(p[1] - O[1]), Math.abs(p[2] - O[2])) <= a.threshold) return;
    this.setOrigin(p.map((v) => Math.round(v / a.snap) * a.snap));
  }
  /** The camera as the renderer sees it: its position relative to the render origin (everything else unchanged). */
  renderCamera(camera) {
    const O = this.origin, rc = this.rcam || (this.rcam = { position: [0, 0, 0] });
    rc.position[0] = camera.position[0] - O[0]; rc.position[1] = camera.position[1] - O[1]; rc.position[2] = camera.position[2] - O[2];
    rc.yaw = camera.yaw; rc.pitch = camera.pitch; rc.fov = camera.fov; rc.near = camera.near; rc.world = camera;
    rc.forward = () => camera.forward();
    return rc;
  }
  /** World position -> render position (relative to the render origin). */
  toRender(p) { const O = this.origin; return [p[0] - O[0], p[1] - O[1], p[2] - O[2]]; }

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

Object.assign(Renderer.prototype, resources, pipelines, batching, visibility, passes, post, skinning, lighting, screen, probes, meshlets, grass, decals, impostors);
