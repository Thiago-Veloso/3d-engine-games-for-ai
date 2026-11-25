import { FRAME } from './common.js';

const VOL_STRUCT = `
struct Vol {
  grid: vec4f,
  range: vec4f,
  jitter: vec4f,
  medium: vec4f,
  albedo: vec4f,
  light: vec4f,
  proj: vec4f,
  invView: mat4x4f,
  prevVP: mat4x4f,
  user: array<vec4f, 4>,
};
fn volDepth(s: f32) -> f32 { return V.range.x * exp(s / V.grid.z * V.range.z); }
fn volSlice(d: f32) -> f32 { return log(max(d, 1e-4) / V.range.x) / V.range.z * V.grid.z; }
`;

export const volumeInjectWGSL = (hook = {}) => FRAME + VOL_STRUCT + `
@group(1) @binding(0) var<uniform> V: Vol;
@group(1) @binding(1) var hist: texture_2d<f32>;
@group(1) @binding(2) var histSamp: sampler;
fn volShadow(wpos: vec3f, slot: i32, L: vec3f) -> f32 {
  let count = i32(frame.shadow.w);
  if (count == 0) { return 1.0; }
  let depth = viewDepth(wpos);
  var c = 0;
  for (var i = 0; i < 4; i++) { if (i < count && depth > frame.splits[i]) { c = i + 1; } }
  if (c >= count) { return 1.0; }
  var m = frame.cascade[c];
  if (slot >= 0) { m = frame.dirCascade[slot * 4 + c]; }
  let base = select(0, (slot + 1) * count, slot >= 0);
  let p = m * vec4f(wpos, 1.0);
  let uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0))) { return 1.0; }
  let tw = frame.cascadeTexel[c];
  let s = textureSampleCompareLevel(shadowMap, shadowSampler, uv, base + c, p.z - frame.shadow.y * tw / (tw / frame.shadow.x + frame.counts.w) * 2.0);
  let last = frame.splits[count - 1];
  return mix(s, 1.0, smoothstep(last * 0.85, last, depth) * select(0.0, 1.0, c == count - 1));
}
fn phaseHG(mu: f32, g: f32) -> f32 { let g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5)); }
${hook.functions || ''}
struct VOut { @builtin(position) pos: vec4f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  var o: VOut;
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  return o;
}
fn froxelHistory(wpos: vec3f) -> vec4f {
  let c = V.prevVP * vec4f(wpos, 1.0);
  if (c.w <= 1e-4 && V.range.w < 0.5) { return vec4f(-1.0); }
  let w = select(c.w, 1.0, V.range.w > 0.5);
  let uv = vec2f(c.x / w * 0.5 + 0.5, 0.5 - c.y / w * 0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec4f(-1.0); }
  let d = select(c.w, viewDepth(wpos), V.range.w > 0.5);
  let sf = volSlice(d) - 0.5;
  if (sf < 0.0 || sf > V.grid.z - 1.0) { return vec4f(-1.0); }
  let s0 = floor(sf); let k = sf - s0;
  let tiles = V.grid.w; let G = V.grid.xy; let size = G * vec2f(tiles, ceil(V.grid.z / tiles));
  let cell = clamp(uv * G, vec2f(0.5), G - 0.5);
  let t0 = vec2f(s0 % tiles, floor(s0 / tiles)); let s1 = min(s0 + 1.0, V.grid.z - 1.0); let t1 = vec2f(s1 % tiles, floor(s1 / tiles));
  let a = textureSampleLevel(hist, histSamp, (t0 * G + cell) / size, 0.0);
  let b = textureSampleLevel(hist, histSamp, (t1 * G + cell) / size, 0.0);
  return mix(a, b, k);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let px = floor(in.pos.xy);
  let G = V.grid.xy; let tiles = V.grid.w;
  let tile = floor(px / G); let cell = px - tile * G;
  let slice = tile.y * tiles + tile.x;
  if (slice >= V.grid.z) { return vec4f(0.0); }
  let uv = (cell + 0.5 + V.jitter.xy) / G;
  let d = volDepth(slice + 0.5 + V.jitter.z);
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let k = select(d, 1.0, V.range.w > 0.5);
  let vp = vec3f(ndc.x * k / V.proj.x, ndc.y * k / V.proj.y, -d);
  let wpos = (V.invView * vec4f(vp, 1.0)).xyz;
  fragXY = uv * frame.res.xy;
  let rd = normalize(select(wpos - frame.camPos.xyz, -(V.invView * vec4f(0.0, 0.0, 1.0, 0.0)).xyz, V.range.w > 0.5));
  let p = wpos + renderOrigin();
  let t = frame.camPos.w;
  var density = V.medium.x;
  if (V.medium.y > 0.0) { density *= exp(-max(p.y - V.medium.z, 0.0) * V.medium.y); }
  var albedo = V.albedo.rgb;
  var emit = vec3f(0.0);
  var g = V.medium.w;
  ${hook.density || ''}
  density = max(density, 0.0);
  var L = vec3f(0.0);
  if (density > 0.0) {
    if (V.light.y > 0.0 && dot(frame.sunColor.rgb, vec3f(1.0)) > 0.0) { L += frame.sunColor.rgb * phaseHG(dot(rd, frame.sunDir.xyz), g) * volShadow(wpos, -1, frame.sunDir.xyz) * cloudSun(wpos) * V.light.y; }
    for (var di = 0u; di < u32(frame.dirInfo.x); di++) {
      let dl = frame.dirs[di];
      if (dot(dl.color.rgb, vec3f(1.0)) <= 0.0) { continue; }
      var sh = 1.0;
      if (dl.shadow.x > 0.5) { sh = volShadow(wpos, i32(dl.shadow.x - 0.5), dl.dir.xyz); }
      L += dl.color.rgb * phaseHG(dot(rd, dl.dir.xyz), g) * sh * V.light.y;
    }
    if (V.light.x > 0.0) { L += (skyIrradiance(vec3f(0.0, 1.0, 0.0)) + skyIrradiance(-rd)) * 0.5 / (4.0 * PI) * ambientFactor(wpos) * V.light.x; }
    if (V.light.z > 0.0) {
      let clustered = frame.features.z > 0.5;
      var lightN = min(u32(frame.counts.x), 64u);
      var cbase = 0u;
      if (clustered) { cbase = clusterOf(wpos) * (u32(frame.cluster.w) + 1u); lightN = clusterLights[cbase]; }
      for (var kk = 0u; kk < lightN; kk++) {
        var i = kk;
        if (clustered) { i = clusterLights[cbase + 1u + kk]; }
        let lt = lights[i];
        let toL = lt.posRange.xyz - wpos;
        let d2 = dot(toL, toL);
        let r = lt.posRange.w;
        if (d2 > r * r) { continue; }
        let Ll = toL * inverseSqrt(max(d2, 1e-6));
        let fall = clamp(1.0 - pow(d2 / (r * r), 2.0), 0.0, 1.0);
        var att = fall * fall / (d2 + 0.3);
        if (lt.params.z > 0.5) { att *= smoothstep(lt.dirCos.w, lt.params.x, dot(-Ll, lt.dirCos.xyz)); }
        if (att <= 0.0) { continue; }
        if (lt.params.y > 0.5) { att *= localShadowSimple(lt, wpos, Ll); }
        L += lt.colorInt.rgb * lt.colorInt.w * att * phaseHG(dot(rd, Ll), g) * V.light.z;
      }
    }
  }
  var cur = vec4f((L * albedo * density + emit) * frame.exposure.x, density);
  if (V.jitter.w > 0.0) {
    let h = froxelHistory(wpos);
    if (h.x >= 0.0) { cur = mix(cur, h, V.jitter.w); }
  }
  return cur;
}
`;

export const VOLUME_INTEGRATE_WGSL = VOL_STRUCT + `
@group(0) @binding(0) var<uniform> V: Vol;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var dst: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn integrate(@builtin(global_invocation_id) id: vec3u) {
  let G = vec2u(V.grid.xy);
  if (id.x >= G.x || id.y >= G.y) { return; }
  let tiles = u32(V.grid.w); let n = u32(V.grid.z);
  var S = vec3f(0.0); var T = 1.0;
  var prev = V.range.x;
  for (var s = 0u; s < n; s++) {
    let t = vec2u(s % tiles, s / tiles);
    let f = textureLoad(src, vec2i(t * G + id.xy), 0);
    let dn = volDepth(f32(s) + 1.0);
    let ds = dn - select(prev, 0.0, s == 0u);
    prev = dn;
    let sig = max(f.a, 1e-7);
    let tr = exp(-sig * ds);
    S += T * (f.rgb - f.rgb * tr) / sig;
    T *= tr;
    textureStore(dst, vec3i(vec3u(id.xy, s)), vec4f(S, T));
  }
}
`;

export const VOLUME_APPLY_WGSL = VOL_STRUCT + `
@group(0) @binding(0) var<uniform> V: Vol;
@group(0) @binding(1) var vol: texture_3d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var depthTex: texture_2d<f32>;
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  var o: VOut;
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y);
  return o;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let dims = vec2i(textureDimensions(depthTex));
  var d = textureLoad(depthTex, clamp(vec2i(in.pos.xy * V.proj.zw), vec2i(0), dims - 1), 0).r;
  if (d <= 0.0 || d > 60000.0) { d = V.range.y; }
  let sf = clamp(volSlice(min(d, V.range.y)), 0.0, V.grid.z);
  let v = textureSampleLevel(vol, samp, vec3f(in.uv, (max(sf, 1.0) - 0.5) / V.grid.z), 0.0);
  let k = clamp(sf, 0.0, 1.0);
  let S = v.rgb * k; let T = mix(1.0, v.a, k);
  return vec4f(S, T);
}
`;
