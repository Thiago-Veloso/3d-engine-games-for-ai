export const GPU_CULL_WGSL = `
struct View {
  planes: array<vec4f, 6>,
  cam: vec4f,
  lod: vec4f,
  flags: vec4u,
  misc: vec4f,
  occl: vec4f,
  origin: vec4f,
  caps: vec4u,
  more: vec4u,
  extra: array<vec4f, 16>,
};
struct Occ {
  prev: mat4x4f,
  cur: mat4x4f,
  prevView: mat4x4f,
  curView: mat4x4f,
  size: vec4f,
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
@group(0) @binding(8) var<uniform> O: Occ;
@group(0) @binding(9) var hzb: texture_2d<f32>;

fn occluded(wc: vec3f, wr: f32, vp: mat4x4f, view: mat4x4f) -> bool {
  let d = -(view * vec4f(wc, 1.0)).z;
  if (d - wr * 1.7321 <= O.size.w) { return false; }
  var lo = vec2f(1e9); var hi = vec2f(-1e9);
  for (var c = 0u; c < 8u; c++) {
    let p = wc + vec3f(select(-wr, wr, (c & 1u) != 0u), select(-wr, wr, (c & 2u) != 0u), select(-wr, wr, (c & 4u) != 0u));
    let q = vp * vec4f(p, 1.0);
    let n = q.xy / q.w;
    lo = min(lo, n); hi = max(hi, n);
  }
  if (hi.x < -1.0 || hi.y < -1.0 || lo.x > 1.0 || lo.y > 1.0) { return false; }
  let full = O.size.xy;
  let p0 = (vec2f(lo.x, -hi.y) * 0.5 + 0.5) * full * 0.5 - 1.0;
  let p1 = (vec2f(hi.x, -lo.y) * 0.5 + 0.5) * full * 0.5 + 1.0;
  let top = textureDimensions(hzb, 0);
  let a = clamp(p0, vec2f(0.0), vec2f(top) - 1.0); let b = clamp(p1, vec2f(0.0), vec2f(top) - 1.0);
  let span = max(b.x - a.x, b.y - a.y);
  let level = min(u32(ceil(log2(max(span, 1.0)))), u32(O.size.z) - 1u);
  let dim = vec2i(textureDimensions(hzb, level));
  let t0 = min(vec2i(a / f32(1u << level)), dim - 1); let t1 = min(vec2i(b / f32(1u << level)), dim - 1);
  let far = max(max(textureLoad(hzb, t0, level).r, textureLoad(hzb, vec2i(t1.x, t0.y), level).r), max(textureLoad(hzb, vec2i(t0.x, t1.y), level).r, textureLoad(hzb, t1, level).r));
  return d - wr > far * 1.002 + 0.05;
}

fn inView(c: vec3f, r: f32) -> bool {
  for (var i = 0; i < 6; i++) { let p = V.planes[i]; if (dot(p.xyz, c) + p.w < -r) { return false; } }
  for (var i = 0u; i < V.more.x; i++) { let p = V.extra[i]; if (dot(p.xyz, c) + p.w < -r) { return false; } }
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
  if (V.caps.w != 0u) { vis[V.caps.z + i] = 0u; }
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
  if (V.origin.w > 0.0 && near > V.origin.w) { return; }
  let flags = b.info.y;
  if ((flags & 4u) != 0u && V.misc.y < 0.5) {
    if ((flags & 8u) != 0u) { if (near + 2.0 * wr < b.extra.y * (1.0 - b.extra.z)) { return; } }
    else if (near > b.extra.y) { return; }
  }
  let ln = select(near, min(near, 1.0), V.misc.w > 0.5);
  if (V.lod.w > 0.0 && ln > 0.0 && wr / ln * V.cam.w < V.lod.w) { return; }
  if (V.flags.z != 0u && near > V.misc.z && hiddenByTerrain(wc, wr)) { return; }
  var level = 0u;
  if (ln > 0.0 && V.flags.y == 0u) {
    let pxPerUnit = V.cam.w * sc / ln;
    for (var l = 1u; l < b.info.x; l++) {
      let e = lvErr(b, l);
      if (select(ln * V.lod.y > lvDist(b, l) * b.extra.w * V.lod.z, e * pxPerUnit <= V.lod.x, e >= 0.0)) { level = l; }
    }
  }
  level = clamp(level, range.x, range.y);
  if (V.caps.w == 2u && occluded(wc, wr, O.prev, O.prevView)) { vis[V.caps.z + i] = level + 1u; return; }
  let k = atomicAdd(&args[(b.info.w + level) * 5u + 1u], 1u);
  vis[b.info.z + level * b.info2.x + k] = it.x;
}

@compute @workgroup_size(64) fn retest(@builtin(global_invocation_id) gid: vec3u, @builtin(num_workgroups) nw: vec3u) {
  let i = gid.y * nw.x * 64u + gid.x;
  if (i >= V.flags.w) { return; }
  let mark = vis[V.caps.z + i];
  if (mark == 0u) { return; }
  let level = mark - 1u;
  let it = items[i];
  let b = batches[it.y];
  let m = instances[it.x];
  let sc = max(length(m[0].xyz), max(length(m[1].xyz), length(m[2].xyz)));
  let wc = (m * vec4f(b.bounds.xyz, 1.0)).xyz;
  if (occluded(wc, b.bounds.w * sc, O.cur, O.curView)) { return; }
  let a = b.info.w + level; let o = b.info.z + level * b.info2.x;
  let k = atomicAdd(&args[a * 5u + 1u], 1u);
  vis[o + k] = it.x;
  let k2 = atomicAdd(&args[(V.caps.x + a) * 5u + 1u], 1u);
  vis[V.caps.y + o + k2] = it.x;
}
`;

export const HZB_REDUCE_WGSL = `
@group(0) @binding(0) var hzbIn: texture_2d<f32>;
@group(0) @binding(1) var hzbOut: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8, 8) fn reduce(@builtin(global_invocation_id) gid: vec3u) {
  let dst = textureDimensions(hzbOut);
  if (gid.x >= dst.x || gid.y >= dst.y) { return; }
  let src = vec2i(textureDimensions(hzbIn));
  let p = vec2i(gid.xy) * 2;
  let ex = select(1, 2, gid.x == dst.x - 1u && (src.x & 1) == 1);
  let ey = select(1, 2, gid.y == dst.y - 1u && (src.y & 1) == 1);
  var m = 0.0;
  for (var y = 0; y <= ey; y++) { for (var x = 0; x <= ex; x++) { m = max(m, textureLoad(hzbIn, min(p + vec2i(x, y), src - 1), 0).r); } }
  textureStore(hzbOut, vec2i(gid.xy), vec4f(m, 0.0, 0.0, 0.0));
}
`;
