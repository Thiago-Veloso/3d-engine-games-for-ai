export function isGpuRecipe(r) { return !!r && typeof r === 'object' && typeof r.wgsl === 'string'; }

const srgbToLin = (x) => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
const hexToLin = (hex) => { const v = parseInt(hex.replace('#', ''), 16); return [srgbToLin(((v >> 16) & 255) / 255), srgbToLin(((v >> 8) & 255) / 255), srgbToLin((v & 255) / 255)]; };
const TYPES = { 1: ['f32', 4, 4], 2: ['vec2f', 8, 8], 3: ['vec3f', 12, 16], 4: ['vec4f', 16, 16] };
const WGSL_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function floats(v, name) {
  if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) return hexToLin(v);
  if (typeof v === 'number') return [v];
  if (typeof v === 'boolean') return [v ? 1 : 0];
  if (Array.isArray(v) && v.length >= 2 && v.length <= 4 && v.every((x) => typeof x === 'number')) return v.slice();
  throw new Error(`GPU recipe param "${name}": ${JSON.stringify(v)} is not a number, boolean, '#rrggbb' or an array of 2 to 4 numbers`);
}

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

export function rngSeed(seed) {
  let h = 2166136261; const s = String(seed);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) ^ 0x9e3779b9) >>> 0;
}

export const TEXGEN_WGSL = `
struct Texel { color: vec3f, height: f32, rough: f32, ao: f32, metal: f32, alpha: f32 };
fn texel() -> Texel { return Texel(vec3f(0.5), 0.0, 0.8, 1.0, 0.0, 1.0); }
struct TexInfo { size: f32, seed: i32, rngSeed: u32, rowOffset: i32 };
@group(0) @binding(0) var<uniform> tex: TexInfo;
const PI = 3.141592653589793;
const TAU = 6.283185307179586;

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

fn noise(uv: vec2f, freq: vec2f, s: i32) -> f32 { return noise2(uv * freq, tex.seed * 7 + s, vec2i(freq)); }
fn fbm(uv: vec2f, freq: vec2f, octaves: i32, gain: f32, s: i32) -> f32 { return fbm2(uv * freq, octaves, gain, tex.seed * 7 + s, vec2i(freq)); }
fn ridged(uv: vec2f, freq: vec2f, octaves: i32, gain: f32, s: i32) -> f32 { return ridged2(uv * freq, octaves, gain, tex.seed * 7 + s, vec2i(freq)); }
fn worley(uv: vec2f, freq: vec2f, s: i32, jitter: f32) -> vec3f { return worley2(uv * freq, tex.seed * 7 + s, vec2i(freq), jitter); }
fn warp(uv: vec2f, freq: vec2f, amount: f32, s: i32) -> vec2f {
  return vec2f(uv.x + amount * fbm(uv, freq, 3, 0.5, s + 11), uv.y + amount * fbm(uv, freq, 3, 0.5, s + 23));
}
fn trim(uv: vec2f, r: vec4f) -> vec3f { return vec3f(uv.x, clamp((uv.y - r.x) / (r.y - r.x), 0.0, 1.0), select(0.0, 1.0, uv.y >= r.z && uv.y < r.w)); }
fn sstep(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
fn rngStart() -> u32 { return tex.rngSeed; }
fn rand(st: ptr<function, u32>) -> f32 {
  *st = *st + 0x6d2b79f5u;
  var t = *st;
  t = (t ^ (t >> 15u)) * (t | 1u);
  t = t ^ (t + (t ^ (t >> 7u)) * (t | 61u));
  return f32((t ^ (t >> 14u)) >> 8u) / 16777216.0;
}
fn srgbToLin(x: f32) -> f32 { return select(pow((x + 0.055) / 1.055, 2.4), x / 12.92, x <= 0.04045); }
fn hex(c: u32) -> vec3f { return vec3f(srgbToLin(f32((c >> 16u) & 255u) / 255.0), srgbToLin(f32((c >> 8u) & 255u) / 255.0), srgbToLin(f32(c & 255u) / 255.0)); }
fn hash(a: i32, b: i32) -> f32 { return f32(hash3(a, b, 19, tex.seed * 7) >> 8u) / 16777216.0; }
fn grad3(i: vec3i, s: i32, d: vec3f) -> f32 {
  let h = hash3(i.x, i.y, i.z, s) % 12u;
  let G = array<vec3f, 12>(vec3f(1.0, 1.0, 0.0), vec3f(-1.0, 1.0, 0.0), vec3f(1.0, -1.0, 0.0), vec3f(-1.0, -1.0, 0.0), vec3f(1.0, 0.0, 1.0), vec3f(-1.0, 0.0, 1.0),
    vec3f(1.0, 0.0, -1.0), vec3f(-1.0, 0.0, -1.0), vec3f(0.0, 1.0, 1.0), vec3f(0.0, -1.0, 1.0), vec3f(0.0, 1.0, -1.0), vec3f(0.0, -1.0, -1.0));
  return dot(G[h], d);
}
fn noise3s(q: vec3f, s: i32) -> f32 {
  let i = vec3i(floor(q)); let f = q - floor(q); let u = vec3f(fade(f.x), fade(f.y), fade(f.z));
  let x00 = mix(grad3(i, s, f), grad3(i + vec3i(1, 0, 0), s, f - vec3f(1.0, 0.0, 0.0)), u.x);
  let x10 = mix(grad3(i + vec3i(0, 1, 0), s, f - vec3f(0.0, 1.0, 0.0)), grad3(i + vec3i(1, 1, 0), s, f - vec3f(1.0, 1.0, 0.0)), u.x);
  let x01 = mix(grad3(i + vec3i(0, 0, 1), s, f - vec3f(0.0, 0.0, 1.0)), grad3(i + vec3i(1, 0, 1), s, f - vec3f(1.0, 0.0, 1.0)), u.x);
  let x11 = mix(grad3(i + vec3i(0, 1, 1), s, f - vec3f(0.0, 1.0, 1.0)), grad3(i + vec3i(1, 1, 1), s, f - vec3f(1.0, 1.0, 1.0)), u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}
fn noise3(p: vec3f, freq: f32, s: i32) -> f32 { return noise3s(p * freq, tex.seed * 7 + s); }
fn fbm3(p: vec3f, freq: f32, octaves: i32, gain: f32, s: i32) -> f32 {
  var sum = 0.0; var amp = 0.5; var f = freq; var norm = 0.0;
  for (var i = 0; i < octaves; i++) { sum += amp * noise3s(p * f + vec3f(f32(i) * 17.31), tex.seed * 7 + s + i * 31); norm += amp; amp *= gain; f *= 2.0; }
  return sum / norm;
}
fn ridged3(p: vec3f, freq: f32, octaves: i32, gain: f32, s: i32) -> f32 {
  var sum = 0.0; var amp = 0.5; var f = freq; var norm = 0.0;
  for (var i = 0; i < octaves; i++) { let n = 1.0 - abs(noise3s(p * f + vec3f(f32(i) * 17.31), tex.seed * 7 + s + i * 31)); sum += amp * n * n; norm += amp; amp *= gain; f *= 2.0; }
  return sum / norm;
}
fn worley3(p: vec3f, freq: f32, s: i32, jitter: f32) -> vec3f {
  let q = p * freq; let i = vec3i(floor(q));
  var f1 = 9.0; var f2 = 9.0; var id = 0u;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let c = i + vec3i(x, y, z); let h = hash3(c.x, c.y, c.z, tex.seed * 7 + s);
    let o = vec3f(f32(h & 1023u), f32((h >> 10u) & 1023u), f32((h >> 20u) & 1023u)) / 1023.0 - 0.5;
    let d = length(vec3f(c) + 0.5 + jitter * o - q);
    if (d < f1) { f2 = f1; f1 = d; id = h; } else if (d < f2) { f2 = d; }
  } } }
  return vec3f(f1, f2, f32(id & 0xffffu) / 65535.0);
}
fn warp3(p: vec3f, freq: f32, amount: f32, s: i32) -> vec3f {
  return p + amount * vec3f(fbm3(p, freq, 3, 0.5, s + 11), fbm3(p, freq, 3, 0.5, s + 23), fbm3(p, freq, 3, 0.5, s + 37));
}
fn triw(n: vec3f, sharp: f32) -> vec3f { let w = pow(abs(n), vec3f(sharp)); return w / max(w.x + w.y + w.z, 1e-6); }
`;
