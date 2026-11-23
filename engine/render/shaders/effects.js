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

/** Built-in effects games can use or copy. Params in P.v. */
export const EFFECTS = {
  // P.v[0]: rgb tint, a = amount. Health as screen tone: drive amount from the game.
  tint: `let t = P.v[0]; return vec4f(mix(color.rgb, color.rgb * t.rgb, t.a), 1.0);`,
  // P.v[0].x = amount (0 color .. 1 grey)
  desaturate: `let g = luma(color.rgb); return vec4f(mix(color.rgb, vec3f(g), P.v[0].x), 1.0);`,
  // P.v[0]: rgb color, a = strength. Red edges when hurt, dark edges for focus.
  vignette: `let d = distance(uv, vec2f(0.5)); let k = smoothstep(0.3, 0.85, d) * P.v[0].a; return vec4f(mix(color.rgb, P.v[0].rgb, k), 1.0);`,
  // P.v[0].x = strength. Wavy underwater / drunk / heat.
  wobble: `let s = P.v[0].x; let o = vec2f(sin(uv.y * 30.0 + P.t.x * 2.0), cos(uv.x * 25.0 + P.t.x * 1.7)) * 0.004 * s; return vec4f(sampleSrc(uv + o).rgb, 1.0);`,
  // P.v[0].x = pixel size in screen pixels. Retro look.
  pixelate: `let px = max(P.v[0].x, 1.0); let res = P.t.yz; let q = (floor(uv * res / px) + 0.5) * px / res; return vec4f(sampleSrc(q).rgb, 1.0);`,
  // P.v[0].x = levels. Cartoon banding.
  posterize: `let n = max(P.v[0].x, 2.0); return vec4f(floor(color.rgb * n) / n, 1.0);`,
  // P.v[0].x = amount. Chromatic aberration for impacts.
  aberration: `let o = (uv - 0.5) * 0.01 * P.v[0].x; return vec4f(sampleSrc(uv + o).r, color.g, sampleSrc(uv - o).b, 1.0);`,
};
