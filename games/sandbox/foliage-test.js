// Engine check for foliage: a small tree built here from kit primitives (swept trunk and branches, crossed leaf cards)
// with an alpha-tested, translucent, wind-driven leaf material.
export async function addFoliageTest(scene, kit, tex) {
  const tree = await scene.build((p, k) => {
    const r = k.noise.rng(p.seed), h = p.height, bark = new k.Mesh(), leaves = new k.Mesh();
    bark.merge(k.sweep([[0, 0, 0], [0.1, h * 0.5, 0.05], [0.05, h, -0.05]], { profile: 0.22, segments: 10, radius: (s) => 1 - s * 0.8 }));
    const card = (c, size) => { // three crossed cards around a point, normals pointing out of the crown
      for (let n = 0; n < 3; n++) {
        const yaw = r() * Math.PI * 2, ax = [Math.cos(yaw) * size / 2, 0, Math.sin(yaw) * size / 2], base = leaves.vertexCount;
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => {
          const q = [c[0] + ax[0] * a, c[1] + b * size / 2, c[2] + ax[2] * a], o = [q[0], q[1] - h * 0.75, q[2]], l = Math.hypot(...o) || 1;
          leaves.addVertex(q, o.map((x) => x / l), [[0, 0], [1, 0], [1, 1], [0, 1]][i], [1, 1, 1, Math.min(1, q[1] / h)]);
        });
        leaves.addQuad(base, base + 1, base + 2, base + 3);
      }
    };
    for (let b = 0; b < 7; b++) {
      const y = h * r.range(0.4, 0.85), yaw = b * 2.4, len = h * r.range(0.25, 0.38);
      const dir = [Math.cos(yaw), r.range(0.35, 0.8), Math.sin(yaw)], path = [0, 0.5, 1].map((s) => [dir[0] * len * s, y + dir[1] * len * s, dir[2] * len * s]);
      bark.merge(k.sweep(path, { profile: 0.08, segments: 6, radius: (s) => 1 - s * 0.85 }));
      for (let n = 0; n < 8; n++) { const s = r.range(0.35, 1); card([dir[0] * len * s + r.range(-0.4, 0.4), y + dir[1] * len * s + r.range(-0.3, 0.4), dir[2] * len * s + r.range(-0.4, 0.4)], r.range(0.9, 1.3)); }
    }
    for (let n = 0; n < 10; n++) { const a = r() * Math.PI * 2, d = r() * h * 0.22; card([Math.cos(a) * d, h * r.range(0.8, 1), Math.sin(a) * d], 1.2); }
    bark.wind({ from: 0, to: h, strength: 0.35 }).uvScale(1, 0.5);
    return { parts: [
      { mesh: bark, material: { name: 'bark', texture: tex('bark'), scale: 1, wind: 1 } },
      { mesh: leaves, material: { name: 'leaves', texture: tex('leaves'), alphaTest: 0.5, doubleSided: true, wind: 1, translucency: 0.6 } }],
      collider: { type: 'cylinder', radius: 0.25, height: h } };
  }, { seed: 4, height: 7 });
  scene.add(tree, { position: [-8, 0, -10] });
}
