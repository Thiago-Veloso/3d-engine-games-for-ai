export const GPU_CULL_WGSL = `
struct View {
  planes: array<vec4f, 6>,
  cam: vec4f,
  lod: vec4f,
  flags: vec4u,
  misc: vec4f,
  occl: vec4f,
  origin: vec4f,
};
struct Batch {
  bounds: vec4f,
  errs: array<vec4f, 2>,
  dists: array<vec4f, 2>,
  info: vec4u,
  info2: vec4u,
  extra: vec4f,
};
@group(0) @binding(0) var<uniform> V: View;
@group(0) @binding(1) var<storage, read> instances: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> items: array<vec2u>;
@group(0) @binding(3) var<storage, read> batches: array<Batch>;
@group(0) @binding(4) var<storage, read> ranges: array<vec2u>;
@group(0) @binding(5) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> vis: array<u32>;
@group(0) @binding(7) var<storage, read> heights: array<f32>;

fn inView(c: vec3f, r: f32) -> bool {
  for (var i = 0; i < 6; i++) { let p = V.planes[i]; if (dot(p.xyz, c) + p.w < -r) { return false; } }
  return true;
}
fn lvErr(b: Batch, l: u32) -> f32 { return b.errs[(l - 1u) / 4u][(l - 1u) % 4u]; }
fn lvDist(b: Batch, l: u32) -> f32 { return b.dists[(l - 1u) / 4u][(l - 1u) % 4u]; }
fn height(x0: f32, z0: f32) -> f32 {
  let res = u32(V.occl.x); let fr = V.occl.x - 1.0;
  let fx = ((x0 + V.origin.x - V.occl.z) / V.occl.y + 0.5) * fr; let fz = ((z0 + V.origin.z - V.occl.w) / V.occl.y + 0.5) * fr;
  if (fx < 0.0 || fz < 0.0 || fx > fr || fz > fr) { return -1e30; }
  let ix = u32(fx); let iz = u32(fz); let tx = fx - f32(ix); let tz = fz - f32(iz);
  let ix1 = min(ix + 1u, res - 1u); let iz1 = min(iz + 1u, res - 1u);
  let a = heights[iz * res + ix]; let b = heights[iz * res + ix1]; let c = heights[iz1 * res + ix]; let d = heights[iz1 * res + ix1];
  return mix(mix(a, b, tx), mix(c, d, tx), tz) - V.origin.y;
}
fn blocked(x: f32, y: f32, z: f32) -> bool {
  let c = V.cam.xyz;
  for (var k = 1; k < 24; k++) {
    let u = f32(k) / 24.0;
    if (height(c.x + (x - c.x) * u, c.z + (z - c.z) * u) > c.y + (y - c.y) * u + 0.3) { return true; }
  }
  return false;
}
fn hiddenByTerrain(wc: vec3f, r: f32) -> bool {
  let top = wc.y + r + 0.5;
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) { if (!blocked(wc.x + f32(i) * r, top, wc.z + f32(j) * r)) { return false; } } }
  return true;
}

@compute @workgroup_size(64) fn cull(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) nw: vec3u) {
  let i = gid.y * nw.x * 64u + gid.x;
  if (i >= V.flags.w) { return; }
  let it = items[i];
  let range = ranges[it.y];
  if (range.x > range.y) { return; }
  let b = batches[it.y];
  let m = instances[it.x];
  let sc = max(length(m[0].xyz), max(length(m[1].xyz), length(m[2].xyz)));
  if (sc == 0.0) { return; }
  let wc = (m * vec4f(b.bounds.xyz, 1.0)).xyz; let wr = b.bounds.w * sc;
  if (!inView(wc, wr)) { return; }
  let near = max(distance(wc, V.cam.xyz) - wr, 0.0);
  if (b.extra.x > 0.0 && near > b.extra.x * V.misc.x) { return; }
  let flags = b.info.y;
  if ((flags & 4u) != 0u && V.misc.y < 0.5) {
    if ((flags & 8u) != 0u) { if (near + 2.0 * wr < b.extra.y * (1.0 - b.extra.z)) { return; } }
    else if (near > b.extra.y) { return; }
  }
  if (V.lod.w > 0.0 && near > 0.0 && wr / near * V.cam.w < V.lod.w) { return; }
  if (V.flags.z != 0u && near > V.misc.z && hiddenByTerrain(wc, wr)) { return; }
  var level = 0u;
  if (near > 0.0 && V.flags.y == 0u) {
    let pxPerUnit = V.cam.w * sc / near;
    for (var l = 1u; l < b.info.x; l++) {
      let e = lvErr(b, l);
      if (select(near * V.lod.y > lvDist(b, l) * b.extra.w * V.lod.z, e * pxPerUnit <= V.lod.x, e >= 0.0)) { level = l; }
    }
  }
  level = clamp(level, range.x, range.y);
  let k = atomicAdd(&args[(b.info.w + level) * 5u + 1u], 1u);
  vis[b.info.z + level * b.info2.x + k] = it.x;
}
`;
