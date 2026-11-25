import { FRAME } from './common.js';
import { RT_CORE_WGSL } from './raytrace.js';
import { RT_LIGHT_PARAMS, RT_LIGHT_COMMON } from './rt-lighting.js';

export const RT_DIRECT_WGSL = /* wgsl */`
fn seen(o: vec3f, d: vec3f, tmax: f32) -> bool { return traceScene(o, d, tmax, true, 1u).inst == NONE; }

fn directAt(p: vec3f, po: vec3f, N: vec3f, Ng: vec3f) -> vec3f {
  var E = vec3f(0.0);
  let L = frame.sunDir.xyz;
  let sl = dot(N, L);
  if (sl > 0.0 && dot(Ng, L) > 0.0 && dot(frame.sunColor.rgb, vec3f(1.0)) > 0.0) { if (seen(po, L, INF)) { E += frame.sunColor.rgb * sl * cloudSun(p); } }
  for (var di = 0u; di < u32(frame.dirInfo.x); di++) {
    let dl = frame.dirs[di];
    let dn = dot(N, dl.dir.xyz);
    if (dn > 0.0 && dot(Ng, dl.dir.xyz) > 0.0 && dot(dl.color.rgb, vec3f(1.0)) > 0.0) { if (seen(po, dl.dir.xyz, INF)) { E += dl.color.rgb * dn * cloudSunAt(p, dl.dir.xyz); } }
  }
  var shadowed = 0u;
  for (var i = 0u; i < min(u32(frame.counts.x), 64u); i++) {
    let lt = lights[i];
    let toL = lt.posRange.xyz - p;
    let d2 = dot(toL, toL); let r = lt.posRange.w;
    if (d2 >= r * r || lt.colorInt.w <= 0.0) { continue; }
    let Ll = toL * inverseSqrt(max(d2, 1e-8));
    let nd = dot(N, Ll);
    if (nd <= 0.0 || dot(Ng, Ll) <= 0.0) { continue; }
    let fall = clamp(1.0 - pow(d2 / (r * r), 2.0), 0.0, 1.0);
    var att = fall * fall / (d2 + 0.3);
    if (lt.params.z > 0.5) { att *= smoothstep(lt.dirCos.w, lt.params.x, dot(-Ll, lt.dirCos.xyz)); }
    if (att <= 0.0) { continue; }
    if (shadowed < 8u) { shadowed += 1u; if (!seen(po, Ll, sqrt(d2) - 0.02)) { continue; } }
    E += lt.colorInt.rgb * lt.colorInt.w * att * nd;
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
  var col = diffuse / PI * directAt(hp, po, N, Ng) + diffuse * skyIrradiance(N) / PI * amb + glow;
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
  var d = Rm;
  let a = rough * rough;
  if (a > 0.0004) {
    var s = hash((q.x * 73856093u) ^ (q.y * 19349663u) ^ (u32(P.view.w) * 83492791u));
    let u1 = rand(&s); let u2 = rand(&s);
    let B = basis(n);
    let Ve = vec3f(dot(V, B[0]), dot(V, B[1]), dot(V, B[2]));
    let Hm = B * sampleGGX(Ve, a, u1, u2);
    let dr = reflect(-V, Hm);
    if (dot(dr, n) > 0.0) { d = dr; }
  }
  let pw = z * P.camPos.w;
  let o = p + n * (pw * 1.5 + 0.002) + V * pw * 0.5;
  let h = traceScene(o, d, P.ao.y, false, 2u);
  var col: vec3f; var t = 60000.0;
  if (h.inst == NONE) { col = envAt(p, Rm, rough * 6.0); }
  else { col = hitColor(h, o, d); t = h.t; }
  if (any(col != col)) { col = vec3f(0.0); }
  textureStore(rawOut, q, vec4f(min(col * P.ao.z, vec3f(6e4)), t));
  textureStore(geoOut, q, vec4f(z, bitcast<f32>(packN(n)), rough, 1.0));
}
`;

export const RT_REFLECT_TEMPORAL_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(13) var rawTex: texture_2d<f32>;
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(15) var geoPrev: texture_2d<f32>;
@group(0) @binding(16) var histPrev: texture_2d<f32>;
@group(0) @binding(18) var histOut: texture_storage_2d<rgba16float, write>;
${RT_LIGHT_COMMON}
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

@compute @workgroup_size(8, 8) fn temporal(@builtin(global_invocation_id) gid: vec3u) {
  let W = i32(P.size.x); let H = i32(P.size.y);
  let t = vec2i(gid.xy);
  if (t.x >= W || t.y >= H) { return; }
  let g = textureLoad(geoCur, t, 0);
  if (g.x <= 0.0) { textureStore(histOut, t, vec4f(0.0)); return; }
  let raw = textureLoad(rawTex, t, 0).rgb;
  let n = octN(bitcast<u32>(g.y));
  let rough = g.z;
  let p = worldAt(vec2f(t) + 0.5, g.x);
  let cap = mix(1.0, P.fwd.w, smoothstep(0.02, 0.2, rough));
  var mn = raw; var mx = raw;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(t + vec2i(x, y), vec2i(0), vec2i(W - 1, H - 1));
    if (textureLoad(geoCur, q, 0).x <= 0.0) { continue; }
    let c = textureLoad(rawTex, q, 0).rgb;
    mn = min(mn, c); mx = max(mx, c);
  } }
  var out = vec4f(raw, 1.0);
  let c = P.prevViewProj * vec4f(p, 1.0);
  if ((P.misc.w & 8u) == 0u && c.w > 0.0 && cap > 1.0) {
    let uv = vec2f(c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5);
    let q = vec2i(floor(uv * P.size.xy));
    if (q.x >= 0 && q.y >= 0 && q.x < W && q.y < H) {
      let gp = textureLoad(geoPrev, q, 0);
      let tol = 2.0 * g.x * P.camPos.w + 0.002;
      if (gp.x > 0.0 && dot(octN(bitcast<u32>(gp.y)), n) > 0.9 && abs(gp.z - rough) < 0.1 && planeW(p, n, prevWorldAt(vec2f(q) + 0.5, gp.x), tol) > 0.0) {
        let hist = textureLoad(histPrev, q, 0);
        let pad = (mx - mn) * 0.25 + vec3f(0.02) * max(lum(mx), 0.05);
        let hc = clamp(hist.rgb, mn - pad, mx + pad);
        let len = min(hist.w + 1.0, cap);
        out = vec4f(mix(hc, raw, 1.0 / len), len);
      }
    }
  }
  textureStore(histOut, t, out);
}
`;

export const RT_REFLECT_RESOLVE_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(19) var histTex: texture_2d<f32>;
@group(0) @binding(22) var reflOut: texture_storage_2d<rgba16float, write>;
${RT_LIGHT_COMMON}

@compute @workgroup_size(8, 8) fn resolve(@builtin(global_invocation_id) gid: vec3u) {
  let W = i32(P.size.x); let H = i32(P.size.y);
  let t = vec2i(gid.xy);
  if (t.x >= W || t.y >= H) { return; }
  let g = textureLoad(geoCur, t, 0);
  if (g.x <= 0.0) { textureStore(reflOut, t, vec4f(0.0)); return; }
  let center = textureLoad(histTex, t, 0);
  let rough = g.z;
  let radius = rough * 14.0 / sqrt(max(center.w, 1.0));
  if (radius < 0.75) { textureStore(reflOut, t, vec4f(center.rgb, 1.0)); return; }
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
    let gq = textureLoad(geoCur, q, 0);
    if (gq.x <= 0.0) { continue; }
    let w = planeW(p, n, worldAt(vec2f(q) + 0.5, gq.x), tol * (1.0 + r * 0.25)) * pow(max(dot(octN(bitcast<u32>(gq.y)), n), 0.0), 16.0) * max(0.0, 1.0 - abs(gq.z - rough) * 5.0);
    if (w <= 0.0) { continue; }
    acc += textureLoad(histTex, q, 0).rgb * w; wsum += w;
  }
  textureStore(reflOut, t, vec4f(acc / wsum, 1.0));
}
`;
