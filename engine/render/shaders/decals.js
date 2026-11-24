// Frame extension (bindings 20-26 of the frame bind group, when the device has room for them: resources.js frameExt):
// the grass tint map of the far field (render/grass.js) and projected decals (render/decals.js), clustered like the local
// lights so each pixel visits only the decals whose boxes reach its froxel. Decals change the surface before lighting
// (albedo, normal, roughness, metallic, occlusion), so they are lit, shadowed and fogged like the surface they lie on.
// Never use backticks in the WGSL below.

export const DECAL_FLOATS = 28; // 7 vec4 per decal
export const FRAME_EXT = /* wgsl */ `
struct Decal { r0: vec4f, r1: vec4f, r2: vec4f, tint: vec4f, amt: vec4f, info: vec4f, sphere: vec4f };
@group(0) @binding(20) var grassTintTex: texture_2d<f32>;
@group(0) @binding(21) var<storage, read> decals: array<Decal>;
@group(0) @binding(22) var<storage, read> decalLists: array<u32>;
@group(0) @binding(23) var decalAlbedo: texture_2d_array<f32>;
@group(0) @binding(24) var decalNormal: texture_2d_array<f32>;
@group(0) @binding(25) var decalOrm: texture_2d_array<f32>;
@group(0) @binding(26) var decalSampler: sampler;

/**
 * The far grass field on the ground (terrain and ground materials): beyond the blades the ground takes the blades' color
 * by coverage; under them it is shaded (the thatch between their roots).
 */
fn grassTint(albedo: vec3f, wpos: vec3f) -> vec3f {
  if (frame.grassTint2.z < 0.5) { return albedo; }
  let uv = (wpos.xz - frame.grassTint.xy) / frame.grassTint.z;
  if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0))) { return albedo; }
  let t = textureSampleLevel(grassTintTex, decalSampler, uv, 0.0);
  let edge = smoothstep(0.0, 0.1, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
  let far = smoothstep(frame.grassTint2.x, frame.grassTint2.y, distance(wpos.xz, frame.camPos.xz));
  let w = t.a * frame.grassTint.w * edge;
  return mix(albedo * mix(1.0, frame.grassTint2.w, w * (1.0 - far)), t.rgb, w * far);
}

/**
 * Projected decals over a surface (main view only): each decal is a box; inside it the surface takes the decal's
 * texture by the box's top-down projection, faded where the surface turns away from the projection and near the box's
 * top and bottom. dpx, dpy: screen derivatives of the position (taken in uniform control flow by the caller).
 */
fn applyDecals(s0: Surface, wpos: vec3f, geoN: vec3f, dpx: vec3f, dpy: vec3f) -> Surface {
  var s = s0;
  if (frame.decal.z < 0.5) { return s; }
  let base = clusterOf(wpos) * (u32(frame.decal.y) + 1u);
  let n = decalLists[base];
  for (var k = 0u; k < n; k++) {
    let d = decals[decalLists[base + 1u + k]];
    let lp = vec3f(dot(d.r0.xyz, wpos) + d.r0.w, dot(d.r1.xyz, wpos) + d.r1.w, dot(d.r2.xyz, wpos) + d.r2.w);
    if (any(abs(lp) > vec3f(0.5))) { continue; }
    let up = normalize(d.r1.xyz);
    let facing = dot(geoN, up);
    let fade = smoothstep(d.info.y, d.info.y + 0.2, facing) * (1.0 - smoothstep(0.5 - d.info.z * 0.5, 0.5, abs(lp.y)));
    let uv = vec2f(lp.x + 0.5, 0.5 - lp.z);
    let gx = vec2f(dot(d.r0.xyz, dpx), -dot(d.r2.xyz, dpx)); let gy = vec2f(dot(d.r0.xyz, dpy), -dot(d.r2.xyz, dpy));
    let layer = i32(d.info.x + 0.5);
    let a = textureSampleGrad(decalAlbedo, decalSampler, uv, layer, gx, gy);
    let alpha = a.a * d.tint.a * fade;
    if (alpha < 0.003) { continue; }
    s.albedo = mix(s.albedo, a.rgb * d.tint.rgb, alpha * d.amt.x);
    if (d.amt.y > 0.0) {
      let tn = textureSampleGrad(decalNormal, decalSampler, uv, layer, gx, gy).xyz * 2.0 - 1.0;
      // the decal's u and v axes laid on the surface (v points to the box's -z, like the texture's rows)
      let T = normalize(d.r0.xyz - s.N * dot(d.r0.xyz, s.N));
      let B = normalize(-d.r2.xyz + s.N * dot(d.r2.xyz, s.N));
      let nd = normalize(T * tn.x + B * tn.y + s.N * max(tn.z, 0.05));
      s.N = normalize(mix(s.N, nd, alpha * d.amt.y));
    }
    if (d.amt.z + d.amt.w + d.info.w > 0.0) {
      let o = textureSampleGrad(decalOrm, decalSampler, uv, layer, gx, gy);
      s.rough = mix(s.rough, max(o.g, 0.02), alpha * d.amt.z);
      s.metal = mix(s.metal, o.b, alpha * d.amt.w);
      s.ao = mix(s.ao, s.ao * o.r, alpha * d.info.w);
    }
  }
  return s;
}
`;

// Clustered decal assignment (compute), on the light clusters' grid: per froxel, the decals whose bounding spheres reach
// its view-space box, in upload order (sorted by the game's order), so overlapping decals stack the same way everywhere.
export const DECAL_CLUSTER_WGSL = /* wgsl */ `
struct Decal { r0: vec4f, r1: vec4f, r2: vec4f, tint: vec4f, amt: vec4f, info: vec4f, sphere: vec4f };
struct CF { view: mat4x4f, p: vec4f, grid: vec4f, z: vec4f }; // as the light clusters; grid.w: decals per cluster, z.z: decal count
@group(0) @binding(0) var<uniform> cf: CF;
@group(0) @binding(1) var<storage, read> decals: array<Decal>;
@group(0) @binding(2) var<storage, read_write> outList: array<u32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let gx = u32(cf.grid.x); let gy = u32(cf.grid.y); let gz = u32(cf.grid.z); let per = u32(cf.grid.w);
  let c = id.x;
  if (c >= gx * gy * gz) { return; }
  let tx = c % gx; let ty = (c / gx) % gy; let tz = c / (gx * gy);
  let px = vec2f(2.0 / cf.p.z, 2.0 / cf.p.w);
  let x0 = f32(tx) / f32(gx) * 2.0 - 1.0 - px.x; let x1 = f32(tx + 1u) / f32(gx) * 2.0 - 1.0 + px.x;
  let y1 = 1.0 - f32(ty) / f32(gy) * 2.0 + px.y; let y0 = 1.0 - f32(ty + 1u) / f32(gy) * 2.0 - px.y;
  let near = cf.z.x; let far = cf.z.y;
  var zn = near * pow(far / near, f32(tz) / f32(gz));
  var zf = near * pow(far / near, f32(tz + 1u) / f32(gz));
  if (tz == 0u) { zn = 0.0; }
  if (tz == gz - 1u) { zf = 1e7; }
  var mn = vec3f(1e9); var mx = vec3f(-1e9);
  for (var k = 0u; k < 8u; k++) {
    let d = select(zn, zf, (k & 4u) != 0u);
    let nx = select(x0, x1, (k & 1u) != 0u); let ny = select(y0, y1, (k & 2u) != 0u);
    let v = vec3f(nx * d / cf.p.x, ny * d / cf.p.y, -d);
    mn = min(mn, v); mx = max(mx, v);
  }
  let base = c * (per + 1u);
  var n = 0u;
  let count = u32(cf.z.z);
  for (var i = 0u; i < count; i++) {
    let sp = decals[i].sphere;
    let p = (cf.view * vec4f(sp.xyz, 1.0)).xyz;
    let q = clamp(p, mn, mx) - p;
    if (dot(q, q) > sp.w * sp.w) { continue; }
    if (n < per) { outList[base + 1u + n] = i; n++; }
  }
  outList[base] = n;
}
`;
