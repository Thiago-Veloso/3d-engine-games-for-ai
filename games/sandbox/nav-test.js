export async function addNavTest(scene, kit) {
  const q = new URLSearchParams(location.search);
  if (q.get('navmesh') === '0') return null;
  const bounds = { min: [-40, -2, -40], max: [40, 12, 40] };
  const nav = scene.navmesh({
    name: 'walkers',
    agent: { radius: 0.35, height: 1.8, maxSlope: 40, stepHeight: 0.35 },
    bounds,
    areas: { mud: { cost: 4 }, wood: { cost: 1 } },
  });
  nav.volume({ area: 'mud', points: [[-14, 22], [-6, 20], [-4, 28], [-12, 31]], ymin: -1, ymax: 1 });
  nav.link({ start: [31, 1.44, 4.2], end: [33.4, 0, 4.2], bidirectional: false, kind: 'jump' });
  scene.engine.sandboxNav = nav;
  const count = Number(q.get('agents') || 0);
  if (count > 0 || q.get('carve') === '1') {
    for (const b of scene.physics.bodies) if (b.type === 'dynamic' && b.entity !== null && b.entity !== undefined) nav.obstacle({ body: b, padding: 0.05 });
    await addCart(scene, nav);
  }
  if (count > 0) await addCrowd(scene, kit, nav, count, bounds, Number(q.get('agentSeed') || 1));
  return nav;
}

async function addCrowd(scene, kit, nav, count, bounds, seed) {
  const rand = kit.noise.rng(seed);
  const body = await scene.build((p, k) => ({
    parts: [
      { mesh: k.cylinder(0.24, 1.25, { segments: 12 }).translate(0, 0.0, 0).merge(k.sphere(0.24, { widthSegments: 12, heightSegments: 8 }).translate(0, 1.25, 0)), material: { name: 'walker body', color: '#d9d4c7', roughness: 0.7 } },
      { mesh: k.sphere(0.17, { widthSegments: 12, heightSegments: 8 }).translate(0, 1.62, 0), material: { name: 'walker head', color: '#c58f6a', roughness: 0.6 } },
      { mesh: k.box(0.12, 0.08, 0.14).translate(0, 1.64, -0.17), material: { name: 'walker nose', color: '#2b2b2b', roughness: 0.5 } },
    ],
  }));
  await nav.whenReady();
  const crowd = nav.crowd({ budget: 1.5 });
  const randomPoint = () => {
    for (let i = 0; i < 20; i++) {
      const x = bounds.min[0] + 2 + rand() * (bounds.max[0] - bounds.min[0] - 4), z = bounds.min[2] + 2 + rand() * (bounds.max[2] - bounds.min[2] - 4);
      const r = nav.nearest([x, 0, z], { extents: [1, 4, 1] });
      if (r) return r.point;
    }
    return [0, 0, 0];
  };
  crowd.onArrive = (a) => a.moveTo(randomPoint());
  for (let i = 0; i < count; i++) {
    const id = scene.add(body, { position: [0, 0, 0], static: false, name: 'walker ' + i, collider: false });
    const a = crowd.add({ position: randomPoint(), entity: id, maxSpeed: 1.2 + rand() * 1.4, radius: 0.32 });
    a.moveTo(randomPoint());
  }
  scene.system(() => { for (const a of crowd.agents) if (a.state === 'failed' || a.state === 'partial') a.moveTo(randomPoint()); }, 5);
  scene.engine.sandboxCrowd = crowd;
  return crowd;
}

async function addCart(scene, nav) {
  const cart = await scene.build((p, k) => ({ mesh: k.box(3, 1.2, 1.6, { radius: 0.05, base: true }), material: { name: 'nav cart', color: '#8a5a2b', roughness: 0.7 } }));
  const id = scene.add(cart, { position: [-20, 0, -15], static: false, name: 'nav cart', collider: false });
  const ob = nav.obstacle({ entity: id, size: [3, 1.2, 1.6], padding: 0.05 });
  const t = scene.world.get(id, 'transform');
  scene.system((w, dt, time) => { t.position[0] = -10 + Math.sin(time * 0.12) * 12; }, 4);
  return ob;
}
