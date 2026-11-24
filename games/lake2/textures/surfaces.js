// Lake2 surfaces: every texture recipe of the game, as GPU recipes (WGSL run once per pixel at load, docs/assets.md).
// Used with tex(kit, 'planks', params, seed) from ./tex.js. Frequencies are integers so every recipe tiles.

/** Meadow ground seen from above: blades, dry patches, dark roots. */
export const grass = {
  params: { color: '#4d6a2a', dry: '#8a8546', dark: '#26361a', dryAmount: 0.35 },
  normalStrength: 1.0,
  wgsl: /* wgsl */ `
    let big = fbm(uv, vec2f(3.0), 4, 0.5, 0) * 0.5 + 0.5;
    let clump = worley(warp(uv, vec2f(4.0), 0.08, 1), vec2f(24.0), 2, 1.0);
    let tuft = sstep(0.95, 0.15, clump.x);
    let streak = fbm(uv, vec2f(96.0, 32.0), 2, 0.5, 3) * 0.5 + 0.5;
    let fine = noise(uv, vec2f(128.0), 5) * 0.5 + 0.5;
    var col = mix(p.color, p.dry, sstep(1.0 - p.dryAmount, 1.0, big + fine * 0.2 + (clump.z - 0.5) * 0.25));
    col = mix(col, p.dark, (1.0 - tuft) * 0.4 + (1.0 - streak) * 0.18);
    out.color = col * (0.88 + fine * 0.24);
    out.height = tuft * 0.5 + streak * 0.3 + fine * 0.2;
    out.rough = 0.93 - tuft * 0.08;`,
};

/** Forest floor: dark soil, fallen needles and twigs, a few pebbles. */
export const forestFloor = {
  params: { color: '#54463a', needle: '#6e5c44', pebble: '#7e786e' },
  ao: 1, normalStrength: 2,
  wgsl: /* wgsl */ `
    let n = fbm(uv, vec2f(6.0), 5, 0.5, 0) * 0.5 + 0.5;
    var nd = 0.0;
    for (var k = 0; k < 3; k++) {                                     // three layers of short straight needles
      let c = worley(uv + vec2f(f32(k) * 0.37, f32(k) * 0.71), vec2f(40.0), 10 + k, 1.0);
      let a = c.z * TAU; let d = uv * 40.0;
      let line = abs(fract(dot(d, vec2f(cos(a), sin(a))) * 1.0) - 0.5);
      nd = max(nd, sstep(0.08, 0.02, line) * sstep(0.45, 0.2, c.x));
    }
    let w = worley(uv, vec2f(22.0), 4, 1.0);
    let stone = sstep(0.3, 0.2, w.x) * step(0.82, w.z);
    var col = mix(p.color * (0.7 + n * 0.5), p.needle * (0.8 + n * 0.4), nd * 0.8);
    col = mix(col, p.pebble * (0.75 + w.z * 0.4), stone);
    out.color = col;
    out.height = n * 0.4 + nd * 0.3 + stone * 0.5 * (1.0 - w.x * 2.0);
    out.rough = 0.95 - stone * 0.25;`,
};

/** Weathered granite with cracks, strata and lichen. */
export const rock = {
  params: { color: '#7a766d', dark: '#46433e', lichen: '#8e8c58', lichenAmount: 0.25, cracks: 0.5 },
  ao: 1.2, normalStrength: 3,
  wgsl: /* wgsl */ `
    let w = warp(uv, vec2f(3.0), 0.12, 0);
    let r = ridged(w, vec2f(3.0), 6, 0.55, 0);
    let n = fbm(w, vec2f(6.0), 5, 0.5, 4) * 0.5 + 0.5;
    let cr = worley(w, vec2f(3.0), 9, 1.0);
    let crackMask = sstep(0.45, 0.7, fbm(uv, vec2f(2.0), 3, 0.5, 13) * 0.5 + 0.5);
    let crack = sstep(0.035, 0.0, cr.y - cr.x) * crackMask * p.cracks;
    let strata = sin((w.y + fbm(uv, vec2f(2.0), 3, 0.5, 2) * 0.35) * TAU * 5.0) * 0.5 + 0.5;
    let speck = sstep(0.75, 0.9, noise(uv, vec2f(128.0), 3) * 0.5 + 0.5);
    let lic = sstep(1.0 - p.lichenAmount, 1.05 - p.lichenAmount * 0.6, fbm(uv, vec2f(5.0), 5, 0.5, 7) * 0.5 + 0.5);
    var col = mix(p.dark, p.color, r * 0.55 + n * 0.3 + strata * 0.15) * (1.0 + speck * 0.15);
    col = mix(col, p.lichen, lic * 0.7) * (1.0 - crack * 0.7);
    out.color = col;
    out.height = r * 0.55 + n * 0.3 + strata * 0.1 - crack * 0.5;
    out.rough = 0.8 + n * 0.12 - lic * 0.05;`,
};

/** Shore sand and fine gravel: ripples, grains, a few small stones. */
export const sand = {
  params: { color: '#b9a37e', dark: '#8a7656', stone: '#8a847a' },
  normalStrength: 1.6, ao: 0.6,
  wgsl: /* wgsl */ `
    let ripple = sin((uv.y * 14.0 + fbm(uv, vec2f(3.0), 3, 0.5, 1) * 2.5) * TAU) * 0.5 + 0.5;
    let grain = noise(uv, vec2f(160.0), 4) * 0.5 + 0.5;
    let g = worley(uv, vec2f(30.0), 6, 1.0);
    let pebble = sstep(0.32, 0.22, g.x) * step(0.7, g.z);
    var col = mix(p.dark, p.color, 0.5 + ripple * 0.2 + grain * 0.3);
    col = mix(col, p.stone * (0.7 + g.z * 0.5), pebble);
    out.color = col;
    out.height = ripple * 0.35 + grain * 0.25 + pebble * 0.6 * (1.0 - g.x * 2.0); out.rough = 0.92 - pebble * 0.2;`,
};

/** Tree bark: vertical ridges and plates (broadleaf) or scaly plates (pine, plates > 0.5). */
export const bark = {
  params: { color: '#5a4636', light: '#8a7663', ridges: 7, plates: 0.0, moss: 0.3 },
  ao: 1.5, normalStrength: 4,
  wgsl: /* wgsl */ `
    let w = warp(uv, vec2f(2.0, 1.0), 0.04, 0);
    let r = ridged(w, vec2f(p.ridges, 2.0), 5, 0.5, 0);
    let cells = worley(w, vec2f(p.ridges, 3.0 + p.plates * 3.0), 3, 1.0);
    let plate = sstep(0.0, 0.5, cells.y - cells.x);
    let h = mix(r * 0.6 + plate * 0.4, plate * 0.8 + r * 0.2, p.plates);
    let moss = sstep(1.0 - p.moss, 1.15 - p.moss, fbm(uv, vec2f(3.0), 3, 0.5, 9) * 0.5 + 0.5);
    var col = mix(p.color * 0.5, p.light, h) * (0.9 + cells.z * 0.2 * p.plates);
    col = mix(col, hex(0x4d5a2au), moss * 0.6);
    out.color = col; out.height = h; out.rough = 0.95;`,
};

/** Cluster of broad leaves on a transparent card (alphaTest on the material). */
export const leaves = {
  params: { color: '#46662a', light: '#88a046', count: 22, leafLength: 0.28, leafWidth: 0.38, autumn: 0 },
  normalStrength: 1.5,
  wgsl: /* wgsl */ `
    var st = rngStart();
    var found = false; var bh = 0.0; var bl = 0.0; var bx = 0.0; var btone = 0.0; var bau = false;
    for (var i = 0; i < i32(p.count); i++) {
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

/** Conifer spray on a transparent card: twigs fanning down from the top, needles as slanted stripes. */
export const needles = {
  params: { color: '#2b4527', light: '#5a7438', twigs: 7 },
  normalStrength: 1,
  wgsl: /* wgsl */ `
    var st = rngStart();
    let jit = noise(uv, vec2f(64.0), 5) * 0.35 + noise(uv, vec2f(16.0), 6) * 0.25;
    let rag = noise(uv, vec2f(48.0), 9) * 0.5 + 0.5;
    var best = 0.0; var bd = 0.0; var balong = 0.0; var btone = 0.0;
    for (var i = 0; i < i32(p.twigs); i++) {
      let a = -PI * 0.5 + (f32(i) - (p.twigs - 1.0) * 0.5) * 0.42 + rand(&st) * 0.24 - 0.12;
      let x0 = 0.5 + rand(&st) * 0.08 - 0.04; let y0 = 0.95 - rand(&st) * 0.15;
      let len = (0.55 + rand(&st) * 0.3) * select(1.0, 0.8, (i & 1) == 1);
      let tone = rand(&st);
      let dx = cos(a); let dy = sin(a); let px = uv.x - x0; let py = uv.y - y0;
      let along = (px * dx + py * dy) / len;
      if (along < 0.0 || along > 1.0) { continue; }
      let width = 0.085 * (1.0 - along * 0.75); let d = abs(-px * dy + py * dx);
      if (d > width) { continue; }
      let stripe = fract(along * len * 120.0 + d * 80.0 + jit);
      var a1 = select(0.0, 1.0, stripe < 0.5 && d < width * (0.75 + 0.25 * rag));
      if (d < 0.006) { a1 = 1.0; }
      if (a1 > best) { best = a1; bd = d / width; balong = along; btone = tone; }
    }
    if (best <= 0.0) { out.alpha = 0.0; out.color = p.color; out.height = 0.0; }
    else {
      out.alpha = 1.0;
      out.color = mix(p.color, p.light, btone * 0.5 + balong * 0.4) * (0.7 + 0.3 * (1.0 - bd));
      out.height = 1.0 - bd; out.rough = 0.6;
    }`,
};

/** Grass blade strip (u across the blade, v up): darker base, a light midrib, a dry tip. */
export const blade = {
  params: { color: '#4f6c28', tip: '#a09a58', base: '#24321a' },
  normalStrength: 0.6,
  wgsl: /* wgsl */ `
    let mid = sstep(0.12, 0.0, abs(uv.x - 0.5));
    let streak = noise(uv, vec2f(16.0, 2.0), 3) * 0.5 + 0.5;
    var col = mix(p.base, p.color, sstep(0.0, 0.45, uv.y));
    col = mix(col, p.tip, sstep(0.7, 1.0, uv.y) * (0.4 + streak * 0.6));
    out.color = col * (0.9 + mid * 0.15 + streak * 0.1); out.height = mid * 0.5 + streak * 0.2; out.rough = 0.55;`,
};

/** Wooden planks along v: grain, knots, gaps and weathering (floors, decks, doors). */
export const planks = {
  params: { color: '#8a6440', variation: 0.25, plankCount: 4, weathered: 0.3, gap: 0.012, knots: 0.5 },
  normalStrength: 2.5, ao: 0.6,
  wgsl: /* wgsl */ `
    let pp = uv.x * p.plankCount; let id = floor(pp); let x = fract(pp);
    let seedOff = hash(i32(id), 5);
    let vv = fract(uv.y + seedOff * 3.0);
    let grain = fbm(uv, vec2f(p.plankCount * 6.0, 2.0), 4, 0.5, i32(id)) * 0.5 + 0.5;
    let rings = sin((x * 6.0 + grain * 4.0 + noise(uv, vec2f(p.plankCount, 1.0), i32(id) + 40) * 3.0) * TAU) * 0.5 + 0.5;
    let kc = worley(uv, vec2f(p.plankCount, 3.0), 17, 0.8);
    let knot = sstep(0.12, 0.03, length(vec2f((fract(pp) - 0.5) * 0.6, kc.x))) * step(1.0 - p.knots * 0.5, kc.z);
    let g = p.gap * p.plankCount * 2.0;
    let edge = sstep(0.0, g, x) * sstep(1.0, 1.0 - g, x) * sstep(0.0, 0.01, vv) * sstep(1.0, 0.99, vv);
    let tone = 1.0 + (seedOff - 0.5) * p.variation * 2.0;
    var col = p.color * tone * (0.8 + rings * 0.15 + grain * 0.15) * (1.0 - knot * 0.5);
    let w = sstep(0.4, 0.9, fbm(uv, vec2f(5.0), 3, 0.5, 21) * 0.5 + 0.5 + (1.0 - edge) * 0.2) * p.weathered;
    col = mix(col, hex(0x8e8a80u) * (0.7 + grain * 0.4), w);
    out.color = col * (0.35 + 0.65 * edge);
    out.height = edge * (0.7 + grain * 0.3) - knot * 0.2;
    out.rough = 0.72 + w * 0.18;
    out.ao = 0.4 + 0.6 * edge;`,
};

/** Lap siding: horizontal boards (rows along v), each overlapping the one below with a shadow line; grey weathering streaks. */
export const siding = {
  params: { color: '#6b4f37', grey: '#7d776c', rows: 6, weathered: 0.45, variation: 0.22 },
  normalStrength: 3, ao: 0.8,
  wgsl: /* wgsl */ `
    let vv = uv.y * p.rows; let id = floor(vv); let y = fract(vv);
    let tone = 1.0 + (hash(i32(id), 3) - 0.5) * p.variation * 2.0;
    let joint = fract(uv.x * 2.0 + hash(i32(id), 7));               // a butt joint somewhere along each board
    let butt = sstep(0.0, 0.006, joint) * sstep(1.0, 0.994, joint);
    let grain = fbm(uv + vec2f(0.0, id * 0.13), vec2f(2.0, p.rows * 10.0), 4, 0.5, 2) * 0.5 + 0.5;
    let fine = noise(uv, vec2f(64.0, p.rows * 24.0), 4) * 0.5 + 0.5;
    let lap = sstep(0.0, 0.08, y);                                   // shadow under the board above
    let streak = sstep(0.45, 0.85, fbm(uv, vec2f(24.0, 1.0), 3, 0.5, 9) * 0.5 + 0.5 + (1.0 - y) * 0.15);
    let w = clamp(p.weathered + (streak - 0.5) * 0.6, 0.0, 1.0);
    var col = p.color * tone * (0.82 + grain * 0.2 + fine * 0.06);
    col = mix(col, p.grey * (0.75 + grain * 0.35), w);
    out.color = col * (0.45 + 0.55 * lap) * (0.6 + 0.4 * butt);
    out.height = y * 0.7 * lap + grain * 0.15 + fine * 0.05;
    out.rough = 0.8 + w * 0.12; out.ao = 0.5 + 0.5 * lap;`,
};

/** Cedar shakes on a roof: staggered rows (v down the slope), split grain, moss and lichen in the gaps. */
export const shingles = {
  params: { color: '#5e4a3c', moss: '#4a5a2a', rows: 8, cols: 6, variation: 0.3, mossAmount: 0.35 },
  normalStrength: 3, ao: 1.2,
  wgsl: /* wgsl */ `
    let r = floor(uv.y * p.rows); let y = fract(uv.y * p.rows);
    let shift = select(0.0, 0.5, (i32(r) & 1) == 1) + (hash(i32(r), 2) - 0.5) * 0.2;
    let cx = uv.x * p.cols + shift; let cid = floor(cx); let x = fract(cx);
    let id = i32(cid) + i32(r) * 31;
    let wid = 0.75 + hash(id, 4) * 0.25;                             // each shake its own width: gaps between them
    let edgeX = sstep(0.0, 0.04, x) * sstep(wid, wid - 0.04, x);
    let tone = 1.0 + (hash(id, 6) - 0.5) * p.variation * 2.0;
    let split = fbm(vec2f(uv.x, uv.y), vec2f(p.cols * 12.0, p.rows), 3, 0.5, 8) * 0.5 + 0.5;
    let n = fbm(uv, vec2f(4.0), 4, 0.5, 11) * 0.5 + 0.5;
    let moss = sstep(1.0 - p.mossAmount, 1.1 - p.mossAmount * 0.5, n + (1.0 - edgeX) * 0.3 + (1.0 - y) * 0.15);
    var col = p.color * tone * (0.7 + split * 0.35) * (0.45 + 0.55 * edgeX) * (0.6 + 0.4 * y);
    col = mix(col, p.moss * (0.7 + split * 0.5), moss * 0.85);
    out.color = col;
    out.height = (y * 0.7 + split * 0.2) * edgeX + moss * 0.15;
    out.rough = 0.88; out.ao = 0.5 + 0.5 * y;`,
};

/** Fieldstone masonry: rounded stones of varied tone in dark mortar (chimney, foundation). */
export const stones = {
  params: { color: '#8a857a', mortar: '#4e4a43', count: 5, variation: 0.25 },
  ao: 1.5, normalStrength: 3.5,
  wgsl: /* wgsl */ `
    let w = warp(uv, vec2f(3.0), 0.03, 2);
    let c = worley(vec2f(w.x, w.y), vec2f(p.count, p.count + 2.0), 1, 0.8);
    let edge = c.y - c.x;
    let stone = sstep(0.03, 0.14, edge);
    let dome = sqrt(clamp(edge * 2.5, 0.0, 1.0));
    let n = fbm(uv, vec2f(20.0), 4, 0.5, 5) * 0.5 + 0.5;
    let tone = 1.0 + (c.z - 0.5) * p.variation * 2.0;
    let warm = mix(vec3f(1.0), vec3f(1.08, 1.0, 0.9), hash(i32(c.z * 997.0), 3));
    out.color = mix(p.mortar * (0.8 + n * 0.3), p.color * tone * warm * (0.8 + n * 0.3), stone);
    out.height = stone * (0.45 + dome * 0.5) + n * 0.05; out.rough = mix(0.97, 0.78 + n * 0.15, stone);`,
};

/** Moss cushions: rounded clumps with fine fibres. */
export const moss = {
  params: { color: '#3e5426', light: '#6c7c3a', dark: '#1e2816' },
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

/** End grain of a sawn log: growth rings around the tile corners, radial cracks. */
export const endGrain = {
  params: { color: '#c09a68', dark: '#7e5a38', rings: 14, cracks: 0.6 },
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

/** Woven wool: a coarse twill with a stripe pattern (blanket, rug). */
export const wool = {
  params: { color: '#7a2f2a', stripe: '#d8c8a0', threads: 48, stripes: 3 },
  normalStrength: 1.2,
  wgsl: /* wgsl */ `
    let t = p.threads; let a = sin(uv.x * t * TAU) * 0.5 + 0.5; let b = sin(uv.y * t * TAU) * 0.5 + 0.5;
    let twill = fract((floor(uv.x * t) + floor(uv.y * t)) / 4.0) < 0.5;
    let over = select(b, a, twill);
    let band = fract(uv.y * p.stripes); let st = sstep(0.0, 0.01, band - 0.42) * sstep(0.0, 0.01, 0.52 - band);
    let fuzz = noise(uv, vec2f(128.0), 3) * 0.5 + 0.5; let n = fbm(uv, vec2f(6.0), 3, 0.5, 2) * 0.5 + 0.5;
    out.color = mix(p.color, p.stripe, st) * (0.72 + over * 0.25) * (0.9 + n * 0.15 + fuzz * 0.05);
    out.height = over * 0.6 + fuzz * 0.2; out.rough = 0.97;`,
};

/** Cast or wrought iron, blackened, with rust where it is worn. */
export const iron = {
  params: { color: '#2e2c2a', rust: '#6a3a22', rustAmount: 0.25 },
  normalStrength: 1.5,
  wgsl: /* wgsl */ `
    let n = fbm(uv, vec2f(8.0), 5, 0.5, 0) * 0.5 + 0.5;
    let pit = noise(uv, vec2f(96.0), 3) * 0.5 + 0.5;
    let ru = sstep(1.0 - p.rustAmount, 1.05 - p.rustAmount * 0.6, fbm(uv, vec2f(5.0), 5, 0.5, 4) * 0.5 + 0.5);
    out.color = mix(p.color * (0.85 + n * 0.3), p.rust * (0.8 + pit * 0.4), ru);
    out.metal = 0.85 - ru * 0.8; out.rough = 0.5 + n * 0.2 + ru * 0.35; out.height = n * 0.3 + ru * 0.3 + pit * 0.1;`,
};
