const DEG = Math.PI / 180;
const FULL_MOON = 1.65e-5;
const SUNLIGHT = 6.6;
const MOON_RADIUS = 0.2615 * DEG;
const LATITUDE = 38;
const MOON_AGE_DAYS = 10.5;
const MOON_MAX_ELEVATION = 55;
const POLE = [0, Math.sin(LATITUDE * DEG), -Math.cos(LATITUDE * DEG)];
const GALACTIC_POLE = norm([0.28, 0.46, 0.84]);
const GALACTIC_CENTER = norm(cross(GALACTIC_POLE, [0.9, -0.2, 0.1]));

function norm(v) { const l = Math.hypot(...v); return v.map((x) => x / l); }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function pathAt(hour, maxElevation, north) {
  const el = maxElevation * Math.sin((Math.PI * (hour - 6)) / 12), az = 90 + ((hour - 6) / 12) * 180 + north;
  return { elevation: el, azimuth: az, dir: [Math.cos(el * DEG) * Math.sin(az * DEG), Math.sin(el * DEG), -Math.cos(el * DEG) * Math.cos(az * DEG)] };
}

const STAR_FUNCTIONS = `
fn nightHash3(p: vec3f) -> vec3f {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yxx) * q.zyx);
}
fn nightRotate(v: vec3f, axis: vec3f, a: f32) -> vec3f {
  let c = cos(a); let s = sin(a);
  return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}
fn nightStarColor(k: f32) -> vec3f {
  return mix(mix(vec3f(1.0, 0.62, 0.36), vec3f(1.0, 0.93, 0.82), smoothstep(0.0, 0.35, k)), vec3f(0.72, 0.82, 1.0), smoothstep(0.55, 1.0, k));
}
fn nightStars(D: vec3f, V: vec3f, px: f32, t: f32, density: f32) -> vec3f {
  let N = 40.0;
  let c = floor(D * N);
  let h = nightHash3(c);
  if (h.x > density) { return vec3f(0.0); }
  let j = nightHash3(c + vec3f(17.3, 5.1, 9.7));
  let s = normalize((c + 0.15 + 0.7 * j) / N);
  if (any(floor(s * N) != c)) { return vec3f(0.0); }
  let d = length(cross(D, s));
  let sig = max(px * 0.6, 1e-5);
  if (d > sig * 4.0) { return vec3f(0.0); }
  let mag = max(-1.4, 6.5 + 2.0 * log2(max(h.y, 1e-7)) * 0.30103);
  let E = 1.4e-10 * pow(10.0, -0.4 * mag);
  let low = 1.0 - clamp(V.y * 2.5, 0.0, 1.0);
  let twinkle = 1.0 + (0.12 + 0.45 * low) * sin(t * (7.0 + 9.0 * h.z) + 40.0 * j.x) * sin(t * (3.1 + 2.0 * j.y) + 11.0 * j.z);
  return nightStarColor(h.z) * E * twinkle * exp(-0.5 * d * d / (sig * sig)) / (2.0 * PI * sig * sig);
}
fn nightMoon(V: vec3f, M: vec3f, r: f32, S: vec3f, k: f32, px: f32) -> vec4f {
  let mu = dot(V, M);
  if (mu < cos(r + 3.0 * px)) { return vec4f(0.0); }
  let right = normalize(cross(M, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(M.y) > 0.99)));
  let up = cross(right, M);
  let q = V - M * mu;
  let x = dot(q, right) / r; let y = dot(q, up) / r;
  let rr = x * x + y * y;
  let cover = clamp((1.0 - sqrt(rr)) * r / px + 0.5, 0.0, 1.0);
  let z = sqrt(max(1.0 - rr, 0.0));
  let n = x * right + y * up - z * M;
  let ci = max(dot(n, S), 0.0);
  let maria = smoothstep(0.42, 0.62, fbmN(vec2f(x, y) * 1.7 + vec2f(3.1, 7.4), 5));
  let craters = fbmN(vec2f(x, y) * 9.0 + vec2f(1.3, 2.9), 3);
  let albedo = mix(1.18, 0.62, maria) * (0.85 + 0.3 * craters);
  let lit = k * albedo * ci / max(ci + z, 1e-3);
  let earthshine = k * 2e-4 * albedo * z;
  return vec4f(vec3f(1.0, 0.97, 0.92) * (lit + earthshine), cover);
}
`;

const STAR_CODE = `
  let pole = sky.user[2].xyz; let turn = sky.user[2].w;
  let D = nightRotate(V, pole, -turn);
  let ext = skyTransmittance(V);
  let moonK = sky.user[1].w * min(1.0, sky.user[3].z / max(frame.exposure.x * sky.user[1].w * 0.5, 1e-9));
  let moon = nightMoon(V, sky.user[0].xyz, sky.user[0].w, sky.user[1].xyz, moonK, px);
  let stars = nightStars(D, V, px, t, sky.user[3].x) * sky.user[3].y;
  col += (stars * (1.0 - moon.a) + moon.rgb * moon.a) * ext;
`;

const GLOW_FUNCTIONS = `
fn glowHash(p: vec3f) -> f32 { var q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
fn glowNoise(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(glowHash(i), glowHash(i + vec3f(1.0, 0.0, 0.0)), u.x), mix(glowHash(i + vec3f(0.0, 1.0, 0.0)), glowHash(i + vec3f(1.0, 1.0, 0.0)), u.x), u.y),
             mix(mix(glowHash(i + vec3f(0.0, 0.0, 1.0)), glowHash(i + vec3f(1.0, 0.0, 1.0)), u.x), mix(glowHash(i + vec3f(0.0, 1.0, 1.0)), glowHash(i + vec3f(1.0, 1.0, 1.0)), u.x), u.y), u.z);
}
fn glowRotate(v: vec3f, axis: vec3f, a: f32) -> vec3f {
  let c = cos(a); let s = sin(a);
  return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}
`;

const GLOW_CODE = `
  if (dir.y > -0.01) {
    let up = max(dir.y, 0.0);
    let vanRhijn = 1.0 / sqrt(max(1.0 - 0.96 * (1.0 - up * up), 0.04));
    var g = user[0].rgb * user[0].w * vanRhijn;
    let D = glowRotate(dir, user[1].xyz, -user[1].w);
    let b = dot(D, user[2].xyz);
    let core = pow(max(dot(D, user[3].xyz), 0.0), 3.0);
    let n = glowNoise(D * 7.0) * 0.55 + glowNoise(D * 19.0) * 0.3 + glowNoise(D * 41.0) * 0.15;
    let band = exp(-b * b / (2.0 * 0.1 * 0.1)) * (0.35 + 1.0 * n) * (1.0 + 3.0 * core);
    let lane = 1.0 - 0.45 * exp(-pow(b + 0.012 * (glowNoise(D * 13.0) - 0.5), 2.0) / (2.0 * 0.03 * 0.03)) * smoothstep(0.2, 0.7, core + n * 0.5);
    g += user[2].w * band * lane * vec3f(1.0, 0.94, 0.86);
    col = g * viewTransmittance(dir);
  }
`;

export function addNightSky(scene, { stars = 1, airglow = 1e-8, milkyWay = 0.9e-8, moonDisplay = 2.5 } = {}) {
  const hook = { name: 'sandbox night', functions: STAR_FUNCTIONS, code: STAR_CODE, glow: GLOW_CODE, glowFunctions: GLOW_FUNCTIONS, params: new Float32Array(64), glowParams: new Float32Array(64) };
  let last = null;
  hook.update = ({ env, sunDir }) => {
    const time = env.time ?? 15, maxEl = env.maxElevation ?? 62, north = env.north ?? 0;
    if (last && Math.abs(last.time - time) < 0.004 && last.maxEl === maxEl && last.north === north && last.sun === sunDir.join()) return;
    const moon = pathAt(time - (MOON_AGE_DAYS * 24) / 29.53, MOON_MAX_ELEVATION, north);
    const phaseAngle = Math.acos(Math.max(-1, Math.min(1, -dot(sunDir, moon.dir))));
    const lambert = ((Math.PI - phaseAngle) * Math.cos(phaseAngle) + Math.sin(phaseAngle)) / Math.PI;
    const turn = ((time % 24) / 24) * 2 * Math.PI;
    hook.params.set([...moon.dir, MOON_RADIUS, ...sunDir, SUNLIGHT * 0.075, ...POLE, turn, 0.32, stars, moonDisplay], 0);
    if (!last || Math.abs(last.turn - turn) > 0.25 * DEG) hook.glowParams.set([0.82, 1, 0.86, airglow, ...POLE, turn, ...GALACTIC_POLE, milkyWay, ...GALACTIC_CENTER, 0], 0);
    env.directional = [{ elevation: moon.elevation, azimuth: moon.azimuth, color: '#ffeedd', intensity: FULL_MOON * lambert, atmosphere: true, shadow: true, disk: false }];
    last = { time, maxEl, north, sun: sunDir.join(), turn: !last || Math.abs(last.turn - turn) > 0.25 * DEG ? turn : last.turn };
  };
  scene.engine.renderer.setSky(hook);
  return hook;
}
