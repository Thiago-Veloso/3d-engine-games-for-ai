import { build as chair } from './chair.js';

export async function build(params = {}, kit) {
  const res = await chair(params, kit), m = kit.Mesh.merge(...res.parts.map((p) => p.mesh.clone()));
  const mesh = await kit.unwrap(m, { layout: 'atlas', resolution: 1024 });
  return { parts: [{ mesh, material: { name: `chair atlas, fill ${mesh.unwrapStats.fill}`, color: '#b4a690', roughness: 0.62 } }] };
}
