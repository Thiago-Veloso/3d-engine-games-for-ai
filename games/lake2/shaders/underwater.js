// Lake2 under the surface: what the camera sees when it goes below the lake's surface. A post effect (the view ray rebuilt
// from the camera, since effects have no depth: engine request) that absorbs red and then green with depth, lays a murky
// green-teal veil over the far scene (the engine's fog, made thick, carries the distance), shows the surface from below
// (Snell's window: the bright sky through a rippling circle overhead, the dark mirror of the lake outside it), slanting
// light shafts from the refracted sun and a slow refraction wobble; and CAUSTICS, a terrain surface hook that plays the
// sun's focused light over the lake bed (seen from above in the shallows too). addUnderwater(scene, { level }) ->
// { set(amount 0..1, camDepth) }. Tuning: UW.
export const UW = {
  fog: { density: 0.17, heightFalloff: 0.0001, height: 0, max: 0.985 },   // the far scene fades into the water within ~12 m
  env: { saturation: 0.9, contrast: 1.06, bloom: 0.1, vignette: 0.35 },
  absorb: [0.42, 0.1, 0.085],      // per meter of light path, display-space approximation: red goes first
  veil: '#2f5f52',                 // the water's own color in light (display)
  deep: '#06171a',                 // ... and where light does not reach
  shafts: 0.32, window: 0.9, wobble: 0.0025,
};

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/** WGSL for the terrain's surface hook: caustics on the lake bed under `level` (wpos, frame.camPos.w = time). */
export const CAUSTICS = (level = 0) => /* wgsl */ `
  let cdw = ${level.toFixed(3)} - wpos.y;
  if (cdw > 0.02) {
    let ct = frame.camPos.w * 0.55;
    var cp = wpos.xz * 0.9;
    var ci = cp; var cc = 1.0;
    for (var n = 0; n < 4; n++) {
      let tt = ct * (1.0 - 3.5 / f32(n + 1));
      ci = cp + vec2f(cos(tt - ci.x) + sin(tt + ci.y), sin(tt - ci.y) + cos(tt + ci.x));
      cc += 1.0 / length(vec2f(cp.x / (sin(ci.x + tt) / 0.005), cp.y / (cos(ci.y + tt) / 0.005)));
    }
    cc = 1.17 - pow(cc / 4.0, 1.4);
    let caus = clamp(pow(abs(cc), 8.0), 0.0, 1.0);
    let sunUp = clamp(frame.sunDir.y * 3.0, 0.0, 1.0);
    s.albedo = s.albedo * (1.0 + caus * 1.6 * sunUp * smoothstep(0.02, 0.5, cdw) * exp(-cdw * 0.3));
  }`;

const CODE = /* wgsl */ `
  let amt = P.v[1].w;
  if (amt <= 0.001) { return color; }
  let t = P.t.x;
  let depth = max(P.v[2].w, 0.0);
  let wob = vec2f(sin(uv.y * 34.0 + t * 1.6) + 0.5 * sin(uv.y * 71.0 - t * 2.3), cos(uv.x * 29.0 + t * 1.2) + 0.5 * cos(uv.x * 63.0 + t * 1.9)) * ${UW.wobble} * amt;
  var c = sampleSrc(uv + wob).rgb;
  // the view ray of this pixel
  let asp = P.t.y / P.t.z;
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let dir = normalize(P.v[0].xyz + P.v[1].xyz * (ndc.x * P.v[0].w * asp) + P.v[2].xyz * (ndc.y * P.v[0].w));
  // light absorbed on its way down to the camera and across to the eye
  let path = depth + 2.0 + max(-dir.y, 0.0) * 3.0;
  let absorb = exp(-vec3f(${UW.absorb.join(', ')}) * path);
  let veil = vec3f(${hex(UW.veil).map((v) => v.toFixed(3)).join(', ')});
  let deepC = vec3f(${hex(UW.deep).map((v) => v.toFixed(3)).join(', ')});
  let up = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
  let waterC = mix(deepC, veil, pow(up, 1.4)) * exp(-depth * 0.09);
  // the engine's thick fog turned the far scene toward the sky's color: read that brightness as how far it is
  let far = smoothstep(0.25, 0.85, luma(c)) * 0.75;
  var o = mix(c * absorb * 1.25, waterC, far);
  // the surface from below: Snell's window overhead, the dark mirror of the lake around it
  if (dir.y > 0.0) {
    let ts = depth / max(dir.y, 0.02);
    let sp = dir.xz * ts;
    let rip = sin(sp.x * 3.1 + t * 1.3 + sin(sp.y * 2.3 + t)) * sin(sp.y * 2.7 - t * 1.1 + sin(sp.x * 1.9 - t * 0.7));
    let inWin = smoothstep(0.63, 0.7 + 0.03 * rip, dir.y);
    let sky = mix(veil * 1.6, vec3f(0.75, 0.86, 0.8), 0.5) * (0.9 + 0.25 * rip);
    let mirror = mix(deepC, veil, 0.45) + veil * 0.12 * rip;
    let surf = mix(mirror, sky, inWin) * exp(-ts * 0.08);
    let k = smoothstep(0.0, 0.12, dir.y) * ${UW.window} * exp(-ts * 0.05);
    o = mix(o, surf, k * (0.55 + 0.45 * inWin));
  }
  // light shafts slanting down from the refracted sun
  let s = normalize(P.v[3].xyz);
  let cosA = dot(dir, s);
  if (cosA > 0.0) {
    let ax = normalize(cross(s, vec3f(0.0, 0.0, 1.0)));
    let ay = cross(s, ax);
    let q = vec2f(dot(dir, ax), dot(dir, ay));
    let ang = atan2(q.y, q.x);
    let n1 = sin(ang * 23.0 + t * 0.21) * 0.5 + 0.5;
    let n2 = sin(ang * 57.0 - t * 0.33 + 1.7) * 0.5 + 0.5;
    let n3 = sin(ang * 11.0 + t * 0.13 + 4.1) * 0.5 + 0.5;
    let rays = pow(n1 * 0.5 + n2 * 0.3 + n3 * 0.2, 3.0);
    let glow = smoothstep(0.15, 1.0, cosA);
    o += veil * vec3f(1.1, 1.25, 1.1) * rays * glow * ${UW.shafts} * exp(-depth * 0.18);
  }
  // the edges darken, as under a mask of water
  let vg = smoothstep(1.25, 0.35, length((uv - 0.5) * vec2f(asp, 1.0)));
  o *= mix(0.7, 1.0, vg);
  return vec4f(mix(color.rgb, o, amt), 1.0);`;

export function addUnderwater(scene, { level = 0, light = null } = {}) {
  const [fx] = scene.engine.renderer.setEffects([{ name: 'underwater', code: CODE, params: new Array(16).fill(0) }]);
  const saved = {};
  let on = false;
  const swapEnv = (under) => {
    const env = scene.engine.env;
    if (light) { if (under) light.hold({ fog: UW.fog, ...UW.env }); else light.release(); return; }   // the day cycle owns these fields
    if (under) {
      saved.fog = { ...env.fog }; for (const k in UW.env) saved[k] = env[k];
      scene.environment({ fog: UW.fog, ...UW.env });
    } else {
      const back = { fog: saved.fog }; for (const k in UW.env) back[k] = saved[k];
      scene.environment(back);
    }
  };
  return {
    fx,
    /** amount 0..1 (how much of the view is under), camDepth in meters below the surface. */
    set(amount, camDepth) {
      const under = amount > 0.5;
      if (under !== on) { swapEnv(under); on = under; }
      const c = scene.engine.camera, f = c.forward(), cy = Math.cos(c.yaw), sy = Math.sin(c.yaw);
      const right = [cy, 0, -sy], up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
      const v = fx.params, th = Math.tan(c.fov / 2);
      v[0] = f[0]; v[1] = f[1]; v[2] = f[2]; v[3] = th;
      v[4] = right[0]; v[5] = right[1]; v[6] = right[2]; v[7] = amount;
      v[8] = up[0]; v[9] = up[1]; v[10] = up[2]; v[11] = camDepth;
      const sd = sunDirOf(scene.engine.env);                                          // toward the sun
      const h = Math.hypot(sd[0], sd[2]) / 1.333, vy = Math.sqrt(Math.max(0, 1 - h * h)), hl = Math.hypot(sd[0], sd[2]) || 1;   // refracted into the water
      v[12] = (sd[0] / hl) * h; v[13] = vy; v[14] = (sd[2] / hl) * h;
      fx.enabled = amount > 0.001;
    },
  };
}

/** Toward the sun, from the environment's time, north and maxElevation (scene.md, Environment). */
function sunDirOf(env) {
  const D = Math.PI / 180, h = env.time ?? 15, fixed = env.sun && env.sun.elevation !== undefined;   // the day cycle sets the sun (or the moon) directly
  const el = Math.max(-4, fixed ? env.sun.elevation : (env.maxElevation ?? 62) * Math.sin((Math.PI * (h - 6)) / 12)), az = fixed ? env.sun.azimuth ?? 180 : 90 + ((h - 6) / 12) * 180 + (env.north ?? 0);
  return [Math.cos(el * D) * Math.sin(az * D), Math.sin(el * D), -Math.cos(el * D) * Math.cos(az * D)];
}
