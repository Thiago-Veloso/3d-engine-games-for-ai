import { lin } from '../shapes/stone.js';

const WALL = lin('#9a7a58');
const DOOR = lin('#4a3424');

export function build({ width = 5.2, depth = 4.4, height = 2.6 } = {}, kit) {
  const block = kit.box(width, height, depth).translate(0, height / 2, 0).colorize(() => [...WALL, 0]);
  const door = kit.box(0.06, 2.0, 1.0).translate(width / 2 + 0.03, 1.0, 0.6).colorize(() => [...DOOR, 0]);
  return {
    parts: [{ name: 'placeholder', mesh: kit.Mesh.merge(block, door).named('placeholder'), material: { name: 'cabin placeholder', color: '#ffffff', roughness: 0.9, opacity: 0.55 } }],
    collider: { type: 'box', size: [width, height, depth] },
  };
}
