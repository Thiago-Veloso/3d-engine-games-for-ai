import { RT_CORE_WGSL } from './raytrace.js';

export const RT_LIGHT_PARAMS = /* wgsl */`
struct LP { invViewProj: mat4x4f, prevViewProj: mat4x4f, camPos: vec4f, fwd: vec4f, sun: vec4f, size: vec4f, ao: vec4f, misc: vec4u, view: vec4f, jit: vec4f, prevInv: mat4x4f, prevCam: vec4f, prevFwd: vec4f, local: vec4u, localN: vec4u };
@group(0) @binding(0) var<uniform> P: LP;
`;

export const RT_LIGHT_COMMON = /* wgsl */`
fn octN(u: u32) -> vec3f {
  let p = unpack2x16snorm(u);
  var n = vec3f(p, 1.0 - abs(p.x) - abs(p.y));
  let t = max(-n.z, 0.0);
  n.x += select(t, -t, n.x >= 0.0); n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}
fn worldAt(full: vec2f, z: f32) -> vec3f {
  let ndc = vec2f(full.x / P.size.x * 2.0 - 1.0, 1.0 - full.y / P.size.y * 2.0);
  let a = P.invViewProj * vec4f(ndc, 1.0, 1.0);
  let dir = normalize(a.xyz / a.w - P.camPos.xyz);
  return P.camPos.xyz + dir * (z / max(dot(dir, P.fwd.xyz), 1e-4));
}
fn prevWorldAt(full: vec2f, z: f32) -> vec3f {
  let ndc = vec2f(full.x / P.size.x * 2.0 - 1.0, 1.0 - full.y / P.size.y * 2.0);
  let a = P.prevInv * vec4f(ndc, 1.0, 1.0);
  let dir = normalize(a.xyz / a.w - P.prevCam.xyz);
  return P.prevCam.xyz + dir * (z / max(dot(dir, P.prevFwd.xyz), 1e-4));
}
fn planeW(p: vec3f, n: vec3f, q: vec3f, tol: f32) -> f32 { return max(0.0, 1.0 - abs(dot(q - p, n)) / tol); }
fn finite4(v: vec4f) -> vec4f { return select(vec4f(0.0), v, (bitcast<vec4u>(v) & vec4u(0x7f800000u)) != vec4u(0x7f800000u)); }
`;

export const RT_LIGHT_TRACE_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
${RT_CORE_WGSL}
@group(0) @binding(9) var linDepth: texture_2d<f32>;
@group(0) @binding(10) var gbuf: texture_2d<f32>;
@group(0) @binding(11) var rawOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(12) var geoOut: texture_storage_2d<rgba32float, write>;
@group(0) @binding(13) var localOut: texture_storage_2d<rgba16float, write>;
struct LLight { posRange: vec4f, colorInt: vec4f, dirCos: vec4f, params: vec4f };
@group(0) @binding(14) var<storage, read> llights: array<LLight>;
${RT_LIGHT_COMMON}
fn rnd2(t: vec2u, k: u32) -> vec2f {
  let h = hash((t.x * 73856093u) ^ (t.y * 19349663u) ^ (k * 83492791u));
  let base = vec2f(f32(h & 0xffffu), f32(h >> 16u)) / 65536.0;
  let f = f32(u32(P.view.w) % 4096u);
  return fract(base + f * vec2f(0.7548776662, 0.5698402910));
}

fn geoNormal(full: vec2u, z: f32, p: vec3f, V: vec3f) -> vec3f {
  let mx = vec2i(i32(P.size.x) - 1, i32(P.size.y) - 1);
  let c = vec2i(full);
  let xa = clamp(c + vec2i(-1, 0), vec2i(0), mx); let xb = clamp(c + vec2i(1, 0), vec2i(0), mx);
  let ya = clamp(c + vec2i(0, -1), vec2i(0), mx); let yb = clamp(c + vec2i(0, 1), vec2i(0), mx);
  let zxa = textureLoad(linDepth, xa, 0).r; let zxb = textureLoad(linDepth, xb, 0).r;
  let zya = textureLoad(linDepth, ya, 0).r; let zyb = textureLoad(linDepth, yb, 0).r;
  let ux = select(xb, xa, abs(zxa - z) < abs(zxb - z)); let uz = select(zxb, zxa, abs(zxa - z) < abs(zxb - z));
  let vy = select(yb, ya, abs(zya - z) < abs(zyb - z)); let vz = select(zyb, zya, abs(zya - z) < abs(zyb - z));
  let dx = (worldAt(vec2f(ux) + 0.5, uz) - p) * f32(ux.x - c.x);
  let dy = (worldAt(vec2f(vy) + 0.5, vz) - p) * f32(vy.y - c.y);
  var g = cross(dy, dx);
  if (dot(g, g) < 1e-20) { return vec3f(0.0); }
  g = normalize(g);
  return select(-g, g, dot(g, V) >= 0.0);
}

@compute @workgroup_size(8, 8) fn trace(@builtin(global_invocation_id) gid: vec3u) {
  let tw = u32(P.size.z); let th = u32(P.size.w);
  if (gid.x >= tw || gid.y >= th) { return; }
  let t = gid.xy;
  let full = min(vec2u((vec2f(t) + P.jit.xy) * vec2f(P.size.x / P.size.z, P.size.y / P.size.w)), vec2u(u32(P.size.x) - 1u, u32(P.size.y) - 1u));
  let z = textureLoad(linDepth, full, 0).r;
  if (!(z > 0.0) || z > 60000.0) {
    textureStore(rawOut, t, vec4f(1.0, 1.0, -1.0, 0.0));
    textureStore(geoOut, t, vec4f(-1.0, 0.0, f32(full.x), f32(full.y)));
    if (P.localN.x > 0u) { textureStore(localOut, t, vec4f(1.0)); }
    return;
  }
  let gb = textureLoad(gbuf, full, 0);
  let n = normalize(gb.xyz * 2.0 - 1.0);
  let p = worldAt(vec2f(full) + 0.5, z);
  let pw = z * P.camPos.w;
  let V = normalize(P.camPos.xyz - p);
  var ao = 1.0; var vis = 1.0; var blocker = -1.0;
  let flags = P.misc.w;
  let L = P.sun.xyz;
  let side = select(-1.0, 1.0, dot(n, L) >= 0.0);
  let ng = geoNormal(full, z, p, V);
  let terminator = select(0u, 512u, side > 0.0 && dot(ng, L) < 0.05);
  let oS = p + n * side * (pw * 1.5 + 0.002) + V * pw * 0.5;
  let oA = p + n * (pw * 1.5 + 0.002) + V * pw * 0.5;
  let sRays = select(0u, max(P.misc.y, 1u), (flags & 1u) != 0u);
  let aRays = select(0u, max(P.misc.z, 1u), (flags & 2u) != 0u);
  var occ = 0.0; var bsum = 0.0; var aocc = 0.0;
  var lvis = vec4f(1.0);
  let lRays = P.localN.x;
  for (var r = 0u; r < sRays + aRays + lRays; r++) {
    let isS = r < sRays;
    let isL = r >= sRays + aRays;
    let k = select(r - sRays, r, isS);
    let u = rnd2(t, select(k * 2u + 101u, k * 2u, isS));
    var d = select(cosineDir2(n, u.x, u.y), coneDir(L, P.sun.w, u.x, u.y), isS);
    var reach = select(P.ao.x * sqrt(max(rnd2(t, k * 2u + 102u).x, 1e-3)), P.ao.w, isS);
    var o = select(oA, oS, isS);
    var mask = select(2u, 64u | terminator, isS);
    var li = 0u;
    if (isL) {
      li = r - sRays - aRays;
      let lt = llights[P.local[li]];
      let toC = lt.posRange.xyz - p;
      let dc = length(toC);
      if (dc >= lt.posRange.w || dc < 1e-4) { continue; }
      let Lc = toC / dc;
      let ul = rnd2(t, li * 2u + 301u);
      let B = basis(Lc);
      let rr = lt.params.w * sqrt(ul.x); let ph = 6.2831853 * ul.y;
      let q = lt.posRange.xyz + (B[0] * cos(ph) + B[1] * sin(ph)) * rr;
      let toQ = q - p;
      let dq = length(toQ);
      d = toQ / max(dq, 1e-5);
      let sl = select(-1.0, 1.0, dot(n, d) >= 0.0);
      o = p + n * sl * (pw * 1.5 + 0.002) + V * pw * 0.5;
      reach = max(dq - 0.02 - lt.params.w * 0.5, 0.0);
      mask = 1u;
      if (reach <= 0.0) { continue; }
    }
    let h = traceScene(o, d, reach, true, mask);
    if (h.inst != NONE) { if (isL) { lvis[li] = 0.0; } else if (isS) { occ += 1.0; bsum += h.t; } else { aocc += 1.0; } }
  }
  if (lRays > 0u) { textureStore(localOut, t, lvis); }
  if (sRays > 0u) { vis = 1.0 - occ / f32(sRays); if (occ > 0.0) { blocker = bsum / occ; } }
  if (aRays > 0u) { ao = 1.0 - aocc / f32(aRays); }
  textureStore(rawOut, t, vec4f(ao, vis, blocker, 1.0));
  textureStore(geoOut, t, vec4f(z, bitcast<f32>(packN(n)), f32(full.x), f32(full.y)));
}
`;

export const RT_LIGHT_TEMPORAL_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(13) var rawTex: texture_2d<f32>;
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(15) var geoPrev: texture_2d<f32>;
@group(0) @binding(16) var histPrev: texture_2d<f32>;
@group(0) @binding(17) var velTex: texture_2d<f32>;
@group(0) @binding(18) var histOut: texture_storage_2d<rgba16float, write>;
${RT_LIGHT_COMMON}

@compute @workgroup_size(8, 8) fn temporal(@builtin(global_invocation_id) gid: vec3u) {
  let tw = i32(P.size.z); let th = i32(P.size.w);
  let t = vec2i(gid.xy);
  if (t.x >= tw || t.y >= th) { return; }
  let raw = textureLoad(rawTex, t, 0);
  let g = textureLoad(geoCur, t, 0);
  if (g.x <= 0.0) { textureStore(histOut, t, vec4f(1.0, 1.0, -1.0, 0.0)); return; }
  let n = octN(bitcast<u32>(g.y));
  let full = g.zw + 0.5;
  let p = worldAt(full, g.x);
  let c = P.prevViewProj * vec4f(p, 1.0);
  var prevUV = vec2f(c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5);
  if ((P.misc.w & 4u) != 0u) { prevUV = full / P.size.xy - textureLoad(velTex, vec2i(g.zw), 0).xy; }
  let zExp = c.w;
  let tolT = 2.0 * g.x * P.camPos.w * P.size.y / P.size.w + 0.002;
  var hist = vec4f(0.0); var wsum = 0.0;
  if ((P.misc.w & 8u) == 0u && c.w > 0.0) {
    let tp = vec2f(t) + (prevUV - full / P.size.xy) * vec2f(f32(tw), f32(th));
    let b = vec2i(floor(tp)); let fr = tp - floor(tp);
    for (var k = 0; k < 4; k++) {
      let o = vec2i(k & 1, k >> 1);
      let q = b + o;
      if (q.x < 0 || q.y < 0 || q.x >= tw || q.y >= th) { continue; }
      let gp = textureLoad(geoPrev, q, 0);
      if (gp.x <= 0.0 || dot(octN(bitcast<u32>(gp.y)), n) < 0.8) { continue; }
      if (abs(gp.x - zExp) > 0.04 * zExp + 0.02 && planeW(p, n, prevWorldAt(gp.zw + 0.5, gp.x), tolT) <= 0.0) { continue; }
      let w = select(1.0 - fr.x, fr.x, o.x == 1) * select(1.0 - fr.y, fr.y, o.y == 1);
      if (w <= 0.0) { continue; }
      hist += textureLoad(histPrev, q, 0) * w; wsum += w;
    }
  }
  var lo = raw.xy; var hi = raw.xy;
  var sm = vec3f(0.0); var sw = 0.0; var bs = 0.0; var bw = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(t + vec2i(x, y), vec2i(0), vec2i(tw - 1, th - 1));
    let rq = textureLoad(rawTex, q, 0);
    if (rq.w <= 0.0) { continue; }
    lo = min(lo, rq.xy); hi = max(hi, rq.xy);
    let gq = textureLoad(geoCur, q, 0);
    let w = max(max(0.0, 1.0 - abs(gq.x - g.x) / (0.02 * g.x + 0.02)), planeW(p, n, worldAt(gq.zw + 0.5, gq.x), tolT)) * pow(max(dot(octN(bitcast<u32>(gq.y)), n), 0.0), 8.0);
    sm += vec3f(rq.xy, 1.0) * w; sw += w;
    if (rq.z >= 0.0) { bs += rq.z * w; bw += w; }
  } }
  var out = raw;
  out.w = 1.0;
  if (sw > 1e-3) { out = vec4f(sm.xy / sw, select(-1.0, bs / max(bw, 1e-6), bw > 1e-3), 1.0); }
  if (wsum > 0.05) {
    hist /= wsum;
    let len = min(hist.w + 1.0, P.fwd.w);
    let a = 1.0 / len;
    let hc = clamp(hist.xy, lo - 0.15, hi + 0.15);
    out = vec4f(mix(hc, raw.xy, a), hist.z, len);
    if (raw.z >= 0.0) { out.z = select(mix(hist.z, raw.z, max(a, 0.25)), raw.z, hist.z < 0.0); }
  }
  textureStore(histOut, t, finite4(out));
}
`;

export const RT_LIGHT_RESOLVE_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(9) var linDepth: texture_2d<f32>;
@group(0) @binding(10) var gbuf: texture_2d<f32>;
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(19) var histTex: texture_2d<f32>;
@group(0) @binding(20) var gtao: texture_2d<f32>;
@group(0) @binding(21) var samp: sampler;
@group(0) @binding(22) var lightOut: texture_storage_2d<rgba16float, write>;
${RT_LIGHT_COMMON}

fn gather(tc: vec2f, z: f32, n: vec3f, radius: f32, ch: u32, rot: f32, tw: i32, th: i32, p: vec3f, tol: f32) -> vec2f {
  var acc = 0.0; var wsum = 0.0;
  let base = vec2i(floor(tc - 0.5)); let fr = tc - 0.5 - floor(tc - 0.5);
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1);
    let q = clamp(base + o, vec2i(0), vec2i(tw - 1, th - 1));
    let g = textureLoad(geoCur, q, 0);
    if (g.x <= 0.0) { continue; }
    let wb = select(1.0 - fr.x, fr.x, o.x == 1) * select(1.0 - fr.y, fr.y, o.y == 1) + 0.05;
    let wz = max(max(0.0, 1.0 - abs(g.x - z) / (0.015 * z + 0.01)), planeW(p, n, worldAt(g.zw + 0.5, g.x), tol));
    let wn = pow(max(dot(octN(bitcast<u32>(g.y)), n), 0.0), 8.0);
    let w = wb * wz * wn;
    acc += textureLoad(histTex, q, 0)[ch] * w; wsum += w;
  }
  if (radius > 0.75) {
    let taps = 12;
    for (var i = 0; i < taps; i++) {
      let fi = f32(i) + 0.5;
      let r = sqrt(fi / f32(taps)) * radius;
      let a = fi * 2.39996323 + rot;
      let off = vec2f(cos(a), sin(a)) * r;
      let q = clamp(vec2i(floor(tc + off)), vec2i(0), vec2i(tw - 1, th - 1));
      let g = textureLoad(geoCur, q, 0);
      if (g.x <= 0.0) { continue; }
      let d2 = dot(off, off) / (radius * radius);
      let wz = max(max(0.0, 1.0 - abs(g.x - z) / (0.02 * z * (1.0 + r * 0.25) + 0.01)), planeW(p, n, worldAt(g.zw + 0.5, g.x), tol * (1.0 + r * 0.25)));
      let wn = pow(max(dot(octN(bitcast<u32>(g.y)), n), 0.0), 8.0);
      let w = exp(-2.0 * d2) * wz * wn;
      acc += textureLoad(histTex, q, 0)[ch] * w; wsum += w;
    }
  }
  return vec2f(acc, wsum);
}

@compute @workgroup_size(8, 8) fn resolve(@builtin(global_invocation_id) gid: vec3u) {
  let W = u32(P.size.x); let H = u32(P.size.y);
  if (gid.x >= W || gid.y >= H) { return; }
  let q = gid.xy;
  var ao = 1.0;
  if ((P.misc.w & 16u) != 0u) { ao = textureSampleLevel(gtao, samp, (vec2f(q) + 0.5) / P.size.xy, 0.0).r; }
  let z = textureLoad(linDepth, q, 0).r;
  if (!(z > 0.0) || z > 60000.0) { textureStore(lightOut, q, vec4f(ao, 1.0, 0.0, 1.0)); return; }
  let n = normalize(textureLoad(gbuf, q, 0).xyz * 2.0 - 1.0);
  let tw = i32(P.size.z); let th = i32(P.size.w);
  let scale = vec2f(P.size.z / P.size.x, P.size.w / P.size.y);
  let tc = (vec2f(q) + 0.5) * scale;
  let pwT = z * P.camPos.w / scale.y;
  let pq = worldAt(vec2f(q) + 0.5, z);
  let tolR = 1.5 * pwT + 0.002;
  let rot = fract(52.9829189 * fract(dot(vec2f(q), vec2f(0.06711056, 0.00583715)) + f32(u32(P.view.w) % 64u) * 0.618034)) * 6.2831853;
  let center = textureLoad(histTex, clamp(vec2i(tc), vec2i(0), vec2i(tw - 1, th - 1)), 0);
  let len = max(center.w, 1.0);
  var vis = 1.0;
  if ((P.misc.w & 1u) != 0u) {
    var blocker = center.z;
    for (var k = 0; k < 4; k++) {
      let o = vec2i(select(-2, 2, (k & 1) == 1), select(-2, 2, (k & 2) == 2));
      let b = textureLoad(histTex, clamp(vec2i(tc) + o, vec2i(0), vec2i(tw - 1, th - 1)), 0).z;
      blocker = max(blocker, b);
    }
    var radius = 0.0;
    if (blocker > 0.0) { radius = clamp(blocker * P.ao.z / pwT, 0.0, 16.0) + 1.5 / sqrt(len); }
    if (len < 4.0) { radius = max(radius, 2.5); }
    let s = gather(tc, z, n, radius, 1u, rot, tw, th, pq, tolR);
    vis = select(center.y, s.x / s.y, s.y > 1e-4);
  }
  if ((P.misc.w & 2u) != 0u) {
    let radius = clamp(P.ao.x * 0.35 / pwT, 1.5, 8.0) * max(0.6, 2.0 / sqrt(len + 1.0));
    let s = gather(tc, z, n, radius, 0u, rot + 1.7, tw, th, pq, tolR);
    ao = select(center.x, s.x / s.y, s.y > 1e-4);
  }
  textureStore(lightOut, q, finite4(vec4f(clamp(ao, 0.0, 1.0), clamp(vis, 0.0, 1.0), 0.0, 1.0)));
}
`;
