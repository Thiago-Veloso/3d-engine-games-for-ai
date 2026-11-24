// Clustered light assignment (compute): one invocation per froxel of a 16x9x24 grid over the main view (exponential depth
// slices), testing every light's sphere against the froxel's view-space box. Output per cluster: count, then indices in
// light order (so a pixel adds its lights in the same order as a plain loop would: identical results).
export const CLUSTER_WGSL = /* wgsl */ `
struct Light { posRange: vec4f, colorInt: vec4f, dirCos: vec4f, params: vec4f };
struct CF { view: mat4x4f, p: vec4f, grid: vec4f, z: vec4f }; // p: P00, P11, width, height; grid: x, y, z, per cluster; z: near, far, light count
@group(0) @binding(0) var<uniform> cf: CF;
@group(0) @binding(1) var<storage, read> lights: array<Light>;
@group(0) @binding(2) var<storage, read_write> outList: array<u32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let gx = u32(cf.grid.x); let gy = u32(cf.grid.y); let gz = u32(cf.grid.z); let per = u32(cf.grid.w);
  let c = id.x;
  if (c >= gx * gy * gz) { return; }
  let tx = c % gx; let ty = (c / gx) % gy; let tz = c / (gx * gy);
  // tile bounds in NDC, widened by a pixel (camera jitter, rounding); y up, tiles counted from the top like pixels
  let px = vec2f(2.0 / cf.p.z, 2.0 / cf.p.w);
  let x0 = f32(tx) / f32(gx) * 2.0 - 1.0 - px.x; let x1 = f32(tx + 1u) / f32(gx) * 2.0 - 1.0 + px.x;
  let y1 = 1.0 - f32(ty) / f32(gy) * 2.0 + px.y; let y0 = 1.0 - f32(ty + 1u) / f32(gy) * 2.0 - px.y;
  let near = cf.z.x; let far = cf.z.y;
  var zn = near * pow(far / near, f32(tz) / f32(gz));
  var zf = near * pow(far / near, f32(tz + 1u) / f32(gz));
  if (tz == 0u) { zn = 0.0; }
  if (tz == gz - 1u) { zf = 1e7; }
  // view-space box of the froxel: the 8 corners (x = ndc * depth / P00, z = -depth)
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
    let l = lights[i];
    let p = (cf.view * vec4f(l.posRange.xyz, 1.0)).xyz;
    let q = clamp(p, mn, mx) - p;
    if (dot(q, q) > l.posRange.w * l.posRange.w) { continue; }
    if (n < per) { outList[base + 1u + n] = i; n++; }
  }
  outList[base] = n;
}
`;
