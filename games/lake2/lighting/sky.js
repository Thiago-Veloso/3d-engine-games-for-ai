// Lake2 sky model: where the sun and the full moon are at an hour (a mountain lake at 47 N in late summer), what the
// engine's sky is asked to show (the real sun by day, the sun held just under the horizon through twilight, the moon at
// night) and how bright that sky is, from probes of the engine's atmosphere. Pure functions; tuning in lighting.js (LIGHT.sky).
const D = Math.PI / 180;

/** Elevation and azimuth (degrees; azimuth from north, clockwise, plus `north`) of a body of declination `dec` at `hour`. */
export function bodyAt(hour, { lat, dec, north = 0, offset = 0 }) {
  const H = ((hour + offset - 12) * 15) * D, la = lat * D, de = dec * D;
  const el = Math.asin(Math.sin(la) * Math.sin(de) + Math.cos(la) * Math.cos(de) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H) * Math.cos(de), Math.cos(la) * Math.sin(de) - Math.sin(la) * Math.cos(de) * Math.cos(H));
  return { el: el / D, az: ((az / D + 360) % 360) + north };
}

/** Unit vector toward elevation / azimuth (the engine's convention: -z north, +x east). */
export function dirOf({ el, az }) {
  const e = el * D, a = az * D;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), -Math.cos(e) * Math.cos(a)];
}

// Exposure (log2) that shows the engine's sky zenith and the meadow at a mid value, by the elevation of the light that
// makes the sky (probed with motor play at the start view; out/lake2-light/skyprobe.json). The atmosphere goes black
// once its sun is about 2 degrees under the horizon and turns olive grey under -0.5, so twilight holds it near the horizon.
const PROBE = [   // [elevation, zenith EV, ground EV]
  [-1.7, 3.8, 6.7], [-1.5, 3.64, 6.54], [-1, 3.25, 6.1], [-0.5, 2.98, 5.77], [0, 2.71, 5.39], [0.5, 2.43, 5.0], [1, 2.21, 4.73],
  [2, 1.89, 4.18], [4, 1.45, 3.58], [8, 1.01, 3.04], [15, 0.68, 2.76], [25, 0.36, 1.45], [40, -0.08, 0.68], [58, -0.85, 0.25],
];
/** What a camera metering the whole view would need, in stops, for the sky lit from this elevation (zenith and ground averaged). */
export function sceneEV(el) {
  const P = PROBE, x = Math.min(P[P.length - 1][0], Math.max(P[0][0], el));
  let i = 1; while (i < P.length - 1 && P[i][0] < x) i++;
  const [e0, z0, g0] = P[i - 1], [e1, z1, g1] = P[i], t = (x - e0) / (e1 - e0 || 1);
  return 0.5 * (z0 + (z1 - z0) * t) + 0.5 * (g0 + (g1 - g0) * t);
}

const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * The light that makes the engine's sky at `hour`: { el, az, intensity, moon (0 day .. 1 moonlit night), night (0..1),
 * sun, moonPos }. By day the real sun; from sunset to the end of twilight the sun's azimuth with its depth squeezed so
 * the sky keeps its afterglow and blue (the atmosphere has no twilight below -2 degrees); once the sun is `switchAt`
 * under the horizon, the moon (the engine's sun becomes the moon: its light, shadows and sky, shown much darker).
 */
export function skyLight(hour, S) {
  const sun = bodyAt(hour, S.sun), moonPos = bodyAt(hour, { ...S.moon, north: S.sun.north });
  const night = sstep(-2, S.switchAt, sun.el);                   // 0 at dusk .. 1 at the end of twilight
  if (sun.el > S.switchAt) {
    const el = sun.el >= S.hold ? sun.el : S.hold + (sun.el - S.hold) * S.squeeze;   // never below the atmosphere's grey
    // the sun's own light fades as its disk goes under the horizon (the engine's transmittance does the colour)
    return { el, az: sun.az, intensity: sstep(-0.6, 1.2, sun.el), moon: 0, night, sun, moonPos };
  }
  // night: the moon, its light rising after the switch (and failing as it sets)
  const rise = sstep(S.switchAt, S.switchAt - S.moonRamp, sun.el) * sstep(-1, 3, moonPos.el);
  return { el: Math.max(-1.7, moonPos.el), az: moonPos.az, intensity: rise * S.moonLight, moon: 1, night, sun, moonPos };
}
