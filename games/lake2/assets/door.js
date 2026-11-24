// Cabin door leaf: vertical boards painted red (the scene's accent), two battens and a brace inside, strap hinges, a ring
// pull and a thumb latch. Origin at the bottom of the hinge edge; the leaf runs along +X, its outside faces +Z.
// Params: seed, width, height, color. The collider is a box (the game hangs it on a hinge joint, systems/door.js).
import { tex } from '../textures/tex.js';
import { board } from '../components/wood.js';

export function build({ seed = 3, width = 0.93, height = 2.03, color = '#93302a' } = {}, kit) {
  const r = kit.noise.rng(seed), th = 0.04;
  const wood = new kit.Mesh(), iron = new kit.Mesh();
  const n = 5, bw = width / n;
  for (let i = 0; i < n; i++) wood.merge(board(kit, r, bw - 0.004, height, th, (i + 0.5) * bw, 0, 0, { radius: 0.006 }));
  // inside: two battens and a diagonal brace (z < 0)
  for (const y of [0.28, height - 0.42]) wood.merge(board(kit, r, width - 0.1, 0.13, 0.03, width / 2, y, -th / 2 - 0.015, { radius: 0.006 }));
  const bl = Math.hypot(width - 0.22, height - 0.98), ang = (Math.atan2(height - 0.98, width - 0.22) * 180) / Math.PI;
  wood.merge(board(kit, r, bl, 0.12, 0.03, 0, 0, 0, { radius: 0.006, base: false, rotate: [0, 0, ang] }).translate(width / 2, height / 2 - 0.07, -th / 2 - 0.015));
  // outside: strap hinges from the hinge edge, a ring pull and a latch bar
  for (const y of [0.32, height - 0.36]) {
    iron.merge(kit.box(0.5, 0.045, 0.008, { radius: 0.003, base: true }).translate(0.25, y, th / 2 + 0.004));
    iron.merge(kit.cylinder(0.016, 0.12, { segments: 8, center: true }).translate(0.005, y + 0.02, th / 2 - 0.005));
    for (const x of [0.08, 0.22, 0.4]) iron.merge(kit.sphere(0.009, { widthSegments: 6, heightSegments: 4 }).translate(x, y + 0.022, th / 2 + 0.01));
  }
  iron.merge(kit.torus(0.045, 0.007, { radialSegments: 16, tubularSegments: 6 }).rotate(90, 0, 0).translate(width - 0.12, 1.0, th / 2 + 0.03));
  iron.merge(kit.box(0.04, 0.06, 0.02, { radius: 0.004, base: true }).translate(width - 0.12, 1.04, th / 2 + 0.01));
  iron.merge(kit.box(0.2, 0.02, 0.015, { radius: 0.003, base: true }).translate(width - 0.12, 1.08, -th / 2 - 0.008)); // latch bar inside
  return {
    parts: [
      { mesh: wood, material: { name: 'door paint', texture: tex(kit, 'planks', { color, variation: 0.12, plankCount: 5, weathered: 0.32, knots: 0.3 }, 6), scale: 1 } },
      { mesh: iron, material: { name: 'door iron', texture: tex(kit, 'iron', { rustAmount: 0.3 }, 2), scale: 0.4 } },
    ],
    collider: { type: 'box', size: [width, height, th], center: [width / 2, 0, 0], density: 450, name: 'door', surface: 'wood' },
  };
}
