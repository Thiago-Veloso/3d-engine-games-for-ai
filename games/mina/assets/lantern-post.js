import { barkTint } from '../shapes/wood.js';
import { lin } from '../shapes/stone.js';

const IRON = lin('#2c2a28');

export function build({ seed = 1, height = 1.55 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const post = kit.box(0.13, height, 0.13, { radius: 0.015 }).translate(0, height / 2 - 0.15, 0).rotate(r.range(-2, 2), 0, r.range(-2, 2));
  const arm = kit.box(0.42, 0.08, 0.08, { radius: 0.01 }).translate(0.17, height - 0.28, 0);
  const brace = kit.box(0.26, 0.06, 0.06).rotate(0, 0, 40).translate(0.1, height - 0.4, 0);
  const wood = barkTint(kit.Mesh.merge(post, arm, brace).computeNormals({ flat: true }), kit, seed, height, true);
  const hx = 0.34, hy = height - 0.58;
  const frame = kit.Mesh.merge(
    kit.box(0.17, 0.03, 0.17).translate(hx, hy, 0),
    kit.box(0.19, 0.035, 0.19).translate(hx, hy + 0.2, 0),
    kit.cylinder(0.06, 0.06, { radiusTop: 0.02, segments: 6 }).translate(hx, hy + 0.215, 0),
    kit.box(0.012, 0.1, 0.012).translate(hx, hy + 0.3, 0),
    ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => kit.box(0.015, 0.2, 0.015).translate(hx + a * 0.075, hy + 0.1, b * 0.075)),
  ).colorize(() => [...IRON, 0]);
  const glass = kit.box(0.13, 0.17, 0.13).translate(hx, hy + 0.1, 0);
  return {
    parts: [
      { name: 'post', mesh: wood.named('post'), material: { name: 'post wood', color: '#ffffff', roughness: 0.9 } },
      { name: 'frame', mesh: frame.named('frame'), material: { name: 'lantern iron', color: '#ffffff', roughness: 0.6, metallic: 0.6 } },
      { name: 'glass', mesh: glass.named('glass'), material: { name: 'lantern glow', color: '#ffd890', emissive: '#ffb860', emissiveStrength: 2.5, roughness: 0.3 } },
    ],
    collider: { type: 'box', size: [0.2, height, 0.2] },
  };
}
