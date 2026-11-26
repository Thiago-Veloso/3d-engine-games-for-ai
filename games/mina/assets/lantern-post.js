import { barkTint } from '../shapes/wood.js';
import { lin } from '../shapes/stone.js';

const IRON = lin('#2c2a28');

export function build({ seed = 1, height = 2.5 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const lean = [r.range(-1.5, 1.5), r.range(-1.5, 1.5)];
  const post = kit.box(0.17, height + 0.2, 0.17, { radius: 0.02 }).translate(0, (height + 0.2) / 2 - 0.2, 0);
  const cap = kit.cylinder(0.12, 0.07, { radiusTop: 0.03, segments: 4 }).rotate(0, 45, 0).translate(0, height, 0);
  const arm = kit.box(0.62, 0.1, 0.1, { radius: 0.012 }).translate(0.27, height - 0.2, 0);
  const brace = kit.box(0.4, 0.07, 0.07, { radius: 0.01 }).rotate(0, 0, 42).translate(0.16, height - 0.38, 0);
  const peg = kit.box(0.04, 0.04, 0.14).translate(0.05, height - 0.2, 0);
  const wood = barkTint(kit.Mesh.merge(post, cap, arm, brace, peg).rotate(lean[0], 0, lean[1]).computeNormals({ flat: true }), kit, seed, height, true);
  const hx = 0.5, top = height - 0.25, hy = top - 0.52;
  const w = 0.24, h = 0.32;
  const frame = kit.Mesh.merge(
    kit.box(0.02, 0.06, 0.02).translate(hx, top - 0.03, 0),
    kit.cylinder(0.035, 0.014, { segments: 6 }).rotate(90, 0, 0).translate(hx, top - 0.09, 0.007),
    kit.box(w + 0.03, 0.035, w + 0.03).translate(hx, hy, 0),
    kit.box(w + 0.01, 0.03, w + 0.01).translate(hx, hy + h, 0),
    kit.cylinder(w * 0.72, 0.1, { radiusTop: 0.025, segments: 4 }).rotate(0, 45, 0).translate(hx, hy + h + 0.015, 0),
    ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => kit.box(0.02, h, 0.02).translate(hx + a * w / 2, hy + h / 2, b * w / 2)),
  ).rotate(lean[0], 0, lean[1]).colorize(() => [...IRON, 0]);
  const glass = kit.box(w - 0.02, h - 0.03, w - 0.02).translate(hx, hy + h / 2, 0).rotate(lean[0], 0, lean[1]);
  return {
    parts: [
      { name: 'post', mesh: wood.named('post'), material: { name: 'post wood', color: '#ffffff', roughness: 0.9 } },
      { name: 'frame', mesh: frame.computeNormals({ flat: true }).named('frame'), material: { name: 'lantern iron', color: '#ffffff', roughness: 0.6, metallic: 0.6 } },
      { name: 'glass', mesh: glass.named('glass'), material: { name: 'lantern glow', color: '#ffd890', emissive: '#ffb860', emissiveStrength: 2.5, roughness: 0.3 } },
    ],
    collider: { type: 'box', size: [0.24, height, 0.24] },
  };
}
