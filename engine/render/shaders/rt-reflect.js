import { FRAME } from './common.js';
import { RT_CORE_WGSL } from './raytrace.js';
import { RT_LIGHT_PARAMS, RT_LIGHT_COMMON } from './rt-lighting.js';

export const RT_DIRECT_WGSL = /* wgsl */`
fn seen(o: vec3f, d: vec3f, tmax: f32) -> bool { return traceScene(o, d, tmax, true, 1u).inst == NONE; }

fn directAt(p: vec3f, po: vec3f, N: vec3f, Ng: vec3f, seed0: u32) -> vec3f {
  var E = vec3f(0.0);
  let L = frame.sunDir.xyz;
  let sl = dot(N, L);
  if (sl > 0.0 && dot(Ng, L) > 0.0 && dot(frame.sunColor.rgb, vec3f(1.0)) > 0.0) { if (seen(po, L, INF)) { E += frame.sunColor.rgb * sl * cloudSun(p); } }
  for (var di = 0u; di < u32(frame.dirInfo.x); di++) {
    let dl = frame.dirs[di];
    let dn = dot(N, dl.dir.xyz);
    if (dn > 0.0 && dot(Ng, dl.dir.xyz) > 0.0 && dot(dl.color.rgb, vec3f(1.0)) > 0.0) { if (seen(po, dl.dir.xyz, INF)) { E += dl.color.rgb * dn * cloudSunAt(p, dl.dir.xyz); } }
  }
  let nl = min(u32(frame.counts.x), 64u);
  var cand = 0u;
  for (var i = 0u; i < nl; i++) { let t = lights[i].posRange; let q = t.xyz - p; if (dot(q, q) < t.w * t.w && lights[i].colorInt.w > 0.0) { cand += 1u; } }
  if (cand == 0u) { return E; }
  let keep = select(1.0, 2.0 / f32(cand), cand > 2u);
  var seed = seed0;
  for (var i = 0u; i < nl; i++) {
    let lt = lights[i];
    let toL = lt.posRange.xyz - p;
    let d2 = dot(toL, toL); let r = lt.posRange.w;
    if (d2 >= r * r || lt.colorInt.w <= 0.0) { continue; }
    if (cand > 2u && rand(&seed) > keep) { continue; }
    let Ll = toL * inverseSqrt(max(d2, 1e-8));
    let nd = dot(N, Ll);
    if (nd <= 0.0 || dot(Ng, Ll) <= 0.0) { continue; }
    let fall = clamp(1.0 - pow(d2 / (r * r), 2.0), 0.0, 1.0);
    var att = fall * fall / (d2 + 0.3);
    if (lt.params.z > 0.5) { att *= smoothstep(lt.dirCos.w, lt.params.x, dot(-Ll, lt.dirCos.xyz)); }
    if (att <= 0.0) { continue; }
    if (!seen(po, Ll, sqrt(d2) - 0.02)) { continue; }
    E += lt.colorInt.rgb * lt.colorInt.w * att * nd / keep;
  }
  return E;
}
`;

export const RT_REFLECT_TRACE_WGSL = /* wgsl */`
${FRAME}
${RT_LIGHT_PARAMS.replaceAll('@group(0)', '@group(1)')}
${RT_CORE_WGSL.replaceAll('@group(0)', '@group(1)')}
@group(1) @binding(9) var rzTex: texture_2d<f32>;
@group(1) @binding(10) var rgTex: texture_2d<f32>;
@group(1) @binding(11) var rtSurf: texture_2d_array<f32>;
@group(1) @binding(12) var rawOut: texture_storage_2d<rgba16float, write>;
@group(1) @binding(13) var geoOut: texture_storage_2d<rgba32float, write>;
${RT_LIGHT_COMMON}

fn sampleGGX(Ve: vec3f, a: f32, u1: f32, u2: f32) -> vec3f {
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
  var e = skyRadiance(normalize(vec3f(d.x, max(d.y, 0.0), d.z)), lod) * frame.sky.w * ambientFactor(p);
  return e * mix(0.35, 1.0, smoothstep(-0.3, 0.15, d.y));
}

${RT_DIRECT_WGSL}
fn waterHit(o: vec3f, d: vec3f, tmax: f32) -> f32 {
  if (P.localN.y == 0u || abs(d.y) < 1e-5) { return -1.0; }
  let lvl = bitcast<f32>(P.local.x);
  let tw = (lvl - o.y) / d.y;
  if (tw <= 1e-3 || tw >= tmax) { return -1.0; }
  let wp = o + d * tw;
  let hs = bitcast<f32>(P.local.w);
  if (abs(wp.x - bitcast<f32>(P.local.y)) > hs || abs(wp.z - bitcast<f32>(P.local.z)) > hs) { return -1.0; }
  return tw;
}
fn waterColor(wp: vec3f, d: vec3f) -> vec3f {
  let up = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, -1.0, 0.0), d.y > 0.0);
  let NoV = max(dot(up, -d), 0.0);
  let fres = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
  let body = vec3f(0.02, 0.05, 0.06) * skyIrradiance(vec3f(0.0, 1.0, 0.0)) / PI;
  return mix(body, envAt(wp, reflect(d, up), 0.5), fres);
}
fn surfaceColor(o: vec3f, d: vec3f, tmax: f32) -> vec4f {
  var h = traceScene(o, d, tmax, false, 10u);
  var tint = vec3f(1.0); var add = vec3f(0.0); var oo = o;
  if (h.inst != NONE && (instFlags(h.inst) & 8u) != 0u) {
    let slot = instFlags(h.inst) >> 16u;
    var a = 0.15; var base = vec3f(1.0);
    if (slot != 0xffffu) { let c = rtMats[slot * 4u]; a = clamp(c.a, 0.0, 1.0); base = c.rgb; }
    let hp = o + d * h.t;
    var gn = geomNormal(h);
    if (dot(gn, d) > 0.0) { gn = -gn; }
    let fr = 0.04 + 0.96 * pow(1.0 - max(dot(gn, -d), 0.0), 5.0);
    add = envAt(hp, reflect(d, gn), 0.2) * fr + hitColor(h, o, d) * a * (1.0 - fr);
    tint = mix(base, vec3f(1.0), 0.5) * (1.0 - a) * (1.0 - fr);
    oo = hp + d * 2e-3;
    h = traceScene(oo, d, tmax - h.t, false, 2u);
  }
  let tl = select(60000.0, h.t, h.inst != NONE);
  let tw = waterHit(oo, d, tl);
  var c: vec3f; var t = -1.0;
  if (tw > 0.0) { let wp = oo + d * tw; c = fogBetween(waterColor(wp, d), o, wp); t = tw + length(oo - o); }
  else if (h.inst == NONE) { c = envAt(oo, d, 0.0); }
  else { c = fogBetween(hitColor(h, oo, d), o, oo + d * h.t); t = h.t + length(oo - o); }
  return vec4f(add + tint * c, t);
}
fn hitColor(h: Hit, o: vec3f, d: vec3f) -> vec3f {
  let hp = o + d * h.t;
  let g0 = geomNormal(h);
  let Ng = select(-g0, g0, dot(g0, d) < 0.0);
  var N = hitNormal(h, d);
  if (dot(N, Ng) < 0.0) { N = -N; }
  let slot = instFlags(h.inst) >> 16u;
  let vc = triColor(h.tri).rgb;
  var base = vc; var metal = 0.0; var rough = 1.0; var glow = vec3f(0.0);
  if (slot != 0xffffu) {
    let c = rtMats[slot * 4u]; let pbr = rtMats[slot * 4u + 1u]; let em = rtMats[slot * 4u + 3u];
    var tex = vec4f(1.0); var sf = vec4f(1.0, 1.0, 0.0, 1.0);
    if (em.w > 0.5) {
      let uv = triUV(h.tri, h.u, h.v) * pbr.w;
      tex = textureSampleLevel(rtAtlas, rtSamp, uv, slot, 1.0);
      sf = textureSampleLevel(rtSurf, rtSamp, uv, slot, 1.0);
    }
    base = tex.rgb * c.rgb * vc;
    metal = clamp(sf.z + pbr.y, 0.0, 1.0);
    rough = clamp(sf.y * pbr.x, 0.02, 1.0);
    glow = em.rgb * sf.w;
  }
  let diffuse = base * (1.0 - metal);
  let F0 = mix(vec3f(0.04), base, metal);
  let po = hp + Ng * (2e-3 + h.t * 2e-4);
  let amb = ambientFactor(hp);
  var col = diffuse / PI * directAt(hp, po, N, Ng, hash(bitcast<u32>(hp.x) ^ (bitcast<u32>(hp.z) * 19349663u) ^ (u32(P.view.w) * 83492791u))) + diffuse * skyIrradiance(N) / PI * amb + glow;
  col += F0 * envAt(hp, reflect(d, N), rough * 6.0) * 0.8;
  return col;
}

@compute @workgroup_size(8, 8) fn trace(@builtin(global_invocation_id) gid: vec3u) {
  let W = u32(P.size.x); let H = u32(P.size.y);
  if (gid.x >= W || gid.y >= H) { return; }
  let q = gid.xy;
  let z = textureLoad(rzTex, q, 0).r;
  let gb = textureLoad(rgTex, q, 0);
  let rough = (1.0 - gb.w) * 2.0;
  if (!(z > 0.0) || z > 60000.0 || gb.w < 0.5 || rough >= P.ao.x) {
    textureStore(rawOut, q, vec4f(0.0));
    textureStore(geoOut, q, vec4f(-1.0, 0.0, 0.0, 0.0));
    return;
  }
  let n = normalize(gb.xyz * 2.0 - 1.0);
  let p = worldAt(vec2f(q) + 0.5, z);
  let V = normalize(P.camPos.xyz - p);
  let Rm = reflect(-V, n);
  let a = rough * rough;
  let glossy = a > 0.0004;
  let rays = select(1u, max(P.misc.y, 1u), glossy);
  let B = basis(n);
  let Ve = vec3f(dot(V, B[0]), dot(V, B[1]), dot(V, B[2]));
  let ign = fract(52.9829189 * fract(dot(vec2f(q), vec2f(0.06711056, 0.00583715))));
  let ign2 = fract(52.9829189 * fract(dot(vec2f(q) + vec2f(5.588238, 3.123457), vec2f(0.06711056, 0.00583715))));
  let fr = f32(u32(P.view.w) % 4096u);
  let pw = z * P.camPos.w;
  let o = p + n * (pw * 1.5 + 0.002) + V * pw * 0.5;
  var col = vec3f(0.0); var ts = 0.0; var th = 0.0;
  for (var r = 0u; r < rays; r++) {
    var d = Rm;
    if (glossy) {
      let u = fract(vec2f(ign, ign2) + (fr * f32(rays) + f32(r)) * vec2f(0.7548776662, 0.5698402910));
      let Hm = B * sampleGGX(Ve, a, u.x, u.y);
      let dr = reflect(-V, Hm);
      if (dot(dr, n) > 0.0) { d = dr; }
    }
    let sc = surfaceColor(o, d, P.ao.y);
    var c = sc.rgb;
    if (sc.w < 0.0) { c = envAt(p, Rm, rough * 6.0); } else { ts += sc.w; th += 1.0; }
    if (any(c != c)) { c = vec3f(0.0); }
    col += c;
  }
  col /= f32(rays);
  let t = select(60000.0, ts / max(th, 1.0), th > f32(rays) * 0.5);
  textureStore(rawOut, q, finite4(vec4f(min(col * P.ao.z, vec3f(6e4)), t)));
  textureStore(geoOut, q, vec4f(z, bitcast<f32>(packN(n)), rough, 1.0));
}
`;

export const RT_WATER_WGSL = RT_REFLECT_TRACE_WGSL + /* wgsl */`
@group(1) @binding(14) var waterOut: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn water(@builtin(global_invocation_id) gid: vec3u) {
  let ow = textureDimensions(waterOut);
  if (gid.x >= ow.x || gid.y >= ow.y) { return; }
  let q = gid.xy;
  let full = min(vec2u((vec2f(q) + 0.5) * P.size.xy / vec2f(ow)), vec2u(u32(P.size.x) - 1u, u32(P.size.y) - 1u));
  let ndc = vec2f((f32(full.x) + 0.5) / P.size.x * 2.0 - 1.0, 1.0 - (f32(full.y) + 0.5) / P.size.y * 2.0);
  let a = P.invViewProj * vec4f(ndc, 1.0, 1.0);
  let cam = P.camPos.xyz;
  let dir = normalize(a.xyz / a.w - cam);
  let lvl = bitcast<f32>(P.local.x);
  if (dir.y >= -1e-5 || cam.y <= lvl) { textureStore(waterOut, q, vec4f(0.0)); return; }
  let tw = (lvl - cam.y) / dir.y;
  let wp = cam + dir * tw;
  let zw = tw * max(dot(dir, P.fwd.xyz), 1e-4);
  let zs = textureLoad(rzTex, full, 0).r;
  if (zs > 0.0 && zs < 60000.0 && zs < zw * 0.995) { textureStore(waterOut, q, vec4f(0.0)); return; }
  let R = reflect(dir, vec3f(0.0, 1.0, 0.0));
  let o = wp + vec3f(0.0, 0.01, 0.0);
  let h = traceScene(o, R, P.ao.y, false, 2u);
  var col: vec3f;
  if (h.inst == NONE) { col = envAt(wp, R, 0.0); } else { col = fogBetween(hitColor(h, o, R), wp, o + R * h.t); }
  if (any(col != col)) { col = vec3f(0.0); }
  textureStore(waterOut, q, vec4f(exposed(col / max(frame.sky.w, 1e-4)), 1.0));
}
`;

export const RT_REFLECT_TEMPORAL_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(13) var rawTex: texture_2d<f32>;
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(15) var geoPrev: texture_2d<f32>;
@group(0) @binding(16) var histPrev: texture_2d<f32>;
@group(0) @binding(18) var histOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(24) var hitOut: texture_storage_2d<r32float, write>;
${RT_LIGHT_COMMON}
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn prevUVOf(c: vec4f) -> vec2f { return vec2f(c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5); }

@compute @workgroup_size(8, 8) fn temporal(@builtin(global_invocation_id) gid: vec3u) {
  let W = i32(P.size.x); let H = i32(P.size.y);
  let t = vec2i(gid.xy);
  if (t.x >= W || t.y >= H) { return; }
  let g = textureLoad(geoCur, t, 0);
  if (g.x <= 0.0) { textureStore(histOut, t, vec4f(0.0)); textureStore(hitOut, t, vec4f(0.0)); return; }
  let rw = textureLoad(rawTex, t, 0);
  let raw = rw.rgb;
  let n = octN(bitcast<u32>(g.y));
  let rough = g.z;
  let p = worldAt(vec2f(t) + 0.5, g.x);
  var s1 = vec3f(0.0); var s2 = vec3f(0.0); var sw = 0.0; var hs = 0.0; var hw = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(t + vec2i(x, y), vec2i(0), vec2i(W - 1, H - 1));
    let gq = textureLoad(geoCur, q, 0);
    if (gq.x <= 0.0 || abs(gq.z - rough) > 0.1) { continue; }
    let r = textureLoad(rawTex, q, 0);
    s1 += r.rgb; s2 += r.rgb * r.rgb; sw += 1.0;
    if (r.w < 50000.0) { hs += r.w; hw += 1.0; }
  } }
  let mean = s1 / max(sw, 1.0);
  let sd = sqrt(max(s2 / max(sw, 1.0) - mean * mean, vec3f(0.0)));
  let hitT = select(60000.0, hs / max(hw, 1.0), hw > sw * 0.5);
  textureStore(hitOut, t, finite4(vec4f(hitT, 0.0, 0.0, 0.0)));
  let cap = mix(1.0, P.fwd.w, smoothstep(0.01, 0.12, rough));
  var out = vec4f(raw, 1.0);
  if ((P.misc.w & 8u) == 0u && cap > 1.0) {
    let cs = P.prevViewProj * vec4f(p, 1.0);
    let dirV = normalize(p - P.camPos.xyz);
    var cv = P.prevViewProj * vec4f(dirV, 0.0);
    if (hitT < 50000.0) { cv = P.prevViewProj * vec4f(p + dirV * hitT, 1.0); }
    let wv = 1.0 - smoothstep(0.15, 0.45, rough);
    var uv = prevUVOf(cs);
    if (cv.w > 0.0 && cs.w > 0.0) { uv = mix(uv, prevUVOf(cv), wv); }
    if (cs.w > 0.0) {
      let tp = uv * P.size.xy - 0.5;
      let b = vec2i(floor(tp)); let fr = tp - floor(tp);
      let tol = 2.0 * g.x * P.camPos.w + 0.002;
      var hist = vec4f(0.0); var wsum = 0.0;
      for (var k = 0; k < 4; k++) {
        let o = vec2i(k & 1, k >> 1);
        let q = b + o;
        if (q.x < 0 || q.y < 0 || q.x >= W || q.y >= H) { continue; }
        let gp = textureLoad(geoPrev, q, 0);
        if (gp.x <= 0.0 || dot(octN(bitcast<u32>(gp.y)), n) < 0.9 || abs(gp.z - rough) > 0.1) { continue; }
        if (planeW(p, n, prevWorldAt(vec2f(q) + 0.5, gp.x), tol * (1.0 + 4.0 * wv)) <= 0.0) { continue; }
        let w = select(1.0 - fr.x, fr.x, o.x == 1) * select(1.0 - fr.y, fr.y, o.y == 1);
        if (w <= 0.0) { continue; }
        hist += finite4(textureLoad(histPrev, q, 0)) * w; wsum += w;
      }
      if (wsum > 0.05) {
        hist /= wsum;
        let gam = 1.25 + 1.5 * rough;
        let pad = vec3f(0.02 * max(lum(mean), 0.02));
        let hc = clamp(hist.rgb, mean - sd * gam - pad, mean + sd * gam + pad);
        let len = min(hist.w + 1.0, cap);
        out = vec4f(mix(hc, raw, 1.0 / len), len);
      }
    }
  }
  textureStore(histOut, t, clamp(finite4(out), vec4f(0.0), vec4f(6e4)));
}
`;

export const RT_REFLECT_RESOLVE_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(19) var histTex: texture_2d<f32>;
@group(0) @binding(20) var hitTex: texture_2d<f32>;
@group(0) @binding(22) var reflOut: texture_storage_2d<rgba16float, write>;
${RT_LIGHT_COMMON}
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

@compute @workgroup_size(8, 8) fn resolve(@builtin(global_invocation_id) gid: vec3u) {
  let W = i32(P.size.x); let H = i32(P.size.y);
  let t = vec2i(gid.xy);
  if (t.x >= W || t.y >= H) { return; }
  let g = textureLoad(geoCur, t, 0);
  if (g.x <= 0.0) { textureStore(reflOut, t, vec4f(0.0)); return; }
  let center = textureLoad(histTex, t, 0);
  let rough = g.z;
  let a = rough * rough;
  let hitT = textureLoad(hitTex, t, 0).r;
  let spread = select(1.0, hitT / (g.x + hitT), hitT < 50000.0);
  let lobe = a * spread / max(P.camPos.w, 1e-6) * 0.5;
  let noise = smoothstep(0.02, 0.12, rough) * 3.0 / sqrt(max(center.w, 1.0));
  let radius = min(lobe + noise, 20.0);
  if (radius < 0.75) { textureStore(reflOut, t, clamp(finite4(vec4f(center.rgb, 1.0)), vec4f(0.0), vec4f(6e4))); return; }
  let n = octN(bitcast<u32>(g.y));
  let p = worldAt(vec2f(t) + 0.5, g.x);
  let tol = 1.5 * g.x * P.camPos.w + 0.002;
  let rot = fract(52.9829189 * fract(dot(vec2f(t), vec2f(0.06711056, 0.00583715)) + f32(u32(P.view.w) % 64u) * 0.618034)) * 6.2831853;
  var acc = center.rgb; var wsum = 1.0;
  for (var i = 0; i < 12; i++) {
    let fi = f32(i) + 0.5;
    let r = sqrt(fi / 12.0) * radius;
    let ang = fi * 2.39996323 + rot;
    let off = vec2f(cos(ang), sin(ang)) * r;
    let q = clamp(t + vec2i(round(off)), vec2i(0), vec2i(W - 1, H - 1));
    let gq = textureLoad(geoCur, q, 0);
    if (gq.x <= 0.0) { continue; }
    let w = exp(-2.0 * dot(off, off) / (radius * radius)) * planeW(p, n, worldAt(vec2f(q) + 0.5, gq.x), tol * (1.0 + r * 0.25)) * pow(max(dot(octN(bitcast<u32>(gq.y)), n), 0.0), 16.0) * max(0.0, 1.0 - abs(gq.z - rough) * 5.0);
    if (w <= 0.0) { continue; }
    acc += textureLoad(histTex, q, 0).rgb * w; wsum += w;
  }
  textureStore(reflOut, t, clamp(finite4(vec4f(acc / wsum, 1.0)), vec4f(0.0), vec4f(6e4)));
}
`;
