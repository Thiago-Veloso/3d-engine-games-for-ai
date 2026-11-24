// Lake2 soundscape and mix: wind in the trees everywhere, birds in the forest on both sides, water lapping at the pier and
// the shore, the fire in the stove; defines every recipe the systems play (world, water, fishing). Under water the whole
// mix is muffled (a low-pass on the master: the engine has no bus filter yet, engine request) and the air sounds give way
// to the underwater room tone. addAmbience(scene, { pier, stove, shore }) -> { setUnder(0..1) }. Levels: MIX.
import * as S from './sounds.js';
import * as W from './water.js';
import * as F from './fishing.js';

const URL_ = new URL('./sounds.js', import.meta.url).href, URL_W = new URL('./water.js', import.meta.url).href, URL_F = new URL('./fishing.js', import.meta.url).href;
export const MIX = { wind: 0.32, birds: 0.22, lapping: 0.5, fire: 0.45, underwater: 0.55, airUnder: 0.25, muffleHz: 520 };

export function addAmbience(scene, { pier, stove, shore = [] }) {
  const A = scene.audio;
  for (const name of ['wind', 'lapping', 'birds', 'fire']) A.define(name, { ...S[name], module: URL_, export: name });   // long loops: in the worker
  for (const name of ['step', 'creak', 'thud']) A.define(name, S[name]);
  A.define('underwater', { ...W.underwater, module: URL_W, export: 'underwater' });
  for (const name of ['splash', 'stroke', 'bubbles', 'emerge']) A.define(name, W[name]);
  A.define('strain', { ...F.strain, module: URL_F, export: 'strain' });
  for (const name of ['cast', 'plop', 'nibble', 'bite', 'click', 'thrash', 'landed', 'pickup', 'pluck']) A.define(name, F[name]);
  const air = [];
  const add = (name, opts, base) => { const h = scene.sound(name, { ...opts, volume: base }); air.push([h, base]); return h; };
  add('wind', {}, MIX.wind);
  add('birds', { position: [-30, 8, 20], refDistance: 25, maxDistance: 140 }, MIX.birds);
  add('birds', { position: [60, 8, -30], refDistance: 25, maxDistance: 140, params: { seed: 2 } }, MIX.birds * 0.8);
  add('lapping', { position: pier, refDistance: 3, maxDistance: 30 }, MIX.lapping);
  shore.forEach((p, i) => add('lapping', { position: p, refDistance: 4, maxDistance: 30, params: { seed: 3 + i } }, MIX.lapping * 0.7));
  scene.sound('fire', { position: stove, refDistance: 1.5, maxDistance: 12, volume: MIX.fire });
  const under = scene.sound('underwater', { volume: 0, playing: false });
  let filter = null, last = -1;
  const muffle = (hz) => {                       // a low-pass between the master and the limiter, inserted once sound runs
    if (!A.ctx || !A.master || !A.limiter) return;
    if (!filter) { filter = new BiquadFilterNode(A.ctx, { type: 'lowpass', frequency: 20000, Q: 0.6 }); A.master.disconnect(); A.master.connect(filter).connect(A.limiter); }
    filter.frequency.setTargetAtTime(hz, A.ctx.currentTime, 0.05);
  };
  return {
    setUnder(u) {
      if (Math.abs(u - last) < 1e-3 && (filter || !A.ctx)) return;
      last = u;
      for (const [h, base] of air) h.volume = base * (1 - (1 - MIX.airUnder) * u);
      if (u > 0 && !under.playing) under.play();
      if (u <= 0 && under.playing) under.stop(0.3);
      under.volume = MIX.underwater * u;
      muffle(20000 * Math.pow(MIX.muffleHz / 20000, u));
    },
  };
}
