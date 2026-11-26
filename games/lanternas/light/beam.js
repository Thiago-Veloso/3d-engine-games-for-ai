const surface = `
let toCam = normalize(frame.camPos.xyz - wpos);
let edge = pow(abs(dot(normalize(s.N), toCam)), mat.user[0].y);
let along = clamp(uv.y / mat.user[0].x, 0.0, 1.0);
let fade = edge * pow(1.0 - along, mat.user[0].z) * smoothstep(0.0, 0.04, along);
s.emissive = s.emissive * fade;
s.albedo = vec3f(0.0);
s.specular = 0.0;
`;

export function beamShaft(p, kit) {
  const { length = 90, base = 0.35, end = 8, color = '#ffd28a', strength = 1, opacity = 0.05, edge = 1.5, falloff = 2.5 } = p;
  const cone = kit.cylinder(base, length, { radiusTop: end, segments: 28, heightSegments: 6, caps: false }).rotate(90, 0, 0);
  return { parts: [{ name: 'beam shaft', mesh: cone, material: {
    name: 'beam shaft', texture: kit.tex('solid', { color: '#000000' }), textureSize: 64, emissive: color, emissiveStrength: strength, opacity,
    doubleSided: true, castShadow: false, reflect: false, params: [length, edge, falloff, 0], shader: { surface },
  } }] };
}

const volumeFunctions = `
fn lnBeamMask(p: vec3f) -> f32 {
  let v = p - V.user[0].xyz;
  let along = dot(v, V.user[1].xyz);
  if (along <= 0.0) { return 0.0; }
  let c = along / max(length(v), 0.0001);
  let core = smoothstep(V.user[0].w, mix(V.user[0].w, 1.0, 0.55), c);
  return core * exp(-along / V.user[1].w) * smoothstep(0.0, 2.0, along);
}
`;

export function beamMist(scene, medium) {
  const fog = scene.volumetric({ ...medium, params: new Array(16).fill(0), shader: { functions: volumeFunctions, density: 'emit += V.user[2].rgb * lnBeamMask(p);' } });
  const aim = (lamp, dir, { angle, reach, color, glow }) => {
    const P = fog.params, c = color;
    P[0] = lamp[0]; P[1] = lamp[1]; P[2] = lamp[2]; P[3] = Math.cos(angle / 2 * Math.PI / 180);
    P[4] = dir[0]; P[5] = dir[1]; P[6] = dir[2]; P[7] = reach;
    P[8] = c[0] * glow; P[9] = c[1] * glow; P[10] = c[2] * glow;
  };
  return { fog, aim };
}
