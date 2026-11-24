// Engine texture recipes: only what the engine itself uses (water normals, the asset viewer's floor). Game surfaces
// are written by each game in games/<g>/textures/ with the TexCanvas toolkit (tools/texture/canvas.js).

/** Tileable height field for water normals (gentle waves). */
export function waterNormal(t) {
  t.each((u, v) => {
    const a = t.fbm(u, v, { freq: 4, octaves: 5, gain: 0.55 }) * 0.5 + 0.5;
    const b = t.ridged(u, v, { freq: 6, octaves: 3, seed: 3 });
    return { height: a * 0.7 + b * 0.3, color: [0.5, 0.5, 0.5] };
  });
  t.normalStrength = 2.5;
}

/** Plain surface with subtle noise: { color, rough, metal, noise }. */
export function solid(t, { color = '#888888', rough = 0.6, metal = 0, noise = 0.05 } = {}) {
  const c = t.color(color);
  t.each((u, v) => { const n = t.fbm(u, v, { freq: 8, octaves: 3 }) * noise; return { color: c.map((k) => k * (1 + n)), rough, metal, height: n }; });
}
