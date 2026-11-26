export const oilskin = {
  params: { color: '#c3923a', crease: '#7d5a25', wear: '#e0be76', weave: 70.0, creases: 0.6 },
  normalStrength: 1.3, ao: 0.8,
  wgsl: `
    let big = fbm(uv, vec2f(3.0), 4, 0.5, 0) * 0.5 + 0.5;
    let folds = ridged(warp(uv, vec2f(2.0), 0.15, 1), vec2f(2.0, 6.0), 3, 0.5, 2);
    let tx = sin(uv.x * p.weave * TAU) * 0.5 + 0.5;
    let ty = sin(uv.y * p.weave * TAU) * 0.5 + 0.5;
    let weave = (tx * ty) * 0.6 + 0.4;
    let rub = sstep(0.62, 0.85, big + folds * 0.25);
    var col = mix(p.color, p.crease, sstep(0.55, 0.95, folds) * p.creases);
    col = mix(col, p.wear, rub * 0.3);
    col = col * (0.92 + weave * 0.08 + (big - 0.5) * 0.12);
    out.color = col;
    out.height = folds * 0.6 + weave * 0.15;
    out.rough = mix(0.42, 0.7, rub) + (1.0 - weave) * 0.05;`,
};

export const wool = {
  params: { color: '#9c3a2c', dark: '#5e2219', light: '#c45a44', rows: 22.0 },
  normalStrength: 1.8, ao: 1,
  wgsl: `
    let g = vec2f(uv.x * p.rows * 0.5, uv.y * p.rows);
    let cell = fract(g);
    let lean = select(cell.x, 1.0 - cell.x, fract(floor(g.x) * 0.5) > 0.25);
    let stitch = 1.0 - abs(cell.y - lean * 0.6 - 0.2) * 2.2;
    let st = sstep(0.0, 0.6, stitch);
    let fuzz = fbm(uv, vec2f(60.0), 3, 0.5, 3) * 0.5 + 0.5;
    let big = fbm(uv, vec2f(3.0), 3, 0.5, 4) * 0.5 + 0.5;
    var col = mix(p.dark, p.color, st);
    col = mix(col, p.light, sstep(0.6, 0.9, big) * 0.35);
    out.color = col * (0.9 + fuzz * 0.15);
    out.height = st * 0.7 + fuzz * 0.3;
    out.rough = 0.95;`,
};

export const canvas = {
  params: { color: '#4f5d6b', dark: '#36404b', fade: '#76828a', weave: 90.0, patches: 0.0 },
  normalStrength: 1.0, ao: 0.6,
  wgsl: `
    let tx = sin(uv.x * p.weave * TAU) * 0.5 + 0.5;
    let ty = sin(uv.y * p.weave * TAU) * 0.5 + 0.5;
    let weave = mix(tx, ty, step(0.5, fract(uv.x * p.weave * 0.5 + uv.y * p.weave * 0.5)));
    let big = fbm(uv, vec2f(2.0), 4, 0.5, 6) * 0.5 + 0.5;
    let fade = sstep(0.55, 0.9, big);
    var col = mix(p.color, p.fade, fade * 0.5);
    col = mix(col, p.dark, sstep(0.35, 0.1, big) * 0.6);
    let pc = worley(uv, vec2f(2.0), 7, 0.8);
    let patchy = sstep(0.2, 0.16, pc.x) * step(0.75, fract(pc.z * 7.31)) * p.patches;
    col = mix(col, p.dark * 0.85, patchy);
    out.color = col * (0.9 + weave * 0.1);
    out.height = weave * 0.4 + patchy * 0.3;
    out.rough = 0.88;`,
};

export const leather = {
  params: { color: '#4a3324', scuff: '#8a6a4e', dark: '#2b1d15' },
  normalStrength: 1.4, ao: 1,
  wgsl: `
    let grain = worley(uv, vec2f(40.0), 8, 1.0);
    let pores = sstep(0.0, 0.25, grain.y - grain.x);
    let big = fbm(uv, vec2f(4.0), 4, 0.5, 9) * 0.5 + 0.5;
    let scuffs = sstep(0.68, 0.85, fbm(uv, vec2f(10.0, 3.0), 3, 0.5, 10) * 0.5 + 0.5);
    var col = mix(p.dark, p.color, sstep(0.25, 0.7, big));
    col = mix(col, p.scuff, scuffs * 0.6);
    out.color = col * (0.9 + pores * 0.1);
    out.height = pores * 0.5 + big * 0.3;
    out.rough = mix(0.55, 0.8, scuffs) + (1.0 - pores) * 0.06;`,
};

export const skin = {
  params: { color: '#d99a72', flush: '#c86f5a', light: '#efc2a0' },
  normalStrength: 0.3,
  wgsl: `
    let m = fbm(uv, vec2f(6.0), 4, 0.5, 11) * 0.5 + 0.5;
    let f = fbm(uv, vec2f(30.0), 2, 0.5, 12) * 0.5 + 0.5;
    var col = mix(p.color, p.flush, sstep(0.6, 0.85, m) * 0.3);
    col = mix(col, p.light, sstep(0.4, 0.15, m) * 0.25);
    out.color = col * (0.97 + f * 0.05);
    out.height = f * 0.2;
    out.rough = 0.62 + f * 0.08;`,
};

export const sailcloth = {
  params: { color: '#e2d6bd', stain: '#a79576', seams: 6.0 },
  normalStrength: 0.8, ao: 0.6,
  wgsl: `
    let seam = sstep(0.04, 0.0, abs(fract(uv.x * p.seams) - 0.5) - 0.46);
    let big = fbm(uv, vec2f(2.0), 4, 0.5, 13) * 0.5 + 0.5;
    let low = sstep(0.4, 0.0, uv.y) * 0.4;
    var col = mix(p.color, p.stain, sstep(0.55, 0.9, big) * 0.5 + low);
    out.color = col * (1.0 - seam * 0.12);
    out.height = seam * 0.5 + big * 0.2;
    out.rough = 0.9;`,
};

export const meadowDetail = {
  params: {},
  normalStrength: 1.6,
  wgsl: `
    let b1 = fbm(uv, vec2f(26.0, 9.0), 3, 0.55, 20) * 0.5 + 0.5;
    let b2 = fbm(uv + vec2f(0.37, 0.11), vec2f(9.0, 26.0), 3, 0.55, 21) * 0.5 + 0.5;
    let c = worley(uv, vec2f(14.0), 22, 1.0);
    let clump = sstep(0.5, 0.05, c.x);
    let v = max(b1, b2) * 0.6 + clump * 0.4;
    out.color = vec3f(0.35 + v * 0.3);
    out.height = v;
    out.rough = 0.8 + (1.0 - v) * 0.1;`,
};
