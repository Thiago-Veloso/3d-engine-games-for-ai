import { FRAME } from './common.js';
import { RT_CORE_WGSL } from './raytrace.js';

const PARAMS = /* wgsl */`
struct PT { invViewProj: mat4x4f, misc: vec4u, view: vec4f, sun: vec4f, opts: vec4f };
@group(1) @binding(0) var<uniform> P: PT;
`;

export const PATHTRACE_WGSL = /* wgsl */`
${FRAME}
${PARAMS}
${RT_CORE_WGSL.replaceAll('@group(0)', '@group(1)')}
@group(1) @binding(9) var<storage, read_write> accum: array<vec4f>;
@group(1) @binding(10) var rtSurf: texture_2d_array<f32>;
@group(1) @binding(11) var cap: texture_2d_array<f32>;
fn toLinear(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }

struct Mat { albedo: vec3f, rough: f32, metal: f32, emissive: vec3f };

fn material(h: Hit) -> Mat {
  var m: Mat;
  let flags = instFlags(h.inst);
  let slot = flags >> 16u;
  let vc = triColor(h.tri).rgb;
  m.albedo = vc; m.rough = 1.0; m.metal = 0.0; m.emissive = vec3f(0.0);
  if (slot == 0xffffu) { return m; }
  let c = rtMats[slot * 4u]; let pbr = rtMats[slot * 4u + 1u]; let ex = rtMats[slot * 4u + 2u]; let em = rtMats[slot * 4u + 3u];
  var tex = vec4f(1.0); var surf = vec4f(1.0, 1.0, 0.0, 1.0);
  if (em.w > 0.5) {
    let uv = triUV(h.tri, h.u, h.v) * pbr.w;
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

fn brdf(m: Mat, N: vec3f, V: vec3f, L: vec3f) -> vec3f {
  let NoL = dot(N, L); let NoV = max(dot(N, V), 1e-3);
  if (NoL <= 0.0) { return vec3f(0.0); }
  let H = normalize(V + L);
  let a = max(m.rough * m.rough, 0.002);
  let F0 = mix(vec3f(0.04), m.albedo, m.metal);
  let F = F_Schlick(F0, max(dot(V, H), 0.0));
  let spec = D_GGX(max(dot(N, H), 0.0), a) * V_Smith(NoV, NoL, a) * F;
  return m.albedo * (1.0 - m.metal) / PI * (1.0 - F) + spec;
}
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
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

fn skyMiss(d: vec3f, spec: bool) -> vec3f {
  if (d.y < 0.0) {
    let L = frame.sunDir.xyz;
    let ground = frame.sunDir.w * (frame.sunColor.rgb * max(L.y, 0.0) * 0.8 + skyIrradiance(vec3f(0.0, 1.0, 0.0))) / PI;
    return ground;
  }
  let base = skyRadiance(d, 0.0);
  return base * select(frame.sky.z / max(frame.exposure.z, 1e-8), frame.sky.w, spec);
}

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
  var thr = vec3f(1.0); var rad = vec3f(0.0);
  var hitAny = false; var firstP = vec3f(0.0);
  var lastSpec = false;
  let bounces = P.misc.z;
  for (var b = 0u; b <= bounces; b++) {
    let h = traceScene(o, d, INF, false, 2u);
    if (h.inst == NONE) {
      if (b > 0u) { rad += thr * skyMiss(d, lastSpec); }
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
    rad += thr * m.emissive;
    let po = p + Ng * (1e-4 + h.t * 2e-5);
    let L = frame.sunDir.xyz;
    if (dot(Ng, L) > 0.0 && dot(frame.sunColor.rgb, vec3f(1.0)) > 0.0) {
      let Ls = coneDir(L, P.sun.w, rnd(&seed), rnd(&seed));
      let f = brdf(m, N, V, Ls);
      if (dot(f, vec3f(1.0)) > 0.0) {
        let sh = traceScene(po, Ls, INF, true, 1u);
        if (sh.inst == NONE) { rad += thr * f * max(dot(N, Ls), 0.0) * frame.sunColor.rgb; }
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
        let f = brdf(m, N, V, Ll);
        if (att > 0.0 && dot(f, vec3f(1.0)) > 0.0 && dot(Ng, Ll) > 0.0) {
          let sh = traceScene(po, Ll, sqrt(d2) - 0.02, true, 1u);
          if (sh.inst == NONE) { rad += thr * f * max(dot(N, Ll), 0.0) * lt.colorInt.rgb * lt.colorInt.w * att * f32(nl); }
        }
      }
    }
    if (b == bounces) { break; }
    let ps = specProb(m, N, V);
    var nd: vec3f;
    lastSpec = rnd(&seed) < ps;
    if (lastSpec) { nd = sampleGGX(N, V, m.rough, vec2f(rnd(&seed), rnd(&seed))); }
    else { nd = cosineDir2(N, rnd(&seed), rnd(&seed)); }
    if (dot(nd, Ng) <= 0.0) { break; }
    let pdf = pdfOf(m, N, V, nd, ps);
    if (pdf <= 1e-6) { break; }
    thr *= brdf(m, N, V, nd) * max(dot(N, nd), 0.0) / pdf;
    if (b >= 2u) {
      let q = clamp(max(thr.x, max(thr.y, thr.z)), 0.05, 0.95);
      if (rnd(&seed) > q) { break; }
      thr /= q;
    }
    o = po; d = nd;
  }
  var col = vec4f(0.0);
  if (hitAny) {
    let c = unexposed(applyFog(min(rad, vec3f(P.opts.x)), firstP));
    col = vec4f(c, 1.0);
  }
  let prev = select(accum[pix], vec4f(0.0), P.misc.w == 0u);
  accum[pix] = prev + col;
}
`;

export const PATH_COMPOSITE_WGSL = /* wgsl */`
struct C { size: vec4f, dst: vec4f };
@group(0) @binding(0) var<uniform> U: C;
@group(0) @binding(1) var<storage, read> accum: array<vec4f>;
struct VO { @builtin(position) pos: vec4f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: VO; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); return o;
}
@fragment fn fs(v: VO) -> @location(0) vec4f {
  let q = min(vec2u(v.pos.xy * U.size.xy / U.dst.xy), vec2u(U.size.xy) - 1u);
  if (v.pos.x < U.size.z) { discard; }
  if (v.pos.x < U.size.z + 2.0 && U.size.z > 0.0) { return vec4f(1.0); }
  let s = accum[q.y * u32(U.size.x) + q.x] / max(U.size.w + select(0.0, 1.0, f32(q.y) < U.dst.w), 1.0);
  if (s.w <= 0.0) { discard; }
  return vec4f(s.rgb / s.w * U.dst.z, s.w);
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
