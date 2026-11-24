import { trimSheet, trimWGSL } from '../../../tools/mesh/trim.js';

export const WOOD_TRIM = trimSheet({ resolution: 1024, meters: 0.6, strips: [
  { name: 'face', size: 6 },
  { name: 'edge', size: 2 },
  { name: 'bevel', size: 1 },
  { name: 'end', size: 2, mode: 'scale' },
] });

export const woodTrim = {
  params: { color: '#9a7048', wear: '#c9a77c', dark: '#3b2716' },
  normalStrength: 2,
  functions: trimWGSL(WOOD_TRIM),
  wgsl: `
    let f = trim(uv, TRIM_FACE); let e = trim(uv, TRIM_EDGE); let b = trim(uv, TRIM_BEVEL); let n = trim(uv, TRIM_END);
    let grain = fbm(vec2f(uv.x, uv.y * 0.2), vec2f(3.0, 1.0), 5, 0.55, 3) * 0.5 + 0.5;
    let fine = fbm(uv, vec2f(48.0, 4.0), 3, 0.5, 9) * 0.5 + 0.5;
    var col = p.color * (0.78 + grain * 0.3) * (0.92 + fine * 0.12);
    var h = 0.5 + (fine - 0.5) * 0.2;
    var r = 0.62 + fine * 0.1;
    if (e.z > 0.0) { col = col * 0.92; h = 0.5 + (fine - 0.5) * 0.3; }
    if (b.z > 0.0) { let worn = sstep(0.55, 0.9, fbm(uv, vec2f(12.0, 1.0), 3, 0.5, 17) * 0.5 + 0.5); col = mix(col * 1.05, p.wear, worn * 0.8); h = 0.5 + (0.5 - abs(b.y - 0.5)) * 0.4; r = 0.55; }
    if (n.z > 0.0) { let w = worley(uv, vec2f(16.0, 4.0), 5, 1.0); let rings = sin(length(vec2f(fract(uv.x * 2.0) - 0.5, n.y - 0.5)) * 60.0 + grain * 6.0) * 0.5 + 0.5; col = mix(p.dark, p.color, 0.45 + rings * 0.3) * (0.85 + w.x * 0.3); h = 0.45 + rings * 0.1; r = 0.8; }
    out.color = col; out.height = h; out.rough = r;
  `,
};
