// Mesh shaders: standard PBR material and the terrain variant (4 blended layers). The vertex input follows the mesh's
// optional attributes (layouts.js): with tangents, normal maps use them; uv2 reaches the surface and color hooks.
import { FRAME } from './common.js';
import { materialWGSL, vertexInputs } from '../layouts.js';
import { meshletPullWGSL } from './meshlets.js';
import { layersWGSL } from './layers.js';
import { LAYER_BINDING } from '../layouts.js';
import { FRAME_EXT } from './decals.js';

export const MATERIAL = materialWGSL();

const has = (o, a) => (o.attrs || []).includes(a);
/**
 * Skinning (variant o.skin): the joint palette (binding 9, 3 rows of vec4 per joint, render/skinning.js); the instance
 * matrix carries the entity's first palette entry in m[0].w. Linear blend of up to 4 joints.
 */
export const SKIN_WGSL = /* wgsl */ `
@group(0) @binding(9) var<storage, read> palette: array<vec4f>;
struct SkinRows { r0: vec4f, r1: vec4f, r2: vec4f };
fn skinRows(base: u32, j: vec4f, w: vec4f) -> SkinRows {
  var s: SkinRows;
  let i = (vec4u(j + 0.5) + vec4u(base)) * 3u;
  s.r0 = palette[i.x] * w.x + palette[i.y] * w.y + palette[i.z] * w.z + palette[i.w] * w.w;
  s.r1 = palette[i.x + 1u] * w.x + palette[i.y + 1u] * w.y + palette[i.z + 1u] * w.z + palette[i.w + 1u] * w.w;
  s.r2 = palette[i.x + 2u] * w.x + palette[i.y + 2u] * w.y + palette[i.z + 2u] * w.z + palette[i.w + 2u] * w.w;
  return s;
}
fn skinPoint(s: SkinRows, p: vec3f) -> vec3f { let q = vec4f(p, 1.0); return vec3f(dot(s.r0, q), dot(s.r1, q), dot(s.r2, q)); }
fn skinDir(s: SkinRows, d: vec3f) -> vec3f { return vec3f(dot(s.r0.xyz, d), dot(s.r1.xyz, d), dot(s.r2.xyz, d)); }
`;
/**
 * World position of a vertex: skinning, distance shrink, wind and the custom vertex hook. prev: the same for last frame
 * (last frame's instance matrix and joint palette, time), for motion vectors.
 */
const worldPos = (o, prev) => `${o.skin ? `var m = ${prev ? 'prevInstance(v.ii)' : 'instances[v.ii]'};
  let sk = ${prev ? 'skinRowsPrev' : 'skinRows'}(u32(m[0].w + 0.5), v.joints, v.weights);
  m[0].w = 0.0;
  let vpos = skinPoint(sk, v.pos); let vnrm = skinDir(sk, v.nrm);${has(o, 'tangent') && !prev ? ' let vtan = skinDir(sk, v.tangent.xyz);' : ''}` : `let m = ${prev ? 'prevInstance(v.ii)' : 'instances[v.ii]'};
  let vpos = v.pos; let vnrm = v.nrm;${has(o, 'tangent') && !prev ? ' let vtan = v.tangent.xyz;' : ''}`}
  let origin = m[3].xyz;
  var local = vpos;
  if (mat.extra.w > 0.0) { // shrink with distance so far instances fade out smoothly
    let d = distance(origin, frame.camPos.xyz);
    local *= 1.0 - smoothstep(mat.extra.w * 0.65, mat.extra.w, d);
  }
  var wp = (m * vec4f(local, 1.0)).xyz;
  wp += windOffset(wp, origin, v.col.a, ${prev ? 'frame.prev.x' : 'frame.camPos.w'});
  wp = userVertex(wp, vpos, vnrm, v.uv, origin, ${prev ? 'frame.prev.x' : 'frame.camPos.w'});`;
/** Last frame's clip position (motion vectors): dynamic copies read last frame's matrices, skinned ones its palette. */
const PREV_WGSL = (o) => /* wgsl */ `
@group(0) @binding(18) var<storage, read> prevInstances: array<mat4x4f>;
fn prevInstance(ii: u32) -> mat4x4f { let d = u32(frame.prev.y); if (ii >= d) { return prevInstances[ii - d]; } return instances[ii]; }
${o.skin ? `@group(0) @binding(19) var<storage, read> prevPalette: array<vec4f>;
fn skinRowsPrev(base: u32, j: vec4f, w: vec4f) -> SkinRows {
  var s: SkinRows;
  let i = (vec4u(j + 0.5) + vec4u(base)) * 3u;
  s.r0 = prevPalette[i.x] * w.x + prevPalette[i.y] * w.y + prevPalette[i.z] * w.z + prevPalette[i.w] * w.w;
  s.r1 = prevPalette[i.x + 1u] * w.x + prevPalette[i.y + 1u] * w.y + prevPalette[i.z + 1u] * w.z + prevPalette[i.w + 1u] * w.w;
  s.r2 = prevPalette[i.x + 2u] * w.x + prevPalette[i.y + 2u] * w.y + prevPalette[i.z + 2u] * w.z + prevPalette[i.w + 2u] * w.w;
  return s;
}` : ''}
fn prevClip(v: VIn) -> vec4f {
  ${worldPos(o, true)}
  return frame.prevViewProj * vec4f(wp, 1.0);
}
`;
export const VERTEX = (o = {}) => /* wgsl */ `${o.skin ? SKIN_WGSL : ''}
struct VIn {
  ${o.meshlet ? vertexInputs(o.attrs).replace(/@location\(\d+\) /g, '') : vertexInputs(o.attrs)},
  ${o.meshlet ? 'ii: u32' : '@builtin(instance_index) ii: u32'},
};${o.meshlet ? meshletPullWGSL(o.attrs) : ''}
struct VOut {
  @builtin(position) ${o.alpha === 'prepass' || o.pre ? '@invariant ' : ''}clip: vec4f,
  @location(0) wpos: vec3f, @location(1) nrm: vec3f, @location(2) uv: vec2f, @location(3) col: vec4f,
  @location(4) lpos: vec3f, @location(5) lnrm: vec3f, @location(10) imp: f32,${has(o, 'tangent') ? ' @location(6) tan: vec4f,' : ''}${has(o, 'uv2') ? ' @location(7) uv2: vec2f,' : ''}${o.vel ? ' @location(8) cur: vec4f, @location(9) prv: vec4f,' : ''}
};
fn windOffset(wp: vec3f, origin: vec3f, weight: f32, t: f32) -> vec3f {
  if (weight <= 0.0 || mat.extra.y <= 0.0) { return vec3f(0.0); }
  let dir = vec3f(frame.wind.x, 0.0, frame.wind.y);
  let phase = dot(origin.xz + frame.origin.xz, vec2f(0.21, 0.17));
  let sway = sin(t * 1.1 + phase) * 0.6 + sin(t * 2.3 + phase * 1.7) * 0.3 + frame.wind.w;
  let flutter = sin(t * 7.0 + dot(wp + frame.origin.xyz, vec3f(2.1, 1.7, 2.9))) * 0.12;
  let s = frame.wind.z * mat.extra.y * weight;
  return (dir * (0.5 + sway * 0.5) + vec3f(flutter, flutter * 0.4, flutter * 0.7)) * s;
}
${o.vel ? PREV_WGSL(o) : ''}
fn transformVertex(v: VIn) -> VOut {
  ${worldPos(o, false)}
  var o: VOut;
  o.wpos = wp;
  o.clip = frame.viewProj * vec4f(wp, 1.0);${o.vel ? `
  o.cur = frame.viewProjNJ * vec4f(wp, 1.0);
  o.prv = prevClip(v);` : ''}
  // normals: inverse-transpose of the model matrix, as its cofactor matrix (det * inverse-transpose; the sign of det keeps
  // mirrored instances facing out), so non-uniform scale lights correctly
  let c0 = cross(m[1].xyz, m[2].xyz);
  let nm = mat3x3f(c0, cross(m[2].xyz, m[0].xyz), cross(m[0].xyz, m[1].xyz));
  let mirror = select(1.0, -1.0, dot(m[0].xyz, c0) < 0.0);
  o.nrm = normalize(nm * vnrm) * mirror;${has(o, 'tangent') ? `
  o.tan = vec4f(normalize((m * vec4f(vtan, 0.0)).xyz), v.tangent.w * mirror);` : ''}${has(o, 'uv2') ? `
  o.uv2 = v.uv2;` : ''}
  o.uv = v.uv;
  o.col = v.col;
  // parts of an asset with an impostor (render/impostors.js): m[1].w = whole meters of its distance + the fade fraction;
  // imp is how far the impostor has faded in here (the cutout parts dither out with the complement)
  let impW = m[1].w;
  o.imp = select(0.0, smoothstep(floor(impW) * (1.0 - fract(impW)), floor(impW), distance(origin, frame.camPos.xyz)), impW > 0.5);
  // triplanar works in the object's own frame, in meters along each local axis (per-axis scale), with the normal of
  // that scaled frame, so textures keep their size on stretched objects (skinned meshes: the bind pose, so textures
  // stay on the skin as it moves)
  let sc = vec3f(length(m[0].xyz), length(m[1].xyz), length(m[2].xyz));
  o.lpos = v.pos * sc;
  o.lnrm = v.nrm / max(sc, vec3f(1e-6));
  return o;
}
`;

const FRAGMENT_COMMON = /* wgsl */ `
override MSAA: bool = true;
fn perturb(N: vec3f, p: vec3f, uv: vec2f, tn: vec3f) -> vec3f {
  // normal mapping without tangents: cotangent frame from screen-space derivatives
  let dp1 = dpdx(p); let dp2 = dpdy(p); let du1 = dpdx(uv); let du2 = dpdy(uv);
  let dp2perp = cross(dp2, N); let dp1perp = cross(N, dp1);
  let T = dp2perp * du1.x + dp1perp * du2.x;
  let B = dp2perp * du1.y + dp1perp * du2.y;
  // the frame is (T, B) / det; only det's sign matters after normalizing, and it is negative for front faces here
  // because window y points down in WebGPU (without it T and B point backwards: bumps would read as dents)
  let det = dot(dp1, dp2perp);
  let inv = select(-1.0, 1.0, det >= 0.0) * inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
  return normalize(T * inv * tn.x + B * inv * tn.y + N * tn.z);
}
// mat.flags.y flips green for image normal maps authored green-up (OpenGL, glTF); flags.z rebuilds z of two-channel maps (BC5)
fn unpackN(c: vec4f, strength: f32) -> vec3f {
  var n = c.xyz * 2.0 - 1.0;
  if (mat.flags.z > 0.5) { n.z = sqrt(max(1.0 - dot(n.xy, n.xy), 0.0)); }
  return normalize(vec3f(n.x * strength, n.y * strength * mat.flags.y, max(n.z, 0.1)));
}
// normal mapping with vertex tangents (meshes with the tangent attribute), MikkTSpace's per-pixel frame: the interpolated
// normal and tangent as they come (not re-normalized or orthogonalized), bitangent = w * cross(N, T), like the bakers
fn tbn(N: vec3f, tan: vec4f, tn: vec3f) -> vec3f {
  let B = cross(N, tan.xyz) * tan.w;
  return normalize(tan.xyz * tn.x + B * tn.y + N * tn.z);
}
`;
// The clip plane exists only in the reflection variant: any `discard` in a shader turns off hidden-surface removal on
// Apple GPUs, so main and shadow pipelines of opaque materials must not contain one.
const clipTest = (on) => on ? `fn clipTest(wpos: vec3f) {
  if (dot(frame.clip.xyz, frame.clip.xyz) > 0.0 && dot(frame.clip.xyz, wpos) + frame.clip.w < 0.0) { discard; }
}
` : 'fn clipTest(wpos: vec3f) {}\n';
// Alpha test (alpha-to-coverage with MSAA): only in the variant of materials with alphaTest > 0 drawn in one pass
// (reflection, debug views). The 'prepass' variant has no test in `fs`: its depth pass (`fsDepth`) writes the cutout's
// coverage and `fs` shades with depth-equal, so the expensive shader has no `discard` and runs once per pixel.
const alphaTest = (on) => on === 'prepass' ? `
  let alpha = 1.0;` : on ? `
  let cutoff = mat.color.a;
  var alpha = albedo.a;
  if (MSAA) {
    alpha = (alpha - cutoff) / max(fwidth(alpha), 1e-4) + 0.5; // sharp alpha-to-coverage
    if (alpha <= 0.0) { discard; }
  } else if (alpha < cutoff) { discard; }
  if (in.imp > 0.0 && screenDither(in.clip.xy) < in.imp) { discard; }
  alpha = clamp(alpha, 0.0, 1.0);` : `
  let alpha = 1.0;`;

/**
 * Prepass (o.pre): depth plus, per pixel, the world normal and linear depth (gbuffer, for AO, SSR and TAA) and, with o.vel,
 * the motion vector in uv units. Alpha-tested materials test their cutout here (single sample, `discard` only in this
 * variant); the main pass then shades with depth-equal.
 */
const preBody = (o, terrain) => /* wgsl */ `
@vertex fn vs(v: VIn) -> VOut { return transformVertex(v); }
struct PreOut { @location(0) g: vec4f, @location(1) d: vec4f${o.vel ? ', @location(2) vel: vec4f' : ''} };
@fragment fn fsPre(in: VOut, @builtin(front_facing) front: bool) -> PreOut {
  ${o.alpha === true && !terrain ? `if (mat.emissive.w > 0.5) {
    var a = 1.0;
    if (mat.extra.x > 0.5) {
      let n = normalize(in.lnrm); var w = pow(abs(n), vec3f(4.0)); w /= (w.x + w.y + w.z);
      let p = in.lpos * mat.pbr.w;
      a = textureSample(albedoTex, matSampler, p.zy, 0).a * w.x + textureSample(albedoTex, matSampler, p.xz, 0).a * w.y + textureSample(albedoTex, matSampler, p.xy, 0).a * w.z;
    } else { a = textureSample(albedoTex, matSampler, in.uv * mat.pbr.w, 0).a; }
    if (a < mat.color.a || (in.imp > 0.0 && screenDither(in.clip.xy) < in.imp)) { discard; }
  }` : ''}
  var n = normalize(in.nrm);
  ${terrain ? '' : 'if (!front && mat.extra.z <= 0.0) { n = -n; }'}
  var o: PreOut;
  o.g = vec4f(n * 0.5 + 0.5, 1.0);
  o.d = vec4f(viewDepth(in.wpos), 0.0, 0.0, 0.0);${o.vel ? `
  o.vel = vec4f((in.cur.xy / in.cur.w - in.prv.xy / in.prv.w) * vec2f(0.5, -0.5), 0.0, 0.0);` : ''}
  return o;
}
`;

/** Standard material fragment shader. */
const meshBody = (o) => o.pre ? preBody(o, false) : /* wgsl */ `
@vertex fn vs(v: VIn) -> VOut { var o = transformVertex(v); ${o.debug === 'wire' ? 'o.clip.z *= 1.0005; /* reversed Z: slightly nearer than the surface */' : ''} return o; }

struct Tri { albedo: vec4f, normal: vec3f, orm: vec3f, h: f32 };
fn sampleTriplanar(p: vec3f, n: vec3f, N: vec3f, scale: f32) -> Tri {
  var w = pow(abs(n), vec3f(4.0)); w /= (w.x + w.y + w.z);
  let ux = p.zy * scale; let uy = p.xz * scale; let uz = p.xy * scale;
  var t: Tri;
  t.albedo = textureSample(albedoTex, matSampler, ux, 0) * w.x + textureSample(albedoTex, matSampler, uy, 0) * w.y + textureSample(albedoTex, matSampler, uz, 0) * w.z;
  let o4 = textureSample(ormTex, matSampler, ux, 0) * w.x + textureSample(ormTex, matSampler, uy, 0) * w.y + textureSample(ormTex, matSampler, uz, 0) * w.z;
  t.orm = o4.xyz; t.h = o4.w;
  // whiteout blend of the three tangent-space normals into world space
  let s = mat.pbr.z;
  let nx = unpackN(textureSample(normalTex, matSampler, ux, 0), s);
  let ny = unpackN(textureSample(normalTex, matSampler, uy, 0), s);
  let nz = unpackN(textureSample(normalTex, matSampler, uz, 0), s);
  let ax = vec3f(nx.xy + N.zy, abs(nx.z) * N.x);
  let ay = vec3f(ny.xy + N.xz, abs(ny.z) * N.y);
  let az = vec3f(nz.xy + N.xy, abs(nz.z) * N.z);
  t.normal = normalize(ax.zyx * w.x + ay.xzy * w.y + az.xyz * w.z);
  return t;
}

@fragment fn fs(in: VOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  ${debugFirst(o)}
  fragXY = in.clip.xy;
  clipTest(in.wpos);
  var geoN = normalize(in.nrm);
  // foliage (translucent) keeps its authored volume normals on both sides; other two-sided surfaces flip
  if (!front && mat.extra.z <= 0.0) { geoN = -geoN; }
  // translucent materials: the face normal of the sheet (shade() decides the lit side by it; uniform branch per material)
  let dpx = dpdx(in.wpos); let dpy = dpdy(in.wpos);
  var sheet = vec3f(0.0);
  if (mat.extra.z > 0.0) { sheet = cross(dpx, dpy); sheet *= inverseSqrt(max(dot(sheet, sheet), 1e-20)); }
  var albedo = vec4f(1.0);
  var orm = vec3f(1.0, 1.0, 0.0);
  var hgt = 0.5;
  var N = geoN;${o.layers?.surf ? `
  // surface features (layers.js surfBase): mapping, anti-tiling, parallax, detail, baked maps, variation
  let sb = surfBase(in, geoN);
  albedo = sb.s.a; orm = sb.s.o.xyz; hgt = sb.s.o.w; N = sb.s.n;
  var inL = in; inL.wpos += sb.dp; inL.uv += sb.duv;` : `
  if (mat.emissive.w > 0.5) {
    if (mat.extra.x > 0.5) {
      var ln = normalize(in.lnrm);
      let t = sampleTriplanar(in.lpos, ln, geoN, mat.pbr.w);
      albedo = t.albedo; orm = t.orm; hgt = t.h;
      N = normalize(mix(geoN, t.normal, 0.85));
    } else {
      let uv = in.uv * mat.pbr.w;
      albedo = textureSample(albedoTex, matSampler, uv, 0);
      let o4 = textureSample(ormTex, matSampler, uv, 0);
      orm = o4.xyz; hgt = o4.w;
      let tn = unpackN(textureSample(normalTex, matSampler, uv, 0), mat.pbr.z);
      N = ${has(o, 'tangent') ? 'tbn(in.nrm * sign(dot(in.nrm, geoN)), in.tan, tn)' : 'perturb(geoN, in.wpos, uv, tn)'};
    }
  }`}${o.layers ? `
  { // layered material: the base (tinted, with its roughness and metallic) under the material's layers (layers.js)
    let lb = applyLayers(Layered(albedo.rgb * mat.color.rgb, vec4f(orm.x, orm.y * mat.pbr.x, clamp(orm.z + mat.pbr.y, 0.0, 1.0), hgt), N), ${o.layers.surf ? 'inL, in, sb.geo' : 'in, in, geoN'});
    albedo = vec4f(lb.albedo, albedo.a); orm = lb.orm.xyz; hgt = lb.orm.w; N = lb.N;
  }` : ''}
  ${debugPrep(o, 'select(in.uv * mat.pbr.w, triProj(in.lpos * mat.pbr.w, in.lnrm), mat.extra.x > 0.5)', 'mat.emissive.w')}
  ${alphaTest(o.alpha)}
  ${debugSurface(o, 'N', 'in.uv * mat.pbr.w')}
  ${debugChannels(o, o.layers ? `albedo.rgb${o.layers.vertexMask ? '' : ' * in.col.rgb'}` : 'albedo.rgb * mat.color.rgb * in.col.rgb', o.layers ? 'orm.y' : 'orm.y * mat.pbr.x', o.layers ? 'orm.z' : 'orm.z + mat.pbr.y', 'orm.x', 'hgt')}
  var s = surfaceDefaults();${o.layers ? `
  s.albedo = albedo.rgb${o.layers.vertexMask ? '' : ' * in.col.rgb'};
  s.N = N;
  s.rough = clamp(orm.y, 0.02, 1.0);
  s.metal = clamp(orm.z, 0.0, 1.0);` : `
  s.albedo = albedo.rgb * mat.color.rgb * in.col.rgb;
  s.N = N;
  s.rough = clamp(orm.y * mat.pbr.x, 0.02, 1.0);
  s.metal = clamp(orm.z + mat.pbr.y, 0.0, 1.0);`}
  s.ao = orm.x;
  s.translucency = mat.extra.z;
  s.specular = mat.shading.x; s.sheen = mat.sheen.rgb; s.sheenRough = mat.shading.y; s.transmit = mat.transmit.rgb; s.sheet = sheet;
  s.emissive = mat.emissive.rgb;${o.layers?.surf ? `
  s.selfShadow = sb.shadow;` : ''}
  if (mat.flags.x > 0.5) { s.emissive *= textureSample(emissiveTex, matSampler, in.uv * mat.pbr.w, 0).rgb; } // emissiveMap${o.ext ? `
  if (mat.shading.w > 0.5) { s.albedo = grassTint(s.albedo, in.wpos); } // ground of a grass field` : ''}${o.decals ? `
  if (mat.shading.z > 0.5 && mat.color.a <= 0.0) { s = applyDecals(s, in.wpos, geoN, dpx, dpy); } // decals on opaque surfaces` : ''}
  s = userSurface(s, in.wpos, in.uv, geoN, frame.camPos.w, ${uv2(o)});${o.alpha === 'blend' ? BLEND_WGSL(o) : `
  let col = applyFog(userColor(shade(s, in.wpos, geoN), s, in.wpos, in.uv, frame.camPos.w, ${uv2(o)}), in.wpos)${o.debug === 'cascades' ? ' * cascadeTint(in.wpos)' : o.debug === 'lights' ? ' * lightsTint(in.wpos)' : ''};
  return vec4f(col, alpha);`}
}
${o.alpha === 'prepass' ? DEPTH_PREPASS : ''}`;
// Depth prepass of alpha-tested materials (variant 'prepass'): only the cutout's coverage, no shading and no `discard`.
// With MSAA it writes the same sharp coverage that alpha-to-coverage gives (antialiased cutout edges); the color pass then
// shades the surviving samples with depth-equal. Same vertex entry point as `fs`, so depths match exactly (@invariant).
const DEPTH_PREPASS = /* wgsl */ `
struct DepthOut { @builtin(sample_mask) mask: u32 };
@fragment fn fsDepth(in: VOut) -> DepthOut {
  var a = 1.0;
  if (mat.emissive.w > 0.5) {
    if (mat.extra.x > 0.5) {
      let n = normalize(in.lnrm); var w = pow(abs(n), vec3f(4.0)); w /= (w.x + w.y + w.z);
      let p = in.lpos * mat.pbr.w;
      a = textureSample(albedoTex, matSampler, p.zy, 0).a * w.x + textureSample(albedoTex, matSampler, p.xz, 0).a * w.y + textureSample(albedoTex, matSampler, p.xy, 0).a * w.z;
    } else {
      a = textureSample(albedoTex, matSampler, in.uv * mat.pbr.w, 0).a;
    }
  }
  let cutoff = mat.color.a;
  if (in.imp > 0.0 && screenDither(in.clip.xy) < in.imp) { a = 0.0; }
  var o: DepthOut;
  if (MSAA) {
    let cov = clamp((a - cutoff) / max(fwidth(a), 1e-4) + 0.5, 0.0, 1.0); // sharp alpha-to-coverage
    o.mask = (1u << u32(cov * 4.0 + 0.5)) - 1u;
  } else {
    o.mask = select(0u, 0xffffffffu, a >= cutoff);
  }
  return o;
}
`;
/**
 * Transparent surfaces (alpha 'blend', premultiplied over): `opacity` scales the diffuse part (highlights and reflections
 * stay, like varnish on glass); `transmission` lets the background through, tinted by the surface color, attenuated by
 * Fresnel (ior) and, when this frame's scene color exists (frame.misc.z), refracted through `thickness` meters and blurred
 * by roughness. No AO or screen-space lookups on these pixels (they are not in the screen buffers).
 */
const BLEND_WGSL = (o) => /* wgsl */ `
  screenFx = 0.0;
  let gl = mat.glass;
  let tint = s.albedo;
  let Vt = normalize(frame.camPos.xyz - in.wpos);
  let NoVt = max(dot(s.N, Vt), 1e-3);
  let f0 = pow((gl.z - 1.0) / (gl.z + 1.0), 2.0);
  let fres = dot(envBRDF(vec3f(f0), s.rough, NoVt), vec3f(1.0 / 3.0));
  s.albedo = s.albedo * (1.0 - gl.y) * gl.x;
  var col = userColor(shade(s, in.wpos, geoN), s, in.wpos, in.uv, frame.camPos.w, ${uv2(o)});
  var a = gl.x * (1.0 - gl.y);
  if (gl.y > 0.0) {
    let through = tint * gl.y * (1.0 - fres);
    if (frame.misc.z > 0.5) {
      let Rr = refract(-Vt, s.N, 1.0 / max(gl.z, 1.0001));
      let pc = frame.viewProj * vec4f(in.wpos + Rr * gl.w, 1.0);
      let ruv = clamp(pc.xy / pc.w * vec2f(0.5, -0.5) + 0.5, vec2f(0.001), vec2f(0.999));
      col += textureSampleLevel(sceneColor, skySampler, ruv, s.rough * frame.misc.y).rgb * through;
      a = 1.0;
    } else {
      a = clamp(1.0 - gl.y * (1.0 - fres) * (1.0 - gl.x * (1.0 - gl.y)), 0.0, 1.0);
    }
  }
  a = max(a, 0.0);
  let fogged = applyFog(col / max(a, 1e-3), in.wpos) * a;
  return vec4f(select(applyFog(col, in.wpos), fogged, a > 1e-3), a);`;
const uv2 = (o) => has(o, 'uv2') ? 'in.uv2' : 'vec2f(0.0)';

// Debug views (renderer.debug, ?debug=...): compiled into separate shader variants only while a view is on.
// wire: the line overlay's color; overdraw: a constant added per rasterized fragment (additive pipeline).
const debugFirst = (o) => o.debug === 'wire' ? 'return vec4f(0.1, 1.4, 2.0, 1.0);' : o.debug === 'overdraw' ? 'return vec4f(0.05, 0.03, 0.012, 1.0);' : '';
// normals: world normal after normal mapping; uv: texture coordinates (fraction in red/green, 4x4 checker in blue);
// lod<n>: level of detail n (green 0, yellow 1, orange 2, red 3, magenta 4, purple 5, blue 6, cyan 7, white 8+) with simple sun shading for form.
const LOD_COLORS = ['vec3f(0.3, 0.85, 0.35)', 'vec3f(0.95, 0.85, 0.2)', 'vec3f(0.95, 0.5, 0.15)', 'vec3f(0.9, 0.2, 0.2)',
  'vec3f(0.85, 0.25, 0.75)', 'vec3f(0.5, 0.3, 0.9)', 'vec3f(0.2, 0.45, 0.95)', 'vec3f(0.2, 0.8, 0.9)', 'vec3f(0.95, 0.95, 0.95)'];
const debugSurface = (o, N, uv) => {
  if (o.debug === 'normals') return `return vec4f(${N} * 0.5 + 0.5, 1.0);`;
  if (o.debug === 'uv') return `{ let q = ${uv}; let k = select(0.15, 0.85, (i32(floor(q.x * 4.0)) + i32(floor(q.y * 4.0))) % 2 == 0); return vec4f(fract(q), k, 1.0); }`;
  if (o.debug?.startsWith('lod')) return `return vec4f(${LOD_COLORS[Math.min(8, +o.debug.slice(3) || 0)]} * (0.3 + 0.7 * max(dot(${N}, frame.sunDir.xyz), 0.0)), 1.0);`;
  return '';
};
// texture inspection views: the surface's channels as the shading gets them (after layers), and how its texture is
// mapped: mip level, texel density, tiles. Derivatives are taken before any alpha test (debugPrep), shown after it.
export const TEXTURE_VIEWS = ['albedo', 'roughness', 'metallic', 'occlusion', 'height', 'mip', 'texel', 'tiling', 'layers'];
const debugPrep = (o, uv, textured) => !TEXTURE_VIEWS.includes(o.debug) ? '' : `
  let dbgUV = ${uv};
  let dbgTex = ${textured} > 0.5;
  let dbgSize = f32(textureDimensions(albedoTex).x);
  let dbgD = max(length(dpdx(dbgUV)), length(dpdy(dbgUV)));
  let dbgM = max(length(dpdx(in.wpos)), length(dpdy(in.wpos)));
  let dbgW = fwidth(dbgUV);`;
const debugChannels = (o, albedo, rough, metal, ao, height) => {
  const g = (x) => `return vec4f(vec3f(clamp(${x}, 0.0, 1.0)), 1.0);`;
  switch (o.debug) {
    case 'albedo': return `return vec4f(dbgSrgb(${albedo}), 1.0);`;
    case 'roughness': return g(rough);
    case 'metallic': return g(metal);
    case 'occlusion': return g(ao);
    case 'height': return g(height);
    // mip level the GPU reads: blue below 0 (texels larger than pixels: blurry up close), green 0, yellow 1, orange 2, red 3, magenta 4+
    case 'mip': return `if (!dbgTex) { return vec4f(0.12, 0.12, 0.12, 1.0); }
  let lvl = log2(max(dbgD * dbgSize, 1e-6));
  return vec4f(dbgRamp(lvl, array<vec3f, 7>(vec3f(0.05, 0.1, 0.6), vec3f(0.2, 0.45, 1.0), vec3f(0.2, 0.85, 0.3), vec3f(0.95, 0.9, 0.2), vec3f(0.95, 0.5, 0.1), vec3f(0.9, 0.15, 0.1), vec3f(0.85, 0.2, 0.85)), -2.0) * (0.45 + 0.55 * dbgLum(${albedo})), 1.0);`;
    // texels per meter on the surface: dark blue 64, blue 128, cyan 256, green 512, yellow 1024, orange 2048, red 4096+
    case 'texel': return `if (!dbgTex) { return vec4f(0.12, 0.12, 0.12, 1.0); }
  let tpm = log2(max(dbgD * dbgSize / max(dbgM, 1e-6), 1.0));
  return vec4f(dbgRamp(tpm, array<vec3f, 7>(vec3f(0.05, 0.1, 0.6), vec3f(0.2, 0.45, 1.0), vec3f(0.2, 0.85, 0.9), vec3f(0.2, 0.85, 0.3), vec3f(0.95, 0.9, 0.2), vec3f(0.95, 0.5, 0.1), vec3f(0.9, 0.15, 0.1)), 6.0) * (0.45 + 0.55 * dbgLum(${albedo})), 1.0);`;
    // tiles: each repeat of the texture tinted its own color, with its borders drawn: how often a texture repeats in view
    case 'tiling': return `if (!dbgTex) { return vec4f(0.12, 0.12, 0.12, 1.0); }
  let tile = vec2i(floor(dbgUV)); let hsh = fract(sin(vec3f(f32(tile.x) * 12.9898 + f32(tile.y) * 78.233) * vec3f(43758.5, 22578.1, 19642.3)));
  let edge = 1.0 - min(min(fract(dbgUV).x, 1.0 - fract(dbgUV).x) / max(dbgW.x, 1e-6), min(fract(dbgUV).y, 1.0 - fract(dbgUV).y) / max(dbgW.y, 1e-6)) / 1.5;
  return vec4f(mix(dbgSrgb(${albedo}) * mix(vec3f(1.0), 0.45 + hsh * 0.9, 0.6), vec3f(1.0, 0.95, 0.2), clamp(edge, 0.0, 1.0)), 1.0);`;
    case 'layers': return o.layers ? `return vec4f(layersTint() * (0.5 + 0.5 * dbgLum(${albedo})), 1.0);` : `return vec4f(vec3f(0.35) * (0.5 + 0.5 * dbgLum(${albedo})), 1.0);`;
    default: return '';
  }
};
const DEBUG_CHANNEL_WGSL = /* wgsl */ `
fn dbgSrgb(c: vec3f) -> vec3f { let x = clamp(c, vec3f(0.0), vec3f(1.0)); return select(1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055, x * 12.92, x <= vec3f(0.0031308)); }
fn dbgLum(c: vec3f) -> f32 { return dot(dbgSrgb(c), vec3f(0.2126, 0.7152, 0.0722)); }
fn dbgRamp(x: f32, C: array<vec3f, 7>, start: f32) -> vec3f { let t = clamp(x - start, 0.0, 6.0); let i = min(i32(floor(t)), 5); return mix(C[i], C[i + 1], t - f32(i)); }
// the dominant triplanar projection of a point (for the views of triplanar materials)
fn triProj(p: vec3f, n: vec3f) -> vec2f { let a = abs(n); if (a.x >= a.y && a.x >= a.z) { return p.zy; } if (a.y >= a.z) { return p.xz; } return p.xy; }
`;
// lights: lit color tinted by how many local lights the pixel's cluster holds (green few, yellow, red many; blue none)
const LIGHTS_TINT = /* wgsl */ `
fn lightsTint(wpos: vec3f) -> vec3f {
  if (frame.features.z < 0.5) { return vec3f(1.0); }
  let n = f32(clusterLights[clusterOf(wpos) * (u32(frame.cluster.w) + 1u)]);
  if (n < 0.5) { return vec3f(0.45, 0.55, 1.0); }
  let t = clamp(n / 16.0, 0.0, 1.0);
  return mix(vec3f(0.4, 1.3, 0.4), mix(vec3f(1.4, 1.3, 0.3), vec3f(1.6, 0.25, 0.2), clamp(t * 2.0 - 1.0, 0.0, 1.0)), clamp(t * 2.0, 0.0, 1.0));
}
`;
// cascades: lit color tinted by the shadow cascade that covers the pixel (red, green, blue, yellow; untinted beyond)
const CASCADE_TINT = /* wgsl */ `
fn cascadeTint(wpos: vec3f) -> vec3f {
  let depth = viewDepth(wpos); let count = i32(frame.shadow.w);
  var c = 0;
  for (var i = 0; i < 4; i++) { if (i < count && depth > frame.splits[i]) { c = i + 1; } }
  if (c >= count) { return vec3f(1.0); }
  return array<vec3f, 4>(vec3f(1.0, 0.4, 0.4), vec3f(0.4, 1.0, 0.4), vec3f(0.45, 0.6, 1.0), vec3f(1.0, 1.0, 0.35))[c];
}
`;

/** Terrain: vertex color rgb are the weights of layers 1..3 (layer 0 fills the rest). */
const terrainBody = (o) => o.pre ? preBody(o, true) : /* wgsl */ `
@vertex fn vs(v: VIn) -> VOut { var o = transformVertex(v); ${o.debug === 'wire' ? 'o.clip.z *= 1.0005; /* reversed Z: slightly nearer than the surface */' : ''} return o; }

fn layerPlanar(uv: vec2f, l: i32, dx: vec2f, dy: vec2f, macroMix: f32, macroUv: vec2f) -> mat3x4f {
  // explicit gradients so layers with no weight can be skipped (saves most texture reads on a typical pixel)
  var a = textureSampleGrad(albedoTex, matSampler, uv, l, dx, dy);
  // the macro sample tiles at 1 / 0.23 of the layer, with its own world offset (macroUv), so it stays put when the origin moves
  if (macroMix > 0.0) { a = a * (1.0 - macroMix) + textureSampleGrad(albedoTex, matSampler, macroUv, l, dx * 0.23, dy * 0.23) * macroMix; }
  let n = textureSampleGrad(normalTex, matSampler, uv, l, dx, dy);
  let o = textureSampleGrad(ormTex, matSampler, uv, l, dx, dy);
  return mat3x4f(a, n, o);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  ${debugFirst(o)}
  fragXY = in.clip.xy;
  clipTest(in.wpos);
  let geoN = normalize(in.nrm);
  let w3 = clamp(in.col.rgb, vec3f(0.0), vec3f(1.0));
  let w0 = max(0.0, 1.0 - (w3.x + w3.y + w3.z));
  let wsum = w0 + w3.x + w3.y + w3.z;
  let wts = vec4f(w0, w3.x, w3.y, w3.z) / wsum;
  var albedo = vec3f(0.0); var orm = vec3f(0.0); var tn = vec3f(0.0); var hgt = 0.0;
  let xz = in.wpos.xz; // relative to the render origin: derivatives and frames stay exact; samples use world tiling
  let dx = dpdx(xz); let dy = dpdy(xz);
  // optional anti-tiling (material.antiTiling): a second, larger sample mixed in up close
  let macroMix = mat.terrain.w * (1.0 - smoothstep(30.0, 80.0, distance(frame.camPos.xyz, in.wpos)));
  var wUsed = 0.0;
  for (var l = 0; l < 4; l++) {
    let wl = wts[l];
    if (wl < 0.03) { continue; }
    let sc = mat.layers[l];
    let s = layerPlanar(worldTile(xz, sc), l, dx * sc, dy * sc, macroMix, xz * sc * 0.23 + fract(frame.origin.xz * sc * 0.23));
    albedo += s[0].rgb * wl; tn += unpackN(s[1], mat.pbr.z) * wl; orm += s[2].xyz * wl; hgt += s[2].w * wl; wUsed += wl;
  }
  albedo /= wUsed; orm /= wUsed; hgt /= wUsed;
  var N = perturb(geoN, in.wpos, xz * mat.layers[0], normalize(tn));
  ${debugPrep(o, 'xz * mat.layers[0]', '1.0')}
  ${debugSurface(o, 'N', 'xz * mat.layers[0]')}
  ${debugChannels(o, 'albedo * mat.color.rgb', 'orm.y * mat.pbr.x', '0.0', 'orm.x', 'hgt')}
  // optional large-scale brightness variation (material.variation: [darkest, brightest] multipliers)
  if (mat.terrain.x != mat.terrain.y) { albedo *= mix(mat.terrain.x, mat.terrain.y, fbmN((xz + frame.origin.xz) * mat.terrain.z, 4)); }
  var s = surfaceDefaults();
  s.albedo = albedo * mat.color.rgb;
  s.N = N;
  s.rough = clamp(orm.y * mat.pbr.x, 0.02, 1.0);
  s.metal = 0.0;
  s.ao = orm.x;
  s.translucency = 0.0;
  s.emissive = vec3f(0.0);${o.ext ? `
  s.albedo = grassTint(s.albedo, in.wpos);` : ''}${o.decals ? `
  if (mat.shading.z > 0.5) { s = applyDecals(s, in.wpos, geoN, dpdx(in.wpos), dpdy(in.wpos)); }` : ''}
  s = userSurface(s, in.wpos, in.uv, geoN, frame.camPos.w, ${uv2(o)});
  return vec4f(applyFog(userColor(shade(s, in.wpos, geoN), s, in.wpos, in.uv, frame.camPos.w, ${uv2(o)}), in.wpos)${o.debug === 'cascades' ? ' * cascadeTint(in.wpos)' : o.debug === 'lights' ? ' * lightsTint(in.wpos)' : ''}, 1.0);
}
`;

/** Shadow depth pass (wind and alpha test included so shadows match the surfaces). */
const shadowBody = (o = {}) => /* wgsl */ `
struct ShadowView { viewProj: mat4x4f, camPos: vec4f, wind: vec4f, misc: vec4f }; // misc.xyz: the render origin
@group(0) @binding(0) var<uniform> sv: ShadowView;
fn renderOrigin() -> vec3f { return sv.misc.xyz; }
@group(0) @binding(6) var<storage, read> instances: array<mat4x4f>;
${o.skin ? SKIN_WGSL : ''}
struct VIn { @location(0) pos: vec3f, @location(1) nrm: vec3f, @location(2) uv: vec2f, @location(3) col: vec4f,${o.skin ? ' @location(6) joints: vec4f, @location(7) weights: vec4f,' : ''} @builtin(instance_index) ii: u32 };
struct VOut { @builtin(position) clip: vec4f, @location(0) uv: vec2f };
@vertex fn vs(v: VIn) -> VOut {
  ${o.skin ? `var m = instances[v.ii];
  let sk = skinRows(u32(m[0].w + 0.5), v.joints, v.weights);
  m[0].w = 0.0;
  let vpos = skinPoint(sk, v.pos); let vnrm = skinDir(sk, v.nrm);` : `let m = instances[v.ii];
  let vpos = v.pos; let vnrm = v.nrm;`}
  let origin = m[3].xyz;
  var local = vpos;
  if (mat.extra.w > 0.0) { let d = distance(origin, sv.camPos.xyz); local *= 1.0 - smoothstep(mat.extra.w * 0.65, mat.extra.w, d); }
  var wp = (m * vec4f(local, 1.0)).xyz;
  if (v.col.a > 0.0 && mat.extra.y > 0.0) {
    let t = sv.camPos.w; let phase = dot(origin.xz + sv.misc.xz, vec2f(0.21, 0.17));
    let sway = sin(t * 1.1 + phase) * 0.6 + sin(t * 2.3 + phase * 1.7) * 0.3 + sv.wind.w;
    wp += vec3f(sv.wind.x, 0.0, sv.wind.y) * (0.5 + sway * 0.5) * sv.wind.z * mat.extra.y * v.col.a;
  }
  wp = userVertex(wp, vpos, vnrm, v.uv, origin, sv.camPos.w);
  var o: VOut;
  o.clip = sv.viewProj * vec4f(wp, 1.0);
  o.uv = v.uv * mat.pbr.w;
  return o;
}
@fragment fn fsAlpha(in: VOut) {
  if (textureSample(albedoTex, matSampler, in.uv, 0).a < mat.color.a) { discard; }
}
`;

/**
 * Custom material shader hooks (material.shader). All optional; each is a WGSL statement list that edits a variable:
 *   vertex:  edit `wp` (vec3f world position after wind). Also: local, nrm, uv, origin (instance position), t (time).
 *   surface: edit `s` (Surface: albedo, N, rough, metal, ao, translucency, emissive, specular, sheen, sheenRough, transmit). Also: wpos, uv, nrm, t, uv2.
 *   color:   edit `col` (vec3f lit color before fog). Also: s, wpos, uv, t, uv2. Toon steps, rim light, holograms, damage flash.
 *   functions: extra WGSL helper functions.
 * Material custom floats: mat.user[0..3] (material.params, 16 floats); extra textures userTex0..3 (material.maps), sampled
 * with matSampler. uv2 is the mesh's second uv set (zero without one). Engine data: frame.* (camera, sun, time...).
 */
export const DEFAULT_HOOKS = { vertex: '', surface: '', color: '', functions: '' };
const vertexHook = (h) => `${h.functions || ''}
fn userVertex(wp0: vec3f, local: vec3f, nrm: vec3f, uv: vec2f, origin0: vec3f, t: f32) -> vec3f {${h.vertex ? ` let O = renderOrigin(); var wp = wp0 + O; let origin = origin0 + O; ${h.vertex}
  return wp - O; }` : ' return wp0; }'}
`;
const surfaceHooks = (h) => `
fn userSurface(s0: Surface, wpos0: vec3f, uv: vec2f, nrm: vec3f, t: f32, uv2: vec2f) -> Surface { var s = s0;${h.surface ? ` let wpos = wpos0 + renderOrigin(); ${h.surface}` : ''}
  return s; }
fn userColor(col0: vec3f, s: Surface, wpos0: vec3f, uv: vec2f, t: f32, uv2: vec2f) -> vec3f { var col = col0;${h.color ? ` let wpos = wpos0 + renderOrigin(); ${h.color}` : ''}
  return col; }
`;
// opts: { clip } compiles the reflection clip plane in, { alpha } the alpha test (both off: no `discard` at all; 'prepass':
// `fs` without the test plus the `fsDepth` coverage entry point),
// { attrs } the mesh's optional vertex attributes (layouts.js VERTEX_EXTRA names).
// { debug } a debug view variant ('normals', 'uv', 'lod0'..'lod8', 'overdraw', 'wire', 'cascades').
// { meshlet } the vertex comes from the meshlet buffers (render/meshlets.js) by the index value instead of vertex buffers.
export const meshWGSL = (h = DEFAULT_HOOKS, o = {}) => {
  // layered materials (h.layers: the plan from layers.js layerPlan) add their stack; not in prepass or shadow variants
  if (h.layers && !o.pre) o = { ...o, layers: h.layers };
  const code = FRAME + (o.ext ? FRAME_EXT : '') + MATERIAL + vertexHook(h) + surfaceHooks(h) + VERTEX(o) + FRAGMENT_COMMON + clipTest(o.clip) + (o.debug === 'cascades' ? CASCADE_TINT : o.debug === 'lights' ? LIGHTS_TINT : '')
    + (TEXTURE_VIEWS.includes(o.debug) ? DEBUG_CHANNEL_WGSL : '') + (o.layers ? layersWGSL(o.layers, LAYER_BINDING, o) : '') + meshBody(o);
  return o.meshlet ? code.replace(/@vertex fn vs\(v: VIn\) -> VOut \{/, '@vertex fn vs(@builtin(vertex_index) vid: u32) -> VOut { let v = pullVertex(vid);') : code;
};
export const terrainWGSL = (h = DEFAULT_HOOKS, o = {}) => FRAME + (o.ext ? FRAME_EXT : '') + MATERIAL + vertexHook(h) + surfaceHooks(h) + VERTEX(o) + FRAGMENT_COMMON + clipTest(o.clip) + (o.debug === 'cascades' ? CASCADE_TINT : o.debug === 'lights' ? LIGHTS_TINT : '')
  + (TEXTURE_VIEWS.includes(o.debug) ? DEBUG_CHANNEL_WGSL : '') + terrainBody(o);
export const shadowWGSL = (h = DEFAULT_HOOKS, o = {}) => MATERIAL + vertexHook(h) + shadowBody(o);
export const SHADOW_WGSL = shadowWGSL();
