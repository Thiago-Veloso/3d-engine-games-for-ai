export const solidWood = {
  solid: true,
  params: { late: '#b08a5e', early: '#7a5838', ringMm: 3, axis: [0.06, 0.0, -0.35], pith: [0.31, 0.37] },
  relief: 0.0004,
  wgsl: /* wgsl */ `
    let a = normalize(vec3f(p.axis.x, 1.0, p.axis.z));
    let q = warp3(pos, 6.0, 0.004, 3) - vec3f(p.pith.x, 0.0, p.pith.y);
    let r = length(q - a * dot(q, a));
    let t = r * 1000.0 / p.ringMm + 0.8 * fbm3(pos, 9.0, 3, 0.5, 5);
    let f = fract(t);
    let early = 1.0 - sstep(0.12, 0.3, f);
    let pores = sstep(0.55, 0.8, fbm3(pos * vec3f(1.0, 0.08, 1.0), 2600.0, 2, 0.5, 9)) * early;
    let streak = fbm3(pos * vec3f(1.0, 0.04, 1.0), 300.0, 3, 0.5, 13);
    out.color = mix(p.late, p.early, early * 0.7) * (0.9 + 0.2 * streak) * (1.0 - pores * 0.35);
    out.height = 0.6 - early * 0.25 - pores * 0.3;
    out.rough = 0.55 + early * 0.1 + pores * 0.2;
  `,
};
