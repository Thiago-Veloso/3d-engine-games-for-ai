// Pier: weathered deck boards across two stringers on pairs of round posts driven into the lake bed, a bollard at the end
// and a coil of rope. Origin at the shore end on the deck's centerline at y = 0 (place it so the deck is at deckY), running
// along +Z. Params: seed, length, width, deckY (deck height above the origin), post (how deep posts reach below the origin).
import { tex } from '../textures/tex.js';
import { board, grain } from '../components/wood.js';

export function build({ seed = 2, length = 9, width = 1.6, deckY = 0.5, post = 2.2 } = {}, kit) {
  const r = kit.noise.rng(seed), wood = new kit.Mesh(), posts = new kit.Mesh(), rope = new kit.Mesh();
  const n = Math.round(length / 0.19);
  for (let i = 0; i < n; i++) {
    if (i > 4 && r() < 0.03) continue;                                               // a missing board
    const z = (i + 0.5) * (length / n), w = width + r.range(-0.04, 0.04);
    wood.merge(board(kit, r, w, 0.035, length / n - 0.014, r.range(-0.02, 0.02), deckY - 0.035, z, { radius: 0.006, tone: [0.75, 1.05] }).rotate(0, r.range(-1, 1), 0));
  }
  for (const s of [-1, 1]) wood.merge(board(kit, r, 0.07, 0.18, length, s * (width / 2 - 0.15), deckY - 0.215, length / 2));
  for (let z = 0.3; z < length; z += 2.1) {
    for (const s of [-1, 1]) {
      const p = kit.cylinder(0.08, deckY + post + 0.05, { radiusTop: 0.075, segments: 10 }).rotate(r.range(-2, 2), 0, r.range(-2, 2)).translate(s * (width / 2 - 0.04), -post, z);
      posts.merge(grain(kit, r, p));
    }
    wood.merge(board(kit, r, width + 0.1, 0.12, 0.06, 0, deckY - 0.33, z + 0.1));      // cross brace under the deck
  }
  posts.merge(grain(kit, r, kit.cylinder(0.09, 0.45, { segments: 10 }).translate(width / 2 - 0.15, deckY, length - 0.35)));   // bollard
  posts.colorize((q) => { const k = Math.min(1, Math.max(0, (q[1] + 0.15) / 0.4)); const s = 0.45 + 0.55 * k; return [s * 0.95, s, s * 0.9]; }); // wet and green at the waterline
  for (let i = 0; i < 4; i++) rope.merge(kit.torus(0.16 - i * 0.012, 0.014, { radialSegments: 24, tubularSegments: 6 }).rotate(90, 0, 0).translate(width / 2 - 0.4, deckY + 0.014 + i * 0.022, length - 0.8));
  rope.merge(kit.sweep([[width / 2 - 0.25, deckY + 0.1, length - 0.75], [width / 2 - 0.18, deckY + 0.3, length - 0.4], [width / 2 - 0.15, deckY + 0.38, length - 0.35]], { profile: 0.014, segments: 6 }));
  return {
    parts: [
      { mesh: wood, material: { name: 'pier boards', texture: tex(kit, 'planks', { color: '#7e6c58', weathered: 0.65, plankCount: 4 }, 12), scale: 1 } },
      { mesh: posts, material: { name: 'pier posts', texture: tex(kit, 'bark', { color: '#4e4438', light: '#7a6e5e', ridges: 10, plates: 0, moss: 0.25 }, 13), scale: 0.6 } },
      { mesh: rope, material: { name: 'rope', texture: tex(kit, 'wool', { color: '#a89068', stripe: '#a89068', threads: 24, stripes: 1 }, 7), scale: 0.15 } },
    ],
    collider: [{ type: 'box', size: [width, 0.15, length], center: [0, deckY - 0.15, length / 2], walkable: true, name: 'pier', surface: 'wood' },
      { type: 'cylinder', radius: 0.09, height: 0.45, base: deckY, center: [width / 2 - 0.15, deckY, length - 0.35] }],
  };
}
