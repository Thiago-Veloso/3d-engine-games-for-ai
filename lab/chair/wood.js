import { trimSheet, trimWGSL } from '../../tools/mesh/trim.js';

export const REFERENCES = `
White oak (Quercus alba), aged oil and wax finish; walnut (Juglans nigra) pegs.
Rings 1.5 to 4 mm apart, ring porous: a band of large earlywood pores (0.2 to 0.3 mm, plugged with tyloses) one to three
pores wide, then dense latewood with small pores in flame-like groups. Rays are large: on quartersawn faces they show
as lighter, glossier flakes 5 to 40 mm along the grain and 2 to 10 mm across (ray fleck); on rift faces as thin
streaks; on flat-sawn faces as short dark lines 0.2 to 0.5 mm wide, 3 to 25 mm long, between cathedral arches made
where the board cuts the rings at a shallow angle. End grain: concentric arcs, the pore band as dots, rays as fine
radial lines, much darker and rougher than long grain because it drinks the finish.
Aged oil and wax: honey to amber brown (latewood sRGB about #a87c4c, earlywood darker), soft sheen, roughness about
0.4 to 0.5, pores duller. Use: seat center burnished smooth and glossy, darker from body oils; the crest rail top and
leg tops polished and darkened by hands; the stretcher where heels rest and the front of the front legs scuffed through
the finish to lighter, matte raw wood with dark rubber marks; every edge rubbed lighter; grime (dust in wax) grey-brown
in corners, joints, around pegs and at the feet. Walnut: dark chocolate brown, diffuse porous, end grain nearly black.
Sources: USDA and University of Kentucky white oak notes; Fine Woodworking, understanding quartersawn figure;
dealer photographs of 19th century oak Windsor and side chairs with seat and stretcher wear.
`;

export const SHEET = trimSheet({ resolution: 1024, meters: 0.58, gutter: 4, strips: [
  { name: 'flat', size: 25, mode: 'scale' }, { name: 'quarter', size: 12, mode: 'scale' }, { name: 'rift', size: 6, mode: 'scale' },
  { name: 'bevel', size: 3, mode: 'scale' }, { name: 'end', size: 10, mode: 'scale' },
] });
const strip = (n) => SHEET.strips.find((s) => s.name === n);

export const SEAT = { meters: 0.7, top: 0.58, ends: [[0.585, 0.64], [0.645, 0.7]], boards: [0.205, 0.365], offset: [0.32, 0.26] };

const species = {
  late: '#b89a74', early: '#9a7d5c', pore: '#5e4630', fleck: '#cbb291', rayLine: '#7e6248',
  ringMm: 2.6, poreSpread: 0, endDark: 0.62, rough: 0.62, poreRough: 0.8, fleckRough: 0.42, endRough: 0.82, tone: 1,
};

export const PATINA = '#c6b39c';
export const WALNUT_TINT = '#aba9c9';

const LIB = `
fn vn1(x: f32, s: i32) -> f32 { let i = i32(floor(x)); let f = x - floor(x); let u = f * f * (3.0 - 2.0 * f); return mix(hash(i, s), hash(i + 1, s), u); }
struct Ring { f: f32, id: f32, ew: f32 };
fn rings(r: f32, sp: f32, s: i32) -> Ring {
  let t0 = r / sp;
  let t = t0 + 1.8 * (vn1(t0 * 0.11, s) - 0.5) + 0.7 * (vn1(t0 * 0.37, s + 3) - 0.5);
  var o: Ring; o.id = floor(t); o.f = t - o.id; o.ew = 0.16 + 0.14 * hash(i32(o.id), s + 11); return o;
}
struct Wood { col: vec3f, h: f32, r: f32 };
fn woodTone(g: Ring, pore: f32, ray: f32, fleck: f32, tone: f32) -> Wood {
  let e = 1.0 - sstep(g.ew * 0.55, g.ew * 1.25, g.f);
  let ld = sstep(0.55, 1.0, g.f);
  let pw = mix(e, 0.55, p.poreSpread);
  var c = mix(p.late, p.early, e * 0.45) * (1.0 - ld * 0.08);
  c = mix(c, p.pore, clamp(pw * pore, 0.0, 1.0) * 0.4);
  c = mix(c, p.rayLine, ray * 0.7);
  c = mix(c, p.fleck, fleck * 0.5);
  var w: Wood;
  w.col = c * tone * p.tone;
  w.h = 0.6 - e * 0.05 - pw * pore * 0.12 + fleck * 0.02 - ray * 0.02;
  w.r = mix(p.rough, p.poreRough, clamp(pw * pore, 0.0, 1.0)) + e * 0.04 - fleck * (p.rough - p.fleckRough);
  return w;
}
fn flecks(L: f32, X: f32, cellL: f32, cellX: f32, nu: f32, len: vec2f, wid: vec2f, keep: f32, tilt: f32, s: i32) -> f32 {
  var m = 0.0;
  for (var k = 0; k < 2; k++) {
    let xo = f32(k) * 0.5 * cellX; let lo = f32(k) * 0.37 * cellL;
    let cu = floor((L + lo) / cellL); let cx = floor((X + xo) / cellX);
    let iu = i32(cu - nu * floor(cu / nu));
    let h0 = hash(iu * 3 + k, i32(cx) * 7 + s); if (h0 > keep) { continue; }
    let h1 = hash(iu * 5 + 1 + k, i32(cx) * 11 + s); let h2 = hash(iu * 13 + 2 + k, i32(cx) * 3 + s); let h3 = hash(iu * 17 + 5 + k, i32(cx) * 19 + s);
    let a = mix(len.x, len.y, h1); let b = mix(wid.x, wid.y, h2 * h2);
    let cl = (cu + 0.5) * cellL - lo + (h3 - 0.5) * (cellL - 2.0 * a) * 0.9;
    let cxx = (cx + 0.5) * cellX - xo + (h2 - 0.5) * (cellX - 2.0 * b) * 0.6;
    var d = vec2f(L - cl, X - cxx);
    let an = (h1 - 0.5) * tilt; d = vec2f(d.x * cos(an) - d.y * sin(an), d.x * sin(an) + d.y * cos(an));
    let q = (d.x / a) * (d.x / a) + (d.y / b) * (d.y / b);
    let edge = 0.35 * vn1(d.x / (a * 0.18) + h3 * 50.0, s + 5) + 0.2 * vn1(d.y / (b * 0.5) + h1 * 40.0, s + 9);
    m = max(m, (1.0 - sstep(0.82, 1.0, q + edge * 0.8)) * mix(0.6, 1.0, h3));
  }
  return m;
}
fn rayLines(L: f32, X: f32, nu: f32, s: i32) -> f32 {
  let cellL = SHEET_M / nu; let cellX = 0.0022;
  let cu = floor(L / cellL); let cx = floor(X / cellX);
  let iu = i32(cu - nu * floor(cu / nu));
  if (hash(iu, i32(cx) * 5 + s) > 0.62) { return 0.0; }
  let h1 = hash(iu * 7 + 3, i32(cx) + s); let h2 = hash(iu * 3 + 9, i32(cx) * 13 + s);
  let a = mix(0.0025, 0.011, h1 * h1); let cl = (cu + 0.5) * cellL + (h2 - 0.5) * (cellL - 2.0 * a);
  let cxx = (cx + 0.5) * cellX + (h1 - 0.5) * cellX * 0.5;
  let along = 1.0 - sstep(0.6, 1.0, abs(L - cl) / a);
  let across = exp(-pow((X - cxx) / 0.00034, 2.0));
  return along * across;
}
fn poreDash(uv: vec2f, fu: f32, fv: f32, s: i32) -> f32 { return sstep(0.25, 0.75, noise(uv, vec2f(fu, fv), s) * 0.5 + 0.5) * (0.6 + 0.4 * noise(uv, vec2f(fu * 0.25, fv * 0.5), s + 1)); }
fn longFlat(uv: vec2f, L: f32, X: f32, s: i32) -> Wood {
  let w = fbm(uv, vec2f(3.0, 2.0), 3, 0.5, s + 1);
  let D = 0.05 + 0.075 * uv.x + 0.006 * sin(TAU * 2.0 * uv.x + 0.4) + 0.006 * w;
  let Xw = X + 0.025 + 0.006 * sin(TAU * uv.x + 2.0) + 0.0018 * fbm(uv, vec2f(5.0, 3.0), 3, 0.5, s + 2) + 0.0004 * fbm(uv, vec2f(9.0, 60.0), 2, 0.5, s + 3);
  let r = sqrt(Xw * Xw + D * D);
  let g = rings(r, p.ringMm * 0.001, s + 20);
  let pore = poreDash(uv, 70.0, 420.0, s + 3);
  let ray = rayLines(L, X, 29.0, s + 40);
  let tone = 0.93 + 0.16 * fbm(uv, vec2f(2.0, 5.0), 2, 0.5, s + 6);
  return woodTone(g, pore, ray, 0.0, tone);
}
fn longQuarter(uv: vec2f, L: f32, X: f32, cosA: f32, fl: f32, s: i32) -> Wood {
  let r = 0.14 + X * cosA + 0.0018 * fbm(uv, vec2f(4.0, 37.0), 3, 0.5, s + 1) + 0.0007 * sin(TAU * 3.0 * uv.x);
  let g = rings(r, p.ringMm * 0.001, s + 21);
  let pore = poreDash(uv, 90.0, 520.0, s + 3);
  var fleck = 0.0;
  if (fl > 0.5) {
    fleck = max(flecks(L, X, SHEET_M / 12.0, 0.007, 12.0, vec2f(0.008, 0.019), vec2f(0.0008, 0.0028), 0.7, 0.35, s + 50),
                flecks(L, X, SHEET_M / 31.0, 0.0035, 31.0, vec2f(0.003, 0.007), vec2f(0.0003, 0.0011), 0.6, 0.3, s + 60) * 0.8);
  } else {
    fleck = flecks(L, X, SHEET_M / 23.0, 0.003, 23.0, vec2f(0.003, 0.009), vec2f(0.0003, 0.0007), 0.55, 0.2, s + 70) * 0.7;
  }
  let tone = 0.94 + 0.15 * fbm(uv, vec2f(2.0, 5.0), 2, 0.5, s + 6);
  return woodTone(g, pore, 0.0, fleck, tone);
}
fn endGrain(uv: vec2f, X: f32, s: i32) -> Wood {
  let ac = sin(TAU * uv.x) * SHEET_M / TAU;
  let b = X + 0.11 + 0.02 * sin(TAU * uv.x * 2.0 + 1.0);
  let r = sqrt(ac * ac + b * b) + 0.0012 * fbm(uv, vec2f(6.0, 30.0), 3, 0.5, s + 1);
  let g = rings(r, p.ringMm * 0.001, s + 22);
  let th = atan2(ac, b) * r;
  let rr = fract(th / 0.0015 + 0.6 * vn1(r * 300.0, s + 4));
  let ray = (1.0 - sstep(0.06, 0.14, abs(rr - 0.5) - 0.36)) * sstep(0.35, 0.6, vn1(r * 900.0 + th * 50.0, s + 7));
  let pore = sstep(0.15, 0.6, noise(uv, vec2f(560.0, 560.0), s + 8) * 0.5 + 0.5);
  var w = woodTone(g, pore * 1.2, 0.0, ray * 0.6, 0.93 + 0.08 * fbm(uv, vec2f(3.0, 6.0), 2, 0.5, s + 9));
  w.col *= p.endDark; w.r = mix(w.r, p.endRough, 0.85); w.h -= 0.05;
  return w;
}
`;

const TRIM_LIB = trimWGSL(SHEET) + `\nconst SHEET_M = ${SHEET.meters};\n` + LIB;

export const oakTrim = {
  params: { ...species },
  normalStrength: 0.3,
  ao: 0.2,
  functions: TRIM_LIB,
  wgsl: `
    var w: Wood; w.col = p.late; w.h = 0.5; w.r = p.rough;
    let L = uv.x * SHEET_M;
    let tf = trim(uv, TRIM_FLAT); let tq = trim(uv, TRIM_QUARTER); let tr = trim(uv, TRIM_RIFT); let tb = trim(uv, TRIM_BEVEL); let te = trim(uv, TRIM_END);
    if (tf.z > 0.0) { w = longFlat(uv, L, (tf.y - 0.5) * ${strip('flat').meters}, 0); }
    else if (tq.z > 0.0) { w = longQuarter(uv, L, (tq.y - 0.5) * ${strip('quarter').meters}, 0.99, 1.0, 0); }
    else if (tr.z > 0.0) { w = longQuarter(uv, L, (tr.y - 0.5) * ${strip('rift').meters}, 0.72, 0.0, 100); }
    else if (tb.z > 0.0) { w = longQuarter(uv, L, (tb.y - 0.5) * ${strip('bevel').meters}, 0.8, 0.0, 200); }
    else if (te.z > 0.0) { w = endGrain(uv, (te.y - 0.5) * ${strip('end').meters}, 0); }
    out.color = w.col; out.height = clamp(w.h, 0.0, 1.0); out.rough = clamp(w.r, 0.05, 1.0);
  `,
};

export const oakSeat = {
  params: { ...species, scoop: 1 },
  normalStrength: 0.3,
  ao: 0.2,
  functions: `const SHEET_M = ${SEAT.meters};\n` + LIB + `
fn board(vm: f32) -> i32 { return select(select(2, 1, vm < ${SEAT.boards[1]}), 0, vm < ${SEAT.boards[0]}); }
fn boardInfo(k: i32) -> vec4f {
  if (k == 0) { return vec4f(0.13, 0.11, 0.004, 0.97); }
  if (k == 1) { return vec4f(0.285, 0.075, -0.012, 1.03); }
  return vec4f(0.44, 0.095, 0.009, 0.99);
}
fn boardD(k: i32, um: f32, info: vec4f) -> f32 { let dir = select(-1.0, 1.0, k == 1); return info.y + dir * 0.09 * (um - 0.32) + 0.004 * sin(TAU * 2.0 * um / SHEET_M + f32(k) * 1.3); }
fn scoopDepth(x: f32, z: f32) -> f32 {
  let q = 1.0 - (x / 0.3) * (x / 0.3) - ((z + 0.02) / 0.26) * ((z + 0.02) / 0.26);
  return max(0.0, 0.05 * sqrt(max(q, 0.0)) - 0.0435);
}
fn seatWood(uv: vec2f, um: f32, X: f32, D: f32, k: i32) -> Wood {
  let s = k * 37;
  let r = sqrt(X * X + D * D);
  let g = rings(r, p.ringMm * 0.001, s + 20);
  let pore = poreDash(uv, 100.0, 640.0, s + 3);
  let ray = rayLines(um, X, 44.0, s + 40);
  return woodTone(g, pore, ray, 0.0, 0.95 + 0.08 * fbm(uv, vec2f(2.0, 3.0), 2, 0.5, s + 6));
}
`,
  wgsl: `
    let um = uv.x * SHEET_M; let vm = uv.y * SHEET_M;
    var w: Wood;
    if (vm < ${SEAT.top}) {
      let k = board(vm); let info = boardInfo(k);
      let x = um - ${SEAT.offset[0]}; let z = vm - ${SEAT.offset[1]};
      let warpX = 0.003 * fbm(uv, vec2f(4.0, 23.0), 3, 0.5, k * 5 + 2) + info.z + (um - 0.32) * 0.018 * (f32(k) - 1.0);
      let D = boardD(k, um, info) - scoopDepth(x, z) * p.scoop;
      w = seatWood(uv, um, vm - info.x + warpX, D, k);
      w.col *= info.w;
      let e0 = abs(vm - ${SEAT.boards[0]}); let e1 = abs(vm - ${SEAT.boards[1]});
      let glue = exp(-pow(min(e0, e1) / 0.00035, 2.0));
      w.col *= 1.0 - glue * 0.35; w.h -= glue * 0.1;
    } else {
      let left = vm < ${SEAT.ends[1][0]};
      let b0 = select(${SEAT.ends[1][0]}, ${SEAT.ends[0][0]}, left);
      let depth = vm - b0; let zm = um;
      let k = board(zm); let info = boardInfo(k);
      let xs = select(0.245, -0.245, left) + ${SEAT.offset[0]};
      let D = max(0.004, boardD(k, xs, info) - depth);
      let X = zm - info.x + info.z + (xs - 0.32) * 0.018 * (f32(k) - 1.0);
      let r = sqrt(X * X + D * D) + 0.0008 * fbm(uv, vec2f(8.0, 40.0), 3, 0.5, 3);
      let g = rings(r, p.ringMm * 0.001, k * 37 + 20);
      let th = atan2(X, D) * r;
      let rr = fract(th / 0.0015 + 0.6 * vn1(r * 300.0, 4));
      let ray = (1.0 - sstep(0.06, 0.14, abs(rr - 0.5) - 0.36)) * sstep(0.35, 0.6, vn1(r * 900.0 + th * 50.0, 7));
      let pore = sstep(0.15, 0.6, noise(uv, vec2f(800.0, 800.0), 8) * 0.5 + 0.5);
      w = woodTone(g, pore * 1.2, 0.0, ray * 0.6, 0.95);
      w.col *= p.endDark * info.w; w.r = mix(w.r, p.endRough, 0.85); w.h -= 0.05;
    }
    out.color = w.col; out.height = clamp(w.h, 0.0, 1.0); out.rough = clamp(w.r, 0.05, 1.0);
  `,
};

export const fibre = {
  params: { along: 6, across: 90, dashes: [8, 30] },
  normalStrength: 0.5,
  wgsl: `
    let a = fbm(uv, vec2f(p.along, p.across), 3, 0.55, 1) * 0.3;
    let g = uv * p.dashes; let c = floor(g); let f = g - c;
    var dash = 0.0;
    for (var k = 0; k < 2; k++) {
      let cx = i32(c.x) + k * 3; let cy = i32(c.y);
      let h = hash(cx * 7 + 1, cy * 13 + k); if (h > 0.55) { continue; }
      let l0 = hash(cx * 3 + 5, cy * 11 + k); let len = mix(0.25, 0.9, hash(cx * 17 + 2, cy * 5 + k));
      let fx = fract(f.x - l0 + f32(k) * 0.5); let y0 = mix(0.3, 0.7, hash(cx * 23 + 9, cy * 3 + k));
      dash = max(dash, (1.0 - sstep(len * 0.8, len, fx)) * sstep(0.0, 0.1, fx) * exp(-pow((f.y - y0) / 0.16, 2.0)));
    }
    let n = 0.55 + a - dash * 0.45;
    out.color = vec3f(clamp(n, 0.0, 1.0) * 0.5);
    out.height = clamp(0.6 + a * 0.5 - dash * 0.5, 0.0, 1.0); out.rough = clamp(0.5 + dash * 0.3, 0.0, 1.0);
  `,
};

export const WALNUT = { late: '#7a5840', early: '#674834', pore: '#3e2a1d', fleck: '#82604a', rayLine: '#523828', ringMm: 3.8, poreSpread: 1, endDark: 0.55, rough: 0.42, poreRough: 0.6, fleckRough: 0.38, endRough: 0.6 };

export const SOLID = {
  axis: (k) => [[1, 0, 0], [0, 1, 0], [0, 0, 1]][k],
  frame: (A) => {
    const ref = Math.abs(A[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const B0 = cr(A, ref), l = Math.hypot(...B0), B = B0.map((x) => x / l);
    return { B, C: cr(A, B) };
  },
  color: (pith, k, walnut) => [...pith.map((x) => (x + 1) / 2), k * 0.225 + (walnut ? 0.55 : 0)],
};

export const oakSolid = {
  solid: true,
  params: { ...species, early: '#86664a', pore: '#4a3624', tilt: 0.09, wLate: WALNUT.late, wEarly: WALNUT.early, wPore: WALNUT.pore, wRing: WALNUT.ringMm, wRough: WALNUT.rough, wEnd: WALNUT.endDark },
  relief: 0.00035,
  functions: `const SHEET_M = 1.0;\n` + LIB + `
fn cutT(R: vec3f, B: vec3f, C: vec3f, r0: f32) -> f32 { return atan2(dot(R, C), dot(R, B)) * r0; }
`,
  wgsl: `
    let walnut = col.a > 0.5;
    let k = round((col.a - select(0.0, 0.55, walnut)) / 0.225);
    let A0 = select(select(vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 0.0), k < 1.5), vec3f(1.0, 0.0, 0.0), k < 0.5);
    let rf = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(A0.y) > 0.9);
    let B0 = normalize(cross(A0, rf)); let C0 = cross(A0, B0);
    let pith = col.rgb * 2.0 - 1.0;
    let s = i32(fract(dot(pith, vec3f(13.1, 71.7, 37.3))) * 1000.0);
    let A = normalize(A0 + (B0 * (hash(s, 3) - 0.5) + C0 * (hash(s, 5) - 0.5)) * p.tilt);
    let B = normalize(cross(A, rf)); let C = cross(A, B);
    let q0 = pos - pith; let L = dot(q0, A); let R = q0 - A * L; let r0 = max(length(R), 1e-5);
    let wob = 0.0016 * fbm3(vec3f(L * 1.5, dot(R, B) * 12.0, dot(R, C) * 12.0), 1.0, 3, 0.5, s + 1) + 0.0004 * noise3(vec3f(L * 6.0, dot(R, B) * 60.0, dot(R, C) * 60.0), 1.0, s + 2);
    let ring = select(p.ringMm, p.wRing, walnut) * 0.001;
    let g = rings(r0 + wob, ring, s + 20);
    let T = cutT(R, B, C, r0);
    let pv = noise3(vec3f(L / 0.005, dot(R, B) / 0.0003, dot(R, C) / 0.0003), 1.0, s + 3) * 0.5 + 0.5;
    let pore = sstep(0.55, 0.75, pv) * (0.6 + 0.4 * noise3(vec3f(L / 0.03, dot(R, B) / 0.002, dot(R, C) / 0.002), 1.0, s + 4));
    let plate = max(flecks(L, T, 0.012, 0.0011, 1.0e6, vec2f(0.003, 0.02), vec2f(0.00012, 0.0004), 0.65, 0.15, s + 50),
                    flecks(L, T, 0.005, 0.0006, 1.0e6, vec2f(0.0012, 0.005), vec2f(0.00006, 0.00018), 0.55, 0.2, s + 60) * 0.7);
    let tdir = cross(A, R / r0);
    let face = sstep(0.55, 0.95, abs(dot(nrm, tdir)));
    let endFace = sstep(0.6, 0.9, abs(dot(nrm, A)));
    let tone = 0.93 + 0.14 * fbm3(pos, 4.0, 2, 0.5, s + 6);
    var w = woodTone(g, pore, plate * (1.0 - face) * (1.0 - endFace), plate * face * (1.0 - endFace), tone);
    if (endFace > 0.0) {
      let rayEnd = (1.0 - sstep(0.06, 0.14, abs(fract(T / 0.0015 + 0.6 * vn1(r0 * 300.0, s + 4)) - 0.5) - 0.36)) * sstep(0.35, 0.6, vn1(r0 * 900.0 + T * 50.0, s + 7));
      var we = woodTone(g, pore * 1.2, 0.0, rayEnd * 0.6, tone);
      we.col *= p.endDark; we.r = mix(we.r, p.endRough, 0.85); we.h -= 0.05;
      w.col = mix(w.col, we.col, endFace); w.r = mix(w.r, we.r, endFace); w.h = mix(w.h, we.h, endFace);
    }
    if (walnut) {
      let e = 1.0 - sstep(g.ew * 0.55, g.ew * 1.25, g.f);
      var c = mix(p.wLate, p.wEarly, e * 0.5) * tone;
      c = mix(c, p.wPore, pore * 0.45);
      c *= mix(1.0, p.wEnd, endFace);
      w.col = c; w.r = mix(p.wRough, 0.6, endFace) + pore * 0.1; w.h = 0.6 - pore * 0.12 - e * 0.04;
    }
    out.color = w.col; out.height = clamp(w.h, 0.0, 1.0); out.rough = clamp(w.r, 0.05, 1.0);
  `,
};
