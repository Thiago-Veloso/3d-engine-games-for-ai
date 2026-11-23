// Engine entry point: owns the world, renderer, assets, player and the frame loop, and exposes the scene API to games
// and the debug API (window.engine) to tools and agents.
import { GPU } from './gpu/gpu.js';
import { World } from './core/world.js';
import { Renderer, QUALITY } from './render/renderer.js';
import { TexturePool } from './assets/textures.js';
import { AssetLibrary, kit } from './assets/library.js';
import { Camera, Input, Player } from './scene/player.js';
import { EnvAnimator } from './scene/environment.js';
import { Wheel, Pointer, ThirdPersonController, TopDownController, OrbitController, PathController, screenRay, pickGround, pickCollider } from './scene/controllers.js';
import { Interaction } from './scene/interaction.js';
import { AudioSystem } from './audio/audio.js';
import { UI } from './ui/ui.js';
import { Events, Inventory, Stats, Clock, Objectives, SaveGame } from './gameplay/gameplay.js';
import { Hud } from './debug/hud.js';
import { installDebugApi } from './debug/api.js';
import { DEG, m4 } from './core/math.js';
import { matrixOf } from './render/renderer.js';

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
    this.controller = null; // null = the built-in first-person walker/flyer (player.js)
    this.debugKeys = { fly: 'KeyF', hud: 'KeyH', mute: 'KeyM', timeForward: 'BracketRight', timeBack: 'BracketLeft', quality: true };
    this.interaction = new Interaction(this);
    this.audio = new AudioSystem(this); // silent until the first click or key press
    if (params.get('mute') === '1') this.audio.muted = true;
    this.events = new Events();
    canvas.addEventListener('mousedown', (ev) => { if (ev.button === 0 && document.pointerLockElement === canvas) this.interaction.trigger(); });
    this.colliders = [];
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
    if (params.get('bench')) import('./debug/bench.js').then((m) => m.runBench(this, { seconds: Number(params.get('bench')) > 1 ? Number(params.get('bench')) : 12 }));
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
    if (p.get('fly') === '1') this.player.mode = 'fly';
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
    if (ev.code === this.interaction.key && !ev.repeat && this.player.mode === 'walk') this.interaction.trigger();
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
    const dt = Math.min(0.1, (t - this.lastT) / 1000);
    this.lastT = t;
    this.frame(dt);
  }

  /** Simulates and renders one frame. */
  frame(dt) {
    this.world.update(dt, this.renderer.time);
    if (this.controller) { if (this.player.enabled) this.controller.update(dt, this.input, this); } else this.player.update(dt, this.input);
    if (this.clock) this.clock.update(dt);
    this.envAnim.update(dt);
    if (this.stats && !this.ui?.open) this.stats.update(dt);
    if (this.objectives) this.objectives.update();
    this.interaction.update();
    this.audio.update(dt);
    this.renderer.render(this.world, this.camera, this.env, this.canvas, dt);
    this.frames++;
    this.fps = this.fps ? this.fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05 : 60;
    this.hud.update(this);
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
  environment(env) { Object.assign(this.engine.env, env); return this.engine.env; }
  /** Loads a game asset: games/<game>/assets/<name>.js. */
  asset(name, params) { return this.engine.assets.load(name, params); }
  /** Builds an asset from an inline function (params, kit) => parts. */
  build(fn, params) { return this.engine.assets.load(fn, params); }

  /** Places one asset. opts: position, rotation [x,y,z] degrees, scale, static (default true), name, collider (default true). */
  add(asset, { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1, static: isStatic = true, name, collider = true } = {}) {
    const id = this.engine.world.create({ transform: { position, rotation, scale }, model: { asset, static: isStatic }, name: name || asset.name });
    if (collider && asset.collider) {
      const cols = this.addCollider(asset.collider, { position, rotation, scale });
      this.engine.world.add(id, 'colliders', cols);
    }
    if (asset.lights) this.engine.world.add(id, 'lightIds', this.placeLights(asset.lights, { position, rotation, scale }));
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
    return this.engine.world.create({ transform: { position }, light: { type: 'point', intensity: 3, range: 8, color: '#ffd9a0', ...opts }, name: opts.name || 'light' });
  }
  /** Region where sky light is reduced (interiors, caves). opts: center, size [w,h,d], ambient (0..1, default 0.15), softness (m). */
  ambientVolume({ center, size, ambient = 0.15, softness = 0.6, name } = {}) {
    return this.engine.world.create({ ambientVolume: { center, size, ambient, softness }, name: name || 'ambient volume' });
  }
  /** Places many copies of one asset efficiently. list: [{ position, rotation, scale }]. Returns the entity id. */
  instances(asset, list, { collider = true, name } = {}) {
    const cols = collider && asset.collider ? list.map((t) => this.addCollider(asset.collider, t)) : null;
    return this.engine.world.create({ instances: { asset, list, colliders: cols }, name: name || asset.name + ' x' + list.length });
  }
  /** Hides one copy placed with instances() (a cut tree, a picked rock): its colliders and interactable go too. */
  removeInstance(entity, index) {
    const inst = this.engine.world.get(entity, 'instances');
    if (!inst || !inst.list[index] || inst.list[index].removed) return false;
    inst.list[index].removed = true;
    for (const c of inst.colliders?.[index] || []) c.enabled = false;
    inst.interactables?.[index]?.remove();
    this.engine.world.version++;
    return true;
  }
  /** Brings a removed copy back (regrowth, respawn). */
  restoreInstance(entity, index) {
    const inst = this.engine.world.get(entity, 'instances');
    if (!inst || !inst.list[index]?.removed) return false;
    inst.list[index].removed = false;
    for (const c of inst.colliders?.[index] || []) c.enabled = true;
    if (inst.interactables?.[index]) this.engine.interaction.items.push(inst.interactables[index]);
    this.engine.world.version++;
    return true;
  }
  /** Changes one copy's transform (a fallen tree, a moved crate). Partial: { position, rotation, scale }. */
  updateInstance(entity, index, t) {
    const inst = this.engine.world.get(entity, 'instances');
    if (!inst || !inst.list[index]) return false;
    Object.assign(inst.list[index], t);
    this.engine.world.version++;
    return true;
  }
  /**
   * Makes every copy of an instances() entity usable (chop each tree, pick each rock).
   * opts: hint, reach, radius, offset [x,y,z] (local, scaled), onInteract(index, it, engine), enabled.
   */
  interactableInstances(entity, { offset = [0, 1, 0], radius = 0.6, reach = 2.5, hint = 'E', onInteract, enabled = true } = {}) {
    const inst = this.engine.world.get(entity, 'instances');
    if (!inst) return [];
    inst.interactables = inst.list.map((t, i) => {
      const s = typeof t.scale === 'number' ? t.scale : 1, p = t.position || [0, 0, 0];
      const it = this.engine.interaction.add({ position: [p[0] + offset[0] * s, p[1] + offset[1] * s, p[2] + offset[2] * s], radius: radius * s, reach, hint, enabled,
        onInteract: (it2, eng) => onInteract && onInteract(i, it2, eng) });
      if (t.removed) it.remove();
      return it;
    });
    return inst.interactables;
  }
  /**
   * Adds collider(s) in world space for a transform. c: one collider or an array:
   * { type: 'box', size: [w, h, d], center: [x, baseY, z], walkable, name } or { type: 'cylinder', radius, height, base, walkable, name }.
   * Returns the live world records (set .enabled = false to switch one off).
   */
  addCollider(c, t = {}) {
    if (Array.isArray(c)) return c.flatMap((one) => this.addCollider(one, t));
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
    this.engine.colliders.push(rec);
    return [rec];
  }
  /** World collider records of an entity placed with add() (optionally only the one with that name). */
  colliders(entity, name) {
    const list = this.engine.world.get(entity, 'colliders') || [];
    return name === undefined ? list : list.filter((c) => c.name === name);
  }
  /**
   * Something the player can use. opts: position [x,y,z] or entity (+ offset [x,y,z] in its local space), radius (target
   * size, m), reach (max distance from the eye, m), hint (text shown while looked at), onInteract(it, engine), enabled.
   */
  interactable(opts) { return this.engine.interaction.add(opts); }
  /** The audio system (engine/audio/audio.js): volume, muted, play(name, opts), define(name, recipe), footsteps(opts). */
  get audio() { return this.engine.audio; }
  /**
   * A sound in the scene: an ambient loop (no position), or a positional source at `position` or on an `entity`
   * (+ `offset`). opts: volume, rate, loop, playing, refDistance, maxDistance, rolloff, params. Returns a handle with
   * play(), stop(fade), remove(). Silent until the player's first click or key press. See docs/scene.md "Sound".
   */
  sound(name, opts) { return this.engine.audio.add(name, opts); }
  /** Footstep sounds by surface: { surfaces: { wood: 'step-wood' }, terrain: 'step-grass', stride, volume }. */
  footsteps(opts) { return this.engine.audio.footsteps(opts); }
  /** Adds a terrain built with kit.terrain(): renders its chunks, enables walking on it and water depth. */
  async terrain(t, material) {
    const asset = this.engine.assets.fromParts({ parts: t.chunks.map((mesh) => ({ mesh, material })) }, 'terrain');
    this.engine.heightAt = t.heightAt;
    this.engine.terrainData = t;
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
   * Chooses who drives the camera (and the character). name: 'first-person' (default walker), 'fly', 'third-person',
   * 'top-down', 'orbit', 'path', 'none' (the game moves engine.camera itself), or an object with update(dt, input, engine).
   * opts tune the built-in (docs/scene.md, Cameras and controllers). Returns the controller (change its fields any time).
   */
  controller(name, opts = {}) {
    const e = this.engine;
    if (typeof name === 'object') { e.controller = name; return name; }
    if (name === 'first-person' || name === 'fly') { e.controller = null; e.player.mode = name === 'fly' ? 'fly' : 'walk'; return e.player; }
    const C = { 'third-person': ThirdPersonController, 'top-down': TopDownController, orbit: OrbitController, path: PathController }[name];
    e.controller = C ? new C(e, opts) : name === 'none' ? { update() {} } : null;
    e.input.pointerLock = !(name === 'top-down' || name === 'orbit'); // cursor stays visible for mouse-driven cameras
    if (!e.input.pointerLock && document.pointerLockElement) document.exitPointerLock();
    if (!e.controller && name !== 'none') throw new Error('unknown controller ' + name);
    return e.controller;
  }
  /** Engine debug keys (fly, hud, mute, time, quality). false turns them off; an object remaps them. */
  debugKeys(map) { this.engine.debugKeys = map === false ? null : { ...(this.engine.debugKeys || {}), ...map }; }
  /** Screen picking for mouse-driven games: ray(x, y), ground(x, y) -> point, collider(x, y) -> { collider, point, distance }. */
  get pick() { const e = this.engine; return { ray: (x, y) => screenRay(e, x, y), ground: (x, y) => pickGround(e, x, y), collider: (x, y) => pickCollider(e, x, y) }; }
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

  // ---------- game UI and gameplay kit (docs/gameplay.md) ----------
  /** Game UI overlay: bars, toasts, objective, dialogue, menus, inventory panel, fades. Created on first use. */
  get ui() { return this.engine.ui || (this.engine.ui = new UI(this.engine)); }
  /** Event bus shared by the gameplay kit and the game: scene.events.on('inventory', fn), emit(name, data). */
  get events() { return this.engine.events; }
  /** Creates the player's inventory. defs: { id: { name, icon, stack } }. opts.key opens the panel (default 'KeyI'; null = the game decides). */
  inventory(defs = {}, { key = 'KeyI', ...opts } = {}) {
    const inv = this.engine.inventory = new Inventory(defs, this.engine.events, opts);
    if (key) addEventListener('keydown', (e) => { if (e.code === key && !this.ui.open) this.ui.inventory(inv); });
    return inv;
  }
  /** Smoothly changes the environment (any numeric field or color, at any depth) over `seconds`. Resolves when done. */
  transition(env, seconds = 3, opts) { return this.engine.envAnim.transition(env, seconds, opts); }
  /** Environment keyframes over game time: [{ day?, hour, env }]. Without `day` they repeat every day. Blended in between. */
  envKeyframes(list) { this.engine.envAnim.keyframes(list); }
  /**
   * Swaps what a placed entity looks like (state changes: broken -> mended roof, empty -> full woodpile).
   * Replaces its model, colliders and lights. Pass an asset, or a name + params to build one.
   */
  async setAsset(entity, assetOrName, params) {
    const w = this.engine.world, asset = typeof assetOrName === 'string' ? await this.asset(assetOrName, params) : assetOrName;
    const model = w.get(entity, 'model'), t = w.get(entity, 'transform');
    if (!model || !t) throw new Error('setAsset: entity has no model');
    for (const c of w.get(entity, 'colliders') || []) c.enabled = false;
    for (const lid of w.get(entity, 'lightIds') || []) w.destroy(lid);
    model.asset = asset;
    if (asset.collider) w.add(entity, 'colliders', this.addCollider(asset.collider, t)); else w.remove(entity, 'colliders');
    if (asset.lights) w.add(entity, 'lightIds', this.placeLights(asset.lights, t)); else w.remove(entity, 'lightIds');
    w.version++;
    return asset;
  }
  /** Shows or hides the engine's debug stats overlay (the game's own UI is separate). */
  debugHud(on) { const h = this.engine.hud; if (h && h.visible !== on) h.toggle(); }
  /** Stats that change every second: { hunger: { value, max, rate } }. */
  stats(defs = {}) { return (this.engine.stats = new Stats(defs, this.engine.events)); }
  /** Day clock that moves the sun: { start: hour, dayMinutes: real minutes per day }. */
  clock(opts = {}) { return (this.engine.clock = new Clock(this.engine.env, this.engine.events, opts)); }
  /** Objective chain shown at the top right: [{ id, text, check?, onDone? }]. */
  objectives(steps) { return (this.engine.objectives = new Objectives(steps, this.ui, this.engine.events)); }
  /** Save and load in the browser. Register parts with save.register(name, obj). */
  get save() { return this.engine.saveGame || (this.engine.saveGame = new SaveGame(this.engine.gameName || 'game')); }
}
