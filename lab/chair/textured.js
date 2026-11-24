import { build as chair } from './chair.js';
import { SHEET, PATINA, WALNUT, WALNUT_TINT, SEAT, SOLID } from './wood.js';

const TEX = '/lab/chair/wood.js';
const Y = [0, 1, 0], Z = [0, 0, 1], X = [1, 0, 0];
const FRAME = [
  [/rear leg|front leg/, Y, X], [/back slat/, Y, Z], [/corner block/, Y, Z],
  [/side rail|side stretcher|tenon/, Z, null], [/front rail|back rail|middle stretcher|crest rail|lower back rail/, X, Z],
];
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const band = (n) => SHEET.strips.find((s) => s.name === n).area;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function components(mesh) {
  const n = mesh.p.length / 3, parent = Int32Array.from({ length: n }, (_, i) => i), I = mesh.idx;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < I.length; t += 3) { const a = find(I[t]); parent[find(I[t + 1])] = a; parent[find(I[t + 2])] = a; }
  const groups = new Map();
  for (let v = 0; v < n; v++) { const r = find(v); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(v); }
  return [...groups.values()];
}

function spreadCharts(mesh, rng) {
  for (const vs of components(mesh)) {
    let lo = Infinity, hi = -Infinity;
    for (const v of vs) { lo = Math.min(lo, mesh.uv[v * 2]); hi = Math.max(hi, mesh.uv[v * 2]); }
    const room = 1 - (hi - lo), shift = (room > 0 ? rng.range(0.01, Math.max(0.011, room - 0.01)) : rng.range(0, 1)) - lo;
    for (const v of vs) mesh.uv[v * 2] += shift;
  }
  return mesh;
}

async function mapFrame(kit, piece, rng) {
  const rule = FRAME.find(([re]) => re.test(piece.name)) || [null, Y, null];
  const [, axis, quarterN] = rule;
  const strip = (c) => {
    if (Math.abs(dot(c.normal, axis)) > 0.8) return 'end';
    if (c.width < 0.009) return 'bevel';
    if (quarterN) return Math.abs(dot(c.normal, quarterN)) > 0.7 ? 'quarter' : 'rift';
    return Math.abs(c.normal[0]) > 0.7 ? 'flat' : 'rift';
  };
  const m = await kit.trim.map(piece, SHEET, { strip, angle: 20, crease: 20, offset: false });
  return spreadCharts(m, rng).named(piece.name);
}

async function mapPeg(kit, piece, rng) {
  const b = piece.bounds(), c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
  const axis = Math.abs(c[2]) > 0.15 && Math.abs(c[0]) < 0.215 ? Z : X;
  const m = await kit.trim.map(piece, SHEET, { strip: (ch) => (Math.abs(dot(ch.normal, axis)) > 0.7 ? 'end' : 'rift'), angle: 20, crease: 20, offset: false });
  return spreadCharts(m, rng).named('peg');
}

function splitZ(tris, c) {
  const out = [], unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  const lerp = (a, b, t) => ({ p: a.p.map((x, k) => x + (b.p[k] - x) * t), n: unit(a.n.map((x, k) => x + (b.n[k] - x) * t)) });
  for (const t of tris) {
    const s = t.map((v) => v.p[2] - c), sg = s.map((x) => (x > 3e-4 ? 1 : x < -3e-4 ? -1 : 0));
    if (!sg.includes(1) || !sg.includes(-1)) { out.push(t); continue; }
    const z = sg.indexOf(0);
    if (z >= 0) {
      const a = t[(z + 1) % 3], b = t[(z + 2) % 3], m = lerp(a, b, s[(z + 1) % 3] / (s[(z + 1) % 3] - s[(z + 2) % 3]));
      out.push([t[z], a, m], [t[z], m, b]);
      continue;
    }
    const i = [0, 1, 2].find((k) => sg[k] !== sg[(k + 1) % 3] && sg[k] !== sg[(k + 2) % 3]);
    const a = t[i], b = t[(i + 1) % 3], d = t[(i + 2) % 3], sa = s[i];
    const ab = lerp(a, b, sa / (sa - s[(i + 1) % 3])), ad = lerp(a, d, sa / (sa - s[(i + 2) % 3]));
    out.push([a, ab, ad], [ab, b, d], [ab, d, ad]);
  }
  return out;
}

function mapSeat(kit, seat, custom, colorOf = null) {
  const S = SEAT.meters, top = (z) => 0.4503 + 0.0529 * z, out = new kit.Mesh(), made = new Map(), P = seat.p, N = seat.n, I = seat.idx;
  const uvOf = (pos, cls) => {
    const [x, y, z] = pos, d = Math.max(0, top(z) - y);
    if (custom) return custom(x, y, z, cls);
    if (cls === 'face') return [(x + SEAT.offset[0]) / S, (z + SEAT.offset[1] + Math.min(d, 0.03) * (ramp(0.17, 0.235, z) - ramp(-0.13, -0.19, z))) / S];
    const e = SEAT.ends[cls === 'left' ? 0 : 1][0];
    return [(z + SEAT.offset[1]) / S, Math.min(e + 0.054, e + d) / S];
  };
  const V = (v) => ({ p: [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], n: [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]] });
  let tris = [];
  for (let t = 0; t < I.length; t += 3) tris.push([V(I[t]), V(I[t + 1]), V(I[t + 2])]);
  if (custom) for (const c of [-0.055, 0.105]) tris = splitZ(tris, c);
  for (const t of tris) {
    const [pa, pb, pc] = t.map((v) => v.p), e1 = pb.map((x, k) => x - pa[k]), e2 = pc.map((x, k) => x - pa[k]);
    const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(...f) || 1, n = f.map((x) => x / l);
    const cls = Math.abs(n[0]) > 0.72 ? (n[0] < 0 ? 'left' : 'right') : 'face', zc = (pa[2] + pb[2] + pc[2]) / 3, board = zc < -0.055 ? 0 : zc < 0.105 ? 1 : 2;
    const ids = t.map((v) => {
      const key = [...v.p.map((x) => Math.round(x * 1e5)), ...v.n.map((x) => Math.round(x * 1e3))].join(',') + cls + board;
      if (!made.has(key)) made.set(key, out.addVertex(v.p, v.n, uvOf(custom ? [...v.p.slice(0, 2), board === 0 ? Math.min(v.p[2], -0.0551) : board === 1 ? Math.min(Math.max(v.p[2], -0.0549), 0.1049) : Math.max(v.p[2], 0.1051)] : v.p, cls), colorOf ? colorOf(board) : undefined));
      return made.get(key);
    });
    out.addTri(ids[0], ids[1], ids[2]);
  }
  return out.named('seat');
}

const zones = `
  let q = in.lpos;
  let ax = abs(q.x);
  let hands = lstep(0.915, 0.95, q.y) * exp(-pow(q.x / 0.12, 2.0)) * lstep(0.84, 0.86, q.y) + lstep(0.935, 0.975, q.y) * lstep(0.15, 0.18, ax) * 0.9;
  let seatC = exp(-(pow(q.x / 0.13, 2.0) + pow((q.z + 0.01) / 0.13, 2.0))) * lstep(0.43, 0.44, q.y);
  let thighs = lstep(0.2, 0.25, q.z) * exp(-pow(q.x / 0.16, 2.0)) * lstep(0.43, 0.445, q.y) * 0.8;
  let heel = exp(-pow((q.x - 0.03) / 0.085, 2.0)) * (1.0 - lstep(0.008, 0.016, abs(q.z - 0.02))) * lstep(0.156, 0.166, q.y) * (1.0 - lstep(0.175, 0.18, q.y));
  let kick = lstep(0.228, 0.238, q.z) * (1.0 - lstep(0.03, 0.15, q.y)) * lstep(0.18, 0.2, ax) * lstep(0.45, 0.7, lfbm(vec3f(q.x * 40.0, q.y * 25.0, q.z * 40.0), 3, 9u));
  let sideS = lstep(0.17, 0.19, ax) * (1.0 - lstep(0.23, 0.26, ax)) * lstep(0.0, 0.16, q.z) * lstep(0.168, 0.1695, q.y) * (1.0 - lstep(0.176, 0.178, q.y));
  let feet = max(max(heel, kick), sideS * 0.7);
  let floorG = 1.0 - lstep(0.004, 0.03, q.y);
  let brk = lfbm(q * 70.0, 3, 5u);
`;

const scratchWGSL = `
  var scr = 0.0;
  let cs = 0.035; let cc = floor(q.xz / cs);
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let c = cc + vec2f(f32(i), f32(j));
    for (var k = 0u; k < 3u; k++) {
      let r0 = lnoise(vec3f(c * 13.7, f32(k) * 7.3) + 0.5, 21u + k);
      if (r0 > 0.62) { continue; }
      let r1 = fract(r0 * 97.3); let r2 = fract(r0 * 317.9); let r3 = fract(r0 * 53.1 + 0.37);
      let a0 = (c + vec2f(r1, r2)) * cs; let an = r3 * 6.2832; let len = mix(0.008, 0.05, r2 * r2);
      let d = vec2f(cos(an), sin(an)); let pq = q.xz - a0; let t = clamp(dot(pq, d), 0.0, len);
      let dist = length(pq - d * t);
      scr = max(scr, exp(-pow(dist / mix(0.00012, 0.0003, r1), 2.0)) * mix(0.35, 1.0, r3) * (1.0 - lstep(0.7, 1.0, t / len)));
    }
  } }
`;

function layers({ bevel, grimeMap, feet = true, seat = true, pegs = false }) {
  const bev = bevel ? `let bv = select(0.0, 1.0, in.uv.y > ${bevel[0]} && in.uv.y < ${bevel[1]} && in.uv.x < 7.5);` : 'let bv = 0.0;';
  const raw = `${zones} ${bev} let raw = clamp(max(feet * lstep(0.3, 0.55, brk + 0.12), bv * 0.5 * lstep(0.4, 0.62, brk)) + floorG * bv * 0.3, 0.0, 1.0);`;
  return [
    { name: 'patina', color: PATINA, roughness: 0.9, mask: { wgsl: `${raw} m = 1.0 - max(raw, seatC * 0.45 * (0.6 + 0.4 * brk));` } },
    pegs && { name: 'walnut', color: WALNUT_TINT, roughness: 0.95, mask: { wgsl: 'm = select(0.0, 1.0, in.uv.x > 7.5);' } },
    { name: 'polish', color: '#ddd5ca', roughness: 0.84, normalScale: 0.8, mask: { wgsl: `${zones} ${bev} m = clamp(max(max(hands, seatC), thighs) * (0.75 + 0.25 * brk) + bv * 0.3, 0.0, 1.0);` } },
    { name: 'grime', color: '#8c8078', roughness: 1.45, normalScale: 0.7,
      mask: { map: grimeMap, channel: 'r', mapUv: 'uv2', wgsl: `${zones} m = clamp(lstep(0.97, 0.7, m) * (0.4 + 0.6 * brk) + floorG * 0.6, 0.0, 1.0);` } },
    feet && { name: 'scuffs', color: '#7a7470', roughness: 1.1,
      mask: { wgsl: `${zones} let st = lfbm(vec3f(q.x * 14.0, q.y * 420.0, q.z * 160.0), 2, 11u); let cl = lfbm(q * 55.0, 2, 13u); m = clamp(feet * lstep(0.6, 0.68, st) * lstep(0.52, 0.66, cl) * 0.65, 0.0, 1.0);` } },
    seat && { name: 'scratches', color: '#c9beb2', roughness: 1.35, normalScale: 0.6,
      mask: { wgsl: `${zones} ${scratchWGSL} m = clamp(scr * lstep(0.425, 0.44, q.y) * (1.0 - lstep(0.47, 0.5, q.y)) * (0.35 + 0.65 * seatC + 0.4 * thighs), 0.0, 1.0);` } },
  ].filter(Boolean);
}

function trimSeatUv(rng) {
  const M = SHEET.meters, flat = SHEET.strips.find((s) => s.name === 'flat'), end = SHEET.strips.find((s) => s.name === 'end');
  const k = (flat.v1 - flat.v0) / flat.meters, top = (z) => 0.4503 + 0.0529 * z, edges = [-0.205, -0.055, 0.105, 0.255];
  const boards = [0, 1, 2].map((b) => ({ z0: edges[b], z1: edges[b + 1], mirror: b === 1, du: rng.range(0, 0.02), dv: rng.range(0, flat.meters - 0.165) }));
  const pick = (zz) => boards[zz < edges[1] ? 0 : zz < edges[2] ? 1 : 2];
  return (x, y, z, cls) => {
    const d = Math.max(0, top(z) - y);
    if (cls === 'face') {
      const zz = z + Math.min(d, 0.03) * (ramp(0.17, 0.235, z) - ramp(-0.13, -0.19, z)), b = pick(zz);
      const u = (b.mirror ? 0.255 - x : x + 0.255) / M + b.du, w = (zz - b.z0 + 0.0025) + b.dv;
      return [u, flat.v0 + w * k];
    }
    const kk = (end.v1 - end.v0) / end.meters, side = cls === 'left' ? 0 : 0.5;
    return [(z + 0.26) / M + side, end.v0 + (Math.min(d, 0.05) + 0.02) * kk];
  };
}

async function buildTrim({ seed = 7, mode = "game", tangents = false, sheet = 1024, bakeSize = 256, aoSamples = 32 } = {}, kit) {
  const rng = kit.noise.rng(seed), res = await chair({ parts: true }, kit), pieces = res.parts.map((p) => p.mesh), hero = mode === 'hero';
  const frame = [], pegs = [];
  let seatPiece = null;
  for (const p of pieces) {
    if (p.name === 'seat') seatPiece = p;
    else if (p.name === 'peg') pegs.push(await mapPeg(kit, p, rng));
    else frame.push(await mapFrame(kit, p, rng));
  }
  const seat = hero ? mapSeat(kit, seatPiece) : mapSeat(kit, seatPiece, trimSeatUv(rng));
  const high = kit.Mesh.merge(...pieces.map((p) => p.clone()));
  const oak = (extra = {}) => kit.tex('oakTrim', extra, { module: TEX });
  if (!hero) {
    for (const m of pegs) for (let v = 0; v < m.uv.length; v += 2) m.uv[v] += 8;
    const low = await kit.unwrap(kit.Mesh.merge(...frame, seat, ...pegs), { layout: 'atlas', target: 'uv2', resolution: bakeSize });
    const baked = await kit.bake(low, high, { size: bakeSize, aoSamples });
    if (tangents) low.computeTangents();
    return {
      parts: [{ name: 'chair', mesh: low.named('chair'), material: { name: 'oak chair', texture: oak(), scale: 1, textureSize: sheet,
        detail: { texture: kit.tex('fibre', {}, { module: TEX }), scale: 0.035, albedo: 0.35, normal: 0.5, roughness: 0.35, distance: [0.8, 3] },
        bake: { occlusion: baked.occlusion, uv: 'uv2', ao: 1 }, layers: layers({ bevel: band('bevel'), grimeMap: baked.occlusion, pegs: true }) } }],
      collider: res.collider,
    };
  }
  const frameMesh = kit.Mesh.merge(...frame), pegMesh = kit.Mesh.merge(...pegs);
  const frameLow = await kit.unwrap(frameMesh, { layout: 'atlas', target: 'uv2', resolution: bakeSize * 4 });
  const seatLow = await kit.unwrap(seat, { layout: 'atlas', target: 'uv2', resolution: bakeSize * 2 });
  const [bf, bs] = await Promise.all([kit.bake(frameLow, high, { size: bakeSize * 4, aoSamples }), kit.bake(seatLow, high, { size: bakeSize * 2, aoSamples })]);
  for (const m of [frameLow, seatLow, pegMesh]) m.computeTangents();
  const fibre = kit.tex('fibre', { along: 6, across: 140 }, { module: TEX });
  const detail = (scale) => ({ texture: fibre, scale, albedo: 0.35, normal: 0.7, roughness: 0.35, distance: [1, 4] });
  return {
    parts: [
      { name: 'frame', mesh: frameLow.named('frame'), material: { name: 'oak frame', texture: oak(), scale: 1, textureSize: 2048, detail: detail(0.045),
        bake: { occlusion: bf.occlusion, uv: 'uv2', ao: 1 }, layers: layers({ bevel: band('bevel'), grimeMap: bf.occlusion, seat: false }) } },
      { name: 'seat', mesh: seatLow.named('seat'), material: { name: 'oak seat', texture: kit.tex('oakSeat', {}, { module: TEX }), scale: 1, textureSize: 2048, detail: detail(0.03),
        bake: { occlusion: bs.occlusion, uv: 'uv2', ao: 1 }, layers: layers({ bevel: null, grimeMap: bs.occlusion, feet: false }) } },
      { name: 'pegs', mesh: pegMesh, material: { name: 'walnut pegs', texture: oak(WALNUT), scale: 1, textureSize: 512 } },
    ],
    collider: res.collider,
  };
}

const sub3 = (a, b) => a.map((x, k) => x - b[k]), dot3 = dot, len3 = (a) => Math.hypot(...a);
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const axisIndex = (A) => (Math.abs(A[0]) > 0.5 ? 0 : Math.abs(A[1]) > 0.5 ? 1 : 2);

function pithFor(center, A, radial, dist) {
  const { B, C } = SOLID.frame(A);
  let d = radial.slice(), phi = Math.atan2(dot3(d, C), dot3(d, B));
  if (Math.abs(phi) > 1.6) { d = d.map((x) => -x); }
  return center.map((x, k) => x - d[k] * dist);
}

function grainData(piece, rng, walnut = false) {
  const b = piece.bounds(), c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
  const rule = FRAME.find(([re]) => re.test(piece.name));
  let A, radial, dist;
  if (piece.name === 'peg') {
    A = Math.abs(c[2]) > 0.15 && Math.abs(c[0]) < 0.215 ? Z : X;
    const { B, C } = SOLID.frame(A), a = rng.range(-1.2, 1.2);
    radial = B.map((x, k) => x * Math.cos(a) + C[k] * Math.sin(a)); dist = rng.range(0.04, 0.09);
  } else {
    A = rule ? rule[1] : Y;
    const qn = rule ? rule[2] : null;
    radial = qn ? cross3(A, qn) : (axisIndex(A) === 1 ? X : Y);
    const tilt = rng.range(-0.25, 0.25), { B, C } = SOLID.frame(A), side = cross3(A, radial);
    radial = radial.map((x, k) => x * Math.cos(tilt) + side[k] * Math.sin(tilt));
    dist = qn ? rng.range(0.12, 0.22) : rng.range(0.07, 0.16);
    void B; void C;
  }
  const n = len3(radial); radial = radial.map((x) => x / n);
  return SOLID.color(pithFor(c, A, radial, dist), axisIndex(A), walnut);
}

const BOARDS = [{ z: -0.13, D: 0.11, dz: 0.004 }, { z: 0.025, D: 0.075, dz: -0.012 }, { z: 0.18, D: 0.095, dz: 0.009 }];
const seatColor = (k) => SOLID.color([0.01 * (k - 1), 0.4503 - BOARDS[k].D, BOARDS[k].z + BOARDS[k].dz], 0, false);

async function buildSolid({ seed = 7, mode = 'game', size, bakeSize, aoSamples = 32, compress, normalMap = 1024 } = {}, kit) {
  const hero = mode === 'hero', rng = kit.noise.rng(seed), carry = !hero && normalMap > 0;
  const res = await chair({ parts: true, ...(carry ? { seatNormals: false } : {}) }, kit), pieces = res.parts.map((p) => p.mesh);
  const frame = [], pegs = [];
  let seatPiece = null;
  for (const p of pieces) {
    if (p.name === 'seat') { seatPiece = p; continue; }
    const m = p.name === 'peg' ? await mapPeg(kit, p, rng) : await mapFrame(kit, p, rng), c = grainData(p, rng, p.name === 'peg');
    m.colorize(() => c);
    (p.name === 'peg' ? pegs : frame).push(m);
  }
  const seat = mapSeat(kit, seatPiece, trimSeatUv(rng), seatColor);
  const high = kit.Mesh.merge(...pieces.map((p) => p.clone()));
  const TEXS = kit.tex('oakSolid', {}, { module: TEX, solid: 'uv2' });
  const fibre = (scale) => ({ texture: kit.tex('fibre', { along: 6, across: 140 }, { module: TEX }), size: 512, antiTiling: { rotation: 0 }, scale, albedo: 0.3, normal: 0.6, roughness: 0.3, distance: [0.8, 3] });
  const material = (name, textureSize, baked, opts) => ({ name, mapping: 'uv2', vertexColor: 'data', scale: 1, textureSize, texture: TEXS, detail: fibre(0.035),
    bake: { occlusion: baked.occlusion, uv: 'uv2', ao: 1 }, layers: layers({ bevel: band('bevel'), grimeMap: baked.occlusion, ...opts }) });
  if (!hero) {
    const S = size || 2048, low = await kit.unwrap(kit.Mesh.merge(...frame, seat, ...pegs), { layout: 'atlas', target: 'uv2', resolution: S });
    const dense = carry ? kit.Mesh.merge(...(await chair({ parts: true, seatNormals: 1 }, kit)).parts.map((p) => p.mesh)) : high;
    const baked = await kit.bake(low, dense, { size: bakeSize || 256, aoSamples });
    const m = material('oak chair, solid', S, baked, {});
    if (carry) m.bake = { ...m.bake, normal: (await kit.bake(low, dense, { size: normalMap, ao: false, space: 'object' })).normal, space: 'object' };
    return { compress: compress ?? true, parts: [{ name: 'chair', mesh: low.named('chair'), material: m }], collider: res.collider };
  }
  const S = size || 2048, B = bakeSize || 1024;
  const frameLow = await kit.unwrap(kit.Mesh.merge(...frame, ...pegs), { layout: 'atlas', target: 'uv2', resolution: S });
  const seatLow = await kit.unwrap(seat, { layout: 'atlas', target: 'uv2', resolution: S });
  const [bf, bs] = await Promise.all([kit.bake(frameLow, high, { size: B, aoSamples }), kit.bake(seatLow, high, { size: B / 2, aoSamples })]);
  return { ...(compress !== undefined ? { compress } : {}), parts: [
    { name: 'frame', mesh: frameLow.named('frame'), material: material('oak frame, solid', S, bf, { seat: false }) },
    { name: 'seat', mesh: seatLow.named('seat'), material: material('oak seat, solid', S, bs, { feet: false, bevel: null }) },
  ], collider: res.collider };
}

export async function build(params = {}, kit) {
  const mode = params.mode || 'game';
  if (mode === 'trim' || mode === 'trim-hero') return buildTrim({ ...params, mode: mode === 'trim' ? 'game' : 'hero' }, kit);
  return buildSolid({ ...params, mode }, kit);
}
