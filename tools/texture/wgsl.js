// GPU texture recipes: the WGSL toolkit a recipe's code runs with, and the packing of its params. Mirrors the JS toolkit
// (tools/noise.js, tools/texture/canvas.js) operation for operation: the same integer hashes, gradient tables, octave seeds
// and tiling periods, so a recipe ported from JS to WGSL gives the same texture (differences of one 8-bit step at most,
// from float32 rounding). Pure strings and JS: the runner that executes them on the GPU is engine/assets/texgen.js.

/**
 * A GPU recipe is an object exported by the game's texture module (docs/assets.md, GPU recipes):
 *   { params: { name: default, ... }, wgsl: 'statements that fill `out`', functions?: 'WGSL helpers',
 *     normalStrength?: number | (params) => number, ao?: number | (params) => number, aoRadius?: pixels,
 *     passes?: ['statements', ...] }
 * Param defaults set the WGSL type: '#rrggbb' -> vec3f (linear color), number or boolean -> f32, [a, b] / [a, b, c] /
 * [a, b, c, d] -> vec2f / vec3f / vec4f. They are read as `p.name`.
 */
export function isGpuRecipe(r) { return !!r && typeof r === 'object' && typeof r.wgsl === 'string'; }

const srgbToLin = (x) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
const hexToLin = (hex) => { const v = parseInt(hex.replace('#', ''), 16); return [srgbToLin(((v >> 16) & 255) / 255), srgbToLin(((v >> 8) & 255) / 255), srgbToLin((v & 255) / 255)]; };
const TYPES = { 1: ['f32', 4, 4], 2: ['vec2f', 8, 8], 3: ['vec3f', 12, 16], 4: ['vec4f', 16, 16] };
const WGSL_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Values of one param as floats ('#hex' -> linear rgb, booleans -> 0/1). */
function floats(v, name) {
  if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) return hexToLin(v);
  if (typeof v === 'number') return [v];
  if (typeof v === 'boolean') return [v ? 1 : 0];
  if (Array.isArray(v) && v.length >= 2 && v.length <= 4 && v.every((x) => typeof x === 'number')) return v.slice();
  throw new Error(`GPU recipe param "${name}": ${JSON.stringify(v)} is not a number, boolean, '#rrggbb' or an array of 2 to 4 numbers`);
}

/**
 * Uniform layout of a recipe's params from its defaults: { struct (WGSL), size (bytes), pack(params) -> Float32Array }.
 * Unknown keys in `params` are reported through `onUnknown(key, closest)`.
 */
export function paramLayout(defaults = {}) {
  const fields = [];
  let off = 0;
  for (const [name, v] of Object.entries(defaults)) {
    if (!WGSL_NAME.test(name)) throw new Error(`GPU recipe param "${name}" is not a valid WGSL name`);
    const n = floats(v, name).length, [type, size, align] = TYPES[n];
    off = Math.ceil(off / align) * align;
    fields.push({ name, type, n, off });
    off += size;
  }
  const size = Math.max(16, Math.ceil(off / 16) * 16);
  const struct = `struct Params {\n${fields.length ? fields.map((f) => `  ${f.name}: ${f.type},`).join('\n') : '  unused: f32,'}\n};`;
  const pack = (params = {}) => {
    const out = new Float32Array(size / 4);
    for (const f of fields) {
      const v = floats(params[f.name] ?? defaults[f.name], f.name);
      if (v.length !== f.n) throw new Error(`GPU recipe param "${f.name}" must have ${f.n} value(s) like its default, got ${JSON.stringify(params[f.name])}`);
      out.set(v, f.off / 4);
    }
    return out;
  };
  return { struct, size, pack, names: fields.map((f) => f.name) };
}

/** Seed of the recipe's sequential generator, as TexCanvas's `t.rng` (mulberry32 seeded by hashString(String(seed))). */
export function rngSeed(seed) {
  let h = 2166136261; const s = String(seed);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) ^ 0x9e3779b9) >>> 0;
}

/**
 * The toolkit: what a recipe's statements can call. `uv` (0..1, pixel centers), `px` (integer pixel), `p` (params),
 * `out` (Texel: color linear rgb, height, rough, ao, metal, alpha; defaults 0.5 gray, 0, 0.8, 1, 0, 1 like TexCanvas).
 */
export const TEXGEN_WGSL = /* wgsl */ `
struct Texel { color: vec3f, height: f32, rough: f32, ao: f32, metal: f32, alpha: f32 };
fn texel() -> Texel { return Texel(vec3f(0.5), 0.0, 0.8, 1.0, 0.0, 1.0); }
struct TexInfo { size: f32, seed: i32, rngSeed: u32, rowOffset: i32 }; // rowOffset: first row of a band (large sets are made in bands)
@group(0) @binding(0) var<uniform> tex: TexInfo;
const PI = 3.141592653589793;
const TAU = 6.283185307179586;

// tools/noise.js hash3: the same 32-bit integer arithmetic (Math.imul wraps like u32 multiplication)
fn hash3(x: i32, y: i32, z: i32, s: i32) -> u32 {
  var h = bitcast<u32>(x) * 374761393u + bitcast<u32>(y) * 668265263u + bitcast<u32>(z) * 2147483647u + bitcast<u32>(s) * 144665u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return h ^ (h >> 16u);
}
fn imod(a: i32, n: i32) -> i32 { return ((a % n) + n) % n; }
fn wrapi(a: i32, n: i32) -> i32 { return select(a, imod(a, n), n != 0); }
fn fade(t: f32) -> f32 { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
fn grad2(ix: i32, iy: i32, per: vec2i, s: i32, d: vec2f) -> f32 {
  let G = array<vec2f, 8>(vec2f(1.0, 0.0), vec2f(-1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, -1.0),
    vec2f(0.7071, 0.7071), vec2f(-0.7071, 0.7071), vec2f(0.7071, -0.7071), vec2f(-0.7071, -0.7071));
  let g = G[hash3(wrapi(ix, per.x), wrapi(iy, per.y), 0, s) & 7u];
  return g.x * d.x + g.y * d.y;
}
/** noise2 of tools/noise.js: gradient noise in about [-1, 1]; per (integer periods, 0 = none) makes it tile. */
fn noise2(q: vec2f, s: i32, per: vec2i) -> f32 {
  let i = floor(q); let f = q - i; let xi = i32(i.x); let yi = i32(i.y);
  let a = grad2(xi, yi, per, s, f);
  let b = grad2(xi + 1, yi, per, s, f - vec2f(1.0, 0.0));
  let c = grad2(xi, yi + 1, per, s, f - vec2f(0.0, 1.0));
  let d = grad2(xi + 1, yi + 1, per, s, f - vec2f(1.0, 1.0));
  let u = fade(f.x); let v = fade(f.y);
  return 1.41 * ((a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v);
}
fn fbm2(q: vec2f, octaves: i32, gain: f32, s: i32, per0: vec2i) -> f32 {
  var sum = 0.0; var amp = 0.5; var f = 1.0; var norm = 0.0; var per = per0;
  for (var i = 0; i < octaves; i++) { sum += amp * noise2(q * f, s + i * 31, per); norm += amp; amp *= gain; f *= 2.0; per *= 2; }
  return sum / norm;
}
fn ridged2(q: vec2f, octaves: i32, gain: f32, s: i32, per0: vec2i) -> f32 {
  var sum = 0.0; var amp = 0.5; var f = 1.0; var norm = 0.0; var per = per0;
  for (var i = 0; i < octaves; i++) { let n = 1.0 - abs(noise2(q * f, s + i * 31, per)); sum += amp * n * n; norm += amp; amp *= gain; f *= 2.0; per *= 2; }
  return sum / norm;
}
/** worley2 of tools/noise.js: vec3f(f1, f2, id) distances to the nearest and second nearest feature point, id in 0..1. */
fn worley2(q: vec2f, s: i32, per: vec2i, jitter: f32) -> vec3f {
  let i = floor(q); let xi = i32(i.x); let yi = i32(i.y);
  var f1 = 9.0; var f2 = 9.0; var id = 0u;
  for (var j = -1; j <= 1; j++) {
    for (var k = -1; k <= 1; k++) {
      let cx = xi + k; let cy = yi + j;
      let h = hash3(wrapi(cx, per.x), wrapi(cy, per.y), 7, s);
      let fx = f32(cx) + 0.5 + jitter * (f32(h & 1023u) / 1023.0 - 0.5);
      let fy = f32(cy) + 0.5 + jitter * (f32((h >> 10u) & 1023u) / 1023.0 - 0.5);
      let d = length(vec2f(fx, fy) - q);
      if (d < f1) { f2 = f1; f1 = d; id = h; } else if (d < f2) { f2 = d; }
    }
  }
  return vec3f(f1, f2, f32(id & 0xffffu) / 65535.0);
}

// TexCanvas helpers: freq in tiles per texture (integers tile; vec2f(a, b) stretches), s an extra seed. The texture's seed
// is mixed in as TexCanvas does (seed * 7 + s), so the same recipe with another seed gives another texture.
fn noise(uv: vec2f, freq: vec2f, s: i32) -> f32 { return noise2(uv * freq, tex.seed * 7 + s, vec2i(freq)); }
fn fbm(uv: vec2f, freq: vec2f, octaves: i32, gain: f32, s: i32) -> f32 { return fbm2(uv * freq, octaves, gain, tex.seed * 7 + s, vec2i(freq)); }
fn ridged(uv: vec2f, freq: vec2f, octaves: i32, gain: f32, s: i32) -> f32 { return ridged2(uv * freq, octaves, gain, tex.seed * 7 + s, vec2i(freq)); }
fn worley(uv: vec2f, freq: vec2f, s: i32, jitter: f32) -> vec3f { return worley2(uv * freq, tex.seed * 7 + s, vec2i(freq), jitter); }
/** Domain warp: uv displaced by two fbm fields (TexCanvas.warp). */
fn warp(uv: vec2f, freq: vec2f, amount: f32, s: i32) -> vec2f {
  return vec2f(uv.x + amount * fbm(uv, freq, 3, 0.5, s + 11), uv.y + amount * fbm(uv, freq, 3, 0.5, s + 23));
}
/** Smooth step that also runs downwards (a > b), as recipes write it in JS. */
fn sstep(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
/** Sequential random numbers in [0, 1), TexCanvas's t.rng (mulberry32): var r = rngStart(); let x = rand(&r); */
fn rngStart() -> u32 { return tex.rngSeed; }
fn rand(st: ptr<function, u32>) -> f32 {
  *st = *st + 0x6d2b79f5u;
  var t = *st;
  t = (t ^ (t >> 15u)) * (t | 1u);
  t = t ^ (t + (t ^ (t >> 7u)) * (t | 61u));
  return f32((t ^ (t >> 14u)) >> 8u) / 16777216.0;
}
/** '#rrggbb' written as 0xrrggbbu -> linear rgb (TexCanvas.color). */
fn srgbToLin(x: f32) -> f32 { return select(pow((x + 0.055) / 1.055, 2.4), x / 12.92, x <= 0.04045); }
fn hex(c: u32) -> vec3f { return vec3f(srgbToLin(f32((c >> 16u) & 255u) / 255.0), srgbToLin(f32((c >> 8u) & 255u) / 255.0), srgbToLin(f32(c & 255u) / 255.0)); }
/** Stateless random number in [0, 1) for integer coordinates (cells, indices), mixed with the texture's seed. */
fn hash(a: i32, b: i32) -> f32 { return f32(hash3(a, b, 19, tex.seed * 7) >> 8u) / 16777216.0; }
`;
