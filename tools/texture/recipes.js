// Built-in texture recipes. Each recipe is (t: TexCanvas, params) => void and must only depend on its params,
// so the same params always give the same texture. Colors are '#rrggbb'. Games can add their own recipes.
const S = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const fract = (x) => x - Math.floor(x);

/** Grass-covered ground seen from above. */
export function grass(t, { color = '#4f6b2a', dry = '#8a8a46', dark = '#2c3d17', dryAmount = 0.35 } = {}) {
  const c = t.color(color), d = t.color(dry), k = t.color(dark);
  t.each((u, v) => {
    const big = t.fbm(u, v, { freq: 3, octaves: 4 }) * 0.5 + 0.5;
    const blades = t.fbm(u, v, { freq: [48, 12], octaves: 3, seed: 3 }) * 0.5 + 0.5;
    const fine = t.noise(u, v, { freq: 96, seed: 5 }) * 0.5 + 0.5;
    let col = t.mix(c, d, S(1 - dryAmount, 1, big + fine * 0.2));
    col = t.mix(col, k, (1 - blades) * 0.55);
    return { color: col.map((x) => x * (0.85 + fine * 0.3)), height: blades * 0.6 + fine * 0.4, rough: 0.92 - blades * 0.1 };
  });
  t.normalStrength = 1.5;
}

/** Dirt and forest floor with pebbles and debris. */
export function dirt(t, { color = '#5b4632', light = '#7d6447', pebble = '#8a8279', pebbles = 1 } = {}) {
  const c = t.color(color), l = t.color(light), p = t.color(pebble);
  t.each((u, v) => {
    const n = t.fbm(u, v, { freq: 6, octaves: 5 }) * 0.5 + 0.5;
    const w = t.worley(u, v, { freq: 24, seed: 4 });
    const stone = S(0.32, 0.22, w.f1) * S(0.6, 0.9, w.id) * pebbles;
    let col = t.mix(c, l, S(0.35, 0.8, n));
    col = t.mix(col, p.map((x) => x * (0.75 + w.id * 0.4)), stone);
    const h = n * 0.5 + stone * 0.5 * (1 - w.f1 * 2);
    return { color: col, height: h, rough: 0.95 - stone * 0.3 };
  });
  t.autoAO(0.8);
  t.normalStrength = 2;
}

/** Rock surface with cracks, strata and lichen. */
export function rock(t, { color = '#77736b', dark = '#4a4741', lichen = '#8b8a52', lichenAmount = 0.25, cracks = 0.5 } = {}) {
  const c = t.color(color), d = t.color(dark), li = t.color(lichen);
  t.each((u, v) => {
    const [wu, wv] = t.warp(u, v, { freq: 3, amount: 0.12 });
    const r = t.ridged(wu, wv, { freq: 3, octaves: 6, gain: 0.55 });
    const n = t.fbm(wu, wv, { freq: 6, octaves: 5, seed: 4 }) * 0.5 + 0.5;
    const cr = t.worley(wu, wv, { freq: 3, seed: 9 });
    const crackMask = S(0.45, 0.7, t.fbm(u, v, { freq: 2, octaves: 3, seed: 13 }) * 0.5 + 0.5);
    const crack = S(0.035, 0.0, cr.f2 - cr.f1) * crackMask * cracks;
    const strata = Math.sin((wv + t.fbm(u, v, { freq: 2, octaves: 3, seed: 2 }) * 0.35) * 2 * Math.PI * 5) * 0.5 + 0.5;
    const lic = S(1 - lichenAmount, 1.05 - lichenAmount * 0.6, t.fbm(u, v, { freq: 5, octaves: 5, seed: 7 }) * 0.5 + 0.5);
    let col = t.mix(d, c, r * 0.55 + n * 0.3 + strata * 0.15);
    col = t.mix(col, li, lic * 0.75).map((x) => x * (1 - crack * 0.7));
    return { color: col, height: r * 0.55 + n * 0.3 + strata * 0.1 - crack * 0.5, rough: 0.82 + n * 0.1 - lic * 0.05 };
  });
  t.autoAO(1.2);
  t.normalStrength = 3;
}

/** Fine sand with soft ripples. */
export function sand(t, { color = '#c9b08a', dark = '#a38c69', ripples = 0.6 } = {}) {
  const c = t.color(color), d = t.color(dark);
  t.each((u, v) => {
    const [wu, wv] = t.warp(u, v, { freq: 2, amount: 0.08 });
    const rip = Math.sin((wu * 2 + wv) * 2 * Math.PI * 12) * 0.5 + 0.5;
    const grain = t.noise(u, v, { freq: 128 }) * 0.5 + 0.5;
    const n = t.fbm(u, v, { freq: 4, octaves: 3 }) * 0.5 + 0.5;
    return { color: t.mix(d, c, n * 0.6 + grain * 0.4), height: rip * ripples * 0.5 + grain * 0.3, rough: 0.9 };
  });
  t.normalStrength = 1.2;
}

/** Tree bark: vertical ridges and deep furrows. Map u around the trunk and v along it. */
export function bark(t, { color = '#5a4636', light = '#8a7663', ridges = 7 } = {}) {
  const c = t.color(color), l = t.color(light);
  t.each((u, v) => {
    const [wu, wv] = t.warp(u, v, { freq: [2, 1], amount: 0.04 });
    const r = t.ridged(wu, wv, { freq: [ridges, 2], octaves: 5 });
    const plates = t.worley(wu, wv, { freq: [ridges, 3], seed: 3 });
    const h = r * 0.6 + S(0, 0.5, plates.f2 - plates.f1) * 0.4;
    const moss = S(0.65, 0.85, t.fbm(u, v, { freq: 3, octaves: 3, seed: 9 }) * 0.5 + 0.5);
    let col = t.mix(c.map((x) => x * 0.55), l, h);
    col = t.mix(col, t.color('#4d5a2a'), moss * 0.5);
    return { color: col, height: h, rough: 0.95 };
  });
  t.autoAO(1.5);
  t.normalStrength = 4;
}

/** Wooden planks along v. plankCount planks across u; grain, knots, gaps and weathering. */
export function planks(t, { color = '#8a6440', variation = 0.25, plankCount = 4, weathered = 0.3, gap = 0.012 } = {}) {
  const c = t.color(color), gray = t.color('#8e8a80');
  t.each((u, v) => {
    const p = u * plankCount, id = Math.floor(p), x = fract(p);
    const seedOff = (id * 7.31) % 1;
    const len = 1, vv = fract(v / len + seedOff * 3);
    const grain = t.fbm(u, v, { freq: [plankCount * 6, 2], octaves: 4, seed: id }) * 0.5 + 0.5;
    const rings = Math.sin((x * 6 + grain * 4 + t.noise(u, v, { freq: [plankCount, 1], seed: id + 40 }) * 3) * Math.PI * 2) * 0.5 + 0.5;
    const edge = S(0, gap * plankCount * 2, x) * S(1, 1 - gap * plankCount * 2, x) * S(0, 0.01, vv) * S(1, 0.99, vv);
    const tone = 1 + (seedOff - 0.5) * variation * 2;
    let col = c.map((k) => k * tone * (0.8 + rings * 0.15 + grain * 0.15));
    const w = S(0.4, 0.9, t.fbm(u, v, { freq: 5, octaves: 3, seed: 21 }) * 0.5 + 0.5) * weathered;
    col = t.mix(col, gray.map((k) => k * (0.7 + grain * 0.4)), w);
    return { color: col.map((k) => k * (0.35 + 0.65 * edge)), height: edge * (0.7 + grain * 0.3), rough: 0.75 + w * 0.15, ao: 0.4 + 0.6 * edge };
  });
  t.normalStrength = 2.5;
}

/** Roof shingles in offset rows. */
export function shingles(t, { color = '#5b4a40', rows = 8, cols = 6, variation = 0.3 } = {}) {
  const c = t.color(color);
  t.each((u, v) => {
    const r = Math.floor(v * rows), y = fract(v * rows);
    const x = fract(u * cols + (r % 2) * 0.5), id = Math.floor(u * cols + (r % 2) * 0.5) + r * 31;
    const tone = 1 + (((id * 9301 + 49297) % 233280) / 233280 - 0.5) * variation;
    const edgeX = S(0, 0.05, x) * S(1, 0.95, x), slope = y; // each shingle thicker at the bottom
    const n = t.fbm(u, v, { freq: 16, octaves: 3 }) * 0.5 + 0.5;
    return { color: c.map((k) => k * tone * (0.7 + n * 0.3) * (0.5 + 0.5 * edgeX)), height: slope * 0.7 * edgeX + n * 0.2, rough: 0.85, ao: 0.5 + 0.5 * slope };
  });
  t.normalStrength = 3;
}

/** Stone wall or cobblestones with mortar. */
export function stones(t, { color = '#8a857c', mortar = '#5e5a52', scale = 5, variation = 0.25 } = {}) {
  const c = t.color(color), m = t.color(mortar);
  t.each((u, v) => {
    const w = t.worley(u, v, { freq: scale, jitter: 0.8 });
    const edge = S(0.02, 0.12, w.f2 - w.f1);
    const n = t.fbm(u, v, { freq: scale * 4, octaves: 4 }) * 0.5 + 0.5;
    const tone = 1 + (w.id - 0.5) * variation * 2;
    return { color: t.mix(m, c.map((k) => k * tone * (0.8 + n * 0.3)), edge), height: edge * (0.8 + n * 0.2) * (1 - w.f1 * 0.3), rough: 0.85 };
  });
  t.autoAO(1);
  t.normalStrength = 3;
}

/** Plaster or painted surface with grime. */
export function plaster(t, { color = '#d8cdb8', grime = '#7d7563', grimeAmount = 0.3 } = {}) {
  const c = t.color(color), g = t.color(grime);
  t.each((u, v) => {
    const n = t.fbm(u, v, { freq: 8, octaves: 5 }) * 0.5 + 0.5;
    const gr = S(1 - grimeAmount, 1, t.fbm(u, v, { freq: 3, octaves: 4, seed: 5 }) * 0.5 + 0.5 + (1 - v) * 0.15);
    return { color: t.mix(c.map((k) => k * (0.92 + n * 0.1)), g, gr * 0.6), height: n * 0.3, rough: 0.9 };
  });
}

/** Metal, optionally rusty. */
export function metal(t, { color = '#a3a7ab', rust = '#7a4a2a', rustAmount = 0.2, brushed = true } = {}) {
  const c = t.color(color), r = t.color(rust);
  t.each((u, v) => {
    const b = brushed ? t.fbm(u, v, { freq: [2, 96], octaves: 3 }) * 0.5 + 0.5 : 0.5;
    const ru = S(1 - rustAmount, 1.02 - rustAmount * 0.7, t.fbm(u, v, { freq: 5, octaves: 5, seed: 4 }) * 0.5 + 0.5);
    return { color: t.mix(c.map((k) => k * (0.9 + b * 0.1)), r, ru), metal: 1 - ru, rough: 0.3 + b * 0.15 + ru * 0.5, height: ru * 0.4 + b * 0.05 };
  });
  t.normalStrength = 1.5;
}

/** Cluster of broad leaves on a transparent card (use alphaTest on the material). */
export function leaves(t, { color = '#4a6b2a', light = '#8aa040', count = 22, leafLength = 0.28, leafWidth = 0.38, autumn = 0 } = {}) {
  const c = t.color(color), l = t.color(light), au = t.color('#b5652a');
  const r = t.rng, L = [];
  for (let i = 0; i < count; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.33;
    L.push({ x: 0.5 + Math.cos(a) * d, y: 0.5 + Math.sin(a) * d, ang: a + r.range(-0.6, 0.6), len: leafLength * r.range(0.75, 1.2), tone: r(), au: r() < autumn });
  }
  t.each((u, v) => {
    let best = null, bh = 0;
    for (const f of L) {
      const dx = u - f.x, dy = v - f.y, ca = Math.cos(f.ang), sa = Math.sin(f.ang);
      const lx = (dx * ca + dy * sa) / f.len + 0.5, ly = (-dx * sa + dy * ca) / f.len;
      if (lx < 0 || lx > 1) continue;
      const half = leafWidth * 0.5 * Math.pow(Math.sin(Math.PI * Math.pow(lx, 0.8)), 0.9);
      if (Math.abs(ly) > half) continue;
      const h = (1 - Math.abs(ly) / half) * 0.6 + 0.4 - (Math.abs(ly) < 0.012 ? 0.25 : 0);
      if (h > bh || !best) { bh = h; best = f; best._ly = ly; best._lx = lx; }
    }
    if (!best) return { alpha: 0, color: c, height: 0 };
    let col = t.mix(c, l, best.tone * 0.7 + best._lx * 0.3);
    if (best.au) col = t.mix(col, au, 0.7);
    const vein = Math.abs(best._ly) < 0.01 ? 1.15 : 1;
    return { alpha: 1, color: col.map((k) => k * vein), height: bh, rough: 0.6 };
  });
  t.normalStrength = 1.5;
}

/** Conifer sprays on a transparent card: fuzzy twigs made of dense needle stripes. */
export function needles(t, { color = '#2f4a2a', light = '#5c7a3a', twigs = 7 } = {}) {
  const c = t.color(color), l = t.color(light), r = t.rng;
  const T = [];
  for (let i = 0; i < twigs; i++) {
    const a = -Math.PI / 2 + (i - (twigs - 1) / 2) * 0.42 + r.range(-0.12, 0.12);
    const x0 = 0.5 + r.range(-0.04, 0.04), y0 = 0.95 - r.range(0, 0.15);
    T.push({ x0, y0, dx: Math.cos(a), dy: Math.sin(a), len: r.range(0.55, 0.85) * (i % 2 ? 0.8 : 1), tone: r() });
  }
  t.each((u, v) => {
    let best = null, bestA = 0;
    for (const w of T) {
      const px = u - w.x0, py = v - w.y0;
      const along = (px * w.dx + py * w.dy) / w.len;
      if (along < 0 || along > 1) continue;
      const perp = -px * w.dy + py * w.dx;
      const width = 0.085 * (1 - along * 0.75);
      const d = Math.abs(perp);
      if (d > width) continue;
      // needles: stripes slanted towards the tip
      const jitter = t.noise(u, v, { freq: 64, seed: 5 }) * 0.35 + t.noise(u, v, { freq: 16, seed: 6 }) * 0.25;
      const stripe = (((along * w.len * 120 + d * 80 + jitter) % 1) + 1) % 1;
      const tipRagged = width * (0.75 + 0.25 * (t.noise(u, v, { freq: 48, seed: 9 }) * 0.5 + 0.5));
      const a = d < 0.006 ? 1 : (stripe < 0.5 ? 1 : 0) * (d < tipRagged ? 1 : 0);
      if (a > bestA) { bestA = a; best = { w, d: d / width, along }; }
    }
    if (!best) return { alpha: 0, color: c };
    const shade = 0.7 + 0.3 * (1 - best.d);
    return { alpha: bestA, color: t.mix(c, l, best.w.tone * 0.5 + best.along * 0.4).map((k) => k * shade), height: 1 - best.d, rough: 0.6 };
  });
  t.normalStrength = 1;
}

/** Tileable height field for water normals (gentle waves). */
export function waterNormal(t) {
  t.each((u, v) => {
    const a = t.fbm(u, v, { freq: 4, octaves: 5, gain: 0.55 }) * 0.5 + 0.5;
    const b = t.ridged(u, v, { freq: 6, octaves: 3, seed: 3 });
    return { height: a * 0.7 + b * 0.3, color: [0.5, 0.5, 0.5] };
  });
  t.normalStrength = 2.5;
}

/** Woven fabric. */
export function fabric(t, { color = '#7a2f2a', threads = 64 } = {}) {
  const c = t.color(color);
  t.each((u, v) => {
    const a = Math.sin(u * threads * Math.PI * 2) * 0.5 + 0.5, b = Math.sin(v * threads * Math.PI * 2) * 0.5 + 0.5;
    const over = (Math.floor(u * threads) + Math.floor(v * threads)) % 2 ? a : b;
    const n = t.fbm(u, v, { freq: 6, octaves: 3 }) * 0.5 + 0.5;
    return { color: c.map((k) => k * (0.75 + over * 0.25) * (0.9 + n * 0.15)), height: over, rough: 0.95 };
  });
  t.normalStrength = 1;
}

/** Plain surface with subtle noise: { color, rough, metal }. */
export function solid(t, { color = '#888888', rough = 0.6, metal = 0, noise = 0.05 } = {}) {
  const c = t.color(color);
  t.each((u, v) => { const n = t.fbm(u, v, { freq: 8, octaves: 3 }) * noise; return { color: c.map((k) => k * (1 + n)), rough, metal, height: n }; });
}
