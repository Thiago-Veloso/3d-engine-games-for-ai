const TEX = '/games/lanternas/textures/island.js';

export const lampHeight = 2.15;

function footStones(kit, r, count) {
  const out = new kit.Mesh();
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + r.range(-0.3, 0.3), d = r.range(0.22, 0.3), s = r.range(0.11, 0.17);
    const stone = kit.icosphere(1, 0).noiseDisplace({ amount: 0.18, frequency: 1.6, seed: r.int(0, 999) })
      .scale(s * r.range(1.1, 1.5), s * r.range(0.7, 0.95), s * r.range(0.9, 1.2))
      .rotate(0, r.range(0, 360), 0).translate(Math.cos(a) * d, s * 0.35, Math.sin(a) * d);
    out.merge(stone);
  }
  return out.computeNormals({ flat: true });
}

export function build({ seed = 1, lit = false } = {}, kit) {
  const r = kit.noise.rng(seed);
  const tex = (name, params) => kit.tex(name, params, { module: TEX, seed });
  const postH = 1.78, post = 0.17;
  const timber = kit.box(post, postH, post, { radius: 0.025, base: true })
    .merge(kit.box(0.26, 0.06, 0.26, { radius: 0.015, base: true }).translate(0, postH, 0))
    .merge(kit.box(0.05, 0.42, 0.07, { radius: 0.012, base: true }).rotate(0, 0, 34).translate(0.12, 0.02, 0))
    .merge(kit.box(0.05, 0.42, 0.07, { radius: 0.012, base: true }).rotate(0, 0, -34).translate(-0.12, 0.02, 0));
  const lean = r.range(-1.5, 1.5);
  const base = postH + 0.06, glassH = 0.56, w = 0.38;
  const iron = kit.box(w, 0.05, w, { radius: 0.012, base: true }).translate(0, base, 0);
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) iron.merge(kit.box(0.035, glassH, 0.035, { radius: 0.006, base: true }).translate(x * (w / 2 - 0.02), base + 0.05, z * (w / 2 - 0.02)));
  const roofY = base + 0.05 + glassH;
  iron.merge(kit.box(w + 0.06, 0.04, w + 0.06, { radius: 0.01, base: true }).translate(0, roofY, 0));
  iron.merge(kit.cylinder(0.3, 0.2, { radiusTop: 0.05, segments: 4 }).rotate(0, 45, 0).translate(0, roofY + 0.04, 0));
  iron.merge(kit.torus(0.055, 0.013, { segments: 10 }).rotate(90, 0, 0).translate(0, roofY + 0.3, 0));
  iron.merge(kit.cylinder(0.05, 0.07, { segments: 8 }).translate(0, base + 0.05, 0));
  const panes = kit.box(w - 0.05, glassH - 0.02, w - 0.05, { base: true }).translate(0, base + 0.06, 0);
  const leanZ = r.range(-1.5, 1.5);
  const tilt = (m) => m.rotate(lean, 0, leanZ);
  const glassMat = lit
    ? { name: 'lantern glass lit', texture: tex('glass', { sootAmount: 0.25 }), emissive: '#ffb35c', emissiveStrength: 5, castShadow: false }
    : { name: 'lantern glass', texture: tex('glass', { color: '#6f6a5e', sootAmount: 0.5 }), castShadow: false };
  const parts = [
    { name: 'post', mesh: tilt(timber), material: { name: 'lantern post', texture: tex('boards', { color: '#7a5a3e', vertical: 1, count: 1, gap: 0, weather: 0.5 }), scale: 0.6 } },
    { name: 'lamp iron', mesh: tilt(iron), material: { name: 'lantern iron', texture: tex('ironwork', { rustAmount: 0.3 }), scale: 0.5 } },
    { name: 'glass', mesh: tilt(panes), material: glassMat },
    { name: 'foot stones', mesh: footStones(kit, r, 5), material: { name: 'lantern stones', texture: tex('cliff', { color: '#8a8073' }), triplanar: true, scale: 0.8 } },
  ];
  return {
    parts,
    collider: { type: 'cylinder', radius: 0.22, height: 2.7, walkable: false, name: 'lantern post' },
  };
}
