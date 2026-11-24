// Post processing: bloom (downsample/upsample chain) and final tone mapping to the screen.
export const FULLSCREEN = /* wgsl */ `
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: VOut; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); o.uv = vec2f(p.x, 1.0 - p.y); return o;
}
`;

export const BLOOM_DOWN_WGSL = FULLSCREEN + /* wgsl */ `
struct P { texel: vec4f }; // xy texel of source, z threshold (first pass), w first pass
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> p: P;
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let t = p.texel.xy;
  var c = textureSample(src, samp, in.uv) * 0.5;
  c += textureSample(src, samp, in.uv + vec2f(-t.x, -t.y)) * 0.125;
  c += textureSample(src, samp, in.uv + vec2f(t.x, -t.y)) * 0.125;
  c += textureSample(src, samp, in.uv + vec2f(-t.x, t.y)) * 0.125;
  c += textureSample(src, samp, in.uv + vec2f(t.x, t.y)) * 0.125;
  if (p.texel.w > 0.5) {
    let l = max(c.r, max(c.g, c.b));
    c = c * max(l - p.texel.z, 0.0) / max(l, 1e-4);
    c = min(c, vec4f(400.0));
  }
  return c;
}
`;

export const BLOOM_UP_WGSL = FULLSCREEN + /* wgsl */ `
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
  return c;
}
`;

export const TONEMAP_WGSL = FULLSCREEN + /* wgsl */ `
struct P { a: vec4f, b: vec4f }; // a: exposure, bloom strength, vignette, saturation; b: contrast, warmth, time, raw (debug views)
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var bloom: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> p: P;
fn aces(x: vec3f) -> vec3f {
  // ACES fitted (Hill), with input/output matrices
  let m1 = mat3x3f(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  let m2 = mat3x3f(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  let v = m1 * x;
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(m2 * (a / b), vec3f(0.0), vec3f(1.0));
}
fn toSrgb(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  var c = textureSample(hdr, samp, in.uv).rgb;
  if (p.b.w > 0.5) { return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), 1.0); } // debug views: values are already for display
  c += textureSample(bloom, samp, in.uv).rgb * p.a.y;
  c *= p.a.x;
  c *= vec3f(1.0 + p.b.y * 0.06, 1.0, 1.0 - p.b.y * 0.06);
  var m = aces(c);
  let l = dot(m, vec3f(0.2126, 0.7152, 0.0722));
  m = mix(vec3f(l), m, p.a.w);
  m = clamp((m - 0.5) * p.b.x + 0.5, vec3f(0.0), vec3f(1.0));
  let d = in.uv - 0.5;
  m *= 1.0 - p.a.z * dot(d, d) * 1.6;
  var s = toSrgb(m);
  // dithering against banding
  let n = fract(sin(dot(in.pos.xy, vec2f(12.9898, 78.233)) + p.b.z) * 43758.5453);
  s += (n - 0.5) / 255.0;
  return vec4f(s, 1.0);
}
`;
