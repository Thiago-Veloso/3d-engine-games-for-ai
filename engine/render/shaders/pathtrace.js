import { FRAME } from './common.js';
import { RT_CORE_WGSL } from './raytrace.js';

export const PT_SKY_X = 64;
export const PT_SKY_Y = 32;
export const PT_SKY_N = PT_SKY_X * PT_SKY_Y;
export const PT_PIXEL_VEC4 = 4;
export const PT_EMIT_VEC4 = 4;
export const PT_FLAGS = { emissive: 1, sky: 2 };

const TABLE = /* wgsl */`
const SKY_X = ${PT_SKY_X}u;
const SKY_Y = ${PT_SKY_Y}u;
const SKY_N = ${PT_SKY_N}u;
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn skyScaleA() -> f32 { return frame.sky.z / max(frame.exposure.z, 1e-8); }
fn groundL() -> vec3f {
  let L = frame.sunDir.xyz;
  return frame.sunDir.w * (frame.sunColor.rgb * max(L.y, 0.0) * cloudMean() * 0.8 + skyIrradiance(vec3f(0.0, 1.0, 0.0))) / PI;
}
fn skyCellDir(c: u32, j: vec2f) -> vec3f {
  let y = -1.0 + 2.0 * (f32(c / SKY_X) + j.y) / f32(SKY_Y);
  let phi = 6.2831853 * (f32(c % SKY_X) + j.x) / f32(SKY_X);
  let r = sqrt(max(0.0, 1.0 - y * y));
  return vec3f(r * cos(phi), y, r * sin(phi));
}
fn skyCellOf(d: vec3f) -> u32 {
  let iy = min(u32(clamp(d.y * 0.5 + 0.5, 0.0, 1.0) * f32(SKY_Y)), SKY_Y - 1u);
  var ph = atan2(d.z, d.x) / 6.2831853; ph = ph - floor(ph);
  return iy * SKY_X + min(u32(ph * f32(SKY_X)), SKY_X - 1u);
}
`;

const PARAMS = /* wgsl */`
struct PT { invViewProj: mat4x4f, misc: vec4u, view: vec4f, sun: vec4f, opts: vec4f, lt: vec4u };
@group(1) @binding(0) var<uniform> P: PT;
`;

export const PATHTRACE_WGSL = /* wgsl */`
${FRAME}
${PARAMS}
${RT_CORE_WGSL.replaceAll('@group(0)', '@group(1)')}
${TABLE}
@group(1) @binding(9) var<storage, read_write> accum: array<vec4f>;
@group(1) @binding(10) var rtSurf: texture_2d_array<f32>;
@group(1) @binding(11) var cap: texture_2d_array<f32>;
fn toLinear(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }

struct Mat { albedo: vec3f, rough: f32, metal: f32, emissive: vec3f };

fn materialAt(slot: u32, tri: u32, u: f32, v: f32) -> Mat {
  var m: Mat;
  let vc = triColor(tri).rgb;
  m.albedo = vc; m.rough = 1.0; m.metal = 0.0; m.emissive = vec3f(0.0);
  if (slot == 0xffffu) { return m; }
  let c = rtMats[slot * 4u]; let pbr = rtMats[slot * 4u + 1u]; let ex = rtMats[slot * 4u + 2u]; let em = rtMats[slot * 4u + 3u];
  var tex = vec4f(1.0); var surf = vec4f(1.0, 1.0, 0.0, 1.0);
  if (em.w > 0.5) {
    let uv = triUV(tri, u, v) * pbr.w;
    let lod = select(0.0, 8.0, ex.x > 0.5);
    tex = textureSampleLevel(rtAtlas, rtSamp, uv, slot, lod);
    surf = textureSampleLevel(rtSurf, rtSamp, uv, slot, lod);
  }
  m.albedo = tex.rgb * c.rgb * vc;
  m.rough = clamp(surf.y * pbr.x, 0.02, 1.0);
  m.metal = clamp(surf.z + pbr.y, 0.0, 1.0);
  m.emissive = em.rgb * select(1.0, surf.w, em.w > 0.5);
  return m;
}
fn material(h: Hit) -> Mat { return materialAt(instFlags(h.inst) >> 16u, h.tri, h.u, h.v); }
fn emitBase(slot: u32) -> f32 { if (slot == 0xffffu) { return 0.0; } return lum(rtMats[slot * 4u + 3u].rgb); }

struct Lobes { d: vec3f, s: vec3f };
fn lobes(m: Mat, N: vec3f, V: vec3f, L: vec3f) -> Lobes {
  var o: Lobes; o.d = vec3f(0.0); o.s = vec3f(0.0);
  let NoL = dot(N, L); let NoV = max(dot(N, V), 1e-3);
  if (NoL <= 0.0) { return o; }
  let H = normalize(V + L);
  let a = max(m.rough * m.rough, 0.002);
  let F0 = mix(vec3f(0.04), m.albedo, m.metal);
  let F = F_Schlick(F0, max(dot(V, H), 0.0));
  o.s = D_GGX(max(dot(N, H), 0.0), a) * V_Smith(NoV, NoL, a) * F;
  o.d = m.albedo * (1.0 - m.metal) / PI * (1.0 - F);
  return o;
}
fn brdf(m: Mat, N: vec3f, V: vec3f, L: vec3f) -> vec3f { let o = lobes(m, N, V, L); return o.d + o.s; }
fn specProb(m: Mat, N: vec3f, V: vec3f) -> f32 {
  let F0 = mix(vec3f(0.04), m.albedo, m.metal);
  let F = F_Schlick(F0, max(dot(N, V), 0.0));
  return clamp(lum(F) * (1.5 - m.rough) + m.metal * 0.4, 0.08, 0.92);
}
fn pdfOf(m: Mat, N: vec3f, V: vec3f, L: vec3f, ps: f32) -> f32 {
  let NoL = max(dot(N, L), 0.0);
  let H = normalize(V + L);
  let a = max(m.rough * m.rough, 0.002);
  let ph = D_GGX(max(dot(N, H), 0.0), a) * max(dot(N, H), 0.0) / max(4.0 * max(dot(V, H), 0.0), 1e-6);
  return (1.0 - ps) * NoL / PI + ps * ph;
}
fn sampleGGX(N: vec3f, V: vec3f, rough: f32, u: vec2f) -> vec3f {
  let a = max(rough * rough, 0.002);
  let c2 = (1.0 - u.y) / (1.0 + (a * a - 1.0) * u.y);
  let ct = sqrt(c2); let st = sqrt(max(0.0, 1.0 - c2)); let phi = 6.2831853 * u.x;
  let H = normalize(basis(N) * vec3f(st * cos(phi), st * sin(phi), ct));
  return reflect(-V, H);
}
fn guideAlbedo(m: Mat, N: vec3f, V: vec3f) -> vec3f {
  let F0 = mix(vec3f(0.04), m.albedo, m.metal);
  return m.albedo * (1.0 - m.metal) + envBRDF(F0, m.rough, max(dot(N, V), 1e-3));
}

fn skyL(d: vec3f, fd: vec3f, fs: vec3f) -> vec3f {
  if (d.y < 0.0) { return groundL() * (fd + fs); }
  return skyRadiance(d, 0.0) * (fd * skyScaleA() + fs * frame.sky.w);
}
fn skyPdf(d: vec3f) -> f32 {
  let tot = accum[P.lt.y + 1u].x;
  if (tot <= 0.0) { return 0.0; }
  return accum[P.lt.y + 2u + skyCellOf(d)].x / tot * f32(SKY_N) / (4.0 * PI);
}
fn skySample(u: f32, j: vec2f) -> vec3f {
  let b = P.lt.y + 2u;
  var lo = 0u; var hi = SKY_N - 1u;
  while (lo < hi) { let mid = (lo + hi) / 2u; if (accum[b + mid].y > u) { hi = mid; } else { lo = mid + 1u; } }
  return skyCellDir(lo, j);
}

struct Emit { p: vec3f, n: vec3f, le: vec3f, pdfA: f32 };
fn emitSample(u: f32, r1: f32, r2: f32) -> Emit {
  let b = P.lt.y + 2u + SKY_N;
  var lo = 0u; var hi = P.lt.x - 1u;
  while (lo < hi) { let mid = (lo + hi) / 2u; if (accum[b + mid * ${PT_EMIT_VEC4}u].w > u) { hi = mid; } else { lo = mid + 1u; } }
  let o = b + lo * ${PT_EMIT_VEC4}u;
  let a0 = accum[o]; let a1 = accum[o + 1u]; let a2 = accum[o + 2u]; let a3 = accum[o + 3u];
  let s = sqrt(r1); let bu = s * (1.0 - r2); let bv = s * r2;
  var e: Emit;
  e.p = a0.xyz + a1.xyz * bu + a2.xyz * bv;
  e.n = a3.xyz;
  e.le = materialAt(bitcast<u32>(a2.w), bitcast<u32>(a3.w), bu, bv).emissive;
  e.pdfA = a1.w / max(accum[P.lt.y].x, 1e-30);
  return e;
}
fn mis(a: f32, b: f32) -> f32 { let a2 = a * a; return a2 / max(a2 + b * b, 1e-30); }
fn capped(c: vec3f) -> vec3f {
  if (P.opts.x <= 0.0) { return c; }
  let l = lum(c);
  return select(c, c * (P.opts.x / l), l > P.opts.x);
}
struct Rad { d: vec3f, i: vec3f };
fn addL(r: ptr<function, Rad>, c: vec3f, ind: bool) { if (ind) { (*r).i += capped(c); } else { (*r).d += c; } }

fn rnd(s: ptr<function, u32>) -> f32 { return rand(s); }

@compute @workgroup_size(8, 8) fn trace(@builtin(global_invocation_id) gid: vec3u) {
  let W = u32(P.view.x); let H = u32(P.view.y);
  let y = gid.y + u32(P.opts.y);
  if (gid.x >= W || gid.y >= u32(P.opts.z) || y >= H) { return; }
  let pix = y * W + gid.x;
  var seed = hash(pix * 9781u + P.misc.y * 6271u + 1u);
  let jit = vec2f(rnd(&seed), rnd(&seed));
  let ndc = vec2f((f32(gid.x) + jit.x) / f32(W) * 2.0 - 1.0, 1.0 - (f32(y) + jit.y) / f32(H) * 2.0);
  let a4 = P.invViewProj * vec4f(ndc, 1.0, 1.0);
  var o = frame.camPos.xyz;
  var d = normalize(a4.xyz / a4.w - o);
  var thr = vec3f(1.0); var rad: Rad; rad.d = vec3f(0.0); rad.i = vec3f(0.0);
  var thrD = vec3f(0.0); var thrS = vec3f(0.0); var prevPdf = 0.0;
  var hitAny = false; var firstP = vec3f(0.0);
  var gAlb = vec3f(0.0); var gN = vec3f(0.0); var gZ = 0.0;
  let emitOn = (P.lt.z & ${PT_FLAGS.emissive}u) != 0u && P.lt.x > 0u;
  let skyOn = (P.lt.z & ${PT_FLAGS.sky}u) != 0u && accum[P.lt.y + 1u].x > 0.0;
  let bounces = P.misc.z;
  for (var b = 0u; b <= bounces; b++) {
    let h = traceScene(o, d, INF, false, 2u);
    if (h.inst == NONE) {
      if (b > 0u) {
        var c = skyL(d, thrD, thrS);
        if (skyOn) { c *= mis(prevPdf, skyPdf(d)); }
        addL(&rad, c, b >= 2u);
      }
      break;
    }
    let p = o + d * h.t;
    if (b == 0u) { hitAny = true; firstP = p; }
    var m = material(h);
    var Ng = geomNormal(h);
    if (dot(Ng, d) > 0.0) { Ng = -Ng; }
    var N = hitNormal(h, d);
    if (b == 0u && P.opts.w > 0.5) {
      let cq = vec2i(i32(gid.x), i32(y));
      m.albedo = toLinear(textureLoad(cap, cq, 0, 0).rgb);
      m.rough = clamp(textureLoad(cap, cq, 1, 0).r, 0.02, 1.0);
      m.metal = clamp(textureLoad(cap, cq, 2, 0).r, 0.0, 1.0);
      let cn = textureLoad(cap, cq, 3, 0).xyz * 2.0 - 1.0;
      if (dot(cn, cn) > 0.25 && dot(normalize(cn), Ng) > 0.6) { N = normalize(cn); } else { m = material(h); }
    }
    if (dot(N, Ng) < 0.0) { N = -N; }
    let V = -d;
    if (b == 0u) { gAlb = guideAlbedo(m, N, V); gN = N; gZ = h.t; }
    if (any(m.emissive > vec3f(0.0))) {
      var w = 1.0;
      if (b > 0u && emitOn) {
        let pl = emitBase(instFlags(h.inst) >> 16u) / max(accum[P.lt.y].x, 1e-30) * h.t * h.t / max(abs(dot(Ng, d)), 1e-6);
        w = mis(prevPdf, pl);
      }
      addL(&rad, thr * m.emissive * w, b >= 2u);
    }
    let po = p + Ng * (1e-4 + h.t * 2e-5);
    let ind = b >= 1u;
    let ps = specProb(m, N, V);
    let L = frame.sunDir.xyz;
    let clearSun = cloudSun(p);
    if (dot(Ng, L) > 0.0 && dot(frame.sunColor.rgb, vec3f(1.0)) > 0.0 && clearSun > 0.0) {
      let Ls = coneDir(L, P.sun.w, rnd(&seed), rnd(&seed));
      let f = brdf(m, N, V, Ls);
      if (dot(f, vec3f(1.0)) > 0.0) {
        let sh = traceScene(po, Ls, INF, true, 1u);
        if (sh.inst == NONE) { addL(&rad, thr * f * max(dot(N, Ls), 0.0) * frame.sunColor.rgb * clearSun, ind); }
      }
    }
    let nl = u32(frame.counts.x);
    if (nl > 0u) {
      let li = min(u32(rnd(&seed) * f32(nl)), nl - 1u);
      let lt = lights[li];
      let toL = lt.posRange.xyz - p;
      let d2 = dot(toL, toL); let r = lt.posRange.w;
      if (d2 < r * r) {
        let Ll = toL * inverseSqrt(max(d2, 1e-8));
        let fall = clamp(1.0 - pow(d2 / (r * r), 2.0), 0.0, 1.0);
        var att = fall * fall / (d2 + 0.3);
        if (lt.params.z > 0.5) { att *= smoothstep(lt.dirCos.w, lt.params.x, dot(-Ll, lt.dirCos.xyz)); }
        var toS = toL;
        let lr = min(lt.params.w, sqrt(d2) * 0.9);
        if (lr > 0.0) {
          let tu = normalize(cross(select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(Ll.y) > 0.9), Ll));
          let tv = cross(Ll, tu);
          let a = rnd(&seed) * 6.2831853; let rr = lr * sqrt(rnd(&seed));
          toS = toL + (tu * cos(a) + tv * sin(a)) * rr;
        }
        let ds = length(toS);
        let Ls = toS / max(ds, 1e-8);
        let f = brdf(m, N, V, Ls);
        if (att > 0.0 && dot(f, vec3f(1.0)) > 0.0 && dot(Ng, Ls) > 0.0) {
          let sh = traceScene(po, Ls, ds - 0.02, true, 1u);
          if (sh.inst == NONE) { addL(&rad, thr * f * max(dot(N, Ls), 0.0) * lt.colorInt.rgb * lt.colorInt.w * att * f32(nl), ind); }
        }
      }
    }
    if (emitOn) {
      let e = emitSample(rnd(&seed), rnd(&seed), rnd(&seed));
      let toE = e.p - p; let d2 = dot(toE, toE); let dist = sqrt(d2);
      let wi = toE / max(dist, 1e-8);
      let cosL = abs(dot(e.n, wi));
      if (cosL > 1e-6 && e.pdfA > 0.0 && dot(Ng, wi) > 0.0 && any(e.le > vec3f(0.0))) {
        let f = brdf(m, N, V, wi);
        if (dot(f, vec3f(1.0)) > 0.0) {
          let pl = e.pdfA * d2 / cosL;
          let sh = traceScene(po, wi, dist * 0.999 - 1e-4, true, 2u);
          if (sh.inst == NONE) { addL(&rad, thr * f * max(dot(N, wi), 0.0) * e.le * mis(pl, pdfOf(m, N, V, wi, ps)) / pl, ind); }
        }
      }
    }
    if (skyOn) {
      let wi = skySample(rnd(&seed), vec2f(rnd(&seed), rnd(&seed)));
      let pl = skyPdf(wi);
      if (pl > 0.0 && dot(Ng, wi) > 0.0) {
        let lo = lobes(m, N, V, wi);
        let cn = max(dot(N, wi), 0.0);
        if (dot(lo.d + lo.s, vec3f(1.0)) > 0.0 && cn > 0.0) {
          let sh = traceScene(po, wi, INF, true, 2u);
          if (sh.inst == NONE) { addL(&rad, thr * skyL(wi, lo.d * cn, lo.s * cn) * mis(pl, pdfOf(m, N, V, wi, ps)) / pl, ind); }
        }
      }
    }
    if (b == bounces) { break; }
    var nd: vec3f;
    if (rnd(&seed) < ps) { nd = sampleGGX(N, V, m.rough, vec2f(rnd(&seed), rnd(&seed))); }
    else { nd = cosineDir2(N, rnd(&seed), rnd(&seed)); }
    if (dot(nd, Ng) <= 0.0) { break; }
    let pdf = pdfOf(m, N, V, nd, ps);
    if (pdf <= 1e-6) { break; }
    let lo = lobes(m, N, V, nd);
    let k = max(dot(N, nd), 0.0) / pdf;
    thrD = thr * lo.d * k; thrS = thr * lo.s * k; thr = thrD + thrS; prevPdf = pdf;
    if (b >= 2u) {
      let q = clamp(max(thr.x, max(thr.y, thr.z)), 0.05, 0.95);
      if (rnd(&seed) > q) { break; }
      thr /= q; thrD /= q; thrS /= q;
    }
    o = po; d = nd;
  }
  let fresh = P.misc.w == 0u;
  let i = pix * ${PT_PIXEL_VEC4}u;
  var c0 = select(accum[i], vec4f(0.0), fresh);
  var c1 = select(accum[i + 1u], vec4f(0.0), fresh);
  var c2 = select(accum[i + 2u], vec4f(0.0), fresh);
  var c3 = select(accum[i + 3u], vec4f(0.0), fresh);
  if (hitAny) {
    let dc = unexposed(applyFog(rad.d, firstP));
    let ic = max(unexposed(applyFog(rad.d + rad.i, firstP)) - dc, vec3f(0.0));
    let ld = lum(dc); let li = lum(ic);
    c0 += vec4f(dc, 1.0); c1 += vec4f(ic, ld * ld); c2 += vec4f(gAlb, li * li); c3 += vec4f(gN, gZ);
  }
  accum[i] = c0; accum[i + 1u] = c1; accum[i + 2u] = c2; accum[i + 3u] = c3;
}
`;

export const PATH_TABLE_WGSL = /* wgsl */`
${FRAME}
${TABLE}
struct TB { counts: vec4u };
@group(1) @binding(0) var<uniform> B: TB;
@group(1) @binding(1) var<storage, read> tris: array<vec4f>;
@group(1) @binding(2) var<storage, read> rtMats: array<vec4f>;
@group(1) @binding(3) var<storage, read_write> accum: array<vec4f>;

@compute @workgroup_size(64) fn skyCells(@builtin(global_invocation_id) gid: vec3u) {
  let c = gid.x;
  if (c >= SKY_N) { return; }
  var v = 0.0;
  for (var k = 0u; k < 4u; k++) {
    let d = skyCellDir(c, vec2f(0.25 + 0.5 * f32(k & 1u), 0.25 + 0.5 * f32(k >> 1u)));
    var L: vec3f;
    if (d.y < 0.0) { L = groundL(); }
    else { L = skyRadiance(d, f32(B.counts.z)) * max(skyScaleA(), frame.sky.w); }
    v += max(lum(L), 0.0);
  }
  accum[B.counts.y + 2u + c] = vec4f(v * 0.25, 0.0, 0.0, 0.0);
}

@compute @workgroup_size(64) fn emitters(@builtin(global_invocation_id) gid: vec3u) {
  let k = gid.x;
  if (k >= B.counts.x) { return; }
  let o = B.counts.y + 2u + SKY_N + k * ${PT_EMIT_VEC4}u;
  let ws = bitcast<u32>(accum[o].w); let ms = bitcast<u32>(accum[o + 2u].w); let tri = bitcast<u32>(accum[o + 3u].w);
  var M = instances[ws];
  M[0].w = 0.0; M[1].w = 0.0; M[2].w = 0.0; M[3].w = 1.0;
  let v0 = (M * vec4f(tris[tri * 3u].xyz, 1.0)).xyz;
  let e1 = (M * vec4f(tris[tri * 3u + 1u].xyz, 0.0)).xyz;
  let e2 = (M * vec4f(tris[tri * 3u + 2u].xyz, 0.0)).xyz;
  let cr = cross(e1, e2); let len = length(cr);
  let base = lum(rtMats[ms * 4u + 3u].rgb);
  accum[o] = vec4f(v0, 0.5 * len * base);
  accum[o + 1u] = vec4f(e1, base);
  accum[o + 2u] = vec4f(e2, bitcast<f32>(ms));
  accum[o + 3u] = vec4f(cr / max(len, 1e-30), bitcast<f32>(tri));
}

var<workgroup> part: array<f32, 256>;
var<workgroup> total: f32;
@compute @workgroup_size(256) fn scan(@builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u) {
  let sky = wg.x == 0u;
  let count = select(B.counts.x, SKY_N, sky);
  let stride = select(${PT_EMIT_VEC4}u, 1u, sky);
  let base = select(B.counts.y + 2u + SKY_N, B.counts.y + 2u, sky);
  let chunk = (count + 255u) / 256u;
  let s0 = min(li * chunk, count); let s1 = min(s0 + chunk, count);
  var sum = 0.0;
  for (var i = s0; i < s1; i++) { let a = accum[base + i * stride]; sum += select(a.w, a.x, sky); }
  part[li] = sum;
  workgroupBarrier();
  if (li == 0u) {
    var acc = 0.0;
    for (var i = 0u; i < 256u; i++) { let v = part[i]; part[i] = acc; acc += v; }
    total = acc;
    accum[B.counts.y + select(0u, 1u, sky)] = vec4f(acc, f32(count), 0.0, 0.0);
  }
  workgroupBarrier();
  let t = total;
  var run = part[li];
  for (var i = s0; i < s1; i++) {
    let at = base + i * stride;
    var a = accum[at];
    run += select(a.w, a.x, sky);
    let cdf = select(run / max(t, 1e-30), 1.0, i + 1u == count);
    if (sky) { a.y = cdf; } else { a.w = cdf; }
    accum[at] = a;
  }
}
`;

export const PATH_DENOISE_WGSL = /* wgsl */`
struct D { size: vec4u, opt: vec4f };
@group(0) @binding(0) var<uniform> U: D;
@group(0) @binding(1) var<storage, read> acc: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> gd: array<vec4f>;
@group(0) @binding(3) var<storage, read> xin: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> xout: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> den: array<vec4f>;
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn at(x: i32, y: i32) -> u32 { return u32(clamp(y, 0, i32(U.size.y) - 1)) * U.size.x + u32(clamp(x, 0, i32(U.size.x) - 1)); }
fn slope(x: i32, y: i32, dx: i32, dy: i32, zr: f32) -> f32 {
  let W = i32(U.size.x); let H = i32(U.size.y);
  let fa = x + dx < W && y + dy < H; let fb = x - dx >= 0 && y - dy >= 0;
  let a = select(1e30, abs(gd[at(x + dx, y + dy) * 2u].w - zr), fa && gd[at(x + dx, y + dy) * 2u + 1u].w > 0.0);
  let b = select(1e30, abs(zr - gd[at(x - dx, y - dy) * 2u].w), fb && gd[at(x - dx, y - dy) * 2u + 1u].w > 0.0);
  let m = min(a, b);
  return select(m, 0.0, m >= 1e30);
}
fn varOf(sum2: f32, l: f32, n: f32, la: f32) -> f32 { return select(max(sum2 / n - l * l, 0.0) / max(n - 1.0, 1.0) / (la * la), 1e30, n < 2.0); }

@compute @workgroup_size(8, 8) fn prep(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= U.size.x || gid.y >= U.size.y) { return; }
  let p = gid.y * U.size.x + gid.x;
  let k = p * ${PT_PIXEL_VEC4}u;
  let a0 = acc[k]; let a1 = acc[k + 1u]; let a2 = acc[k + 2u]; let a3 = acc[k + 3u];
  let n = a0.w;
  if (n <= 0.0) { gd[p * 2u] = vec4f(0.0); gd[p * 2u + 1u] = vec4f(0.0); xout[p * 2u] = vec4f(0.0); xout[p * 2u + 1u] = vec4f(0.0); return; }
  let md = a0.rgb / n; let mi = a1.rgb / n;
  let alb = max(a2.rgb / n, vec3f(0.02));
  let la = max(lum(alb), 0.02);
  let nn = a3.xyz;
  gd[p * 2u] = vec4f(select(vec3f(0.0, 1.0, 0.0), normalize(nn), dot(nn, nn) > 1e-12), a3.w / n);
  gd[p * 2u + 1u] = vec4f(alb, min(n / max(U.opt.x, 1.0), 1.0));
  xout[p * 2u] = vec4f(md / alb, varOf(a1.w, lum(md), n, la));
  xout[p * 2u + 1u] = vec4f(mi / alb, varOf(a2.w, lum(mi), n, la));
}

@compute @workgroup_size(8, 8) fn atrous(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= U.size.x || gid.y >= U.size.y) { return; }
  let x = i32(gid.x); let y = i32(gid.y);
  let p = gid.y * U.size.x + gid.x;
  let cd = xin[p * 2u]; let ci = xin[p * 2u + 1u];
  let g = gd[p * 2u];
  if (gd[p * 2u + 1u].w <= 0.0) { xout[p * 2u] = cd; xout[p * 2u + 1u] = ci; return; }
  let s = i32(U.size.z);
  var vd = 0.0; var vi = 0.0; var vw = 0.0;
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let q = at(x + i, y + j);
    if (gd[q * 2u + 1u].w <= 0.0) { continue; }
    let w = select(0.5, 1.0, i == 0) * select(0.5, 1.0, j == 0);
    vd += min(xin[q * 2u].w, 1e20) * w; vi += min(xin[q * 2u + 1u].w, 1e20) * w; vw += w;
  } }
  vd = vd / max(vw, 1e-6); vi = vi / max(vw, 1e-6);
  let zr = g.w;
  let gz = max(slope(x, y, 1, 0, zr), slope(x, y, 0, 1, zr));
  let sd = U.opt.y * sqrt(vd) + 1e-12; let si = U.opt.z * sqrt(vi) + 1e-12;
  let ld = lum(cd.rgb); let li = lum(ci.rgb);
  var h = array<f32, 5>(0.0625, 0.25, 0.375, 0.25, 0.0625);
  var sumD = vec3f(0.0); var sumI = vec3f(0.0); var svD = 0.0; var svI = 0.0; var wsD = 0.0; var wsI = 0.0;
  for (var j = -2; j <= 2; j++) { for (var i = -2; i <= 2; i++) {
    let qx = x + i * s; let qy = y + j * s;
    if (qx < 0 || qy < 0 || qx >= i32(U.size.x) || qy >= i32(U.size.y)) { continue; }
    let q = u32(qy) * U.size.x + u32(qx);
    if (gd[q * 2u + 1u].w <= 0.0) { continue; }
    let gq = gd[q * 2u];
    let qd = xin[q * 2u]; let qi = xin[q * 2u + 1u];
    let dist = length(vec2f(f32(i * s), f32(j * s)));
    let wg = h[i + 2] * h[j + 2] * pow(max(dot(g.xyz, gq.xyz), 0.0), 64.0) * exp(-abs(zr - gq.w) / (gz * dist * 2.0 + zr * 0.002 + 1e-5));
    let wd = wg * exp(-abs(ld - lum(qd.rgb)) / sd);
    let wi = wg * exp(-abs(li - lum(qi.rgb)) / si);
    sumD += qd.rgb * wd; svD += min(qd.w, 1e20) * wd * wd; wsD += wd;
    sumI += qi.rgb * wi; svI += min(qi.w, 1e20) * wi * wi; wsI += wi;
  } }
  xout[p * 2u] = select(cd, vec4f(sumD / wsD, svD / (wsD * wsD)), wsD > 0.0);
  xout[p * 2u + 1u] = select(ci, vec4f(sumI / wsI, svI / (wsI * wsI)), wsI > 0.0);
}

@compute @workgroup_size(8, 8) fn finish(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= U.size.x || gid.y >= U.size.y) { return; }
  let p = gid.y * U.size.x + gid.x;
  let a = gd[p * 2u + 1u];
  den[p] = select(vec4f(0.0), vec4f((xin[p * 2u].rgb + xin[p * 2u + 1u].rgb) * a.rgb, a.w), a.w > 0.0);
}
`;

export const PATH_COMPOSITE_WGSL = /* wgsl */`
struct C { size: vec4f, dst: vec4f, opt: vec4f };
@group(0) @binding(0) var<uniform> U: C;
@group(0) @binding(1) var<storage, read> accum: array<vec4f>;
@group(0) @binding(2) var<storage, read> den: array<vec4f>;
struct VO { @builtin(position) pos: vec4f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: VO; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); return o;
}
@fragment fn fs(v: VO) -> @location(0) vec4f {
  let q = min(vec2u(v.pos.xy * U.size.xy / U.dst.xy), vec2u(U.size.xy) - 1u);
  if (v.pos.x < U.size.z) { discard; }
  if (v.pos.x < U.size.z + 2.0 && U.size.z > 0.0) { return vec4f(1.0); }
  let k = q.y * u32(U.size.x) + q.x;
  if (U.opt.x > 0.5) {
    let d = den[k];
    if (d.w <= 0.0) { discard; }
    return vec4f(d.rgb * U.dst.z, d.w);
  }
  let n = max(U.size.w + select(0.0, 1.0, f32(q.y) < U.dst.w), 1.0);
  let s = accum[k * ${PT_PIXEL_VEC4}u] / n;
  if (s.w <= 0.0) { discard; }
  return vec4f((s.rgb + accum[k * ${PT_PIXEL_VEC4}u + 1u].rgb / n) / s.w * U.dst.z, s.w);
}
`;

export const PATH_CAPTURE_WGSL = /* wgsl */`
@group(0) @binding(0) var src: texture_2d<f32>;
struct VO { @builtin(position) pos: vec4f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: VO; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); return o;
}
@fragment fn fs(v: VO) -> @location(0) vec4f { return textureLoad(src, vec2i(v.pos.xy), 0); }
`;
