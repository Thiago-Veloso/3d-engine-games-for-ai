import { WOOD_TRIM } from '../textures/trim.js';

const TEX = '/games/sandbox/textures/trim.js';

export async function build({ seed = 1 } = {}, kit) {
  const { outline } = kit, boards = [];
  const board = (w, t, len) => kit.extrude(outline.rect(-w / 2, -t / 2, w / 2, t / 2), len, { bevel: 0.004, corners: 0.002 });
  for (let i = 0; i < 3; i++) boards.push(board(0.11, 0.028, 1.2).rotate(0, 90, 0).translate(-0.6, 0.45, -0.12 + i * 0.12));
  for (const x of [-0.5, 0.5]) for (const z of [-0.14, 0.14]) boards.push(board(0.07, 0.07, 0.436).rotate(-90, 0, 0).translate(x, 0, z));
  for (const x of [-0.5, 0.5]) boards.push(board(0.03, 0.09, 0.36).translate(x, 0.33, -0.18));
  const mesh = await kit.trim.map(kit.Mesh.merge(...boards), WOOD_TRIM, {
    seed,
    strip: (c) => (c.width < 0.008 ? 'bevel' : Math.abs(c.length - c.width) < 0.02 && c.width < 0.12 ? 'end' : c.width < 0.04 ? 'edge' : 'face'),
  });
  return { parts: [{ mesh, material: { name: `trim bench ${JSON.stringify(mesh.trimStats.strips)}`, texture: kit.tex('woodTrim', {}, { module: TEX }), scale: 1 } }] };
}
