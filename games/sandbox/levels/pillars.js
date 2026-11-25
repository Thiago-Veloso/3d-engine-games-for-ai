const tex = (kit, name, { seed, ...params } = {}) => kit.tex(name, params, { module: '/games/sandbox/textures/surfaces.js', seed });
export const center = [34, 0, -34];

export async function preload(scene, kit, params) {
  const seed = params.seed ?? 1;
  const [pillar, crate, floor] = await Promise.all([
    scene.build((p, k) => ({ mesh: k.cylinder(0.35, 3.2, { segments: 20 }), material: { name: 'level pillar', texture: tex(k, 'cobbles', { seed: p.seed }), scale: 1, triplanar: true }, collider: { type: 'cylinder', radius: 0.35, height: 3.2 } }), { seed }),
    scene.build((p, k) => ({ mesh: k.box(0.6, 0.6, 0.6, { radius: 0.03, base: true }), material: { name: 'level crate', texture: tex(k, 'metal', { rustAmount: 0.6, seed: p.seed }), scale: 0.6 }, collider: { type: 'box', size: [0.6, 0.6, 0.6] } }), { seed }),
    scene.build((p, k) => ({ mesh: k.cylinder(5.2, 0.12, { segments: 48 }), material: { name: 'level floor', texture: tex(k, 'cobbles', { seed: p.seed + 7 }), scale: 1.5 }, collider: { type: 'cylinder', radius: 5.2, height: 0.12 } }), { seed }),
  ]);
  return { pillar, crate, floor };
}

export function setup(scene, kit, params, a) {
  const [cx, , cz] = center;
  scene.add(a.floor, { position: [cx, 0, cz] });
  for (let i = 0; i < 10; i++) { const t = (i / 10) * Math.PI * 2; scene.add(a.pillar, { position: [cx + Math.cos(t) * 4.4, 0.12, cz + Math.sin(t) * 4.4] }); }
  for (let i = 0; i < 6; i++) scene.add(a.crate, { position: [cx - 0.9 + (i % 3) * 0.65, 0.12 + Math.floor(i / 3) * 0.62, cz], rotation: [0, i * 11, 0], body: 'dynamic' });
  scene.light({ position: [cx, 2.6, cz], color: '#ffcf8a', intensity: 0.4, range: 9 });
  const spin = scene.add(a.crate, { position: [cx + 2, 1.6, cz + 2], static: false });
  scene.system((w, dt) => { const r = w.get(spin, 'transform').rotation; r[1] = (r[1] + dt * 90) % 360; });
}

export function teardown() {}
