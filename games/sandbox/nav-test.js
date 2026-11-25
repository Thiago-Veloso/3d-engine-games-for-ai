export function addNavTest(scene) {
  const q = new URLSearchParams(location.search);
  if (q.get('navmesh') === '0') return null;
  const nav = scene.navmesh({
    name: 'walkers',
    agent: { radius: 0.35, height: 1.8, maxSlope: 40, stepHeight: 0.35 },
    bounds: { min: [-40, -2, -40], max: [40, 12, 40] },
    areas: { mud: { cost: 4 }, wood: { cost: 1 } },
  });
  nav.volume({ area: 'mud', points: [[-14, 22], [-6, 20], [-4, 28], [-12, 31]], ymin: -1, ymax: 1 });
  nav.link({ start: [31, 1.44, 4.2], end: [33.4, 0, 4.2], bidirectional: false, kind: 'jump' });
  scene.engine.sandboxNav = nav;
  return nav;
}
