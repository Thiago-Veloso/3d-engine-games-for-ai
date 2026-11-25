import { FRAME } from './common.js';
import { materialWGSL, vertexInputs } from '../layouts.js';
import { meshletPullWGSL } from './meshlets.js';
import { layersWGSL } from './layers.js';
import { LAYER_BINDING } from '../layouts.js';
import { FRAME_EXT } from './decals.js';

export const MATERIAL = materialWGSL();

const has = (o, a) => (o.attrs || []).includes(a);
const objN = (o) => !!o.layers?.surf?.bake?.object;
export const SKIN_WGSL = `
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
const worldPos = (o, prev) => `${o.skin ? `var m = ${prev ? 'prevInstance(v.ii)' : 'instances[v.ii]'};
  let sk = ${prev ? 'skinRowsPrev' : 'skinRows'}(u32(m[0].w + 0.5), v.joints, v.weights);
  m[0].w = 0.0;
  let vpos = skinPoint(sk, v.pos); let vnrm = skinDir(sk, v.nrm);${has(o, 'tangent') && !prev ? ' let vtan = skinDir(sk, v.tangent.xyz);' : ''}` : `let m = ${prev ? 'prevInstance(v.ii)' : 'instances[v.ii]'};
  let vpos = v.pos; let vnrm = v.nrm;${has(o, 'tangent') && !prev ? ' let vtan = v.tangent.xyz;' : ''}`}
  let origin = m[3].xyz;
  var local = vpos;
  if (mat.extra.w > 0.0) {
    let d = distance(origin, frame.camPos.xyz);
    local *= 1.0 - smoothstep(mat.extra.w * 0.65, mat.extra.w, d);
  }
  var wp = (m * vec4f(local, 1.0)).xyz;
  wp += windOffset(wp, origin, v.col.a, ${prev ? 'frame.prev.x' : 'frame.camPos.w'});
  wp = userVertex(wp, vpos, vnrm, v.uv, origin, ${prev ? 'frame.prev.x' : 'frame.camPos.w'});`;
const PREV_WGSL = (o) => `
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
export const VERTEX = (o = {}) => `${o.skin ? SKIN_WGSL : ''}
struct VIn {
  ${o.meshlet ? vertexInputs(o.attrs).replace(/@location\(\d+\) /g, '') : vertexInputs(o.attrs)},
  ${o.meshlet ? 'ii: u32' : '@builtin(instance_index) ii: u32'},
};${o.meshlet ? meshletPullWGSL(o.attrs) : ''}
struct VOut {
  @builtin(position) ${o.alpha === 'prepass' || o.pre ? '@invariant ' : ''}clip: vec4f,
  @location(0) wpos: vec3f, @location(1) nrm: vec3f, @location(2) uv: vec2f, @location(3) col: vec4f,
  @location(4) lpos: vec3f, @location(5) lnrm: vec3f, @location(10) imp: f32,${objN(o) ? ' @location(11) @interpolate(flat) on0: vec3f, @location(12) @interpolate(flat) on1: vec3f, @location(13) @interpolate(flat) on2: vec3f,' : ''}${has(o, 'tangent') ? ' @location(6) tan: vec4f,' : ''}${has(o, 'uv2') ? ' @location(7) uv2: vec2f,' : ''}${o.vel ? ' @location(8) cur: vec4f, @location(9) prv: vec4f,' : ''}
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
  let c0 = cross(m[1].xyz, m[2].xyz);
  let nm = mat3x3f(c0, cross(m[2].xyz, m[0].xyz), cross(m[0].xyz, m[1].xyz));
  let mirror = select(1.0, -1.0, dot(m[0].xyz, c0) < 0.0);
  o.nrm = normalize(nm * vnrm) * mirror;${objN(o) ? `
  o.on0 = nm[0] * mirror; o.on1 = nm[1] * mirror; o.on2 = nm[2] * mirror;` : ''}${has(o, 'tangent') ? `
  o.tan = vec4f(normalize((m * vec4f(vtan, 0.0)).xyz), v.tangent.w * mirror);` : ''}${has(o, 'uv2') ? `
  o.uv2 = v.uv2;` : ''}
  o.uv = v.uv;
  o.col = v.col;
  let impW = m[1].w;
  o.imp = select(0.0, smoothstep(floor(impW) * (1.0 - fract(impW)), floor(impW), distance(origin, frame.camPos.xyz)), impW > 0.5);
  let sc = vec3f(length(m[0].xyz), length(m[1].xyz), length(m[2].xyz));
  o.lpos = v.pos * sc;
  o.lnrm = v.nrm / max(sc, vec3f(1e-6));
  return o;
}
`;

const FRAGMENT_COMMON = `
override MSAA: bool = true;
fn perturb(N: vec3f, p: vec3f, uv: vec2f, tn: vec3f) -> vec3f {
  let dp1 = dpdx(p); let dp2 = dpdy(p); let du1 = dpdx(uv); let du2 = dpdy(uv);
  let dp2perp = cross(dp2, N); let dp1perp = cross(N, dp1);
  let T = dp2perp * du1.x + dp1perp * du2.x;
  let B = dp2perp * du1.y + dp1perp * du2.y;
  let det = dot(dp1, dp2perp);
  let inv = select(-1.0, 1.0, det >= 0.0) * inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
  return normalize(T * inv * tn.x + B * inv * tn.y + N * tn.z);
}
fn unpackN(c: vec4f, strength: f32) -> vec3f {
  var n = c.xyz * 2.0 - 1.0;
  if (mat.flags.z > 0.5) { n.z = sqrt(max(1.0 - dot(n.xy, n.xy), 0.0)); }
  return normalize(vec3f(n.x * strength, n.y * strength * mat.flags.y, max(n.z, 0.1)));
}
fn specularAA(N: vec3f, rough: f32) -> f32 {
  let du = dpdx(N); let dv = dpdy(N);
  let a = rough * rough;
  return sqrt(sqrt(min(a * a + min(0.5 * (dot(du, du) + dot(dv, dv)), 0.18), 1.0)));
}
fn tbn(N: vec3f, tan: vec4f, tn: vec3f) -> vec3f {
  let B = cross(N, tan.xyz) * tan.w;
  return normalize(tan.xyz * tn.x + B * tn.y + N * tn.z);
}
`;
const clipTest = (on) => on ? `fn clipTest(wpos: vec3f) {
  if (dot(frame.clip.xyz, frame.clip.xyz) > 0.0 && dot(frame.clip.xyz, wpos) + frame.clip.w < 0.0) { discard; }
}
` : 'fn clipTest(wpos: vec3f) {}\n';
const alphaTest = (on) => on === 'prepass' ? `
  let alpha = 1.0;` : on ? `
  let cutoff = mat.color.a;
  var alpha = albedo.a;
  if (MSAA) {
    alpha = (alpha - cutoff) / max(fwidth(alpha), 1e-4) + 0.5;
    if (alpha <= 0.0) { discard; }
  } else if (alpha < cutoff) { discard; }
  if (in.imp > 0.0 && screenDither(in.clip.xy) < in.imp) { discard; }
  alpha = clamp(alpha, 0.0, 1.0);` : `
  let alpha = 1.0;`;

const preBody = (o, terrain) => `
@vertex fn vs(v: VIn) -> VOut { return transformVertex(v); }
struct PreOut { @location(0) g: vec4f, @location(1) d: vec4f${o.vel ? ', @location(2) vel: vec4f' : ''} };
@fragment fn fsPre(in: VOut, @builtin(front_facing) front: bool) -> PreOut {
  ${o.alpha === true && !terrain ? `if (mat.emissive.w > 0.5) {
    var a = 1.0;
    if (mat.extra.x > 0.5) {
      let n = normalize(in.lnrm); var w = pow(abs(n), vec3f(4.0)); w /= (w.x + w.y + w.z);
      let p = in.lpos * mat.pbr.w;
      a = textureSampleBias(albedoTex, matSampler, p.zy, 0, viewMipBias()).a * w.x + textureSampleBias(albedoTex, matSampler, p.xz, 0, viewMipBias()).a * w.y + textureSampleBias(albedoTex, matSampler, p.xy, 0, viewMipBias()).a * w.z;
    } else { a = textureSampleBias(albedoTex, matSampler, in.uv * mat.pbr.w, 0, viewMipBias()).a; }
    if (a < mat.color.a || (in.imp > 0.0 && screenDither(in.clip.xy) < in.imp)) { discard; }
  }` : ''}
  var n = normalize(in.nrm);
  ${terrain ? '' : 'if (!front && mat.extra.z <= 0.0) { n = -n; }'}${terrain ? '' : `
  if (mat.emissive.w > 0.5 && mat.extra.x < 0.5 && mat.pbr.x < 0.5 && mat.pbr.z > 0.0) {
    let tn = unpackN(textureSampleBias(normalTex, matSampler, in.uv * mat.pbr.w, 0, viewMipBias()), mat.pbr.z);
    n = normalize(${has(o, 'tangent') ? 'tbn(n, in.tan, tn)' : 'perturb(n, in.wpos, in.uv * mat.pbr.w, tn)'});
  }`}
  var o: PreOut;
  o.g = vec4f(n * 0.5 + 0.5, (floor((1.0 - 0.5 * ${terrain ? 'clamp(mat.pbr.x, 0.0, 1.0)' : 'clamp(mat.pbr.x * textureSampleBias(ormTex, matSampler, in.uv * mat.pbr.w, 0, viewMipBias()).y, 0.0, 1.0)'}) * 127.0 + 0.5) * 2.0${terrain ? '' : ' + select(0.0, 1.0, mat.extra.z > 0.0)'}) / 255.0);
  o.d = vec4f(viewDepth(in.wpos), 0.0, 0.0, 0.0);${o.vel ? `
  o.vel = vec4f((in.cur.xy / in.cur.w - in.prv.xy / in.prv.w) * vec2f(0.5, -0.5), 0.0, 0.0);` : ''}
  return o;
}
`;

const meshBody = (o) => o.pre ? preBody(o, false) : `
@vertex fn vs(v: VIn) -> VOut { var o = transformVertex(v); ${o.debug?.startsWith('wire') && o.debug !== 'wirefill' ? 'o.clip.z *= 1.0005;' : ''} return o; }

struct Tri { albedo: vec4f, normal: vec3f, orm: vec3f, h: f32 };
struct TriTap { a: vec4f, o: vec4f, n: vec3f };
fn triTap(uv: vec2f, dx: vec2f, dy: vec2f, s: f32) -> TriTap {
  var t: TriTap;
  t.a = textureSampleGrad(albedoTex, matSampler, uv, 0, dx, dy);
  t.o = textureSampleGrad(ormTex, matSampler, uv, 0, dx, dy);
  t.n = unpackN(textureSampleGrad(normalTex, matSampler, uv, 0, dx, dy), s);
  return t;
}
fn sampleTriplanar(p: vec3f, n: vec3f, N: vec3f, scale: f32) -> Tri {
  var w = pow(abs(n), vec3f(4.0)); w /= (w.x + w.y + w.z);
  w = select(vec3f(0.0), w, w > vec3f(0.01)); w /= (w.x + w.y + w.z);
  let ux = p.zy * scale; let uy = p.xz * scale; let uz = p.xy * scale;
  let k = scale * viewMipScale();
  let dx = dpdx(p) * k; let dy = dpdy(p) * k;
  let s = mat.pbr.z;
  var t: Tri;
  var o4 = vec4f(0.0); var nrm = vec3f(0.0); t.albedo = vec4f(0.0);
  if (w.x > 0.0) { let q = triTap(ux, dx.zy, dy.zy, s); t.albedo += q.a * w.x; o4 += q.o * w.x; nrm += vec3f(q.n.xy + N.zy, abs(q.n.z) * N.x).zyx * w.x; }
  if (w.y > 0.0) { let q = triTap(uy, dx.xz, dy.xz, s); t.albedo += q.a * w.y; o4 += q.o * w.y; nrm += vec3f(q.n.xy + N.xz, abs(q.n.z) * N.y).xzy * w.y; }
  if (w.z > 0.0) { let q = triTap(uz, dx.xy, dy.xy, s); t.albedo += q.a * w.z; o4 += q.o * w.z; nrm += vec3f(q.n.xy + N.xy, abs(q.n.z) * N.z) * w.z; }
  t.orm = o4.xyz; t.h = o4.w;
  t.normal = normalize(nrm);
  return t;
}

@fragment fn fs(in: VOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  ${debugFirst(o)}
  fragXY = in.clip.xy;
  clipTest(in.wpos);
  var geoN = normalize(in.nrm);
  if (!front && mat.extra.z <= 0.0) { geoN = -geoN; }
  let dpx = dpdx(in.wpos); let dpy = dpdy(in.wpos);
  var sheet = vec3f(0.0);
  if (mat.extra.z > 0.0) { sheet = cross(dpx, dpy); sheet *= inverseSqrt(max(dot(sheet, sheet), 1e-20)); }
  var albedo = vec4f(1.0);
  var orm = vec3f(1.0, 1.0, 0.0);
  var hgt = 0.5;
  var N = geoN;${o.layers?.surf ? `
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
      albedo = textureSampleBias(albedoTex, matSampler, uv, 0, viewMipBias());
      let o4 = textureSampleBias(ormTex, matSampler, uv, 0, viewMipBias());
      orm = o4.xyz; hgt = o4.w;
      let tn = unpackN(textureSampleBias(normalTex, matSampler, uv, 0, viewMipBias()), mat.pbr.z);
      N = ${has(o, 'tangent') ? 'tbn(in.nrm * sign(dot(in.nrm, geoN)), in.tan, tn)' : 'perturb(geoN, in.wpos, uv, tn)'};
    }
  }`}${o.layers ? `
  {
    let lb = applyLayers(Layered(albedo.rgb * mat.color.rgb, vec4f(orm.x, orm.y * mat.pbr.x, clamp(orm.z + mat.pbr.y, 0.0, 1.0), hgt), N), ${o.layers.surf ? 'inL, in, sb.geo' : 'in, in, geoN'});
    albedo = vec4f(lb.albedo, albedo.a); orm = lb.orm.xyz; hgt = lb.orm.w; N = lb.N;
  }` : ''}${o.layers?.surf ? `
  orm.x *= sb.ao;` : ''}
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
  s.rough = specularAA(s.N, s.rough);
  s.ao = orm.x;
  s.translucency = mat.extra.z;
  s.specular = mat.shading.x; s.sheen = mat.sheen.rgb; s.sheenRough = mat.shading.y; s.transmit = mat.transmit.rgb; s.sheet = sheet;
  s.emissive = mat.emissive.rgb;${o.layers?.surf ? `
  s.selfShadow = sb.shadow;` : ''}
  if (mat.flags.x > 0.5) { s.emissive *= textureSampleBias(emissiveTex, matSampler, in.uv * mat.pbr.w, 0, viewMipBias()).rgb; }${o.ext ? `
  if (mat.shading.w > 0.5) { s.albedo = grassTint(s.albedo, in.wpos); } ` : ''}${o.decals ? `
  if (mat.shading.z > 0.5 && mat.color.a <= 0.0) { s = applyDecals(s, in.wpos, geoN, dpx, dpy); } ` : ''}
  s = userSurface(s, in.wpos, in.uv, geoN, frame.camPos.w, ${uv2(o)});${o.alpha === 'blend' ? BLEND_WGSL(o) : `
  let col = applyFog(userColor(shade(s, in.wpos, geoN), s, in.wpos, in.uv, frame.camPos.w, ${uv2(o)}), in.wpos)${o.debug === 'cascades' ? ' * cascadeTint(in.wpos)' : o.debug === 'lights' ? ' * lightsTint(in.wpos)' : ''};
  return vec4f(col, alpha);`}
}
${o.alpha === 'prepass' ? DEPTH_PREPASS : ''}`;
const DEPTH_PREPASS = `
struct DepthOut { @builtin(sample_mask) mask: u32 };
@fragment fn fsDepth(in: VOut) -> DepthOut {
  var a = 1.0;
  if (mat.emissive.w > 0.5) {
    if (mat.extra.x > 0.5) {
      let n = normalize(in.lnrm); var w = pow(abs(n), vec3f(4.0)); w /= (w.x + w.y + w.z);
      let p = in.lpos * mat.pbr.w;
      a = textureSampleBias(albedoTex, matSampler, p.zy, 0, viewMipBias()).a * w.x + textureSampleBias(albedoTex, matSampler, p.xz, 0, viewMipBias()).a * w.y + textureSampleBias(albedoTex, matSampler, p.xy, 0, viewMipBias()).a * w.z;
    } else {
      a = textureSampleBias(albedoTex, matSampler, in.uv * mat.pbr.w, 0, viewMipBias()).a;
    }
  }
  let cutoff = mat.color.a;
  if (in.imp > 0.0 && screenDither(in.clip.xy) < in.imp) { a = 0.0; }
  var o: DepthOut;
  if (MSAA) {
    let cov = clamp((a - cutoff) / max(fwidth(a), 1e-4) + 0.5, 0.0, 1.0);
    o.mask = (1u << u32(cov * 4.0 + 0.5)) - 1u;
  } else {
    o.mask = select(0u, 0xffffffffu, a >= cutoff);
  }
  return o;
}
`;
const BLEND_WGSL = (o) => `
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
    let rg = rtSurfFx(vec2i(fragXY), 0);
    let dcam = distance(frame.camPos.xyz, in.wpos);
    if (rg.a > 0.0 && abs(rg.a - dcam) < 0.03 + dcam * 0.01) {
      col += rg.rgb * gl.y * (1.0 - fres);
      a = 1.0;
    } else if (frame.misc.z > 0.5) {
      let Rr = refract(-Vt, s.N, 1.0 / max(gl.z, 1.0001));
      let pc = frame.viewProj * vec4f(in.wpos + Rr * gl.w, 1.0);
      let ruv = clamp(pc.xy / pc.w * vec2f(0.5, -0.5) + 0.5, vec2f(0.001), vec2f(0.999));
      col += unexposed(textureSampleLevel(sceneColor, skySampler, ruv, s.rough * frame.misc.y).rgb) * through;
      a = 1.0;
    } else {
      a = clamp(1.0 - gl.y * (1.0 - fres) * (1.0 - gl.x * (1.0 - gl.y)), 0.0, 1.0);
    }
  }
  a = max(a, 0.0);
  let fogged = applyFog(col / max(a, 1e-3), in.wpos) * a;
  return vec4f(select(applyFog(col, in.wpos), fogged, a > 1e-3), a);`;
const uv2 = (o) => has(o, 'uv2') ? 'in.uv2' : 'vec2f(0.0)';

const debugFirst = (o) => o.debug === 'wire' ? 'return vec4f(0.45, 1.0, 1.4, 0.6);' : o.debug?.startsWith('wirelod') ? `return vec4f(${LOD_COLORS[Math.min(8, +o.debug.slice(7) || 0)]} * 1.5, 0.6);` : o.debug === 'wireframe' ? 'return vec4f(0.1, 1.4, 2.0, 1.0);' : o.debug === 'wirefill' ? 'return vec4f(0.012, 0.014, 0.018, 1.0);' : o.debug === 'overdraw' ? 'return vec4f(0.05, 0.03, 0.012, 1.0);' : '';
const LOD_COLORS = ['vec3f(0.3, 0.85, 0.35)', 'vec3f(0.95, 0.85, 0.2)', 'vec3f(0.95, 0.5, 0.15)', 'vec3f(0.9, 0.2, 0.2)',
  'vec3f(0.85, 0.25, 0.75)', 'vec3f(0.5, 0.3, 0.9)', 'vec3f(0.2, 0.45, 0.95)', 'vec3f(0.2, 0.8, 0.9)', 'vec3f(0.95, 0.95, 0.95)'];
const debugSurface = (o, N, uv) => {
  if (o.debug === 'normals') return `return vec4f(${N} * 0.5 + 0.5, 1.0);`;
  if (o.debug === 'uv') return `{ let q = ${uv}; let k = select(0.15, 0.85, (i32(floor(q.x * 4.0)) + i32(floor(q.y * 4.0))) % 2 == 0); return vec4f(fract(q), k, 1.0); }`;
  if (o.debug?.startsWith('lod')) return `return vec4f(${LOD_COLORS[Math.min(8, +o.debug.slice(3) || 0)]} * (0.3 + 0.7 * max(dot(${N}, frame.sunDir.xyz), 0.0)), 1.0);`;
  return '';
};
export const TEXTURE_VIEWS = ['albedo', 'roughness', 'metallic', 'occlusion', 'height', 'mip', 'texel', 'tiling', 'layers'];
const debugPrep = (o, uv, textured) => !TEXTURE_VIEWS.includes(o.debug) ? '' : `
  let dbgUV = ${uv};
  let dbgTex = ${textured} > 0.5;
  let dbgSize = f32(textureDimensions(albedoTex).x);
  let dbgD = max(length(dpdx(dbgUV)), length(dpdy(dbgUV))) * viewMipScale();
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
    case 'mip': return `if (!dbgTex) { return vec4f(0.12, 0.12, 0.12, 1.0); }
  let lvl = log2(max(dbgD * dbgSize, 1e-6));
  return vec4f(dbgRamp(lvl, array<vec3f, 7>(vec3f(0.05, 0.1, 0.6), vec3f(0.2, 0.45, 1.0), vec3f(0.2, 0.85, 0.3), vec3f(0.95, 0.9, 0.2), vec3f(0.95, 0.5, 0.1), vec3f(0.9, 0.15, 0.1), vec3f(0.85, 0.2, 0.85)), -2.0) * (0.45 + 0.55 * dbgLum(${albedo})), 1.0);`;
    case 'texel': return `if (!dbgTex) { return vec4f(0.12, 0.12, 0.12, 1.0); }
  let tpm = log2(max(dbgD * dbgSize / max(dbgM, 1e-6), 1.0));
  return vec4f(dbgRamp(tpm, array<vec3f, 7>(vec3f(0.05, 0.1, 0.6), vec3f(0.2, 0.45, 1.0), vec3f(0.2, 0.85, 0.9), vec3f(0.2, 0.85, 0.3), vec3f(0.95, 0.9, 0.2), vec3f(0.95, 0.5, 0.1), vec3f(0.9, 0.15, 0.1)), 6.0) * (0.45 + 0.55 * dbgLum(${albedo})), 1.0);`;
    case 'tiling': return `if (!dbgTex) { return vec4f(0.12, 0.12, 0.12, 1.0); }
  let tile = vec2i(floor(dbgUV)); let hsh = fract(sin(vec3f(f32(tile.x) * 12.9898 + f32(tile.y) * 78.233) * vec3f(43758.5, 22578.1, 19642.3)));
  let edge = 1.0 - min(min(fract(dbgUV).x, 1.0 - fract(dbgUV).x) / max(dbgW.x, 1e-6), min(fract(dbgUV).y, 1.0 - fract(dbgUV).y) / max(dbgW.y, 1e-6)) / 1.5;
  return vec4f(mix(dbgSrgb(${albedo}) * mix(vec3f(1.0), 0.45 + hsh * 0.9, 0.6), vec3f(1.0, 0.95, 0.2), clamp(edge, 0.0, 1.0)), 1.0);`;
    case 'layers': return o.layers ? `return vec4f(layersTint() * (0.5 + 0.5 * dbgLum(${albedo})), 1.0);` : `return vec4f(vec3f(0.35) * (0.5 + 0.5 * dbgLum(${albedo})), 1.0);`;
    default: return '';
  }
};
const DEBUG_CHANNEL_WGSL = `
fn dbgSrgb(c: vec3f) -> vec3f { let x = clamp(c, vec3f(0.0), vec3f(1.0)); return select(1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055, x * 12.92, x <= vec3f(0.0031308)); }
fn dbgLum(c: vec3f) -> f32 { return dot(dbgSrgb(c), vec3f(0.2126, 0.7152, 0.0722)); }
fn dbgRamp(x: f32, C: array<vec3f, 7>, start: f32) -> vec3f { let t = clamp(x - start, 0.0, 6.0); let i = min(i32(floor(t)), 5); return mix(C[i], C[i + 1], t - f32(i)); }
fn triProj(p: vec3f, n: vec3f) -> vec2f { let a = abs(n); if (a.x >= a.y && a.x >= a.z) { return p.zy; } if (a.y >= a.z) { return p.xz; } return p.xy; }
`;
const LIGHTS_TINT = `
fn lightsTint(wpos: vec3f) -> vec3f {
  if (frame.features.z < 0.5) { return vec3f(1.0); }
  let n = f32(clusterLights[clusterOf(wpos) * (u32(frame.cluster.w) + 1u)]);
  if (n < 0.5) { return vec3f(0.45, 0.55, 1.0); }
  let t = clamp(n / 16.0, 0.0, 1.0);
  return mix(vec3f(0.4, 1.3, 0.4), mix(vec3f(1.4, 1.3, 0.3), vec3f(1.6, 0.25, 0.2), clamp(t * 2.0 - 1.0, 0.0, 1.0)), clamp(t * 2.0, 0.0, 1.0));
}
`;
const CASCADE_TINT = `
fn cascadeTint(wpos: vec3f) -> vec3f {
  let depth = viewDepth(wpos); let count = i32(frame.shadow.w);
  var c = 0;
  for (var i = 0; i < 4; i++) { if (i < count && depth > frame.splits[i]) { c = i + 1; } }
  if (c >= count) { return vec3f(1.0); }
  return array<vec3f, 4>(vec3f(1.0, 0.4, 0.4), vec3f(0.4, 1.0, 0.4), vec3f(0.45, 0.6, 1.0), vec3f(1.0, 1.0, 0.35))[c];
}
`;

const terrainBody = (o) => o.pre ? preBody(o, true) : `
@vertex fn vs(v: VIn) -> VOut { var o = transformVertex(v); ${o.debug?.startsWith('wire') && o.debug !== 'wirefill' ? 'o.clip.z *= 1.0005;' : ''} return o; }

struct TerrainTap { a: vec4f, n: vec3f, o: vec4f };
fn layerPlanar(uv: vec2f, l: i32, dx0: vec2f, dy0: vec2f, macroMix: f32, macroUv: vec2f, detail: f32) -> TerrainTap {
  let dx = dx0 * viewMipScale(); let dy = dy0 * viewMipScale();
  var t: TerrainTap;
  t.a = textureSampleGrad(albedoTex, matSampler, uv, l, dx, dy);
  if (macroMix > 0.0) { t.a = t.a * (1.0 - macroMix) + textureSampleGrad(albedoTex, matSampler, macroUv, l, dx * 0.23, dy * 0.23) * macroMix; }
  t.n = vec3f(0.0, 0.0, 1.0);
  if (detail > 0.0) { t.n = mix(t.n, unpackN(textureSampleGrad(normalTex, matSampler, uv, l, dx, dy), mat.pbr.z), detail); }
  t.o = textureSampleGrad(ormTex, matSampler, uv, l, dx, dy);
  return t;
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
  let xz = in.wpos.xz;
  let dx = dpdx(xz); let dy = dpdy(xz);
  let macroMix = mat.terrain.w * (1.0 - smoothstep(30.0, 80.0, distance(frame.camPos.xyz, in.wpos)));
  var wUsed = 0.0;
  let foot = max(length(dx), length(dy)) * viewMipScale();
  for (var l = 0; l < 4; l++) {
    let wl = wts[l];
    if (wl < 0.03) { continue; }
    let sc = mat.layers[l];
    let small = wl < 0.08;
    let detail = select(1.0 - smoothstep(0.0625, 0.125, foot * sc), 0.0, small);
    let s = layerPlanar(worldTile(xz, sc), l, dx * sc, dy * sc, select(macroMix, 0.0, small), xz * sc * 0.23 + fract(frame.origin.xz * sc * 0.23), detail);
    albedo += s.a.rgb * wl; tn += s.n * wl; orm += s.o.xyz * wl; hgt += s.o.w * wl; wUsed += wl;
  }
  albedo /= wUsed; orm /= wUsed; hgt /= wUsed;
  var N = perturb(geoN, in.wpos, xz * mat.layers[0], normalize(tn));
  ${debugPrep(o, 'xz * mat.layers[0]', '1.0')}
  ${debugSurface(o, 'N', 'xz * mat.layers[0]')}
  ${debugChannels(o, 'albedo * mat.color.rgb', 'orm.y * mat.pbr.x', '0.0', 'orm.x', 'hgt')}
  if (mat.terrain.x != mat.terrain.y) { albedo *= mix(mat.terrain.x, mat.terrain.y, fbmN((xz + frame.origin.xz) * mat.terrain.z, 4)); }
  var s = surfaceDefaults();
  s.albedo = albedo * mat.color.rgb;
  s.N = N;
  s.rough = specularAA(N, clamp(orm.y * mat.pbr.x, 0.02, 1.0));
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

const shadowBody = (o = {}) => `
struct ShadowView { viewProj: mat4x4f, camPos: vec4f, wind: vec4f, misc: vec4f };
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

export const DEFAULT_HOOKS = { vertex: '', surface: '', color: '', functions: '' };
export const vertexHook = (h) => `${h.functions || ''}
fn userVertex(wp0: vec3f, local: vec3f, nrm: vec3f, uv: vec2f, origin0: vec3f, t: f32) -> vec3f {${h.vertex ? ` let O = renderOrigin(); var wp = wp0 + O; let origin = origin0 + O; ${h.vertex}
  return wp - O; }` : ' return wp0; }'}
`;
const surfaceHooks = (h) => `
fn userSurface(s0: Surface, wpos0: vec3f, uv: vec2f, nrm: vec3f, t: f32, uv2: vec2f) -> Surface { var s = s0;${h.surface ? ` let wpos = wpos0 + renderOrigin(); ${h.surface}` : ''}
  return s; }
fn userColor(col0: vec3f, s: Surface, wpos0: vec3f, uv: vec2f, t: f32, uv2: vec2f) -> vec3f { var col = col0;${h.color ? ` let wpos = wpos0 + renderOrigin(); ${h.color}` : ''}
  return col; }
`;
export const meshWGSL = (h = DEFAULT_HOOKS, o = {}) => {
  if (h.layers && !o.pre) o = { ...o, layers: h.layers };
  const code = FRAME + (o.ext ? FRAME_EXT : '') + MATERIAL + vertexHook(h) + surfaceHooks(h) + VERTEX(o) + FRAGMENT_COMMON + clipTest(o.clip) + (o.debug === 'cascades' ? CASCADE_TINT : o.debug === 'lights' ? LIGHTS_TINT : '')
    + (TEXTURE_VIEWS.includes(o.debug) ? DEBUG_CHANNEL_WGSL : '') + (o.layers ? layersWGSL(o.layers, LAYER_BINDING, o) : '') + meshBody(o);
  return o.meshlet ? code.replace(/@vertex fn vs\(v: VIn\) -> VOut \{/, '@vertex fn vs(@builtin(vertex_index) vid: u32) -> VOut { let v = pullVertex(vid);') : code;
};
export const terrainWGSL = (h = DEFAULT_HOOKS, o = {}) => FRAME + (o.ext ? FRAME_EXT : '') + MATERIAL + vertexHook(h) + surfaceHooks(h) + VERTEX(o) + FRAGMENT_COMMON + clipTest(o.clip) + (o.debug === 'cascades' ? CASCADE_TINT : o.debug === 'lights' ? LIGHTS_TINT : '')
  + (TEXTURE_VIEWS.includes(o.debug) ? DEBUG_CHANNEL_WGSL : '') + terrainBody(o);
export const shadowWGSL = (h = DEFAULT_HOOKS, o = {}) => MATERIAL + vertexHook(h) + shadowBody(o);
export const SHADOW_WGSL = shadowWGSL();
