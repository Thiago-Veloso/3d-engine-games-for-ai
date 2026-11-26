export const meadow = {
  params: { color: '#6f7a34', warm: '#a39443', deep: '#47552a', warmAmount: 0.4 },
  normalStrength: 1.2,
  wgsl: `
    let big = fbm(uv, vec2f(2.0), 4, 0.5, 0) * 0.5 + 0.5;
    let tufts = worley(warp(uv, vec2f(4.0), 0.06, 2), vec2f(10.0), 3, 0.9);
    let blades = fbm(uv, vec2f(40.0, 14.0), 3, 0.5, 5) * 0.5 + 0.5;
    let tuft = sstep(0.55, 0.05, tufts.x);
    var col = mix(p.deep, p.color, sstep(0.25, 0.75, big));
    col = mix(col, p.warm, sstep(1.0 - p.warmAmount, 1.0, big + blades * 0.25) * 0.8);
    col = col * (0.82 + tuft * 0.2 + blades * 0.08);
    out.color = col;
    out.height = tuft * 0.6 + blades * 0.4;
    out.rough = 0.9;`,
};

export const sand = {
  params: { color: '#d8bf8c', damp: '#b39a6c', shell: '#efe3c8' },
  normalStrength: 1.0,
  wgsl: `
    let w = warp(uv, vec2f(2.0), 0.08, 1);
    let ripple = sin((w.y * 7.0 + fbm(uv, vec2f(3.0), 3, 0.5, 4) * 1.2) * TAU) * 0.5 + 0.5;
    let grain = noise(uv, vec2f(128.0), 7) * 0.5 + 0.5;
    let patches = fbm(uv, vec2f(3.0), 4, 0.5, 2) * 0.5 + 0.5;
    let bits = worley(uv, vec2f(24.0), 9, 1.0);
    let shell = sstep(0.06, 0.02, bits.x) * sstep(0.8, 0.9, hash(i32(bits.z * 977.0), 3));
    var col = mix(p.damp, p.color, sstep(0.2, 0.7, patches));
    col = col * (0.92 + grain * 0.12 + ripple * 0.05);
    col = mix(col, p.shell, shell * 0.8);
    out.color = col;
    out.height = ripple * 0.5 + grain * 0.3 + shell * 0.2;
    out.rough = 0.88 - shell * 0.2;`,
};

export const trail = {
  params: { color: '#9b7650', dry: '#c19a6b', pebble: '#8d8577' },
  normalStrength: 1.6, ao: 1,
  wgsl: `
    let w = warp(uv, vec2f(3.0), 0.05, 3);
    let soil = fbm(w, vec2f(5.0), 5, 0.5, 1) * 0.5 + 0.5;
    let peb = worley(w, vec2f(11.0), 4, 0.95);
    let stone = sstep(0.24, 0.14, peb.x) * sstep(0.78, 0.86, hash(i32(peb.z * 911.0), 5));
    let ruts = sstep(0.5, 0.8, fbm(uv, vec2f(2.0, 8.0), 3, 0.5, 6) * 0.5 + 0.5);
    let tone = hash(i32(peb.z * 911.0), 8);
    var col = mix(p.color, p.dry, sstep(0.35, 0.8, soil) * (1.0 - ruts * 0.5));
    col = mix(col, p.pebble * (0.8 + tone * 0.4), stone * 0.85);
    out.color = col * (0.9 + soil * 0.15);
    out.height = soil * 0.4 + stone * (0.6 + 0.3 * sstep(0.2, 0.0, peb.x));
    out.rough = 0.92 - stone * 0.15;`,
};

export const cliff = {
  params: { color: '#8c8276', warm: '#a8927a', dark: '#5a5249', lichen: '#9a9a5c', lichenAmount: 0.2 },
  normalStrength: 2.0, ao: 1.2,
  wgsl: `
    let w = warp(uv, vec2f(2.0), 0.1, 0);
    let blocks = worley(w, vec2f(4.0), 6, 0.85);
    let face = hash(i32(blocks.z * 613.0), 2);
    let n = fbm(w, vec2f(8.0), 4, 0.5, 4) * 0.5 + 0.5;
    let seam = sstep(0.05, 0.0, blocks.y - blocks.x);
    let lic = sstep(1.0 - p.lichenAmount, 1.1 - p.lichenAmount, fbm(uv, vec2f(4.0), 4, 0.5, 9) * 0.5 + 0.5);
    var col = mix(p.dark, mix(p.color, p.warm, face), 0.55 + n * 0.45);
    col = mix(col, p.lichen, lic * 0.7) * (1.0 - seam * 0.45);
    out.color = col;
    out.height = (1.0 - seam) * (0.6 + n * 0.4);
    out.rough = 0.85 - lic * 0.05;`,
};

export const bark = {
  params: { color: '#6b4f3a', light: '#9a7b5c', furrows: 6.0 },
  normalStrength: 2.2, ao: 1.2,
  wgsl: `
    let w = warp(uv, vec2f(2.0, 1.0), 0.05, 1);
    let ridge = ridged(w, vec2f(p.furrows, 1.0), 4, 0.5, 2);
    let fleck = noise(uv, vec2f(32.0, 8.0), 4) * 0.5 + 0.5;
    var col = mix(p.color * 0.6, p.light, ridge * 0.8 + fleck * 0.2);
    out.color = col;
    out.height = ridge;
    out.rough = 0.93;`,
};

export const canopy = {
  params: { color: '#4f6a2e', light: '#86913f', shade: '#2f4424' },
  normalStrength: 1.4,
  wgsl: `
    let clumps = worley(warp(uv, vec2f(3.0), 0.08, 2), vec2f(9.0), 1, 1.0);
    let leaf = noise(uv, vec2f(48.0), 3) * 0.5 + 0.5;
    let tone = fbm(uv, vec2f(2.0), 3, 0.5, 6) * 0.5 + 0.5;
    let bump = sstep(0.6, 0.0, clumps.x);
    var col = mix(p.shade, p.color, bump);
    col = mix(col, p.light, sstep(0.55, 1.0, tone) * bump * 0.6);
    out.color = col * (0.9 + leaf * 0.15);
    out.height = bump * 0.7 + leaf * 0.3;
    out.rough = 0.8;`,
};

export const needles = {
  params: { color: '#3b5a37', light: '#5f7a43', shade: '#22362a' },
  normalStrength: 1.6,
  wgsl: `
    let w = warp(uv, vec2f(2.0), 0.04, 4);
    let strands = fbm(w, vec2f(36.0, 6.0), 3, 0.5, 1) * 0.5 + 0.5;
    let rows = sin((w.y * 10.0 + noise(uv, vec2f(4.0), 2) * 0.6) * TAU) * 0.5 + 0.5;
    var col = mix(p.shade, p.color, rows * 0.6 + strands * 0.4);
    col = mix(col, p.light, sstep(0.7, 1.0, strands) * 0.5);
    out.color = col;
    out.height = rows * 0.6 + strands * 0.4;
    out.rough = 0.82;`,
};

export const boards = {
  params: { color: '#8f6a45', grey: '#9c9182', weather: 0.45, count: 4.0, gap: 0.01, vertical: 0.0 },
  normalStrength: 2.0, ao: 1,
  wgsl: `
    let q = select(uv, uv.yx, p.vertical > 0.5);
    let pp = q.y * p.count; let id = floor(pp); let y = fract(pp);
    let off = hash(i32(id), 4);
    let gf = select(vec2f(3.0, p.count * 8.0), vec2f(p.count * 8.0, 3.0), p.vertical > 0.5);
    let sf = select(vec2f(2.0, p.count * 20.0), vec2f(p.count * 20.0, 2.0), p.vertical > 0.5);
    let grain = fbm(uv, gf, 4, 0.5, i32(id) + 2) * 0.5 + 0.5;
    let streak = noise(uv, sf, i32(id) + 9) * 0.5 + 0.5;
    let g = p.gap * p.count;
    let seam = select(sstep(0.0, g, y) * sstep(1.0, 1.0 - g, y), 1.0, p.gap <= 0.0);
    let grey = sstep(1.0 - p.weather, 1.0, fbm(uv, vec2f(2.0), 3, 0.5, 11) * 0.5 + 0.5 + streak * 0.2);
    var col = p.color * (0.85 + (off - 0.5) * 0.3 + grain * 0.2);
    col = mix(col, p.grey, grey * 0.8);
    out.color = col * (0.45 + seam * 0.55);
    out.height = seam * (0.7 + grain * 0.3);
    out.rough = 0.88 + grey * 0.06;`,
};

export const paintedBoards = {
  params: { paint: '#3f7a7e', under: '#7a5a3c', peel: 0.35, count: 5.0, gap: 0.012 },
  normalStrength: 1.8, ao: 1,
  wgsl: `
    let pp = uv.y * p.count; let id = floor(pp); let y = fract(pp);
    let grain = fbm(uv, vec2f(3.0, p.count * 8.0), 4, 0.5, i32(id) + 3) * 0.5 + 0.5;
    let g = p.gap * p.count;
    let seam = sstep(0.0, g, y) * sstep(1.0, 1.0 - g, y);
    let flake = fbm(warp(uv, vec2f(4.0), 0.05, 6), vec2f(6.0), 5, 0.55, 7) * 0.5 + 0.5;
    let edgeWear = (1.0 - seam) * 0.3;
    let bare = sstep(1.0 - p.peel, 1.05 - p.peel, flake + edgeWear);
    let fade = fbm(uv, vec2f(2.0), 3, 0.5, 12) * 0.5 + 0.5;
    var paint = p.paint * (0.8 + fade * 0.35);
    var wood = p.under * (0.75 + grain * 0.35);
    var col = mix(paint, wood, bare);
    out.color = col * (0.5 + seam * 0.5);
    out.height = seam * (0.6 + (1.0 - bare) * 0.25 + grain * 0.15);
    out.rough = mix(0.62, 0.9, bare);`,
};

export const masonry = {
  params: { color: '#e6ddcc', stain: '#a69a86', rows: 8.0, columns: 4.0, mortar: 0.025, grime: 0.3 },
  normalStrength: 1.4, ao: 1,
  wgsl: `
    let row = floor(uv.y * p.rows);
    let shifted = vec2f(uv.x * p.columns + row * 0.5, uv.y * p.rows);
    let cell = fract(shifted);
    let id = floor(shifted);
    let mx = p.mortar * p.columns; let my = p.mortar * p.rows;
    let joint = sstep(0.0, mx, cell.x) * sstep(1.0, 1.0 - mx, cell.x) * sstep(0.0, my, cell.y) * sstep(1.0, 1.0 - my, cell.y);
    let tone = hash(i32(id.x) + 31, i32(id.y));
    let n = fbm(uv, vec2f(8.0), 4, 0.5, 2) * 0.5 + 0.5;
    let streak = fbm(uv, vec2f(6.0, 1.0), 3, 0.5, 5) * 0.5 + 0.5;
    var col = p.color * (0.92 + tone * 0.1 + n * 0.06);
    col = mix(col, p.stain, sstep(1.0 - p.grime, 1.0, streak * 0.7 + (1.0 - uv.y) * 0.3) * 0.6);
    out.color = col * (0.72 + joint * 0.28);
    out.height = joint * (0.8 + n * 0.2);
    out.rough = 0.86;`,
};

export const ironwork = {
  params: { color: '#2d2a28', rust: '#7a4a2c', rustAmount: 0.25 },
  normalStrength: 1.2,
  wgsl: `
    let n = fbm(uv, vec2f(6.0), 5, 0.5, 1) * 0.5 + 0.5;
    let pits = noise(uv, vec2f(64.0), 4) * 0.5 + 0.5;
    let rust = sstep(1.0 - p.rustAmount, 1.05 - p.rustAmount * 0.5, n + pits * 0.15);
    var col = mix(p.color * (0.9 + pits * 0.2), p.rust, rust);
    out.color = col;
    out.height = pits * 0.3 + rust * 0.4;
    out.rough = mix(0.45, 0.9, rust) + pits * 0.08;
    out.metal = 0.0;`,
};

export const glass = {
  params: { color: '#e9e2cf', soot: '#6b6155', sootAmount: 0.3 },
  normalStrength: 0.4,
  wgsl: `
    let n = fbm(uv, vec2f(3.0), 4, 0.5, 2) * 0.5 + 0.5;
    let s = sstep(1.0 - p.sootAmount, 1.0, n * 0.6 + (1.0 - uv.y) * 0.5);
    out.color = mix(p.color, p.soot, s * 0.6);
    out.height = n * 0.2;
    out.rough = 0.15 + s * 0.3;`,
};
