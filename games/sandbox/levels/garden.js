const tex = (kit, name, { seed, ...params } = {}) => kit.tex(name, params, { module: '/games/sandbox/textures/surfaces.js', seed });
export const center = [34, 0, -34];

export async function preload(scene, kit, params) {
  const seed = params.seed ?? 3;
  const [stone, ball, bed] = await Promise.all([
    scene.build((p, k) => ({ mesh: k.sphere(0.7, { widthSegments: 20, heightSegments: 14 }).scale(1.2, 0.6, 1), material: { name: 'level stone', texture: tex(k, 'rock', { seed: p.seed }), scale: 1, triplanar: true }, collider: { type: 'sphere', radius: 0.45 } }), { seed }),
    scene.build((p, k) => ({ mesh: k.sphere(0.25, { widthSegments: 20, heightSegments: 12 }), material: { name: 'level ball', texture: tex(k, 'moss', { seed: p.seed }), scale: 0.5 }, collider: { type: 'sphere', radius: 0.25 } }), { seed }),
    scene.build((p, k) => ({ mesh: k.box(9, 0.2, 9, { radius: 0.05, base: true }), material: { name: 'level bed', texture: tex(k, 'sand', { seed: p.seed }), scale: 2 }, collider: { type: 'box', size: [9, 0.2, 9] } }), { seed }),
  ]);
  return { stone, ball, bed };
}

export function setup(scene, kit, params, a) {
  const [cx, , cz] = center, rng = kit.noise.rng(params.seed ?? 3);
  scene.add(a.bed, { position: [cx, 0, cz] });
  scene.instances(a.stone, Array.from({ length: 14 }, (_, i) => ({ position: [cx + (rng() - 0.5) * 7.5, 0.25, cz + (rng() - 0.5) * 7.5], rotation: [0, rng() * 360, 0], scale: 0.6 + rng() * 0.7 })));
  for (let i = 0; i < 8; i++) scene.add(a.ball, { position: [cx + (rng() - 0.5) * 3, 1.5 + i * 0.4, cz + (rng() - 0.5) * 3], body: 'dynamic' });
  scene.light({ position: [cx + 2, 2.2, cz - 2], color: '#9fd0ff', intensity: 0.3, range: 8 });
}
