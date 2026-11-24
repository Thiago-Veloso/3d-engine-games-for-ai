export function waterNormal(t) {
  t.each((u, v) => {
    const a = t.fbm(u, v, { freq: 4, octaves: 5, gain: 0.55 }) * 0.5 + 0.5;
    const b = t.ridged(u, v, { freq: 6, octaves: 3, seed: 3 });
    return { height: a * 0.7 + b * 0.3, color: [0.5, 0.5, 0.5] };
  });
  t.normalStrength = 2.5;
}

export function solid(t, { color = '#888888', rough = 0.6, metal = 0, noise = 0.05 } = {}) {
  const c = t.color(color);
  t.each((u, v) => { const n = t.fbm(u, v, { freq: 8, octaves: 3 }) * noise; return { color: c.map((k) => k * (1 + n)), rough, metal, height: n }; });
}

export const GPU_RECIPES = {
  waterNormal: { params: {}, normalStrength: 2.5, wgsl: `
    out.height = (fbm(uv, vec2f(4.0), 5, 0.55, 0) * 0.5 + 0.5) * 0.7 + ridged(uv, vec2f(6.0), 3, 0.5, 3) * 0.3;` },
  solid: { params: { color: '#888888', rough: 0.6, metal: 0, noise: 0.05 }, wgsl: `
    let n = fbm(uv, vec2f(8.0), 3, 0.5, 0) * p.noise;
    out.color = p.color * (1.0 + n); out.rough = p.rough; out.metal = p.metal; out.height = n;` },
};
