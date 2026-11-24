// Screen-space passes: temporal anti-aliasing (resolve with motion vectors, Catmull-Rom history, variance clipping), GTAO
// ambient occlusion (horizon search, bilateral blur, temporal accumulation), scene color mips and the debug blits of the
// screen buffers. All full-screen triangles (FULLSCREEN).
import { FULLSCREEN } from './post.js';

/** TAA resolve: this frame (jittered) blended with the reprojected history, clipped to the neighborhood's color range. */
export const TAA_WGSL = FULLSCREEN + /* wgsl */ `
struct P { invVP: mat4x4f, prevVP: mat4x4f, camPos: vec4f, res: vec4f, p: vec4f }; // p: x feedback, y reset, z motion feedback, w sharpness
@group(0) @binding(0) var cur: texture_2d<f32>;
@group(0) @binding(1) var hist: texture_2d<f32>;
@group(0) @binding(2) var vel: texture_2d<f32>;
@group(0) @binding(3) var depthTex: texture_2d<f32>;
@group(0) @binding(4) var samp: sampler;
@group(0) @binding(5) var<uniform> U: P;
fn toY(c: vec3f) -> vec3f { return vec3f(dot(c, vec3f(0.25, 0.5, 0.25)), dot(c, vec3f(0.5, 0.0, -0.5)), dot(c, vec3f(-0.25, 0.5, -0.25))); }
fn fromY(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
// tone-mapped weights keep bright pixels from dominating (no fireflies, stable edges against the sky)
fn tm(c: vec3f) -> vec3f { return c / (1.0 + max(c.r, max(c.g, c.b))); }
fn itm(c: vec3f) -> vec3f { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-4); }
fn histCR(uv: vec2f) -> vec3f {
  // Catmull-Rom with 5 bilinear taps (sharp history: the image does not soften while still)
  let ts = U.res.zw; let pos = uv * U.res.xy; let c = floor(pos - 0.5) + 0.5; let f = pos - c;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2; let o12 = w2 / w12;
  let t0 = (c - 1.0) * ts; let t3 = (c + 2.0) * ts; let t12 = (c + o12) * ts;
  var r = textureSampleLevel(hist, samp, vec2f(t12.x, t0.y), 0.0).rgb * (w12.x * w0.y);
  r += textureSampleLevel(hist, samp, vec2f(t0.x, t12.y), 0.0).rgb * (w0.x * w12.y);
  r += textureSampleLevel(hist, samp, t12, 0.0).rgb * (w12.x * w12.y);
  r += textureSampleLevel(hist, samp, vec2f(t3.x, t12.y), 0.0).rgb * (w3.x * w12.y);
  r += textureSampleLevel(hist, samp, vec2f(t12.x, t3.y), 0.0).rgb * (w12.x * w3.y);
  let wsum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(r / wsum, vec3f(0.0));
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let ip = vec2i(in.pos.xy);
  let dims = vec2i(U.res.xy) - 1;
  let c0 = textureLoad(cur, ip, 0).rgb;
  // neighborhood: color moments (YCoCg, tone-mapped) and the nearest depth (its motion keeps edges from ghosting)
  var m1 = vec3f(0.0); var m2 = vec3f(0.0); var mn = vec3f(1e9); var mx = vec3f(-1e9);
  var best = 1e9; var bestP = ip;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(ip + vec2i(x, y), vec2i(0), dims);
    let c = toY(tm(textureLoad(cur, q, 0).rgb));
    m1 += c; m2 += c * c; mn = min(mn, c); mx = max(mx, c);
    let d = textureLoad(depthTex, q, 0).r;
    if (d < best) { best = d; bestP = q; }
  } }
  m1 /= 9.0; m2 /= 9.0;
  // motion: the prepass's vectors; the sky (no geometry) moves only with the camera's rotation
  var v = textureLoad(vel, bestP, 0).xy;
  if (best > 60000.0) {
    let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
    let wp = U.invVP * vec4f(ndc, 1.0, 1.0);
    let dir = wp.xyz / wp.w - U.camPos.xyz;
    let pc = U.prevVP * vec4f(dir, 0.0);
    let puv = pc.xy / pc.w * vec2f(0.5, -0.5) + 0.5;
    v = select(vec2f(0.0), in.uv - puv, pc.w > 0.0);
  }
  let puv = in.uv - v;
  if (U.p.y > 0.5 || any(puv < vec2f(0.0)) || any(puv > vec2f(1.0))) { return vec4f(c0, 1.0); }
  let h = toY(tm(histCR(puv)));
  // variance clipping toward the neighborhood mean (keeps detail, rejects stale history)
  let sigma = sqrt(max(m2 - m1 * m1, vec3f(0.0)));
  let lo = max(mn, m1 - sigma * 1.25); let hi = min(mx, m1 + sigma * 1.25);
  let ctr = (lo + hi) * 0.5; let ext = max((hi - lo) * 0.5, vec3f(1e-5));
  let off = h - ctr; let a = abs(off / ext); let ma = max(a.x, max(a.y, a.z));
  let hc = select(h, ctr + off / ma, ma > 1.0);
  let speed = length(v * U.res.xy);
  let fb = mix(U.p.x, U.p.z, clamp(speed / 6.0, 0.0, 1.0));
  // slight sharpening of this frame's sample against its neighborhood mean (offsets the resolve's softness)
  let cs = toY(tm(c0)); let cur2 = cs + (cs - m1) * U.p.w;
  let o = mix(cur2, hc, fb);
  return vec4f(max(itm(fromY(o)), vec3f(0.0)), 1.0);
}
`;

/**
 * GTAO (Jimenez et al. 2016): per pixel of the AO buffer, `slices` directions (rotated per pixel and per frame), horizons
 * searched `steps` texels on each side within `radius` meters, the visible arc integrated around the projected normal.
 * Output rg: visibility, linear depth (for the bilateral blur, the history test and the upsampling in the shader).
 */
export const GTAO_WGSL = FULLSCREEN + /* wgsl */ `
struct P { view: mat4x4f, proj: vec4f, res: vec4f, p: vec4f, q: vec4f }; // proj: P00 P11 jitter; res: full w h, ao w h; p: radius, slices, steps, frame; q: x falloff
@group(0) @binding(0) var gbuf: texture_2d<f32>;
@group(0) @binding(1) var<uniform> U: P;
@group(0) @binding(2) var depthTex: texture_2d<f32>;
const PI = 3.14159265;
fn viewPos(px: vec2f, d: f32) -> vec3f {
  let ndc = vec2f(px.x / U.res.x * 2.0 - 1.0, 1.0 - px.y / U.res.y * 2.0) - U.proj.zw;
  return vec3f(ndc.x * d / U.proj.x, ndc.y * d / U.proj.y, -d);
}
fn depthAt(px: vec2f) -> f32 { return textureLoad(depthTex, clamp(vec2i(px), vec2i(0), vec2i(U.res.xy) - 1), 0).r; }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let scale = U.res.x / U.res.z;
  let px = floor(floor(in.pos.xy) * scale) + 0.5; // a full-resolution pixel center (its depth is exact there)
  let g = textureLoad(gbuf, clamp(vec2i(px), vec2i(0), vec2i(U.res.xy) - 1), 0);
  let d = depthAt(px);
  if (d > 60000.0 || g.a < 0.5) { return vec4f(1.0, d, 0.0, 1.0); }
  let P = viewPos(px, d);
  let N = normalize((U.view * vec4f(g.xyz * 2.0 - 1.0, 0.0)).xyz);
  let V = normalize(-P);
  let radius = U.p.x;
  let rpx = radius * U.proj.y * 0.5 * U.res.y / d; // the radius in full-resolution pixels at this depth
  if (rpx < 1.0) { return vec4f(1.0, d, 0.0, 1.0); }
  // noise: interleaved gradient noise in space, rotated by the frame index (temporal accumulation averages it)
  let ip = floor(in.pos.xy);
  let fr = U.p.w;
  let n1 = fract(52.9829189 * fract(dot(ip + fr * vec2f(5.588238, 5.588238), vec2f(0.06711056, 0.00583715))));
  let n2 = fract(n1 * 1.6180339 + fr * 0.7548777);
  let slices = i32(U.p.y); let steps = i32(U.p.z);
  var vis = 0.0;
  for (var s = 0; s < slices; s++) {
    let phi = (f32(s) + n1) * PI / f32(slices);
    let dir = vec2f(cos(phi), sin(phi));
    let dirV = vec3f(dir.x, -dir.y, 0.0);
    let ortho = dirV - V * dot(dirV, V);
    let axis = normalize(cross(dirV, V));
    let pn = N - axis * dot(N, axis);
    let pl = length(pn);
    if (pl < 1e-4) { continue; }
    let cosN = clamp(dot(pn / pl, V), -1.0, 1.0);
    let n = sign(dot(pn, ortho)) * acos(cosN);
    var hc = vec2f(-1.0);
    for (var side = 0; side < 2; side++) {
      let sd = select(-1.0, 1.0, side == 1);
      for (var j = 0; j < steps; j++) {
        let t = (f32(j) + n2) / f32(steps);
        let o = dir * sd * max(t * t * rpx, f32(j + 1));
        let sp = floor(px + o) + 0.5; // snapped to the pixel whose depth is read
        if (any(sp < vec2f(0.0)) || any(sp >= U.res.xy)) { break; }
        let sdp = depthAt(sp);
        let S = viewPos(sp, sdp);
        let D = S - P; let l2 = dot(D, D);
        let fall = clamp(1.0 - l2 / (radius * radius), 0.0, 1.0);
        let ch = mix(-1.0, dot(D, V) * inverseSqrt(max(l2, 1e-8)), fall);
        hc[side] = max(hc[side], ch);
      }
    }
    var h0 = -acos(clamp(hc.x, -1.0, 1.0)); var h1 = acos(clamp(hc.y, -1.0, 1.0));
    h0 = n + max(h0 - n, -PI * 0.5); h1 = n + min(h1 - n, PI * 0.5);
    let sn = sin(n);
    vis += pl * 0.25 * ((cosN + 2.0 * h0 * sn - cos(2.0 * h0 - n)) + (cosN + 2.0 * h1 * sn - cos(2.0 * h1 - n)));
  }
  return vec4f(clamp(vis / f32(slices), 0.0, 1.0), d, 0.0, 1.0);
}
`;

/** AO denoise: 4x4 bilateral blur (depth-aware), then a temporal blend with last frame's result reprojected. */
export const AO_BLUR_WGSL = FULLSCREEN + /* wgsl */ `
struct P { invView: mat4x4f, prevVP: mat4x4f, proj: vec4f, res: vec4f, p: vec4f }; // res: ao w h, 1/w 1/h; p: x feedback, y reset
@group(0) @binding(0) var raw: texture_2d<f32>;
@group(0) @binding(1) var hist: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> U: P;
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let ip = vec2i(in.pos.xy); let dims = vec2i(U.res.xy) - 1;
  let c = textureLoad(raw, ip, 0); let d = c.y;
  if (d > 60000.0) { return vec4f(1.0, d, 0.0, 1.0); }
  var s = 0.0; var w = 0.0;
  for (var y = -2; y <= 1; y++) { for (var x = -2; x <= 1; x++) {
    let t = textureLoad(raw, clamp(ip + vec2i(x, y), vec2i(0), dims), 0);
    let k = 1.0 / (1e-3 + abs(t.y - d) / d * 40.0);
    s += t.x * k; w += k;
  } }
  var ao = s / w;
  // temporal: reproject this pixel's position into last frame's AO
  let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0) - U.proj.zw;
  let vp = vec3f(ndc.x * d / U.proj.x, ndc.y * d / U.proj.y, -d);
  let wp = (U.invView * vec4f(vp, 1.0)).xyz;
  let pc = U.prevVP * vec4f(wp, 1.0);
  let puv = pc.xy / pc.w * vec2f(0.5, -0.5) + 0.5;
  if (U.p.y < 0.5 && pc.w > 0.0 && all(puv > vec2f(0.0)) && all(puv < vec2f(1.0))) {
    let h = textureSampleLevel(hist, samp, puv, 0.0);
    let ok = abs(h.y - pc.w) < 0.04 * pc.w + 0.02;
    if (ok) { ao = mix(ao, h.x, U.p.x); }
  }
  return vec4f(ao, d, 0.0, 1.0);
}
`;

/** Scene color mip: one 2x2 box step from the level above (refraction blur of rough glass, SSR on rough surfaces). */
export const MIP_WGSL = FULLSCREEN + /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let c = textureSampleLevel(src, samp, in.uv, 0.0).rgb;
  return vec4f(select(min(c, vec3f(6e4)), vec3f(0.0), c != c), 1.0); // no NaN or infinity spreads through the mips
}
`;

/** Debug blits of screen buffers: 0 AO, 1 motion vectors, 2 light shadow atlas, 3 prepass normals. */
export const SCREEN_DEBUG_WGSL = FULLSCREEN + /* wgsl */ `
struct P { mode: vec4f };
@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var dtex: texture_depth_2d;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> U: P;
fn srgb(c: vec3f) -> vec3f { return pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)); }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let m = i32(U.mode.x);
  if (m == 0) { let a = textureSampleLevel(tex, samp, in.uv, 0.0).r; return vec4f(vec3f(a), 1.0); }
  if (m == 1) { let v = textureSampleLevel(tex, samp, in.uv, 0.0).xy * U.mode.y; return vec4f(srgb(vec3f(0.5 + v.x * 20.0, 0.5 + v.y * 20.0, 0.5)), 1.0); }
  if (m == 2) { let d = textureLoad(dtex, vec2i(in.uv * vec2f(textureDimensions(dtex))), 0); return vec4f(vec3f(pow(1.0 - d, 0.35)), 1.0); }
  let g = textureSampleLevel(tex, samp, in.uv, 0.0);
  if (m == 4) { return vec4f(srgb(g.rgb / (1.0 + g.rgb)), 1.0); }
  return vec4f(g.xyz, 1.0);
}
`;
