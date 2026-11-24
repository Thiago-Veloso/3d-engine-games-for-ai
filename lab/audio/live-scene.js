import { chairFall } from './chair-fall.js';
import { footstepWood } from './footsteps.js';
import { rainOnRoof } from './rain-roof.js';
import { knock, cart } from './spatial.js';
import { study } from './room.js';

export const recipes = { step: footstepWood, chair: chairFall, rain: { ...rainOnRoof, loop: false }, knock, cart };

export const listener = { position: [3.3, 1.6, 2.7], yaw: 0, pitch: 0 };

export const buses = (ir) => ({
  sfx: { sends: { room: 0.5 } },
  room: { effects: [{ type: 'reverb', ir, wet: 1, dry: 0 }, { type: 'eq', bands: [['highpass', 90, 0.7], ['highshelf', 5000, 0.707, -3]] }] },
  ambience: { volume: 0.5, lowpass: 2800, sends: { room: 0.15 }, duck: { by: 'sfx', threshold: -34, ratio: 3, attack: 0.005, release: 0.4 } },
  master: { effects: [
    { type: 'eq', bands: [['highpass', 30, 0.7], ['peaking', 220, 1, -1.5]] },
    { type: 'compressor', threshold: -22, ratio: 2, attack: 0.006, release: 0.18, knee: 8, makeup: 3 },
    { type: 'saturate', curve: 'tape', drive: 2, mix: 0.2 },
  ] },
});

const L = listener.position;
const at = (dx, dy, dz) => [L[0] + dx, L[1] + dy, L[2] + dz];

export const cartPath = (t) => at(-30 + (t - 8.5) * 12, -1, -5);

export const events = [
  { at: 0, sound: 'rain', params: { seconds: 14, stereo: true }, bus: 'ambience' },
  ...Array.from({ length: 6 }, (_, k) => ({ at: 0.5 + k * 0.55, sound: 'step', params: { seed: 5, variant: k }, position: at(-1.5 + k * 0.6, -1.6, -2.2), refDistance: 1.5, bus: 'sfx', volume: 0.8 })),
  { at: 3.8, sound: 'chair', params: { seed: 2 }, position: at(1.5, -1.2, -2.5), refDistance: 2, bus: 'sfx', volume: 1 },
  { at: 6.0, sound: 'knock', params: { variant: 3 }, position: at(2.5, 0, -3), refDistance: 1.5, bus: 'sfx' },
  { at: 7.2, sound: 'knock', params: { variant: 4 }, position: at(2.5, 0, -3), refDistance: 1.5, bus: 'sfx', occlusion: 1 },
  { at: 8.5, sound: 'cart', params: { seconds: 5 }, position: cartPath, refDistance: 3, maxDistance: 80, doppler: 1, bus: 'sfx' },
];

export const seconds = 14;

export async function liveSceneOffline(dsp, { renderMix }) {
  const ev = events.map((e) => ({ ...e, sound: recipes[e.sound] }));
  const mix = renderMix({ buses: buses(dsp.ir.room(study)), events: ev, seconds, listener });
  return { ...mix, marks: [{ t: 0.5, label: 'steps' }, { t: 3.8, label: 'chair' }, { t: 6, label: 'knock clear, occluded' }, { t: 8.5, label: 'cart' }] };
}

export { study };
