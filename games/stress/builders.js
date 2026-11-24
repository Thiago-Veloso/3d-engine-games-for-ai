// Stress scene asset builders (inline builders with params and seeds): tree, rock, grass tuft, crate, barrel, lamp post.
// Plain kit geometry; enough variety to fill many materials and LOD levels, not a look to reuse.
export const TEX = '/games/sandbox/textures/surfaces.js'; // the sandbox's recipes (both scenes are engine-owned)
export const tex = (kit, name, params, seed = 1) => kit.tex(name, params, { module: TEX, seed });

/** Tree: swept trunk and branches, crossed leaf cards. params: seed, height, bark, leaf (colors), autumn. */
export function tree(p, k) {
  const r = k.noise.rng(p.seed), h = p.height, bark = new k.Mesh(), leaves = new k.Mesh();
  bark.merge(k.sweep([[0, 0, 0], [r.range(-0.2, 0.2), h * 0.5, r.range(-0.2, 0.2)], [r.range(-0.2, 0.2), h, r.range(-0.2, 0.2)]], { profile: 0.06 * h, segments: 10, radius: (s) => 1 - s * 0.8 }));
  const card = (c, size) => {
    for (let n = 0; n < 3; n++) {
      const yaw = r() * Math.PI * 2, ax = [Math.cos(yaw) * size / 2, 0, Math.sin(yaw) * size / 2], base = leaves.vertexCount;
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => {
        const q = [c[0] + ax[0] * a, c[1] + b * size / 2, c[2] + ax[2] * a], o = [q[0], q[1] - h * 0.7, q[2]], l = Math.hypot(...o) || 1;
        leaves.addVertex(q, o.map((x) => x / l), [[0, 0], [1, 0], [1, 1], [0, 1]][i], [1, 1, 1, Math.min(1, q[1] / h)]);
      });
      leaves.addQuad(base, base + 1, base + 2, base + 3);
    }
  };
  const branches = 6 + r.int(0, 3);
  for (let b = 0; b < branches; b++) {
    const y = h * r.range(0.4, 0.85), yaw = b * 2.4 + r.range(-0.3, 0.3), len = h * r.range(0.25, 0.4);
    const dir = [Math.cos(yaw), r.range(0.35, 0.8), Math.sin(yaw)], path = [0, 0.5, 1].map((s) => [dir[0] * len * s, y + dir[1] * len * s, dir[2] * len * s]);
    bark.merge(k.sweep(path, { profile: 0.025 * h, segments: 6, radius: (s) => 1 - s * 0.85 }));
    for (let n = 0; n < 7; n++) { const s = r.range(0.35, 1); card([dir[0] * len * s + r.range(-0.5, 0.5), y + dir[1] * len * s + r.range(-0.3, 0.5), dir[2] * len * s + r.range(-0.5, 0.5)], h * r.range(0.13, 0.19)); }
  }
  for (let n = 0; n < 8; n++) { const a = r() * Math.PI * 2, d = r() * h * 0.22; card([Math.cos(a) * d, h * r.range(0.8, 1), Math.sin(a) * d], h * 0.17); }
  bark.wind({ from: 0, to: h, strength: 0.3 }).uvScale(1, 0.5);
  return { parts: [
    { mesh: bark, material: { name: 'bark ' + p.variant, texture: tex(k, 'bark', { color: p.bark }), scale: 1, wind: 1 } },
    { mesh: leaves, material: { name: 'leaves ' + p.variant, texture: tex(k, 'leaves', { color: p.leaf, autumn: p.autumn }, p.seed), alphaTest: 0.5, doubleSided: true, wind: 1, translucency: 0.6 } }],
  collider: { type: 'cylinder', radius: 0.05 * h, height: h } };
}

/** Rock: displaced icosphere, triplanar. params: seed, size, color. */
export function rock(p, k) {
  const mesh = k.icosphere(1, 3).weld().noiseDisplace({ amount: 0.28, frequency: 1.6, octaves: 4, seed: p.seed }).scale(p.size, p.size * 0.6, p.size * 0.85).flattenBelow(-0.1).computeNormals();
  mesh.colorize((q) => { const s = Math.min(1, Math.max(0.55, (q[1] + 0.2 * p.size) / (0.6 * p.size))); return [s, s, s, 0]; });
  return { mesh, material: { name: 'rock ' + p.variant, texture: tex(k, 'rock', { color: p.color, lichenAmount: p.lichen }), scale: 1.5, triplanar: true },
    collider: { type: 'cylinder', radius: p.size * 0.7, height: p.size * 0.6 } };
}

/** Grass tuft: crossed alpha cards, short draw distance. params: seed, color. */
export function grassTuft(p, k) {
  const r = k.noise.rng(p.seed), m = new k.Mesh();
  for (let n = 0; n < 4; n++) {
    const yaw = r() * Math.PI, w = r.range(0.5, 0.8), h = r.range(0.35, 0.6), ax = [Math.cos(yaw) * w / 2, 0, Math.sin(yaw) * w / 2], base = m.vertexCount;
    [[-1, 0], [1, 0], [1, 1], [-1, 1]].forEach(([a, b], i) => m.addVertex([ax[0] * a, b * h, ax[2] * a], [0, 1, 0], [[0, 1], [1, 1], [1, 0], [0, 0]][i], [1, 1, 1, b]));
    m.addQuad(base, base + 1, base + 2, base + 3);
  }
  return { mesh: m, material: { name: 'grass tuft', texture: tex(k, 'leaves', { color: p.color, light: '#9ab04a', count: 30, leafLength: 0.5, leafWidth: 0.12 }, 7), alphaTest: 0.5, doubleSided: true, wind: 1, translucency: 0.4, maxDistance: 70, castShadow: false, lod: false } };
}

/** Crate: rounded box, planks texture. params: size, color. */
export function crate(p, k) {
  return { mesh: k.box(p.size, p.size, p.size, { radius: 0.04, base: true }), material: { name: 'crate ' + p.variant, texture: tex(k, 'planks', { color: p.color, plankCount: 3 }), scale: p.size },
    collider: { type: 'box', size: [p.size, p.size, p.size] } };
}

/** Barrel: lathe body, metal or painted. params: color, rust. */
export function barrel(p, k) {
  const body = k.lathe([[0, 0], [0.32, 0], [0.36, 0.25], [0.37, 0.45], [0.36, 0.65], [0.32, 0.9], [0, 0.9]], { segments: 20 });
  return { mesh: body, material: { name: 'barrel ' + p.variant, texture: tex(k, 'metal', { color: p.color, rustAmount: p.rust }), scale: 1 },
    collider: { type: 'cylinder', radius: 0.37, height: 0.9 } };
}

/** Lamp post with an emissive bulb and its own light. params: height, color. */
export function lampPost(p, k) {
  const pole = k.cylinder(0.06, p.height, { segments: 10 }), arm = k.box(0.6, 0.06, 0.06).translate(0.25, p.height - 0.05, 0);
  const bulb = k.sphere(0.12, { widthSegments: 12, heightSegments: 8 }).translate(0.5, p.height - 0.2, 0);
  return { parts: [
    { mesh: k.Mesh.merge(pole, arm), material: { name: 'lamp metal', color: '#2a2c2e', roughness: 0.4, metallic: 1 } },
    { mesh: bulb, material: { name: 'lamp bulb ' + p.variant, color: p.color, emissive: p.color, emissiveStrength: 6, castShadow: false } }],
  lights: [{ position: [0.5, p.height - 0.3, 0], color: p.color, intensity: 5, range: 11 }],
  collider: { type: 'cylinder', radius: 0.1, height: p.height } };
}
