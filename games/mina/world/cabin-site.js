import { cabinProps } from '../assets/cabin.js';

export async function placeCabin(scene, { position, stage = 0, seed = 1, groundAt = () => position[1] }) {
  const [x, y, z] = position;
  const id = scene.add(await scene.asset('cabin', { seed, stage }), { position: [x, y, z] });
  const props = [];
  for (const p of cabinProps({ stage })) {
    const px = x + p.at[0], pz = z + p.at[1];
    const py = p.y != null ? y + p.y : groundAt(px, pz);
    props.push(scene.add(await scene.asset(p.asset, p.params), { position: [px, py, pz], rotation: [0, p.yaw ?? 0, 0], ...(p.asset === 'flowers' ? { collider: false } : {}) }));
  }
  return { id, props };
}
