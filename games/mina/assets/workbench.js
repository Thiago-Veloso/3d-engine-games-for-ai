import { lin, mix } from '../shapes/stone.js';

const PLANK = lin('#9a683e');
const PLANK_DARK = lin('#5e3d26');
const IRON = lin('#2b2826');

export function build({ seed = 1, length = 1.7, depth = 0.65, height = 0.9 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const tone = (c, a, b) => { const v = r.range(a, b); return c.map((x) => x * v); };
  const box = (w, h, d, c) => kit.box(w, h, d).colorize(() => [c[0], c[1], c[2], 0]);
  const wood = [], iron = [];
  const n = 4;
  for (let i = 0; i < n; i++) wood.push(box(length, 0.07, depth / n - 0.01, tone(mix(PLANK_DARK, PLANK, r.range(0.5, 1)), 0.9, 1.08)).translate(r.range(-0.02, 0.02), height - 0.035, -depth / 2 + (i + 0.5) * (depth / n)));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) wood.push(box(0.1, height - 0.07, 0.1, tone(PLANK_DARK, 0.95, 1.15)).translate(sx * (length / 2 - 0.12), (height - 0.07) / 2, sz * (depth / 2 - 0.08)));
  for (const sx of [-1, 1]) wood.push(box(0.06, 0.08, depth - 0.1, PLANK_DARK).translate(sx * (length / 2 - 0.12), 0.22, 0));
  for (let i = 0; i < 3; i++) wood.push(box((length - 0.3) / 3 - 0.01, 0.04, depth - 0.12, tone(PLANK, 0.8, 0.95)).translate(-length / 2 + 0.15 + (i + 0.5) * ((length - 0.3) / 3), 0.28, 0));
  wood.push(box(0.18, 0.12, 0.12, PLANK_DARK).translate(length / 2 - 0.15, height + 0.06, depth / 2 - 0.08));
  iron.push(box(0.02, 0.02, 0.22, IRON).translate(length / 2 - 0.15, height + 0.14, depth / 2 - 0.02));
  wood.push(box(0.03, 0.03, 0.3, PLANK_DARK).rotate(0, 25, 0).translate(-0.2, height + 0.03, 0.05));
  iron.push(box(0.06, 0.05, 0.14, IRON).rotate(0, 25, 0).translate(-0.27, height + 0.04, -0.08));
  iron.push(box(0.5, 0.008, 0.12, lin('#8a8c88')).rotate(0, -10, 0).translate(0.3, height + 0.01, -0.12));
  wood.push(box(0.1, 0.03, 0.04, PLANK_DARK).rotate(0, -10, 0).translate(0.6, height + 0.025, -0.07));
  wood.push(box(0.4, 0.12, 0.1, tone(PLANK, 1.05, 1.15)).translate(0.1, 0.36, -0.1), box(0.3, 0.1, 0.1, tone(PLANK, 1.05, 1.15)).translate(-0.3, 0.35, 0.12));
  return {
    parts: [
      { name: 'wood', mesh: kit.Mesh.merge(...wood).computeNormals({ flat: true }).named('wood'), material: { name: 'bench wood', color: '#ffffff', roughness: 0.88 } },
      { name: 'iron', mesh: kit.Mesh.merge(...iron).computeNormals({ flat: true }).named('iron'), material: { name: 'bench iron', color: '#ffffff', roughness: 0.5, metallic: 0.7 } },
    ],
    collider: { type: 'box', size: [length, height, depth] },
  };
}
