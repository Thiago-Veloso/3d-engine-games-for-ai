// Lake2 lighting: a full day over the lake, driven by the hour. A mountain lake at 47 N in late summer: the sun and the
// full moon follow their real paths (lighting/sky.js); the look of each hour (haze, morning mist, fog, clouds, sky light,
// grading) is keyed below and blended; the exposure meters the sky like a camera, biased per hour so the night stays dark,
// and adapts like an eye between outdoors and the cabin (slow into the dark, quick into the light); at night the engine's
// sun becomes the moon and the game draws the stars and the moon's face (lighting/night.js). The cabin's lantern and stove
// are its own lights (their assets). Tuning lives here. addLighting(scene) -> handle (below); `?time=` sets the start hour,
// `?pace=` the real minutes per game hour (0 stops the clock); the engine's [ ] keys still move the hour.
import { skyLight, sceneEV, dirOf } from './sky.js';
import { addNight } from './night.js';
import { CABIN } from '../level/terrain.js';
import { DIM } from '../assets/cabin.js';

export const LIGHT = {
  clock: { start: 16.8, minutesPerHour: 2, step: 0.025 },   // golden hour at the start; a whole day in 48 minutes; the sun moves every 1.5 game minutes
  sky: {
    sun: { lat: 47, dec: 12, north: -41.4 },       // north turns the sun path so 16.8 keeps the approved golden-hour light
    moon: { lat: 47, dec: -12, offset: 12 },       // a full moon: opposite the sun, up from dusk to dawn
    hold: 0.4, squeeze: 0.085,   // twilight: the engine's sun stays near the horizon (its sky keeps blue above an afterglow), sinking 0.085 per degree of the real one
    switchAt: -9,      // degrees of the real sun when the moon takes over the sky
    moonRamp: 3,       // degrees of the sun over which the moonlight rises after the switch
    moonLight: 2.2,    // the moon's direct light against its own sky (stronger than the day's ratio: the eye reads the moonlit land against a dark sky)
  },
  adapt: { darker: 2.6, brighter: 0.7, snap: 0.4 },   // seconds to adapt into the dark / into the light; a jump of the clock snaps
  lamps: { ref: 2.5 },                                 // outdoor exposure (log2) above which the lamps are raised to keep their dusk look
  interior: { saturation: 0.92, warmth: 0.0, contrast: 1.06, vignette: 0.22 },   // the cabin's grade, blended in across the doorway
  // the look by hour (blended with smoothstep between keys, round the clock). ev: exposure bias in stops over the metered
  // sky (the night darker than a camera would show it); evIn: the exposure inside the cabin (absolute, log2);
  // stars: 0..1; tint: the sky's grade [opacity, zenith r g b (display), horizon lift, afterglow]; the rest are environment
  // fields (docs/scene.md)
  keys: [
    { hour: 1.0, ev: -2.1, evIn: 1.3, stars: 1, tint: [0.55, 0.008, 0.014, 0.04, 1.8, 0], env: { haze: 0.35, clouds: 0.18, fog: { density: 0.0045, heightFalloff: 0.05 }, sky: { ambient: 2.6 }, saturation: 0.5, warmth: -2.2, contrast: 1.05, bloom: 0.1, bloomThreshold: 1.0, vignette: 0.2 } },
    { hour: 4.0, ev: -2.0, evIn: 1.3, stars: 1, tint: [0.55, 0.008, 0.014, 0.04, 1.8, 0], env: { haze: 0.4, clouds: 0.2, fog: { density: 0.006, heightFalloff: 0.08 }, sky: { ambient: 2.6 }, saturation: 0.52, warmth: -2.1, contrast: 1.05, bloom: 0.1, bloomThreshold: 1.0, vignette: 0.2 } },
    { hour: 4.6, ev: -1.5, evIn: 1.4, stars: 0.6, tint: [0.7, 0.04, 0.075, 0.21, 2.0, 0.1], env: { haze: 0.85, clouds: 0.25, fog: { density: 0.008, heightFalloff: 0.16 }, sky: { ambient: 2.0 }, saturation: 0.95, warmth: -1.3, contrast: 1.05, bloom: 0.08, bloomThreshold: 1.1, vignette: 0.16 } },
    { hour: 5.2, ev: -0.7, evIn: 1.6, stars: 0, tint: [0.25, 0.07, 0.12, 0.3, 1.8, 0.3], env: { haze: 1.25, clouds: 0.3, fog: { density: 0.0085, heightFalloff: 0.2 }, sky: { ambient: 1.5 }, saturation: 1.0, warmth: 0.2, contrast: 1.04, bloom: 0.07, bloomThreshold: 1.2, vignette: 0.14 } },
    { hour: 6.2, ev: -0.55, evIn: 1.2, stars: 0, tint: [0, 0, 0, 0, 1, 0], env: { haze: 1.25, clouds: 0.32, fog: { density: 0.005, heightFalloff: 0.14 }, sky: { ambient: 1.3 }, saturation: 1.0, warmth: 0.35, contrast: 1.04, bloom: 0.06, bloomThreshold: 1.3, vignette: 0.12 } },
    { hour: 8.0, ev: -0.35, evIn: 0.9, stars: 0, tint: [0, 0, 0, 0, 1, 0], env: { haze: 1.15, clouds: 0.38, fog: { density: 0.0045, heightFalloff: 0.06 }, sky: { ambient: 1.25 }, saturation: 1.0, warmth: 0.12, contrast: 1.03, bloom: 0.05, bloomThreshold: 1.3, vignette: 0.1 } },
    { hour: 12.0, ev: -0.2, evIn: 0.7, stars: 0, tint: [0, 0, 0, 0, 1, 0], env: { haze: 1.05, clouds: 0.42, fog: { density: 0.0035, heightFalloff: 0.045 }, sky: { ambient: 1.25 }, saturation: 1.0, warmth: 0.0, contrast: 1.03, bloom: 0.05, bloomThreshold: 1.4, vignette: 0.1 } },
    { hour: 15.0, ev: -0.5, evIn: 0.8, stars: 0, tint: [0, 0, 0, 0, 1, 0], env: { haze: 1.2, clouds: 0.38, fog: { density: 0.0045, heightFalloff: 0.045 }, sky: { ambient: 1.25 }, saturation: 1.01, warmth: 0.2, contrast: 1.04, bloom: 0.06, bloomThreshold: 1.3, vignette: 0.11 } },
    { hour: 16.8, ev: -0.85, evIn: 1.0, stars: 0, tint: [0, 0, 0, 0, 1, 0], env: { haze: 1.35, clouds: 0.35, fog: { density: 0.0055, heightFalloff: 0.045 }, sky: { ambient: 1.25 }, saturation: 1.02, warmth: 0.45, contrast: 1.04, bloom: 0.06, bloomThreshold: 1.3, vignette: 0.12 } },
    { hour: 18.2, ev: -0.85, evIn: 1.3, stars: 0, tint: [0, 0, 0, 0, 1, 0], env: { haze: 1.35, clouds: 0.33, fog: { density: 0.0055, heightFalloff: 0.05 }, sky: { ambient: 1.3 }, saturation: 1.04, warmth: 0.65, contrast: 1.05, bloom: 0.07, bloomThreshold: 1.2, vignette: 0.13 } },
    { hour: 18.9, ev: -0.9, evIn: 1.4, stars: 0, tint: [0.45, 0.07, 0.12, 0.32, 1.8, 0.35], env: { haze: 1.3, clouds: 0.3, fog: { density: 0.0065, heightFalloff: 0.06 }, sky: { ambient: 1.6 }, saturation: 1.02, warmth: 0.3, contrast: 1.05, bloom: 0.08, bloomThreshold: 1.1, vignette: 0.15 } },
    { hour: 19.5, ev: -1.4, evIn: 1.5, stars: 0.35, tint: [0.82, 0.045, 0.085, 0.24, 2.0, 0.12], env: { haze: 0.85, clouds: 0.26, fog: { density: 0.006, heightFalloff: 0.07 }, sky: { ambient: 2.0 }, saturation: 0.95, warmth: -1.3, contrast: 1.05, bloom: 0.09, bloomThreshold: 1.05, vignette: 0.17 } },
    { hour: 20.4, ev: -2.0, evIn: 1.3, stars: 1, tint: [0.55, 0.008, 0.014, 0.04, 1.8, 0], env: { haze: 0.4, clouds: 0.2, fog: { density: 0.005, heightFalloff: 0.06 }, sky: { ambient: 2.6 }, saturation: 0.52, warmth: -2.1, contrast: 1.05, bloom: 0.1, bloomThreshold: 1.0, vignette: 0.2 } },
  ],
  base: { maxElevation: 58, cloudSpeed: 3, wind: { direction: 40, strength: 0.25, gust: 0.5 }, groundAlbedo: 0.2, sky: { reflections: 1 }, fog: { height: 0, max: 0.92 } },
  rendering: { antialias: 'taa', taa: { feedback: 0.9, sharpness: 0.2 }, ao: { intensity: 1, radius: 0.9 } },
};

const sstep = (t) => t * t * (3 - 2 * t);
/** Blends two key objects (numbers, nested objects). */
function lerp(a, b, t) {
  if (typeof a === 'number') return a + (b - a) * t;
  const o = {}; for (const k of Object.keys(a)) o[k] = k in b ? lerp(a[k], b[k], t) : a[k]; return o;
}
/** The keyed look at an hour, round the clock. */
export function lookAt(hour) {
  const K = LIGHT.keys, n = K.length;
  let i = K.findIndex((k) => k.hour > hour);
  const b = K[i === -1 ? 0 : i], a = K[i === -1 ? n - 1 : (i - 1 + n) % n];
  const span = (b.hour - a.hour + 24) % 24 || 24, t = ((hour - a.hour + 24) % 24) / span;
  return lerp(a, b, sstep(Math.min(1, Math.max(0, t))));
}

const wrap = (h) => ((h % 24) + 24) % 24;
const D = Math.PI / 180;

/** How far inside the cabin a point is: 1 well inside, 0 outside, a ramp across the walls and the doorway. */
function insideCabin(p) {
  const a = (CABIN.yaw * Math.PI) / 180, s = Math.sin(a), k = Math.cos(a);
  const dx = p[0] - CABIN.x, dz = p[2] - CABIN.z, x = dx * k - dz * s, z = dx * s + dz * k, y = p[1] - CABIN.pad;
  const ramp = (half, v) => Math.min(1, Math.max(0, (half - Math.abs(v)) / 0.7 + 0.5));
  return ramp(DIM.W / 2 - DIM.T, x) * ramp(DIM.D / 2 - DIM.T, z) * (y > DIM.FY - 0.5 && y < DIM.EY + 0.5 ? 1 : 0);
}

export async function addLighting(scene) {
  const E = scene.engine, q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const start = q.has('time') ? Number(q.get('time')) : LIGHT.clock.start;
  const clock = { hour: wrap(start), minutesPerHour: q.has('pace') ? Number(q.get('pace')) : LIGHT.clock.minutesPerHour };
  scene.environment({ ...LIGHT.base, time: clock.hour });
  scene.rendering(LIGHT.rendering);
  const night = await addNight(scene);
  const pole = dirOf({ el: LIGHT.sky.sun.lat, az: LIGHT.sky.sun.north });
  let ev = null, held = null, lastHour = clock.hour;
  const state = { hour: clock.hour, ev: 0, inside: 0, sky: null };

  /** Sets every light-carrying field of the environment for the hour; dt advances the eye's adaptation (0 snaps it). */
  function apply(dt) {
    // the sky and the sun move in small steps (each step re-renders the atmosphere and the shadow cascades); exposure is continuous
    const env = E.env, hour = clock.hour, step = Math.round(hour / LIGHT.clock.step) * LIGHT.clock.step, L = lookAt(step), S = skyLight(step, LIGHT.sky);
    const cam = E.camera.position, inside = insideCabin(cam);
    // the metered exposure outdoors, and the cabin's own, blended across the doorway
    const evOut = sceneEV(S.el) + L.ev;
    // lamps and fire against the night: the engine's moon is the sun dimmed by exposure, so the game's local lights are
    // raised by the same stops (their look on screen stays that of dusk) and the cabin's exposure comes down with them
    const boost = S.moon ? Math.max(1, Math.pow(2, LIGHT.lamps.ref - evOut)) : 1;
    lamps(boost);
    const evIn = L.evIn - Math.log2(boost), target = evOut + (evIn - evOut) * inside;
    if (ev === null || dt <= 0) ev = target;
    else { const tau = target > ev ? LIGHT.adapt.darker : LIGHT.adapt.brighter; ev += (target - ev) * (1 - Math.exp(-dt / tau)); }
    Object.assign(env, L.env, { fog: { ...env.fog, ...LIGHT.base.fog, ...L.env.fog }, sky: { ...LIGHT.base.sky, ...L.env.sky } });
    env.time = step; env.sun = { elevation: S.el, azimuth: S.az }; env.sunIntensity = S.intensity; env.exposure = Math.pow(2, ev);
    for (const [k, v] of Object.entries(LIGHT.interior)) env[k] += (v - env[k]) * inside;   // the room's own warm grade
    if (held) for (const [k, v] of Object.entries(held)) env[k] = typeof v === 'object' ? { ...env[k], ...v } : v;
    const moonDir = dirOf(S.moonPos), dusk = Math.min(1, Math.max(0, (4 - S.sun.el) / 6));
    night.update(cam, { stars: L.stars, moonDir, moonShow: dusk, exposure: env.exposure, sidereal: hour * 15 * D, pole, tint: held ? null : L.tint });
    Object.assign(state, { hour, ev, inside, sky: S, boost });
  }

  // every local light and every glowing material (lantern globes and flames, the stove's fire) is a lamp here
  let lastBoost = 0;
  function lamps(b) {
    if (Math.abs(b - lastBoost) < 0.01 * b) return;
    lastBoost = b;
    for (const [, l] of scene.world.query('light')) { if (l._base === undefined) l._base = l.intensity; l.intensity = l._base * b; }
    const seen = new Set();
    for (const [, m] of scene.world.query('model')) for (const part of m.asset?.parts || []) {
      const mat = part.material, sp = mat?.spec;
      if (!sp || seen.has(mat) || !sp.emissive || sp.emissive === '#000000' || !mat.buffer) continue;
      seen.add(mat); if (sp._base === undefined) sp._base = sp.emissiveStrength ?? 1;
      sp.emissiveStrength = sp._base * b; E.renderer.writeMaterial(mat);
    }
  }

  scene.system((world, dt) => {
    // the engine's [ ] keys (and tools) move env.time; the clock follows them, then runs on at its pace
    const env = E.env;
    if (typeof env.time === 'number' && Math.abs(env.time - lastHour) > 1e-6) clock.hour = wrap(env.time);
    const jumped = Math.abs(((clock.hour - state.hour + 36) % 24) - 12) > LIGHT.adapt.snap;
    if (clock.minutesPerHour > 0) clock.hour = wrap(clock.hour + dt / (60 * clock.minutesPerHour));
    apply(jumped ? 0 : dt);
    lastHour = E.env.time;
  }, -10);
  apply(0); lastHour = E.env.time;

  return {
    state, clock,
    /** Jumps to an hour (0..24) and shows it at once (also while paused: contact sheets). */
    setHour(h) { clock.hour = wrap(h); apply(0); lastHour = E.env.time; },
    /** Real minutes per game hour; 0 stops the clock. */
    setPace(m) { clock.minutesPerHour = m; },
    /** Another system owns these environment fields until release() (the underwater look: fog, grading). */
    hold(fields) { held = fields; apply(1e-4); },
    release() { held = null; apply(1e-4); },
    /** Re-meters now (after moving the camera while paused). */
    refresh() { apply(0); },
  };
}
