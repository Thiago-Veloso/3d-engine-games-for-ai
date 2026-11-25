import { RT_LIGHT_PARAMS, RT_LIGHT_COMMON } from './rt-lighting.js';

export const RT_LOCAL_TEMPORAL_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(13) var rawTex: texture_2d<f32>;
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(15) var geoPrev: texture_2d<f32>;
@group(0) @binding(16) var histPrev: texture_2d<f32>;
@group(0) @binding(17) var velTex: texture_2d<f32>;
@group(0) @binding(18) var histOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(19) var lenTex: texture_2d<f32>;
${RT_LIGHT_COMMON}

@compute @workgroup_size(8, 8) fn temporal(@builtin(global_invocation_id) gid: vec3u) {
  let tw = i32(P.size.z); let th = i32(P.size.w);
  let t = vec2i(gid.xy);
  if (t.x >= tw || t.y >= th) { return; }
  let raw = textureLoad(rawTex, t, 0);
  let g = textureLoad(geoCur, t, 0);
  if (g.x <= 0.0) { textureStore(histOut, t, vec4f(1.0)); return; }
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
  var lo = raw; var hi = raw; var sm = vec4f(0.0); var sw = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(t + vec2i(x, y), vec2i(0), vec2i(tw - 1, th - 1));
    let gq = textureLoad(geoCur, q, 0);
    if (gq.x <= 0.0) { continue; }
    let rq = textureLoad(rawTex, q, 0);
    lo = min(lo, rq); hi = max(hi, rq);
    let w = max(max(0.0, 1.0 - abs(gq.x - g.x) / (0.02 * g.x + 0.02)), planeW(p, n, worldAt(gq.zw + 0.5, gq.x), tolT)) * pow(max(dot(octN(bitcast<u32>(gq.y)), n), 0.0), 8.0);
    sm += rq * w; sw += w;
  } }
  var out = select(raw, sm / sw, sw > 1e-3);
  if (wsum > 0.05) {
    hist /= wsum;
    let len = max(textureLoad(lenTex, t, 0).w, 1.0);
    out = mix(clamp(hist, lo - 0.15, hi + 0.15), raw, 1.0 / len);
  }
  textureStore(histOut, t, clamp(finite4(out), vec4f(0.0), vec4f(1.0)));
}
`;

export const RT_LOCAL_RESOLVE_WGSL = /* wgsl */`
${RT_LIGHT_PARAMS}
@group(0) @binding(9) var linDepth: texture_2d<f32>;
@group(0) @binding(10) var gbuf: texture_2d<f32>;
@group(0) @binding(14) var geoCur: texture_2d<f32>;
@group(0) @binding(19) var histTex: texture_2d<f32>;
@group(0) @binding(20) var lenTex: texture_2d<f32>;
@group(0) @binding(22) var visOut: texture_storage_2d<rgba16float, write>;
${RT_LIGHT_COMMON}

@compute @workgroup_size(8, 8) fn resolve(@builtin(global_invocation_id) gid: vec3u) {
  let W = u32(P.size.x); let H = u32(P.size.y);
  if (gid.x >= W || gid.y >= H) { return; }
  let q = gid.xy;
  let z = textureLoad(linDepth, q, 0).r;
  if (!(z > 0.0) || z > 60000.0) { textureStore(visOut, q, vec4f(1.0)); return; }
  let n = normalize(textureLoad(gbuf, q, 0).xyz * 2.0 - 1.0);
  let tw = i32(P.size.z); let th = i32(P.size.w);
  let scale = vec2f(P.size.z / P.size.x, P.size.w / P.size.y);
  let tc = (vec2f(q) + 0.5) * scale;
  let pwT = z * P.camPos.w / scale.y;
  let p = worldAt(vec2f(q) + 0.5, z);
  let tol = 1.5 * pwT + 0.002;
  let ci = clamp(vec2i(tc), vec2i(0), vec2i(tw - 1, th - 1));
  let len = max(textureLoad(lenTex, ci, 0).w, 1.0);
  let radius = 1.0 + 4.0 / sqrt(len);
  let rot = fract(52.9829189 * fract(dot(vec2f(q), vec2f(0.06711056, 0.00583715)) + f32(u32(P.view.w) % 64u) * 0.618034)) * 6.2831853;
  var acc = vec4f(0.0); var wsum = 0.0;
  for (var i = 0; i < 10; i++) {
    let fi = f32(i) + 0.5;
    let r = sqrt(fi / 10.0) * radius;
    let a = fi * 2.39996323 + rot;
    let off = vec2f(cos(a), sin(a)) * r;
    let s = clamp(vec2i(floor(tc + off)), vec2i(0), vec2i(tw - 1, th - 1));
    let g = textureLoad(geoCur, s, 0);
    if (g.x <= 0.0) { continue; }
    let wz = max(max(0.0, 1.0 - abs(g.x - z) / (0.02 * z * (1.0 + r * 0.25) + 0.01)), planeW(p, n, worldAt(g.zw + 0.5, g.x), tol * (1.0 + r * 0.25)));
    let w = exp(-2.0 * dot(off, off) / (radius * radius)) * wz * pow(max(dot(octN(bitcast<u32>(g.y)), n), 0.0), 8.0);
    acc += textureLoad(histTex, s, 0) * w; wsum += w;
  }
  var v = textureLoad(histTex, ci, 0);
  if (wsum > 1e-4) { v = acc / wsum; }
  textureStore(visOut, q, clamp(finite4(v), vec4f(0.0), vec4f(1.0)));
}
`;
