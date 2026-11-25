import { FRAME, GI_IRR, GI_DIST } from './common.js';
import { RT_CORE_WGSL } from './raytrace.js';

const PARAMS = /* wgsl */`
struct GIP { rot: mat4x4f, misc: vec4u, view: vec4f, opts: vec4f, extra: vec4f, more: vec4f };
@group(1) @binding(0) var<uniform> P: GIP;
@group(1) @binding(9) var<storage, read> sched: array<u32>;
const GI_INDEX = 0x7fffffffu;
fn giFinite(v: vec3f) -> bool { return all((bitcast<vec3u>(v) & vec3u(0x7f800000u)) != vec3u(0x7f800000u)); }
`;

const RAYS = /* wgsl */`
fn giFib(i: f32, n: f32) -> vec3f {
  let phi = 6.2831853 * fract(i * 0.61803398875);
  let ct = 1.0 - (2.0 * i + 1.0) / n;
  let st = sqrt(max(0.0, 1.0 - ct * ct));
  return vec3f(cos(phi) * st, sin(phi) * st, ct);
}
fn giRayDir(i: u32) -> vec3f {
  let fixed = P.misc.w;
  if (i < fixed) { return giFib(f32(i), f32(fixed)); }
  return normalize((P.rot * vec4f(giFib(f32(i - fixed), f32(P.misc.z)), 0.0)).xyz);
}
`;

export const GI_TRACE_WGSL = /* wgsl */`
${FRAME}
${PARAMS}
${RT_CORE_WGSL.replaceAll('@group(0)', '@group(1)')}
@group(1) @binding(10) var<storage, read_write> rays: array<vec4f>;
${RAYS}

struct GM { albedo: vec3f, emissive: vec3f };
fn giMat(h: Hit) -> GM {
  var m: GM;
  let slot = instFlags(h.inst) >> 16u;
  let vc = triColor(h.tri).rgb;
  m.albedo = vc; m.emissive = vec3f(0.0);
  if (slot == 0xffffu) { return m; }
  let c = rtMats[slot * 4u]; let pbr = rtMats[slot * 4u + 1u]; let ex = rtMats[slot * 4u + 2u]; let em = rtMats[slot * 4u + 3u];
  var tex = vec4f(1.0); var glow = 1.0; var metal = clamp(pbr.y, 0.0, 1.0);
  if (em.w > 0.5) {
    let uv = triUV(h.tri, h.u, h.v) * pbr.w;
    let lod = select(2.0, 8.0, ex.x > 0.5);
    tex = textureSampleLevel(rtAtlas, rtSamp, uv, slot, lod);
    let s = textureSampleLevel(rtSurf, rtSamp, uv, slot, lod);
    glow = s.w; metal = clamp(s.z + pbr.y, 0.0, 1.0);
  }
  m.albedo = tex.rgb * c.rgb * vc * (1.0 - metal);
  m.emissive = em.rgb * glow;
  return m;
}
@group(1) @binding(11) var rtSurf: texture_2d_array<f32>;

fn giSky(d: vec3f) -> vec3f {
  if (d.y < 0.0) {
    var down = frame.sunColor.rgb * max(frame.sunDir.y, 0.0) * cloudMean();
    for (var di = 0u; di < u32(frame.dirInfo.x); di++) { down += frame.dirs[di].color.rgb * max(frame.dirs[di].dir.y, 0.0); }
    return frame.sunDir.w * (down * 0.8 + skyIrradiance(vec3f(0.0, 1.0, 0.0))) / PI;
  }
  return skyRadiance(d, 0.0) * frame.sky.z / max(frame.exposure.z, 1e-8);
}

fn giVisible(o: vec3f, d: vec3f, tmax: f32) -> bool { return traceScene(o, d, tmax, true, 1u).inst == NONE; }

fn giDirect(p: vec3f, po: vec3f, N: vec3f, Ng: vec3f, seed0: u32) -> vec3f {
  var E = vec3f(0.0);
  let L = frame.sunDir.xyz;
  let sl = dot(N, L);
  if (sl > 0.0 && dot(Ng, L) > 0.0 && dot(frame.sunColor.rgb, vec3f(1.0)) > 0.0) { if (giVisible(po, L, INF)) { E += frame.sunColor.rgb * sl * cloudSun(p); } }
  for (var di = 0u; di < u32(frame.dirInfo.x); di++) {
    let dl = frame.dirs[di];
    let dn = dot(N, dl.dir.xyz);
    if (dn > 0.0 && dot(Ng, dl.dir.xyz) > 0.0 && dot(dl.color.rgb, vec3f(1.0)) > 0.0) { if (giVisible(po, dl.dir.xyz, INF)) { E += dl.color.rgb * dn * cloudSunAt(p, dl.dir.xyz); } }
  }
  let nl = u32(frame.counts.x);
  if (nl == 0u) { return E; }
  var cand = 0u;
  for (var i = 0u; i < nl; i++) { let t = lights[i].posRange; let q = t.xyz - p; if (dot(q, q) < t.w * t.w && lights[i].colorInt.w > 0.0) { cand += 1u; } }
  let cap = max(u32(P.opts.w), 1u);
  let keep = select(1.0, f32(cap) / f32(max(cand, 1u)), cand > cap);
  var seed = seed0;
  for (var i = 0u; i < nl; i++) {
    let lt = lights[i];
    let toL = lt.posRange.xyz - p;
    let d2 = dot(toL, toL); let r = lt.posRange.w;
    if (d2 >= r * r || lt.colorInt.w <= 0.0) { continue; }
    if (cand > cap && rand(&seed) > keep) { continue; }
    let Ll = toL * inverseSqrt(max(d2, 1e-8));
    let nd = dot(N, Ll);
    if (nd <= 0.0 || dot(Ng, Ll) <= 0.0) { continue; }
    let fall = clamp(1.0 - pow(d2 / (r * r), 2.0), 0.0, 1.0);
    var att = fall * fall / (d2 + 0.3);
    if (lt.params.z > 0.5) { att *= smoothstep(lt.dirCos.w, lt.params.x, dot(-Ll, lt.dirCos.xyz)); }
    if (att <= 0.0) { continue; }
    if (giVisible(po, Ll, sqrt(d2) - 0.02)) { E += lt.colorInt.rgb * lt.colorInt.w * att * nd / keep; }
  }
  return E;
}

@compute @workgroup_size(64) fn trace(@builtin(global_invocation_id) gid: vec3u, @builtin(workgroup_id) wg: vec3u) {
  let slot = wg.y;
  let r = gid.x;
  let total = P.misc.z + P.misc.w;
  if (r >= total || slot >= P.misc.y) { return; }
  let pi = sched[slot] & GI_INDEX;
  let k = giVolOf(pi);
  if (k == GI_NONE) { rays[slot * 256u + r] = vec4f(0.0, 0.0, 0.0, P.view.x); return; }
  var o = giProbePos(giVol(k), pi);
  if (sched[slot] > GI_INDEX) { o = giProbeBase(giVol(k), pi); }
  let d = giRayDir(r);
  let h = traceScene(o, d, P.view.x, false, 2u);
  var res = vec4f(0.0, 0.0, 0.0, P.view.x);
  if (h.inst == NONE) { res = vec4f(giSky(d), P.view.x); }
  else {
    var Ng = geomNormal(h);
    let back = dot(Ng, d) > 0.0;
    if (back && (instFlags(h.inst) & 16u) == 0u) { res = vec4f(0.0, 0.0, 0.0, -h.t * 0.2); }
    else {
      if (back) { Ng = -Ng; }
      var N = hitNormal(h, d);
      if (dot(N, Ng) < 0.0) { N = -N; }
      let p = o + d * h.t;
      let po = p + Ng * (2e-3 + h.t * 1e-4);
      let m = giMat(h);
      var E = giDirect(p, po, N, Ng, hash(pi * 7919u + r * 104729u + u32(P.view.w) * 31337u));
      let g = giSample(p, N, -d, N, false);
      if (g.w < 1.0) {
        var down = frame.sunColor.rgb * max(frame.sunDir.y, 0.0) * cloudMean();
        for (var di = 0u; di < u32(frame.dirInfo.x); di++) { down += frame.dirs[di].color.rgb * max(frame.dirs[di].dir.y, 0.0); }
        let ground = frame.sunDir.w * (down * 0.8 + skyIrradiance(vec3f(0.0, 1.0, 0.0))) * (0.5 - 0.5 * N.y);
        E += (skyIrradiance(N) + ground) * ambientFactor(p) * (1.0 - g.w) * P.more.y;
      }
      E += g.e * P.more.x;
      res = vec4f(m.albedo / PI * E + m.emissive, h.t);
    }
  }
  rays[slot * 256u + r] = res;
}
`;

export const GI_BLEND_WGSL = /* wgsl */`
${FRAME}
${PARAMS}
@group(1) @binding(10) var<storage, read> rays: array<vec4f>;
@group(1) @binding(12) var<storage, read_write> giRec: array<vec4f>;
@group(1) @binding(13) var<storage, read_write> irrHist: array<vec4f>;
@group(1) @binding(14) var<storage, read_write> distHist: array<vec2f>;
@group(1) @binding(15) var atlas: texture_storage_2d<rgba16float, write>;
${RAYS}
const NI = ${GI_IRR}u;
const ND = ${GI_DIST}u;
var<workgroup> sRad: array<vec4f, 256>;
var<workgroup> sDir: array<vec4f, 256>;
var<workgroup> sIrr: array<vec4f, ${GI_IRR * GI_IRR}>;
var<workgroup> sDist: array<vec2f, ${GI_DIST * GI_DIST}>;
var<workgroup> sProbe: vec4f;
var<workgroup> sSum: array<vec2f, ${GI_IRR * GI_IRR}>;
var<workgroup> sH: f32;
var<workgroup> sCap: f32;
const GI_FIREFLY = 16.0;

fn octSrc(c: vec2i, n: i32) -> vec2i {
  var x = c.x - 1; var y = c.y - 1;
  let ox = x < 0 || x >= n; let oy = y < 0 || y >= n;
  if (ox && oy) { return vec2i(select(0, n - 1, x < 0), select(0, n - 1, y < 0)); }
  if (oy) { return vec2i(n - 1 - x, clamp(y, 0, n - 1)); }
  if (ox) { return vec2i(clamp(x, 0, n - 1), n - 1 - y); }
  return vec2i(x, y);
}

@compute @workgroup_size(64) fn reset(@builtin(global_invocation_id) gid: vec3u) {
  let slot = gid.x;
  if (slot >= P.misc.y || sched[slot] <= GI_INDEX) { return; }
  let pi = sched[slot] & GI_INDEX;
  let h = volumes[GI_BASE]; let w = u32(h.center.z);
  textureStore(atlas, vec2i(i32(pi & (w - 1u)), i32(h.half.w) + i32(pi >> countTrailingZeros(w))), vec4f(0.0, 0.0, 0.0, 1.0));
}

@compute @workgroup_size(64) fn blend(@builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u) {
  let slot = wg.x;
  if (slot >= P.misc.y) { return; }
  let pi = sched[slot] & GI_INDEX;
  let fresh = sched[slot] > GI_INDEX;
  let fixed = P.misc.w; let total = P.misc.z + fixed;
  var part = vec2f(0.0);
  for (var k = li; k < total; k += 64u) {
    let rd = rays[slot * 256u + k];
    sRad[k] = rd; sDir[k] = vec4f(giRayDir(k), 0.0);
    if (k >= fixed && rd.w >= 0.0 && giFinite(rd.rgb)) { part += vec2f(dot(rd.rgb, vec3f(0.2126, 0.7152, 0.0722)), 1.0); }
  }
  sSum[li] = part;
  workgroupBarrier();
  if (li == 0u) { var a = vec2f(0.0); for (var t = 0u; t < 64u; t++) { a += sSum[t]; } sCap = GI_FIREFLY * a.x / max(a.y, 1.0); }
  workgroupBarrier();
  let cap = sCap;
  let rec = giRec[pi * 2u + 1u];
  var count = rec.x;
  if (u32(rec.y + 0.5) != u32(P.extra.x + 0.5)) { count = min(count, P.extra.y); }
  if (fresh) { count = select(0.0, min(0.0, P.extra.y), u32(rec.y + 0.5) != u32(P.extra.x + 0.5)); }
  let hBase = select(min(P.opts.x, 1.0 - 1.0 / (count + 1.0)), 0.0, count < 0.0);
  let maxD = P.view.x;
  for (var t = li; t < NI * NI; t += 64u) {
    let dir = giOctDec((vec2f(f32(t % NI), f32(t / NI)) + 0.5) / f32(NI) * 2.0 - 1.0);
    var sum = vec3f(0.0); var ws = 0.0;
    for (var k = fixed; k < total; k++) {
      let rd = sRad[k];
      if (rd.w < 0.0 || !giFinite(rd.rgb)) { continue; }
      let w = max(dot(dir, sDir[k].xyz), 0.0);
      let L = dot(rd.rgb, vec3f(0.2126, 0.7152, 0.0722));
      sum += select(rd.rgb, rd.rgb * (cap / L), L > cap) * w; ws += w;
    }
    let old = select(vec3f(0.0), irrHist[pi * NI * NI + t].rgb, giFinite(irrHist[pi * NI * NI + t].rgb));
    var nw = old;
    if (ws > 1e-4) { nw = sum / ws * PI; }
    sIrr[t] = vec4f(nw, 1.0);
    sSum[t] = vec2f(dot(nw, vec3f(0.2126, 0.7152, 0.0722)), dot(old, vec3f(0.2126, 0.7152, 0.0722)));
  }
  workgroupBarrier();
  if (li == 0u) {
    var a = vec2f(0.0);
    for (var t = 0u; t < NI * NI; t++) { a += sSum[t]; }
    let ratio = a.x / max(a.y, 1e-12);
    sH = select(hBase, hBase * 0.5, abs(a.x - a.y) > P.extra.z * max(a.y, 1e-12));
    if (ratio > 16.0 || ratio < 0.0625) { sH = 0.0; }
  }
  workgroupBarrier();
  let hIrr = sH;
  for (var t = li; t < NI * NI; t += 64u) {
    let prev = irrHist[pi * NI * NI + t].rgb;
    let val = select(sIrr[t].rgb, mix(sIrr[t].rgb, prev, hIrr), giFinite(prev));
    irrHist[pi * NI * NI + t] = vec4f(val, 1.0);
    sIrr[t] = vec4f(val, 1.0);
  }
  for (var t = li; t < ND * ND; t += 64u) {
    let dir = giOctDec((vec2f(f32(t % ND), f32(t / ND)) + 0.5) / f32(ND) * 2.0 - 1.0);
    var s = vec2f(0.0); var ws = 0.0;
    for (var k = fixed; k < total; k++) {
      let c = dot(dir, sDir[k].xyz);
      if (c <= 0.0) { continue; }
      let w = pow(c, P.view.y);
      let d = min(abs(sRad[k].w), maxD);
      s += vec2f(d, d * d) * w; ws += w;
    }
    let old = distHist[pi * ND * ND + t];
    var val = old;
    if (ws > 1e-6) { val = mix(s / ws, old, hBase); }
    distHist[pi * ND * ND + t] = val;
    sDist[t] = val;
  }
  if (li == 0u) {
    let k = giVolOf(pi);
    var off = select(giRec[pi * 2u].xyz, vec3f(0.0), fresh);
    var state = 0.0;
    if (k != GI_NONE && fixed > 0u) {
      let v = giVol(k);
      let sp = min(v.spacing.x, min(v.spacing.y, v.spacing.z));
      let minFront = sp * P.extra.w;
      var back = 0u; var near = 0u; var cb = 1e30; var cbDir = vec3f(0.0); var cf = 1e30; var cfDir = vec3f(0.0); var ff = 0.0; var ffDir = vec3f(0.0);
      for (var r = 0u; r < fixed; r++) {
        let dd = sRad[r].w; let dir = sDir[r].xyz;
        if (dd < 0.0) { back += 1u; let t = -dd * 5.0; if (t < cb) { cb = t; cbDir = dir; } }
        else { if (dd < cf) { cf = dd; cfDir = dir; } if (dd > ff) { ff = dd; ffDir = dir; } if (dd < sp * 0.5) { near += 1u; } }
      }
      let inside = f32(back) > f32(fixed) * 0.25;
      let enclosed = f32(near) > f32(fixed) * 0.5;
      if (P.opts.y > 0.5) {
        var full = off;
        if (inside) { if (v.follow < 0.5) { full += cbDir * (cb + minFront * 0.5); } }
        else if (cf < minFront) { if (dot(cfDir, ffDir) <= 0.0) { full += ffDir * min(ff, 1.0) * 0.5; } else { full -= cfDir * (minFront - cf); } }
        full = clamp(full, -v.spacing * 0.45, v.spacing * 0.45);
        if (length(full - off) > sp * 0.1) { count = min(count, 0.0); }
        off = full;
      }
      if (P.opts.z > 0.5 && (inside || enclosed)) { state = 1.0; }
    }
    giRec[pi * 2u] = vec4f(off, state);
    giRec[pi * 2u + 1u] = vec4f(count + 1.0, P.extra.x, 0.0, 0.0);
    sProbe = vec4f(off, state);
  }
  workgroupBarrier();
  let h = volumes[GI_BASE];
  let ic = u32(h.half.x); let dc = u32(h.half.y);
  let ti = vec2i(i32(pi & ((1u << ic) - 1u)) * i32(NI + 2u), i32(pi >> ic) * i32(NI + 2u));
  for (var t = li; t < (NI + 2u) * (NI + 2u); t += 64u) {
    let c = vec2i(i32(t % (NI + 2u)), i32(t / (NI + 2u)));
    let s = octSrc(c, i32(NI));
    textureStore(atlas, ti + c, sIrr[u32(s.y) * NI + u32(s.x)]);
  }
  let td = vec2i(i32(pi & ((1u << dc) - 1u)) * i32(ND + 2u), i32(h.half.z) + i32(pi >> dc) * i32(ND + 2u));
  for (var t = li; t < (ND + 2u) * (ND + 2u); t += 64u) {
    let c = vec2i(i32(t % (ND + 2u)), i32(t / (ND + 2u)));
    let s = octSrc(c, i32(ND));
    textureStore(atlas, td + c, vec4f(sDist[u32(s.y) * ND + u32(s.x)], 0.0, 1.0));
  }
  if (li == 0u) {
    let w = u32(h.center.z);
    textureStore(atlas, vec2i(i32(pi & (w - 1u)), i32(h.half.w) + i32(pi >> countTrailingZeros(w))), sProbe);
  }
}
`;
