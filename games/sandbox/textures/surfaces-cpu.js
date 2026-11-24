// Sandbox texture recipes in JS (the worker pool, TexCanvas): the same surfaces as surfaces.js, kept to check that GPU
// recipes give the same textures as their JS originals (playtests/materials.json) and to show the JS fallback.
// Used with kit.tex(name, params, { module: "/games/sandbox/textures/surfaces-cpu.js" }).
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

/** Weathered rock with cracks, strata and lichen. */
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

/** Tree bark: vertical ridges and plates, a little moss. */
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

/** Wooden planks along v: grain, knots, gaps and weathering. */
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

/** End grain of a sawn log: growth rings around the tile's corners (a cut face up to half a tile wide shows one center). */
export function endGrain(t, { color = '#c9a675', dark = '#8a6440', rings = 14, cracks = 0.6 } = {}) {
  const c = t.color(color), d = t.color(dark);
  t.each((u, v) => {
    const du = Math.min(u, 1 - u), dv = Math.min(v, 1 - v), r = Math.hypot(du, dv);
    const wob = t.fbm(u, v, { freq: 4, octaves: 3, seed: 5 }) * 0.025;
    const ring = fract((r + wob) * rings * 2), late = S(0.65, 0.95, ring);
    const fine = t.noise(u, v, { freq: 64, seed: 8 }) * 0.5 + 0.5;
    const ang = Math.atan2(dv, du), crack = S(0.985, 1, Math.abs(Math.sin(ang * 3 + wob * 40))) * S(0.06, 0.35, r) * cracks;
    const col = t.mix(c, d, late * 0.6 + fine * 0.1).map((x) => x * (1 - crack * 0.6));
    return { color: col, height: 0.5 - late * 0.2 - crack * 0.6 + fine * 0.05, rough: 0.8 };
  });
  t.autoAO(1);
  t.normalStrength = 2;
}
