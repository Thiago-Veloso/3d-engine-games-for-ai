const functions = `
fn lnHash3(p: vec3f) -> vec3f {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yxx) * q.zyx);
}
fn lnStarLayer(V: vec3f, px: f32, n: f32, keep: f32, t: f32) -> vec3f {
  let c = floor(V * n);
  let h = lnHash3(c);
  if (h.x > keep) { return vec3f(0.0); }
  let sp = normalize(c + 0.5 + (lnHash3(c + 17.0) - 0.5) * 0.7);
  if (any(floor(sp * n) != c)) { return vec3f(0.0); }
  let w = max(px * 0.85, 0.00035);
  let d = length(V - sp);
  let b = pow(h.y, 7.0) * (0.82 + 0.18 * sin(t * (2.0 + h.z * 3.0) + h.z * 61.0));
  let tint = mix(vec3f(0.78, 0.86, 1.0), vec3f(1.0, 0.86, 0.68), h.z);
  return tint * b * exp(-d * d / (w * w));
}
`;

const code = `
if (V.y > -0.02) {
  let s = lnStarLayer(V, px, 70.0, 0.22, t) + lnStarLayer(V, px, 160.0, 0.12, t) * 0.5;
  col += s * sky.user[0].x * skyTransmittance(V);
}
`;

export function nightSky(scene, { stars }) {
  return scene.engine.renderer.setSky({ functions, code, params: [stars, 0, 0, 0] });
}
