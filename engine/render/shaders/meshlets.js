// Meshlet culling (compute) and vertex pulling (render/meshlets.js). One batch = one (mesh, material) with its static
// copies. cull: a workgroup per copy (frustum and tiny tests on the whole mesh, its level of detail by projected error,
// then each cluster of that level against the frustum and its normal cone), visible clusters appended as records
// (copy slot, cluster, first index, triangle count). finalize: indirect arguments. expand: a workgroup per record writes
// its triangles into the index buffer as (record << 7 | local vertex), so one drawIndexedIndirect draws every visible
// cluster of every copy, and the vertex shader finds its record, cluster, vertex and copy from the index alone.
// Geometry buffer (u32 words): vertex data (stride floats per vertex, every level) at 0, clusters (12 words: center xyz,
// radius, cone axis xyz, cutoff, first meshlet-vertex word, vertex count, first triangle word, triangle count),
// meshlet vertices (mesh vertex per local vertex), triangles (3 local indices in bytes), levels (first cluster, count,
// error bits, 0).
export const MESHLET_CULL_WGSL = /* wgsl */ `
struct Params {
  planes: array<vec4f, 6>,
  cam: vec4f,      // camera position, pixels per radian
  misc: vec4f,     // x: error limit in pixels, y: 1 = levels of detail off, z: 1 = cones off, w: tiny-object pixels
  counts: vec4u,   // x: copies, y: first level word, z: levels, w: record capacity
  more: vec4u,     // x: index capacity, y: first cluster word
  bounds: vec4f,   // the mesh's bounding sphere (object space)
};
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> instances: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> geo: array<u32>;
@group(0) @binding(3) var<storage, read> copies: array<u32>;
@group(0) @binding(4) var<storage, read_write> counters: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> records: array<vec4u>;
@group(0) @binding(6) var<storage, read_write> outIdx: array<u32>;
@group(0) @binding(7) var<storage, read_write> args: array<u32>;

fn gf(i: u32) -> f32 { return bitcast<f32>(geo[i]); }
fn inView(c: vec3f, r: f32) -> bool {
  for (var i = 0; i < 6; i++) { let p = P.planes[i]; if (dot(p.xyz, c) + p.w < -r) { return false; } }
  return true;
}

@compute @workgroup_size(64) fn cull(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) lid: u32) {
  let ci = wg.y * 65535u + wg.x;
  if (ci >= P.counts.x) { return; }
  let slot = copies[ci];
  let m = instances[slot];
  let sc = max(length(m[0].xyz), max(length(m[1].xyz), length(m[2].xyz)));
  let wc = (m * vec4f(P.bounds.xyz, 1.0)).xyz; let wr = P.bounds.w * sc;
  let near = max(distance(wc, P.cam.xyz) - wr, 0.0);
  if (sc == 0.0 || !inView(wc, wr) || (near > 0.0 && wr / near * P.cam.w < P.misc.w)) { return; } // removed, outside, too small
  // the coarsest level whose error stays under the limit at the nearest point of the copy
  var level = 0u;
  if (near > 0.0 && P.misc.y < 0.5) {
    let pxPerUnit = P.cam.w * sc / near;
    for (var l = 1u; l < P.counts.z; l++) { if (gf(P.counts.y + l * 4u + 2u) * pxPerUnit <= P.misc.x) { level = l; } }
  }
  let cs = geo[P.counts.y + level * 4u]; let cn = geo[P.counts.y + level * 4u + 1u];
  // the camera in the copy's own frame (which side of a plane a point lies on survives any affine map)
  let a = m[0].xyz; let b = m[1].xyz; let c = m[2].xyz;
  let r0 = cross(b, c); let r1 = cross(c, a); let r2 = cross(a, b); let det = dot(a, r0);
  let d = P.cam.xyz - m[3].xyz;
  let camL = vec3f(dot(r0, d), dot(r1, d), dot(r2, d)) / det;
  // normal cones hold in object space only under uniform scale (a squashed copy turns its faces): skip them otherwise
  let la = length(a); let lb = length(b); let lc = length(c);
  let uniformScale = max(la, max(lb, lc)) <= min(la, min(lb, lc)) * 1.02;
  let cones = det > 0.0 && P.misc.z < 0.5 && uniformScale;
  for (var i = lid; i < cn; i += 64u) {
    let k = P.more.y + (cs + i) * 12u;
    let cc = vec3f(gf(k), gf(k + 1u), gf(k + 2u)); let cr = gf(k + 3u);
    if (!inView((m * vec4f(cc, 1.0)).xyz, cr * sc)) { continue; }
    let cut = gf(k + 7u);
    if (cones && cut < 1.0) {
      let v = cc - camL;
      if (dot(v, vec3f(gf(k + 4u), gf(k + 5u), gf(k + 6u))) >= cut * length(v) + cr) { continue; } // every triangle faces away
    }
    let tc = geo[k + 11u];
    let r = atomicAdd(&counters[0], 1u);
    if (r >= P.counts.w) { continue; }
    let off = atomicAdd(&counters[1], tc * 3u);
    records[r] = vec4u(slot, cs + i, off, tc);
  }
}

@compute @workgroup_size(1) fn finalize() {
  let n = min(atomicLoad(&counters[0]), P.counts.w);
  args[0] = min(n, 65535u); args[1] = (n + 65534u) / 65535u; args[2] = 1u;
  let ic = min(atomicLoad(&counters[1]), P.more.x);
  args[4] = ic - ic % 3u; args[5] = 1u; args[6] = 0u; args[7] = 0u; args[8] = 0u;
}

@compute @workgroup_size(128) fn expand(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) lid: u32) {
  let r = wg.y * 65535u + wg.x;
  if (r >= min(atomicLoad(&counters[0]), P.counts.w)) { return; }
  let rec = records[r];
  if (lid >= rec.w) { return; }
  let o = rec.z + lid * 3u;
  if (o + 2u >= P.more.x) { return; }
  let k = P.more.y + rec.y * 12u;
  let t = geo[geo[k + 10u] + lid];
  let base = r << 7u;
  outIdx[o] = base | (t & 255u); outIdx[o + 1u] = base | ((t >> 8u) & 255u); outIdx[o + 2u] = base | ((t >> 16u) & 255u);
}
`;

/** Vertex pulling for the mesh shader's meshlet variant (VERTEX in shaders/mesh.js): VIn from the index value alone. */
export const meshletPullWGSL = (attrs = []) => {
  let off = 12; const lines = [];
  const SIZES = { tangent: 4, uv2: 2, joints: 4, weights: 4 };
  for (const a of ['tangent', 'uv2', 'joints', 'weights']) {
    if (!attrs.includes(a)) continue;
    const n = SIZES[a], f = (j) => `mlF(o + ${off + j}u)`;
    lines.push(`v.${a} = ${n === 2 ? `vec2f(${f(0)}, ${f(1)})` : `vec4f(${f(0)}, ${f(1)}, ${f(2)}, ${f(3)})`};`);
    off += n;
  }
  return /* wgsl */ `
@group(2) @binding(0) var<storage, read> mlGeo: array<u32>;
@group(2) @binding(1) var<storage, read> mlRec: array<vec4u>;
@group(2) @binding(2) var<uniform> mlInfo: vec4u; // x: floats per vertex, y: first cluster word
fn mlF(i: u32) -> f32 { return bitcast<f32>(mlGeo[i]); }
fn pullVertex(vid: u32) -> VIn {
  let rec = mlRec[vid >> 7u];
  let k = mlInfo.y + rec.y * 12u;
  let o = mlGeo[mlGeo[k + 8u] + (vid & 127u)] * mlInfo.x;
  var v: VIn;
  v.pos = vec3f(mlF(o), mlF(o + 1u), mlF(o + 2u)); v.nrm = vec3f(mlF(o + 3u), mlF(o + 4u), mlF(o + 5u));
  v.uv = vec2f(mlF(o + 6u), mlF(o + 7u)); v.col = vec4f(mlF(o + 8u), mlF(o + 9u), mlF(o + 10u), mlF(o + 11u));
  ${lines.join('\n  ')}
  v.ii = rec.x;
  return v;
}
`;
};
