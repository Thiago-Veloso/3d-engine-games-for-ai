// Fisherman's cabin: 5 x 4 m, one floor, gable roof, red door, porch with steps, stone chimney, props.
// Origin at the base center, front (door) facing +Z. weathered 0..1 drives grey wood and grime.
export function build({ seed = 1, weathered = 0.6 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const { smoothstep, clamp } = kit.math;
  const W = 5, D = 4, T = 0.14;               // footprint and wall thickness
  const FY = 0.45, WH = 2.4, EY = FY + WH;    // floor height, wall height, eave height
  const PITCH = 34, TA = Math.tan(PITCH * Math.PI / 180);
  const RISE = (D / 2) * TA, RY = EY + RISE;  // ridge height (underside line)
  const DOOR_X = -0.75;
  const wv = clamp(weathered, 0, 1);

  const P = { walls: [], trim: [], door: [], glass: [], amber: [], metal: [], stone: [], roof: [], deck: [], bark: [], barrel: [] };
  const B = (w, h, d, rad = 0.012) => kit.box(w, h, d, { radius: rad, segments: 1 });
  const at = (m, x, y, z) => m.translate(x, y, z);
  const add = (k, m) => { P[k].push(m); return m; };

  // Wooden piece: UVs follow its longest axis and pick one of the 4 planks of the texture tile, so each piece reads as one board with its own tone.
  const grain = (m) => {
    const b = m.bounds(), size = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
    const la = size.indexOf(Math.max(...size)), k = r.int(0, 3), vo = r.range(0, 10);
    for (let i = 0; i < m.vertexCount; i++) {
      const n = [0, 1, 2].map((a) => Math.abs(m.n[i * 3 + a])), na = n.indexOf(Math.max(...n));
      const ax = na !== la ? 3 - na - la : (la + 1) % 3, alt = na !== la ? la : (la + 2) % 3;
      const f = (m.p[i * 3 + ax] - b.min[ax]) / (size[ax] || 1);
      m.uv[i * 2] = (k + clamp(f, 0.04, 0.96)) / 4;
      m.uv[i * 2 + 1] = vo + m.p[i * 3 + alt] / 3.2;
    }
    const t = r.range(0.84, 1.08), g = t * r.range(0.97, 1.01), bl = t * r.range(0.94, 1);
    return m.colorize(() => [t, g, bl]);
  };
  const Wd = (w, h, d, rad = 0.012) => grain(B(w, h, d, rad));
  const board = (len, bw, th, rad = 0.008) => Wd(len, th, bw, rad);

  // ---------- walls with openings (built in wall-local space: X along the wall, Y up from the floor, +Z outward) ----------
  const sides = [
    { // front
      tf: (m) => m.translate(0, FY, D / 2 - T / 2), len: W,
      holes: [{ type: 'door', cx: DOOR_X, w: 0.95, y0: 0, h: 2.05 }, { type: 'window', cx: 1.35, w: 0.85, y0: 0.95, h: 0.95, shutters: true }],
    },
    { // back (local x = -world x)
      tf: (m) => m.rotate(0, 180, 0).translate(0, FY, -D / 2 + T / 2), len: W,
      holes: [{ type: 'window', cx: 0.9, w: 0.8, y0: 0.95, h: 0.9 }],
    },
    { // right (+X), local x = -world z
      tf: (m) => m.rotate(0, 90, 0).translate(W / 2 - T / 2, FY, 0), len: D - 2 * T, gable: true,
      holes: [{ type: 'window', cx: -0.95, w: 0.7, y0: 0.95, h: 0.85 }],
    },
    { // left (-X), local x = world z
      tf: (m) => m.rotate(0, -90, 0).translate(-W / 2 + T / 2, FY, 0), len: D - 2 * T, gable: true,
      holes: [{ type: 'window', cx: 0.55, w: 0.8, y0: 0.95, h: 0.9 }],
    },
  ];

  for (const s of sides) {
    const L = {};
    const put = (k, m) => { (L[k] = L[k] || []).push(m); return m; };
    const seg = (x0, x1, y0, y1) => { if (x1 - x0 > 1e-3 && y1 - y0 > 1e-3) put('walls', kit.box(x1 - x0, y1 - y0, T).translate((x0 + x1) / 2, (y0 + y1) / 2, 0)); };
    const holes = s.holes.map((h) => ({ ...h, x0: h.cx - h.w / 2, x1: h.cx + h.w / 2, y1: h.y0 + h.h })).sort((a, b) => a.x0 - b.x0);
    let x = -s.len / 2;
    for (const h of holes) { seg(x, h.x0, 0, WH); seg(h.x0, h.x1, 0, h.y0); seg(h.x0, h.x1, h.y1, WH); x = h.x1; }
    seg(x, s.len / 2, 0, WH);
    if (s.gable) put('walls', kit.extrude([[-D / 2, WH], [D / 2, WH], [0, WH + RISE - 0.02]], T).translate(0, 0, -T / 2));
    // base board (water table) along the wall foot
    put('trim', at(Wd(s.len + (s.gable ? 0 : 0.02), 0.2, 0.04), 0, 0.1, T / 2 + 0.02));

    for (const h of holes) {
      const zo = T / 2;
      // inner reveal lining
      put('trim', at(Wd(0.03, h.h, T + 0.01, 0.004), h.x0 + 0.015, h.y0 + h.h / 2, 0));
      put('trim', at(Wd(0.03, h.h, T + 0.01, 0.004), h.x1 - 0.015, h.y0 + h.h / 2, 0));
      put('trim', at(Wd(h.w, 0.03, T + 0.01, 0.004), h.cx, h.y1 - 0.015, 0));
      // outer casing
      put('trim', at(Wd(0.1, h.h + (h.type === 'door' ? 0.1 : 0.16), 0.05), h.x0 - 0.05, h.y0 + h.h / 2 + (h.type === 'door' ? 0.05 : 0), zo + 0.025));
      put('trim', at(Wd(0.1, h.h + (h.type === 'door' ? 0.1 : 0.16), 0.05), h.x1 + 0.05, h.y0 + h.h / 2 + (h.type === 'door' ? 0.05 : 0), zo + 0.025));
      put('trim', at(Wd(h.w + 0.34, 0.11, 0.07), h.cx, h.y1 + 0.07, zo + 0.035));
      if (h.type === 'window') {
        put('trim', at(Wd(h.w, 0.03, T + 0.01, 0.004), h.cx, h.y0 + 0.015, 0));
        put('trim', at(Wd(h.w + 0.3, 0.045, 0.16), h.cx, h.y0 - 0.02, zo + 0.05));
        // glass, sash and muntins
        put('glass', at(kit.box(h.w - 0.04, h.h - 0.04, 0.01), h.cx, h.y0 + h.h / 2, 0.01));
        const sz = 0.03;
        put('trim', at(Wd(h.w - 0.04, 0.05, 0.04, 0.006), h.cx, h.y0 + 0.055, sz));
        put('trim', at(Wd(h.w - 0.04, 0.05, 0.04, 0.006), h.cx, h.y1 - 0.055, sz));
        put('trim', at(Wd(0.05, h.h - 0.06, 0.04, 0.006), h.x0 + 0.055, h.y0 + h.h / 2, sz));
        put('trim', at(Wd(0.05, h.h - 0.06, 0.04, 0.006), h.x1 - 0.055, h.y0 + h.h / 2, sz));
        put('trim', at(Wd(0.03, h.h - 0.1, 0.03, 0.005), h.cx, h.y0 + h.h / 2, sz));
        put('trim', at(Wd(h.w - 0.1, 0.03, 0.03, 0.005), h.cx, h.y0 + h.h / 2, sz));
        if (h.shutters) {
          // two board shutters, one swung a little open
          for (const sg of [-1, 1]) {
            const sw = h.w / 2 + 0.02, sh = h.h + 0.08;
            const m = shutter(sw, sh);
            const open = sg > 0 ? 12 + r.range(0, 10) : r.range(0, 4);
            m.translate(sg * sw / 2, 0, 0).rotate(0, sg * open, 0).translate(sg > 0 ? h.x1 + 0.1 : h.x0 - 0.1, h.y0 + h.h / 2, zo + 0.07);
            put('trim', m);
          }
        }
      } else {
        // door leaf: vertical boards, two battens and a brace, metal hinges and handle
        const dw = h.w - 0.02, dh = h.h - 0.02, dz = zo - 0.035;
        const leaf = kit.box(dw, dh, 0.045, { radius: 0.006, segments: 1 }).translate(h.cx, h.y0 + dh / 2 + 0.01, dz);
        put('door', leaf);
        for (const by of [0.3, dh - 0.3]) put('door', at(Wd(dw - 0.08, 0.13, 0.035), h.cx, h.y0 + by, dz + 0.04));
        const bl = Math.hypot(dw - 0.2, dh - 0.75);
        put('door', grain(B(0.12, bl, 0.03)).rotate(0, 0, -Math.atan2(dw - 0.2, dh - 0.75) * 180 / Math.PI).translate(h.cx, h.y0 + dh / 2, dz + 0.035));
        for (const by of [0.3, dh - 0.3]) put('metal', at(B(0.42, 0.045, 0.012, 0.004), h.x0 + 0.23, h.y0 + by, dz + 0.064));
        put('metal', at(kit.cylinder(0.012, 0.12, { segments: 6 }).rotate(90, 0, 0), h.x1 - 0.12, h.y0 + 1.0, dz + 0.02));
        put('metal', at(B(0.03, 0.16, 0.012, 0.004), h.x1 - 0.12, h.y0 + 1.0, dz + 0.03));
        put('trim', at(Wd(h.w + 0.1, 0.035, T + 0.06), h.cx, 0.0175, 0.02)); // threshold
      }
    }
    for (const k in L) for (const m of L[k]) add(k, s.tf(m));
  }

  // board shutter mesh (vertical boards with a cross batten), centered on its own origin
  function shutter(w, h) {
    const m = grain(kit.box(w, h, 0.035, { radius: 0.006, segments: 1 }));
    m.merge(at(Wd(w - 0.04, 0.09, 0.025), 0, h / 2 - 0.15, 0.028), at(Wd(w - 0.04, 0.09, 0.025), 0, -h / 2 + 0.15, 0.028));
    return m;
  }

  // corner boards
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add('trim', at(Wd(0.17, WH + 0.02, 0.17, 0.015), sx * (W / 2 - 0.065), FY + WH / 2, sz * (D / 2 - 0.065)));
  // top plates under the eaves (front and back)
  for (const sz of [-1, 1]) add('trim', at(Wd(W + 0.04, 0.14, 0.06), 0, EY - 0.07, sz * (D / 2 + 0.02)));
  // small vent in the left gable
  add('trim', at(Wd(0.06, 0.34, 0.34, 0.01).rotate(45, 0, 0), -W / 2 - 0.02, EY + RISE * 0.45, 0));

  // ---------- foundation ----------
  add('stone', at(kit.box(W + 0.1, FY + 0.18, D + 0.1, { radius: 0.04, segments: 1 }), 0, (FY + 0.18) / 2 - 0.18, 0));

  // ---------- roof: shingle slabs over a board soffit, barge and fascia boards, ridge cap ----------
  const OE = 0.42, OG = 0.38, RT = 0.06, ST = 0.03;            // eave and gable overhang, shingle and soffit thickness
  const SL = (D / 2 + OE) / Math.cos(PITCH * Math.PI / 180) + 0.02;
  const RW = W + 2 * OG;
  const ca = Math.cos(PITCH * Math.PI / 180), sa = Math.sin(PITCH * Math.PI / 180);
  for (const sg of [1, -1]) {
    // built for the front slope (ridge at z = 0, eave toward +Z), then turned 180 degrees for the back
    const slope = (m) => m.rotate(PITCH, 0, 0).translate(0, RY, 0);
    const ms = [
      ['trim', slope(kit.box(RW, ST, SL).translate(0, ST / 2, SL / 2))],
      ['roof', slope(kit.box(RW, RT, SL + 0.03, { radius: 0.01, segments: 1 }).translate(0, ST + RT / 2, (SL + 0.03) / 2))],
      ['trim', at(Wd(RW + 0.02, 0.17, 0.045), 0, RY - SL * sa + 0.01, SL * ca + 0.012)],
    ];
    for (const gx of [-1, 1]) ms.push(['trim', slope(Wd(0.05, 0.2, SL + 0.04).translate(gx * (RW / 2 + 0.025), ST + RT - 0.08, (SL + 0.04) / 2))]);
    for (const [k, m] of ms) add(k, sg < 0 ? m.rotate(0, 180, 0) : m);
  }
  add('trim', at(Wd(RW + 0.06, 0.15, 0.15, 0.02).rotate(45, 0, 0), 0, RY + (ST + RT) / ca, 0)); // ridge cap

  // ---------- chimney on the right gable ----------
  const CX = W / 2 + 0.3, CZ = -0.55;
  add('stone', at(kit.box(0.62, EY - 0.1 + 0.15, 0.85, { radius: 0.04, segments: 1 }), CX, (EY - 0.1 - 0.15) / 2, CZ));
  add('stone', at(kit.box(0.62, 0.3, 0.85, { radius: 0.04, segments: 1 }).deform(([x, y, z]) => { const k = (y + 0.15) / 0.3; return [x * (1 - k * 0.19) - 0.04 * k, y, z * (1 - k * 0.3)]; }), CX, EY - 0.1 + 0.15, CZ));
  const ctop = RY + 1.05;
  add('stone', at(kit.box(0.5, ctop - EY, 0.6, { radius: 0.035, segments: 1 }), CX - 0.04, EY + (ctop - EY) / 2, CZ));
  add('stone', at(kit.box(0.62, 0.08, 0.72, { radius: 0.02, segments: 1 }), CX - 0.04, ctop + 0.04, CZ));
  add('metal', at(kit.cylinder(0.09, 0.28, { segments: 10 }), CX - 0.04, ctop + 0.08, CZ));

  // ---------- porch: deck on posts, two steps, railing ----------
  const BW = 0.14, GAP = 0.014, NB = 9;
  const PX0 = -2.45, PX1 = 0.95, PZ0 = D / 2 + 0.06, PD = NB * (BW + GAP), PZ1 = PZ0 + PD;
  const PW = PX1 - PX0, PCX = (PX0 + PX1) / 2;
  for (let i = 0; i < NB; i++) {
    const z = PZ0 + GAP / 2 + BW / 2 + i * (BW + GAP);
    add('deck', at(board(PW + r.range(-0.03, 0.05), BW, 0.035).rotate(0, r.range(-0.4, 0.4), 0), PCX + r.range(-0.02, 0.02), FY - 0.0175 + r.range(-0.004, 0.004), z));
  }
  // rim joists and posts
  add('trim', at(Wd(PW, 0.2, 0.05), PCX, FY - 0.135, PZ1 - 0.025));
  for (const x of [PX0 + 0.025, PX1 - 0.025]) add('trim', at(Wd(0.05, 0.2, PD), x, FY - 0.135, PZ0 + PD / 2));
  for (const x of [PX0 + 0.06, PCX, PX1 - 0.06]) add('trim', at(Wd(0.1, FY + 0.065, 0.1), x, (FY - 0.035 - 0.1) / 2, PZ1 - 0.08));
  // steps (lower one sits on the ground)
  const SW = 1.15;
  for (const [i, top] of [[0, 0.3], [1, 0.15]]) {
    const z = PZ1 + 0.15 + i * 0.3;
    add('trim', at(Wd(SW, top + 0.1 - 0.035, 0.3), DOOR_X, (top - 0.035 - 0.1) / 2, z));
    add('deck', at(board(SW + 0.04, 0.32, 0.035), DOOR_X, top - 0.0175, z + 0.01));
  }
  // railing: posts at the corners and beside the steps, top and mid rails
  const RH = 0.95, SX0 = DOOR_X - SW / 2 - 0.06, SX1 = DOOR_X + SW / 2 + 0.06;
  const posts = [[PX0 + 0.06, PZ1 - 0.06], [SX0, PZ1 - 0.06], [SX1, PZ1 - 0.06], [PX1 - 0.06, PZ1 - 0.06]];
  for (const [x, z] of posts) {
    add('trim', at(Wd(0.1, RH + 0.05, 0.1, 0.015), x, FY + (RH + 0.05) / 2, z));
    add('trim', at(Wd(0.12, 0.03, 0.12, 0.01), x, FY + RH + 0.065, z));
  }
  const rail = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0), ang = Math.atan2(z1 - z0, x1 - x0) * 180 / Math.PI;
    for (const [y, h, d] of [[RH, 0.05, 0.11], [0.45, 0.06, 0.04]]) add('trim', Wd(len, h, d).rotate(0, -ang, 0).translate((x0 + x1) / 2, FY + y, (z0 + z1) / 2));
  };
  rail(PX0 + 0.06, PZ1 - 0.06, SX0, PZ1 - 0.06);
  rail(SX1, PZ1 - 0.06, PX1 - 0.06, PZ1 - 0.06);
  rail(PX0 + 0.06, PZ0 + 0.05, PX0 + 0.06, PZ1 - 0.06);
  rail(PX1 - 0.06, PZ0 + 0.05, PX1 - 0.06, PZ1 - 0.06);

  // ---------- props ----------
  // bench against the wall, left of the door
  {
    const bx = -1.85, bz = PZ0 + 0.27, sy = FY + 0.44;
    for (const dz of [-0.08, 0.08]) add('deck', at(board(1.15, 0.15, 0.035), bx, sy, bz + dz));
    for (const dx of [-0.45, 0.45]) add('trim', at(Wd(0.06, 0.42, 0.3), bx + dx, FY + 0.21, bz));
    add('trim', at(Wd(0.9, 0.06, 0.04), bx, FY + 0.15, bz));
  }
  // lantern on a bracket, right of the door
  {
    const lx = DOOR_X + 0.7, lz = D / 2 + 0.33, ly = FY + 1.72;
    add('metal', at(B(0.03, 0.03, 0.34, 0.006), lx, ly + 0.36, D / 2 + 0.17));
    add('metal', at(B(0.025, 0.2, 0.025, 0.005), lx, ly + 0.27, D / 2 + 0.02));
    add('metal', at(kit.torus(0.035, 0.006, { radialSegments: 10, tubularSegments: 4 }).rotate(90, 0, 0), lx, ly + 0.3, lz));
    add('metal', at(kit.cylinder(0.085, 0.025, { segments: 10 }), lx, ly, lz));
    add('metal', at(kit.cylinder(0.09, 0.07, { radiusTop: 0.025, segments: 10 }), lx, ly + 0.19, lz));
    add('metal', at(kit.cylinder(0.025, 0.03, { segments: 8 }), lx, ly + 0.26, lz));
    for (let i = 0; i < 4; i++) { const a = (i + 0.5) * Math.PI / 2; add('metal', at(B(0.012, 0.17, 0.012, 0.003), lx + Math.cos(a) * 0.07, ly + 0.11, lz + Math.sin(a) * 0.07)); }
    add('amber', at(kit.cylinder(0.062, 0.165, { segments: 10 }), lx, ly + 0.025, lz));
  }
  // barrel and crates at the front-right corner
  {
    const bx = 1.75 + r.range(-0.05, 0.05), bz = D / 2 + 0.55, bh = 0.86;
    const prof = [];
    for (let i = 0; i <= 8; i++) { const t = i / 8; prof.push([0.25 + 0.05 * Math.sin(t * Math.PI), t * bh]); }
    const staves = kit.lathe(prof, { segments: 16 }).rotate(0, r.range(0, 360), 0).translate(bx, 0, bz);
    add('barrel', staves);
    add('trim', at(kit.cylinder(0.245, 0.02, { segments: 16, caps: true }), bx, bh - 0.04, bz));
    for (const t of [0.12, 0.42, 0.88]) { const rr = 0.25 + 0.05 * Math.sin(t * Math.PI) + 0.006; add('metal', at(kit.cylinder(rr, 0.04, { segments: 16, caps: false }), bx, t * bh - 0.02, bz)); }
    const crate = (s, x, y, z, ry) => {
      add('trim', B(s, s, s, 0.012).rotate(0, ry, 0).translate(x, y + s / 2, z));
      // corner battens give the crate its silhouette
      for (const cx of [-1, 1]) for (const cz of [-1, 1]) add('deck', Wd(0.05, s + 0.01, 0.05, 0.008).translate(cx * (s / 2 - 0.02), 0, cz * (s / 2 - 0.02)).rotate(0, ry, 0).translate(x, y + s / 2, z));
    };
    crate(0.55, 2.35, 0, D / 2 + 1.25, 10 + r.range(-6, 6));
    crate(0.42, 2.38, 0.55, D / 2 + 1.22, -8 + r.range(-6, 6));
  }
  // oar leaning on the right wall
  {
    const ox = W / 2 + 0.06, oz = 1.6;
    const shaft = kit.sweep([[0, 0, 0], [0, 2.3, 0]], { profile: 0.022, segments: 8, caps: true });
    const blade = grain(B(0.025, 0.6, 0.15, 0.01)).translate(0, 0.25, 0);
    const grip = grain(B(0.03, 0.12, 0.03, 0.01)).translate(0, 2.33, 0);
    for (const m of [shaft, blade, grip]) add('deck', m.rotate(-3, 0, 6.5).translate(ox + 0.27, 0.02, oz));
  }
  // firewood stack against the left wall, under the eave
  {
    const sx = -W / 2 - 0.36, z0 = -1.4, z1 = 0.0, rows = 5;
    add('trim', at(Wd(0.5, 0.08, z1 - z0 + 0.2), sx, 0.04, (z0 + z1) / 2)); // sill under the stack
    let y = 0.08;
    for (let row = 0; row < rows; row++) {
      let z = z0 + (row % 2 ? 0.09 : 0);
      const rr0 = 0.085;
      while (z < z1) {
        const rad = r.range(0.06, 0.1), len = r.range(0.42, 0.52);
        const log = kit.cylinder(rad, len, { segments: 7, center: true })
          .rotate(0, r.range(0, 360), 0).rotate(0, 0, 90).rotate(r.range(-3, 3), r.range(-5, 5), 0)
          .translate(sx + r.range(-0.03, 0.03), y + rad, z + rad);
        // pale end grain on the caps, bark elsewhere
        log.colorize((p, n) => (Math.abs(n[0]) > 0.9 ? [1.45, 1.2, 0.88] : [1, 1, 1]));
        add('bark', log);
        z += rad * 2 + 0.01;
      }
      y += rr0 * 1.75;
    }
  }

  // ---------- grime and wear: darker base, uneven weathering ----------
  const grime = (lo, hi, amt) => (p) => {
    const n = kit.noise.fbm3(p[0] * 0.9, p[1] * 0.6, p[2] * 0.9, { octaves: 3, seed: seed + 5 }) * 0.5 + 0.5;
    const base = 1 - amt * (1 - smoothstep(lo, hi, p[1]));
    const k = base * (1 - wv * 0.12 * n);
    return [k, k * 0.99, k * 0.96];
  };
  const join = (k) => (P[k].length ? kit.Mesh.merge(...P[k]) : null);
  const walls = join('walls');
  walls.uvBox(1);
  for (let i = 0; i < walls.uv.length; i += 2) { const u = walls.uv[i]; walls.uv[i] = walls.uv[i + 1]; walls.uv[i + 1] = u * 0.3; } // horizontal siding, long boards
  walls.colorize(grime(FY, FY + 1.2, 0.22 + 0.2 * wv));
  const trim = join('trim').colorize(grime(0, FY + 0.9, 0.2 + 0.2 * wv));
  const stone = join('stone').colorize(grime(-0.2, 0.5, 0.25));
  const roof = join('roof').colorize((p) => {
    const n = kit.noise.fbm3(p[0] * 0.7, p[1], p[2] * 0.7, { octaves: 3, seed: seed + 9 }) * 0.5 + 0.5;
    const eave = 1 - smoothstep(EY - 0.5, EY + 0.6, p[1]);  // moss and dirt near the eaves
    return [1 - 0.15 * n - 0.1 * eave * wv, 1 - 0.1 * n, 1 - 0.18 * n - 0.15 * eave * wv];
  });

  const planksWall = { color: '#a27c54', variation: 0.3, plankCount: 6, weathered: 0.25 + 0.5 * wv, gap: 0.01 };
  return {
    parts: [
      { mesh: walls, material: { name: 'cabin-walls', texture: kit.tex('planks', planksWall, { seed: 3 }), scale: 1.2 } },
      { mesh: trim, material: { name: 'cabin-trim', texture: kit.tex('planks', { color: '#7a5b40', variation: 0.2, plankCount: 4, weathered: 0.2 + 0.4 * wv }, { seed: 4 }), scale: 0.8 } },
      { mesh: join('deck'), material: { name: 'deck', texture: kit.tex('planks', { color: '#8f7558', variation: 0.35, plankCount: 4, weathered: 0.35 + 0.5 * wv, gap: 0.02 }, { seed: 5 }), scale: 1 } },
      { mesh: join('door').uvScale(1, 0.45), material: { name: 'cabin-door', texture: kit.tex('planks', { color: '#9a2a22', variation: 0.15, plankCount: 5, weathered: 0.15 + 0.25 * wv }, { seed: 6 }), scale: 1 } },
      { mesh: roof, material: { name: 'cabin-roof', texture: kit.tex('shingles', { color: '#6e625a', rows: 8, cols: 5, variation: 0.35 }, { seed: 7 }), scale: 1.6 } },
      { mesh: stone, material: { name: 'cabin-stone', texture: kit.tex('stones', { color: '#857f74', mortar: '#57534b', scale: 5, variation: 0.3 }, { seed: 8 }), scale: 1.5 } },
      { mesh: join('glass'), material: { name: 'window-glass', color: '#1d2a30', roughness: 0.08, metallic: 0.2 } },
      { mesh: join('amber'), material: { name: 'lantern-glass', color: '#c98a3c', roughness: 0.15 } },
      { mesh: join('metal'), material: { name: 'iron', texture: kit.tex('metal', { color: '#3c3b3a', rustAmount: 0.45, brushed: false }, { seed: 9 }), scale: 0.5 } },
      { mesh: join('barrel'), material: { name: 'barrel', texture: kit.tex('planks', { color: '#86624a', variation: 0.3, plankCount: 8, weathered: 0.3 + 0.3 * wv }, { seed: 10 }), scale: 1.6 } },
      { mesh: join('bark'), material: { name: 'bark', texture: kit.tex('bark', { color: '#5d5246' }), scale: 1, wind: 1 } },
    ],
    collider: { type: 'box', size: [W + 0.2, RY + 0.2, D + 0.2] },
  };
}
