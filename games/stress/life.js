// Stress scene motion: particle emitters (area, columns, periodic bursts) and dynamic models moved every frame by a
// system, so the per-frame dynamic upload, particle passes and light list are all exercised.
export async function addLife(scene, kit, heightAt) {
  const w = scene.world;
  w.create({ particles: { kind: 'area', count: 4000, size: 0.03, speed: 0.4, extent: 30, color: '#e8e4d0', opacity: 0.6, wind: 0.8, wobble: 0.8 } });
  const fires = [[-14, 20], [18, 34], [-30, 70], [26, 96], [-8, 120], [40, -20]];
  for (const [x, z] of fires) {
    const y = heightAt(x, z);
    w.create({ particles: { kind: 'column', position: [x, y + 0.4, z], count: 80, size: 0.4, life: 9, speed: 0.6, spread: 0.6, color: '#8a8a88', opacity: 0.35, wind: 0.8, growth: 4, wobble: 0.4 } });
    w.create({ particles: { kind: 'column', position: [x, y + 0.1, z], count: 70, size: 0.18, life: 0.9, speed: 1.1, spread: 0.15, color: '#ff8a2a', opacity: 0.9, emissive: 1, growth: 0.3, wobble: 0.15 } });
    scene.light({ position: [x, y + 0.8, z], color: '#ff9a4a', intensity: 5, range: 9, flicker: 0.2 });
  }
  const sparks = { kind: 'burst', count: 40, size: 0.025, life: 0.8, speed: 4, gravity: 6, color: '#ffb040', opacity: 1, emissive: 1, upward: 2 };
  scene.system((world, dt, time) => {
    if (Math.floor(time * 2) === Math.floor((time - dt) * 2)) return;
    const [x, z] = fires[Math.floor(time * 2) % fires.length];
    world.create({ particles: { ...sparks, position: [x, heightAt(x, z) + 0.5, z] } });
  });

  // 200 dynamic orbs circling over the plain (static: false: uploaded every frame)
  const orb = await scene.build((p, k) => ({ mesh: k.sphere(0.35, { widthSegments: 20, heightSegments: 14 }), material: { name: 'orb', color: '#d0d4d8', roughness: 0.2, metallic: 1 } }));
  const orbs = [];
  for (let i = 0; i < 200; i++) orbs.push(scene.add(orb, { position: [0, 0, 0], static: false, collider: false, name: 'orb' }));
  scene.system((world, dt, time) => {
    orbs.forEach((id, i) => {
      const a = time * 0.3 + i * 0.0314 * 2, r = 22 + (i % 5) * 3;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      world.get(id, 'transform').position = [x, heightAt(x, z) + 2.5 + Math.sin(time + i) * 0.6, z];
    });
  });
}
