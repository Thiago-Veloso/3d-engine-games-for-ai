import { ringCap, barkTint } from '../shapes/wood.js';
import { lin } from '../shapes/stone.js';

const IRON = lin('#34322f');
const FACE = lin('#6d6c68');

export function build({ seed = 1, stump = 0.48 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const rad = 0.3, sides = 8;
  const top = ringCap(kit, rad, stump, { rings: 3, sides, seed });
  const bark = barkTint(kit.Mesh.merge(
    kit.cylinder(rad * 1.04, stump, { radiusTop: rad, segments: sides, caps: false }),
    kit.cylinder(rad * 1.35, 0.1, { radiusTop: rad * 1.04, segments: sides, caps: false }).translate(0, -0.04, 0),
  ).computeNormals({ flat: true }), kit, seed, stump);
  const y = stump;
  const body = kit.Mesh.merge(
    kit.box(0.3, 0.07, 0.22).translate(0, y + 0.035, 0),
    kit.box(0.16, 0.12, 0.12).translate(0, y + 0.13, 0),
    kit.box(0.42, 0.09, 0.15).translate(0.02, y + 0.235, 0),
    kit.extrude([[0, 0], [0.24, 0.07], [0.24, 0.09], [0, 0.09]], 0.11).translate(0.23, y + 0.19, -0.055),
    kit.box(0.08, 0.07, 0.15).translate(-0.22, y + 0.245, 0),
  ).rotate(0, r.range(-8, 8), 0).computeNormals({ flat: true });
  const metal = body.colorize((p, n) => { const c = n[1] > 0.8 && p[1] > y + 0.27 ? FACE : IRON; return [c[0], c[1], c[2], 0]; });
  const hammer = kit.Mesh.merge(kit.box(0.3, 0.025, 0.03).colorize(() => [...lin('#6a4628'), 0]).translate(0.0, y + 0.012, 0.2), kit.box(0.05, 0.05, 0.1).colorize(() => [...IRON, 0]).translate(0.15, y + 0.025, 0.2)).rotate(0, 20, 0);
  return {
    parts: [
      { name: 'stump', mesh: bark.named('stump'), material: { name: 'anvil stump', color: '#ffffff', roughness: 0.92 } },
      { name: 'rings', mesh: top.mesh.computeNormals({ flat: true }).named('rings'), material: { name: 'cut wood', color: '#ffffff', roughness: 0.8 } },
      { name: 'anvil', mesh: kit.Mesh.merge(metal, hammer).named('anvil'), material: { name: 'anvil iron', color: '#ffffff', roughness: 0.45, metallic: 0.8 } },
    ],
    collider: { type: 'cylinder', radius: rad * 1.1, height: stump + 0.3 },
  };
}
