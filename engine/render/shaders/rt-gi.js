import { FRAME } from './common.js';
import { RT_CORE_WGSL } from './raytrace.js';
import { RT_LIGHT_PARAMS, RT_LIGHT_COMMON } from './rt-lighting.js';
import { RT_DIRECT_WGSL } from './rt-reflect.js';

export const RT_GI_TRACE_WGSL = /* wgsl */`
${FRAME}
${RT_LIGHT_PARAMS.replaceAll('@group(0)', '@group(1)')}
${RT_CORE_WGSL.replaceAll('@group(0)', '@group(1)')}
@group(1) @binding(9) var rzTex: texture_2d<f32>;
@group(1) @binding(10) var rgTex: texture_2d<f32>;
@group(1) @binding(11) var rtSurf: texture_2d_array<f32>;
@group(1) @binding(12) var rawOut: texture_storage_2d<rgba16float, write>;
@group(1) @binding(13) var geoOut: texture_storage_2d<rgba32float, write>;
${RT_LIGHT_COMMON}

fn rnd2(t: vec2u, k: u32) -> vec2f {
  let h = hash((t.x * 73856093u) ^ (t.y * 19349663u) ^ (k * 83492791u));
  let base = vec2f(f32(h & 0xffffu), f32(h >> 16u)) / 65536.0;
  let f = f32(u32(P.view.w) % 4096u);
  return fract(base + f * vec2f(0.7548776662, 0.5698402910));
}

fn seen(o: vec3f, d: vec3f, tmax: f32) -> bool { return traceScene(o, d, tmax, true, 1u).inst == NONE; }

fn directGI(p: vec3f, po: vec3f, N: vec3f, Ng: vec3f, seed0: u32) -> vec3f {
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
  if (nl == 0u) { return E; }
  var cand = 0u;
  for (var i = 0u; i < nl; i++) { let t = lights[i].posRange; let q = t.xyz - p; if (dot(q, q) < t.w * t.w && lights[i].colorInt.w > 0.0) { cand += 1u; } }
  if (cand == 0u) { return E; }
  let cap = max(P.misc.z, 1u);
  let keep = select(1.0, f32(cap) / f32(cand), cand > cap);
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
    if (seen(po, Ll, sqrt(d2) - 0.02)) { E += lt.colorInt.rgb * lt.colorInt.w * att * nd / keep; }
  }
  return E;
}

fn groundDown() -> vec3f {
  var down = frame.sunColor.rgb * max(frame.sunDir.y, 0.0) * cloudMean();
  for (var di = 0u; di < u32(frame.dirInfo.x); di++) { down += frame.dirs[di].color.rgb * max(frame.dirs[di].dir.y, 0.0); }
  return frame.sunDir.w * (down * 0.8 + skyIrradiance(vec3f(0.0, 1.0, 0.0)));
}

fn skyIn(d: vec3f) -> vec3f {
  if (d.y < 0.0) { return groundDown() / PI; }
  return skyRadiance(d, 0.0) * frame.sky.z / max(frame.exposure.z, 1e-8);
}

fn hitRadiance(h: Hit, o: vec3f, d: vec3f, seed: u32) -> vec3f {
  var Ng = geomNormal(h);
  let back = dot(Ng, d) > 0.0;
  if (back && (instFlags(h.inst) & 16u) == 0u) { return vec3f(0.0); }
  if (back) { Ng = -Ng; }
  var N = hitNormal(h, d);
  if (dot(N, Ng) < 0.0) { N = -N; }
  let hp = o + d * h.t;
  let po = hp + Ng * (2e-3 + h.t * 2e-4);
  let slot = instFlags(h.inst) >> 16u;
  var albedo = triColor(h.tri).rgb; var glow = vec3f(0.0);
  if (slot != 0xffffu) {
    let c = rtMats[slot * 4u]; let pbr = rtMats[slot * 4u + 1u]; let ex = rtMats[slot * 4u + 2u]; let em = rtMats[slot * 4u + 3u];
    var tex = vec4f(1.0); var g = 1.0; var metal = clamp(pbr.y, 0.0, 1.0);
    if (em.w > 0.5) {
      let uv = triUV(h.tri, h.u, h.v) * pbr.w;
      let lod = select(2.0, 8.0, ex.x > 0.5);
      tex = textureSampleLevel(rtAtlas, rtSamp, uv, slot, lod);
      let sf = textureSampleLevel(rtSurf, rtSamp, uv, slot, lod);
      g = sf.w; metal = clamp(sf.z + pbr.y, 0.0, 1.0);
    }
    albedo = tex.rgb * c.rgb * albedo * (1.0 - metal);
    glow = em.rgb * g;
  }
  var E = directGI(hp, po, N, Ng, seed);
  var gs: GISample; gs.w = 0.0; gs.e = vec3f(0.0);
  if (P.ao.w > 0.0 && giCount() > 0u) { gs = giSample(hp, N, -d, N, false); }
  if (gs.w < 1.0) { E += (skyIrradiance(N) + groundDown() * (0.5 - 0.5 * N.y)) * ambientFactor(hp) * (1.0 - gs.w); }
  E += gs.e * P.ao.w;
  return albedo / PI * E + glow;
}

@compute @workgroup_size(8, 8) fn trace(@builtin(global_invocation_id) gid: vec3u) {
  let tw = u32(P.size.z); let th = u32(P.size.w);
  if (gid.x >= tw || gid.y >= th) { return; }
  let t = gid.xy;
  let full = min(vec2u((vec2f(t) + P.jit.xy) * vec2f(P.size.x / P.size.z, P.size.y / P.size.w)), vec2u(u32(P.size.x) - 1u, u32(P.size.y) - 1u));
  let z = textureLoad(rzTex, full, 0).r;
  if (!(z > 0.0) || z > 60000.0) {
    textureStore(rawOut, t, vec4f(0.0));
    textureStore(geoOut, t, vec4f(-1.0, 0.0, f32(full.x), f32(full.y)));
    return;
  }
  let nr = textureLoad(rgTex, full, 0).xyz * 2.0 - 1.0;
  if (!(dot(nr, nr) > 1e-4)) {
    textureStore(rawOut, t, vec4f(0.0));
    textureStore(geoOut, t, vec4f(-1.0, 0.0, f32(full.x), f32(full.y)));
    return;
  }
  let n = normalize(nr);
  let p = worldAt(vec2f(full) + 0.5, z);
  let pw = z * P.camPos.w;
  let V = normalize(P.camPos.xyz - p);
  let o = p + n * (pw * 1.5 + 0.002) + V * pw * 0.5;
  let rays = max(P.misc.y, 1u);
  var sum = vec3f(0.0);
  for (var r = 0u; r < rays; r++) {
    let u = rnd2(t, r * 2u + 7u);
    let d = cosineDir2(n, u.x, u.y);
    let h = traceScene(o, d, P.ao.y, false, 2u);
    var L: vec3f;
    if (h.inst == NONE) { L = skyIn(d); } else { L = hitRadiance(h, o, d, hash((t.x * 19349663u) ^ (t.y * 83492791u) ^ (u32(P.view.w) * 2654435761u) ^ r)); }
    if (any((bitcast<vec3u>(L) & vec3u(0x7f800000u)) == vec3u(0x7f800000u))) { L = vec3f(0.0); }
    sum += min(L, vec3f(P.ao.x));
  }
  textureStore(rawOut, t, vec4f(min(sum * PI / f32(rays), vec3f(6e4)), 1.0));
  textureStore(geoOut, t, vec4f(z, bitcast<f32>(packN(n)), f32(full.x), f32(full.y)));
}
`;

export const RT_GI_TEMPORAL_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(13) var rawTex: texture_2d<f32>;
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(15) var geoPrev: texture_2d<f32>;
@group(0) @binding(16) var histPrev: texture_2d<f32>;
@group(0) @binding(17) var velTex: texture_2d<f32>;
@group(0) @binding(18) var accOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(23) var momPrev: texture_2d<f32>;
@group(0) @binding(24) var momOut: texture_storage_2d<rgba32float, write>;
${RT_LIGHT_COMMON}
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn fin(v: vec4f) -> vec4f { return select(vec4f(0.0), clamp(v, vec4f(0.0), vec4f(6e4)), all((bitcast<vec4u>(v) & vec4u(0x7f800000u)) != vec4u(0x7f800000u))); }

@compute @workgroup_size(8, 8) fn temporal(@builtin(global_invocation_id) gid: vec3u) {
  let tw = i32(P.size.z); let th = i32(P.size.w);
  let t = vec2i(gid.xy);
  if (t.x >= tw || t.y >= th) { return; }
  let g = textureLoad(geoCur, t, 0);
  if (g.x <= 0.0) { textureStore(accOut, t, vec4f(0.0)); textureStore(momOut, t, vec4f(0.0)); return; }
  var raw = fin(textureLoad(rawTex, t, 0)).rgb;
  let n = octN(bitcast<u32>(g.y));
  let full = g.zw + 0.5;
  let p = worldAt(full, g.x);
  let c = P.prevViewProj * vec4f(p, 1.0);
  var prevUV = vec2f(c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5);
  if ((P.misc.w & 4u) != 0u) { prevUV = full / P.size.xy - textureLoad(velTex, vec2i(g.zw), 0).xy; }
  let zExp = c.w;
  let tolT = 2.0 * g.x * P.camPos.w * P.size.y / P.size.w + 0.002;
  var hist = vec3f(0.0); var mom = vec3f(0.0); var wsum = 0.0;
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
      let mp = textureLoad(momPrev, q, 0).xyz;
      if (any((bitcast<vec3u>(mp) & vec3u(0x7f800000u)) == vec3u(0x7f800000u))) { continue; }
      hist += fin(textureLoad(histPrev, q, 0)).rgb * w; mom += mp * w; wsum += w;
    }
  }
  var s1 = vec3f(0.0); var l1 = 0.0; var l2 = 0.0; var sw = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(t + vec2i(x, y), vec2i(0), vec2i(tw - 1, th - 1));
    let gq = textureLoad(geoCur, q, 0);
    if (gq.x <= 0.0) { continue; }
    let w = max(max(0.0, 1.0 - abs(gq.x - g.x) / (0.02 * g.x + 0.02)), planeW(p, n, worldAt(gq.zw + 0.5, gq.x), tolT)) * pow(max(dot(octN(bitcast<u32>(gq.y)), n), 0.0), 8.0);
    if (w <= 0.0) { continue; }
    let rq = fin(textureLoad(rawTex, q, 0)).rgb;
    let lq = lum(rq);
    s1 += rq * w; l1 += lq * w; l2 += lq * lq * w; sw += w;
  } }
  let sm = s1 / max(sw, 1e-4);
  let sv = max(l2 / max(sw, 1e-4) - (l1 / max(sw, 1e-4)) * (l1 / max(sw, 1e-4)), 0.0);
  var out = vec4f(sm, sv * 4.0);
  var m = vec3f(l1 / max(sw, 1e-4), l2 / max(sw, 1e-4), 1.0);
  if (wsum > 0.05) {
    hist /= wsum; mom /= wsum;
    let len = min(mom.z + 1.0, P.fwd.w);
    let a = 1.0 / len;
    let hl = lum(hist);
    let rl = lum(raw);
    if (len > 8.0) { let cap = hl * 24.0 + 1e-4; if (rl > cap) { raw *= cap / rl; } }
    let ml = mix(mom.xy, vec2f(lum(raw), lum(raw) * lum(raw)), max(a, 0.05));
    var v = max(ml.y - ml.x * ml.x, 0.0);
    if (len < 4.0) { v = max(v, sv * 4.0 / len); }
    out = vec4f(mix(hist, raw, a), v);
    m = vec3f(ml, len);
  }
  textureStore(accOut, t, fin(out));
  textureStore(momOut, t, select(vec4f(0.0), vec4f(m, 0.0), all((bitcast<vec3u>(m) & vec3u(0x7f800000u)) != vec3u(0x7f800000u))));
}
`;

export const RT_GI_ATROUS_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(19) var srcTex: texture_2d<f32>;
@group(0) @binding(22) var dstTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(25) var<uniform> F: vec4f;
${RT_LIGHT_COMMON}
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn fin(v: vec4f) -> vec4f { return select(vec4f(0.0), clamp(v, vec4f(0.0), vec4f(6e4)), all((bitcast<vec4u>(v) & vec4u(0x7f800000u)) != vec4u(0x7f800000u))); }

@compute @workgroup_size(8, 8) fn atrous(@builtin(global_invocation_id) gid: vec3u) {
  let tw = i32(P.size.z); let th = i32(P.size.w);
  let t = vec2i(gid.xy);
  if (t.x >= tw || t.y >= th) { return; }
  let g = textureLoad(geoCur, t, 0);
  let c = fin(textureLoad(srcTex, t, 0));
  if (g.x <= 0.0) { textureStore(dstTex, t, c); return; }
  let n = octN(bitcast<u32>(g.y));
  let p = worldAt(g.zw + 0.5, g.x);
  let st = i32(F.x);
  let tol = (1.5 + f32(st)) * g.x * P.camPos.w * P.size.y / P.size.w + 0.002;
  var vs = 0.0; var vw = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(t + vec2i(x, y), vec2i(0), vec2i(tw - 1, th - 1));
    let k = select(0.5, 1.0, x == 0) * select(0.5, 1.0, y == 0);
    vs += fin(textureLoad(srcTex, q, 0)).w * k; vw += k;
  } }
  let lc = lum(c.rgb);
  let sig = F.y * sqrt(max(vs / vw, 0.0)) + 1e-4 + lc * 0.02;
  var acc = c.rgb; var var2 = c.w; var wsum = 1.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    if (x == 0 && y == 0) { continue; }
    let q = t + vec2i(x, y) * st;
    if (q.x < 0 || q.y < 0 || q.x >= tw || q.y >= th) { continue; }
    let gq = textureLoad(geoCur, q, 0);
    if (gq.x <= 0.0) { continue; }
    let s = fin(textureLoad(srcTex, q, 0));
    let h = select(1.0, 0.5, x != 0) * select(1.0, 0.5, y != 0);
    let wp = planeW(p, n, worldAt(gq.zw + 0.5, gq.x), tol);
    let wn = pow(max(dot(octN(bitcast<u32>(gq.y)), n), 0.0), 32.0);
    let wl = exp(-abs(lum(s.rgb) - lc) / sig);
    let w = h * wp * wn * wl;
    if (w <= 1e-5) { continue; }
    acc += s.rgb * w; var2 += s.w * w * w; wsum += w;
  } }
  textureStore(dstTex, t, fin(vec4f(acc / wsum, var2 / (wsum * wsum))));
}
`;

export const RT_GI_RESOLVE_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(9) var linDepth: texture_2d<f32>;
@group(0) @binding(10) var gbuf: texture_2d<f32>;
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(19) var srcTex: texture_2d<f32>;
@group(0) @binding(22) var giOut: texture_storage_2d<rgba16float, write>;
${RT_LIGHT_COMMON}

fn fin(v: vec4f) -> vec4f { return select(vec4f(0.0), clamp(v, vec4f(0.0), vec4f(6e4)), all((bitcast<vec4u>(v) & vec4u(0x7f800000u)) != vec4u(0x7f800000u))); }

@compute @workgroup_size(8, 8) fn resolve(@builtin(global_invocation_id) gid: vec3u) {
  let W = u32(P.size.x); let H = u32(P.size.y);
  if (gid.x >= W || gid.y >= H) { return; }
  let q = gid.xy;
  let z = textureLoad(linDepth, q, 0).r;
  if (!(z > 0.0) || z > 60000.0) { textureStore(giOut, q, vec4f(0.0)); return; }
  let n = normalize(textureLoad(gbuf, q, 0).xyz * 2.0 - 1.0);
  let tw = i32(P.size.z); let th = i32(P.size.w);
  let scale = vec2f(P.size.z / P.size.x, P.size.w / P.size.y);
  let tc = (vec2f(q) + 0.5) * scale;
  let pwT = z * P.camPos.w / scale.y;
  let p = worldAt(vec2f(q) + 0.5, z);
  let tol = 1.5 * pwT + 0.002;
  var acc = vec3f(0.0); var wsum = 0.0;
  let base = vec2i(floor(tc - 0.5)); let fr = tc - 0.5 - floor(tc - 0.5);
  for (var y = -1; y <= 2; y++) { for (var x = -1; x <= 2; x++) {
    let s = clamp(base + vec2i(x, y), vec2i(0), vec2i(tw - 1, th - 1));
    let g = textureLoad(geoCur, s, 0);
    if (g.x <= 0.0) { continue; }
    let dx = abs(f32(x) - fr.x); let dy = abs(f32(y) - fr.y);
    let wb = max(0.0, 1.5 - dx) * max(0.0, 1.5 - dy) + 1e-3;
    let wz = max(max(0.0, 1.0 - abs(g.x - z) / (0.015 * z + 0.01)), planeW(p, n, worldAt(g.zw + 0.5, g.x), tol * (1.0 + max(dx, dy) * 0.5)));
    let w = wb * wz * pow(max(dot(octN(bitcast<u32>(g.y)), n), 0.0), 8.0);
    acc += fin(textureLoad(srcTex, s, 0)).rgb * w; wsum += w;
  } }
  var e = fin(textureLoad(srcTex, clamp(vec2i(tc), vec2i(0), vec2i(tw - 1, th - 1)), 0)).rgb;
  if (wsum > 1e-4) { e = acc / wsum; }
  textureStore(giOut, q, vec4f(fin(vec4f(e, 0.0)).rgb * P.ao.z, 1.0));
}
`;
