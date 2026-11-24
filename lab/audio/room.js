import { chairFall } from './chair-fall.js';
import { footstepWood } from './footsteps.js';
import { rainOnRoof } from './rain-roof.js';

export const study = {
  size: [4.6, 2.6, 3.9],
  absorption: { 125: 0.15, 250: 0.11, 500: 0.1, 1000: 0.09, 2000: 0.1, 4000: 0.12, 8000: 0.16 },
  source: [1.6, 0.4, 1.4],
  listener: [3.3, 1.6, 2.7],
  seed: 3,
};

export const studyBuses = (ir) => ({
  sfx: { sends: { room: 0.55 } },
  room: { effects: [{ type: 'reverb', ir, wet: 1, dry: 0 }, { type: 'eq', bands: [['highpass', 90, 0.7], ['highshelf', 5000, 0.707, -3]] }] },
  ambience: { volume: 0.55, lowpass: 2800, sends: { room: 0.15 }, duck: { by: 'sfx', threshold: -34, ratio: 3, attack: 0.005, release: 0.4 } },
  master: { effects: [
    { type: 'eq', bands: [['highpass', 30, 0.7], ['peaking', 220, 1, -1.5]] },
    { type: 'compressor', threshold: -22, ratio: 2, attack: 0.006, release: 0.18, knee: 8, makeup: 3 },
    { type: 'saturate', curve: 'tape', drive: 2, mix: 0.2 },
  ] },
});

export async function roomScene(dsp, { renderMix }) {
  const events = [];
  let t = 0.6;
  for (let k = 0; k < 6; k++) { events.push({ at: t, sound: footstepWood, params: { seed: 5, variant: k }, bus: 'sfx', pan: -0.5 + k * 0.15, volume: 0.8 }); t += 0.55; }
  events.push({ at: 4.1, sound: chairFall, params: { seed: 2 }, bus: 'sfx', pan: 0.35, volume: 2.2 });
  events.push({ at: 0, sound: rainOnRoof, params: { seconds: 8, stereo: true }, bus: 'ambience' });
  const mix = renderMix({ buses: studyBuses(dsp.ir.room(study)), events, seconds: 7.5 });
  return { ...mix, marks: [{ t: 0.6, label: 'steps' }, { t: 4.1, label: 'chair' }] };
}

export async function roomImpulse(dsp) {
  return { channels: dsp.ir.room(study), sampleRate: dsp.SR };
}
