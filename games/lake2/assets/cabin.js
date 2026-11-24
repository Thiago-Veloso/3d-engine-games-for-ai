// Fisherman's cabin: 5.2 x 4.2 m, one room, gable roof of cedar shakes, lap-sided walls with a door and four windows cut by
// mesh booleans (kit.csg) and unwrapped (kit.unwrap), plank lining and floor inside, a porch under a lean-to roof, a stone
// skirt, a stovepipe. The door leaf is its own asset (door.js). Origin at the base center, front (door) facing +Z.
// Exports DIM (sizes the game reads to place the door, furniture and lights). Params: seed, weathered (0..1).
import { tex } from '../textures/tex.js';
import { grain, board, uvFrom } from '../components/wood.js';

export const DIM = {
  W: 5.2, D: 4.2, T: 0.14, FY: 0.5, WH: 2.5, PITCH: 35, PD: 1.7,
  door: { x: -0.9, w: 0.95, h: 2.05 },
  get EY() { return this.FY + this.WH; },
};

export async function build({ seed = 1, weathered = 0.5 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const { W, D, T, FY, WH, PD } = DIM, EY = FY + WH;
  const p = (DIM.PITCH * Math.PI) / 180, TP = Math.tan(p);
  const RU = EY + (D / 2) * TP;                                  // ridge height on the underside line
  const P = { siding: [], lining: [], trim: [], floor: [], deck: [], shakes: [], boards: [], stone: [], glass: [], shutter: [], iron: [] };
  const put = (k, m) => { P[k].push(m); return m; };
  const B = (w, h, d, rad = 0) => kit.box(w, h, d, { radius: rad, segments: 1, base: true });
  const Wd = (w, h, d, x, y, z, rad = 0.01) => board(kit, r, w, h, d, x, y, z, { radius: rad });

  // ---------- walls (built in wall-local space: X along the wall, Y up from the floor, +Z outward), openings cut by csg ----------
  const D2 = D / 2, W2 = W / 2;
  const walls = [
    { name: 'front', len: W, tf: (m) => m.translate(0, FY, D2 - T / 2), holes: [{ door: true, cx: DIM.door.x, w: DIM.door.w, y0: 0, h: DIM.door.h }, { cx: 1.15, w: 0.9, y0: 0.9, h: 1.0, shutters: true }] },
    { name: 'back', len: W, tf: (m) => m.rotate(0, 180, 0).translate(0, FY, -D2 + T / 2), holes: [{ cx: -0.6, w: 1.1, y0: 0.95, h: 0.9 }] },
    { name: 'left', len: D - 2 * T, tf: (m) => m.rotate(0, -90, 0).translate(-W2 + T / 2, FY, 0), holes: [{ cx: 0.1, w: 0.8, y0: 0.95, h: 0.9 }] },
    { name: 'right', len: D - 2 * T, tf: (m) => m.rotate(0, 90, 0).translate(W2 - T / 2, FY, 0), holes: [{ cx: 0.0, w: 0.8, y0: 0.95, h: 0.9 }] },
  ];
  const jobs = [];
  for (const wdef of walls) {
    const L = wdef.len;
    const cutters = (depth) => wdef.holes.map((h) => B(h.w, h.h + (h.door ? 0.3 : 0), depth).translate(h.cx, h.y0 - (h.door ? 0.3 : 0), 0));
    // outside: siding from 15 cm below the floor to the eaves; inside: a 2 cm lining 1 cm off the inner face
    const outer = B(L, WH + 0.15, T).translate(0, -0.15, 0);
    const inner = B(L - (wdef.name === 'front' || wdef.name === 'back' ? 2 * T : 0) - 0.02, WH, 0.02).translate(0, 0, -T / 2 - 0.011);
    jobs.push(kit.csg.subtract(outer, ...cutters(T + 0.4), { split: true }).then(async ({ a, b }) => {
      put('siding', wdef.tf(await kit.unwrap(a, { layout: 'tile' })));
      put('trim', wdef.tf(await kit.unwrap(b, { layout: 'tile' })));
    }));
    jobs.push(kit.csg.subtract(inner, ...cutters(0.3)).then(async (m) => put('lining', wdef.tf((await kit.unwrap(m, { layout: 'tile' })).uvScale(1, 0.3)))));
    // trims, frames, glass, sills and shutters of each opening
    for (const h of wdef.holes) {
      const x0 = h.cx - h.w / 2, x1 = h.cx + h.w / 2, zo = T / 2;
      const out = (m) => put('trim', wdef.tf(m));
      out(Wd(0.11, h.h + 0.11, 0.04, x0 - 0.055, h.y0, zo + 0.02));
      out(Wd(0.11, h.h + 0.11, 0.04, x1 + 0.055, h.y0, zo + 0.02));
      out(Wd(h.w + 0.34, 0.11, 0.045, h.cx, h.y0 + h.h, zo + 0.02));       // head trim with a little drip edge
      if (h.door) { out(Wd(h.w + 0.2, 0.05, T + 0.06, h.cx, -0.05, 0)); continue; }  // threshold
      out(Wd(h.w + 0.26, 0.05, T + 0.12, h.cx, h.y0 - 0.05, 0.03));           // sill, sticking out
      // sash: frame, a cross of muntins, four panes of glass
      const fz = 0.0, fw = 0.05;
      const sash = [Wd(h.w, fw, 0.06, h.cx, h.y0, fz), Wd(h.w, fw, 0.06, h.cx, h.y0 + h.h - fw, fz),
        Wd(fw, h.h, 0.06, x0 + fw / 2, h.y0, fz), Wd(fw, h.h, 0.06, x1 - fw / 2, h.y0, fz),
        Wd(0.03, h.h, 0.04, h.cx, h.y0, fz), Wd(h.w, 0.03, 0.04, h.cx, h.y0 + h.h / 2 - 0.015, fz)];
      sash.forEach((m) => out(m));
      put('glass', wdef.tf(kit.box(h.w - 0.04, h.h - 0.04, 0.006, { base: true }).translate(h.cx, h.y0 + 0.02, fz)));
      if (h.shutters) for (const s of [-1, 1]) {                                // two board shutters, opened against the wall
        const sx = s < 0 ? x0 - 0.13 - h.w / 4 : x1 + 0.13 + h.w / 4;
        const leaf = new kit.Mesh();
        for (let i = 0; i < 3; i++) leaf.merge(board(kit, r, h.w / 6 - 0.006, h.h, 0.025, sx - h.w / 6 + i * h.w / 6, h.y0, zo + 0.045, { radius: 0.005 }));
        leaf.merge(board(kit, r, h.w / 2 - 0.04, 0.09, 0.02, sx, h.y0 + 0.15, zo + 0.068), board(kit, r, h.w / 2 - 0.04, 0.09, 0.02, sx, h.y0 + h.h - 0.24, zo + 0.068));
        put('shutter', wdef.tf(leaf));
      }
    }
  }
  await Promise.all(jobs);

  // corner boards
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    put('trim', Wd(0.12, WH + 0.15, 0.04, sx * (W2 - 0.04), FY - 0.15, sz * (D2 + 0.02)));
    put('trim', Wd(0.04, WH + 0.15, 0.12, sx * (W2 + 0.02), FY - 0.15, sz * (D2 - 0.04)));
  }

  // gables: siding triangles on the side walls (outside), lining triangles inside
  const rise = D2 * TP;
  for (const s of [-1, 1]) {
    const tri = (w, h, depth) => kit.extrude([[-w, 0], [w, 0], [0, h]], depth);
    const g = tri(D2 + 0.02, rise + 0.02 * TP, T).rotate(0, 90, 0).translate(s > 0 ? W2 - T : -W2, EY, 0);
    put('siding', await kit.unwrap(g, { layout: 'tile' }));
    const gi = tri(D2 - T, (D2 - T) * TP, 0.02).rotate(0, 90, 0).translate(s > 0 ? W2 - T - 0.031 : -W2 + T + 0.011, EY, 0);
    put('lining', (await kit.unwrap(gi, { layout: 'tile' })).uvScale(1, 0.3));
  }

  // floor (boards inside), sills on the stone skirt
  const floor = kit.box(W - 2 * T, 0.05, D - 2 * T, { base: true }).translate(0, FY - 0.05, 0);
  put('floor', uvFrom(floor, (q) => [q[0] / 1.2, q[2] / 3.6]));
  for (const s of [-1, 1]) put('trim', Wd(W + 0.04, 0.16, 0.16, 0, FY - 0.31, s * (D2 - 0.06)));
  // stone skirt under the walls: from below the ground to the sill
  for (const [w, d, x, z] of [[W + 0.08, 0.3, 0, D2 - 0.1], [W + 0.08, 0.3, 0, -D2 + 0.1], [0.3, D - 0.4, W2 - 0.1, 0], [0.3, D - 0.4, -W2 + 0.1, 0]]) {
    put('stone', await kit.unwrap(kit.box(w, FY + 0.15, d, { radius: 0.04, segments: 2, base: true }).translate(x, -0.45, z), { layout: 'tile' }));
  }

  // ---------- roof: two slabs (shakes over boards), fascia, ridge cap; uvs of the shakes run down the slope ----------
  const OH = { front: 0.14, back: 0.45 }, OS = 0.4;                // overhangs: eaves (front sits over the porch roof), gables
  const slab = (side, th, off, oh) => {                             // side +1 front (z > 0), -1 back
    const run = D2 + oh, L = run / Math.cos(p), y0 = EY - oh * TP;
    const m = kit.box(W + 2 * OS, th, L + 0.02);
    m.rotate(side * DIM.PITCH, 0, 0);
    const mz = side * run / 2, my = (y0 + RU) / 2, nz = side * Math.sin(p), ny = Math.cos(p);
    return m.translate(0, my + ny * (off + th / 2), mz + nz * (off + th / 2));
  };
  for (const [side, oh] of [[1, OH.front], [-1, OH.back]]) {
    // the shake layer: uv u along the ridge, v the distance down the slope from the ridge (rows run along the eaves)
    put('shakes', uvFrom(slab(side, 0.06, 0.04, oh), (q) => [q[0], (RU - q[1]) / Math.sin(p)]));
    put('boards', uvFrom(slab(side, 0.04, 0, oh), (q, n) => (Math.abs(n[1]) > 0.5 ? [q[0], q[2]] : [q[0], q[1]])));
    // fascia board along the eave, and bargeboards along the gables
    const run = D2 + oh, ey = EY - oh * TP;
    put('trim', Wd(W + 2 * OS + 0.04, 0.16, 0.035, 0, ey - 0.08, side * (run + 0.02)));
    for (const s of [-1, 1]) {
      const L = run / Math.cos(p) + 0.05;
      put('trim', board(kit, r, 0.035, 0.18, L, 0, -0.09, 0, { base: false, rotate: [side * DIM.PITCH, 0, 0] }).translate(s * (W2 + OS + 0.0175), (ey + RU) / 2 + 0.04, side * run / 2));
    }
  }
  put('trim', Wd(W + 2 * OS + 0.04, 0.05, 0.22, 0, RU + 0.12, 0).rotate(0, 0, 0));          // ridge board
  for (const s of [-1, 1]) put('shakes', uvFrom(kit.box(W + 2 * OS + 0.06, 0.035, 0.2).rotate(s * 40, 0, 0).translate(0, RU + 0.16, s * 0.07), (q) => [q[0], q[2] * 4]));

  // interior: a ridge beam and two tie beams (rough-hewn logs), the top plates
  const log = (len, rad, x, y, z, rot) => kit.cylinder(rad, len, { segments: 10, center: true }).rotate(...rot).translate(x, y, z);
  put('trim', grain(kit, r, log(W - 2 * T, 0.09, 0, RU - 0.05, 0, [0, 0, 90])));
  for (const x of [-1.25, 1.25]) put('trim', grain(kit, r, log(D - 2 * T, 0.08, x, EY - 0.02, 0, [90, 0, 0])));
  for (const s of [-1, 1]) put('trim', Wd(W - 2 * T, 0.1, 0.12, 0, EY - 0.1, s * (D2 - T - 0.06)));

  // ---------- porch: deck on joists and posts, two steps, a lean-to roof of shakes on two posts and a beam ----------
  const deckZ0 = D2, deckZ1 = D2 + PD;
  for (let i = 0, n = Math.round(W / 0.15); i < n; i++) {                    // deck boards across, small gaps
    const x = -W2 + (i + 0.5) * (W / n);
    put('deck', board(kit, r, W / n - 0.012, 0.035, PD - 0.02, x, FY - 0.035, (deckZ0 + deckZ1) / 2, { tone: [0.8, 1.05] }));
  }
  for (const s of [-1, 0, 1]) put('trim', Wd(0.08, 0.16, PD, s * (W2 - 0.1), FY - 0.2, (deckZ0 + deckZ1) / 2));
  put('trim', Wd(W, 0.18, 0.05, 0, FY - 0.21, deckZ1 + 0.02));                // rim joist
  for (const x of [-W2 + 0.12, W2 - 0.12, 0]) put('trim', Wd(0.14, FY + 0.3, 0.14, x, -0.3, deckZ1 - 0.08));
  const stepW = 1.4, sx = DIM.door.x;
  put('deck', Wd(stepW, 0.04, 0.3, sx, FY * 2 / 3 - 0.04, deckZ1 + 0.17));
  put('deck', Wd(stepW, 0.04, 0.3, sx, FY / 3 - 0.04, deckZ1 + 0.45));
  for (const s of [-1, 1]) put('trim', board(kit, r, 0.05, 0.25, 0.75, sx + s * (stepW / 2 - 0.04), FY / 3 - 0.16, deckZ1 + 0.3, { rotate: null }));
  // lean-to roof: from under the front eave down to the porch edge at 10 degrees
  const pp = (10 * Math.PI) / 180, py0 = EY - 0.2, prun = PD + 0.25, pL = prun / Math.cos(pp);
  const pslab = (th, off) => kit.box(W + 0.3, th, pL).rotate(10, 0, 0).translate(0, py0 - prun / 2 * Math.tan(pp) + Math.cos(pp) * (off + th / 2), D2 + prun / 2 + Math.sin(pp) * (off + th / 2));
  put('shakes', uvFrom(pslab(0.05, 0.04), (q) => [q[0], (q[2] - D2) / Math.cos(pp) + 0.13]));
  put('boards', uvFrom(pslab(0.04, 0), (q, n) => (Math.abs(n[1]) > 0.5 ? [q[0], q[2]] : [q[0], q[1]])));
  const beamY = py0 - (PD - 0.08) * Math.tan(pp) - 0.15;
  put('trim', Wd(W + 0.1, 0.15, 0.13, 0, beamY, deckZ1 - 0.08));
  for (const x of [-W2 + 0.12, W2 - 0.12]) put('trim', Wd(0.13, beamY - FY, 0.13, x, FY, deckZ1 - 0.08));
  put('trim', Wd(W + 0.32, 0.12, 0.03, 0, py0 - prun * Math.tan(pp) - 0.1, D2 + prun + 0.02));   // porch fascia

  // ---------- stovepipe through the back slab, with a rain cap; hardware ----------
  const pipeX = -1.75, pipeZ = -1.35, pipeTop = RU + 0.9;
  put('iron', kit.cylinder(0.075, pipeTop - (FY + 0.8), { segments: 14 }).translate(pipeX, FY + 0.8, pipeZ));
  put('iron', kit.cylinder(0.16, 0.05, { segments: 14, radiusTop: 0.02 }).translate(pipeX, pipeTop + 0.08, pipeZ));
  put('iron', kit.cylinder(0.14, 0.04, { segments: 14 }).translate(pipeX, EY + (D2 + pipeZ) * TP + 0.02, pipeZ)); // flashing collar

  // weathering: darker siding and trim low on the walls (splash and damp)
  const grime = (m) => m.colorize((q) => { const k = Math.min(1, Math.max(0, (q[1] - FY + 0.15) / 0.9)); const s = 0.62 + 0.38 * k; return [s, s * 0.98, s * 0.95]; });
  P.siding.forEach(grime);

  const join = (k) => kit.Mesh.merge(...P[k]);
  const wv = Math.min(1, Math.max(0, weathered));
  const parts = [
    { mesh: join('siding'), material: { name: 'cabin siding', texture: tex(kit, 'siding', { color: '#5c4431', grey: '#6e6a62', weathered: 0.3 + 0.4 * wv }, 3), scale: 1.25 } },
    { mesh: join('lining'), material: { name: 'cabin lining', texture: tex(kit, 'planks', { color: '#94806a', plankCount: 4, weathered: 0.1, variation: 0.22, gap: 0.006 }, 4), scale: 0.72, roughness: 1.3 } },
    { mesh: join('trim'), material: { name: 'cabin trim', texture: tex(kit, 'planks', { color: '#8a7058', weathered: 0.3 + 0.3 * wv, plankCount: 4 }, 5), scale: 1 } },
    { mesh: join('floor'), material: { name: 'cabin floor', texture: tex(kit, 'planks', { color: '#7a5634', plankCount: 6, weathered: 0.08, knots: 0.8 }, 6), scale: 1 } },
    { mesh: join('deck'), material: { name: 'porch deck', texture: tex(kit, 'planks', { color: '#7e6a54', weathered: 0.5 + 0.3 * wv, plankCount: 4 }, 7), scale: 1 } },
    { mesh: join('shakes'), material: { name: 'roof shakes', texture: tex(kit, 'shingles', { color: '#5a4a3e', mossAmount: 0.25 + 0.25 * wv }, 2), scale: 1.6 } },
    { mesh: join('boards'), material: { name: 'roof boards', texture: tex(kit, 'planks', { color: '#8a6a48', plankCount: 5, weathered: 0.1 }, 8), scale: 1.1 } },
    { mesh: join('stone'), material: { name: 'cabin stones', texture: tex(kit, 'stones', {}, 2), scale: 1.1 } },
    { mesh: join('glass'), material: { name: 'window glass', color: '#e2ece6', roughness: 0.0, transmission: 0.92, ior: 1.5, thickness: 0.003, castShadow: false } },
    { mesh: join('shutter'), material: { name: 'shutters', texture: tex(kit, 'planks', { color: '#4c5a4a', weathered: 0.35, plankCount: 4 }, 9), scale: 1 } },
    { mesh: join('iron'), material: { name: 'stovepipe', texture: tex(kit, 'iron', { rustAmount: 0.35 }), scale: 0.6 } },
  ];

  // colliders: a solid floor (and porch, steps), walls with the doorway left open, porch posts
  const dx0 = DIM.door.x - DIM.door.w / 2, dx1 = DIM.door.x + DIM.door.w / 2;
  const collider = [
    { type: 'box', size: [W, FY, D], walkable: true, name: 'cabin floor', surface: 'wood' },
    { type: 'box', size: [W, FY, PD], center: [0, 0, D2 + PD / 2], walkable: true, name: 'porch', surface: 'wood' },
    { type: 'box', size: [stepW, FY * 2 / 3, 0.3], center: [sx, 0, deckZ1 + 0.15], walkable: true, surface: 'wood' },
    { type: 'box', size: [stepW, FY / 3, 0.3], center: [sx, 0, deckZ1 + 0.45], walkable: true, surface: 'wood' },
    { type: 'box', size: [W, WH, T], center: [0, FY, -D2 + T / 2], name: 'wall back' },
    { type: 'box', size: [T, WH, D], center: [-W2 + T / 2, FY, 0], name: 'wall left' },
    { type: 'box', size: [T, WH, D], center: [W2 - T / 2, FY, 0], name: 'wall right' },
    { type: 'box', size: [dx0 + W2, WH, T], center: [(-W2 + dx0) / 2, FY, D2 - T / 2], name: 'wall front left' },
    { type: 'box', size: [W2 - dx1, WH, T], center: [(dx1 + W2) / 2, FY, D2 - T / 2], name: 'wall front right' },
    { type: 'box', size: [dx1 - dx0, WH - DIM.door.h, T], center: [DIM.door.x, FY + DIM.door.h, D2 - T / 2], name: 'lintel' },
    ...[-W2 + 0.12, W2 - 0.12].map((x) => ({ type: 'box', size: [0.14, beamY - FY, 0.14], center: [x, FY, deckZ1 - 0.08] })),
  ];
  return { parts, collider };
}
