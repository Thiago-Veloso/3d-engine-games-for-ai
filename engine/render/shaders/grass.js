// GPU grass (render/grass.js, docs/rendering.md "Grass"): a compute pass generates blades around the camera every frame
// the view changes, in world-anchored tiles (one workgroup per tile), from the ground captured from above, the game's
// density (masks and WGSL hooks), clumps and kinds; blades are culled, thinned with distance (a stable low-discrepancy
// prefix, widened to keep coverage) and appended to a near and a far bucket drawn with indirect instanced strips. The
// vertex shader bends each blade (quadratic Bezier) by its lean, the wind and the benders; the fragment shader shades it
// with the engine's PBR (translucent sheet, sun shadows, sky, local lights). Never use backticks in the WGSL below.
import { FRAME } from './common.js';

export const GRASS_KINDS = 4, GRASS_BENDERS = 16;
// uniform floats: 13 vec4 + 6 planes + 16 benders + 4 kinds x 5 vec4
export const GRASS_FLOATS = (13 + 6 + GRASS_BENDERS + GRASS_KINDS * 5) * 4;

const PARAMS = /* wgsl */ `
struct Kind { size: vec4f, shape: vec4f, base: vec4f, tip: vec4f, extra: vec4f };
struct GrassParams {
  cam: vec4f,        // xyz camera (render space), w time
  grid: vec4f,       // x tile size (m), y tiles per side, z radius (m), w full-density distance (m)
  gridStart: vec4f,  // xy render-space xz of tile (0, 0); zw its world tile index (whole numbers)
  dens: vec4f,       // x blades per m2, y least blade width in pixels, z pixels per radian, w unused
  capture: vec4f,    // xy render-space xz of the capture's corner, z its size (m), w resolution
  captureY: vec4f,   // x top (render y of depth 0), y depth range (m)
  clump: vec4f,      // x size (m), y follow (facing along the clump), z lean apart, w height variation
  wind: vec4f,       // x strength, y wave scale (1/m), z wave speed, w flutter
  lod: vec4f,        // x widening exponent, y near bucket distance (m), z bend strength of benders, w bender count
  origin: vec4f,     // xyz render origin (world = render + origin), w bucket capacity
  tint: vec4f,       // xy render-space xz of the tint map corner, z its size (m), w resolution
  misc: vec4f,       // x unused, y unused, z far fade start (fraction of radius), w seed
  windDir: vec4f,    // xy wind direction (xz), z engine wind strength, w gust
  planes: array<vec4f, 6>,
  benders: array<vec4f, ${GRASS_BENDERS}>, // xyz position (render space), w radius
  kinds: array<Kind, ${GRASS_KINDS}>,      // size: height min, max, width min, max; shape: bend, lean, translucency, roughness; base rgb + weight; tip rgb + specular; extra: x sheen, w (kinds[0] only) kind count
};
struct Blade { p: vec4f, q: vec4u };
fn ghash(p: vec3u) -> vec4f {
  var v = p * vec3u(1664525u, 1013904223u, 2654435761u) + vec3u(1013904223u, 1664525u, 374761393u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  let w = v.x ^ v.y ^ v.z;
  return vec4f(vec4u(v, w * 747796405u + 2891336453u) >> vec4u(8u)) / 16777216.0;
}
fn gnoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  let h = vec2i(i);
  let a = ghash(vec3u(vec2u(h), 7u)).x; let b = ghash(vec3u(vec2u(h + vec2i(1, 0)), 7u)).x;
  let c = ghash(vec3u(vec2u(h + vec2i(0, 1)), 7u)).x; let d = ghash(vec3u(vec2u(h + vec2i(1, 1)), 7u)).x;
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`;

/**
 * Generation (compute). hooks: { density, blade, functions } WGSL statement lists from the game:
 *   density: edit d (f32, 0..1, starts at mask 0's red channel or 1) from p (world xz), h (ground height), n (ground normal), mask(i, p) (vec4f).
 *   blade: edit b (GrassBlade: height, width, lean, bend, base, tip, kind) from p, h, n, clump (world xz of the clump's
 *          center), crnd (vec4f random per clump), rnd (vec4f random per blade), dist (m from the camera).
 * masks: how many mask textures are bound (0..2), each mapped over a world rectangle.
 */
export const grassComputeWGSL = (hooks = {}, masks = 0) => /* wgsl */ `${PARAMS}
struct GrassBlade { height: f32, width: f32, lean: f32, bend: f32, base: vec3f, tip: vec3f, kind: u32 };
@group(0) @binding(0) var<uniform> g: GrassParams;
@group(0) @binding(1) var<storage, read_write> nearOut: array<Blade>;
@group(0) @binding(2) var<storage, read_write> farOut: array<Blade>;
@group(0) @binding(3) var<storage, read_write> args: array<atomic<u32>, 8>;
@group(0) @binding(4) var capture: texture_depth_2d;
@group(0) @binding(5) var maskSampler: sampler;
@group(0) @binding(6) var mask0: texture_2d<f32>;
@group(0) @binding(7) var mask1: texture_2d<f32>;
@group(0) @binding(8) var<uniform> maskArea: array<vec4f, 2>; // per mask: world x0, z0, 1 / width, 1 / depth
/** A mask's value at a world xz (zero outside its rectangle). */
fn mask(i: u32, p: vec2f) -> vec4f {
  let a = maskArea[min(i, 1u)];
  let uv = (p - a.xy) * a.zw;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec4f(0.0); }
  ${masks > 1 ? 'if (i == 1u) { return textureSampleLevel(mask1, maskSampler, uv, 0.0); }' : ''}
  return textureSampleLevel(mask0, maskSampler, uv, 0.0);
}
/** Ground height (render space) at a render-space xz from the capture, or -1e9 where nothing was captured. */
fn groundAt(p: vec2f) -> f32 {
  let res = g.capture.w;
  let f = (p - g.capture.xy) / g.capture.z * res - 0.5;
  if (any(f < vec2f(0.0)) || any(f > vec2f(res - 1.0))) { return -1e9; }
  let i = vec2i(floor(f)); let t = f - floor(f);
  let d00 = textureLoad(capture, i, 0); let d10 = textureLoad(capture, i + vec2i(1, 0), 0);
  let d01 = textureLoad(capture, i + vec2i(0, 1), 0); let d11 = textureLoad(capture, i + vec2i(1, 1), 0);
  if (max(max(d00, d10), max(d01, d11)) >= 0.99999) { return -1e9; }
  let d = mix(mix(d00, d10, t.x), mix(d01, d11, t.x), t.y);
  return g.captureY.x - d * g.captureY.y;
}
fn userDensity(p: vec2f, h: f32, n: vec3f) -> f32 {
  var d = ${masks > 0 ? 'mask(0u, p).r' : '1.0'};
  ${hooks.density || ''}
  return d;
}
fn userBlade(b0: GrassBlade, p: vec2f, h: f32, n: vec3f, clump: vec2f, crnd: vec4f, rnd: vec4f, dist: f32) -> GrassBlade {
  var b = b0;
  ${hooks.blade || ''}
  return b;
}
${hooks.functions || ''}
fn inFrustum(c: vec3f, r: f32) -> bool {
  for (var k = 0; k < 6; k++) { if (dot(g.planes[k].xyz, c) + g.planes[k].w < -r) { return false; } }
  return true;
}
var<workgroup> tileGround: f32;
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let tile = g.grid.x;
  let corner = g.gridStart.xy + vec2f(wg.xy) * tile;
  let tileIdx = vec2i(g.gridStart.zw) + vec2i(wg.xy);
  let center = corner + tile * 0.5;
  let cam = g.cam.xyz;
  let dTile = max(distance(center, cam.xz) - tile * 0.7072, 0.0);
  // one ground sample per tile for its culling sphere (the same for every invocation: uniform control flow)
  if (li == 0u) { tileGround = groundAt(center); }
  workgroupBarrier();
  let tg = workgroupUniformLoad(&tileGround);
  if (dTile > g.grid.z || tg < -1e8 || !inFrustum(vec3f(center.x, tg, center.y), tile * 0.75 + 1.5)) { return; }
  let full = g.dens.x * tile * tile;
  let near = g.grid.w;
  let kTile = clamp(pow(near / max(dTile, near), 2.0), 0.0, 1.0);
  let n = u32(ceil(full * kTile));
  let seed = ghash(vec3u(vec2u(tileIdx), u32(g.misc.w)));
  for (var i = li; i < n; i += 64u) {
    let fi = f32(i);
    let r2 = fract(seed.xy + vec2f(fi * 0.7548776662, fi * 0.5698402910));
    let p = corner + r2 * tile;
    let dist = distance(p, cam.xz);
    if (dist > g.grid.z) { continue; }
    let kd = clamp(pow(near / max(dist, near), 2.0), 0.0, 1.0);
    let need = full * kd;
    if (fi >= need) { continue; }
    let h = groundAt(p);
    if (h < -1e8) { continue; }
    let e = 0.15;
    let hx = groundAt(p + vec2f(e, 0.0)); let hz = groundAt(p + vec2f(0.0, e));
    var gn = vec3f(0.0, 1.0, 0.0);
    if (hx > -1e8 && hz > -1e8) { gn = normalize(vec3f(h - hx, e, h - hz)); }
    let wp = vec2f(tileIdx) * tile + r2 * tile; // world xz (exact enough for hashing and noise far from the center)
    let rnd = ghash(vec3u(vec2u(tileIdx), i + 1000u));
    if (rnd.x >= userDensity(wp, h + g.origin.y, gn)) { continue; }
    // clumps: the nearest of jittered points on a grid of clump.x meters
    let cs = g.clump.x;
    let cg = floor(wp / cs);
    var best = 1e9; var cpos = wp; var cid = vec2i(0);
    for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
      let c = vec2i(cg) + vec2i(x, y);
      let q = (vec2f(c) + 0.15 + 0.7 * ghash(vec3u(vec2u(c), 31u)).xy) * cs;
      let dd = dot(q - wp, q - wp);
      if (dd < best) { best = dd; cpos = q; cid = c; }
    } }
    let crnd = ghash(vec3u(vec2u(cid), 57u));
    // kind: picked per clump by the kinds' weights
    var kind = 0u; var acc = 0.0; var wsum = 0.0;
    let kc = u32(g.kinds[0].extra.w); // kind count in kinds[0].extra.w
    for (var k = 0u; k < ${GRASS_KINDS}u; k++) { if (k < kc) { wsum += g.kinds[k].base.w; } }
    let pick = crnd.x * wsum;
    for (var k = 0u; k < ${GRASS_KINDS}u; k++) { if (k < kc) { acc += g.kinds[k].base.w; if (pick >= acc) { kind = min(k + 1u, kc - 1u); } } }
    let K = g.kinds[kind];
    var b: GrassBlade;
    b.kind = kind;
    let hv = 1.0 + (crnd.y - 0.5) * 2.0 * g.clump.w;
    b.height = mix(K.size.x, K.size.y, rnd.y) * hv;
    b.width = mix(K.size.z, K.size.w, rnd.z);
    b.bend = K.shape.x * (0.6 + 0.8 * rnd.w);
    b.lean = K.shape.y * (0.5 + rnd.z);
    let cvar = (crnd.z - 0.5) * 0.12;
    b.base = K.base.rgb * (1.0 + cvar + (rnd.w - 0.5) * 0.1);
    b.tip = K.tip.rgb * (1.0 + cvar * 1.5 + (rnd.y - 0.5) * 0.16);
    b = userBlade(b, wp, h + g.origin.y, gn, cpos, crnd, rnd, dist);
    if (b.height <= 0.005 || b.width <= 0.0) { continue; }
    // facing: random, turned toward the clump's direction (blades of a clump lean together, away from its center)
    let away = wp - cpos;
    let aAway = atan2(away.y, away.x);
    let aClump = crnd.w * 6.2831853;
    var ang = rnd.x * 6.2831853 * 7.0 + rnd.y * 3.0;
    ang = mix(ang, mix(aClump, aAway, 0.5), g.clump.y);
    b.lean += g.clump.z * min(length(away) / cs, 1.0);
    // distance: thinning keeps the first blades of the sequence and widens them; blades narrower than the least pixel
    // width are widened too and kept with the matching probability (coverage stays), the last one grows in smoothly
    var width = b.width * pow(1.0 / max(kd, 1e-3), g.lod.x);
    let px = width / max(dist, 0.1) * g.dens.z;
    var keep = 1.0;
    if (px < g.dens.y) { keep = px / g.dens.y; width *= g.dens.y / px; }
    if (ghash(vec3u(vec2u(tileIdx), i + 70000u)).x > keep) { continue; }
    var height = b.height * clamp(need - fi, 0.0, 1.0);
    height *= 1.0 - smoothstep(g.grid.z * g.misc.z, g.grid.z, dist);
    if (height < 0.01) { continue; }
    if (!inFrustum(vec3f(p.x, h + height * 0.5, p.y), height * 0.6 + 0.3)) { continue; }
    var o: Blade;
    o.p = vec4f(p.x, h, p.y, ang);
    let ao = clamp(1.0 - 0.45 * (1.0 - min(length(away) / cs, 1.0)), 0.3, 1.0);
    o.q = vec4u(pack2x16float(vec2f(height, width)), pack4x8unorm(vec4f(clamp(b.lean, 0.0, 1.0), clamp(b.bend, 0.0, 1.0), ao, f32(b.kind) / 255.0)),
      pack4x8unorm(vec4f(clamp(b.base, vec3f(0.0), vec3f(1.0)), gn.x * 0.5 + 0.5)), pack4x8unorm(vec4f(clamp(b.tip, vec3f(0.0), vec3f(1.0)), gn.z * 0.5 + 0.5)));
    let cap = u32(g.origin.w);
    if (dist < g.lod.y) {
      let k = atomicAdd(&args[1], 1u);
      if (k < cap) { nearOut[k] = o; }
    } else {
      let k = atomicAdd(&args[5], 1u);
      if (k < cap) { farOut[k] = o; }
    }
  }
}
// keeps the instance counts within the buckets (blades past the capacity were not written)
@compute @workgroup_size(1) fn clampCounts() {
  let cap = u32(g.origin.w);
  atomicMin(&args[1], cap); atomicMin(&args[5], cap);
}
`;

/**
 * Ground tint (compute): what the grass looks like from afar, per texel of the tint map (coverage-weighted color of the
 * blades a texel would hold), for the terrain shading beyond the blades (frame binding 20).
 */
export const grassTintWGSL = (hooks = {}, masks = 0) => grassComputeWGSL(hooks, masks).replace(/var<workgroup> tileGround[\s\S]*$/, '') + /* wgsl */ `
@group(1) @binding(0) var tintOut: texture_storage_2d<rgba8unorm, write>;
@compute @workgroup_size(8, 8) fn tint(@builtin(global_invocation_id) id: vec3u) {
  let res = u32(g.tint.w);
  if (id.x >= res || id.y >= res) { return; }
  let texel = g.tint.z / g.tint.w;
  var col = vec3f(0.0); var cov = 0.0;
  for (var s = 0u; s < 4u; s++) {
    let j = ghash(vec3u(id.xy, s + 90u));
    let p = g.tint.xy + (vec2f(id.xy) + j.xy) * texel;
    var h = groundAt(p);
    if (h < -1e8) { h = 0.0; }
    let wp = p + g.origin.xz;
    let d = clamp(userDensity(wp, h + g.origin.y, vec3f(0.0, 1.0, 0.0)), 0.0, 1.0);
    // the kinds by weight; each seen mostly by its upper half from afar
    var kc = 0.0; var ksum = vec3f(0.0); var wsum = 0.0;
    for (var k = 0u; k < ${GRASS_KINDS}u; k++) {
      if (f32(k) < g.kinds[0].extra.w) { let K = g.kinds[k]; ksum += mix(K.base.rgb, K.tip.rgb, 0.65) * K.base.w; wsum += K.base.w; }
    }
    col += ksum / max(wsum, 1e-4) * d; cov += d;
  }
  textureStore(tintOut, vec2i(id.xy), vec4f(col / max(cov, 1e-4), cov * 0.25));
}
`;

/**
 * Drawing: o.mode 'main' (shaded), 'pre' (prepass: gbuffer, linear depth, motion vectors with o.vel) or 'shadow' (depth
 * of a sun cascade); o.segments per blade (the near bucket has more).
 */
export const grassDrawWGSL = (o) => {
  const shadow = o.mode === 'shadow', S = o.segments;
  const head = shadow ? /* wgsl */ `
struct ShadowView { viewProj: mat4x4f, camPos: vec4f, wind: vec4f, misc: vec4f };
@group(0) @binding(0) var<uniform> sv: ShadowView;
` : FRAME;
  return /* wgsl */ `${head}${PARAMS}
@group(1) @binding(0) var<uniform> g: GrassParams;
@group(1) @binding(1) var<storage, read> blades: array<Blade>;
struct VOut {
  @builtin(position) ${shadow ? '' : '@invariant '}clip: vec4f,
  @location(0) wpos: vec3f, @location(1) nrm: vec3f, @location(2) base: vec3f, @location(3) tip: vec3f,
  @location(4) t: vec4f, // x height along the blade, y ao, z kind, w distance
  @location(5) gn: vec3f,${o.vel ? ' @location(6) cur: vec4f, @location(7) prv: vec4f,' : ''}
};
struct Shape { pos: vec3f, nrm: vec3f };
/** One vertex of a blade at a time: the curve bent by lean, wind and benders. */
fn bladeShape(b: Blade, vi: u32, time: f32) -> Shape {
  let hw = unpack2x16float(b.q.x);
  let lb = unpack4x8unorm(b.q.y);
  let root = b.p.xyz;
  let h = hw.x; let w = hw.y;
  let fdir = vec3f(cos(b.p.w), 0.0, sin(b.p.w));
  let side = vec3f(-fdir.z, 0.0, fdir.x);
  var horiz = fdir.xz * h * lb.x * 0.8;
  // wind: gusts that travel across the field (a scrolling noise along the wind) plus a little flutter per blade
  let wd = g.windDir.xy;
  let wroot = root.xz + g.origin.xz;
  let wave = gnoise(wroot * g.wind.y - wd * time * g.wind.z) * 0.75 + gnoise(wroot * g.wind.y * 2.7 - wd * time * g.wind.z * 1.9) * 0.35;
  // a breeze bends the tips by about a tenth to a third of the blade's height (engine wind strength 0.25 = 1 here)
  let ws = g.windDir.z * g.wind.x * (0.25 + wave + g.windDir.w * 0.5);
  horiz += wd * ws * h * 0.28;
  horiz += side.xz * sin(time * 6.0 * g.wind.w + b.p.w * 13.0) * 0.06 * h * g.wind.x * g.windDir.z;
  // benders (feet, wheels, bodies): blades within their radius are pushed away and flattened
  var flat = 0.0;
  for (var k = 0u; k < u32(g.lod.w); k++) {
    let bd = g.benders[k];
    let d = root.xz - bd.xz;
    let r = bd.w;
    let dl = length(d);
    if (dl < r + h && root.y + h > bd.y - r && root.y < bd.y + r) {
      let f = 1.0 - smoothstep(r * 0.3, r + h * 0.5, dl);
      horiz += d / max(dl, 1e-3) * f * h * g.lod.z;
      flat = max(flat, f);
    }
  }
  let hl = length(horiz);
  if (hl > h * 0.97) { horiz *= h * 0.97 / hl; }
  let tipY = sqrt(max(h * h - dot(horiz, horiz), 0.0)) * (1.0 - flat * 0.6 * g.lod.z);
  let p2 = root + vec3f(horiz.x, tipY, horiz.y);
  let p1 = mix((root + p2) * 0.5, root + vec3f(0.0, tipY, 0.0), lb.y);
  let j = vi / 2u;
  let t = f32(j) / ${S}.0;
  let s = select(-0.5, 0.5, (vi & 1u) == 1u);
  let pos = (1.0 - t) * (1.0 - t) * root + 2.0 * (1.0 - t) * t * p1 + t * t * p2;
  let tng = normalize(2.0 * (1.0 - t) * (p1 - root) + 2.0 * t * (p2 - p1) + vec3f(0.0, 1e-4, 0.0));
  let wt = w * (1.0 - pow(t, 1.6));
  var sh: Shape;
  sh.pos = pos + side * wt * s;
  // the blade's normal, tilted to each edge so a flat blade shades as a slightly folded one
  let n = normalize(cross(side, tng));
  sh.nrm = normalize(n + side * s * 0.7);
  return sh;
}
@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  let b = blades[ii];
  let sh = bladeShape(b, vi, ${shadow ? 'sv.camPos.w' : 'frame.camPos.w'});
  var o: VOut;
  o.wpos = sh.pos;
  o.clip = ${shadow ? 'sv.viewProj' : 'frame.viewProj'} * vec4f(sh.pos, 1.0);${o.vel ? `
  o.cur = frame.viewProjNJ * vec4f(sh.pos, 1.0);
  o.prv = frame.prevViewProj * vec4f(bladeShape(b, vi, frame.prev.x).pos, 1.0);` : ''}
  o.nrm = sh.nrm;
  let c0 = unpack4x8unorm(b.q.z); let c1 = unpack4x8unorm(b.q.w); let lb = unpack4x8unorm(b.q.y);
  o.base = c0.rgb; o.tip = c1.rgb;
  let gx = c0.a * 2.0 - 1.0; let gz = c1.a * 2.0 - 1.0;
  o.gn = vec3f(gx, sqrt(max(1.0 - gx * gx - gz * gz, 0.0)), gz);
  o.t = vec4f(f32(vi / 2u) / ${S}.0, lb.z, lb.w * 255.0, distance(b.p.xyz, g.cam.xyz));
  return o;
}
${shadow ? '' : o.mode === 'pre' ? /* wgsl */ `
struct PreOut { @location(0) g: vec4f, @location(1) d: vec4f${o.vel ? ', @location(2) vel: vec4f' : ''} };
@fragment fn fsPre(in: VOut, @builtin(front_facing) front: bool) -> PreOut {
  var n = normalize(in.nrm);
  if (!front) { n = -n; }
  var o: PreOut;
  o.g = vec4f(n * 0.5 + 0.5, 1.0);
  o.d = vec4f(viewDepth(in.wpos), 0.0, 0.0, 0.0);${o.vel ? `
  o.vel = vec4f((in.cur.xy / in.cur.w - in.prv.xy / in.prv.w) * vec2f(0.5, -0.5), 0.0, 0.0);` : ''}
  return o;
}` : /* wgsl */ `
@fragment fn fs(in: VOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  fragXY = in.clip.xy;
  var n = normalize(in.nrm);
  if (!front) { n = -n; }
  let K = g.kinds[u32(in.t.z + 0.5)];
  // far blades take more of the ground's normal: the field shades as one soft surface instead of noise
  let farN = smoothstep(g.grid.w, g.grid.z, in.t.w) * 0.6;
  let N = normalize(mix(n, in.gn, farN));
  var s = surfaceDefaults();
  let ht = in.t.x;
  s.albedo = mix(in.base, in.tip, pow(ht, 0.8));
  s.N = N;
  s.sheet = n;
  s.rough = K.shape.w;
  s.metal = 0.0;
  s.specular = K.tip.w;
  s.ao = mix(in.t.y, 1.0, smoothstep(0.0, 0.7, ht)) * mix(0.55, 1.0, smoothstep(0.0, 0.45, ht));
  s.translucency = K.shape.z;
  s.sheen = vec3f(K.extra.x);
  s.sheenRough = 0.4;
  let col = applyFog(shade(s, in.wpos, normalize(in.gn + n * 0.3)), in.wpos);
  return vec4f(col, 1.0);
}`}
`;
};
