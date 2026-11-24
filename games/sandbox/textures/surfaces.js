// Sandbox texture recipes: the engine's test surfaces. Written here (not in the engine) like any game's recipes.
// GPU recipes (docs/assets.md, Procedural textures): WGSL run on the GPU at load, a few milliseconds each. Their JS
// originals are in surfaces-cpu.js (same names and params; the materials playtest checks both give the same texture).
// Used with kit.tex('planks', params, { module: TEX }) where TEX is this file's URL.

/** Grass-covered ground seen from above. */
export const grass = {
  params: { color: '#4f6b2a', dry: '#8a8a46', dark: '#2c3d17', dryAmount: 0.35 },
  normalStrength: 1.5,
  wgsl: /* wgsl */ `
    let big = fbm(uv, vec2f(3.0), 4, 0.5, 0) * 0.5 + 0.5;
    let blades = fbm(uv, vec2f(48.0, 12.0), 3, 0.5, 3) * 0.5 + 0.5;
    let fine = noise(uv, vec2f(96.0), 5) * 0.5 + 0.5;
    var col = mix(p.color, p.dry, sstep(1.0 - p.dryAmount, 1.0, big + fine * 0.2));
    col = mix(col, p.dark, (1.0 - blades) * 0.55);
    out.color = col * (0.85 + fine * 0.3);
    out.height = blades * 0.6 + fine * 0.4;
    out.rough = 0.92 - blades * 0.1;`,
};

/** Weathered rock with cracks, strata and lichen. */
export const rock = {
  params: { color: '#77736b', dark: '#4a4741', lichen: '#8b8a52', lichenAmount: 0.25, cracks: 0.5 },
  ao: 1.2, normalStrength: 3,
  wgsl: /* wgsl */ `
    let w = warp(uv, vec2f(3.0), 0.12, 0);
    let r = ridged(w, vec2f(3.0), 6, 0.55, 0);
    let n = fbm(w, vec2f(6.0), 5, 0.5, 4) * 0.5 + 0.5;
    let cr = worley(w, vec2f(3.0), 9, 1.0);
    let crackMask = sstep(0.45, 0.7, fbm(uv, vec2f(2.0), 3, 0.5, 13) * 0.5 + 0.5);
    let crack = sstep(0.035, 0.0, cr.y - cr.x) * crackMask * p.cracks;
    let strata = sin((w.y + fbm(uv, vec2f(2.0), 3, 0.5, 2) * 0.35) * TAU * 5.0) * 0.5 + 0.5;
    let lic = sstep(1.0 - p.lichenAmount, 1.05 - p.lichenAmount * 0.6, fbm(uv, vec2f(5.0), 5, 0.5, 7) * 0.5 + 0.5);
    var col = mix(p.dark, p.color, r * 0.55 + n * 0.3 + strata * 0.15);
    col = mix(col, p.lichen, lic * 0.75) * (1.0 - crack * 0.7);
    out.color = col;
    out.height = r * 0.55 + n * 0.3 + strata * 0.1 - crack * 0.5;
    out.rough = 0.82 + n * 0.1 - lic * 0.05;`,
};

/** Tree bark: vertical ridges and plates, a little moss. */
export const bark = {
  params: { color: '#5a4636', light: '#8a7663', ridges: 7 },
  ao: 1.5, normalStrength: 4,
  wgsl: /* wgsl */ `
    let w = warp(uv, vec2f(2.0, 1.0), 0.04, 0);
    let r = ridged(w, vec2f(p.ridges, 2.0), 5, 0.5, 0);
    let plates = worley(w, vec2f(p.ridges, 3.0), 3, 1.0);
    let h = r * 0.6 + sstep(0.0, 0.5, plates.y - plates.x) * 0.4;
    let moss = sstep(0.65, 0.85, fbm(uv, vec2f(3.0), 3, 0.5, 9) * 0.5 + 0.5);
    var col = mix(p.color * 0.55, p.light, h);
    col = mix(col, hex(0x4d5a2au), moss * 0.5);
    out.color = col; out.height = h; out.rough = 0.95;`,
};

/** Wooden planks along v: grain, knots, gaps and weathering. */
export const planks = {
  params: { color: '#8a6440', variation: 0.25, plankCount: 4, weathered: 0.3, gap: 0.012 },
  normalStrength: 2.5,
  wgsl: /* wgsl */ `
    let pp = uv.x * p.plankCount; let id = floor(pp); let x = fract(pp);
    let seedOff = (id * 7.31) % 1.0;
    let vv = fract(uv.y + seedOff * 3.0);
    let grain = fbm(uv, vec2f(p.plankCount * 6.0, 2.0), 4, 0.5, i32(id)) * 0.5 + 0.5;
    let rings = sin((x * 6.0 + grain * 4.0 + noise(uv, vec2f(p.plankCount, 1.0), i32(id) + 40) * 3.0) * TAU) * 0.5 + 0.5;
    let g = p.gap * p.plankCount * 2.0;
    let edge = sstep(0.0, g, x) * sstep(1.0, 1.0 - g, x) * sstep(0.0, 0.01, vv) * sstep(1.0, 0.99, vv);
    let tone = 1.0 + (seedOff - 0.5) * p.variation * 2.0;
    var col = p.color * tone * (0.8 + rings * 0.15 + grain * 0.15);
    let w = sstep(0.4, 0.9, fbm(uv, vec2f(5.0), 3, 0.5, 21) * 0.5 + 0.5) * p.weathered;
    col = mix(col, hex(0x8e8a80u) * (0.7 + grain * 0.4), w);
    out.color = col * (0.35 + 0.65 * edge);
    out.height = edge * (0.7 + grain * 0.3);
    out.rough = 0.75 + w * 0.15;
    out.ao = 0.4 + 0.6 * edge;`,
};

/** Plaster or painted surface with grime. */
export const plaster = {
  params: { color: '#d8cdb8', grime: '#7d7563', grimeAmount: 0.3 },
  wgsl: /* wgsl */ `
    let n = fbm(uv, vec2f(8.0), 5, 0.5, 0) * 0.5 + 0.5;
    let gr = sstep(1.0 - p.grimeAmount, 1.0, fbm(uv, vec2f(3.0), 4, 0.5, 5) * 0.5 + 0.5 + (1.0 - uv.y) * 0.15);
    out.color = mix(p.color * (0.92 + n * 0.1), p.grime, gr * 0.6);
    out.height = n * 0.3; out.rough = 0.9;`,
};

/** Metal, optionally rusty. */
export const metal = {
  params: { color: '#a3a7ab', rust: '#7a4a2a', rustAmount: 0.2, brushed: true },
  normalStrength: 1.5,
  wgsl: /* wgsl */ `
    let b = select(0.5, fbm(uv, vec2f(2.0, 96.0), 3, 0.5, 0) * 0.5 + 0.5, p.brushed > 0.5);
    let ru = sstep(1.0 - p.rustAmount, 1.02 - p.rustAmount * 0.7, fbm(uv, vec2f(5.0), 5, 0.5, 4) * 0.5 + 0.5);
    out.color = mix(p.color * (0.9 + b * 0.1), p.rust, ru);
    out.metal = 1.0 - ru; out.rough = 0.3 + b * 0.15 + ru * 0.5; out.height = ru * 0.4 + b * 0.05;`,
};

/** Cluster of broad leaves on a transparent card (use alphaTest on the material). Leaves placed by the seeded sequence. */
export const leaves = {
  params: { color: '#4a6b2a', light: '#8aa040', count: 22, leafLength: 0.28, leafWidth: 0.38, autumn: 0 },
  normalStrength: 1.5,
  wgsl: /* wgsl */ `
    var st = rngStart();
    var found = false; var bh = 0.0; var bl = 0.0; var bx = 0.0; var btone = 0.0; var bau = false;
    for (var i = 0; i < i32(p.count); i++) {
      // every leaf draws its six numbers in the same order as the JS recipe, so both place the same leaves
      let a = rand(&st) * TAU; let d = sqrt(rand(&st)) * 0.33;
      let fx = 0.5 + cos(a) * d; let fy = 0.5 + sin(a) * d;
      let ang = a + (-0.6 + 1.2 * rand(&st)); let len = p.leafLength * (0.75 + 0.45 * rand(&st));
      let tone = rand(&st); let au = rand(&st) < p.autumn;
      let dx = uv.x - fx; let dy = uv.y - fy; let ca = cos(ang); let sa = sin(ang);
      let lx = (dx * ca + dy * sa) / len + 0.5; let ly = (-dx * sa + dy * ca) / len;
      if (lx < 0.0 || lx > 1.0) { continue; }
      let half = p.leafWidth * 0.5 * pow(sin(PI * pow(lx, 0.8)), 0.9);
      if (abs(ly) > half) { continue; }
      let h = (1.0 - abs(ly) / half) * 0.6 + 0.4 - select(0.0, 0.25, abs(ly) < 0.012);
      if (h > bh || !found) { found = true; bh = h; bl = ly; bx = lx; btone = tone; bau = au; }
    }
    if (!found) { out.alpha = 0.0; out.color = p.color; out.height = 0.0; }
    else {
      var col = mix(p.color, p.light, btone * 0.7 + bx * 0.3);
      if (bau) { col = mix(col, hex(0xb5652au), 0.7); }
      out.alpha = 1.0; out.color = col * select(1.0, 1.15, abs(bl) < 0.01); out.height = bh; out.rough = 0.6;
    }`,
};

/** End grain of a sawn log: growth rings around the tile's corners (a cut face up to half a tile wide shows one center). */
export const endGrain = {
  params: { color: '#c9a675', dark: '#8a6440', rings: 14, cracks: 0.6 },
  ao: 1, normalStrength: 2,
  wgsl: /* wgsl */ `
    let du = min(uv.x, 1.0 - uv.x); let dv = min(uv.y, 1.0 - uv.y); let r = length(vec2f(du, dv));
    let wob = fbm(uv, vec2f(4.0), 3, 0.5, 5) * 0.025;
    let ring = fract((r + wob) * p.rings * 2.0); let late = sstep(0.65, 0.95, ring);
    let fine = noise(uv, vec2f(64.0), 8) * 0.5 + 0.5;
    let ang = atan2(dv, du);
    let crack = sstep(0.985, 1.0, abs(sin(ang * 3.0 + wob * 40.0))) * sstep(0.06, 0.35, r) * p.cracks;
    out.color = mix(p.color, p.dark, late * 0.6 + fine * 0.1) * (1.0 - crack * 0.6);
    out.height = 0.5 - late * 0.2 - crack * 0.6 + fine * 0.05; out.rough = 0.8;`,
};

// ---- layered surfaces (material-test.js) ----

/** Moss cushions: rounded clumps with fine fibres. */
export const moss = {
  params: { color: '#4a6a28', light: '#86a040', dark: '#24331a' },
  ao: 1, normalStrength: 2.5,
  wgsl: /* wgsl */ `
    let w = warp(uv, vec2f(4.0), 0.06, 1);
    let clumps = worley(w, vec2f(14.0), 2, 1.0);
    let bump = 1.0 - sstep(0.0, 0.75, clumps.x);
    let fibres = fbm(uv, vec2f(96.0), 3, 0.6, 5) * 0.5 + 0.5;
    let tone = fbm(uv, vec2f(5.0), 4, 0.5, 7) * 0.5 + 0.5;
    var col = mix(p.dark, p.color, bump * 0.7 + fibres * 0.3);
    col = mix(col, p.light, sstep(0.55, 0.85, tone) * bump * 0.6);
    out.color = col; out.height = bump * 0.7 + fibres * 0.3; out.rough = 0.95;`,
};

/** Wind-packed snow: soft drifts, fine grain. */
export const snow = {
  params: { color: '#f2f5fa', shadow: '#b9c6da' },
  normalStrength: 1.2,
  wgsl: /* wgsl */ `
    let drift = fbm(warp(uv, vec2f(3.0), 0.08, 2), vec2f(4.0), 5, 0.5, 3) * 0.5 + 0.5;
    let grain = noise(uv, vec2f(128.0), 9) * 0.5 + 0.5;
    out.color = mix(p.shadow, p.color, 0.55 + drift * 0.45);
    out.height = drift * 0.8 + grain * 0.2; out.rough = 0.5 + grain * 0.3;`,
};

/** Drying mud: cracks, small pebbles, damp patches. */
export const mud = {
  params: { color: '#5a4632', wet: '#2e241a' },
  normalStrength: 2,
  wgsl: /* wgsl */ `
    let n = fbm(uv, vec2f(6.0), 5, 0.5, 0) * 0.5 + 0.5;
    let cells = worley(warp(uv, vec2f(5.0), 0.03, 2), vec2f(7.0), 4, 1.0); let crack = sstep(0.025, 0.0, cells.y - cells.x) * sstep(0.5, 0.65, n);
    let pc = worley(warp(uv, vec2f(9.0), 0.02, 3), vec2f(26.0), 6, 1.0);
    let r = 0.06 + 0.16 * fract(pc.z * 7.3);                       // pebble size per cell, and only some cells have one
    let pebble = sstep(r, r * 0.55, pc.x) * step(0.55, fract(pc.z * 13.1));
    let damp = sstep(0.4, 0.7, n);
    out.color = mix(mix(p.color, p.wet, damp * 0.7) * (1.0 - crack * 0.45), p.color * (0.9 + fract(pc.z * 3.7) * 0.5), pebble * 0.8);
    out.height = n * 0.45 + pebble * sqrt(max(0.0, 1.0 - pc.x / max(r, 1e-3))) * 0.35 - crack * 0.25; out.rough = mix(0.88 - damp * 0.4, 0.7, pebble);`,
};

/** Cobblestones in mortar: rounded stones of varied tone (count stones across a tile). */
export const cobbles = {
  params: { color: '#7d776c', mortar: '#4a453e', count: 6 },
  ao: 1.5, normalStrength: 3,
  wgsl: /* wgsl */ `
    let w = warp(uv, vec2f(4.0), 0.02, 3);
    let c = worley(w, vec2f(p.count), 1, 0.85);
    let edge = c.y - c.x;
    let stone = sstep(0.02, 0.12, edge);
    let dome = sqrt(clamp(edge * 3.0, 0.0, 1.0));
    let n = fbm(uv, vec2f(24.0), 4, 0.5, 5) * 0.5 + 0.5;
    out.color = mix(p.mortar * (0.8 + n * 0.3), p.color * (0.7 + c.z * 0.6) * (0.85 + n * 0.3), stone);
    out.height = stone * (0.5 + dome * 0.45) + n * 0.05; out.rough = mix(0.95, 0.65 + n * 0.2, stone);`,
};

/** Rippled sand. */
export const sand = {
  params: { color: '#cbb48c', dark: '#9c8462' },
  normalStrength: 1.5,
  wgsl: /* wgsl */ `
    let ripple = sin((uv.y * 18.0 + fbm(uv, vec2f(3.0), 3, 0.5, 1) * 2.5) * TAU) * 0.5 + 0.5;
    let grain = noise(uv, vec2f(160.0), 4) * 0.5 + 0.5;
    out.color = mix(p.dark, p.color, 0.55 + ripple * 0.25 + grain * 0.2);
    out.height = ripple * 0.5 + grain * 0.3; out.rough = 0.92;`,
};

/** A mask, not a surface: a winding path along v through u = 0, in the height channel (use with map: 'orm', channel 'a'). */
export const pathMask = {
  params: { width: 0.07, soft: 0.04 },
  wgsl: /* wgsl */ `
    let cx = 0.2 * sin(uv.y * TAU) + 0.05 * sin(uv.y * TAU * 3.0 + 1.0) + fbm(uv, vec2f(4.0), 3, 0.5, 2) * 0.04;
    out.height = sstep(p.width + p.soft, p.width, abs(fract(uv.x - cx + 0.5) - 0.5)); // centred on u = 0: wraps around
    out.color = vec3f(out.height);`,
};

/** Fine grit for detail maps: millimetre grains and pits around mid gray (a detail texture modulates the surface it sits on). */
export const grit = {
  params: { grains: 90 },
  normalStrength: 2.5, ao: 1,
  wgsl: /* wgsl */ `
    let c = worley(uv, vec2f(p.grains), 7, 0.9);
    let g = sstep(0.32, 0.0, c.x);
    let n = noise(uv, vec2f(p.grains * 2.0), 8) * 0.5 + 0.5;
    out.color = vec3f(0.42 + (c.z - 0.5) * 0.4 * g + (n - 0.5) * 0.25);
    out.height = g * (0.5 + c.z * 0.5) * 0.8 + n * 0.2; out.rough = 0.75 + (n - 0.5) * 0.3 - g * 0.15;`,
};
