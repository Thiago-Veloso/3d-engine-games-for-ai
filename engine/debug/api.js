// window.engine: the stable debug API used by the CLI, the viewer and agents. Every method is safe to call from
// Runtime.evaluate (returns plain JSON-able values or data URLs).
import { DEG } from '../core/math.js';
import { issues, checkKeys, ENV_SCHEMA } from '../core/validate.js';

export function installDebugApi(e) {
  const api = {
    get ready() { return !!e.ready; },
    get error() { return e.error || null; },
    get engine() { return e; },

    /** Summary of the running scene and performance. */
    info() {
      const s = e.renderer?.stats || {};
      return {
        game: e.gameName, quality: e.renderer?.qualityName, fps: Math.round(e.fps || 0), frames: e.frames,
        gpuMs: +(s.gpuMs || 0).toFixed(2), gpuTiming: !!s.gpuTiming, cpuMs: +(s.cpuMs || 0).toFixed(2), draws: s.draws, triangles: s.triangles, instances: s.instances, staticRebuilds: s.rebuilds || 0, visible: visibleCounts(e.renderer), meshlets: e.renderer?.mlBatches?.length ? { active: e.renderer.meshletsActive(), ...(e.renderer.meshletStats || {}) } : null,
        resolution: [s.width, s.height], texturesPending: e.textures?.pending, imagesPending: e.renderer?.images?.pending || 0, camera: api.getCamera(), env: e.env, error: e.error || null,
        errors: issues.errors.slice(-20), warnings: issues.warnings.slice(-20), debugView: e.renderer?.debug || null, skeletal: e.skeletal ? { ...e.skeletal.stats, paletteEntries: e.renderer.paletteUsed } : null,
        physics: e.physics ? physicsStats(e.physics) : null, rendering: api.rendering(),
      };
    },
    /**
     * Rendering features: the game's choices, what runs this frame at this quality, and the local lights (count, clustered,
     * shadowed lights, atlas tiles and tiles rendered this frame), transparent copies drawn, reflection probes.
     */
    rendering() {
      const r = e.renderer; if (!r) return null;
      const s = r.screen || {};
      return { features: r.features, samples: r.mainSamples(), active: { taa: !!s.taa, ao: !!s.ao, ssr: !!s.ssr, prepass: !!s.prepass, sharedDepth: !!s.sharedDepth },
        lights: { ...r.lightStats }, transparent: { drawn: r.transparentDrawn || 0, sceneCopies: r.refractionCopiesUsed || 0 }, probes: r.probeStats?.() || null };
    },
    /** Same as scene.rendering(opts) (antialias, taa, ao, ssr). */
    setRendering(opts) { return e.renderer.setFeatures(opts); },
    /** Engine errors (WebGPU validation, shader compilation with the offending line) and warnings (unknown option keys...). */
    issues() { return { errors: issues.errors.slice(), warnings: issues.warnings.slice() }; },
    /** Waits until textures are generated and a few frames are rendered. */
    // While paused (?paused=1) it renders frames without advancing game time, so resources the first frames ask for
    // (water waves, pipelines) load too, and the next screenshot is deterministic.
    async idle(frames = 4, timeoutMs = 120000) {
      const t0 = performance.now();
      const settle = async () => {
        while ((!e.ready || e.textures.busy || e.renderer?.images?.busy || e.assets?.loading > 0) && !e.failed && performance.now() - t0 < timeoutMs) await sleep(100);
        if (!e.failed) await e.assets.ready();
      };
      for (let round = 0; round < 3; round++) {
        await settle();
        for (let i = 0; i < frames; i++) { await new Promise((r) => requestAnimationFrame(r)); if (!e.running && e.ready && !e.failed) e.render(); }
        if (!e.textures.busy && !(e.assets?.loading > 0)) break;
      }
      return api.info();
    },
    getCamera() {
      const c = e.camera; if (!c) return null;
      return { position: c.position.map((v) => +v.toFixed(3)), yaw: +(c.yaw / DEG).toFixed(2), pitch: +(c.pitch / DEG).toFixed(2), mode: e.player?.mode };
    },
    /** { position, target } or { position, yaw, pitch } (degrees). Switches to fly mode so the view stays. */
    setCamera({ position, target, yaw, pitch, mode = 'fly' }) {
      const c = e.camera;
      if (position) c.position = position.slice();
      if (target) c.lookAt(target);
      if (yaw !== undefined) c.yaw = yaw * DEG;
      if (pitch !== undefined) c.pitch = pitch * DEG;
      e.player.mode = mode;
      return api.getCamera();
    },
    /** GPU timestamp queries on or off (off by default; the CLI turns them on). Returns whether the browser supports them. */
    timing(on = true) { e.renderer.timing = !!on; return !!e.renderer.tsQuery; },
    /** Median and p95 of the real frame interval over `frames` animation frames (works in every browser, even without GPU timers). */
    async frameTimes(frames = 30) {
      const ts = []; let last = performance.now();
      await new Promise((res) => { let k = 0; const f = () => { const t = performance.now(); ts.push(t - last); last = t; if (++k < frames) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
      ts.shift(); ts.sort((a, b) => a - b);
      return { median: +ts[ts.length >> 1].toFixed(2), p95: +ts[Math.min(ts.length - 1, Math.floor(ts.length * 0.95))].toFixed(2) };
    },
    setEnv(partial) { checkKeys(partial, ENV_SCHEMA, 'setEnv'); Object.assign(e.env, partial); return e.env; },
    setQuality(name) { e.renderer.setQuality(name); return name; },
    /** Debug view: 'normals' | 'uv' | 'wire' | 'overdraw' | 'lod' | 'cascades', or '' / null to turn it off. Same as ?debug=. */
    debugView(name) { return e.renderer.setDebugView(name || ''); },
    pause(p = true) { e.running = !p; return e.running; },
    /** Renders the current state right now (game time does not move) and returns it as a PNG data URL. */
    screenshot({ type = 'image/png', quality } = {}) {
      // temporal features (TAA, AO, SSR) converge over a few frames: render them (game time does not move)
      for (let i = 0, n = e.renderer.settleFrames(); i < n; i++) e.render();
      if (!e.physicsDebug?.on) return e.canvas.toDataURL(type, quality);
      const c = document.createElement('canvas'); c.width = e.canvas.width; c.height = e.canvas.height;
      const g = c.getContext('2d'); g.drawImage(e.canvas, 0, 0); e.physicsDebug.draw(g, 0, 0, c.width, c.height);
      return c.toDataURL(type, quality);
    },
    /** Renders a set of camera views into one image (contact sheet). views: [{ position, target, label }]. */
    async contactSheet(views, { cols = 2, width = 640, height = 400, title = '' } = {}) {
      const rows = Math.ceil(views.length / cols), pad = 28;
      const sheet = document.createElement('canvas');
      sheet.width = cols * width; sheet.height = rows * height + pad;
      const g = sheet.getContext('2d');
      g.fillStyle = '#111'; g.fillRect(0, 0, sheet.width, sheet.height);
      g.font = '14px system-ui'; g.fillStyle = '#ddd'; g.fillText(title, 10, 19);
      const prevSize = e.renderer.fixedSize, prevCam = api.getCamera();
      e.renderer.fixedSize = [width, height];
      for (let i = 0; i < views.length; i++) {
        if (views[i].before) await views[i].before(); // per-view setup (a debug view, overlays): docs/tools.md
        api.setCamera(views[i]);
        e.render(); e.render(); e.render(); // cached shadow cascades settle; game time does not move
        g.drawImage(e.canvas, (i % cols) * width, pad + Math.floor(i / cols) * height, width, height);
        if (e.physicsDebug?.on) e.physicsDebug.draw(g, (i % cols) * width, pad + Math.floor(i / cols) * height, width, height);
        if (views[i].label) { g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect((i % cols) * width, pad + Math.floor(i / cols) * height, Math.max(200, g.measureText(views[i].label).width + 16), 22); g.fillStyle = '#fff'; g.fillText(views[i].label, (i % cols) * width + 8, pad + Math.floor(i / cols) * height + 16); }
        if (views[i].after) await views[i].after();
      }
      e.renderer.fixedSize = prevSize;
      api.setCamera(prevCam);
      return sheet.toDataURL('image/png');
    },
    /** Entities in the world with their main components. */
    list() {
      const out = [];
      for (const id of e.world.alive) {
        const t = e.world.get(id, 'transform'), m = e.world.get(id, 'model'), inst = e.world.get(id, 'instances');
        out.push({ id, name: e.world.get(id, 'name'), asset: m?.asset?.name || inst?.asset?.name, position: t?.position, count: inst?.list.length });
      }
      return out;
    },
    /**
     * Skinned characters: id, name, joints, palette range, update rate (animation LOD), updates so far, what plays per
     * layer, IK goals, root motion. info().skeletal has the totals of the last frame (characters, updated, ms).
     */
    skeletons() {
      return [...(e.skeletal?.list.values() || [])].map((a) => ({ id: a.entity, name: e.world.get(a.entity, 'name'), joints: a.skeleton.count, palette: [a.base, a.skeleton.paletteCount],
        rate: a.rate, updates: a.updates, playing: a.playing(), goals: Object.fromEntries(Object.entries(a.goals).map(([k, g]) => [k, { type: g.type, weight: g.weight }])), rootMotion: a.rootMotion,
        bounds: { center: a.bounds.center.map((v) => +v.toFixed(3)), radius: +a.bounds.radius.toFixed(3) } }));
    },
    /** World position of a joint of a skinned entity: joint(id, 'head') -> [x, y, z]. */
    joint(id, name) { return e.scene.skeleton(id).jointPosition(name).map((v) => +v.toFixed(4)); },
    /**
     * Frames over game time in one image: steps the game by `step` seconds between frames (systems, animation, the
     * frame loop's dt) and lays them out in a grid. Deterministic: the live loop is paused while it runs.
     */
    async filmstrip({ frames = 6, step = 0.2, cols = 3, width = 480, height = 300, title = '' } = {}) {
      const rows = Math.ceil(frames / cols), pad = 28, wasRunning = e.running;
      e.running = false;
      const sheet = document.createElement('canvas'); sheet.width = cols * width; sheet.height = rows * height + pad;
      const g = sheet.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, sheet.width, sheet.height);
      g.font = '14px system-ui'; g.fillStyle = '#ddd'; g.fillText(title, 10, 19);
      const prevSize = e.renderer.fixedSize; e.renderer.fixedSize = [width, height];
      let t = 0;
      for (let i = 0; i < frames; i++) {
        if (i > 0) { const n = Math.max(1, Math.round(step * 60)); for (let k = 0; k < n; k++) e.frame(step / n); t += step; }
        e.render(); e.render();
        const x = (i % cols) * width, y = pad + Math.floor(i / cols) * height;
        g.drawImage(e.canvas, x, y, width, height);
        if (e.physicsDebug?.on) e.physicsDebug.draw(g, x, y, width, height);
        g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(x, y, 90, 22); g.fillStyle = '#fff'; g.fillText('t ' + t.toFixed(2) + ' s', x + 8, y + 16);
      }
      e.renderer.fixedSize = prevSize; e.running = wasRunning;
      return sheet.toDataURL('image/png');
    },
    /** Assets built so far: name, params, triangles, build time. */
    assets() { return e.assets.info; },
    /** Image textures loaded from files (PNG, JPEG, WebP, KTX2, composed orm): url, source, size, GPU format, mip levels, bytes, load ms. */
    images() { return (e.renderer?.images?.list || []).map((m) => ({ ...m })); },
    /** Imported glTF/GLB models: nodes, meshes, primitives, materials, images, skins, animations (name, duration, channels), lights. */
    async models() { return Promise.all([...(e.assets?.models?.values() || [])].map((p) => p.then((m) => m.summary(), (err) => ({ error: String(err.message || err) })))); },
    /** Ground height at x,z (terrain), or null. */
    heightAt(x, z) { return e.heightAt ? e.heightAt(x, z) : null; },
    /** Highest floor at x,z (terrain or walkable collider tops), at most maxY. */
    floorAt(x, z, maxY = Infinity) { return +e.player.groundAt(x, z, maxY).toFixed(4); },

    /** Player state: mode, feet height, grounded, what it stands on, velocity. */
    player() {
      const p = e.player, c = e.camera;
      return { mode: p.mode, position: c.position.map((v) => +v.toFixed(3)), feet: +p.feet.toFixed(3), grounded: p.grounded,
        on: p.grounded ? (p.ground ? p.ground.name || p.ground.type : 'terrain') : null, vel: p.vel.map((v) => +v.toFixed(3)), yaw: +(c.yaw / DEG).toFixed(2), pitch: +(c.pitch / DEG).toFixed(2) };
    },
    /** Puts the player in walk mode standing at x,z (on the highest floor there, or the floor below maxY). */
    placePlayer(x, z, { yaw, pitch = 0, maxY = Infinity } = {}) {
      const p = e.player, c = e.camera;
      p.mode = 'walk'; p.vel = [0, 0, 0]; p.smoothY = 0;
      const floor = p.floorAt(x, z, maxY);
      c.position = [x, floor.y + p.eye, z];
      p.ground = floor.collider;
      if (yaw !== undefined) c.yaw = yaw * DEG;
      c.pitch = pitch * DEG;
      p.grounded = true;
      return api.player();
    },
    /**
     * Scripted input, simulated synchronously without rendering (deterministic). keys: KeyboardEvent codes held the whole
     * time, e.g. ['KeyW']. yaw/pitch in degrees (optional). Returns the player state, plus a trace every `every` seconds.
     */
    simulate({ seconds = 1, keys = [], yaw, pitch, dt = 1 / 60, every = 0 } = {}) {
      const held = new Set(keys), input = { down: (k) => held.has(k), consumeMouse: () => [0, 0] };
      if (yaw !== undefined) e.camera.yaw = yaw * DEG;
      if (pitch !== undefined) e.camera.pitch = pitch * DEG;
      const trace = [], n = Math.round(seconds / dt);
      let nextSample = 0;
      for (let i = 0; i <= n; i++) {
        const t = i * dt;
        if (every && t >= nextSample - 1e-9) { const s = api.player(); trace.push({ t: +t.toFixed(2), x: s.position[0], z: s.position[2], feet: s.feet, on: s.on }); nextSample += every; }
        if (i === n) break;
        e.world.update(dt, e.renderer.time);
        e.player.update(dt, input);
        e.audio?.update(dt);
      }
      return { ...api.player(), ...(every ? { trace } : {}) };
    },
    /** Audio state: { available, unlocked, state, volume, muted, outputDb, voices, samples, events (recent plays), recipes }. */
    audio() { return e.audio ? e.audio.info() : null; },
    /** Starts audio as a click would (headless Chrome may refuse without a real gesture and log a warning). */
    audioUnlock() { return e.audio.unlock(); },
    /** Levels of a sound recipe: { seconds, peak, rmsDb, zeroCrossHz, loopSeam, envelopeDb[] } (no audio device needed). */
    audioInspect(name, params, step) { return e.audio.inspect(name, params, step); },
    /** Offline render through the live chain: await audioMeasure({ sound, source: [x,y,z], listener: { position, yaw } }) -> { gain, leftDb, rightDb, balance }. */
    audioMeasure(opts) { return e.audio.measure(opts); },
    /** Physics world summary: steps, ms per step, bodies (awake, sleeping), contacts, pairs, colliders, joints, layers. */
    physics() { return e.physics.summary(); },
    /** Bodies: id, name, entity, type, awake, position, rotation (quaternion), velocity, mass. */
    bodies() {
      const r = (a, n = 3) => a.map((v) => +v.toFixed(n));
      return [...e.physics.bodies].map((b, i) => ({ index: i, name: b.name ?? (b.entity != null ? e.world.get(b.entity, 'name') : undefined), entity: b.entity, type: b.type, awake: b.awake,
        position: r(b.p), rotation: r(b.q, 4), velocity: r(b.v), angularVelocity: r(b.w), mass: +b.mass.toFixed(3), colliders: b.colliders.map((c) => c.type) }));
    },
    /** Nearest physics hit of a ray: { name, type, point, normal, distance, entity, body } or null. */
    raycast(origin, dir, maxDist = 1000) {
      const h = e.physics.raycast(origin, dir, maxDist);
      return h ? { name: h.name ?? null, type: h.collider.type, point: h.point.map((v) => +v.toFixed(4)), normal: h.normal.map((v) => +v.toFixed(4)), distance: +h.distance.toFixed(4), entity: h.entity, body: !!h.body, terrain: !!h.collider.terrain } : null;
    },
    /** Physics debug overlay on or off (collider wireframes, joints, contacts; also in screenshots). Same as ?physics=debug. */
    physicsDebug(on = true) { return e.physicsDebug.set(on); },
    /** World colliders: [{ type, name, walkable, enabled, x, z, bottom, top, ... }]. */
    colliders() { return e.colliders.map((c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(3) : v]))); },
  };
  return api;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function physicsStats(p) { const s = p.stats; return { bodies: p.bodies.size, awake: s.awake || 0, contacts: s.contacts || 0, points: s.points || 0, stepMs: +(s.ms || 0).toFixed(3), colliders: p.colliders.size }; }
/** Items in this frame's visible lists (batched groups after culling): main, reflection, shadows (all cascades). */
function visibleCounts(r) {
  const v = r?.visible; if (!v) return null;
  return { main: v.main?.length || 0, reflection: v.reflection?.length || 0, shadows: (v.shadows || []).reduce((n, l) => n + (l?.length || 0), 0) };
}
