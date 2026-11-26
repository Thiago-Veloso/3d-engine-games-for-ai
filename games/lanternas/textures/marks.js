export const safeRing = {
  params: { glow: '#ffd08a', ember: '#e8a24e' },
  normalStrength: 0,
  wgsl: `
    let q = warp(uv, vec2f(3.0), 0.025, 4);
    let n = fbm(uv, vec2f(9.0), 4, 0.55, 5) * 0.5 + 0.5;
    let r = length(q - 0.5) * 2.0;
    let band = sstep(0.8, 0.93, r) * sstep(1.0, 0.94, r);
    let fill = sstep(0.95, 0.2, r) * 0.22;
    let a = (band * (0.65 + n * 0.5) + fill * (0.6 + n * 0.6)) * sstep(1.0, 0.97, r);
    out.color = mix(p.ember, p.glow, band);
    out.alpha = clamp(a, 0.0, 1.0);
    out.height = 0.5;
    out.rough = 0.9;
    out.ao = 1.0;`,
};
