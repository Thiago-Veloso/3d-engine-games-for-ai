export const RT_SURF_BINDING = 40;
export const RT_SURF_ACCESS = `@group(0) @binding(${RT_SURF_BINDING}) var rtSurfTex: texture_2d_array<f32>;
fn rtSurfFx(c: vec2i, layer: i32) -> vec4f { return textureLoad(rtSurfTex, c, layer, 0); }`;
export const RT_SURF_STUB = `fn rtSurfFx(c: vec2i, layer: i32) -> vec4f { return vec4f(0.0); }`;
