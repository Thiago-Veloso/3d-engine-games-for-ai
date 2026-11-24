// Lake2 night sky, drawn by the game until the engine has one (agents/engine-requests.md): a star dome (a nearly clear
// sphere around the camera whose colour hook adds stars of varied brightness and colour, a faint Milky Way, twinkling low
// down, all turning about the celestial pole with the hour) and the full moon (an unlit sphere with its maria, large
// enough to cover the engine's sun disk, which is the moon's light at night). The dome also grades the sky at dusk, dawn and
// night (a deep blue zenith and the afterglow the engine's atmosphere lacks). Both reflect in the lake.
// await addNight(scene) -> { update(camPos, { stars, moonDir, moonShow, exposure, hour, pole }) }. Tuning: NIGHT.
export const NIGHT = {
  radius: 1800,          // m: the dome around the camera (inside the draw distance, beyond the lake)
  stars: 1.1,            // display brightness of the brightest stars (divided by the exposure, so the eye sees it)
  milkyWay: 0.07,        // display brightness of the band
  moonDistance: 1500, moonRadius: 0.68,   // degrees of radius: covers the engine's sun disk (0.57 with its soft edge)
  moon: 2.6, moonTint: [1.0, 0.96, 0.88], halo: 0.06,
};

const STAR_WGSL = /* wgsl */ `
fn nh3(p: vec3f) -> vec3f { var q = fract(p * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yxx) * q.zyx); }
fn nvn(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  let a = nh3(i).x; let b = nh3(i + vec3f(1.0, 0.0, 0.0)).x; let c = nh3(i + vec3f(0.0, 1.0, 0.0)).x; let d = nh3(i + vec3f(1.0, 1.0, 0.0)).x;
  let e = nh3(i + vec3f(0.0, 0.0, 1.0)).x; let g = nh3(i + vec3f(1.0, 0.0, 1.0)).x; let h = nh3(i + vec3f(0.0, 1.0, 1.0)).x; let k = nh3(i + vec3f(1.0, 1.0, 1.0)).x;
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, g, u.x), mix(h, k, u.x), u.y), u.z);
}
fn nfbm(p: vec3f) -> f32 { var s = 0.0; var a = 0.5; var q = p; for (var i = 0; i < 4; i++) { s += a * nvn(q); q = q * 2.03 + 7.1; a *= 0.5; } return s; }
fn rotAxis(v: vec3f, k: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c); }
// one layer of stars on a cube map grid: a star per cell (most faint, a few bright: a power law), each a small gaussian
// at least a pixel wide so it neither aliases nor vanishes; its flux kept when it is widened
fn starLayer(d: vec3f, n: f32, seed: f32, px: f32, tw: f32, t: f32) -> vec3f {
  let a = abs(d);
  var uv: vec2f; var face: f32;
  if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; face = sign(d.x); }
  else if (a.y >= a.z) { uv = d.xz / a.y; face = 2.0 + sign(d.y); }
  else { uv = d.xy / a.z; face = 4.0 + sign(d.z); }
  let g = (uv * 0.5 + 0.5) * n;
  let pxg = px * n * 0.5 * max(a.x, max(a.y, a.z)) * 1.0;   // pixel size in grid units (roughly)
  var acc = vec3f(0.0);
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let c = floor(g) + vec2f(f32(i), f32(j));
    let r = nh3(vec3f(c, face * 17.0 + seed));
    let p = c + 0.15 + 0.7 * r.xy;
    let m = pow(r.z, 16.0);                                 // brightness: many faint, few bright
    if (m < 0.002) { continue; }
    let sz = 0.035 + 0.05 * m;
    let w = max(sz, pxg * 0.9);
    let dd = length(g - p) / w;
    let r2 = nh3(vec3f(c * 1.7, seed + 3.0));
    let col = mix(vec3f(0.75, 0.85, 1.0), mix(vec3f(1.0, 0.98, 0.94), vec3f(1.0, 0.82, 0.6), smoothstep(0.55, 1.0, r2.x)), smoothstep(0.15, 0.45, r2.x));
    let twinkle = 1.0 + tw * sin(t * (3.0 + 5.0 * r2.y) + r2.z * 40.0);
    acc += col * m * exp(-dd * dd) * (sz * sz) / (w * w) * twinkle;
  } }
  return acc;
}`;

export async function addNight(scene) {
  const R = NIGHT.radius;
  const dome = await scene.build((p, kit) => ({
    parts: [{ mesh: kit.sphere(R, { widthSegments: 32, heightSegments: 16 }), material: {
      name: 'night sky', color: '#000000', opacity: 0.003, roughness: 1, doubleSided: true, castShadow: false, lod: false, decals: false,
      // user[0]: stars, sidereal angle, milky way, twinkle; user[1]: pole, afterglow; user[2]: moon dir, halo; user[3]: tint zenith, horizon lift
      params: [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
      shader: { functions: STAR_WGSL, color: /* wgsl */ `
        let d0 = normalize(wpos - frame.camPos.xyz);
        let up = smoothstep(-0.02, 0.3, d0.y);
        let pole = normalize(mat.user[1].xyz);
        let d = rotAxis(d0, pole, mat.user[0].y);
        let px = length(fwidth(d0));
        let tw = 0.45 * (1.0 - smoothstep(0.05, 0.5, d0.y)) * mat.user[0].w;
        let st = starLayer(d, 70.0, 1.0, px, tw, t) + starLayer(d, 190.0, 5.0, px, tw, t) * 0.35;
        // the Milky Way: a clumpy band about a great circle, with dark lanes
        let bn = normalize(vec3f(0.35, 0.55, 0.76));
        let band = exp(-pow(dot(d, bn) / 0.2, 2.0));
        let clump = nfbm(d * 6.0) * 1.3 - 0.35;
        let lane = smoothstep(0.08, 0.0, abs(dot(d, bn) + 0.04 * (nfbm(d * 4.0) - 0.5))) * 0.55;
        let mw = max(band * clump * (1.0 - lane), 0.0) * vec3f(0.85, 0.9, 1.0);
        // the moon washes out the faint stars around it
        let md = mat.user[2].xyz;
        let near = max(dot(d0, md), 0.0);
        let wash = 1.0 - 0.85 * pow(near, 24.0);
        let halo = vec3f(0.85, 0.9, 1.0) * mat.user[2].w * (pow(near, 300.0) * 1.5 + pow(near, 40.0) * 0.3);
        // the sky's grade (the dome's opacity lets this much of the engine's sky through): a deep blue zenith, lighter
        // toward the horizon, and the afterglow low over where the sun went down (the engine's atmosphere has no ozone
        // blue and no twilight)
        let zen = mat.user[3].rgb * mix(mat.user[3].w, 1.0, sqrt(max(d0.y, 0.0)));
        let sh = normalize(vec3f(frame.sunDir.x, 0.0, frame.sunDir.z) + vec3f(1e-5));
        let glow = vec3f(1.0, 0.5, 0.24) * mat.user[1].w * pow(dot(normalize(vec3f(d0.x, 0.0, d0.z) + vec3f(1e-5)), sh) * 0.5 + 0.5, 6.0) * exp(-max(d0.y, 0.0) * 7.0);
        col = (st * mat.user[0].x * wash + mw * mat.user[0].z * wash) * up + halo * up + zen + glow;` } } }],
  }), {});
  const moonR = NIGHT.moonDistance * Math.tan((NIGHT.moonRadius * Math.PI) / 180);
  const moon = await scene.build((p, kit) => ({
    parts: [{ mesh: kit.sphere(moonR, { widthSegments: 24, heightSegments: 12 }), material: {
      name: 'moon', color: '#000000', roughness: 1, castShadow: false, lod: false, decals: false, specular: 0,
      params: [0, 0, 0, 0, 1, 0.96, 0.88, 0],   // user[0]: center (render space), brightness; user[1]: tint
      shader: { functions: STAR_WGSL, color: /* wgsl */ `
        let n = normalize(wpos - mat.user[0].xyz);
        let V = normalize(frame.camPos.xyz - mat.user[0].xyz);
        let mu = max(dot(n, V), 0.0);
        // maria: large dark plains and a few bright rays, fixed on the moon's face; a gentle limb darkening
        let maria = smoothstep(0.42, 0.62, nfbm(n * 2.2 + 3.0)) * 0.42 + smoothstep(0.55, 0.75, nfbm(n * 5.0 + 11.0)) * 0.12;
        let crater = smoothstep(0.7, 0.95, nfbm(n * 16.0)) * 0.12;
        let a = (1.0 - maria - crater) * (0.72 + 0.28 * pow(mu, 0.4));
        col = mat.user[1].xyz * a * mat.user[0].w;` } } }],
  }), {});
  const domeId = scene.add(dome, { position: [0, -1e6, 0], static: false, collider: false, name: 'night sky' });
  const moonId = scene.add(moon, { position: [0, -1e6, 0], static: false, collider: false, name: 'moon' });
  const domeMat = dome.parts[0].material, moonMat = moon.parts[0].material;
  const dt = scene.world.get(domeId, 'transform'), mt = scene.world.get(moonId, 'transform');
  const r = scene.engine.renderer;
  return {
    /** Places and lights the sky for this frame (stars and moon in display brightness: divided by the exposure here). */
    update(cam, { stars, moonDir, moonShow, exposure, sidereal, pole, tint }) {
      const ex = Math.max(exposure, 1e-4), u = domeMat.spec.params, m = moonMat.spec.params;
      const a = Math.min(0.95, tint ? tint[0] : 0), on = stars > 0.002 || moonShow > 0.002 || a > 0.003;
      dt.position[0] = cam[0]; dt.position[1] = on ? cam[1] : -1e6; dt.position[2] = cam[2];
      u[0] = (NIGHT.stars * stars) / ex; u[1] = sidereal; u[2] = (NIGHT.milkyWay * stars) / ex; u[3] = 1;
      u[4] = pole[0]; u[5] = pole[1]; u[6] = pole[2]; u[7] = tint ? (tint[5] * a) / ex : 0;
      if (tint) { u[12] = (tint[1] * a) / ex; u[13] = (tint[2] * a) / ex; u[14] = (tint[3] * a) / ex; u[15] = tint[4]; }
      domeMat.spec.opacity = Math.max(0.003, a);
      u[8] = moonDir[0]; u[9] = moonDir[1]; u[10] = moonDir[2]; u[11] = (NIGHT.halo * moonShow) / ex;
      r.writeMaterial(domeMat);
      const mp = [cam[0] + moonDir[0] * NIGHT.moonDistance, cam[1] + moonDir[1] * NIGHT.moonDistance, cam[2] + moonDir[2] * NIGHT.moonDistance];
      const show = moonShow > 0.002 && moonDir[1] > -0.05;
      mt.position[0] = mp[0]; mt.position[1] = show ? mp[1] : -1e6; mt.position[2] = mp[2];
      const o = r.origin || [0, 0, 0];
      m[0] = mp[0] - o[0]; m[1] = mp[1] - o[1]; m[2] = mp[2] - o[2]; m[3] = (NIGHT.moon * moonShow) / ex;
      m[4] = NIGHT.moonTint[0]; m[5] = NIGHT.moonTint[1]; m[6] = NIGHT.moonTint[2];
      r.writeMaterial(moonMat);
    },
  };
}
