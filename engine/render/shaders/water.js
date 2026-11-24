// Water surface: animated normals, planar reflection, depth-based color from the terrain heightmap, sun glint, shore foam.
import { FRAME } from './common.js';

export const WATER_WGSL = FRAME + /* wgsl */ `
struct Water {
  deep: vec4f,      // rgb deep color (linear), w: level (y)
  shallow: vec4f,   // rgb shallow color, w: clarity (m)
  area: vec4f,      // heightmap: minX, minZ, size, has heightmap
  params: vec4f,    // x wave scale, y wave strength, z reflection available, w foam
};
@group(1) @binding(0) var<uniform> W: Water;
@group(1) @binding(1) var waveTex: texture_2d<f32>;
@group(1) @binding(2) var heightTex: texture_2d<f32>;
@group(1) @binding(3) var reflTex: texture_2d<f32>;
@group(1) @binding(4) var wSampler: sampler;

struct VOut { @builtin(position) clip: vec4f, @location(0) wpos: vec3f };
@vertex fn vs(@location(0) pos: vec3f, @location(1) nrm: vec3f, @location(2) uv: vec2f, @location(3) col: vec4f) -> VOut {
  var o: VOut;
  let wp = vec3f(pos.x, W.deep.w, pos.z) - frame.origin.xyz; // the plane is in world coordinates; shaders work relative to the render origin
  o.wpos = wp; o.clip = frame.viewProj * vec4f(wp, 1.0);
  return o;
}
fn waveN(uv: vec2f) -> vec3f { let c = textureSample(waveTex, wSampler, uv).xyz * 2.0 - 1.0; return c; }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let t = frame.camPos.w;
  let sc = W.params.x;
  // world-aligned waves: the origin's part of the coordinate folded into one period (exact far from the center)
  let n1 = waveN(in.wpos.xz * 0.06 * sc + fract(frame.origin.xz * 0.06 * sc) + vec2f(t * 0.011, t * 0.007));
  let n2 = waveN(in.wpos.xz * 0.17 * sc + fract(frame.origin.xz * 0.17 * sc) - vec2f(t * 0.008, -t * 0.013));
  let n3 = waveN(in.wpos.xz * 0.5 * sc + fract(frame.origin.xz * 0.5 * sc) + vec2f(t * 0.02, t * 0.015));
  let tn = n1.xy + n2.xy * 0.7 + n3.xy * 0.35;
  let N = normalize(vec3f(tn.x * W.params.y, 1.0, tn.y * W.params.y));
  let toCam = frame.camPos.xyz - in.wpos;
  let dist = length(toCam);
  let V = toCam / dist;
  let NoV = max(dot(N, V), 0.0);
  let fres = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

  // water depth from the terrain heightmap
  var depth = 50.0;
  if (W.area.w > 0.5) {
    let huv = (in.wpos.xz + frame.origin.xz - W.area.xy) / W.area.z;
    if (all(huv >= vec2f(0.0)) && all(huv <= vec2f(1.0))) { depth = W.deep.w - textureSampleLevel(heightTex, wSampler, huv, 0.0).r; }
  }
  let clarity = max(W.shallow.w, 0.05);
  let alpha = clamp(1.0 - exp(-max(depth, 0.0) / clarity), 0.0, 1.0);
  let shallowMix = exp(-max(depth, 0.0) / (clarity * 2.5));
  let body = mix(W.deep.rgb, W.shallow.rgb, shallowMix);
  let shadow = sampleShadow(in.wpos, vec3f(0.0, 1.0, 0.0));
  let L = frame.sunDir.xyz;
  let lit = body * (skyIrradiance(vec3f(0.0, 1.0, 0.0)) / PI + frame.sunColor.rgb * max(L.y, 0.0) * shadow / PI * 0.6);

  // reflection
  var refl: vec3f;
  let R = reflect(-V, N);
  if (W.params.z > 0.5) {
    let suv = in.clip.xy * frame.res.zw + N.xz * 0.025;
    refl = textureSampleLevel(reflTex, wSampler, clamp(suv, vec2f(0.001), vec2f(0.999)), 0.0).rgb;
  } else {
    refl = skyRadiance(normalize(vec3f(R.x, max(R.y, 0.01), R.z)), 1.0);
  }
  refl *= frame.sky.w;
  // sun glint
  let H = normalize(V + L);
  let a = 0.02;
  var spec = D_GGX(max(dot(N, H), 0.0), a) * V_Smith(NoV, max(dot(N, L), 0.0), a) * fres * frame.sunColor.rgb * max(dot(N, L), 0.0) * shadow;

  // shore foam
  let foamNoise = fbmN((in.wpos.xz + frame.origin.xz) * 1.5 + vec2f(t * 0.2, 0.0), 3);
  let foam = W.params.w * smoothstep(0.25, 0.0, depth) * smoothstep(0.35, 0.75, foamNoise + 0.25 * sin(depth * 30.0 - t * 2.0));
  // other directional lights (a moon's path of light on the water)
  var litD = vec3f(0.0);
  for (var di = 0u; di < u32(frame.dirInfo.x); di++) {
    let dl = frame.dirs[di]; let Ld = dl.dir.xyz;
    var shD = 1.0; if (dl.shadow.x > 0.5) { shD = sampleCascades(in.wpos, vec3f(0.0, 1.0, 0.0), i32(dl.shadow.x - 0.5)); }
    let Hd = normalize(V + Ld);
    spec += D_GGX(max(dot(N, Hd), 0.0), a) * V_Smith(NoV, max(dot(N, Ld), 0.0), a) * fres * dl.color.rgb * max(dot(N, Ld), 0.0) * shD;
    litD += body * dl.color.rgb * max(Ld.y, 0.0) * shD / PI * 0.6;
  }
  var col = mix(lit + litD, refl, fres) * alpha + spec;
  col += vec3f(0.8) * foam * (skyIrradiance(vec3f(0.0, 1.0, 0.0)) / PI + frame.sunColor.rgb * shadow / PI * 0.5);
  let outA = clamp(max(alpha, fres) + foam, 0.0, 1.0);
  // fog applied on top (premultiplied output)
  let fogged = applyFog(col / max(outA, 1e-3), in.wpos) * outA;
  return vec4f(fogged, outA);
}
`;
