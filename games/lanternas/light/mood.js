import { lantern as LT, lighthouse as LH, handLantern as HL, shadows as ST } from '../play/tuning.js';
import { nightSky } from './night-sky.js';
import { beamShaft, beamMist } from './beam.js';

export const sky = {
  sunElevation: [[17, 5.5], [17.7, 1], [18.1, -2.5], [18.5, -8], [19, -15]],
  sunAzimuth: [[17, 238], [19, 262]],
  stars: 4e-6,
  moon: { elevation: 32, azimuth: 125, color: '#c4d2ff', intensity: 9e-5, atmosphere: true, shadow: true, disk: { size: 0.6, edge: 0.08, intensity: 1 } },
};

export const base = {
  atmosphere: { rayleigh: [8.7e-6, 20.2e-6, 49.6e-6] },
  clouds: 0.22,
  cloudSpeed: 2,
  groundAlbedo: 0.24,
  toe: 0.55,
  bloom: 0.05,
  bloomThreshold: 1.3,
  bloomRadius: 0.55,
  nightVision: { strength: 0.75 },
  autoExposure: { compensation: [[0, 0], [-3, -1.5], [-6, -2.5], [-10, -2.8], [-14, -3], [-20, -3.3], [-26, -4.5], [-32, -6]] },
  wind: { direction: 200, strength: 0.25, gust: 0.35 },
  directional: [sky.moon],
};

export const keys = [
  { hour: 17.0, env: { haze: 1.5, warmth: 2.4, saturation: 1.15, contrast: 1.05, vignette: 0.12, fog: { density: 0.0022, heightFalloff: 0.045 } } },
  { hour: 17.6, env: { haze: 1.4, warmth: 2.0, saturation: 1.12, contrast: 1.05, vignette: 0.13, fog: { density: 0.0024, heightFalloff: 0.045 } } },
  { hour: 18.0, env: { haze: 1.2, warmth: 0.5, saturation: 1.05, contrast: 1.05, vignette: 0.15, fog: { density: 0.0027, heightFalloff: 0.045 } } },
  { hour: 18.5, env: { haze: 1.1, warmth: -0.6, saturation: 1.0, contrast: 1.04, vignette: 0.18, fog: { density: 0.003, heightFalloff: 0.05 } } },
  { hour: 19.0, env: { haze: 1.05, warmth: -1, saturation: 0.95, contrast: 1.04, vignette: 0.22, fog: { density: 0.0034, heightFalloff: 0.05 } } },
];

export const mist = { density: 0.006, heightFalloff: 0.02, height: 0, anisotropy: 0.3, albedo: '#d8dde8', ambient: 0.5, sun: 0, lights: 1, distance: 160, temporal: 0.7 };

const lerpCurve = (curve, x) => {
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [x1, y1] = curve[i];
    if (x <= x1) { const [x0, y0] = curve[i - 1]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
  }
  return curve[curve.length - 1][1];
};

const sunAt = (hour) => ({ elevation: lerpCurve(sky.sunElevation, hour), azimuth: lerpCurve(sky.sunAzimuth, hour) });

export function setupMood(scene, startHour) {
  scene.environment({ ...base, ...keys[0].env, time: startHour, sun: sunAt(startHour) });
  scene.system(() => { const env = scene.engine.env; env.sun = sunAt(env.time); }, 2);
  scene.envKeyframes(keys);
  nightSky(scene, { stars: sky.stars });
}

export const beamModel = (scene) => scene.build(beamShaft, { ...LH.shaft });

export function lightRun(scene, run) {
  const world = scene.world, P = LT.pool, renderer = scene.engine.renderer;
  const glowOf = (model, base) => ({ base, mats: (model?.parts || []).map((p) => p.material).filter((m) => m?.spec?.emissiveStrength) });
  const litLanterns = run.models.lanterns ? run.models.lanterns.map((v) => v.lit) : [run.models.lanternLit];
  const glows = [...litLanterns.map((m) => glowOf(m, LT.glassGlow)), glowOf(run.models.hero, HL.flameGlow), glowOf(run.models.shadow, ST.eyeGlow)];
  let glowBoost = -1;
  const pools = run.lanterns.list.map((l, i) => {
    const id = scene.light({ type: 'spot', position: [l.lamp[0], l.lamp[1] - P.drop, l.lamp[2]], direction: [0, -1, 0], angle: P.angle, softness: P.softness, color: P.color, intensity: P.intensity, range: P.range, name: 'lantern pool ' + (i + 1) });
    Object.assign(world.get(id, 'light'), { intensity: 0, range: LT.offRange });
    return id;
  });
  const { fog, aim } = beamMist(scene, mist);
  let warm = 3;
  const beamColor = LH.shaftMist.color, tilt = LH.beamTilt * Math.PI / 180;
  scene.system(() => {
    const boost = lerpCurve(LT.duskBoost, run.hour);
    run.lanterns.list.forEach((l, i) => {
      const glow = world.get(l.light, 'light'), pool = world.get(pools[i], 'light');
      glow.intensity = l.lit ? LT.intensity * boost : 0;
      glow.range = l.lit ? LT.range : LT.offRange;
      pool.intensity = l.lit ? P.intensity * boost : 0;
      pool.range = l.lit ? P.range : LT.offRange;
    });
    LT.sparks.emissive = LT.sparkGlow * boost;
    if (Math.abs(boost - glowBoost) > glowBoost * 0.01) {
      glowBoost = boost;
      for (const g of glows) for (const m of g.mats) { m.spec.emissiveStrength = g.base * boost; renderer.writeMaterial(m); }
    }
    if (warm > 0) warm--;
    else if (fog.enabled !== run.house.lit) fog.enabled = run.house.lit;
    if (run.house.lit) {
      const a = run.house.angle * Math.PI / 180;
      aim(run.house.lamp, [Math.sin(a) * Math.cos(tilt), Math.sin(tilt), Math.cos(a) * Math.cos(tilt)], { angle: LH.shaftMist.angle, reach: LH.shaftMist.reach, color: beamColor, glow: LH.shaftMist.glow });
    }
  }, 1);
  return { pools, fog };
}
