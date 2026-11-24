// Lake2 soundscape: wind in the trees everywhere, birds in the forest on both sides, water lapping at the pier and the
// shore, the fire in the stove; footstep, creak and thud recipes for the systems. addAmbience(scene, { pier, stove }).
import * as S from './sounds.js';

const URL_ = new URL('./sounds.js', import.meta.url).href;
const MIX = { wind: 0.32, birds: 0.22, lapping: 0.5, fire: 0.45 };

export function addAmbience(scene, { pier, stove, shore = [] }) {
  const A = scene.audio;
  for (const name of ['wind', 'lapping', 'birds', 'fire']) A.define(name, { ...S[name], module: URL_, export: name });   // long loops: in the worker
  for (const name of ['step', 'creak', 'thud']) A.define(name, S[name]);
  scene.sound('wind', { volume: MIX.wind });
  scene.sound('birds', { position: [-30, 8, 20], refDistance: 25, maxDistance: 140, volume: MIX.birds });
  scene.sound('birds', { position: [60, 8, -30], refDistance: 25, maxDistance: 140, volume: MIX.birds * 0.8, params: { seed: 2 } });
  scene.sound('lapping', { position: pier, refDistance: 3, maxDistance: 30, volume: MIX.lapping });
  shore.forEach((p, i) => scene.sound('lapping', { position: p, refDistance: 4, maxDistance: 30, volume: MIX.lapping * 0.7, params: { seed: 3 + i } }));
  scene.sound('fire', { position: stove, refDistance: 1.5, maxDistance: 12, volume: MIX.fire });
}
