// Octahedral impostors (render/impostors.js, docs/rendering.md "Impostors"): far copies of an asset drawn as one quad that
// faces the camera, textured from an atlas of N x N views baked from the real asset (albedo with coverage, object-space
// normals, depth). The four views around the direction to the camera are blended; each view's texture coordinates come
// from where the camera's ray through the quad meets that view's plane, so the parallax between views stays right. The
// pixel is lit like any surface (sun, shadows at its baked depth, sky, local lights, fog) and fades in over a distance band
// with a screen-door dither that the asset's own parts fade out with (complementary, so nothing doubles or holes).
// Never use backticks in the WGSL below.
import { FRAME } from './common.js';
import { MATERIAL } from './mesh.js';
import { vertexInputs } from '../layouts.js';
import { FRAME_EXT } from './decals.js';

// the octahedral mapping of view directions and each view's basis, shared with the bake (render/impostors.js mirrors them)
export const IMPOSTOR_COMMON = /* wgsl */ `
fn octDir(uv: vec2f, hemi: bool) -> vec3f {
  let e = uv * 2.0 - 1.0;
  if (hemi) {
    let p = vec2f(e.x + e.y, e.x - e.y) * 0.5;
    return normalize(vec3f(p.x, 1.0 - abs(p.x) - abs(p.y), p.y));
  }
  var n = vec3f(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (n.y < 0.0) { let t = n.xz; n = vec3f((1.0 - abs(t.y)) * select(-1.0, 1.0, t.x >= 0.0), n.y, (1.0 - abs(t.x)) * select(-1.0, 1.0, t.y >= 0.0)); }
  return normalize(n);
}
fn octUV(d0: vec3f, hemi: bool) -> vec2f {
  var d = d0;
  if (hemi) { d.y = max(d.y, 0.0); }
  d /= (abs(d.x) + abs(d.y) + abs(d.z));
  if (hemi) { return vec2f(d.x + d.z, d.x - d.z) * 0.5 + 0.5; }
  var e = d.xz;
  if (d.y < 0.0) { e = (1.0 - abs(d.zx)) * select(vec2f(-1.0), vec2f(1.0), d.xz >= vec2f(0.0)); }
  return e * 0.5 + 0.5;
}
fn viewRight(d: vec3f) -> vec3f {
  let refUp = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(d.y) > 0.999);
  return normalize(cross(refUp, d));
}
`;

/** Impostor shader: same variants as the mesh shader (alpha true / 'prepass', clip, pre with vel, debug). */
export const impostorWGSL = (h, o = {}) => {
  const pre = !!o.pre;
  return FRAME + (o.ext ? FRAME_EXT : '') + MATERIAL + IMPOSTOR_COMMON + /* wgsl */ `
override MSAA: bool = true;
struct VIn { ${vertexInputs([])}, @builtin(instance_index) ii: u32 };
struct VOut {
  @builtin(position) ${o.alpha === 'prepass' || pre ? '@invariant ' : ''}clip: vec4f,
  @location(0) wpos: vec3f, @location(1) uvA: vec4f, @location(2) uvB: vec4f, @location(3) w: vec4f,
  @location(4) @interpolate(flat) frames: vec4u, @location(5) fade: f32, @location(6) @interpolate(flat) rot0: vec3f,
  @location(7) @interpolate(flat) rot1: vec3f, @location(8) @interpolate(flat) rot2: vec3f, @location(11) @interpolate(flat) scale: f32,${o.vel ? ' @location(9) cur: vec4f, @location(10) prv: vec4f,' : ''}
};
// mat.user[0]: x views per side N, y radius R (object space), z hemisphere (1), w fade fraction of the distance
// mat.user[1]: xyz bounds center (object space), w impostor distance (m): fully in from there, fading in over the band before
fn quadVertex(vin: VIn, time: f32) -> VOut {
  let m = instances[vin.ii];
  let s = length(m[0].xyz);
  let Rm = mat3x3f(m[0].xyz / s, m[1].xyz / s, m[2].xyz / s);
  let origin = m[3].xyz;
  let N = mat.user[0].x; let R = mat.user[0].y; let hemi = mat.user[0].z > 0.5; let c = mat.user[1].xyz;
  // the camera in the asset's own frame (rotation and uniform scale undone)
  let camL = transpose(Rm) * (frame.camPos.xyz - origin) / s;
  let toCam = camL - c;
  let v = normalize(toCam);
  // billboard facing the camera, slightly larger than the bounds so blended views are not clipped
  let right = viewRight(v); let up = cross(v, right);
  let corner = vec2f(vin.pos.x, vin.pos.y);
  let local = c + (right * corner.x + up * corner.y) * R * 1.05;
  var o: VOut;
  o.wpos = (m * vec4f(local, 1.0)).xyz;
  o.clip = frame.viewProj * vec4f(o.wpos, 1.0);${o.vel ? `
  o.cur = frame.viewProjNJ * vec4f(o.wpos, 1.0);
  o.prv = frame.prevViewProj * vec4f(o.wpos, 1.0);` : ''}
  // the four views around the direction to the camera, and where the camera ray through this vertex meets their planes
  let g = clamp(octUV(v, hemi), vec2f(0.0), vec2f(1.0)) * (N - 1.0);
  let i0 = min(floor(g), vec2f(N - 2.0)); let f = g - i0;
  o.w = vec4f((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
  let ray = local - camL;
  var uvs: array<vec2f, 4>;
  var ids: vec4u;
  for (var k = 0u; k < 4u; k++) {
    let ij = i0 + vec2f(f32(k & 1u), f32(k >> 1u));
    let d = octDir(ij / (N - 1.0), hemi);
    let rt = viewRight(d); let upd = cross(d, rt);
    let t = dot(c - camL, d) / min(dot(ray, d), -1e-4);
    let q = camL + ray * t - c;
    uvs[k] = vec2f(dot(q, rt), -dot(q, upd)) / (2.0 * R) + 0.5;
    ids[k] = u32(ij.y * N + ij.x + 0.5);
  }
  o.uvA = vec4f(uvs[0], uvs[1]); o.uvB = vec4f(uvs[2], uvs[3]); o.frames = ids;
  let D = mat.user[1].w;
  o.fade = smoothstep(D * (1.0 - mat.user[0].w), D, distance(origin, frame.camPos.xyz));
  o.rot0 = Rm[0]; o.rot1 = Rm[1]; o.rot2 = Rm[2]; o.scale = s;
  return o;
}
@vertex fn vs(v: VIn) -> VOut { return quadVertex(v, frame.camPos.w); }

struct Views { albedo: vec4f, n: vec3f, depth: f32 };
fn atlasUV(id: u32, uv: vec2f) -> vec2f {
  let N = mat.user[0].x; let n = u32(N + 0.5);
  // half a texel inside the view's tile: blends never read a neighbour view
  let tile = 1.0 / N; let px = 1.0 / f32(textureDimensions(albedoTex).x);
  return (vec2f(f32(id % n), f32(id / n)) + clamp(uv, vec2f(px * N), vec2f(1.0 - px * N))) * tile;
}
fn sampleViews(in: VOut) -> Views {
  var r: Views;
  let uv = array<vec2f, 4>(in.uvA.xy, in.uvA.zw, in.uvB.xy, in.uvB.zw);
  var wsum = 0.0;
  for (var k = 0u; k < 4u; k++) {
    let u = atlasUV(in.frames[k], uv[k]);
    let inside = select(0.0, 1.0, all(uv[k] >= vec2f(0.0)) && all(uv[k] <= vec2f(1.0)));
    let w = in.w[k] * inside;
    let a = textureSampleLevel(albedoTex, matSampler, u, 0, mipOf(u));
    let nd = textureSampleLevel(normalTex, matSampler, u, 0, mipOf(u));
    let od = textureSampleLevel(ormTex, matSampler, u, 0, mipOf(u));
    r.albedo += a * w; r.n += (nd.xyz * 2.0 - 1.0) * w * a.a; r.depth += od.a * w * a.a; wsum += w;
  }
  r.albedo /= max(wsum, 1e-4);
  r.depth /= max(r.albedo.a * wsum, 1e-4);
  return r;
}
// mip level from the quad's own size on screen (the views' coordinates jump between views, so derivatives are taken once)
var<private> mipBias: f32 = 0.0;
fn mipOf(u: vec2f) -> f32 { return mipBias; }
fn setMip(in: VOut) {
  let size = f32(textureDimensions(albedoTex).x);
  let d = max(length(dpdx(in.uvA.xy)), length(dpdy(in.uvA.xy))) * size / mat.user[0].x;
  mipBias = max(log2(max(d, 1e-6)), 0.0);
}
fn coverage(in: VOut, a: f32, fragPos: vec2f) -> f32 {
  // the views' coverage, then the screen-door fade in (the asset's parts fade out with the complement)
  return select(0.0, a, screenDither(fragPos) < in.fade);
}
${pre ? /* wgsl */ `
struct PreOut { @location(0) g: vec4f, @location(1) d: vec4f${o.vel ? ', @location(2) vel: vec4f' : ''} };
@fragment fn fsPre(in: VOut) -> PreOut {
  setMip(in);
  let r = sampleViews(in);
  if (coverage(in, r.albedo.a, in.clip.xy) < mat.color.a) { discard; }
  let N = normalize(mat3x3f(in.rot0, in.rot1, in.rot2) * normalize(r.n));
  var o: PreOut;
  o.g = vec4f(N * 0.5 + 0.5, 1.0);
  o.d = vec4f(viewDepth(in.wpos), 0.0, 0.0, 0.0);${o.vel ? `
  o.vel = vec4f((in.cur.xy / in.cur.w - in.prv.xy / in.prv.w) * vec2f(0.5, -0.5), 0.0, 0.0);` : ''}
  return o;
}` : /* wgsl */ `
fn clipTest(wpos: vec3f) {${o.clip ? ' if (dot(frame.clip.xyz, frame.clip.xyz) > 0.0 && dot(frame.clip.xyz, wpos) + frame.clip.w < 0.0) { discard; }' : ''} }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  setMip(in);
  fragXY = in.clip.xy;
  let r = sampleViews(in);
  ${o.alpha === true ? `clipTest(in.wpos);
  var alpha = coverage(in, r.albedo.a, in.clip.xy);
  if (MSAA) { alpha = (alpha - mat.color.a) / max(fwidth(alpha), 1e-4) + 0.5; if (alpha <= 0.0) { discard; } }
  else if (alpha < mat.color.a) { discard; }
  alpha = clamp(alpha, 0.0, 1.0);` : 'let alpha = 1.0;'}
  let Rm = mat3x3f(in.rot0, in.rot1, in.rot2);
  let N = normalize(Rm * normalize(r.n + vec3f(0.0, 1e-4, 0.0)));
  // the shaded point moved to the baked depth along the view direction (shadows and fog land where the tree really is)
  let V = normalize(frame.camPos.xyz - in.wpos);
  let wpos = in.wpos + V * (r.depth * 2.0 - 1.0) * mat.user[0].y * in.scale;
  var s = surfaceDefaults();
  s.albedo = r.albedo.rgb * mat.color.rgb;
  s.N = N;
  s.rough = clamp(mat.pbr.x, 0.02, 1.0);
  s.metal = 0.0;
  s.ao = mix(0.65, 1.0, r.depth);
  s.translucency = mat.extra.z;
  s.specular = mat.shading.x; s.transmit = mat.transmit.rgb;
  ${o.debug === 'normals' ? 'return vec4f(N * 0.5 + 0.5, 1.0);' : o.debug === 'albedo' ? 'return vec4f(pow(s.albedo, vec3f(1.0 / 2.2)), 1.0);' : ''}
  let col = applyFog(shade(s, wpos, N), wpos);
  return vec4f(col, alpha);
}
${o.alpha === 'prepass' ? /* wgsl */ `
struct DepthOut { @builtin(sample_mask) mask: u32 };
@fragment fn fsDepth(in: VOut) -> DepthOut {
  setMip(in);
  let r = sampleViews(in);
  let a = coverage(in, r.albedo.a, in.clip.xy);
  var o: DepthOut;
  if (MSAA) {
    let cov = clamp((a - mat.color.a) / max(fwidth(a), 1e-4) + 0.5, 0.0, 1.0);
    o.mask = (1u << u32(cov * 4.0 + 0.5)) - 1u;
  } else { o.mask = select(0u, 0xffffffffu, a >= mat.color.a); }
  return o;
}` : ''}`}
`;
};
