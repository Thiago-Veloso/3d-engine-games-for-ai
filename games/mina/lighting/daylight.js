export const AFTERNOON = {
  sun: { elevation: 28, azimuth: 298 },
  sunDisk: { size: 1.6 },
  haze: 1.6, clouds: 0.1,
  sky: { ambient: 0.72, reflections: 0.5 }, groundAlbedo: 0.18,
  fog: { density: 0.012, heightFalloff: 0.06, height: 0, max: 0.6, color: '#5f8a86' },
  sunIntensity: 1.6, exposure: 0.8,
  saturation: 1.04, contrast: 1.4, warmth: 0.24, toe: 0.4, vignette: 0.22,
  bloom: 0.09, bloomThreshold: 0.9, bloomRadius: 0.7,
};

export const AIR = {
  density: 0.03, heightFalloff: 0.12, height: 0,
  anisotropy: 0.35, albedo: '#d4e8e0',
  ambient: 0.04, sun: 1.9, lights: 1,
  distance: 40, near: 2, temporal: 0.9,
};

export const GRADE = [0.7, 0.96, 1.14, 1.6, 1.07, 1.04, 0.86, 0.0, 0.22, 0.5, 2.4, 0.5, 0, 0, 0, 0];

const LOOK = `
let px = vec2f(1.0 / P.t.y, 1.0 / P.t.z);
let e = vec2f((uv.x - 0.5) * 0.55, uv.y - 0.5 + 0.06);
let k = smoothstep(P.v[2].x, P.v[2].y, length(e));
let r = k * P.v[2].z;
var c = color.rgb;
if (r > 0.25) {
  var s = c;
  for (var i = 0; i < 12; i++) {
    let a = f32(i) * 2.39996;
    let d = sqrt((f32(i) + 0.5) / 12.0) * r;
    s += sampleSrc(uv + vec2f(cos(a), sin(a)) * d * px * 2.0).rgb;
  }
  c = mix(c, s / 13.0, min(1.0, k * 1.4));
}
let l = luma(c);
let sh = 1.0 - smoothstep(0.0, P.v[2].w, l);
let hi = smoothstep(0.35, 0.9, l);
c = mix(c, c * P.v[0].rgb + vec3f(0.0, 0.018, 0.022) * P.v[0].w, sh);
c = mix(c, c * P.v[1].rgb, hi);
return vec4f(max(c, vec3f(0.0)), 1.0);
`;

export function lightClearing(scene) {
  scene.environment(AFTERNOON);
  scene.rendering({
    antialias: 'taa',
    ao: { intensity: 1.7, radius: 0.9, thickness: 0.3 },
    shadows: { softness: 2.2 },
  });
  const air = scene.volumetric(AIR);
  const [look] = scene.engine.renderer.setEffects([{ name: 'mina look', code: LOOK, params: GRADE.slice() }]);
  return { air, look };
}
