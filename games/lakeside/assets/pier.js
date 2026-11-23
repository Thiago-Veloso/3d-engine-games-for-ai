// Wooden pier on log pilings. Origin at the shore end on the water level (y = 0), the pier runs along +Z.
// deckHeight is the top of the deck boards above the origin. weathered 0..1 drives grey wood and wear.
export function build({ seed = 1, length = 9, deckHeight = 0.6, width = 1.6, weathered = 0.6 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const { smoothstep, clamp } = kit.math;
  const L = Math.max(3, length), H = deckHeight, wv = clamp(weathered, 0, 1);
  const P = { deck: [], trim: [], bark: [], metal: [], amber: [], rope: [], rock: [] };
  const add = (k, m) => { P[k].push(m); return m; };
  const B = (w, h, d, rad = 0.012) => kit.box(w, h, d, { radius: rad, segments: 1 });

  // Wooden piece: UVs follow its longest axis and pick one of the 4 planks of the texture tile (one board, one tone).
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
    const t = r.range(0.8, 1.08), g = t * r.range(0.97, 1.01), bl = t * r.range(0.94, 1);
    return m.colorize(() => [t, g, bl]);
  };
  const Wd = (w, h, d, rad = 0.012) => grain(B(w, h, d, rad));
  // beam between two points (square section), for braces
  const beam = (a, b, w, h) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const m = Wd(w, len, h, 0.01);
    const yaw = Math.atan2(b[0] - a[0], b[2] - a[2]) * 180 / Math.PI, tilt = Math.acos((b[1] - a[1]) / len) * 180 / Math.PI;
    return m.rotate(tilt, 0, 0).rotate(0, yaw, 0).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  };

  // ---------- deck boards across the pier ----------
  const BW = 0.15, GAP = 0.016, BT = 0.04;
  const NB = Math.floor((L - 0.05) / (BW + GAP));
  const worn = r.int(Math.floor(NB * 0.4), NB - 3);        // one board sagged and shorter
  for (let i = 0; i < NB; i++) {
    const z = 0.04 + BW / 2 + i * (BW + GAP);
    const odd = i === worn;
    const len = width + r.range(-0.04, 0.05) - (odd ? 0.12 : 0);
    const m = Wd(len, BT, BW + r.range(-0.01, 0.005), 0.008)
      .rotate(odd ? 1.5 : r.range(-0.3, 0.3), r.range(-0.7, 0.7), odd ? -1.2 : r.range(-0.3, 0.3))
      .translate(r.range(-0.03, 0.03) + (odd ? 0.05 : 0), H - BT / 2 + r.range(-0.004, 0.003) - (odd ? 0.012 : 0), z);
    add('deck', m);
  }
  // edge boards (fascia) along both sides
  for (const sx of [-1, 1]) add('trim', Wd(0.04, 0.2, L - 0.02).translate(sx * (width / 2 + 0.035), H - 0.13, L / 2));

  // ---------- frame: three stringers, bents of pilings with caps and braces ----------
  const SY = H - BT - 0.09;
  for (const x of [-width / 2 + 0.12, 0, width / 2 - 0.12]) add('trim', Wd(0.08, 0.18, L - 0.04).translate(x, SY, L / 2));
  const capY = H - BT - 0.18 - 0.08, PX = width / 2 + 0.11, bottom = -1.6;
  const nb = Math.max(2, Math.round((L - 0.4) / 2.2));
  for (let i = 0; i <= nb; i++) {
    const z = 0.25 + (i * (L - 0.5)) / nb, last = i === nb;
    add('trim', Wd(width + 0.45, 0.16, 0.14).translate(0, capY, z));
    for (const sx of [-1, 1]) {
      const pr = r.range(0.09, 0.115), top = last ? H + 0.75 + r.range(0, 0.15) : H - 0.03 + r.range(-0.02, 0.02);
      const post = kit.cylinder(pr, top - bottom, { radiusTop: pr * 0.94, segments: 9, heightSegments: 5 })
        .rotate(0, r.range(0, 360), 0).rotate(r.range(-1.2, 1.2), 0, r.range(-1.2, 1.2))
        .translate(sx * PX, bottom, z + 0.02);
      add('bark', post);
      if (last) add('trim', B(pr * 2.1, 0.035, pr * 2.1, 0.012).translate(sx * PX, top + 0.01, z + 0.02)); // cut top
    }
    // cross bracing below the deck on alternate bents
    if (i % 2 === 1 || last) {
      const y0 = capY - 0.1, y1 = bottom + 0.6;
      add('trim', beam([-PX + 0.05, y0, z + 0.14], [PX - 0.05, y1, z + 0.14], 0.04, 0.12));
      add('trim', beam([PX - 0.05, y0, z - 0.11], [-PX + 0.05, y1, z - 0.11], 0.04, 0.12));
    }
  }
  // shore end: a ground sill under the first boards and a few stones around it
  const sillTop = H - BT - 0.18;
  add('trim', Wd(width + 0.3, sillTop + 0.45, 0.2).translate(0, (sillTop - 0.45) / 2, 0.1));
  for (let k = 0; k < 4; k++) {
    const s = r.range(0.18, 0.32), x = r.pick([-1, 1]) * r.range(0.5, 1.2), z = r.range(-0.2, 0.5);
    const m = kit.icosphere(s, 1).scale(r.range(1, 1.4), r.range(0.5, 0.7), r.range(0.9, 1.2))
      .noiseDisplace({ amount: s * 0.25, frequency: 1.5 / s, octaves: 3, seed: seed + k })
      .rotate(0, r.range(0, 360), 0).translate(x, s * 0.15, z).computeNormals();
    add('rock', m);
  }

  // ---------- ladder at the far end, right side ----------
  {
    const lz = L - 0.75, lx = width / 2 + 0.06;
    const cy = (H + 1.1) / 2 - 1.0, tilt = Math.tan(6 * Math.PI / 180);
    for (const dz of [-0.22, 0.22]) add('trim', Wd(0.05, H + 1.1, 0.07).rotate(0, 0, 6).translate(lx + 0.04, cy, lz + dz));
    for (let k = 0; k < 4; k++) {
      const y = H - 0.3 - k * 0.3;
      add('trim', Wd(0.04, 0.035, 0.5, 0.006).translate(lx + 0.04 + (cy - y) * tilt, y, lz));
    }
  }

  // ---------- props: mooring rope on the end post, rope coil, lantern post, bucket ----------
  const endZ = 0.25 + (L - 0.5) + 0.02;
  {
    // rope wrapped around the left end post, trailing into the water
    const px = -PX, pr = 0.11, path = [];
    for (let k = 0; k <= 26; k++) { const a = k * 0.75, y = H + 0.35 + k * 0.009; path.push([px + Math.cos(a) * (pr + 0.02), y, endZ + Math.sin(a) * (pr + 0.02)]); }
    const a0 = 26 * 0.75, start = [px + Math.cos(a0) * (pr + 0.03), H + 0.6, endZ + Math.sin(a0) * (pr + 0.03)];
    for (let k = 1; k <= 14; k++) { const t = k / 14; path.push([start[0] - t * 0.9, start[1] - t * 0.95 - Math.sin(t * Math.PI) * 0.12, start[2] + t * 0.6]); }
    add('rope', kit.sweep(path, { profile: 0.016, segments: 5, caps: true }));
  }
  {
    // coiled rope on the deck
    const cx = -0.35 + r.range(-0.05, 0.05), cz = L - 1.9, path = [];
    for (let k = 0; k <= 72; k++) {
      const a = k * 0.45, layer = Math.floor(a / (Math.PI * 2 * 3.2));
      const rad = 0.2 - (a / (Math.PI * 2)) * 0.012 + layer * 0.04;
      path.push([cx + Math.cos(a) * rad, H + 0.018 + layer * 0.03 + Math.sin(a * 0.5) * 0.002, cz + Math.sin(a) * rad]);
    }
    for (let k = 1; k <= 8; k++) path.push([cx + 0.2 + k * 0.08, H + 0.018, cz + k * 0.03 + Math.sin(k) * 0.02]);
    add('rope', kit.sweep(path, { profile: 0.017, segments: 5, caps: true }));
  }
  {
    // lantern hanging from an arm on the right end post
    const px = PX, top = H + 0.85, lz = endZ;
    add('trim', Wd(0.05, 0.05, 0.38, 0.008).translate(px, top - 0.08, lz - 0.17));
    const lx = px, ly = top - 0.5, l2 = lz - 0.33;
    add('metal', kit.torus(0.035, 0.006, { radialSegments: 10, tubularSegments: 4 }).rotate(90, 0, 0).translate(lx, ly + 0.3, l2));
    add('metal', B(0.008, 0.07, 0.008, 0.002).translate(lx, ly + 0.36, l2));
    add('metal', kit.cylinder(0.085, 0.025, { segments: 10 }).translate(lx, ly, l2));
    add('metal', kit.cylinder(0.09, 0.07, { radiusTop: 0.025, segments: 10 }).translate(lx, ly + 0.19, l2));
    add('metal', kit.cylinder(0.025, 0.03, { segments: 8 }).translate(lx, ly + 0.26, l2));
    for (let i = 0; i < 4; i++) { const a = (i + 0.5) * Math.PI / 2; add('metal', B(0.012, 0.17, 0.012, 0.003).translate(lx + Math.cos(a) * 0.07, ly + 0.11, l2 + Math.sin(a) * 0.07)); }
    add('amber', kit.cylinder(0.062, 0.165, { segments: 10 }).translate(lx, ly + 0.025, l2));
  }
  {
    // old bucket near the coil
    const bx = 0.45, bz = L - 2.4 + r.range(-0.2, 0.2);
    add('metal', kit.lathe([[0.1, 0], [0.13, 0.26], [0.125, 0.265], [0.095, 0.01]], { segments: 14 }).translate(bx, H, bz));
    add('metal', kit.cylinder(0.1, 0.01, { segments: 14 }).translate(bx, H, bz));
    add('metal', kit.sweep(Array.from({ length: 9 }, (_, k) => { const a = (k / 8) * Math.PI; return [bx + Math.cos(a) * 0.13, H + 0.26 + Math.sin(a) * 0.12, bz]; }), { profile: 0.005, segments: 4 }));
  }

  // ---------- wear: wet dark base of the pilings, grey sun-bleached deck ----------
  const wet = (p) => {
    const k = smoothstep(-0.05, 0.4, p[1]);
    return [0.42 + 0.58 * k, 0.47 + 0.53 * k, 0.4 + 0.6 * k];
  };
  const join = (k) => (P[k].length ? kit.Mesh.merge(...P[k]) : null);
  const bark = join('bark').colorize(wet);
  const trim = join('trim');
  for (let i = 0; i < trim.vertexCount; i++) {
    const w = wet([0, trim.p[i * 3 + 1], 0]);
    for (let c = 0; c < 3; c++) trim.c[i * 4 + c] *= w[c] * (0.78 + 0.22 * smoothstep(H - 0.5, H, trim.p[i * 3 + 1]));
  }
  const deck = join('deck');
  for (let i = 0; i < deck.vertexCount; i++) {
    const n = kit.noise.fbm2(deck.p[i * 3] * 1.3, deck.p[i * 3 + 2] * 0.6, { octaves: 3, seed: seed + 3 }) * 0.5 + 0.5;
    for (let c = 0; c < 3; c++) deck.c[i * 4 + c] *= 1 - 0.18 * n * (0.5 + wv);
  }

  return {
    parts: [
      { mesh: deck, material: { name: 'deck', texture: kit.tex('planks', { color: '#8f7558', variation: 0.35, plankCount: 4, weathered: 0.35 + 0.5 * wv, gap: 0.02 }, { seed: 5 }), scale: 1 } },
      { mesh: trim, material: { name: 'cabin-trim', texture: kit.tex('planks', { color: '#7a5b40', variation: 0.2, plankCount: 4, weathered: 0.2 + 0.4 * wv }, { seed: 4 }), scale: 0.8 } },
      { mesh: bark, material: { name: 'bark', texture: kit.tex('bark', { color: '#5d5246' }), scale: 1, wind: 1 } },
      { mesh: join('rope'), material: { name: 'rope', texture: kit.tex('fabric', { color: '#9c8660', threads: 24 }, { seed: 11 }), scale: 0.25 } },
      { mesh: join('metal'), material: { name: 'iron', texture: kit.tex('metal', { color: '#3c3b3a', rustAmount: 0.45, brushed: false }, { seed: 9 }), scale: 0.5 } },
      { mesh: join('amber'), material: { name: 'lantern-glass', color: '#c98a3c', roughness: 0.15 } },
      { mesh: join('rock'), material: { name: 'rock', texture: kit.tex('rock', { lichenAmount: 0.3 }), triplanar: true, scale: 1.6 } },
    ],
    // only the deck volume: from the water you bump into it, from the shore you can step over its edge
    collider: { type: 'box', size: [width + 0.3, H, L], center: [0, 0, L / 2] },
  };
}
