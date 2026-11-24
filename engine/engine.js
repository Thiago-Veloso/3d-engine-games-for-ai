// Engine entry point: owns the world, renderer, assets, player and the frame loop, and exposes the scene API to games
// and the debug API (window.engine) to tools and agents.
import { GPU } from './gpu/gpu.js';
import { World } from './core/world.js';
import { Renderer, QUALITY } from './render/renderer.js';
import { TexturePool } from './assets/textures.js';
import { AssetLibrary, kit } from './assets/library.js';
import { Camera, Input, Player } from './scene/player.js';
import { EnvAnimator } from './scene/environment.js';
import { Animator } from './animation/animation.js';
import { SkeletalSystem } from './animation/skeletal.js';
import { Wheel, Pointer, screenRay, pickGround, pickCollider } from './scene/controllers.js';
import { Colliders } from './scene/colliders.js';
import { EnginePhysics } from './physics/engine-physics.js';
import { Collider } from './physics/world.js';
import { PhysicsDebug } from './physics/debug-draw.js';
import { AudioSystem } from './audio/audio.js';
import { Hud } from './debug/hud.js';
import { installDebugApi } from './debug/api.js';
import { Streamer } from './world/streaming.js';
import { DEG, m4 } from './core/math.js';
import { matrixOf } from './render/renderer.js';
import { isTerrainLayers } from './render/shaders/layers.js';
import { checkKeys, ENV_SCHEMA, ADD_SCHEMA, INSTANCES_SCHEMA, COPY_SCHEMA, LIGHT_SCHEMA, RENDER_SCHEMA, PROBE_SCHEMA, GRASS_SCHEMA, GRASS_KIND_SCHEMA, DECAL_SCHEMA, IMPOSTOR_SCHEMA, warn } from './core/validate.js';

export class Engine {
  static async start({ canvas, game, quality = 'medium', params = new URLSearchParams(location.search), hud = true } = {}) {
    const e = new Engine();
    window.engine = installDebugApi(e);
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
    this.gpu = await GPU.create(canvas);
    // a lost device (GPU process reset, memory pressure, a reclaimed background tab) stops the game with a visible error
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
    this.skeletal = new SkeletalSystem(this); // skinned characters (component 'skeleton'), after the game's systems
    this.controller = null; // null = the built-in first-person walker/flyer (player.js)
    this.debugKeys = { fly: 'KeyF', hud: 'KeyH', mute: 'KeyM', timeForward: 'BracketRight', timeBack: 'BracketLeft', quality: true };
    this.audio = new AudioSystem(this); // silent until the first click or key press
    if (params.get('mute') === '1') this.audio.muted = true;
    this.physics = new EnginePhysics(this); // collision world, bodies, joints, characters (docs/physics.md)
    this.colliders = new Colliders(this.physics.recordHooks()); // placed assets' box and cylinder colliders, mirrored in physics
    this.physicsDebug = new PhysicsDebug(this); // collider wireframes over the game (?physics=debug)
    this.world.addSystem((w, dt) => this.physics.update(dt), 40); // after the game's systems, before skeletal animation
    this.streams = []; // world streaming (scene.stream, docs/streaming.md): before the game's systems
    this.world.addSystem(() => { for (const s of this.streams) s.update(); }, -50);
    // destroying an entity removes what the engine made for it: its colliders, bodies and the lights its asset declared
    this.world.onDestroy((id) => {
      this.colliders.removeOwner(id);
      this.physics.entityDestroyed(id);
      for (const lid of this.world.get(id, 'lightIds') || []) this.world.destroy(lid);
    });
    this.heightAt = null;
    this.env = { time: 15, clouds: 0.45, fog: { density: 0.0025, heightFalloff: 0.05, height: 0 } };
    this.assets = new AssetLibrary(this.renderer, game);
    this.scene = new SceneAPI(this);
    this.frames = 0;
    if (game) await this.loadGame(game);
    this.applyUrl(params);
    this.renderer.prewarmList = [...this.assets.materials.values()];
    this.renderer.prewarm(this.renderer.prewarmList); // compile every shader now, not mid-game
    this.lastT = performance.now();
    this.running = params.get('paused') !== '1';
    this.ready = true;
    requestAnimationFrame((t) => this.loop(t));
    if (params.get('bench')) import('./debug/bench.js').then((m) => (params.get('bench') === 'diag' ? m.runDiagnosis(this) : m.runBench(this, { seconds: Number(params.get('bench')) > 1 ? Number(params.get('bench')) : 12 })));
  }

  async loadGame(name) {
    this.hud.loading('Loading ' + name + '...');
    const mod = await import(`/games/${name}/game.js`);
    const setup = mod.setup || mod.default;
    if (typeof setup !== 'function') throw new Error(`games/${name}/game.js must export setup(scene, kit)`);
    await setup(this.scene, kit);
    // colliders added after scene.player() may put a floor under the start point: settle the player on it
    const st = this.player.start;
    if (st && this.player.mode === 'walk') this.player.place(st.x, st.z, st.yaw);
  }

  applyUrl(p) {
    if (p.get('q') && QUALITY[p.get('q')]) this.renderer.setQuality(p.get('q'));
    if (p.get('time')) this.env.time = Number(p.get('time'));
    if (p.get('timing') === '1') this.renderer.timing = true; // GPU timestamps every frame (off by default: costly in Safari)
    if (p.get('alphaPrepass') === '0') this.renderer.alphaPrepass = false; // alpha-tested in one pass (A/B comparisons)
    if (p.get('meshlets') === '0') this.renderer.meshletsEnabled = false; // meshlet meshes drawn the usual way (A/B comparisons)
    // rendering features for A/B comparisons: aa=msaa|taa|none, ao=0|1, ssr=0|1 (override the game's scene.rendering)
    const fx = {};
    if (p.get('aa')) fx.antialias = p.get('aa');
    for (const k of ['ao', 'ssr']) if (p.get(k)) fx[k] = p.get(k) !== '0';
    if (Object.keys(fx).length) this.renderer.setFeatures(fx);
    if (p.get('debug')) this.renderer.setDebugView(p.get('debug')); // normals | uv | wire | overdraw | lod | cascades | lights | atlas | ao | velocity | gbuffer
    if (p.get('fly') === '1') this.player.mode = 'fly';
    if (p.get('physics') === 'debug') this.physicsDebug.set(true);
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
    const d = this.debugKeys; if (!d) return;
    if (ev.code === d.fly && !this.controller) { this.player.mode = this.player.mode === 'fly' ? 'walk' : 'fly'; this.player.vel = [0, 0, 0]; }
    if (ev.code === d.hud) this.hud.toggle();
    if (ev.code === d.mute) this.audio.muted = !this.audio.muted;
    if (ev.code === d.timeForward) this.env.time = (this.env.time ?? 12) + 0.25;
    if (ev.code === d.timeBack) this.env.time = (this.env.time ?? 12) - 0.25;
    if (d.quality) { const q = { Digit1: 'low', Digit2: 'medium', Digit3: 'high', Digit4: 'ultra' }[ev.code]; if (q) this.renderer.setQuality(q); }
  }

  loop(t) {
    requestAnimationFrame((tt) => this.loop(tt));
    if (!this.running || this.failed) return;
    const dt = Math.min(0.1, Math.max(0, (t - this.lastT) / 1000)); // the first rAF time can be earlier than lastT
    this.lastT = t;
    this.frame(dt);
  }

  /** Simulates and renders one frame. */
  frame(dt) {
    this.input.update(dt); // devices polled and actions evaluated once, before the game's systems and the controller
    this.world.update(dt, this.renderer.time);
    if (this.controller) {
      if (this.player.ctrl) this.player.ctrl.enabled = false; // the built-in walker's capsule leaves the world
      if (this.player.enabled) this.controller.update(dt, this.input, this);
    } else this.player.update(dt, this.input);
    this.envAnim.update(dt);
    this.audio.update(dt);
    this.renderer.render(this.world, this.camera, this.env, this.canvas, dt);
    this.physicsDebug.frame();
    this.frames++;
    this.fps = this.fps ? this.fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05 : 60;
    this.hud.update(this);
  }

  /** Renders the current state without simulating (game time does not move): screenshots, contact sheets, paused views. */
  render() {
    if (!this.ready || this.failed) return;
    this.skeletal.flush(); // poses changed since the last update (play, IK goals) show without advancing time
    if (!this.running) for (const s of this.streams) s.update(); // paused views (shots, idle) still stream the cells they need
    this.renderer.render(this.world, this.camera, this.env, this.canvas, 0);
    this.physicsDebug.frame();
  }

  fail(err) {
    this.failed = true;
    this.error = String(err && err.stack || err);
    console.error(err);
    this.hud?.error(this.error);
  }
}

/** The API a game's setup(scene, kit) receives. */
export class SceneAPI {
  constructor(engine) { this.engine = engine; }
  get kit() { return kit; }
  get quality() { return this.engine.renderer.qualityName; }
  /** Density multiplier for the current quality (scale scatter counts by it). */
  get density() { return this.engine.renderer.q.density; }

  /** Sky, sun, fog, wind, clouds, exposure and color grading. Merged into the current environment. */
  environment(env) { checkKeys(env, ENV_SCHEMA, 'environment'); Object.assign(this.engine.env, env); return this.engine.env; }
  /**
   * The game's rendering choices (docs/rendering.md): antialias 'msaa' (default) | 'taa' | 'none'; taa { feedback,
   * sharpness }; ao false | true | { intensity, radius (m) }; ssr false | true | { intensity, maxDistance, thickness }.
   * The quality preset decides how each runs (or whether: low has no AO or SSR). Call it in setup (pipelines compile then).
   */
  rendering(opts) { checkKeys(opts, RENDER_SCHEMA, 'rendering'); return this.engine.renderer.setFeatures(opts); }
  /**
   * A baked reflection probe (docs/rendering.md): { position (where the cube map is taken), size [w, h, d] around
   * `center` (default the position) or min / max (the box surfaces inside it use, parallax-corrected: make it the room),
   * blend (m of fade outside the box, default 0.5), intensity }. Baked when textures are ready; returns { bake() } to bake again.
   */
  reflectionProbe(opts) { checkKeys(opts, PROBE_SCHEMA, 'reflectionProbe'); return this.engine.renderer.addProbe(opts); }
  /**
   * GPU grass (docs/rendering.md "Grass"): blades generated around the camera on the ground (terrain and materials with
   * ground: true), shaped by the game's kinds, density (masks, WGSL hooks) and clumps; wind, benders, distance thinning and
   * a far tint. Returns a handle: set(opts), remove(), enabled, benders (list read every frame: 'player', { entity,
   * radius, offset } or { position, radius }), stats() (blades drawn near and far).
   */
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
  /**
   * A projected decal (docs/rendering.md "Decals"): a box (position, rotation, size [w, depth, h]: the box's y axis is the
   * projection) that lays a texture set (texture: kit.tex(...) or an image ref) on every opaque surface inside it.
   * Returns a handle: set(opts), remove().
   */
  decal(opts = {}) {
    checkKeys(opts, DECAL_SCHEMA, 'decal');
    const r = this.engine.renderer, rec = r.addDecal(opts);
    const h = { rec, set: (o) => { checkKeys(o, DECAL_SCHEMA, 'decal'); r.setDecal(rec, o); return h; }, remove: () => r.removeDecal(rec), get opts() { return rec.opts; } };
    return h;
  }
  /**
   * An octahedral impostor for an asset (docs/rendering.md "Impostors"): its static copies beyond `distance` (m) are one
   * camera-facing quad textured from views baked from the asset itself (frames x frames, atlas `size` px, hemisphere
   * views by default), crossfaded with the real parts over the last `fade` fraction of the distance. Baked after the
   * first frames once its materials are ready (not blocking: await the returned promise only outside setup). Copies placed
   * before or after both get it. Returns a promise of { asset, opts, size }.
   */
  impostor(asset, opts = {}) { checkKeys(opts, IMPOSTOR_SCHEMA, 'impostor'); return this.engine.renderer.addImpostor(asset, opts).ready; }
  /** Loads a game asset: games/<game>/assets/<name>.js. */
  asset(name, params) { return this.engine.assets.load(name, params); }
  /** Builds an asset from an inline function (params, kit) => parts. */
  build(fn, params) { return this.engine.assets.load(fn, params); }
  /**
   * Frees an asset the game no longer places (a state swapped out with setAsset, a variant made for one moment): its
   * meshes, and its materials with their textures when no other asset uses an equal spec, once nothing draws them. It
   * leaves the asset cache (asking for it again builds it again). Streamed cells free what they made themselves.
   */
  releaseAsset(asset) { this.engine.assets.release(asset); }

  /**
   * Places one asset. opts: position, rotation [x,y,z] degrees, scale, static (default true), name, collider (default true),
   * body ('dynamic' | 'kinematic' | { type, mass, shapes, ... }: a rigid body made from its colliders, docs/physics.md),
   * region (a key: static copies of one region are batched together, so adding or removing them rebuilds only that
   * region; streamed cells use one each, docs/streaming.md).
   */
  add(asset, opts = {}) {
    checkKeys(opts, ADD_SCHEMA, `add(${asset?.name || 'asset'}) options`);
    const { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1, static: isStatic = true, name, collider = true, body, region } = opts;
    // an asset with a skeleton is animated: always dynamic, with its own pose (scene.skeleton(id))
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
  /** Creates the lights an asset declares (positions relative to the asset) at a placement. Returns their ids. */
  placeLights(lights, t) {
    const m = matrixOf(t);
    return lights.map((l) => this.light({ ...l, position: m4.point(m, l.position || [0, 0, 0]),
      direction: l.direction ? m4.point(m, l.direction).map((v, i) => v - m[12 + i]) : undefined }));
  }
  /**
   * Local light. opts: position, type 'point' | 'spot', color, intensity (illuminance at 1 m; the sun is about 6),
   * range (m), direction and angle (deg) for spots, softness, flicker (0..1). Returns the entity id; toggle with
   * world.get(id, 'light').enabled = false.
   */
  light({ position = [0, 2, 0], ...opts } = {}) {
    checkKeys(opts, LIGHT_SCHEMA, 'light options');
    return this.engine.world.create({ transform: { position }, light: { type: 'point', intensity: 3, range: 8, color: '#ffd9a0', ...opts }, name: opts.name || 'light' });
  }
  /** Region where sky light is reduced (interiors, caves). opts: center, size [w,h,d], ambient (0..1, default 0.15), softness (m). */
  ambientVolume({ center, size, ambient = 0.15, softness = 0.6, name } = {}) {
    return this.engine.world.create({ ambientVolume: { center, size, ambient, softness }, name: name || 'ambient volume' });
  }
  /**
   * Places many copies of one asset efficiently. list: [{ position, rotation, scale }]; opts: collider, name, region (as in
   * add), cell (m, default 24: the size of the culling groups; larger means fewer draws for far or sparse copies). Returns the entity id.
   */
  instances(asset, list, opts = {}) {
    checkKeys(opts, INSTANCES_SCHEMA, `instances(${asset?.name || 'asset'}) options`);
    for (let i = 0; i < Math.min(8, list.length); i++) checkKeys(list[i], COPY_SCHEMA, `instances(${asset?.name || 'asset'}) copy`);
    const { collider = true, name, region, cell } = opts;
    const inst = { asset, list, colliders: null, ...(cell ? { cell } : {}) };
    const id = this.engine.world.create({ ...(region !== undefined ? { region } : {}), instances: inst, name: name || asset.name + ' x' + list.length });
    if (collider && asset.collider) inst.colliders = list.map((t) => this.addCollider(asset.collider, t, id));
    return id;
  }
  /** Hides one copy placed with instances() (and switches off its colliders). */
  removeInstance(entity, index) {
    const inst = this.engine.world.get(entity, 'instances');
    if (!inst || !inst.list[index] || inst.list[index].removed) return false;
    inst.list[index].removed = true;
    for (const c of inst.colliders?.[index] || []) c.enabled = false;
    this.changedInstance(inst.list[index], entity);
    return true;
  }
  /** Brings a removed copy back (with its colliders). */
  restoreInstance(entity, index) {
    const inst = this.engine.world.get(entity, 'instances');
    if (!inst || !inst.list[index]?.removed) return false;
    inst.list[index].removed = false;
    for (const c of inst.colliders?.[index] || []) c.enabled = true;
    this.changedInstance(inst.list[index], entity);
    return true;
  }
  /** Changes one copy's transform (and moves its colliders). Partial: { position, rotation, scale }. Updated in place: cheap. */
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
  /** Writes one copy into the batches in place, or asks for a rebuild when it is not batched yet. */
  changedInstance(copy, entity) { if (!this.engine.renderer.updateStatic(copy)) this.engine.world.touchRender(entity); }
  /**
   * Adds collider(s) in world space for a transform. c: one collider or an array:
   * { type: 'box', size: [w, h, d], center: [x, baseY, z], walkable, name } or { type: 'cylinder', radius, height, base, walkable, name }
   * (records, yaw only), or any physics shape { type: 'sphere' | 'capsule' | 'hull' | 'mesh', ... } placed with the full
   * transform (docs/physics.md). owner: optional entity id; its colliders are removed when it is destroyed. Returns the
   * live colliders (set .enabled = false to switch one off; after changing a record's x, z or extents call
   * scene.engine.colliders.update(rec)).
   */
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
      // boxes resting on the ground reach 1 m below it, so slopes never leave a gap under them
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
  /** Removes colliders (records or physics colliders; one or a list) from the world for good. */
  removeCollider(recs) { for (const r of [].concat(recs)) { if (r instanceof Collider) { if (r.body) r.body.remove(); else r.remove(); } else this.engine.colliders.remove(r); } }
  /** World collider records of an entity placed with add() (optionally only the one with that name). */
  colliders(entity, name) {
    const list = this.engine.world.get(entity, 'colliders') || [];
    return name === undefined ? list : list.filter((c) => c.name === name);
  }
  /**
   * The physics world (docs/physics.md): colliders, bodies (body(entity, opts) or body(opts)), joints, character
   * controllers, raycast / castShape / overlap queries, layers, triggers, gravity, rate.
   */
  get physics() { return this.engine.physics; }
  /**
   * Input (docs/input.md): the game's actions and bindings in contexts (actions, context, push, pop), their state
   * (pressed, held, value, vector, action), rebinding (bind, listen, saveBindings, loadBindings), prompts for the last
   * used device, gamepads, touch and gestures, rumble, and the raw devices.
   */
  get input() { return this.engine.input; }
  /** The audio system (engine/audio/audio.js): volume, muted, play(name, opts), define(name, recipe), preload(name). */
  get audio() { return this.engine.audio; }
  /**
   * A sound in the scene: an ambient loop (no position), or a positional source at `position` or on an `entity`
   * (+ `offset`). opts: volume, rate, loop, playing, refDistance, maxDistance, rolloff, params. Returns a handle with
   * play(), stop(fade), remove(). Silent until the player's first click or key press. See docs/scene.md "Sound".
   */
  sound(name, opts) { return this.engine.audio.add(name, opts); }
  /** Adds a terrain built with kit.terrain(): renders its chunks, enables walking on it and water depth. */
  async terrain(t, material) {
    // a layered material (texture + layers with masks, docs/scene.md Terrain) is sampled on world x and z by default and
    // keeps every chunk at full detail (levels of detail would open cracks between chunks)
    if (!isTerrainLayers(material.layers)) material = { mapping: 'world', lod: false, ...material };
    const asset = this.engine.assets.fromParts({ parts: t.chunks.map((mesh) => ({ mesh, material })) }, 'terrain');
    this.engine.heightAt = t.heightAt;
    this.engine.terrainData = t;
    this.engine.physics.terrain(t); // an exact heightfield of the terrain mesh (replaces the ground plane)
    this.engine.renderer.occluder = t.heightmap; // lets the renderer skip what hills hide
    this.engine.world.create({ transform: { position: [0, 0, 0] }, model: { asset, static: true }, name: 'terrain' });
    return asset;
  }
  /** Water plane at a height. opts: level, size, center [x,z], deep, shallow, clarity, waveScale, waveStrength, foam. */
  water(opts) {
    const w = { level: 0, ...opts };
    if (!w.heightmap && this.engine.terrainData) w.heightmap = this.engine.terrainData.heightmap;
    this.engine.world.create({ water: w, name: 'water' });
    return w;
  }
  /**
   * The built-in first-person player: start point and every tunable. position [x, z] (or [x, y, z]), yaw (deg), mode 'walk' | 'fly',
   * walkSpeed, runSpeed, flySpeed, jumpSpeed, gravity, eye (height), radius, stepHeight, mouseSensitivity, keys { forward, back, left, right, up, down, run, jump }.
   */
  player({ position = [0, 0], yaw = 0, mode = 'walk', keys, ...tune } = {}) {
    const p = this.engine.player;
    for (const k of ['walkSpeed', 'runSpeed', 'flySpeed', 'jumpSpeed', 'gravity', 'eye', 'radius', 'stepHeight', 'mouseSensitivity']) if (tune[k] !== undefined) p[k] = tune[k];
    if (keys) p.keys = { ...p.keys, ...keys };
    p.mode = mode;
    const [x, z] = position.length === 3 ? [position[0], position[2]] : position;
    p.place(x, z, yaw);
    if (position.length === 3 && mode === 'fly') this.engine.camera.position = position.slice();
  }
  /**
   * Chooses who drives the camera (and the character). 'first-person' (the built-in walker, default), 'fly' (the built-in
   * free camera), 'none' (the game moves engine.camera itself), or the game's own object with update(dt, input, engine)
   * (set pointerLock: false on it to keep the cursor visible). Returns the active controller.
   */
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
  /** Engine debug keys (fly, hud, mute, time, quality). false turns them off; an object remaps them. */
  debugKeys(map) { this.engine.debugKeys = map === false ? null : { ...(this.engine.debugKeys || {}), ...map }; }
  /** Screen picking for mouse-driven games: ray(x, y), ground(x, y) -> point, collider(x, y) -> { collider, point, distance }. */
  get pick() { const e = this.engine; return { ray: (x, y) => screenRay(e, x, y), ground: (x, y) => pickGround(e, x, y), collider: (x, y) => pickCollider(e, x, y) }; }
  /**
   * World streaming (docs/streaming.md): cells of a grid loaded around the camera (or `focus`) and unloaded behind it, with
   * hysteresis, optional levels, builds in workers and a time budget per frame; the game's build and load functions say
   * what each cell holds. opts: cellSize, radius | levels, hysteresis, focus, bounds, build, load, unload, builds, budget,
   * lookAhead, heightAt, name. Returns the streamer (stats, summary(), whenReady(), stop()).
   */
  stream(opts) { const s = new Streamer(this.engine, opts); this.engine.streams.push(s); return s; }
  /**
   * The render origin (floating origin, docs/streaming.md): { origin, auto }. opts: { auto: { threshold, snap } | false,
   * origin: [x, y, z] (move it now) }. The renderer works relative to it so precision holds kilometers away.
   */
  origin(opts = {}) {
    const r = this.engine.renderer;
    if (opts.auto !== undefined) r.originAuto = opts.auto ? { threshold: 1024, snap: 256, ...(typeof opts.auto === 'object' ? opts.auto : {}) } : false;
    if (opts.origin) r.setOrigin(opts.origin);
    return { origin: r.origin.slice(), auto: r.originAuto };
  }
  /** Sets the camera directly (useful for fly-through views). */
  camera({ position, target, yaw, pitch }) {
    const c = this.engine.camera;
    if (position) c.position = position.slice();
    if (target) c.lookAt(target);
    if (yaw !== undefined) c.yaw = yaw * DEG;
    if (pitch !== undefined) c.pitch = pitch * DEG;
  }
  /** Adds a per-frame system: fn(world, dt, time). */
  system(fn, order = 0) { this.engine.world.addSystem(fn, order); }
  get world() { return this.engine.world; }

  /**
   * Animates any property of any component: scene.animate(entity, { 'transform.rotation': [0, 95, 0] }, { duration: 0.8, ease: 'out' }).
   * Keyframes: { 'light.intensity': [[0, 0], [0.1, 5, 'out'], [1, 3]] }. Returns a handle (then, pause, resume, stop, reverse, seek). docs/animation.md
   */
  animate(entity, props, opts) { return this.engine.animator.animate(entity, props, opts); }
  /**
   * The skeletal animator of an entity placed from an asset with a skeleton (imported skinned glTF, or a builder that
   * returns `skeleton`): play / blend / layer / stop clips, IK goals (ik, lookAt, ground), attach, events, root motion.
   * docs/animation.md, "Skeletal animation".
   */
  skeleton(entity) {
    const a = this.engine.world.get(entity, 'skeleton');
    if (!a) throw new Error(`entity ${entity} has no skeleton (place an asset that has one: a skinned glTF, or a builder returning skeleton)`);
    return a;
  }
  /** Smoothly changes the environment (any numeric field or color, at any depth) over `seconds`. Resolves when done. */
  transition(env, seconds = 3, opts) { checkKeys(env, ENV_SCHEMA, 'transition'); return this.engine.envAnim.transition(env, seconds, opts); }
  /** Environment keyframes over game time: [{ day?, hour, env }]. Without `day` they repeat every day. Blended in between. */
  envKeyframes(list) {
    for (const k of list) { checkKeys(k, { day: true, hour: true, env: true }, 'envKeyframes entry'); checkKeys(k.env, ENV_SCHEMA, 'envKeyframes env'); }
    this.engine.envAnim.keyframes(list);
  }
  /**
   * Swaps what a placed entity looks like (state changes: broken -> mended roof, empty -> full woodpile).
   * Replaces its model, colliders and lights. Pass an asset, or a name + params to build one.
   */
  async setAsset(entity, assetOrName, params) {
    const w = this.engine.world, asset = typeof assetOrName === 'string' ? await this.asset(assetOrName, params) : assetOrName;
    const model = w.get(entity, 'model'), t = w.get(entity, 'transform');
    if (!model || !t) throw new Error('setAsset: entity has no model');
    // a body is rebuilt from the new asset (same options, same velocities); its joints cannot survive the swap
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
  /** Shows or hides the engine's debug stats overlay. */
  debugHud(on) { const h = this.engine.hud; if (h && h.visible !== on) h.toggle(); }
}
