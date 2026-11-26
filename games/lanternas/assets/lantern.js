const TEX = '/games/lanternas/textures/island.js';

export const lampHeight = 2.15;

export const variants = [
  { variant: 0, seed: 11 },
  { variant: 1, seed: 23 },
  { variant: 2, seed: 37 },
  { variant: 3, seed: 41 },
  { variant: 4, seed: 59 },
];

const styles = [
  { cage: 'square', w: 0.38, glassH: 0.56, roof: 'pyramid', post: 'braced' },
  { cage: 'hex', w: 0.36, glassH: 0.54, roof: 'chimney', post: 'pole' },
  { cage: 'round', w: 0.34, glassH: 0.5, roof: 'dome', post: 'cairn' },
  { cage: 'square', w: 0.3, glassH: 0.64, roof: 'brim', post: 'sign' },
  { cage: 'square', w: 0.44, glassH: 0.46, roof: 'gable', post: 'strapped' },
];

function stones(kit, r, count, ring, lift = 0) {
  const out = new kit.Mesh();
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + r.range(-0.3, 0.3), d = r.range(ring[0], ring[1]), s = r.range(0.11, 0.17);
    out.merge(kit.icosphere(1, 0).noiseDisplace({ amount: 0.18, frequency: 1.6, seed: r.int(0, 999) })
      .scale(s * r.range(1.1, 1.5), s * r.range(0.7, 0.95), s * r.range(0.9, 1.2))
      .rotate(0, r.range(0, 360), 0).translate(Math.cos(a) * d, lift + s * 0.35, Math.sin(a) * d));
  }
  return out;
}

function cairn(kit, r) {
  const out = stones(kit, r, 7, [0.2, 0.3]);
  out.merge(stones(kit, r, 5, [0.13, 0.2], 0.16));
  out.merge(stones(kit, r, 4, [0.1, 0.14], 0.3));
  return out;
}

function post(kit, r, style, top) {
  const wood = new kit.Mesh(), extra = new kit.Mesh();
  if (style === 'pole') {
    wood.merge(kit.cylinder(0.095, top, { radiusTop: 0.075, segments: 7, heightSegments: 4 }).noiseDisplace({ amount: 0.012, frequency: 3, seed: r.int(0, 999) }));
    wood.merge(kit.box(0.24, 0.06, 0.24, { radius: 0.015, base: true }).translate(0, top, 0));
    for (const y of [0.35, 1.25]) extra.merge(kit.torus(0.098, 0.016, { segments: 9 }).translate(0, y, 0), kit.torus(0.098, 0.016, { segments: 9 }).translate(0, y + 0.04, 0));
    return { wood, rope: extra };
  }
  wood.merge(kit.box(0.17, top, 0.17, { radius: 0.025, base: true }));
  wood.merge(kit.box(0.26, 0.06, 0.26, { radius: 0.015, base: true }).translate(0, top, 0));
  if (style === 'braced') {
    wood.merge(kit.box(0.05, 0.42, 0.07, { radius: 0.012, base: true }).rotate(0, 0, 34).translate(0.12, 0.02, 0));
    wood.merge(kit.box(0.05, 0.42, 0.07, { radius: 0.012, base: true }).rotate(0, 0, -34).translate(-0.12, 0.02, 0));
  }
  if (style === 'sign') {
    const board = kit.extrude([[0, 0], [0.5, 0], [0.62, 0.08], [0.5, 0.16], [0, 0.16]], 0.025, { bevel: 0.006 });
    wood.merge(board.translate(0.085, 1.32, -0.012).rotate(0, r.range(-12, 12), r.range(-4, 4)));
  }
  if (style === 'strapped') {
    for (const y of [0.25, 1.1, 1.55]) extra.merge(kit.box(0.185, 0.04, 0.185, { base: true }).translate(0, y, 0));
  }
  return { wood, iron: extra };
}

function cage(kit, s, base) {
  const { w, glassH } = s, iron = new kit.Mesh();
  let panes;
  const roofY = base + 0.05 + glassH;
  if (s.cage === 'square') {
    iron.merge(kit.box(w, 0.05, w, { radius: 0.012, base: true }).translate(0, base, 0));
    for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) iron.merge(kit.box(0.035, glassH, 0.035, { radius: 0.006, base: true }).translate(x * (w / 2 - 0.02), base + 0.05, z * (w / 2 - 0.02)));
    iron.merge(kit.box(0.02, glassH, 0.02, { base: true }).translate(0, base + 0.05, w / 2 - 0.01));
    panes = kit.box(w - 0.05, glassH - 0.02, w - 0.05, { base: true }).translate(0, base + 0.06, 0);
  } else if (s.cage === 'hex') {
    iron.merge(kit.cylinder(w / 2 + 0.02, 0.05, { segments: 6 }).translate(0, base, 0));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      iron.merge(kit.box(0.03, glassH, 0.03, { base: true }).translate(Math.cos(a) * (w / 2), base + 0.05, Math.sin(a) * (w / 2)));
    }
    panes = kit.cylinder(w / 2 - 0.01, glassH - 0.02, { segments: 6 }).translate(0, base + 0.06, 0);
  } else {
    iron.merge(kit.cylinder(w / 2 + 0.02, 0.05, { segments: 14 }).translate(0, base, 0));
    for (const f of [0.33, 0.66]) iron.merge(kit.torus(w / 2 + 0.005, 0.009, { segments: 18 }).translate(0, base + 0.05 + glassH * f, 0));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      iron.merge(kit.cylinder(0.01, glassH, { segments: 4 }).translate(Math.cos(a) * (w / 2 + 0.005), base + 0.05, Math.sin(a) * (w / 2 + 0.005)));
    }
    panes = kit.cylinder(w / 2 - 0.01, glassH - 0.02, { segments: 14 }).translate(0, base + 0.06, 0);
  }
  if (s.roof === 'pyramid') {
    iron.merge(kit.box(w + 0.06, 0.04, w + 0.06, { radius: 0.01, base: true }).translate(0, roofY, 0));
    iron.merge(kit.cylinder(0.3, 0.2, { radiusTop: 0.05, segments: 4 }).rotate(0, 45, 0).translate(0, roofY + 0.04, 0));
    iron.merge(kit.torus(0.055, 0.013, { segments: 10 }).rotate(90, 0, 0).translate(0, roofY + 0.3, 0));
  } else if (s.roof === 'chimney') {
    iron.merge(kit.cylinder(w / 2 + 0.07, 0.04, { segments: 6 }).translate(0, roofY, 0));
    iron.merge(kit.cylinder(w / 2 + 0.06, 0.18, { radiusTop: 0.06, segments: 6 }).translate(0, roofY + 0.04, 0));
    iron.merge(kit.cylinder(0.045, 0.12, { segments: 8 }).translate(0, roofY + 0.2, 0));
    iron.merge(kit.cylinder(0.08, 0.035, { radiusTop: 0.02, segments: 8 }).translate(0, roofY + 0.33, 0));
  } else if (s.roof === 'dome') {
    iron.merge(kit.cylinder(w / 2 + 0.04, 0.035, { segments: 14 }).translate(0, roofY, 0));
    iron.merge(kit.lathe([[w / 2 + 0.03, 0], [w / 2, 0.06], [w * 0.38, 0.13], [w * 0.2, 0.18], [0.03, 0.2], [0, 0.2]], { segments: 14 }).translate(0, roofY + 0.03, 0));
    iron.merge(kit.torus(0.05, 0.012, { segments: 10 }).rotate(90, 0, 0).translate(0, roofY + 0.28, 0));
  } else if (s.roof === 'brim') {
    iron.merge(kit.box(w + 0.16, 0.03, w + 0.16, { radius: 0.008, base: true }).translate(0, roofY, 0));
    iron.merge(kit.cylinder(0.2, 0.14, { radiusTop: 0.04, segments: 4 }).rotate(0, 45, 0).translate(0, roofY + 0.03, 0));
    iron.merge(kit.cylinder(0.035, 0.08, { segments: 6 }).translate(0, roofY + 0.15, 0));
  } else {
    const h = 0.2, half = w / 2 + 0.06;
    iron.merge(kit.box(w + 0.04, 0.035, w + 0.04, { base: true }).translate(0, roofY, 0));
    iron.merge(kit.extrude([[-half, 0], [half, 0], [0, h]], w + 0.12, { bevel: 0.008 }).translate(0, roofY + 0.03, -(w + 0.12) / 2));
    iron.merge(kit.torus(0.05, 0.012, { segments: 10 }).rotate(90, 0, 0).translate(0, roofY + h + 0.06, 0));
  }
  iron.merge(kit.cylinder(0.05, 0.07, { segments: 8 }).translate(0, base + 0.05, 0));
  return { iron, panes };
}

export function build({ seed = 11, lit = false, variant = 0 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const s = styles[((variant % styles.length) + styles.length) % styles.length];
  const tex = (name, params) => kit.tex(name, params, { module: TEX, seed });
  const base = lampHeight - s.glassH / 2 - 0.06;
  const postH = base - 0.06;
  const p = post(kit, r, s.post, postH);
  const c = cage(kit, s, base);
  if (p.iron) c.iron.merge(p.iron);
  const lean = r.sign() * r.range(0.8, s.post === 'sign' ? 3.5 : 2.2), leanZ = r.sign() * r.range(0.5, 2.0);
  const turn = r.range(-25, 25);
  const tilt = (m) => m.rotate(lean, turn, leanZ);
  const wear = { rust: r.range(0.15, 0.55), soot: r.range(0.2, 0.7), weather: r.range(0.3, 0.75) };
  const woodTone = ['#7a5a3e', '#6a5644', '#6b4c35', '#7d6248', '#5f4836'][variant % 5];
  const glassMat = lit
    ? { name: 'lantern glass lit', texture: tex('glass', { sootAmount: wear.soot * 0.5 }), emissive: '#ffb35c', emissiveStrength: 5, castShadow: false, textureSize: 512, compress: false }
    : { name: 'lantern glass', texture: tex('glass', { color: '#6f6a5e', sootAmount: wear.soot }), castShadow: false, textureSize: 512, compress: false };
  const foot = s.post === 'cairn' ? cairn(kit, r) : stones(kit, r, 3 + r.int(0, 3), [0.22, 0.3]);
  const parts = [
    { name: 'post', mesh: tilt(p.wood), material: { name: 'lantern post', texture: tex('boards', { color: woodTone, vertical: 1, count: 1, gap: 0, weather: wear.weather }), scale: 0.6 } },
    { name: 'lamp iron', mesh: tilt(c.iron), material: { name: 'lantern iron', texture: tex('ironwork', { rustAmount: wear.rust }), scale: 0.5 } },
    { name: 'glass', mesh: tilt(c.panes), material: glassMat },
    { name: 'foot stones', mesh: foot.computeNormals({ flat: true }), material: { name: 'lantern stones', texture: tex('cliff', { color: '#8a8073' }), triplanar: true, scale: 0.8 } },
  ];
  if (p.rope) parts.push({ name: 'lashing', mesh: tilt(p.rope), material: { name: 'lantern lashing', texture: tex('boards', { color: '#a08a66', vertical: 0, count: 12, gap: 0.02, weather: 0.6 }), scale: 0.3 } });
  return {
    parts,
    collider: { type: 'cylinder', radius: 0.22, height: 2.7, walkable: false, name: 'lantern post' },
    compress: true,
  };
}
