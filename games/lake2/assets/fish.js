// A freshwater fish of the lake, by species (components/fish.js: colors, pattern, build): a laterally flattened body of
// revolution, a forked or rounded tail, dorsal, anal and paired fins, eyes; dark back, pale belly and the species' marks
// (perch bars, trout spots, the char's orange belly and pale dots, the pike's oval blotches, the roach's silver).
// Origin at the body's center, head toward +Z, back up; real size from `length` (m). Params: species, length, seed.
import { SPECIES } from '../components/fish.js';

const lin = (h) => [1, 3, 5].map((i) => Math.pow(parseInt(h.slice(i, i + 2), 16) / 255, 2.2));
const mixc = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

export function build({ species = 'perch', length = 0.25, seed = 1 } = {}, kit) {
  const S = SPECIES[species], L = length, r = kit.noise.rng(seed), { fbm2 } = kit.noise;
  const deep = S.build.depth, slim = S.build.width;                 // body depth and width as fractions of length
  // profile along the body (u 0 tail .. 1 snout) -> half depth
  const prof = [[0, 0.018], [0.08, 0.026], [0.18, 0.05], [0.35, 0.085], [0.55, 0.1], [0.7, 0.097], [0.82, 0.084], [0.9, 0.066], [0.96, 0.042], [1, 0.01]];
  const body = kit.lathe(prof.map(([u, h]) => [h / 0.1 * deep * L * 0.5, (u - 0.5) * L]), { segments: 18 }).rotate(90, 0, 0);   // along +Z
  body.deform(([x, y, z]) => [x * slim / deep, y + (y < 0 ? 0.08 : 0) * y, z]);   // flattened, belly a touch fuller
  const back = lin(S.colors.back), side = lin(S.colors.side), belly = lin(S.colors.belly), mark = lin(S.colors.mark || S.colors.back), fin = lin(S.colors.fin);
  const maxH = deep * L * 0.5;
  body.colorize((q) => {
    const u = q[2] / L + 0.5, v = q[1] / maxH;                    // along, up
    let c = v > 0.35 ? mixc(side, back, Math.min(1, (v - 0.35) / 0.5)) : v < -0.25 ? mixc(side, belly, Math.min(1, (-0.25 - v) / 0.4)) : side;
    const n = fbm2(q[2] * 60 / L * 0.25, q[1] * 60 / L * 0.25 + q[0] * 9, { seed: seed + 3 }) * 0.5 + 0.5;
    if (S.pattern === 'bars' && v > -0.25 && u > 0.2 && u < 0.8 && Math.sin(u * 38) > 0.35) c = mixc(c, mark, 0.75);
    if (S.pattern === 'spots' && v > -0.3 && n > 0.66) c = mixc(c, n > 0.8 && v < 0.3 ? lin('#a83020') : mark, 0.85);
    if (S.pattern === 'dots' && v > -0.35 && v < 0.6 && n > 0.7) c = mixc(c, lin('#f0e8d8'), 0.6);
    if (S.pattern === 'blotch' && v > -0.3 && v < 0.75 && n > 0.62) c = mixc(c, lin('#d8d4a0'), 0.55);
    if (u > 0.82 && v > -0.1) c = mixc(c, back, 0.35);              // the head darker
    if (S.pattern === 'silver') { const g = 0.9 + 0.2 * Math.sin(q[2] * 400 + q[1] * 300); c = c.map((x) => x * g); }
    return c;
  });
  const fins = new kit.Mesh();
  const plate = (pts, th) => kit.extrude(pts, th).translate(0, 0, -th / 2).rotate(0, 90, 0);   // a flat fin in the YZ plane
  const tz = -L * 0.5, th = Math.max(0.0015, L * 0.006);
  const tail = S.build.tail === 'round'
    ? [[0, 0], [-L * 0.1, L * 0.07], [-L * 0.17, L * 0.06], [-L * 0.19, 0], [-L * 0.17, -L * 0.06], [-L * 0.1, -L * 0.07]]
    : [[0, 0], [-L * 0.14, L * 0.1], [-L * 0.17, L * 0.09], [-L * 0.11, 0], [-L * 0.17, -L * 0.09], [-L * 0.14, -L * 0.1]];
  fins.merge(plate(tail.map(([z, y]) => [z + L * 0.02, y]), th).translate(0, 0, tz));
  const dz = S.build.dorsal, dh = maxH;                              // dorsal fin(s)
  fins.merge(plate([[L * (dz - 0.12), 0], [L * (dz - 0.08), L * 0.09], [L * (dz + 0.08), L * 0.05], [L * (dz + 0.12), 0]], th).translate(0, dh * 0.82, 0));
  if (S.build.adipose) fins.merge(plate([[-L * 0.3, 0], [-L * 0.27, L * 0.025], [-L * 0.24, 0]], th).translate(0, dh * 0.55, 0));
  fins.merge(plate([[-L * 0.28, 0], [-L * 0.24, -L * 0.06], [-L * 0.14, -L * 0.04], [-L * 0.12, 0]], th).translate(0, -dh * 0.7, 0));   // anal fin
  for (const s of [-1, 1]) {                                         // pectoral and pelvic fins, angled out
    fins.merge(plate([[0, 0], [-L * 0.09, -L * 0.03], [-L * 0.07, L * 0.01]], th).rotate(0, 0, s * 35).translate(s * slim * L * 0.22, -dh * 0.4, L * 0.22));
    fins.merge(plate([[0, 0], [-L * 0.07, -L * 0.03], [-L * 0.05, 0.004]], th).rotate(0, 0, s * 25).translate(s * slim * L * 0.2, -dh * 0.75, L * 0.0));
  }
  fins.colorize((q) => mixc(fin, back, Math.max(0, Math.min(1, q[1] / maxH - 0.3)) * 0.5));
  const eyes = new kit.Mesh();
  for (const s of [-1, 1]) eyes.merge(kit.sphere(L * 0.017, { widthSegments: 8, heightSegments: 6 }).scale(0.5, 1, 1).translate(s * slim * L * 0.27, maxH * 0.22, L * 0.41));
  eyes.colorize(() => [0.06, 0.05, 0.04]);
  body.merge(fins, eyes);
  return { parts: [{ mesh: body, material: { name: 'fish ' + species, color: '#ffffff', roughness: 0.26, metallic: S.pattern === 'silver' ? 0.25 : 0.08, doubleSided: true } }] };
}
