// Mesh shaders: standard PBR material and the terrain variant (4 blended layers). The vertex input follows the mesh's
// optional attributes (layouts.js): with tangents, normal maps use them; uv2 reaches the surface and color hooks.
import { FRAME } from './common.js';
import { materialWGSL, vertexInputs } from '../layouts.js';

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
export const VERTEX = (o = {}) => /* wgsl */ `${o.skin ? SKIN_WGSL : ''}
struct VIn {
  ${vertexInputs(o.attrs)},
  @builtin(instance_index) ii: u32,
};
struct VOut {
  @builtin(position) ${o.alpha === 'prepass' ? '@invariant ' : ''}clip: vec4f,
  @location(0) wpos: vec3f, @location(1) nrm: vec3f, @location(2) uv: vec2f, @location(3) col: vec4f,
  @location(4) lpos: vec3f, @location(5) lnrm: vec3f,${has(o, 'tangent') ? ' @location(6) tan: vec4f,' : ''}${has(o, 'uv2') ? ' @location(7) uv2: vec2f,' : ''}
};
fn windOffset(wp: vec3f, origin: vec3f, weight: f32) -> vec3f {
  if (weight <= 0.0 || mat.extra.y <= 0.0) { return vec3f(0.0); }
  let t = frame.camPos.w;
  let dir = vec3f(frame.wind.x, 0.0, frame.wind.y);
  let phase = dot(origin.xz, vec2f(0.21, 0.17));
  let sway = sin(t * 1.1 + phase) * 0.6 + sin(t * 2.3 + phase * 1.7) * 0.3 + frame.wind.w;
  let flutter = sin(t * 7.0 + dot(wp, vec3f(2.1, 1.7, 2.9))) * 0.12;
  let s = frame.wind.z * mat.extra.y * weight;
  return (dir * (0.5 + sway * 0.5) + vec3f(flutter, flutter * 0.4, flutter * 0.7)) * s;
}
fn transformVertex(v: VIn) -> VOut {
  ${o.skin ? `var m = instances[v.ii];
  let sk = skinRows(u32(m[0].w + 0.5), v.joints, v.weights);
  m[0].w = 0.0;
  let vpos = skinPoint(sk, v.pos); let vnrm = skinDir(sk, v.nrm);${has(o, 'tangent') ? ' let vtan = skinDir(sk, v.tangent.xyz);' : ''}` : `let m = instances[v.ii];
  let vpos = v.pos; let vnrm = v.nrm;${has(o, 'tangent') ? ' let vtan = v.tangent.xyz;' : ''}`}
  let origin = m[3].xyz;
  var local = vpos;
  if (mat.extra.w > 0.0) { // shrink with distance so far instances fade out smoothly
    let d = distance(origin, frame.camPos.xyz);
    local *= 1.0 - smoothstep(mat.extra.w * 0.65, mat.extra.w, d);
  }
  var wp = (m * vec4f(local, 1.0)).xyz;
  wp += windOffset(wp, origin, v.col.a);
  wp = userVertex(wp, vpos, vnrm, v.uv, origin, frame.camPos.w);
  var o: VOut;
  o.wpos = wp;
  o.clip = frame.viewProj * vec4f(wp, 1.0);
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
  alpha = clamp(alpha, 0.0, 1.0);` : `
  let alpha = 1.0;`;

/** Standard material fragment shader. */
const meshBody = (o) => /* wgsl */ `
@vertex fn vs(v: VIn) -> VOut { var o = transformVertex(v); ${o.debug === 'wire' ? 'o.clip.z *= 1.0005; /* reversed Z: slightly nearer than the surface */' : ''} return o; }

struct Tri { albedo: vec4f, normal: vec3f, orm: vec3f };
fn sampleTriplanar(p: vec3f, n: vec3f, N: vec3f, scale: f32) -> Tri {
  var w = pow(abs(n), vec3f(4.0)); w /= (w.x + w.y + w.z);
  let ux = p.zy * scale; let uy = p.xz * scale; let uz = p.xy * scale;
  var t: Tri;
  t.albedo = textureSample(albedoTex, matSampler, ux, 0) * w.x + textureSample(albedoTex, matSampler, uy, 0) * w.y + textureSample(albedoTex, matSampler, uz, 0) * w.z;
  t.orm = (textureSample(ormTex, matSampler, ux, 0) * w.x + textureSample(ormTex, matSampler, uy, 0) * w.y + textureSample(ormTex, matSampler, uz, 0) * w.z).xyz;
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
  clipTest(in.wpos);
  var geoN = normalize(in.nrm);
  // foliage (translucent) keeps its authored volume normals on both sides; other two-sided surfaces flip
  if (!front && mat.extra.z <= 0.0) { geoN = -geoN; }
  var albedo = vec4f(1.0);
  var orm = vec3f(1.0, 1.0, 0.0);
  var N = geoN;
  if (mat.emissive.w > 0.5) {
    if (mat.extra.x > 0.5) {
      var ln = normalize(in.lnrm);
      let t = sampleTriplanar(in.lpos, ln, geoN, mat.pbr.w);
      albedo = t.albedo; orm = t.orm;
      N = normalize(mix(geoN, t.normal, 0.85));
    } else {
      let uv = in.uv * mat.pbr.w;
      albedo = textureSample(albedoTex, matSampler, uv, 0);
      orm = textureSample(ormTex, matSampler, uv, 0).xyz;
      let tn = unpackN(textureSample(normalTex, matSampler, uv, 0), mat.pbr.z);
      N = ${has(o, 'tangent') ? 'tbn(in.nrm * sign(dot(in.nrm, geoN)), in.tan, tn)' : 'perturb(geoN, in.wpos, uv, tn)'};
    }
  }
  ${alphaTest(o.alpha)}
  ${debugSurface(o, 'N', 'in.uv * mat.pbr.w')}
  var s: Surface;
  s.albedo = albedo.rgb * mat.color.rgb * in.col.rgb;
  s.N = N;
  s.rough = clamp(orm.y * mat.pbr.x, 0.02, 1.0);
  s.metal = clamp(orm.z + mat.pbr.y, 0.0, 1.0);
  s.ao = orm.x;
  s.translucency = mat.extra.z;
  s.emissive = mat.emissive.rgb;
  if (mat.flags.x > 0.5) { s.emissive *= textureSample(emissiveTex, matSampler, in.uv * mat.pbr.w, 0).rgb; } // emissiveMap
  s = userSurface(s, in.wpos, in.uv, geoN, frame.camPos.w, ${uv2(o)});
  let col = applyFog(userColor(shade(s, in.wpos, geoN), s, in.wpos, in.uv, frame.camPos.w, ${uv2(o)}), in.wpos)${o.debug === 'cascades' ? ' * cascadeTint(in.wpos)' : ''};
  return vec4f(col, alpha);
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
const uv2 = (o) => has(o, 'uv2') ? 'in.uv2' : 'vec2f(0.0)';

// Debug views (renderer.debug, ?debug=...): compiled into separate shader variants only while a view is on.
// wire: the line overlay's color; overdraw: a constant added per rasterized fragment (additive pipeline).
const debugFirst = (o) => o.debug === 'wire' ? 'return vec4f(0.1, 1.4, 2.0, 1.0);' : o.debug === 'overdraw' ? 'return vec4f(0.05, 0.03, 0.012, 1.0);' : '';
// normals: world normal after normal mapping; uv: texture coordinates (fraction in red/green, 4x4 checker in blue);
// lod<n>: level of detail n (green 0, yellow 1, orange 2, red 3) with simple sun shading for form.
const LOD_COLORS = ['vec3f(0.3, 0.85, 0.35)', 'vec3f(0.95, 0.85, 0.2)', 'vec3f(0.95, 0.5, 0.15)', 'vec3f(0.9, 0.2, 0.2)'];
const debugSurface = (o, N, uv) => {
  if (o.debug === 'normals') return `return vec4f(${N} * 0.5 + 0.5, 1.0);`;
  if (o.debug === 'uv') return `{ let q = ${uv}; let k = select(0.15, 0.85, (i32(floor(q.x * 4.0)) + i32(floor(q.y * 4.0))) % 2 == 0); return vec4f(fract(q), k, 1.0); }`;
  if (o.debug?.startsWith('lod')) return `return vec4f(${LOD_COLORS[Math.min(3, +o.debug.slice(3) || 0)]} * (0.3 + 0.7 * max(dot(${N}, frame.sunDir.xyz), 0.0)), 1.0);`;
  return '';
};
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
const terrainBody = (o) => /* wgsl */ `
@vertex fn vs(v: VIn) -> VOut { var o = transformVertex(v); ${o.debug === 'wire' ? 'o.clip.z *= 1.0005; /* reversed Z: slightly nearer than the surface */' : ''} return o; }

fn layerPlanar(uv: vec2f, l: i32, dx: vec2f, dy: vec2f, macroMix: f32) -> mat3x4f {
  // explicit gradients so layers with no weight can be skipped (saves most texture reads on a typical pixel)
  var a = textureSampleGrad(albedoTex, matSampler, uv, l, dx, dy);
  if (macroMix > 0.0) { a = a * (1.0 - macroMix) + textureSampleGrad(albedoTex, matSampler, uv * 0.23, l, dx * 0.23, dy * 0.23) * macroMix; }
  let n = textureSampleGrad(normalTex, matSampler, uv, l, dx, dy);
  let o = textureSampleGrad(ormTex, matSampler, uv, l, dx, dy);
  return mat3x4f(a, n, o);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  ${debugFirst(o)}
  clipTest(in.wpos);
  let geoN = normalize(in.nrm);
  let w3 = clamp(in.col.rgb, vec3f(0.0), vec3f(1.0));
  let w0 = max(0.0, 1.0 - (w3.x + w3.y + w3.z));
  let wsum = w0 + w3.x + w3.y + w3.z;
  let wts = vec4f(w0, w3.x, w3.y, w3.z) / wsum;
  var albedo = vec3f(0.0); var orm = vec3f(0.0); var tn = vec3f(0.0);
  let xz = in.wpos.xz;
  let dx = dpdx(xz); let dy = dpdy(xz);
  // optional anti-tiling (material.antiTiling): a second, larger sample mixed in up close
  let macroMix = mat.terrain.w * (1.0 - smoothstep(30.0, 80.0, distance(frame.camPos.xyz, in.wpos)));
  var wUsed = 0.0;
  for (var l = 0; l < 4; l++) {
    let wl = wts[l];
    if (wl < 0.03) { continue; }
    let sc = mat.layers[l];
    let s = layerPlanar(xz * sc, l, dx * sc, dy * sc, macroMix);
    albedo += s[0].rgb * wl; tn += unpackN(s[1], mat.pbr.z) * wl; orm += s[2].xyz * wl; wUsed += wl;
  }
  albedo /= wUsed; orm /= wUsed;
  var N = perturb(geoN, in.wpos, xz * mat.layers[0], normalize(tn));
  ${debugSurface(o, 'N', 'xz * mat.layers[0]')}
  // optional large-scale brightness variation (material.variation: [darkest, brightest] multipliers)
  if (mat.terrain.x != mat.terrain.y) { albedo *= mix(mat.terrain.x, mat.terrain.y, fbmN(xz * mat.terrain.z, 4)); }
  var s: Surface;
  s.albedo = albedo * mat.color.rgb;
  s.N = N;
  s.rough = clamp(orm.y * mat.pbr.x, 0.02, 1.0);
  s.metal = 0.0;
  s.ao = orm.x;
  s.translucency = 0.0;
  s.emissive = vec3f(0.0);
  s = userSurface(s, in.wpos, in.uv, geoN, frame.camPos.w, ${uv2(o)});
  return vec4f(applyFog(userColor(shade(s, in.wpos, geoN), s, in.wpos, in.uv, frame.camPos.w, ${uv2(o)}), in.wpos)${o.debug === 'cascades' ? ' * cascadeTint(in.wpos)' : ''}, 1.0);
}
`;

/** Shadow depth pass (wind and alpha test included so shadows match the surfaces). */
const shadowBody = (o = {}) => /* wgsl */ `
struct ShadowView { viewProj: mat4x4f, camPos: vec4f, wind: vec4f, misc: vec4f };
@group(0) @binding(0) var<uniform> sv: ShadowView;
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
    let t = sv.camPos.w; let phase = dot(origin.xz, vec2f(0.21, 0.17));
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
 *   surface: edit `s` (Surface: albedo, N, rough, metal, ao, translucency, emissive). Also: wpos, uv, nrm, t, uv2.
 *   color:   edit `col` (vec3f lit color before fog). Also: s, wpos, uv, t, uv2. Toon steps, rim light, holograms, damage flash.
 *   functions: extra WGSL helper functions.
 * Material custom floats: mat.user[0..3] (material.params, 16 floats); extra textures userTex0..3 (material.maps), sampled
 * with matSampler. uv2 is the mesh's second uv set (zero without one). Engine data: frame.* (camera, sun, time...).
 */
export const DEFAULT_HOOKS = { vertex: '', surface: '', color: '', functions: '' };
const vertexHook = (h) => `${h.functions || ''}
fn userVertex(wp0: vec3f, local: vec3f, nrm: vec3f, uv: vec2f, origin: vec3f, t: f32) -> vec3f { var wp = wp0; ${h.vertex || ''}
  return wp; }
`;
const surfaceHooks = (h) => `
fn userSurface(s0: Surface, wpos: vec3f, uv: vec2f, nrm: vec3f, t: f32, uv2: vec2f) -> Surface { var s = s0; ${h.surface || ''}
  return s; }
fn userColor(col0: vec3f, s: Surface, wpos: vec3f, uv: vec2f, t: f32, uv2: vec2f) -> vec3f { var col = col0; ${h.color || ''}
  return col; }
`;
// opts: { clip } compiles the reflection clip plane in, { alpha } the alpha test (both off: no `discard` at all; 'prepass':
// `fs` without the test plus the `fsDepth` coverage entry point),
// { attrs } the mesh's optional vertex attributes (layouts.js VERTEX_EXTRA names).
// { debug } a debug view variant ('normals', 'uv', 'lod0'..'lod3', 'overdraw', 'wire', 'cascades').
export const meshWGSL = (h = DEFAULT_HOOKS, o = {}) => FRAME + MATERIAL + vertexHook(h) + surfaceHooks(h) + VERTEX(o) + FRAGMENT_COMMON + clipTest(o.clip) + (o.debug === 'cascades' ? CASCADE_TINT : '') + meshBody(o);
export const terrainWGSL = (h = DEFAULT_HOOKS, o = {}) => FRAME + MATERIAL + vertexHook(h) + surfaceHooks(h) + VERTEX(o) + FRAGMENT_COMMON + clipTest(o.clip) + (o.debug === 'cascades' ? CASCADE_TINT : '') + terrainBody(o);
export const shadowWGSL = (h = DEFAULT_HOOKS, o = {}) => MATERIAL + vertexHook(h) + shadowBody(o);
export const SHADOW_WGSL = shadowWGSL();
