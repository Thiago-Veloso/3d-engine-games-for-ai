import { FRAME, GI_IRR, GI_DIST } from './common.js';

const GATHER_COMMON = /* wgsl */`
${FRAME}
@group(1) @binding(0) var gbufTex: texture_2d<f32>;
struct GIBoth { e: vec3f, r: vec3f, w: f32 };

fn gWorld(full: vec2f, z: f32) -> vec3f {
  let ndc = vec2f(full.x * frame.res.z * 2.0 - 1.0, 1.0 - full.y * frame.res.w * 2.0);
  let a = frame.invViewProj * vec4f(ndc, 1.0, 1.0);
  let dir = normalize(a.xyz / a.w - frame.camPos.xyz);
  let fwd = -vec3f(frame.view[0][2], frame.view[1][2], frame.view[2][2]);
  return frame.camPos.xyz + dir * (z / max(dot(dir, fwd), 1e-4));
}
fn gNormal(q: vec2u) -> vec3f { return normalize(textureLoad(gbufTex, q, 0).xyz * 2.0 - 1.0); }
fn gValid(z: f32) -> bool { return z > 0.0 && z < 60000.0; }

fn giBoth(p: vec3f, n: vec3f, V: vec3f, R: vec3f) -> GIBoth {
  var o: GIBoth; o.e = vec3f(0.0); o.r = vec3f(0.0); o.w = 0.0;
  let nv = giCount();
  let h = volumes[GI_BASE];
  let inv = 1.0 / h.center.zw; let shI = u32(h.half.x); let shD = u32(h.half.y); let dy = h.half.z;
  let dw = u32(h.center.z); let dsh = countTrailingZeros(dw); let dy0 = i32(h.half.w);
  let oN = giOctEnc(n); let oR = giOctEnc(R);
  var tw = 0.0;
  for (var k = 0u; k < nv; k++) {
    let v = giVol(k);
    if (v.ready < 0.5) { continue; }
    var room = 1.0;
    if (v.follow > 0.5) { room = 1.0 - tw; if (room < 1e-3) { continue; } }
    let lo = v.origin - v.spacing * 0.5; let hi = v.origin + (vec3f(v.counts) - 0.5) * v.spacing;
    let od = length(max(max(lo - p, p - hi), vec3f(0.0)));
    if (od > 0.0 && od >= v.blend) { continue; }
    let pb = p + n * v.nb + V * v.vb;
    let g = clamp((pb - v.origin) / v.spacing, vec3f(0.0), vec3f(v.counts - 1u));
    let base = min(vec3u(floor(g)), v.counts - 2u);
    let a = g - vec3f(base);
    var e = vec3f(0.0); var r = vec3f(0.0); var ws = 0.0; var conf = 0.0;
    for (var c = 0u; c < 8u; c++) {
      let off = vec3u(c & 1u, (c >> 1u) & 1u, c >> 2u);
      let cell = base + off;
      let i = giIndex(v, cell);
      let pd = giTexel(vec2i(i32(i & (dw - 1u)), dy0 + i32(i >> dsh)));
      if (pd.w > 0.5) { continue; }
      let pp = v.origin + vec3f(cell) * v.spacing + pd.xyz;
      let t3 = select(1.0 - a, a, off == vec3u(1u));
      let tri = t3.x * t3.y * t3.z;
      let toP = normalize(pp - p);
      var w = (dot(toP, n) + 1.0) * 0.5;
      w = w * w + 0.2;
      let bp = pb - pp;
      let dist = length(bp);
      let m = giFetch(giTileAt(i, giOctEnc(bp / max(dist, 1e-5)), shD, ${GI_DIST}.0, dy, inv)).xy;
      var cheb = 1.0;
      if (dist > m.x) { let va = abs(m.x * m.x - m.y); let dd = dist - m.x; cheb = va / (va + dd * dd); cheb = cheb * cheb * cheb; }
      conf += tri * cheb;
      w *= max(0.05, cheb);
      w = max(w, 1e-6);
      if (w < 0.2) { w *= w * w * 25.0; }
      w *= tri;
      e += w * sqrt(max(giFetch(giTileAt(i, oN, shI, ${GI_IRR}.0, 0.0, inv)).rgb, vec3f(0.0)));
      r += w * sqrt(max(giFetch(giTileAt(i, oR, shI, ${GI_IRR}.0, 0.0, inv)).rgb, vec3f(0.0)));
      ws += w;
    }
    if (ws <= 0.0) { continue; }
    var f = 1.0;
    if (od > 0.0) { f = (1.0 - smoothstep(0.0, v.blend, od)) * smoothstep(0.05, 0.4, conf); }
    let me = e / ws; let mr = r / ws;
    f *= room;
    o.e += me * me * v.intensity * f; o.r += mr * mr * v.intensity * f; tw += f;
  }
  if (tw > 1.0) { o.e /= tw; o.r /= tw; tw = 1.0; }
  o.w = tw;
  return o;
}
`;

export const GI_GATHER_WGSL = /* wgsl */`
${GATHER_COMMON}
@group(1) @binding(1) var halfE: texture_storage_2d<rgba16float, write>;
@group(1) @binding(2) var halfR: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8) fn gather(@builtin(global_invocation_id) gid: vec3u) {
  let hs = textureDimensions(halfE);
  if (gid.x >= hs.x || gid.y >= hs.y) { return; }
  let q = min(gid.xy * 2u, vec2u(frame.res.xy) - 1u);
  let z = textureLoad(linDepth, q, 0).r;
  if (!gValid(z)) { textureStore(halfE, gid.xy, vec4f(0.0)); textureStore(halfR, gid.xy, vec4f(0.0)); return; }
  let p = gWorld(vec2f(q) + 0.5, z);
  let n = gNormal(q);
  let V = normalize(frame.camPos.xyz - p);
  let o = giBoth(p, n, V, reflect(-V, n));
  textureStore(halfE, gid.xy, vec4f(o.e, o.w));
  textureStore(halfR, gid.xy, vec4f(o.r, 1.0));
}
`;

export const GI_UPSAMPLE_WGSL = /* wgsl */`
${GATHER_COMMON}
@group(1) @binding(3) var halfETex: texture_2d<f32>;
@group(1) @binding(4) var halfRTex: texture_2d<f32>;
@group(1) @binding(5) var outTex: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8) fn upsample(@builtin(global_invocation_id) gid: vec3u) {
  let W = u32(frame.res.x); let H = u32(frame.res.y);
  if (gid.x >= W || gid.y >= H) { return; }
  let q = gid.xy;
  let z = textureLoad(linDepth, q, 0).r;
  if (!gValid(z)) { textureStore(outTex, q, vec4f(0.0)); textureStore(outTex, q + vec2u(W, 0u), vec4f(0.0)); return; }
  let n = gNormal(q);
  let p = gWorld(vec2f(q) + 0.5, z);
  let hs = vec2i(textureDimensions(halfETex));
  let hb = vec2i(q) / 2;
  let tol = 4.0 * z / (frame.proj.y * frame.res.y) + 0.001 * z;
  var e = vec4f(0.0); var r = vec3f(0.0); var ws = 0.0;
  var e2 = vec4f(0.0); var r2 = vec3f(0.0); var ws2 = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let h = hb + vec2i(x, y);
    if (h.x < 0 || h.y < 0 || h.x >= hs.x || h.y >= hs.y) { continue; }
    let s = min(vec2u(h * 2), vec2u(W - 1u, H - 1u));
    let d = vec2f(s) - vec2f(q);
    let wb = max(0.0, 2.0 - abs(d.x)) * max(0.0, 2.0 - abs(d.y));
    if (wb <= 0.0) { continue; }
    let zs = textureLoad(linDepth, s, 0).r;
    if (!gValid(zs)) { continue; }
    let wp = max(0.0, 1.0 - abs(dot(gWorld(vec2f(s) + 0.5, zs) - p, n)) / tol);
    if (wp <= 0.0) { continue; }
    let wn = pow(max(dot(gNormal(s), n), 0.0), 8.0);
    let w = wb * wp * wn;
    let se = textureLoad(halfETex, h, 0); let sr = textureLoad(halfRTex, h, 0).rgb;
    e2 += se * wb * wp; r2 += sr * wb * wp; ws2 += wb * wp;
    if (w <= 1e-4) { continue; }
    e += se * w; r += sr * w; ws += w;
  } }
  if (ws > 1e-3) { e /= ws; r /= ws; }
  else if (ws2 > 0.05 && z > 6.0) { e = e2 / ws2; r = r2 / ws2; }
  else {
    let V = normalize(frame.camPos.xyz - p);
    let o = giBoth(p, n, V, reflect(-V, n));
    e = vec4f(o.e, o.w); r = o.r;
  }
  textureStore(outTex, q, e);
  textureStore(outTex, q + vec2u(W, 0u), vec4f(r, 1.0));
}
`;
