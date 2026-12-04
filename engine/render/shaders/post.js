export const FULLSCREEN = `
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: VOut; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o;
}
`;

export const BLOOM_DOWN_WGSL = FULLSCREEN + `
struct P { texel: vec4f };
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> p: P;
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let t = p.texel.xy;
  let s0 = textureSample(src, samp, in.uv);
  let s1 = textureSample(src, samp, in.uv + vec2f(-t.x, -t.y));
  let s2 = textureSample(src, samp, in.uv + vec2f(t.x, -t.y));
  let s3 = textureSample(src, samp, in.uv + vec2f(-t.x, t.y));
  let s4 = textureSample(src, samp, in.uv + vec2f(t.x, t.y));
  var c = s0 * 0.5 + (s1 + s2 + s3 + s4) * 0.125;
  if (p.texel.w > 0.5) {
    let w0 = 0.5 / (1.0 + luma(s0.rgb));
    let w1 = 0.125 / (1.0 + luma(s1.rgb));
    let w2 = 0.125 / (1.0 + luma(s2.rgb));
    let w3 = 0.125 / (1.0 + luma(s3.rgb));
    let w4 = 0.125 / (1.0 + luma(s4.rgb));
    c = (s0 * w0 + s1 * w1 + s2 * w2 + s3 * w3 + s4 * w4) / (w0 + w1 + w2 + w3 + w4);
    let l = max(c.r, max(c.g, c.b));
    c = c * max(l - p.texel.z, 0.0) / max(l, 1e-4);
    c = min(c, vec4f(100.0));
  }
  return c;
}
`;

export const BLOOM_UP_WGSL = FULLSCREEN + `
struct P { texel: vec4f };
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> p: P;
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let t = p.texel.xy;
  var c = vec4f(0.0);
  c += textureSample(src, samp, in.uv + vec2f(-t.x, 0.0)) * 0.25;
  c += textureSample(src, samp, in.uv + vec2f(t.x, 0.0)) * 0.25;
  c += textureSample(src, samp, in.uv + vec2f(0.0, -t.y)) * 0.25;
  c += textureSample(src, samp, in.uv + vec2f(0.0, t.y)) * 0.25;
  return c * p.texel.z;
}
`;

export const TONEMAP_WGSL = FULLSCREEN + `
struct P { a: vec4f, b: vec4f, night: vec4f, tint: vec4f, c: vec4f };
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var bloom: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> p: P;
fn aces(x: vec3f) -> vec3f {
  let m1 = mat3x3f(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  let m2 = mat3x3f(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  let v = m1 * x;
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(m2 * (max(a / b, vec3f(0.0)) + p.c.x * v * exp(-v / 0.02)), vec3f(0.0), vec3f(1.0));
}
fn toSrgb(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  var c = textureSample(hdr, samp, in.uv).rgb;
  if (p.b.w > 1.5) { return vec4f(max(c * p.a.x, vec3f(0.0)), 1.0); }
  if (p.b.w > 0.5) { return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), 1.0); }
  c += textureSample(bloom, samp, in.uv).rgb * p.a.y;
  if (p.night.x > 0.0) {
    let Y = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    let V = dot(c, vec3f(0.04, 0.58, 0.38)) * mix(1.0, Y / max(dot(c, vec3f(0.04, 0.58, 0.38)), 1e-9), p.night.w);
    let sigma = p.night.x * p.night.z / (p.night.z + Y * p.night.y);
    c = mix(c, V * p.tint.rgb, clamp(sigma, 0.0, 1.0));
  }
  c *= p.a.x;
  c *= vec3f(1.0 + p.b.y * 0.06, 1.0, 1.0 - p.b.y * 0.06);
  var m = aces(c);
  let l = dot(m, vec3f(0.2126, 0.7152, 0.0722));
  m = mix(vec3f(l), m, p.a.w);
  m = clamp(0.18 * pow(max(m, vec3f(0.0)) / 0.18, vec3f(p.b.x)), vec3f(0.0), vec3f(1.0));
  let d = in.uv - 0.5;
  m *= 1.0 - p.a.z * dot(d, d) * 1.6;
  var s = toSrgb(m);
  let n = fract(sin(dot(in.pos.xy, vec2f(12.9898, 78.233)) + p.b.z) * 43758.5453);
  s += (n - 0.5) / 255.0;
  return vec4f(s, 1.0);
}
`;

export const UPSCALE_WGSL = FULLSCREEN + `
struct P { src: vec4f, p: vec4f };
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> U: P;
fn ld(q: vec2f) -> vec3f { return textureLoad(src, clamp(vec2i(q), vec2i(0), vec2i(U.src.xy) - 1), 0).rgb; }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let ts = U.src.zw; let pos = in.uv * U.src.xy; let c = floor(pos - 0.5) + 0.5; let f = pos - c;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2; let o12 = w2 / w12;
  let t0 = (c - 1.0) * ts; let t3 = (c + 2.0) * ts; let t12 = (c + o12) * ts;
  var r = textureSampleLevel(src, samp, vec2f(t12.x, t0.y), 0.0).rgb * (w12.x * w0.y);
  r += textureSampleLevel(src, samp, vec2f(t0.x, t12.y), 0.0).rgb * (w0.x * w12.y);
  r += textureSampleLevel(src, samp, t12, 0.0).rgb * (w12.x * w12.y);
  r += textureSampleLevel(src, samp, vec2f(t3.x, t12.y), 0.0).rgb * (w3.x * w12.y);
  r += textureSampleLevel(src, samp, vec2f(t12.x, t3.y), 0.0).rgb * (w12.x * w3.y);
  r /= w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  let a = ld(c - 0.5); let b = ld(c + vec2f(0.5, -0.5)); let d = ld(c + vec2f(-0.5, 0.5)); let e = ld(c + 0.5);
  let mn = min(min(a, b), min(d, e)); let mx = max(max(a, b), max(d, e));
  let bil = mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
  r = clamp(r + (r - bil) * U.p.x, mn, mx);
  return vec4f(r, 1.0);
}
`;
