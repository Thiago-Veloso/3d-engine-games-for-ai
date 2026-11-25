import { FRAME } from './common.js';
import { RT_CORE_WGSL } from './raytrace.js';
import { RT_LIGHT_PARAMS, RT_LIGHT_COMMON } from './rt-lighting.js';
import { RT_DIRECT_WGSL } from './rt-reflect.js';

export const RT_SURF_LAYERS = { refraction: 0, coloredShadows: 1, translucency: 2 };

export const RT_SURF_TRACE_WGSL = /* wgsl */`
${FRAME}
${RT_LIGHT_PARAMS.replaceAll('@group(0)', '@group(1)')}
${RT_CORE_WGSL.replaceAll('@group(0)', '@group(1)')}
@group(1) @binding(9) var<storage, read> surfMats: array<vec4f>;
@group(1) @binding(10) var sLinDepth: texture_2d<f32>;
@group(1) @binding(11) var sGbuf: texture_2d<f32>;
@group(1) @binding(12) var rtSurfAtlas: texture_2d_array<f32>;
@group(1) @binding(13) var rawOut: texture_storage_2d_array<rgba16float, write>;
@group(1) @binding(14) var geoOut: texture_storage_2d_array<rgba32float, write>;
${RT_LIGHT_COMMON}

fn rnd(q: vec2u, k: u32) -> vec2f {
  let h = hash((q.x * 73856093u) ^ (q.y * 19349663u) ^ ((u32(P.view.w) * 16u + k) * 83492791u));
  let h2 = hash(h ^ 0x9e3779b9u);
  return vec2f(f32(h >> 8u), f32(h2 >> 8u)) / 16777216.0;
}

fn sampleGGXv(Ve: vec3f, a: f32, u1: f32, u2: f32) -> vec3f {
  let Vh = normalize(vec3f(a * Ve.x, a * Ve.y, Ve.z));
  let l2 = Vh.x * Vh.x + Vh.y * Vh.y;
  let T1 = select(vec3f(1.0, 0.0, 0.0), vec3f(-Vh.y, Vh.x, 0.0) * inverseSqrt(max(l2, 1e-12)), l2 > 1e-12);
  let T2 = cross(Vh, T1);
  let r = sqrt(u1); let phi = 6.2831853 * u2;
  let t1 = r * cos(phi); let s = 0.5 * (1.0 + Vh.z);
  let t2 = (1.0 - s) * sqrt(max(0.0, 1.0 - t1 * t1)) + s * r * sin(phi);
  let Nh = t1 * T1 + t2 * T2 + sqrt(max(0.0, 1.0 - t1 * t1 - t2 * t2)) * Vh;
  return normalize(vec3f(a * Nh.x, a * Nh.y, max(Nh.z, 1e-6)));
}

fn envAt(p: vec3f, d: vec3f, lod: f32) -> vec3f {
  let e = skyRadiance(normalize(vec3f(d.x, max(d.y, 0.0), d.z)), lod) * frame.sky.w * ambientFactor(p);
  return e * mix(0.35, 1.0, smoothstep(-0.3, 0.15, d.y));
}

${RT_DIRECT_WGSL}

struct SurfMat { base: vec3f, rough: f32, metal: f32, glow: vec3f, glass: vec4f, tr: vec4f };
fn matAt(h: Hit) -> SurfMat {
  let slot = instFlags(h.inst) >> 16u;
  var m: SurfMat;
  m.base = triColor(h.tri).rgb; m.rough = 1.0; m.metal = 0.0; m.glow = vec3f(0.0);
  m.glass = vec4f(1.0, 0.0, 1.5, 0.02); m.tr = vec4f(1.0, 1.0, 1.0, 0.0);
  if (slot != 0xffffu) {
    let c = rtMats[slot * 4u]; let pbr = rtMats[slot * 4u + 1u]; let em = rtMats[slot * 4u + 3u];
    var tex = vec4f(1.0); var sf = vec4f(1.0, 1.0, 0.0, 1.0);
    if (em.w > 0.5) {
      let uv = triUV(h.tri, h.u, h.v) * pbr.w;
      tex = textureSampleLevel(rtAtlas, rtSamp, uv, slot, 1.0);
      sf = textureSampleLevel(rtSurfAtlas, rtSamp, uv, slot, 1.0);
    }
    m.base = tex.rgb * c.rgb * m.base;
    m.metal = clamp(sf.z + pbr.y, 0.0, 1.0);
    m.rough = clamp(sf.y * pbr.x, 0.0, 1.0);
    m.glow = em.rgb * sf.w;
    m.glass = surfMats[slot * 2u]; m.tr = surfMats[slot * 2u + 1u];
  }
  return m;
}

fn shadeHit(h: Hit, o: vec3f, d: vec3f) -> vec3f {
  let hp = o + d * h.t;
  let g0 = geomNormal(h);
  let Ng = select(-g0, g0, dot(g0, d) < 0.0);
  var N = hitNormal(h, d);
  if (dot(N, Ng) < 0.0) { N = -N; }
  let m = matAt(h);
  let diffuse = m.base * (1.0 - m.metal);
  let F0 = mix(vec3f(0.04), m.base, m.metal);
  let po = hp + Ng * (2e-3 + h.t * 2e-4);
  var col = diffuse / PI * directAt(hp, po, N, Ng, hash(bitcast<u32>(hp.x) ^ (bitcast<u32>(hp.z) * 19349663u) ^ (u32(P.view.w) * 83492791u))) + diffuse * skyIrradiance(N) / PI * ambientFactor(hp) + m.glow;
  col += F0 * envAt(hp, reflect(d, N), max(m.rough, 0.02) * 6.0) * 0.8;
  return col;
}

fn shadeHitSun(h: Hit, o: vec3f, d: vec3f) -> vec3f {
  let hp = o + d * h.t;
  let g0 = geomNormal(h);
  let Ng = select(-g0, g0, dot(g0, d) < 0.0);
  var N = hitNormal(h, d);
  if (dot(N, Ng) < 0.0) { N = -N; }
  let m = matAt(h);
  let diffuse = m.base * (1.0 - m.metal);
  let po = hp + Ng * (2e-3 + h.t * 2e-4);
  let L = frame.sunDir.xyz;
  var E = skyIrradiance(N) * ambientFactor(hp);
  let sl = dot(N, L);
  if (sl > 0.0 && dot(Ng, L) > 0.0 && seen(po, L, INF)) { E += frame.sunColor.rgb * sl * cloudSun(hp); }
  return diffuse / PI * E + m.glow;
}

fn maxc(v: vec3f) -> f32 { return max(v.x, max(v.y, v.z)); }
fn absorb(base: vec3f, k: f32) -> vec3f { return pow(clamp(base, vec3f(1e-3), vec3f(1.0)), vec3f(k)); }

fn invalid(q: vec2u, layer: u32, full: vec2u) {
  textureStore(rawOut, q, layer, vec4f(0.0));
  textureStore(geoOut, q, layer, vec4f(-1.0, 0.0, f32(full.x), f32(full.y)));
}

@compute @workgroup_size(8, 8) fn glass(@builtin(global_invocation_id) gid: vec3u) {
  let W = u32(P.size.x); let H = u32(P.size.y);
  if (gid.x >= W || gid.y >= H) { return; }
  let q = gid.xy;
  let z = textureLoad(sLinDepth, q, 0).r;
  let dir = normalize(worldAt(vec2f(q) + 0.5, 1.0) - P.camPos.xyz);
  let cosF = max(dot(dir, P.fwd.xyz), 1e-4);
  let tOp = select(INF, z / cosF, z > 0.0 && z < 60000.0);
  var h = traceScene(P.camPos.xyz, dir, tOp, false, 8u);
  if (h.inst == NONE) { invalid(q, 0u, q); return; }
  let m0 = matAt(h);
  if (m0.glass.y <= 0.0) { invalid(q, 0u, q); return; }
  let t0 = h.t;
  let g00 = geomNormal(h);
  var n0 = hitNormal(h, dir);
  if (dot(n0, dir) > 0.0) { n0 = -n0; }
  var o = P.camPos.xyz; var d = dir;
  var thru = vec3f(1.0); var col = vec3f(0.0);
  var first = true; var inMedium = false; var mBase = vec3f(1.0); var mThick = 1.0;
  let maxE = u32(max(P.ao.x, 1.0));
  var e = 0u;
  loop {
    if (inMedium && h.inst != NONE) { thru *= absorb(mBase, h.t / mThick); }
    if (h.inst == NONE) { if (!inMedium) { col += thru * envAt(o, d, m0.rough * 6.0); } break; }
    let hp = o + d * h.t;
    let flags = instFlags(h.inst);
    if ((flags & 8u) == 0u) { col += thru * shadeHit(h, o, d); break; }
    let m = matAt(h);
    let g0 = geomNormal(h);
    let two = (flags & 16u) != 0u;
    let front = dot(g0, d) < 0.0 || (two && !inMedium);
    let Ng = select(-g0, g0, dot(g0, d) < 0.0);
    var N = hitNormal(h, d);
    if (dot(N, Ng) < 0.0) { N = -N; }
    let eps = 2e-3 + h.t * 1e-4;
    if (m.glass.y <= 0.0) {
      let a = clamp(m.glass.x, 0.0, 1.0);
      col += thru * a * shadeHit(h, o, d);
      thru *= 1.0 - a;
      o = hp + d * eps;
    } else {
      var Nm = N;
      let a2 = m.rough * m.rough;
      if (a2 > 0.0004) {
        let u = rnd(q, 3u + e);
        let B = basis(N);
        let Vw = -d;
        let Ve = vec3f(dot(Vw, B[0]), dot(Vw, B[1]), dot(Vw, B[2]));
        let Hm = B * sampleGGXv(Ve, a2, u.x, u.y);
        if (dot(Hm, N) > 0.05 && dot(Hm, Vw) > 0.0) { Nm = Hm; }
      }
      let ior = max(m.glass.z, 1.0001);
      let eta = select(ior, 1.0 / ior, front);
      let cosi = clamp(dot(-d, Nm), 1e-4, 1.0);
      let f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
      let F = f0 + (1.0 - f0) * pow(1.0 - cosi, 5.0);
      let rd = refract(d, Nm, eta);
      if (dot(rd, rd) < 1e-6) {
        d = reflect(d, Nm); o = hp + Ng * eps;
      } else {
        if (!first) { thru *= (1.0 - F) * select(1.0, m.glass.y, front); }
        if (front) {
          let oi = hp - Ng * eps;
          let hx = traceScene(oi, rd, P.ao.y, false, 10u);
          if (!two && hx.inst == h.inst && dot(geomNormal(hx), rd) > 0.0) {
            inMedium = true; mBase = m.base; mThick = max(m.glass.w, 1e-3);
            o = oi; d = rd; h = hx; first = false;
            e += 1u;
            if (e >= maxE) { break; }
            continue;
          }
          let ct = max(abs(dot(rd, Ng)), 0.05);
          thru *= absorb(m.base, 1.0 / ct) * (1.0 - f0);
          var od = refract(rd, N, ior);
          if (dot(od, od) < 1e-6) { od = d; }
          o = oi + rd * (max(m.glass.w, 0.0) / ct) - Ng * eps; d = normalize(od);
        } else {
          inMedium = false;
          o = hp - Ng * eps; d = rd;
        }
        first = false;
      }
    }
    e += 1u;
    if (e >= maxE || maxc(thru) < 1e-3) { break; }
    h = traceScene(o, d, P.ao.y, false, 10u);
  }
  if (any(col != col)) { col = vec3f(0.0); }
  textureStore(rawOut, q, 0u, vec4f(min(col, vec3f(6e4)), 1.0));
  textureStore(geoOut, q, 0u, vec4f(t0 * cosF, bitcast<f32>(packN(n0)), m0.rough, t0));
}

fn layerT(h: Hit) -> vec3f {
  let m = matAt(h);
  if ((instFlags(h.inst) & 8u) != 0u) {
    let ior = max(m.glass.z, 1.0001);
    let f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
    return vec3f(1.0 - m.glass.x) + m.glass.x * m.glass.y * m.base * (1.0 - f0) * (1.0 - f0);
  }
  return m.base * m.tr.rgb * m.tr.w * 0.5;
}

fn traceFull(t: vec2u) -> vec2u {
  return min(vec2u((vec2f(t) + 0.5) * P.size.xy / P.size.zw), vec2u(u32(P.size.x) - 1u, u32(P.size.y) - 1u));
}

@compute @workgroup_size(8, 8) fn tint(@builtin(global_invocation_id) gid: vec3u) {
  let tw = u32(P.size.z); let th = u32(P.size.w);
  if (gid.x >= tw || gid.y >= th) { return; }
  let t = gid.xy;
  let full = traceFull(t);
  let z = textureLoad(sLinDepth, full, 0).r;
  if (!(z > 0.0) || z > 60000.0) { invalid(t, 1u, full); return; }
  let gb = textureLoad(sGbuf, full, 0);
  let n = normalize(gb.xyz * 2.0 - 1.0);
  let p = worldAt(vec2f(full) + 0.5, z);
  let pw = z * P.camPos.w;
  let V = normalize(P.camPos.xyz - p);
  let L = P.sun.xyz;
  let thinPx = (u32(round(gb.w * 255.0)) & 1u) == 1u;
  if (dot(n, L) <= 0.0 && !thinPx) {
    textureStore(rawOut, t, 1u, vec4f(1.0, 1.0, 1.0, 1.0));
    textureStore(geoOut, t, 1u, vec4f(z, bitcast<f32>(packN(n)), f32(full.x), f32(full.y)));
    return;
  }
  let side = select(-1.0, 1.0, dot(n, L) >= 0.0);
  var o = p + n * side * (pw * 1.5 + 0.002) + V * pw * 0.5;
  let u = rnd(t, 1u);
  let d = coneDir(L, P.sun.w, u.x, u.y);
  var T = vec3f(1.0);
  let layers = u32(max(P.ao.w, 1.0));
  for (var k = 0u; k < layers; k++) {
    let h = traceScene(o, d, P.view.x, false, 32u);
    if (h.inst == NONE) { break; }
    T *= layerT(h);
    if (maxc(T) < 0.01) { T = vec3f(0.0); break; }
    o += d * (h.t + 2e-3 + h.t * 1e-4);
  }
  textureStore(rawOut, t, 1u, vec4f(T, 1.0));
  textureStore(geoOut, t, 1u, vec4f(z, bitcast<f32>(packN(n)), f32(full.x), f32(full.y)));
}

@compute @workgroup_size(8, 8) fn thin(@builtin(global_invocation_id) gid: vec3u) {
  let tw = u32(P.size.z); let th = u32(P.size.w);
  if (gid.x >= tw || gid.y >= th) { return; }
  let t = gid.xy;
  let full = traceFull(t);
  let z = textureLoad(sLinDepth, full, 0).r;
  let gb = textureLoad(sGbuf, full, 0);
  if (!(z > 0.0) || z > 60000.0 || (u32(round(gb.w * 255.0)) & 1u) == 0u) { invalid(t, 2u, full); return; }
  let n = normalize(gb.xyz * 2.0 - 1.0);
  let p = worldAt(vec2f(full) + 0.5, z);
  let pw = z * P.camPos.w;
  let V = normalize(P.camPos.xyz - p);
  let back = select(n, -n, dot(n, V) >= 0.0);
  let o = p + back * (pw * 1.5 + 0.002);
  let u = rnd(t, 2u);
  let d = cosineDir2(back, u.x, u.y);
  let h = traceScene(o, d, P.view.y, false, 2u);
  var Lr: vec3f;
  if (h.inst == NONE) { Lr = envAt(p, d, 4.0); } else { Lr = shadeHitSun(h, o, d); }
  var E = Lr * PI * P.ao.z;
  if (any(E != E)) { E = vec3f(0.0); }
  textureStore(rawOut, t, 2u, vec4f(min(E, vec3f(6e4)), 1.0));
  textureStore(geoOut, t, 2u, vec4f(z, bitcast<f32>(packN(n)), f32(full.x), f32(full.y)));
}
`;

export const RT_SURF_TEMPORAL_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(13) var rawTex: texture_2d_array<f32>;
@group(0) @binding(14) var geoCur: texture_2d_array<f32>;
@group(0) @binding(15) var geoPrev: texture_2d_array<f32>;
@group(0) @binding(16) var histPrev: texture_2d_array<f32>;
@group(0) @binding(18) var histOut: texture_storage_2d_array<rgba16float, write>;
${RT_LIGHT_COMMON}
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

@compute @workgroup_size(8, 8, 1) fn temporal(@builtin(global_invocation_id) gid: vec3u) {
  let L = gid.z;
  if (((P.misc.y >> L) & 1u) == 0u) { return; }
  let sz = select(P.size.zw, P.size.xy, L == 0u);
  let W = i32(sz.x); let H = i32(sz.y);
  let t = vec2i(gid.xy);
  if (t.x >= W || t.y >= H) { return; }
  let li = i32(L);
  let g = textureLoad(geoCur, t, li, 0);
  if (g.x <= 0.0) { textureStore(histOut, t, li, vec4f(0.0)); return; }
  let raw = textureLoad(rawTex, t, li, 0).rgb;
  let n = octN(bitcast<u32>(g.y));
  let full = select(g.zw + 0.5, vec2f(t) + 0.5, L == 0u);
  let p = worldAt(full, g.x);
  var cap = P.jit[L];
  if (L == 0u) { cap = mix(1.0, cap, smoothstep(0.02, 0.2, g.z)); }
  var mn = raw; var mx = raw;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(t + vec2i(x, y), vec2i(0), vec2i(W - 1, H - 1));
    if (textureLoad(geoCur, q, li, 0).x <= 0.0) { continue; }
    let c = textureLoad(rawTex, q, li, 0).rgb;
    mn = min(mn, c); mx = max(mx, c);
  } }
  var out = vec4f(raw, 1.0);
  let c = P.prevViewProj * vec4f(p, 1.0);
  if ((P.misc.w & 8u) == 0u && c.w > 0.0 && cap > 1.0) {
    let uv = vec2f(c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5);
    let q = vec2i(floor(uv * sz));
    if (q.x >= 0 && q.y >= 0 && q.x < W && q.y < H) {
      let gp = textureLoad(geoPrev, q, li, 0);
      let pf = select(gp.zw + 0.5, vec2f(q) + 0.5, L == 0u);
      let tol = 2.0 * g.x * P.camPos.w * (P.size.x / sz.x) + 0.002;
      let sameRough = L != 0u || abs(gp.z - g.z) < 0.1;
      if (gp.x > 0.0 && sameRough && dot(octN(bitcast<u32>(gp.y)), n) > 0.9 && planeW(p, n, prevWorldAt(pf, gp.x), tol) > 0.0) {
        let hist = textureLoad(histPrev, q, li, 0);
        let pad = (mx - mn) * 0.25 + vec3f(0.02) * max(lum(mx), 0.05);
        let hc = clamp(hist.rgb, mn - pad, mx + pad);
        let len = min(hist.w + 1.0, cap);
        out = vec4f(mix(hc, raw, 1.0 / len), len);
      }
    }
  }
  textureStore(histOut, t, li, out);
}
`;

export const RT_SURF_RESOLVE_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(14) var geoCur: texture_2d_array<f32>;
@group(0) @binding(19) var histTex: texture_2d_array<f32>;
@group(0) @binding(20) var rLinDepth: texture_2d<f32>;
@group(0) @binding(21) var rGbuf: texture_2d<f32>;
@group(0) @binding(22) var outTex: texture_storage_2d_array<rgba16float, write>;
${RT_LIGHT_COMMON}

fn glassResolve(t: vec2i) {
  let W = i32(P.size.x); let H = i32(P.size.y);
  let g = textureLoad(geoCur, t, 0, 0);
  if (g.x <= 0.0) { textureStore(outTex, t, 0, vec4f(0.0)); return; }
  let center = textureLoad(histTex, t, 0, 0);
  let rough = g.z;
  let radius = rough * 14.0 / sqrt(max(center.w, 1.0));
  if (radius < 0.75) { textureStore(outTex, t, 0, vec4f(center.rgb, g.w)); return; }
  let n = octN(bitcast<u32>(g.y));
  let p = worldAt(vec2f(t) + 0.5, g.x);
  let tol = 1.5 * g.x * P.camPos.w + 0.002;
  let rot = fract(52.9829189 * fract(dot(vec2f(t), vec2f(0.06711056, 0.00583715)) + f32(u32(P.view.w) % 64u) * 0.618034)) * 6.2831853;
  var acc = center.rgb; var wsum = 1.0;
  for (var i = 0; i < 8; i++) {
    let fi = f32(i) + 0.5;
    let r = sqrt(fi / 8.0) * radius;
    let a = fi * 2.39996323 + rot;
    let q = clamp(t + vec2i(round(vec2f(cos(a), sin(a)) * r)), vec2i(0), vec2i(W - 1, H - 1));
    let gq = textureLoad(geoCur, q, 0, 0);
    if (gq.x <= 0.0) { continue; }
    let w = planeW(p, n, worldAt(vec2f(q) + 0.5, gq.x), tol * (1.0 + r * 0.25)) * pow(max(dot(octN(bitcast<u32>(gq.y)), n), 0.0), 16.0) * max(0.0, 1.0 - abs(gq.z - rough) * 5.0);
    if (w <= 0.0) { continue; }
    acc += textureLoad(histTex, q, 0, 0).rgb * w; wsum += w;
  }
  textureStore(outTex, t, 0, vec4f(acc / wsum, g.w));
}

@compute @workgroup_size(8, 8, 1) fn resolve(@builtin(global_invocation_id) gid: vec3u) {
  let L = gid.z; let li = i32(L);
  let W = i32(P.size.x); let H = i32(P.size.y);
  let t = vec2i(gid.xy);
  if (t.x >= W || t.y >= H) { return; }
  if (((P.misc.y >> L) & 1u) == 0u) { textureStore(outTex, t, li, vec4f(0.0)); return; }
  if (L == 0u) { glassResolve(t); return; }
  let z = textureLoad(rLinDepth, t, 0).r;
  if (!(z > 0.0) || z > 60000.0) { textureStore(outTex, t, li, vec4f(0.0)); return; }
  let gb = textureLoad(rGbuf, t, 0);
  if (L == 2u && (u32(round(gb.w * 255.0)) & 1u) == 0u) { textureStore(outTex, t, li, vec4f(0.0)); return; }
  let n = normalize(gb.xyz * 2.0 - 1.0);
  let p = worldAt(vec2f(t) + 0.5, z);
  let tw = i32(P.size.z); let th = i32(P.size.w);
  let tc = (vec2f(t) + 0.5) * P.size.zw / P.size.xy - 0.5;
  let base = vec2i(round(tc));
  let tol = 2.0 * z * P.camPos.w * (P.size.x / P.size.z) + 0.002;
  var acc = vec3f(0.0); var ws = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(base + vec2i(x, y), vec2i(0), vec2i(tw - 1, th - 1));
    let g = textureLoad(geoCur, q, li, 0);
    if (g.x <= 0.0) { continue; }
    let dq = vec2f(q) - tc;
    let w = planeW(p, n, worldAt(g.zw + 0.5, g.x), tol) * pow(max(dot(octN(bitcast<u32>(g.y)), n), 0.0), 8.0) * exp(-dot(dq, dq) * 0.5);
    if (w <= 0.0) { continue; }
    acc += textureLoad(histTex, q, li, 0).rgb * w; ws += w;
  } }
  if (ws < 1e-4) { textureStore(outTex, t, li, vec4f(0.0)); return; }
  textureStore(outTex, t, li, vec4f(acc / ws, 1.0));
}
`;
