export const RT_INST_VEC4 = 6;

export const RT_BUILD_WGSL = /* wgsl */`
struct BuildParams { n: u32, m: u32, j: u32, k: u32, metaList: u32, pad0: u32, pad1: u32, pad2: u32 };
@group(0) @binding(0) var<uniform> bp: BuildParams;
@group(0) @binding(1) var<storage, read> instances: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> metaBuf: array<u32>;
@group(0) @binding(3) var<storage, read_write> inst: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> sortBuf: array<u32>;
@group(0) @binding(5) var<storage, read_write> tlas: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> parents: array<u32>;
@group(0) @binding(7) var<storage, read_write> counters: array<atomic<u32>>;
@group(0) @binding(8) var<storage, read> bnodes: array<vec4f>;

const BIG = 3.0e38;
fn ord(f: f32) -> u32 { let b = bitcast<u32>(f); return select(b | 0x80000000u, ~b, (b & 0x80000000u) != 0u); }
fn unord(u: u32) -> f32 { return bitcast<f32>(select(~u, u & 0x7fffffffu, (u & 0x80000000u) != 0u)); }

@compute @workgroup_size(64) fn bounds(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= bp.n) { return; }
  let slot = metaBuf[bp.metaList + i * 3u];
  let b = metaBuf[bp.metaList + i * 3u + 1u] * 8u;
  let flags = metaBuf[bp.metaList + i * 3u + 2u];
  var m = instances[slot];
  m[0].w = 0.0; m[1].w = 0.0; m[2].w = 0.0; m[3].w = 1.0;
  let root = metaBuf[b + 3u];
  let lmin = bnodes[root * 2u].xyz;
  let lmax = bnodes[root * 2u + 1u].xyz;
  let a = m[0].xyz; let bb = m[1].xyz; let c = m[2].xyz;
  let c0 = cross(bb, c); let det = dot(a, c0);
  let o = i * ${RT_INST_VEC4}u;
  if (abs(det) < 1e-30 || !(abs(det) < 1e30)) {
    inst[o] = vec4f(0.0); inst[o + 1u] = vec4f(0.0); inst[o + 2u] = vec4f(0.0); inst[o + 3u] = vec4f(bitcast<f32>(root), bitcast<f32>(flags), 0.0, 0.0);
    inst[o + 4u] = vec4f(BIG, BIG, BIG, 0.0); inst[o + 5u] = vec4f(-BIG, -BIG, -BIG, 0.0);
    return;
  }
  let id = 1.0 / det;
  let r0 = c0 * id; let r1 = cross(c, a) * id; let r2 = cross(a, bb) * id;
  let t = m[3].xyz;
  inst[o] = vec4f(r0, -dot(r0, t)); inst[o + 1u] = vec4f(r1, -dot(r1, t)); inst[o + 2u] = vec4f(r2, -dot(r2, t));
  inst[o + 3u] = vec4f(bitcast<f32>(root), bitcast<f32>(flags), 0.0, 0.0);
  let cen = (lmin + lmax) * 0.5; let ext = (lmax - lmin) * 0.5;
  let wc = a * cen.x + bb * cen.y + c * cen.z + t;
  let we = abs(a) * ext.x + abs(bb) * ext.y + abs(c) * ext.z;
  let wmin = wc - we; let wmax = wc + we;
  inst[o + 4u] = vec4f(wmin, 0.0); inst[o + 5u] = vec4f(wmax, 0.0);
  atomicMax(&counters[0], ~ord(wc.x)); atomicMax(&counters[1], ~ord(wc.y)); atomicMax(&counters[2], ~ord(wc.z));
  atomicMax(&counters[3], ord(wc.x)); atomicMax(&counters[4], ord(wc.y)); atomicMax(&counters[5], ord(wc.z));
}

fn spread(v: u32) -> u32 {
  var x = v & 0x3ffu;
  x = (x | (x << 16u)) & 0x030000ffu;
  x = (x | (x << 8u)) & 0x0300f00fu;
  x = (x | (x << 4u)) & 0x030c30c3u;
  x = (x | (x << 2u)) & 0x09249249u;
  return x;
}

@compute @workgroup_size(64) fn morton(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= bp.m) { return; }
  if (i >= bp.n) { sortBuf[i] = 0xffffffffu; sortBuf[bp.m + i] = i; return; }
  let smin = vec3f(unord(~atomicLoad(&counters[0])), unord(~atomicLoad(&counters[1])), unord(~atomicLoad(&counters[2])));
  let smax = vec3f(unord(atomicLoad(&counters[3])), unord(atomicLoad(&counters[4])), unord(atomicLoad(&counters[5])));
  let o = i * ${RT_INST_VEC4}u;
  let lo = inst[o + 4u].xyz; let hi = inst[o + 5u].xyz;
  var c = (lo + hi) * 0.5;
  if (lo.x > hi.x) { c = smax; }
  let q = clamp((c - smin) / max(smax - smin, vec3f(1e-6)), vec3f(0.0), vec3f(1.0)) * 1023.0;
  let u = vec3u(q);
  sortBuf[i] = (spread(u.x) << 2u) | (spread(u.y) << 1u) | spread(u.z);
  sortBuf[bp.m + i] = i;
}

var<workgroup> sk: array<u32, 512>;
var<workgroup> sv: array<u32, 512>;
fn localStep(li: u32, base: u32, j: u32, k: u32) {
  let i = 2u * j * (li / j) + (li % j);
  let p = i + j;
  let up = ((base + i) & k) == 0u;
  let a = sk[i]; let b = sk[p];
  if ((a > b) == up && a != b) { sk[i] = b; sk[p] = a; let t = sv[i]; sv[i] = sv[p]; sv[p] = t; }
  workgroupBarrier();
}
@compute @workgroup_size(256) fn sortLocal(@builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u) {
  let base = wg.x * 512u;
  sk[li] = sortBuf[base + li]; sk[li + 256u] = sortBuf[base + li + 256u];
  sv[li] = sortBuf[bp.m + base + li]; sv[li + 256u] = sortBuf[bp.m + base + li + 256u];
  workgroupBarrier();
  if (bp.k == 0u) {
    for (var k = 2u; k <= 512u; k = k << 1u) {
      for (var j = k >> 1u; j > 0u; j = j >> 1u) { localStep(li, base, j, k); }
    }
  } else {
    for (var j = 256u; j > 0u; j = j >> 1u) { localStep(li, base, j, bp.k); }
  }
  sortBuf[base + li] = sk[li]; sortBuf[base + li + 256u] = sk[li + 256u];
  sortBuf[bp.m + base + li] = sv[li]; sortBuf[bp.m + base + li + 256u] = sv[li + 256u];
}
@compute @workgroup_size(256) fn sortGlobal(@builtin(global_invocation_id) gid: vec3u) {
  let t = gid.x;
  if (t >= bp.m / 2u) { return; }
  let j = bp.j; let k = bp.k;
  let i = 2u * j * (t / j) + (t % j);
  let p = i + j;
  let up = (i & k) == 0u;
  let a = sortBuf[i]; let b = sortBuf[p];
  if ((a > b) == up && a != b) {
    sortBuf[i] = b; sortBuf[p] = a;
    let va = sortBuf[bp.m + i]; sortBuf[bp.m + i] = sortBuf[bp.m + p]; sortBuf[bp.m + p] = va;
  }
}

fn delta(i: i32, j: i32) -> i32 {
  if (j < 0 || j >= i32(bp.n)) { return -1; }
  let a = sortBuf[u32(i)]; let b = sortBuf[u32(j)];
  if (a == b) { return 32 + i32(countLeadingZeros(u32(i) ^ u32(j))); }
  return i32(countLeadingZeros(a ^ b));
}

@compute @workgroup_size(64) fn hierarchy(@builtin(global_invocation_id) gid: vec3u) {
  let iu = gid.x;
  if (iu + 1u >= bp.n) { return; }
  let i = i32(iu);
  let d = select(-1, 1, delta(i, i + 1) > delta(i, i - 1));
  let dmin = delta(i, i - d);
  var lmax = 2;
  while (delta(i, i + lmax * d) > dmin) { lmax = lmax * 2; }
  var l = 0;
  var t = lmax / 2;
  while (t >= 1) { if (delta(i, i + (l + t) * d) > dmin) { l = l + t; } t = t / 2; }
  let j = i + l * d;
  let first = min(i, j); let last = max(i, j);
  let prefix = delta(first, last);
  var split = first;
  var step = last - first;
  loop {
    step = (step + 1) >> 1u;
    let ns = split + step;
    if (ns < last && delta(first, ns) > prefix) { split = ns; }
    if (step <= 1) { break; }
  }
  let o = iu * 16u;
  let n = bp.n;
  if (first == split) {
    atomicStore(&tlas[o + 3u], 0x80000000u | sortBuf[bp.m + u32(split)]);
    parents[u32(split)] = iu << 1u;
  } else {
    atomicStore(&tlas[o + 3u], u32(split));
    parents[n + u32(split)] = iu << 1u;
  }
  if (last == split + 1) {
    atomicStore(&tlas[o + 7u], 0x80000000u | sortBuf[bp.m + u32(split + 1)]);
    parents[u32(split + 1)] = (iu << 1u) | 1u;
  } else {
    atomicStore(&tlas[o + 7u], u32(split + 1));
    parents[n + u32(split + 1)] = (iu << 1u) | 1u;
  }
}

fn storeBox(node: u32, side: u32, lo: vec3f, hi: vec3f) {
  let o = node * 16u + side * 8u;
  atomicStore(&tlas[o], bitcast<u32>(lo.x)); atomicStore(&tlas[o + 1u], bitcast<u32>(lo.y)); atomicStore(&tlas[o + 2u], bitcast<u32>(lo.z));
  atomicStore(&tlas[o + 4u], bitcast<u32>(hi.x)); atomicStore(&tlas[o + 5u], bitcast<u32>(hi.y)); atomicStore(&tlas[o + 6u], bitcast<u32>(hi.z));
}
fn loadLo(node: u32, side: u32) -> vec3f { let o = node * 16u + side * 8u; return vec3f(bitcast<f32>(atomicLoad(&tlas[o])), bitcast<f32>(atomicLoad(&tlas[o + 1u])), bitcast<f32>(atomicLoad(&tlas[o + 2u]))); }
fn loadHi(node: u32, side: u32) -> vec3f { let o = node * 16u + side * 8u + 4u; return vec3f(bitcast<f32>(atomicLoad(&tlas[o])), bitcast<f32>(atomicLoad(&tlas[o + 1u])), bitcast<f32>(atomicLoad(&tlas[o + 2u]))); }

@compute @workgroup_size(64) fn refit(@builtin(global_invocation_id) gid: vec3u) {
  let p = gid.x;
  if (p >= bp.n) { return; }
  let ins = sortBuf[bp.m + p] * ${RT_INST_VEC4}u;
  var lo = inst[ins + 4u].xyz; var hi = inst[ins + 5u].xyz;
  var link = parents[p];
  loop {
    let node = link >> 1u; let side = link & 1u;
    storeBox(node, side, lo, hi);
    let seen = atomicAdd(&counters[8u + node], 1u);
    if (seen == 0u) { return; }
    lo = min(lo, loadLo(node, 1u - side)); hi = max(hi, loadHi(node, 1u - side));
    if (node == 0u) { return; }
    link = parents[bp.n + node];
  }
}
`;

export const RT_MASK = { shadow: 1, opaque: 2, alpha: 4, transparent: 8, twoSided: 16, tint: 32, solid: 64 };

export const RT_CORE_WGSL = /* wgsl */`
@group(0) @binding(1) var<storage, read> tlas: array<vec4f>;
@group(0) @binding(2) var<storage, read> inst: array<vec4f>;
@group(0) @binding(3) var<storage, read> bnodes: array<vec4f>;
@group(0) @binding(4) var<storage, read> tris: array<vec4f>;
@group(0) @binding(5) var<storage, read> attrs: array<vec2u>;
@group(0) @binding(6) var<storage, read> rtMats: array<vec4f>;
@group(0) @binding(7) var rtAtlas: texture_2d_array<f32>;
@group(0) @binding(8) var rtSamp: sampler;

const NONE = 0xffffffffu;
const INF = 1e30;
const RT_MAX_STEPS = 8192u;
struct Hit { t: f32, u: f32, v: f32, tri: u32, inst: u32, steps: u32 };

fn safeInv(d: vec3f) -> vec3f {
  let s = select(vec3f(1.0), vec3f(-1.0), d < vec3f(0.0));
  return 1.0 / select(d, s * 1e-20, abs(d) < vec3f(1e-20));
}
fn slab(lo: vec3f, hi: vec3f, oid: vec3f, id: vec3f, tmax: f32) -> f32 {
  let t0 = lo * id - oid; let t1 = hi * id - oid;
  let tn = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));
  let tf = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
  return select(INF, max(tn, 0.0), tn <= tf && tf >= 0.0 && tn < tmax);
}
fn triUV(k: u32, u: f32, v: f32) -> vec2f {
  let a0 = attrs[k * 3u]; let a1 = attrs[k * 3u + 1u];
  return bitcast<vec2f>(a0) + unpack2x16float(a1.x) * u + unpack2x16float(a1.y) * v;
}
fn triColor(k: u32) -> vec4f { return unpack4x8unorm(attrs[k * 3u + 2u].x); }
fn opaqueAt(k: u32, u: f32, v: f32, slot: u32) -> bool {
  let uv = triUV(k, u, v) * rtMats[slot * 4u + 1u].w;
  return textureSampleLevel(rtAtlas, rtSamp, uv, slot, 0.0).a >= rtMats[slot * 4u].w;
}

fn traceBlas(root: u32, o: vec3f, d: vec3f, hit: ptr<function, Hit>, ii: u32, anyHit: bool, alphaSlot: u32, cull: f32) -> bool {
  let id = safeInv(d); let oid = o * id;
  var stack: array<u32, 48>;
  var sp = 0u;
  var node = root;
  loop {
    let a = bnodes[node * 2u]; let b = bnodes[node * 2u + 1u];
    let first = bitcast<u32>(a.w); let count = bitcast<u32>(b.w);
    (*hit).steps += 1u;
    if ((*hit).steps > RT_MAX_STEPS || (first <= node && count == 0u)) { break; }
    if (count > 0u) {
      for (var k = first; k < first + min(count, 64u); k++) {
        let v0 = tris[k * 3u]; let e1 = tris[k * 3u + 1u].xyz; let e2 = tris[k * 3u + 2u].xyz;
        let pv = cross(d, e2); let det = dot(e1, pv);
        if (det == 0.0 || det * cull < 0.0) { continue; }
        let inv = 1.0 / det;
        let s = o - v0.xyz;
        let u = dot(s, pv) * inv;
        if (u < 0.0 || u > 1.0) { continue; }
        let q = cross(s, e1);
        let v = dot(d, q) * inv;
        if (v < 0.0 || u + v > 1.0) { continue; }
        let t = dot(e2, q) * inv;
        if (t > P.view.z && t < (*hit).t) {
          if (alphaSlot != NONE && !opaqueAt(k, u, v, alphaSlot)) { continue; }
          (*hit).t = t; (*hit).u = u; (*hit).v = v; (*hit).tri = k; (*hit).inst = ii;
          if (anyHit) { return true; }
        }
      }
      if (sp == 0u) { break; }
      sp -= 1u; node = stack[sp];
      continue;
    }
    let c0a = bnodes[first * 2u]; let c0b = bnodes[first * 2u + 1u];
    let c1a = bnodes[first * 2u + 2u]; let c1b = bnodes[first * 2u + 3u];
    var d0 = slab(c0a.xyz, c0b.xyz, oid, id, (*hit).t);
    var d1 = slab(c1a.xyz, c1b.xyz, oid, id, (*hit).t);
    var n0 = first; var n1 = first + 1u;
    if (d1 < d0) { let td = d0; d0 = d1; d1 = td; n0 = first + 1u; n1 = first; }
    if (d0 >= INF) {
      if (sp == 0u) { break; }
      sp -= 1u; node = stack[sp];
      continue;
    }
    node = n0;
    if (d1 < INF && sp < 48u) { stack[sp] = n1; sp += 1u; }
  }
  return false;
}

fn instFlags(i: u32) -> u32 { return bitcast<u32>(inst[i * ${RT_INST_VEC4}u + 3u].y); }

fn traceInstance(i: u32, o: vec3f, d: vec3f, hit: ptr<function, Hit>, anyHit: bool, mask: u32) -> bool {
  let b = i * ${RT_INST_VEC4}u;
  let h = inst[b + 3u];
  let flags = bitcast<u32>(h.y);
  if ((flags & mask & 0xffu) == 0u) { return false; }
  let r0 = inst[b]; let r1 = inst[b + 1u]; let r2 = inst[b + 2u];
  var cull = 0.0;
  if ((mask & 512u) != 0u && (flags & 16u) == 0u) { cull = select(-1.0, 1.0, dot(r0.xyz, cross(r1.xyz, r2.xyz)) >= 0.0); }
  let root = bitcast<u32>(h.x);
  let lo = vec3f(dot(r0.xyz, o) + r0.w, dot(r1.xyz, o) + r1.w, dot(r2.xyz, o) + r2.w);
  let ld = vec3f(dot(r0.xyz, d), dot(r1.xyz, d), dot(r2.xyz, d));
  let slot = select(NONE, flags >> 16u, (flags & 4u) != 0u && (flags >> 16u) != 0xffffu);
  return traceBlas(root, lo, ld, hit, i, anyHit, slot, cull);
}

fn traceScene(o: vec3f, d: vec3f, tmax: f32, anyHit: bool, mask: u32) -> Hit {
  var hit: Hit;
  hit.t = tmax; hit.inst = NONE; hit.tri = NONE; hit.steps = 0u;
  if (P.misc.x == 0u) { return hit; }
  let badO = (bitcast<vec3u>(o) & vec3u(0x7f800000u)) == vec3u(0x7f800000u);
  let badD = (bitcast<vec3u>(d) & vec3u(0x7f800000u)) == vec3u(0x7f800000u);
  if (any(badO) || any(badD) || !(tmax > 0.0)) { return hit; }
  let id = safeInv(d); let oid = o * id;
  var stack: array<u32, 48>;
  var sp = 0u;
  var node = 0u;
  loop {
    let a = tlas[node * 4u]; let b = tlas[node * 4u + 1u]; let c = tlas[node * 4u + 2u]; let e = tlas[node * 4u + 3u];
    hit.steps += 1u;
    if (hit.steps > RT_MAX_STEPS) { break; }
    var c0 = bitcast<u32>(a.w); var c1 = bitcast<u32>(b.w);
    var d0 = slab(a.xyz, b.xyz, oid, id, hit.t);
    var d1 = slab(c.xyz, e.xyz, oid, id, hit.t);
    if (d1 < d0) { let td = d0; d0 = d1; d1 = td; let tc = c0; c0 = c1; c1 = tc; }
    var next = NONE;
    for (var j = 0u; j < 2u; j++) {
      let c = select(c0, c1, j == 1u);
      if (select(d0, d1, j == 1u) >= hit.t) { continue; }
      if ((c & 0x80000000u) != 0u) { if (traceInstance(c & 0x7fffffffu, o, d, &hit, anyHit, mask)) { return hit; } }
      else if (next == NONE) { next = c; }
      else if (sp < 48u) { stack[sp] = c; sp += 1u; }
    }
    if (next == NONE) {
      if (sp == 0u) { break; }
      sp -= 1u; node = stack[sp];
    } else { node = next; }
  }
  return hit;
}

fn unpackN(u: u32) -> vec3f {
  let p = unpack2x16snorm(u);
  var n = vec3f(p, 1.0 - abs(p.x) - abs(p.y));
  let t = max(-n.z, 0.0);
  n.x += select(t, -t, n.x >= 0.0); n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}
fn packN(n: vec3f) -> u32 {
  let l = abs(n.x) + abs(n.y) + abs(n.z);
  var p = n.xy / max(l, 1e-20);
  if (n.z < 0.0) { p = (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)); }
  return pack2x16snorm(p);
}
fn hitNormal(h: Hit, d: vec3f) -> vec3f {
  let k = h.tri;
  let w0 = tris[k * 3u]; let w1 = tris[k * 3u + 1u]; let w2 = tris[k * 3u + 2u];
  let b = h.inst * ${RT_INST_VEC4}u;
  let r0 = inst[b].xyz; let r1 = inst[b + 1u].xyz; let r2 = inst[b + 2u].xyz;
  var n = unpackN(bitcast<u32>(w0.w)) * (1.0 - h.u - h.v) + unpackN(bitcast<u32>(w1.w)) * h.u + unpackN(bitcast<u32>(w2.w)) * h.v;
  if (dot(n, n) < 1e-8) { n = cross(w1.xyz, w2.xyz); }
  return normalize(r0 * n.x + r1 * n.y + r2 * n.z);
}
fn geomNormal(h: Hit) -> vec3f {
  let k = h.tri;
  let b = h.inst * ${RT_INST_VEC4}u;
  let n = cross(tris[k * 3u + 1u].xyz, tris[k * 3u + 2u].xyz);
  return normalize(inst[b].xyz * n.x + inst[b + 1u].xyz * n.y + inst[b + 2u].xyz * n.z);
}

fn hash(x: u32) -> u32 { var h = x * 747796405u + 2891336453u; h = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u; return (h >> 22u) ^ h; }
fn rand(s: ptr<function, u32>) -> f32 { *s = hash(*s); return f32(*s >> 8u) / 16777216.0; }
fn basis(n: vec3f) -> mat3x3f {
  let sg = select(-1.0, 1.0, n.z >= 0.0);
  let a = -1.0 / (sg + n.z); let b = n.x * n.y * a;
  return mat3x3f(vec3f(1.0 + sg * n.x * n.x * a, sg * b, -sg * n.x), vec3f(b, sg + n.y * n.y * a, -n.y), n);
}
fn cosineDir2(n: vec3f, r1: f32, r2: f32) -> vec3f {
  let phi = 6.2831853 * r1; let r = sqrt(r2);
  return normalize(basis(n) * vec3f(r * cos(phi), r * sin(phi), sqrt(max(0.0, 1.0 - r2))));
}
fn cosineDir(n: vec3f, s: ptr<function, u32>) -> vec3f { let r1 = rand(s); let r2 = rand(s); return cosineDir2(n, r1, r2); }
fn coneDir(axis: vec3f, cosMax: f32, r1: f32, r2: f32) -> vec3f {
  let c = 1.0 - r2 * (1.0 - cosMax); let s = sqrt(max(0.0, 1.0 - c * c)); let phi = 6.2831853 * r1;
  return normalize(basis(axis) * vec3f(s * cos(phi), s * sin(phi), c));
}
`;

export const RT_TRACE_WGSL = /* wgsl */`
struct TraceParams { camPos: vec4f, fwd: vec4f, right: vec4f, up: vec4f, sun: vec4f, misc: vec4u, view: vec4f };
@group(0) @binding(0) var<uniform> P: TraceParams;
${RT_CORE_WGSL}
@group(0) @binding(9) var<storage, read_write> hits: array<vec4u>;
@group(0) @binding(10) var outTex: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(11) var<storage, read_write> rayCount: array<atomic<u32>>;

fn heat(x: f32) -> vec3f {
  let t = clamp(x, 0.0, 1.0);
  return clamp(vec3f(1.5 - abs(4.0 * t - 3.0), 1.5 - abs(4.0 * t - 2.0), 1.5 - abs(4.0 * t - 1.0)), vec3f(0.0), vec3f(1.0));
}

var<workgroup> wcount: atomic<u32>;
fn countRays(li: u32, traced: bool) {
  if (li == 0u) { atomicStore(&wcount, 0u); }
  workgroupBarrier();
  if (traced) { atomicAdd(&wcount, 1u); }
  workgroupBarrier();
  if (li == 0u) { atomicAdd(&rayCount[0], atomicLoad(&wcount)); }
}

@compute @workgroup_size(8, 8) fn primary(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32) {
  let w = u32(P.right.w); let hgt = u32(P.up.w);
  let inside = gid.x < w && gid.y < hgt;
  var h: Hit;
  var d = vec3f(0.0, 0.0, 1.0);
  if (inside) {
    let ndc = vec2f((f32(gid.x) + 0.5) / f32(w) * 2.0 - 1.0, 1.0 - (f32(gid.y) + 0.5) / f32(hgt) * 2.0);
    d = normalize(P.fwd.xyz + P.right.xyz * (ndc.x * P.camPos.w * P.fwd.w) + P.up.xyz * (ndc.y * P.camPos.w));
    h = traceScene(P.camPos.xyz, d, INF, false, 2u);
  }
  countRays(li, inside);
  if (!inside) { return; }
  let pix = gid.y * w + gid.x;
  let mode = P.misc.z;
  var col = vec3f(0.0);
  if (h.inst == NONE) {
    hits[pix] = vec4u(0u, 0u, 0u, NONE);
    col = select(vec3f(0.08), vec3f(0.06, 0.07, 0.09), mode == 1u);
  } else {
    let n = hitNormal(h, d);
    let p = P.camPos.xyz + d * h.t;
    var gn = geomNormal(h);
    if (dot(gn, d) > 0.0) { gn = -gn; }
    hits[pix] = vec4u(bitcast<vec3u>(p + gn * (0.0005 + h.t * 2e-5)), packN(select(n, -n, dot(n, gn) < 0.0)));
    if (mode == 0u) { col = n * 0.5 + 0.5; }
    else if (mode == 1u) { let z = h.t * dot(d, P.fwd.xyz); col = vec3f(1.0 - clamp(log2(1.0 + z) / log2(1.0 + P.view.y), 0.0, 1.0)); }
  }
  if (mode == 2u) { col = heat(f32(h.steps) / P.view.x); }
  if (mode <= 2u) { textureStore(outTex, vec2u(gid.xy), vec4f(col, 1.0)); }
}

@compute @workgroup_size(8, 8) fn secondary(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32) {
  let w = u32(P.right.w); let hgt = u32(P.up.w);
  let inside = gid.x < w && gid.y < hgt;
  let pix = gid.y * w + gid.x;
  var rec = vec4u(0u, 0u, 0u, NONE);
  if (inside) { rec = hits[pix]; }
  let valid = inside && rec.w != NONE;
  let kind = P.misc.w;
  let rays = max(P.misc.y, 1u);
  var seed = hash(pix * 1973u + u32(P.view.w) * 9277u);
  var acc = 0.0;
  var traced = false;
  if (valid) {
    let p = bitcast<vec3f>(rec.xyz); let n = unpackN(rec.w);
    for (var r = 0u; r < rays; r++) {
      var dir: vec3f; var tmax = INF; var any = true; var mask = 2u;
      if (kind == 3u) { dir = normalize(P.sun.xyz); mask = 1u; }
      else { dir = cosineDir(n, &seed); }
      if (kind == 2u) { tmax = P.sun.w; }
      if (kind == 1u) { any = false; }
      if (kind == 3u && dot(dir, n) <= 0.0) { continue; }
      traced = true;
      let h = traceScene(p, dir, tmax, any, mask);
      if (h.inst == NONE) { acc += 1.0; }
    }
    acc = acc / f32(rays);
  }
  countRays(li, traced);
  if (!inside) { return; }
  let mode = P.misc.z;
  if (mode == 3u || mode == 4u) {
    var col = vec3f(select(0.0, acc, valid));
    if (!valid) { col = vec3f(0.06, 0.07, 0.09); }
    textureStore(outTex, vec2u(gid.xy), vec4f(col, 1.0));
  }
}
`;

export const rtHookWGSL = (material, hook) => /* wgsl */`
${material}
struct SkinJob { triBase: u32, triCount: u32, nodeBase: u32, srcVert: u32, srcTri: u32, srcParent: u32, srcLeaf: u32, leafCount: u32, palette: u32, stride: u32, jointsAt: u32, weightsAt: u32, counterBase: u32, nodeCount: u32, pad0: u32, pad1: u32 };
struct HookParams { origin: vec4f, wind: vec4f, info: vec4u };
@group(0) @binding(0) var<storage, read> jobs: array<SkinJob>;
@group(0) @binding(1) var<storage, read> instances: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> verts: array<f32>;
@group(0) @binding(3) var<storage, read> srcTris: array<vec4u>;
@group(0) @binding(5) var<storage, read_write> tris: array<vec4f>;
@group(0) @binding(8) var<uniform> hp: HookParams;
fn renderOrigin() -> vec3f { return hp.origin.xyz; }
${hook}
fn packN(n: vec3f) -> u32 {
  let l = abs(n.x) + abs(n.y) + abs(n.z);
  var p = n.xy / max(l, 1e-20);
  if (n.z < 0.0) { p = (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)); }
  return pack2x16snorm(p);
}
struct Bent { p: vec3f, n: vec3f };
fn windOffset(wp: vec3f, origin: vec3f, weight: f32, t: f32) -> vec3f {
  if (weight <= 0.0 || mat.extra.y <= 0.0) { return vec3f(0.0); }
  let dir = vec3f(hp.wind.x, 0.0, hp.wind.y);
  let phase = dot(origin.xz + hp.origin.xz, vec2f(0.21, 0.17));
  let sway = sin(t * 1.1 + phase) * 0.6 + sin(t * 2.3 + phase * 1.7) * 0.3 + hp.wind.w;
  let flutter = sin(t * 7.0 + dot(wp + hp.origin.xyz, vec3f(2.1, 1.7, 2.9))) * 0.12;
  let s = hp.wind.z * mat.extra.y * weight;
  return (dir * (0.5 + sway * 0.5) + vec3f(flutter, flutter * 0.4, flutter * 0.7)) * s;
}
fn bendVertex(J: SkinJob, vi: u32, m: mat4x4f, r0: vec3f, r1: vec3f, r2: vec3f) -> Bent {
  let o = J.srcVert + vi * J.stride;
  let p = vec3f(verts[o], verts[o + 1u], verts[o + 2u]);
  let nn = vec3f(verts[o + 3u], verts[o + 4u], verts[o + 5u]);
  let uv = vec2f(verts[o + 6u], verts[o + 7u]);
  let origin = m[3].xyz;
  let t = hp.origin.w;
  var w0 = (m * vec4f(p, 1.0)).xyz;
  w0 += windOffset(w0, origin, verts[o + 11u], t);
  let wp = userVertex(w0, p, nn, uv, origin, t) - origin;
  var b: Bent;
  b.p = vec3f(dot(r0, wp), dot(r1, wp), dot(r2, wp));
  b.n = nn;
  return b;
}

fn restPos(J: SkinJob, vi: u32) -> vec3f { let o = J.srcVert + vi * J.stride; return vec3f(verts[o], verts[o + 1u], verts[o + 2u]); }
fn turn(v: vec3f, a: vec3f, b: vec3f) -> vec3f {
  let c = dot(a, b);
  if (c < -0.999) { return -v; }
  let k = cross(a, b);
  return normalize(v * c + cross(k, v) + k * dot(k, v) / (1.0 + c));
}

@compute @workgroup_size(64) fn hookTris(@builtin(global_invocation_id) gid: vec3u) {
  let J = jobs[gid.y + hp.info.x];
  let i = gid.x;
  if (i >= J.triCount) { return; }
  var m = instances[J.palette];
  m[0].w = 0.0; m[1].w = 0.0; m[2].w = 0.0; m[3].w = 1.0;
  let a = m[0].xyz; let bb = m[1].xyz; let c = m[2].xyz;
  let c0 = cross(bb, c); let det = dot(a, c0);
  if (abs(det) < 1e-30) { return; }
  let id = 1.0 / det;
  let r0 = c0 * id; let r1 = cross(c, a) * id; let r2 = cross(a, bb) * id;
  let ids = srcTris[J.srcTri + i];
  var va = bendVertex(J, ids.x, m, r0, r1, r2); var vb = bendVertex(J, ids.y, m, r0, r1, r2); var vc = bendVertex(J, ids.z, m, r0, r1, r2);
  let ra = restPos(J, ids.x); let fr = cross(restPos(J, ids.y) - ra, restPos(J, ids.z) - ra);
  let fd = cross(vb.p - va.p, vc.p - va.p);
  if (dot(fr, fr) > 1e-24 && dot(fd, fd) > 1e-24) {
    let a = normalize(fr); let b = normalize(fd);
    va.n = turn(va.n, a, b); vb.n = turn(vb.n, a, b); vc.n = turn(vc.n, a, b);
  }
  let k = (J.triBase + i) * 3u;
  tris[k] = vec4f(va.p, bitcast<f32>(packN(va.n)));
  tris[k + 1u] = vec4f(vb.p - va.p, bitcast<f32>(packN(vb.n)));
  tris[k + 2u] = vec4f(vc.p - va.p, bitcast<f32>(packN(vc.n)));
}
`;

export const RT_SKIN_WGSL = /* wgsl */`
struct SkinJob { triBase: u32, triCount: u32, nodeBase: u32, srcVert: u32, srcTri: u32, srcParent: u32, srcLeaf: u32, leafCount: u32, palette: u32, stride: u32, jointsAt: u32, weightsAt: u32, counterBase: u32, nodeCount: u32, pad0: u32, pad1: u32 };
@group(0) @binding(0) var<storage, read> jobs: array<SkinJob>;
@group(0) @binding(1) var<storage, read> palette: array<vec4f>;
@group(0) @binding(2) var<storage, read> verts: array<f32>;
@group(0) @binding(3) var<storage, read> srcTris: array<vec4u>;
@group(0) @binding(4) var<storage, read> links: array<u32>;
@group(0) @binding(5) var<storage, read_write> tris: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> nodes: array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> counters: array<atomic<u32>>;

fn packN(n: vec3f) -> u32 {
  let l = abs(n.x) + abs(n.y) + abs(n.z);
  var p = n.xy / max(l, 1e-20);
  if (n.z < 0.0) { p = (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)); }
  return pack2x16snorm(p);
}
struct Skinned { p: vec3f, n: vec3f };
fn skinVertex(J: SkinJob, vi: u32) -> Skinned {
  let o = J.srcVert + vi * J.stride;
  let p = vec4f(verts[o], verts[o + 1u], verts[o + 2u], 1.0);
  let nn = vec3f(verts[o + 3u], verts[o + 4u], verts[o + 5u]);
  let j = vec4u(vec4f(verts[o + J.jointsAt], verts[o + J.jointsAt + 1u], verts[o + J.jointsAt + 2u], verts[o + J.jointsAt + 3u]) + 0.5);
  let w = vec4f(verts[o + J.weightsAt], verts[o + J.weightsAt + 1u], verts[o + J.weightsAt + 2u], verts[o + J.weightsAt + 3u]);
  let i = (j + vec4u(J.palette)) * 3u;
  let r0 = palette[i.x] * w.x + palette[i.y] * w.y + palette[i.z] * w.z + palette[i.w] * w.w;
  let r1 = palette[i.x + 1u] * w.x + palette[i.y + 1u] * w.y + palette[i.z + 1u] * w.z + palette[i.w + 1u] * w.w;
  let r2 = palette[i.x + 2u] * w.x + palette[i.y + 2u] * w.y + palette[i.z + 2u] * w.z + palette[i.w + 2u] * w.w;
  var s: Skinned;
  s.p = vec3f(dot(r0, p), dot(r1, p), dot(r2, p));
  s.n = normalize(vec3f(dot(r0.xyz, nn), dot(r1.xyz, nn), dot(r2.xyz, nn)) + vec3f(1e-12));
  return s;
}

@compute @workgroup_size(64) fn skinTris(@builtin(global_invocation_id) gid: vec3u) {
  let J = jobs[gid.y];
  let i = gid.x;
  if (i >= J.triCount) { return; }
  let ids = srcTris[J.srcTri + i];
  let a = skinVertex(J, ids.x); let b = skinVertex(J, ids.y); let c = skinVertex(J, ids.z);
  let k = (J.triBase + i) * 3u;
  tris[k] = vec4f(a.p, bitcast<f32>(packN(a.n)));
  tris[k + 1u] = vec4f(b.p - a.p, bitcast<f32>(packN(b.n)));
  tris[k + 2u] = vec4f(c.p - a.p, bitcast<f32>(packN(c.n)));
}

fn storeBox(node: u32, lo: vec3f, hi: vec3f) {
  let o = node * 8u;
  atomicStore(&nodes[o], bitcast<u32>(lo.x)); atomicStore(&nodes[o + 1u], bitcast<u32>(lo.y)); atomicStore(&nodes[o + 2u], bitcast<u32>(lo.z));
  atomicStore(&nodes[o + 4u], bitcast<u32>(hi.x)); atomicStore(&nodes[o + 5u], bitcast<u32>(hi.y)); atomicStore(&nodes[o + 6u], bitcast<u32>(hi.z));
}
fn loadLo(node: u32) -> vec3f { let o = node * 8u; return vec3f(bitcast<f32>(atomicLoad(&nodes[o])), bitcast<f32>(atomicLoad(&nodes[o + 1u])), bitcast<f32>(atomicLoad(&nodes[o + 2u]))); }
fn loadHi(node: u32) -> vec3f { let o = node * 8u + 4u; return vec3f(bitcast<f32>(atomicLoad(&nodes[o])), bitcast<f32>(atomicLoad(&nodes[o + 1u])), bitcast<f32>(atomicLoad(&nodes[o + 2u]))); }

@compute @workgroup_size(64) fn skinRefit(@builtin(global_invocation_id) gid: vec3u) {
  let J = jobs[gid.y];
  let li = gid.x;
  if (li >= J.leafCount) { return; }
  var node = links[J.srcLeaf + li];
  let first = atomicLoad(&nodes[(J.nodeBase + node) * 8u + 3u]);
  let count = atomicLoad(&nodes[(J.nodeBase + node) * 8u + 7u]);
  var lo = vec3f(3.0e38); var hi = vec3f(-3.0e38);
  for (var k = first; k < first + count; k++) {
    let v0 = tris[k * 3u].xyz; let v1 = v0 + tris[k * 3u + 1u].xyz; let v2 = v0 + tris[k * 3u + 2u].xyz;
    lo = min(lo, min(v0, min(v1, v2))); hi = max(hi, max(v0, max(v1, v2)));
  }
  storeBox(J.nodeBase + node, lo, hi);
  loop {
    if (node == 0u) { return; }
    let parent = links[J.srcParent + node];
    let seen = atomicAdd(&counters[J.counterBase + parent], 1u);
    if (seen == 0u) { return; }
    let c = atomicLoad(&nodes[(J.nodeBase + parent) * 8u + 3u]) - J.nodeBase;
    lo = min(loadLo(J.nodeBase + c), loadLo(J.nodeBase + c + 1u)); hi = max(loadHi(J.nodeBase + c), loadHi(J.nodeBase + c + 1u));
    storeBox(J.nodeBase + parent, lo, hi);
    node = parent;
  }
}
`;

export const RT_BLIT_WGSL = /* wgsl */`
struct Blit { split: vec4f };
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> B: Blit;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: VO; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o;
}
@fragment fn fs(v: VO) -> @location(0) vec4f {
  let x = v.pos.x;
  if (x < B.split.x - 1.0) { discard; }
  if (x < B.split.x + 1.0) { return vec4f(1.0, 1.0, 1.0, 1.0); }
  return vec4f(textureSampleLevel(src, samp, v.uv, 0.0).rgb, 1.0);
}
`;
