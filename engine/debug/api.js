// window.engine: the stable debug API used by the CLI, the viewer and agents. Every method is safe to call from
// Runtime.evaluate (returns plain JSON-able values or data URLs).
import { DEG } from '../core/math.js';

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
        gpuMs: +(s.gpuMs || 0).toFixed(2), cpuMs: +(s.cpuMs || 0).toFixed(2), draws: s.draws, triangles: s.triangles, instances: s.instances,
        resolution: [s.width, s.height], texturesPending: e.textures?.pending, camera: api.getCamera(), env: e.env, error: e.error || null,
      };
    },
    /** Waits until textures are generated and a few frames are rendered. */
    async idle(frames = 4, timeoutMs = 120000) {
      const t0 = performance.now();
      while ((!e.ready || e.textures.busy) && !e.failed && performance.now() - t0 < timeoutMs) await sleep(100);
      await e.assets.ready();
      for (let i = 0; i < frames; i++) await new Promise((r) => requestAnimationFrame(r));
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
    setEnv(partial) { Object.assign(e.env, partial); return e.env; },
    setQuality(name) { e.renderer.setQuality(name); return name; },
    pause(p = true) { e.running = !p; return e.running; },
    /** Renders one frame right now and returns it as a PNG data URL. */
    screenshot({ type = 'image/png', quality } = {}) {
      e.frame(1 / 60);
      return e.canvas.toDataURL(type, quality);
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
        api.setCamera(views[i]);
        e.frame(1 / 60); e.frame(1 / 60);
        e.frame(1 / 60);
        g.drawImage(e.canvas, (i % cols) * width, pad + Math.floor(i / cols) * height, width, height);
        if (views[i].label) { g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect((i % cols) * width, pad + Math.floor(i / cols) * height, 200, 22); g.fillStyle = '#fff'; g.fillText(views[i].label, (i % cols) * width + 8, pad + Math.floor(i / cols) * height + 16); }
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
    /** Assets built so far: name, params, triangles, build time. */
    assets() { return e.assets.info; },
    /** Ground height at x,z (terrain), or null. */
    heightAt(x, z) { return e.heightAt ? e.heightAt(x, z) : null; },
  };
  return api;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
