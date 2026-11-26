export const oilskin = {
  params: { color: '#b98a2f', fold: '#8a6320', worn: '#d9b76a', twill: 150.0, crinkle: 1.0, grime: 0.35 },
  normalStrength: 1.1, ao: 0.6,
  wgsl: `
    let big = fbm(uv, vec2f(3.0), 4, 0.5, 0) * 0.5 + 0.5;
    let mid = fbm(uv, vec2f(9.0), 3, 0.5, 1) * 0.5 + 0.5;
    let tw = fract((uv.x * 0.7 + uv.y) * p.twill);
    let twill = sstep(0.0, 0.45, tw) * sstep(1.0, 0.55, tw);
    let c1 = worley(warp(uv, vec2f(7.0), 0.07, 2), vec2f(23.0), 3, 1.0);
    let c2 = worley(warp(uv, vec2f(11.0), 0.05, 4), vec2f(47.0), 5, 1.0);
    let crack = max(sstep(0.05, 0.0, c1.y - c1.x) * 0.6, sstep(0.04, 0.0, c2.y - c2.x) * 0.35) * p.crinkle;
    let patina = sstep(0.55, 0.85, big + mid * 0.3);
    var col = mix(p.color, p.fold, sstep(0.45, 0.15, big) * 0.5);
    col = mix(col, p.worn, crack * 0.35 + patina * 0.18);
    col = col * (0.94 + twill * 0.06 + (mid - 0.5) * 0.1);
    col = mix(col, col * vec3f(0.62, 0.6, 0.55), sstep(0.62, 0.9, mid) * p.grime);
    out.color = col;
    out.height = 0.6 + twill * 0.12 - crack * 0.35 + mid * 0.1;
    out.rough = mix(0.34, 0.5, patina) + crack * 0.22 + (1.0 - twill) * 0.04;`,
};

export const knit = {
  params: { color: '#8e3324', dark: '#4e1a13', heather: '#b5543a', cols: 22.0, rows: 28.0 },
  normalStrength: 2.2, ao: 1.2,
  wgsl: `
    let g = vec2f(uv.x * p.cols, uv.y * p.rows);
    let cell = fract(g);
    let xl = cell.x * 2.0 - 1.0;
    let h = select(1.0, -1.0, xl < 0.0);
    let lx = abs(xl) - 0.5;
    let ly = cell.y - 0.5;
    let ca = 0.82; let sa = 0.57 * h;
    let rx = lx * ca - ly * sa * h;
    let ry = lx * sa * h + ly * ca;
    let e = (rx / 0.5) * (rx / 0.5) + (ry / 0.78) * (ry / 0.78);
    let lobe = sqrt(clamp(1.0 - e, 0.0, 1.0));
    let fuzz = fbm(uv, vec2f(90.0), 3, 0.55, 3) * 0.5 + 0.5;
    let ply = sin((rx * 3.0 + ry * 7.0) * TAU) * 0.5 + 0.5;
    let big = fbm(uv, vec2f(3.0), 3, 0.5, 4) * 0.5 + 0.5;
    let fleck = sstep(0.72, 0.9, noise(uv, vec2f(140.0), 5) * 0.5 + 0.5);
    var col = mix(p.dark, p.color, sstep(0.0, 0.7, lobe));
    col = mix(col, p.heather, (fleck * 0.5 + sstep(0.55, 0.85, big) * 0.25) * lobe);
    out.color = col * (0.88 + fuzz * 0.14 + ply * lobe * 0.06);
    out.height = lobe * 0.75 + fuzz * 0.15 + ply * lobe * 0.1;
    out.rough = 0.96;`,
};

export const twill = {
  params: { color: '#3e4a57', dark: '#262e37', fade: '#6c7883', weave: 110.0 },
  normalStrength: 1.0, ao: 0.6,
  wgsl: `
    let tw = fract((uv.x - uv.y) * p.weave);
    let rib = sstep(0.0, 0.5, tw) * sstep(1.0, 0.5, tw);
    let slub = fbm(vec2f(uv.x * 0.2, uv.y), vec2f(6.0, 160.0), 2, 0.5, 2) * 0.5 + 0.5;
    let big = fbm(uv, vec2f(3.0), 4, 0.5, 6) * 0.5 + 0.5;
    let fade = sstep(0.5, 0.9, big);
    var col = mix(p.color, p.fade, fade * 0.55 + slub * 0.08);
    col = mix(col, p.dark, sstep(0.35, 0.1, big) * 0.5);
    out.color = col * (0.88 + rib * 0.12);
    out.height = rib * 0.5 + slub * 0.2;
    out.rough = 0.9 - fade * 0.06;`,
};

export const bootLeather = {
  params: { color: '#5a3b26', dark: '#2e1d13', scuff: '#9a7656', oil: 0.5 },
  normalStrength: 1.3, ao: 1,
  wgsl: `
    let grain = worley(uv, vec2f(70.0), 8, 1.0);
    let pebble = sstep(0.0, 0.35, grain.y - grain.x);
    let crease = ridged(warp(uv, vec2f(3.0), 0.08, 2), vec2f(5.0, 18.0), 3, 0.5, 3);
    let big = fbm(uv, vec2f(3.0), 4, 0.5, 9) * 0.5 + 0.5;
    let scuffs = sstep(0.66, 0.84, fbm(uv, vec2f(9.0, 4.0), 4, 0.55, 10) * 0.5 + 0.5);
    var col = mix(p.dark, p.color, sstep(0.2, 0.75, big));
    col = mix(col, p.dark, sstep(0.6, 0.9, crease) * 0.45);
    col = mix(col, p.scuff, scuffs * 0.55);
    out.color = col * (0.9 + pebble * 0.1);
    out.height = pebble * 0.35 + (1.0 - crease) * 0.25 + big * 0.2;
    out.rough = mix(0.42, 0.75, scuffs) + (1.0 - pebble) * 0.06 - p.oil * 0.08 * (1.0 - scuffs);`,
};

export const skin = {
  params: { color: '#b57a56', flush: '#a85a46', pale: '#c99a78', spots: '#8a5a3e' },
  normalStrength: 0.7, ao: 0.15,
  wgsl: `
    let m = fbm(uv, vec2f(4.0), 4, 0.5, 11) * 0.5 + 0.5;
    let mid = fbm(uv, vec2f(14.0), 3, 0.5, 15) * 0.5 + 0.5;
    let fine = fbm(uv, vec2f(48.0), 3, 0.5, 12) * 0.5 + 0.5;
    let cells = worley(warp(uv, vec2f(9.0), 0.01, 16), vec2f(110.0), 13, 1.0);
    let crease = sstep(0.09, 0.0, cells.y - cells.x);
    let pores = worley(uv, vec2f(190.0), 17, 0.9);
    let pore = sstep(0.17, 0.0, pores.x) * step(0.25, fract(pores.z * 7.3));
    let sp = worley(uv, vec2f(22.0), 14, 0.9);
    let spot = sstep(0.1, 0.03, sp.x) * step(0.72, fract(sp.z * 13.7));
    let cap = sstep(0.62, 0.86, noise(uv, vec2f(30.0), 18) * 0.5 + 0.5);
    var col = mix(p.color, p.flush, sstep(0.45, 0.8, m) * 0.2 + cap * 0.12);
    col = mix(col, p.pale, sstep(0.45, 0.2, m) * 0.12);
    col = mix(col, p.spots, spot * 0.28);
    out.color = col * (0.95 + mid * 0.05 + fine * 0.04 - pore * 0.06 - crease * 0.03);
    out.height = 0.6 + fine * 0.1 - pore * 0.45 - crease * 0.22;
    out.rough = 0.4 + (mid - 0.5) * 0.18 + fine * 0.07 + pore * 0.14 + crease * 0.08;`,
};

export const hair = {
  params: { color: '#4a3324', dark: '#24170f', grey: '#8d8478', greyAmount: 0.18 },
  normalStrength: 1.1, ao: 0.8,
  wgsl: `
    let w = warp(uv, vec2f(4.0), 0.05, 1);
    let strands = fbm(vec2f(w.x, w.y * 0.08), vec2f(220.0, 4.0), 3, 0.6, 2) * 0.5 + 0.5;
    let clumps = fbm(vec2f(w.x, w.y * 0.3), vec2f(30.0, 3.0), 3, 0.5, 3) * 0.5 + 0.5;
    let g = sstep(1.0 - p.greyAmount, 1.0, noise(vec2f(w.x, w.y * 0.05), vec2f(160.0, 2.0), 4) * 0.5 + 0.5);
    var col = mix(p.dark, p.color, sstep(0.25, 0.75, strands * 0.6 + clumps * 0.4));
    col = mix(col, p.grey, g * 0.7);
    out.color = col;
    out.height = strands * 0.6 + clumps * 0.4;
    out.rough = 0.62 + (1.0 - strands) * 0.15;`,
};
