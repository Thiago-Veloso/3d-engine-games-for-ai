// Stateless GPU particles: every particle's position is a function of its index and time, so there is no simulation
// buffer and no CPU cost per particle. Kinds: area (snow, rain, dust, pollen, fireflies around the camera),
// column (smoke, steam, fire), burst (chips, sparks, splashes, one shot).
// Shader hooks (particles.shader), each a WGSL statement list that edits variables, like material hooks:
//   vertex: edit `p` (world center), `size`, `alpha`, `vel` after the kind's motion. Also: i (index), t (time), age (0..1
//           through life; 0 for area), rnd (vec3f random per particle).
//   color:  edit `col` (vec3f lit or glowing color) and `a` (alpha). Also: uv (0..1 on the quad), wpos, age, rnd, t.
//   functions: extra WGSL helpers. Emitter params (particles.params, 8 floats): E.user[0], E.user[1].
import { FRAME } from './common.js';

export const particlesWGSL = (h = {}) => FRAME + (h.functions || '') + /* wgsl */ `
struct Emitter {
  a: vec4f,  // position xyz, kind (0 area, 1 column, 2 burst)
  b: vec4f,  // size, life (s), speed (m/s), spread (m)
  c: vec4f,  // color rgb (linear), opacity
  d: vec4f,  // start time (burst), count, gravity, area extent (m)
  e: vec4f,  // wind influence, emissive (0 lit, 1 glows), seed, growth (size multiplier at end of life)
  f: vec4f,  // stretch (rain streaks), wobble, upward bias (burst), unused
  user: array<vec4f, 2>, // particles.params: 8 floats for shader hooks
};
@group(1) @binding(0) var<uniform> E: Emitter;
struct VOut { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) alpha: f32, @location(2) wpos: vec3f, @location(3) rnd: vec3f, @location(4) age: f32 };

fn h1(n: f32) -> f32 { return fract(sin(n * 12.9898 + E.e.z * 78.233) * 43758.5453); }
fn h3(n: f32) -> vec3f { return vec3f(h1(n), h1(n + 17.31), h1(n + 41.77)); }

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var o: VOut;
  let corners = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1));
  let q = corners[vi];
  let i = f32(ii);
  let t = frame.camPos.w;
  let kind = i32(E.a.w);
  let wind = vec3f(frame.wind.x, 0.0, frame.wind.y) * frame.wind.z * E.e.x * 6.0;
  var p = vec3f(0.0); var size = E.b.x; var alpha = E.c.w;
  var vel = vec3f(0.0);
  var age = 0.0;
  let rnd = h3(i + 101.3);
  if (kind == 0) {
    // area around the camera, wrapped so the field never ends
    let A = E.d.w;
    let base = h3(i) * A;
    let wob = vec3f(sin(t * 1.3 + i), 0.0, cos(t * 1.1 + i * 1.7)) * E.f.y;
    vel = vec3f(0.0, -E.b.z, 0.0) + wind;
    let moved = base + vel * t + wob;
    // wrapped in world space: the origin's share folded into one period, so the field stays put when the origin moves
    p = frame.camPos.xyz + (fract((moved - frame.camPos.xyz) / A - fract(frame.origin.xyz / A)) - 0.5) * A;
    let dc = distance(p, frame.camPos.xyz) / (A * 0.5);
    alpha *= smoothstep(1.0, 0.6, dc);
  } else if (kind == 1) {
    // rising column: smoke, steam, fire
    let r = h3(i);
    age = fract(t / E.b.y + r.x);
    let ang = r.y * 6.2831;
    let spreadR = E.b.w * (0.2 + age) * sqrt(r.z);
    p = E.a.xyz + vec3f(cos(ang) * spreadR, age * E.b.z * E.b.y, sin(ang) * spreadR) + wind * age * age * E.b.y;
    p += vec3f(sin(t * 0.7 + i), 0.0, cos(t * 0.6 + i * 1.3)) * E.f.y * age;
    size *= mix(1.0, E.e.w, age);
    alpha *= smoothstep(0.0, 0.12, age) * (1.0 - age);
  } else {
    // one-shot burst
    let r = h3(i);
    let tt = t - E.d.x;
    age = tt / E.b.y;
    if (age < 0.0 || age > 1.0 || i >= E.d.y) { o.clip = vec4f(0.0, 0.0, -1.0, 1.0); return o; }
    let dir = normalize(vec3f(r.x - 0.5, r.y * E.f.z + 0.2, r.z - 0.5));
    vel = dir * E.b.z * (0.5 + h1(i + 3.3));
    p = E.a.xyz + vel * tt + vec3f(0.0, -0.5 * E.d.z * tt * tt, 0.0) + wind * tt;
    vel.y -= E.d.z * tt;
    size *= mix(1.0, E.e.w, age);
    alpha *= 1.0 - age * age;
  }
  ${h.vertex ? `p += frame.origin.xyz; { ${h.vertex} } p -= frame.origin.xyz; // the hook sees world positions` : ''}
  // camera-facing quad, optionally stretched along the motion (rain)
  let right = vec3f(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
  var up = vec3f(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
  var sy = size;
  if (E.f.x > 0.0 && length(vel) > 0.01) { up = normalize(vel); sy = size * (1.0 + E.f.x); }
  let wp = p + right * q.x * size + up * q.y * sy;
  o.clip = frame.viewProj * vec4f(wp, 1.0);
  o.uv = q * 0.5 + 0.5;
  o.alpha = alpha;
  o.wpos = p;
  o.rnd = rnd; o.age = age;
  return o;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let d = length(in.uv * 2.0 - 1.0);
  var a = in.alpha * smoothstep(1.0, 0.25, d);
  ${h.color ? '' : 'if (a < 0.003) { discard; }'}
  // lit like a soft volume (sky + sun), or glowing
  let lit = E.c.rgb * (skyIrradiance(vec3f(0.0, 1.0, 0.0)) / PI + frame.sunColor.rgb * max(frame.sunDir.y, 0.0) / PI * 0.6) * ambientFactor(in.wpos);
  var col = mix(lit, E.c.rgb * 4.0, E.e.y);
  ${h.color ? `{ let uv = in.uv; let wpos = in.wpos + frame.origin.xyz; let age = in.age; let rnd = in.rnd; let t = frame.camPos.w; ${h.color} }` : ''}
  ${h.color ? 'if (a < 0.003) { discard; }' : ''}
  col = applyFog(col, in.wpos);
  return vec4f(col * a, select(a, 0.0, E.e.y > 0.5)); // premultiplied; glowing particles add light
}
`;
export const PARTICLES_WGSL = particlesWGSL();
