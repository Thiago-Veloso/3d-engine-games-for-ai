import { Engine } from '../engine.js';
import { Pack } from '../assets/pack.js';

const build = globalThis.MOTOR_BUILD;
const base = new URL('.', document.baseURI);
const files = build.files || {};
const native = globalThis.fetch.bind(globalThis);
const pathOf = (u) => { try { return new URL(typeof u === 'string' ? u : u.url || String(u), location.href).pathname; } catch { return ''; } };
globalThis.fetch = (u, opts) => {
  const p = files[pathOf(u)];
  return native(p ? new URL(p, base).href : u, opts);
};

const pack = new Pack(build.pack, base.href);
pack.onProgress((loaded, total) => window.dispatchEvent(new CustomEvent('motor:progress', { detail: { phase: 'download', progress: 0.6 * Math.min(1, loaded / total), bytes: loaded, bytesTotal: total } })));
pack.loadAll('first');
const canvas = document.getElementById(build.canvas || 'view');
const params = new URLSearchParams({ hud: '0' });
for (const [k, v] of Object.entries(build.params || {})) params.set(k, v);
Engine.start({ canvas, game: build.game, quality: build.quality || 'medium', params, pack }).then((e) => { window.motor = e; pack.loadAll('later'); });
