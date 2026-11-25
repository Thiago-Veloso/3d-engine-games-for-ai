import { AudioSystem } from '../../engine/audio/audio.js';
import { recipes, buses, events, listener, seconds, study } from './live-scene.js';

const camera = { position: listener.position.slice(), yaw: listener.yaw, pitch: listener.pitch };
const physics = { wall: false, raycast: () => (physics.wall ? { entity: -1, distance: 1 } : null) };
const engine = { camera, physics, world: { get: () => null } };
const audio = new AudioSystem(engine);
window.audioSystem = audio;
for (const [name, r] of Object.entries(recipes)) audio.define(name, r);
for (const [name, spec] of Object.entries(buses({ room: study }))) audio.bus(name, spec);

const b64 = (f32) => { const u = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

window.liveCheck = {
  state: () => ({ unlocked: audio.unlocked, worklet: audio.worklet, ctx: audio.ctx?.state, error: audio.error, workletError: audio.workletError || null }),
  async prepare() {
    for (const e of events) await audio.prepare(e.sound, e.params || {});
    return Object.keys(Object.fromEntries(audio.samples)).length;
  },
  async run() {
    const ctx = audio.ctx, sr = ctx.sampleRate;
    await ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url).href);
    const rec = new AudioWorkletNode(ctx, 'motor-record', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    const sink = new GainNode(ctx, { gain: 0 });
    audio.limiter.connect(rec).connect(sink).connect(ctx.destination);
    const n = Math.round(seconds * sr), L = new Float32Array(n), R = new Float32Array(n);
    const t0 = ctx.currentTime + 0.3, f0 = Math.round(t0 * sr);
    rec.port.onmessage = ({ data }) => { for (let i = 0; i < data.l.length; i++) { const k = data.frame + i - f0; if (k >= 0 && k < n) { L[k] = data.l[i]; R[k] = data.r[i]; } } };
    rec.port.postMessage({ start: f0 });
    const pending = events.slice(), live = [], late = [];
    let last = performance.now();
    while (ctx.currentTime < t0 + seconds + 0.2) {
      const t = ctx.currentTime - t0;
      while (pending.length && pending[0].at <= t) {
        const e = pending.shift(), pos = typeof e.position === 'function' ? e.position(t) : e.position;
        const opts = { params: e.params || {}, bus: e.bus, volume: e.volume ?? 1, refDistance: e.refDistance, maxDistance: e.maxDistance, doppler: e.doppler };
        if (pos) opts.position = pos;
        if (e.occlusion) { physics.wall = true; opts.occlusion = {}; } else physics.wall = false;
        const v = audio.play(e.sound, opts);
        late.push(+(t - e.at).toFixed(4));
        if (typeof e.position === 'function') live.push([v, e.position]);
      }
      for (const [v, f] of live) v.position = f(ctx.currentTime - t0);
      const now = performance.now();
      audio.update((now - last) / 1000); last = now;
      await wait(4);
    }
    rec.port.postMessage({ stop: true });
    await wait(100);
    const meter = audio.meter('master');
    return { sampleRate: sr, late, l: b64(L), r: b64(R), info: { buses: audio.info().buses, worklet: audio.worklet, error: audio.error, meter } };
  },
  async single(name, opts = {}, ms = 900, master = []) {
    audio.bus('master', { effects: master });
    const ctx = audio.ctx, sr = ctx.sampleRate;
    if (!this.rec) {
      await ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url).href);
      this.rec = new AudioWorkletNode(ctx, 'motor-record', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      this.rec.connect(new GainNode(ctx, { gain: 0 })).connect(ctx.destination);
    }
    audio.limiter.connect(this.rec);
    await audio.prepare(name, opts.params || {});
    const n = Math.round((ms / 1000) * sr), L = new Float32Array(n), R = new Float32Array(n);
    const t0 = ctx.currentTime + 0.1, f0 = Math.round(t0 * sr);
    this.rec.port.onmessage = ({ data }) => { for (let i = 0; i < data.l.length; i++) { const k = data.frame + i - f0; if (k >= 0 && k < n) { L[k] = data.l[i]; R[k] = data.r[i]; } } };
    this.rec.port.postMessage({ start: f0 });
    physics.wall = !!opts.occlusion;
    while (ctx.currentTime < t0) await wait(1);
    audio.play(name, opts);
    let last = performance.now();
    while (ctx.currentTime < t0 + ms / 1000 + 0.05) { const now = performance.now(); audio.update((now - last) / 1000); last = now; await wait(4); }
    this.rec.port.postMessage({ stop: true });
    await wait(50);
    return { sampleRate: sr, l: b64(L), r: b64(R), error: audio.error };
  },
  async zones() {
    audio.zone('cave', { box: [[-1, 0, -1], [1, 3, 1]], blend: 2, buses: { sfx: { sends: { room: 0.9 }, lowpass: 3000 } } });
    const out = [];
    for (const x of [6, 2, 0.5, 0]) {
      camera.position = [x, 1.6, 0];
      for (let i = 0; i < 20; i++) { audio.update(0.016); await wait(16); }
      const b = audio.buses.get('sfx'), lv = audio.busValues('sfx');
      out.push({ x, weight: audio.info().zones[0].weight, send: +lv.sends.room.toFixed(3), lowpass: Math.round(lv.lowpass ?? 22050), paramSend: +b.sends.room.gain.value.toFixed(3), paramLowpass: Math.round(b.filters.lowpass.frequency.value), error: audio.error, state: audio.ctx.state, t: +audio.ctx.currentTime.toFixed(2), zonesN: audio.zones.size, sfx: !!audio.buses.get('sfx') });
    }
    camera.position = listener.position.slice();
    audio.zone('cave', null);
    return out;
  },
};
