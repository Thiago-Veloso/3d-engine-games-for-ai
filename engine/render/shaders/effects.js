// Game-defined post effects. A game writes only the body of `effect()`; the engine wraps it in a full-screen pass.
// Available inside: src (previous image, display colors 0..1), samp, uv, color (= sample at uv), P.v[0..3] (16 game
// floats), P.t (x time, y width, z height, w unused). Helpers: sampleSrc(uv), luma(c).
import { FULLSCREEN } from './post.js';

export function effectWGSL(body) {
  return FULLSCREEN + /* wgsl */ `
struct Params { v: array<vec4f, 4>, t: vec4f };
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> P: Params;
fn sampleSrc(u: vec2f) -> vec4f { return textureSampleLevel(src, samp, clamp(u, vec2f(0.0), vec2f(1.0)), 0.0); }
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn effect(color: vec4f, uv: vec2f) -> vec4f {
${body}
}
@fragment fn fs(in: VOut) -> @location(0) vec4f { return effect(sampleSrc(in.uv), in.uv); }
`;
}
