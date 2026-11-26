import { ringCap, barkTint } from '../shapes/wood.js';

export function build({ seed = 1, radius = 0.12, length = 0.7, warm = false } = {}, kit) {
  const sides = 7;
  const side = barkTint(kit.cylinder(radius, length, { segments: sides, caps: false }).computeNormals({ flat: true }), kit, seed, length, warm);
  const top = ringCap(kit, radius, length, { rings: 3, sides, seed }).mesh;
  const bottom = ringCap(kit, radius, 0, { rings: 3, sides, seed: seed + 1, up: -1 }).mesh;
  const center = (m) => m.translate(0, -length / 2, 0).rotate(0, 0, 90).translate(0, radius, 0);
  return {
    parts: [
      { name: 'bark', mesh: center(side).named('bark'), material: { name: warm ? 'fallen log bark' : 'log bark', color: '#ffffff', roughness: 0.92 } },
      { name: 'ends', mesh: center(kit.Mesh.merge(top, bottom).computeNormals({ flat: true })).named('ends'), material: { name: 'cut wood', color: '#ffffff', roughness: 0.8 } },
    ],
    collider: { type: 'hull', mesh: center(kit.cylinder(radius, length, { segments: sides })) },
  };
}
