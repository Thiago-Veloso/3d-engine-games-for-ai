// Sandbox decal recipes (GPU, docs/assets.md): one image per texture, alpha is the decal's shape (zero at the borders, so
// the projected box never shows), height gives the normal (dents and rims), roughness what the decal does to the gloss.
// Used by vegetation-test.js through scene.decal({ texture: kit.tex(name, params, { module: DECALS }) }).

/** A rain puddle on soil: an irregular pool (alpha by a warped distance), water glossy and flat, a dark wet rim. */
export const puddle = {
  params: { water: '#1a1610', rim: '#2c2218' },
  normalStrength: 1,
  wgsl: /* wgsl */ `
    let q = warp(warp(uv, vec2f(2.0), 0.12, 2), vec2f(5.0), 0.04, 7);
    let n = fbm(uv, vec2f(4.0), 5, 0.55, 1);
    let d = length(q - 0.5) * 2.0 + n * 0.3;
    let pool = sstep(0.62, 0.56, d) * sstep(0.2, 0.5, n * 0.5 + 0.5 + 0.4);
    let wet = sstep(0.98, 0.62, d);
    out.color = mix(p.rim, p.water, pool);
    out.alpha = wet;
    out.height = 0.5 - pool * 0.02;
    out.rough = mix(0.45, 0.03, pool);
    out.ao = 1.0;`,
};

/** Fallen leaves: a few broadleaf leaves of autumn tones, each with a midrib, scattered and overlapping. */
export const leafLitter = {
  params: { count: 40, size: 0.06, green: '#6d6a2a', yellow: '#a8812c', brown: '#6a3d1c' },
  normalStrength: 2,
  wgsl: /* wgsl */ `
    var st = rngStart();
    var bh = 0.0; var col = vec3f(0.0); var found = false;
    for (var i = 0; i < i32(p.count); i++) {
      // gathered toward the middle (litter collects in hollows), sizes spread
      let rr = sqrt(rand(&st)) * 0.4; let ra = rand(&st) * TAU;
      let fx = 0.5 + cos(ra) * rr; let fy = 0.5 + sin(ra) * rr;
      let ang = rand(&st) * TAU; let len = p.size * (0.6 + 0.9 * rand(&st)); let tone = rand(&st);
      let dx = uv.x - fx; let dy = uv.y - fy; let ca = cos(ang); let sa = sin(ang);
      let lx = (dx * ca + dy * sa) / len + 0.5; let ly = (-dx * sa + dy * ca) / len;
      if (lx < 0.0 || lx > 1.0) { continue; }
      let half = 0.32 * pow(sin(PI * pow(lx, 0.75)), 0.85);
      if (abs(ly) > half) { continue; }
      let curl = (1.0 - abs(ly) / half);
      let h = 0.35 + 0.4 * f32(i) / p.count + curl * 0.15 - select(0.0, 0.08, abs(ly) < 0.012);
      if (h > bh) {
        bh = h; found = true;
        let c = mix(mix(p.green, p.yellow, sstep(0.0, 0.5, tone)), p.brown, sstep(0.5, 1.0, tone));
        col = c * (0.8 + 0.3 * curl) * select(1.0, 0.75, abs(ly) < 0.012);
      }
    }
    out.alpha = select(0.0, 1.0, found);
    out.color = select(p.brown, col, found);
    out.height = bh;
    out.rough = 0.75;`,
};

/** A boot print pressed into soft ground: heel and sole with a lug tread, darker and smoother where pressed. */
export const footprint = {
  params: { color: '#3a2c1f' },
  normalStrength: 3,
  wgsl: /* wgsl */ `
    let s = vec2f((uv.x - 0.5) * 2.6, uv.y);
    let sole = length(vec2f(s.x / 0.62, (s.y - 0.36) / 0.3));
    let heel = length(vec2f(s.x / 0.5, (s.y - 0.8) / 0.15));
    let inside = min(sole, heel);
    let mask = sstep(1.05, 0.9, inside);
    let lugs = step(0.5, fract(uv.y * 14.0 + sin(uv.x * 20.0) * 0.15)) * step(0.3, fract(uv.x * 6.0));
    out.alpha = sstep(1.35, 1.0, inside);
    out.color = p.color * (0.85 + lugs * 0.12) * mix(1.0, 0.8, mask);
    out.height = 0.5 - mask * (0.35 - lugs * 0.08) + sstep(1.35, 1.05, inside) * (1.0 - mask) * 0.12;
    out.rough = mix(0.95, 0.75, mask);`,
};

/** A water stain on a wall: a soft irregular blotch, darker and more saturated toward its tide line. */
export const stain = {
  params: { color: '#4b3a22' },
  normalStrength: 0.5,
  wgsl: /* wgsl */ `
    let q = warp(uv, vec2f(2.0), 0.12, 5);
    let d = length((q - vec2f(0.5, 0.42)) * vec2f(1.6, 1.0)) * 2.0 + (fbm(uv, vec2f(5.0), 5, 0.55, 6) * 0.5 + 0.5) * 0.4;
    let body = sstep(0.95, 0.4, d);
    let tide = sstep(0.12, 0.0, abs(d - 0.85));
    out.alpha = clamp(body * 0.55 + tide * 0.7, 0.0, 1.0);
    out.color = p.color * (0.8 + tide * 0.2);
    out.height = 0.5;
    out.rough = 0.8;`,
};
