import { GPU } from './gpu/gpu.js';
import { World } from './core/world.js';
import { Renderer, QUALITY } from './render/renderer.js';
import { TexturePool } from './assets/textures.js';
import { AssetLibrary, kit } from './assets/library.js';
import { Camera, Input, Player } from './scene/player.js';
import { EnvAnimator, applyEnv } from './scene/environment.js';
import { Animator } from './animation/animation.js';
import { SkeletalSystem } from './animation/skeletal.js';
import { GpuAnimation } from './animation/gpu-animation.js';
import { Wheel, Pointer, screenRay, pickGround, pickCollider } from './scene/controllers.js';
import { toScreen } from './scene/screen.js';
import { Outliner } from './render/outline.js';
import { Colliders } from './scene/colliders.js';
import { EnginePhysics } from './physics/engine-physics.js';
import { Collider } from './physics/world.js';
import { PhysicsDebug } from './physics/debug-draw.js';
import { AudioSystem } from './audio/audio.js';
import { Hud } from './debug/hud.js';
import { Settings, Performance } from './scene/performance.js';
import { installDebugApi } from './debug/api.js';
import { SHIP } from './core/ship.js';
import { Streamer } from './world/streaming.js';
import { NavMesh } from './nav/navmesh.js';
import { drawNavmesh } from './nav/debug-draw.js';
import './nav/query.js';
import './nav/crowd.js';
import { DEG, m4 } from './core/math.js';
import { Clock } from './core/time.js';
import { StateStore } from './core/state.js';
import { Levels } from './scene/levels.js';
import { matrixOf } from './render/renderer.js';
import { isTerrainLayers } from './render/shaders/layers.js';
import { checkKeys, ENV_SCHEMA, ADD_SCHEMA, INSTANCES_SCHEMA, COPY_SCHEMA, LIGHT_SCHEMA, RENDER_SCHEMA, PERFORMANCE_SCHEMA, PROBE_SCHEMA, GI_VOLUME_SCHEMA, GRASS_SCHEMA, GRASS_KIND_SCHEMA, DECAL_SCHEMA, IMPOSTOR_SCHEMA, NAVMESH_SCHEMA, warn } from './core/validate.js';

export const VIEW_MODES = ['', 'wire', 'wirelod', 'wireframe'];

export class Engine {
  static async start({ canvas, game, quality = 'medium', params = new URLSearchParams(location.search), hud = true, pack = null } = {}) {
    const e = new Engine();
    e.pack = pack;
    const api = installDebugApi(e);
    if (api) window.engine = api;
    try {
      await e.init(canvas, game, quality, params, hud);
    } catch (err) {
      e.fail(err);
    }
    return e;
  }

  async init(canvas, game, quality, params, hudOn) {
    this.canvas = canvas;
    this.params = params;
    this.gameName = game;
    this.hud = new Hud(document.body, hudOn && params.get('hud') !== '0');
    performance.mark('motor:start');
    this.gpu = await GPU.create(canvas);
    performance.mark('motor:gpu');
    this.gpu.device.lost.then((info) => { if (info.reason !== 'destroyed') this.fail(new Error('WebGPU device lost: ' + (info.message || info.reason) + '. Reload the page.')); });
    this.textures = new TexturePool();
    this.renderer = new Renderer(this.gpu, this.textures, QUALITY[quality] ? quality : 'medium');
    const size = params.get('size');
    if (size) this.renderer.fixedSize = size.split('x').map(Number);
    this.world = new World();
    this.camera = new Camera();
    this.input = new Input(canvas);
    this.input.onKey = (ev) => this.onKey(ev);
    this.player = new Player(this);
    this.wheel = new Wheel(canvas); this.pointer = new Pointer(canvas);
    this.envAnim = new EnvAnimator(this);
    this.animator = new Animator(this);
    this.skeletal = new SkeletalSystem(this);
    this.controller = null;
    this.debugKeys = SHIP ? null : { fly: 'KeyF', hud: 'KeyH', mute: 'KeyM', timeForward: 'BracketRight', timeBack: 'BracketLeft', view: 'KeyV', rayTracing: 'KeyR', quality: true };
    this.audio = new AudioSystem(this);
    if (params.get('mute') === '1') this.audio.muted = true;
    this.physics = new EnginePhysics(this);
    this.colliders = new Colliders(this.physics.recordHooks());
    this.physicsDebug = new PhysicsDebug(this);
    this.clock = new Clock(this);
    this.state = new StateStore(this);
    this.world.addSystem(() => this.clock.runTicks(this), 39, 'real');
    this.world.addSystem((w, dt) => { if (this.clock.drivesPhysics()) this.physics.follow(this.clock.alpha); else this.physics.update(dt); }, 40, 'physics');
    this.streams = [];
    this.world.addSystem(() => { for (const s of this.streams) s.update(); }, -50, 'real');
    this.navmeshes = [];
    this.world.addSystem(() => { for (let i = 0; i < this.navmeshes.length; i++) this.navmeshes[i].update(); }, -40, 'real');
    this.crowds = [];
    this.world.addSystem((w, dt) => { for (let i = 0; i < this.crowds.length; i++) this.crowds[i].update(dt); }, 10, 'navigation');
    this.world.onDestroy((id) => {
      this.colliders.removeOwner(id);
      this.physics.entityDestroyed(id);
      for (const lid of this.world.get(id, 'lightIds') || []) this.world.destroy(lid);
    });
    this.heightAt = null;
    this.env = { time: 15, clouds: 0.45, fog: { density: 0.0025, heightFalloff: 0.05, height: 0 } };
    this.assets = new AssetLibrary(this.renderer, game);
    this.assets.keepData = params.get('keepData') === '1';
    if (this.pack) this.assets.pack = this.textures.pack = this.renderer.images.pack = this.pack;
    if (params.get('record') === '1') {
      const { Recorder } = await import('./debug/record.js');
      this.recorder = this.assets.recorder = this.textures.recorder = this.renderer.images.recorder = new Recorder(this);
    }
    this.scene = new SceneAPI(this);
    this.frames = 0;
    if (game) await this.loadGame(game);
    performance.mark('motor:setup');
    this.applyUrl(params);
    this.renderer.prewarmList = [...this.assets.materials.values()];
    if (params.get('pipelines') === 'sync') this.renderer.asyncPipelines = false;
    const tc = performance.now();
    this.hud.loading('Compiling shaders...');
    if (this.renderer.asyncPipelines === false) this.renderer.prewarm(this.renderer.prewarmList);
    else await this.renderer.prewarmAsync(this.renderer.prewarmList);
    this.renderer.pipelinesReady = true; this.renderer.live = () => this.running && !this.failed; this.renderer.compileMs = performance.now() - tc;
    this.lastT = performance.now();
    this.running = params.get('paused') !== '1';
    this.ready = true;
    performance.mark('motor:ready');
    requestAnimationFrame((t) => this.loop(t));
    this.perf?.start();
    if (params.get('telemetry') === '1') import('./debug/telemetry.js').then((m) => { this.telemetry = new m.Telemetry(this); });
    if (params.get('bench')) import('./debug/bench.js').then((m) => (params.get('bench') === 'diag' ? m.runDiagnosis(this) : m.runBench(this, { seconds: Number(params.get('bench')) > 1 ? Number(params.get('bench')) : 12 })));
  }

  async loadGame(name) {
    this.hud.loading('Loading ' + name + '...');
    const mod = await import(`/games/${name}/game.js`);
    const setup = mod.setup || mod.default;
    if (typeof setup !== 'function') throw new Error(`games/${name}/game.js must export setup(scene, kit)`);
    await setup(this.scene, kit);
    const st = this.player.start;
    if (st && this.player.mode === 'walk') this.player.place(st.x, st.z, st.yaw);
  }

  applyUrl(p) {
    if (p.get('q') && QUALITY[p.get('q')]) this.renderer.setQuality(p.get('q'));
    if (p.get('time')) this.env.time = Number(p.get('time'));
    if (p.get('timing') === '1') this.renderer.timing = true;
    if (p.get('alphaPrepass') === '0') this.renderer.alphaPrepass = false;
    if (p.get('meshlets') === '0') this.renderer.meshletsEnabled = false;
    if (p.get('culling') === '0') this.renderer.gpuCullEnabled = false;
    if (p.get('hzb') === '0') this.renderer.hzbEnabled = false;
    if (p.get('fogcull') === '0') this.renderer.fogCullEnabled = false;
    if (p.get('shadowcull') === '0') this.renderer.shadowCullEnabled = false;
    const fx = {};
    if (p.get('aa')) fx.antialias = p.get('aa');
    for (const k of ['ao', 'ssr']) if (p.get(k)) fx[k] = p.get(k) !== '0';
    if (p.get('contact')) fx.contactShadows = p.get('contact') !== '0';
    if (p.get('rt')) { const v = p.get('rt').split(','), on = (k) => v.includes(k) || v.includes('1'); fx.rayTracing = p.get('rt') === '0' ? false : p.get('rt') === 'pathtrace' ? 'pathtrace' : { shadows: on('shadows'), ao: on('ao'), reflections: on('reflections'), gi: on('gi'), lights: on('lights'), refraction: on('refraction'), coloredShadows: on('coloredShadows'), translucency: on('translucency') }; }
    if (p.get('ptsamples')) this.renderer.ptSamples = Number(p.get('ptsamples'));
    if (p.get('ptbounces')) this.renderer.ptBounces = Number(p.get('ptbounces'));
    const pto = {};
    if (p.get('ptclamp')) pto.clamp = Number(p.get('ptclamp'));
    if (p.get('ptdenoise')) pto.denoise = p.get('ptdenoise') === '0' ? false : Number(p.get('ptdenoise')) || true;
    for (const k of ['emissive', 'sky']) if (p.get('pt' + k)) pto[k] = p.get('pt' + k) !== '0';
    if (Object.keys(pto).length) this.renderer.ptOptions = pto;
    if (p.get('rtscale') && fx.rayTracing !== false && fx.rayTracing !== 'pathtrace') fx.rayTracing = { ...(fx.rayTracing || {}), scale: Number(p.get('rtscale')) };
    if (p.get('gi')) fx.gi = p.get('gi') !== '0';
    if (fx.gi !== false && (p.get('girays') || p.get('giprobes'))) fx.gi = { ...(p.get('girays') ? { rays: Number(p.get('girays')) } : {}), ...(p.get('giprobes') ? { probes: Number(p.get('giprobes')) } : {}) };
    const res = p.get('res'), upscale = p.get('upscale');
    if (res || upscale) { const v = String(res || ''), n = parseFloat(v); fx.resolution = { ...(!res ? {} : v.endsWith('ms') ? { frameMs: n } : n > 4 ? { pixels: n } : { scale: n }), ...(upscale ? { upscale } : {}) }; }
    if (p.get('shadows')) { const [samples, blockers, softness] = p.get('shadows').split(',').map(Number); fx.shadows = { samples, ...(blockers >= 0 ? { blockers } : {}), ...(softness >= 0 ? { softness } : {}) }; }
    if (Object.keys(fx).length) this.renderer.setFeatures(fx);
    if (p.get('debug')) this.renderer.setDebugView(p.get('debug'));
    if (p.get('fly') === '1' && !SHIP) import('./debug/freefly.js').then((m) => { this.freeFly = new m.FreeFly(this); });
    if (p.get('physics') === 'debug') this.physicsDebug.set(true);
    if (p.get('nav') === 'debug') this.navDebug(true);
    const autotune = Number(p.get('autotune')), cap = Number(p.get('cap')), perf = {};
    if (autotune > 0) Object.assign(perf, { target: autotune, auto: true, force: p.get('retune') === '1' });
    if (cap > 0) Object.assign(perf, { cap, ...(autotune > 0 ? {} : { target: cap }) });
    if (p.get('watch') === '1') perf.watch = true;
    if (p.get('pacing')) perf.pacing = p.get('pacing');
    if (Object.keys(perf).length) this.scene.performance(perf);
    const cam = p.get('cam');
    if (cam) {
      const v = cam.split(',').map(Number);
      this.camera.position = v.slice(0, 3);
      if (p.get('look')) this.camera.lookAt(p.get('look').split(',').map(Number));
      else if (v.length >= 5) { this.camera.yaw = v[3] * DEG; this.camera.pitch = v[4] * DEG; }
      this.player.mode = 'fly';
    }
  }

  onKey(ev) {
    const d = this.debugKeys; if (!d || this.input.boundKeys.has(ev.code)) return;
    if (ev.code === d.fly && !this.controller) { this.player.mode = this.player.mode === 'fly' ? 'walk' : 'fly'; this.player.vel = [0, 0, 0]; }
    if (ev.code === d.hud) this.hud.toggle();
    if (ev.code === d.mute) this.audio.muted = !this.audio.muted;
    if (ev.code === d.view) { const modes = VIEW_MODES, i = modes.indexOf(this.renderer.debug || ''); this.renderer.setDebugView(modes[(i + 1) % modes.length]); }
    if (ev.code === d.rayTracing && !ev.repeat) this.toggleRayTracing();
    if (ev.code === d.timeForward) this.env.time = (this.env.time ?? 12) + 0.25;
    if (ev.code === d.timeBack) this.env.time = (this.env.time ?? 12) - 0.25;
    if (d.quality) { const q = { Digit1: 'low', Digit2: 'medium', Digit3: 'high', Digit4: 'ultra', Digit5: 'max' }[ev.code]; if (q) this.renderer.setQuality(q, { defer: true }); }
  }

  toggleRayTracing() {
    const r = this.renderer, cur = (r.pendingFeatures || r.features).rayTracing;
    if (cur) this.rtLast = cur;
    r.setFeatures({ rayTracing: cur ? false : this.rtLast || true }, { defer: !!this.running && !!this.ready });
    return !cur;
  }

  loop(t) {
    requestAnimationFrame((tt) => this.loop(tt));
    const raw = t - (this.lastRaf ?? t); this.lastRaf = t;
    if (raw > 1 && raw < 100) { const v = this.rafDeltas || (this.rafDeltas = []); v.push(raw); if (v.length > 31) v.shift(); if (v.length === 31 && (this.frames & 15) === 0) this.vsyncMs = v.slice().sort((a, b) => a - b)[15]; }
    if (!this.running || this.failed) return;
    const elapsed = t - this.lastT, vs = this.vsyncMs || 1000 / 60;
    if (this.frameCap > 0 && elapsed < 1000 / this.frameCap - vs / 2) return;
    const dt = Math.min(0.1, Math.max(0, (this.pacing === 'even' ? Math.max(1, Math.round(elapsed / vs)) * vs : elapsed) / 1000));
    this.lastT = t;
    const c0 = performance.now();
    this.frame(dt);
    if (this.perf) this.perf.frame(elapsed, performance.now() - c0);
  }

  setFrameCap(fps = 0, pacing) {
    this.frameCap = fps > 0 ? Number(fps) : 0;
    if (pacing) this.pacing = pacing;
    return this.frameCap;
  }

  frame(dt) {
    if (!this.frames) performance.mark('motor:first-frame');
    this.input.update(dt);
    const C = this.clock;
    C.advance(dt);
    this.world.update(dt, this.renderer.time, C);
    if (this.freeFly) this.freeFly.update(dt);
    else if (this.controller) {
      if (this.player.ctrl) this.player.ctrl.enabled = false;
      if (this.player.enabled) this.controller.update(C.dtFor('controller', dt), this.input, this);
    } else this.player.update(this.player.mode === 'fly' ? dt : C.dtFor('controller', dt), this.input);
    this.envAnim.update(C.dtFor('environment', dt));
    this.audio.update(dt);
    this.renderer.render(this.world, this.camera, this.env, this.canvas, dt, C.dtFor('render', dt));
    this.physicsDebug.frame();
    this.frames++;
    this.fps = this.fps ? this.fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05 : 60;
    this.hud.update(this);
  }

  render() {
    if (!this.ready || this.failed) return;
    this.skeletal.flush();
    if (!this.running) for (const s of this.streams) s.update();
    this.renderer.toolRender = true;
    try { this.renderer.render(this.world, this.camera, this.env, this.canvas, 0); } finally { this.renderer.toolRender = false; }
    this.physicsDebug.frame();
  }

  navDebug(on = true, opts = {}) {
    this.navDebugOpts = opts;
    if (!this.navDraw) this.navDraw = (g, P) => { for (const n of this.navmeshes) if (n.debug !== false) drawNavmesh(n, g, P, { ...this.navDebugOpts, ...(typeof n.debug === 'object' ? n.debug : {}) }); };
    return this.physicsDebug.overlay(this.navDraw, !!on);
  }

  fail(err) {
    this.failed = true;
    this.error = String(err && err.stack || err);
    console.error(err);
    this.hud?.error(this.error);
  }
}

export class SceneAPI {
  constructor(engine) { this.engine = engine; }
  get kit() { return kit; }
  get quality() { return this.engine.renderer.qualityName; }
  get density() { return this.engine.renderer.q.density; }

  environment(env, opts) { checkKeys(env, ENV_SCHEMA, 'environment'); return applyEnv(this.engine.env, env, opts); }
  view(opts = {}) {
    const cam = opts.camera instanceof Camera ? opts.camera : new Camera({ fov: 60, ...(opts.camera || {}) });
    return this.engine.renderer.addView(cam, { ...opts, camera: undefined });
  }
  get views() { return this.engine.renderer.views || []; }
  volumetric(opts = {}) {
    const r = this.engine.renderer;
    r.setVolumetric(opts);
    const h = { get params() { return r.volume.params; }, set: (o) => { r.setVolumetric(o); return h; }, get enabled() { return !!r.volume?.opts.enabled; }, set enabled(x) { if (r.volume) r.volume.opts.enabled = !!x; },
      remove: () => { r.volume = null; }, stats: () => ({ ...r.volume?.stats }), get opts() { return r.volume?.opts; } };
    return h;
  }
  get settings() { return this.engine.settings || (this.engine.settings = new Settings(this.engine)); }
  performance(opts) {
    const e = this.engine;
    if (opts) checkKeys(opts, PERFORMANCE_SCHEMA, 'performance');
    if (!e.perf) e.perf = new Performance(e);
    return opts ? e.perf.configure(opts) : e.perf;
  }
  rendering(opts) { checkKeys(opts, RENDER_SCHEMA, 'rendering'); return this.engine.renderer.setFeatures(opts, { defer: !!this.engine.running && !!this.engine.ready }); }
  reflectionProbe(opts) { checkKeys(opts, PROBE_SCHEMA, 'reflectionProbe'); return this.engine.renderer.addProbe(opts); }
  irradianceVolume(opts = {}) { checkKeys(opts, GI_VOLUME_SCHEMA, 'irradianceVolume'); return this.engine.renderer.addIrradianceVolume(opts); }
  grass(opts = {}) {
    const check = (o) => { checkKeys(o, GRASS_SCHEMA, 'grass'); (o.kinds || []).forEach((k, i) => checkKeys(k, GRASS_KIND_SCHEMA, 'grass kind ' + i)); };
    check(opts);
    const r = this.engine.renderer, { benders = [], enabled = true, ...rest } = opts, field = r.addGrass(rest), engine = this.engine;
    field.enabled = enabled;
    const handle = {
      field, benders,
      set: (o) => { check(o); const { benders: b, enabled: e, ...x } = o; if (b) handle.benders = b; if (e !== undefined) field.enabled = e; r.setGrass(field, x); return handle; },
      remove: () => r.removeGrass(field),
      get enabled() { return field.enabled; }, set enabled(v) { field.enabled = !!v; },
      stats: () => ({ ...field.stats }),
    };
    field.benders = () => handle.benders.map((b) => {
      if (b === 'player') { const p = engine.camera.position; return [p[0], engine.player?.feet ?? p[1] - 1.7, p[2], 0.4]; }
      const t = b.entity !== undefined ? engine.world.get(b.entity, 'transform') : null, p = t ? t.position : b.position, o = b.offset || [0, 0, 0];
      return p ? [p[0] + o[0], p[1] + o[1], p[2] + o[2], b.radius ?? 0.5] : null;
    }).filter(Boolean);
    return handle;
  }
  decal(opts = {}) {
    checkKeys(opts, DECAL_SCHEMA, 'decal');
    const r = this.engine.renderer, rec = r.addDecal(opts);
    const h = { rec, set: (o) => { checkKeys(o, DECAL_SCHEMA, 'decal'); r.setDecal(rec, o); return h; }, remove: () => r.removeDecal(rec), get opts() { return rec.opts; } };
    return h;
  }
  impostor(asset, opts = {}) { checkKeys(opts, IMPOSTOR_SCHEMA, 'impostor'); return this.engine.renderer.addImpostor(asset, opts).ready; }
  asset(name, params) { return this.engine.assets.load(name, params); }
  build(fn, params) { return this.engine.assets.load(fn, params); }
  data(fn, params) { return this.engine.assets.data(fn, params); }
  releaseAsset(asset) { this.engine.assets.release(asset); }

  add(asset, opts = {}) {
    checkKeys(opts, ADD_SCHEMA, `add(${asset?.name || 'asset'}) options`);
    const { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1, static: isStatic = true, name, collider = true, body, region } = opts;
    const id = this.engine.world.create({ ...(region !== undefined ? { region } : {}), transform: { position, rotation, scale }, model: { asset, static: asset.skeleton ? false : isStatic }, name: name || asset.name });
    if (asset.skeleton) this.engine.skeletal.create(id, asset);
    if (collider && asset.collider) {
      const cols = this.addCollider(asset.collider, { position, rotation, scale }, id);
      this.engine.world.add(id, 'colliders', cols);
    }
    if (asset.lights) this.engine.world.add(id, 'lightIds', this.placeLights(asset.lights, { position, rotation, scale }));
    if (body) this.engine.physics.body(id, typeof body === 'string' ? { type: body } : body);
    return id;
  }
  placeLights(lights, t) {
    const m = matrixOf(t);
    return lights.map((l) => this.light({ ...l, position: m4.point(m, l.position || [0, 0, 0]),
      direction: l.direction ? m4.point(m, l.direction).map((v, i) => v - m[12 + i]) : undefined }));
  }
  light({ position = [0, 2, 0], ...opts } = {}) {
    checkKeys(opts, LIGHT_SCHEMA, 'light options');
    return this.engine.world.create({ transform: { position }, light: { type: 'point', intensity: 3, range: 8, color: '#ffd9a0', ...opts }, name: opts.name || 'light' });
  }
  ambientVolume({ center, size, ambient = 0.15, softness = 0.6, name } = {}) {
    return this.engine.world.create({ ambientVolume: { center, size, ambient, softness }, name: name || 'ambient volume' });
  }
  instances(asset, list, opts = {}) {
    checkKeys(opts, INSTANCES_SCHEMA, `instances(${asset?.name || 'asset'}) options`);
    for (let i = 0; i < Math.min(8, list.length); i++) checkKeys(list[i], COPY_SCHEMA, `instances(${asset?.name || 'asset'}) copy`);
    const { collider = true, name, region, cell } = opts;
    const inst = { asset, list, colliders: null, ...(cell ? { cell } : {}) };
    const id = this.engine.world.create({ ...(region !== undefined ? { region } : {}), instances: inst, name: name || asset.name + ' x' + list.length });
    if (collider && asset.collider) inst.colliders = list.map((t) => this.addCollider(asset.collider, t, id));
    return id;
  }
  removeInstance(entity, index) {
    const inst = this.engine.world.get(entity, 'instances');
    if (!inst || !inst.list[index] || inst.list[index].removed) return false;
    inst.list[index].removed = true;
    for (const c of inst.colliders?.[index] || []) c.enabled = false;
    this.changedInstance(inst.list[index], entity);
    return true;
  }
  restoreInstance(entity, index) {
    const inst = this.engine.world.get(entity, 'instances');
    if (!inst || !inst.list[index]?.removed) return false;
    inst.list[index].removed = false;
    for (const c of inst.colliders?.[index] || []) c.enabled = true;
    this.changedInstance(inst.list[index], entity);
    return true;
  }
  updateInstance(entity, index, t) {
    const inst = this.engine.world.get(entity, 'instances');
    if (!inst || !inst.list[index]) return false;
    const copy = Object.assign(inst.list[index], t);
    const old = inst.colliders?.[index];
    if (old?.length) {
      const enabled = old[0].enabled;
      this.removeCollider(old);
      inst.colliders[index] = this.addCollider(inst.asset.collider, copy, entity);
      for (const c of inst.colliders[index]) c.enabled = enabled;
    }
    this.changedInstance(copy, entity);
    return true;
  }
  changedInstance(copy, entity) { if (!this.engine.renderer.updateStatic(copy)) this.engine.world.touchRender(entity); }
  addCollider(c, t = {}, owner) {
    if (Array.isArray(c)) return c.flatMap((one) => this.addCollider(one, t, owner));
    if (c.type !== 'box' && c.type !== 'cylinder') return [this.engine.physics.placeCollider(c, t, owner)];
    const s = typeof t.scale === 'number' ? t.scale : t.scale ? Math.max(t.scale[0], t.scale[2]) : 1;
    const sy = typeof t.scale === 'number' ? t.scale : t.scale ? t.scale[1] : 1;
    const p = t.position || [0, 0, 0], yaw = ((t.rotation && t.rotation[1]) || 0) * DEG;
    let rec = null;
    if (c.type === 'cylinder') {
      const base = c.base || 0;
      rec = { type: 'cylinder', x: p[0], z: p[2], radius: c.radius * s, bottom: p[1] + base * sy - (base > 0 ? 0 : 1), top: p[1] + (base + (c.height ?? 10)) * sy };
    } else if (c.type === 'box') {
      const off = c.center || [0, 0, 0], base = off[1] || 0;
      const cx = p[0] + (off[0] * Math.cos(yaw) + off[2] * Math.sin(yaw)) * s, cz = p[2] + (-off[0] * Math.sin(yaw) + off[2] * Math.cos(yaw)) * s;
      rec = { type: 'box', x: cx, z: cz, hx: (c.size[0] / 2) * s, hz: (c.size[2] / 2) * s, yaw: yaw + (c.yaw || 0) * DEG, bottom: p[1] + base * sy - (base > 0 ? 0 : 1), top: p[1] + (base + c.size[1]) * sy };
    }
    if (!rec) return [];
    if (c.walkable) rec.walkable = true;
    if (c.name) rec.name = c.name;
    if (c.surface) rec.surface = c.surface;
    rec.enabled = true;
    this.engine.colliders.add(rec, owner);
    return [rec];
  }
  removeCollider(recs) { for (const r of [].concat(recs)) { if (r instanceof Collider) { if (r.body) r.body.remove(); else r.remove(); } else this.engine.colliders.remove(r); } }
  colliders(entity, name) {
    const list = this.engine.world.get(entity, 'colliders') || [];
    return name === undefined ? list : list.filter((c) => c.name === name);
  }
  get physics() { return this.engine.physics; }
  get input() { return this.engine.input; }
  get audio() { return this.engine.audio; }
  sound(name, opts) { return this.engine.audio.add(name, opts); }
  async terrain(t, material) {
    if (!isTerrainLayers(material.layers)) material = { mapping: 'world', lod: false, ...material };
    const asset = this.engine.assets.fromParts({ parts: t.chunks.map((c) => (c.vertices ? { data: c, material } : { mesh: c, material })) }, 'terrain');
    this.engine.heightAt = t.heightAt;
    this.engine.terrainData = t;
    this.engine.physics.terrain(t);
    this.engine.renderer.occluder = t.heightmap;
    this.engine.world.create({ transform: { position: [0, 0, 0] }, model: { asset, static: true }, name: 'terrain' });
    return asset;
  }
  water(opts) {
    const w = { level: 0, ...opts };
    if (!w.heightmap && this.engine.terrainData) w.heightmap = this.engine.terrainData.heightmap;
    this.engine.world.create({ water: w, name: 'water' });
    return w;
  }
  player({ position = [0, 0], yaw = 0, mode = 'walk', keys, ...tune } = {}) {
    const p = this.engine.player;
    for (const k of ['walkSpeed', 'runSpeed', 'flySpeed', 'jumpSpeed', 'gravity', 'eye', 'radius', 'stepHeight', 'mouseSensitivity']) if (tune[k] !== undefined) p[k] = tune[k];
    if (keys) p.keys = { ...p.keys, ...keys };
    p.mode = mode;
    const [x, z] = position.length === 3 ? [position[0], position[2]] : position;
    p.place(x, z, yaw);
    if (position.length === 3 && mode === 'fly') this.engine.camera.position = position.slice();
  }
  controller(name) {
    const e = this.engine;
    if (name && typeof name === 'object') e.controller = name;
    else if (name === 'first-person' || name === 'fly') { e.controller = null; e.player.mode = name === 'fly' ? 'fly' : 'walk'; }
    else if (name === 'none') e.controller = { update() {} };
    else throw new Error('unknown controller ' + name + " (use 'first-person', 'fly', 'none' or an object with update(dt, input, engine))");
    e.input.pointerLock = !(e.controller && e.controller.pointerLock === false);
    if (!e.input.pointerLock && document.pointerLockElement) document.exitPointerLock();
    return e.controller || e.player;
  }
  debugKeys(map) { this.engine.debugKeys = map === false ? null : { ...(this.engine.debugKeys || {}), ...map }; }
  get pick() { const e = this.engine; return { ray: (x, y) => screenRay(e, x, y), ground: (x, y) => pickGround(e, x, y), collider: (x, y) => pickCollider(e, x, y) }; }
  toScreen(target, opts) { return toScreen(this.engine, target, opts); }
  outline(opts = {}) { const r = this.engine.renderer; return (r.outliner || (r.outliner = new Outliner(r))).group(opts); }
  stream(opts) { const s = new Streamer(this.engine, opts); this.engine.streams.push(s); return s; }
  navmesh(opts = {}) {
    checkKeys(opts, NAVMESH_SCHEMA, 'navmesh');
    const n = new NavMesh(this.engine, opts);
    this.engine.navmeshes.push(n);
    if (opts.debug) this.engine.navDebug(true);
    return n;
  }
  origin(opts = {}) {
    const r = this.engine.renderer;
    if (opts.auto !== undefined) r.originAuto = opts.auto ? { threshold: 1024, snap: 256, ...(typeof opts.auto === 'object' ? opts.auto : {}) } : false;
    if (opts.origin) r.setOrigin(opts.origin);
    return { origin: r.origin.slice(), auto: r.originAuto };
  }
  camera(o = {}) { return this.engine.camera.set(o); }
  system(fn, order = 0, opts = {}) {
    if (typeof opts === 'string') opts = { group: opts };
    if (opts.fixed) return this.engine.clock.addTick(fn, order);
    return this.engine.world.addSystem(fn, order, opts.group || 'game');
  }
  get time() { return this.engine.clock; }
  get state() { return this.engine.state; }
  get levels() { return this.levelManager().levels; }
  get store() { return this.levelManager().store; }
  levelManager() { return this.engine.levels || (this.engine.levels = new Levels(this.engine, this)); }
  level(src, opts) { return this.levelManager().load(src, opts); }
  load(src, opts = {}) { const L = this.levelManager().load(src, opts); return (L.active || L.ready).then(() => L); }
  unload(level) { return level.unload(); }
  switchLevel(from, to, opts) { return this.levelManager().switch(from, to, opts); }
  persist(id) { return this.levelManager().persist(id); }
  snapshot(opts) { return this.engine.state.snapshot(opts); }
  restore(snap) { return this.engine.state.restore(snap); }
  get world() { return this.engine.world; }

  animate(entity, props, opts) { return this.engine.animator.animate(entity, props, opts); }
  skeleton(entity) {
    const a = this.engine.world.get(entity, 'skeleton');
    if (!a) throw new Error(`entity ${entity} has no skeleton (place an asset that has one: a skinned glTF, or a builder returning skeleton)`);
    return a;
  }
  gpuAnimation(asset, opts = {}) {
    const g = new GpuAnimation(this.engine, asset, opts);
    (this.engine.gpuAnimations || (this.engine.gpuAnimations = [])).push(g);
    return g;
  }
  transition(env, seconds = 3, opts) { checkKeys(env, ENV_SCHEMA, 'transition'); return this.engine.envAnim.transition(env, seconds, opts); }
  envKeyframes(list) {
    for (const k of list) { checkKeys(k, { day: true, hour: true, env: true }, 'envKeyframes entry'); checkKeys(k.env, ENV_SCHEMA, 'envKeyframes env'); }
    this.engine.envAnim.keyframes(list);
  }
  async setAsset(entity, assetOrName, params) {
    const w = this.engine.world, asset = typeof assetOrName === 'string' ? await this.asset(assetOrName, params) : assetOrName;
    const model = w.get(entity, 'model'), t = w.get(entity, 'transform');
    if (!model || !t) throw new Error('setAsset: entity has no model');
    const phys = this.engine.physics, body = w.get(entity, 'body');
    let keep = null;
    if (body) {
      const joints = [...phys.joints].filter((j) => j.a === body || j.b === body).length;
      keep = { opts: body.opts || {}, v: body.v.slice(), w: body.w.slice(), joints };
      w.remove(entity, 'colliders'); w.remove(entity, 'body');
      phys.removeBody(body); phys.owned.get(entity)?.delete(body);
    } else this.removeCollider(w.get(entity, 'colliders') || []);
    for (const lid of w.get(entity, 'lightIds') || []) w.destroy(lid);
    model.asset = asset;
    this.engine.skeletal.remove(entity); w.remove(entity, 'skeleton');
    if (asset.skeleton) { model.static = false; this.engine.skeletal.create(entity, asset); }
    if (keep) {
      phys.body(entity, { ...keep.opts, velocity: keep.v, angularVelocity: keep.w });
      if (keep.joints) warn(`setAsset: entity ${entity} had ${keep.joints} joint(s) on its body; the body was rebuilt for the new asset and they were removed (add them again)`);
    } else if (asset.collider) w.add(entity, 'colliders', this.addCollider(asset.collider, t, entity)); else w.remove(entity, 'colliders');
    if (asset.lights) w.add(entity, 'lightIds', this.placeLights(asset.lights, t)); else w.remove(entity, 'lightIds');
    w.touchRender(entity);
    return asset;
  }
  debugHud(on) { const h = this.engine.hud; if (h && h.visible !== on) h.toggle(); }
}
