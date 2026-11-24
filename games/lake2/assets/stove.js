// Box stove: a cast-iron firebox on four legs with a door whose draft slots glow, a top plate and a pipe collar. It brings
// its own flickering light with a shadow. Origin at the base center, door facing +Z. Params: seed, lit.
import { tex } from '../textures/tex.js';

export function build({ seed = 1, lit = true } = {}, kit) {
  const iron = new kit.Mesh(), glow = new kit.Mesh();
  const W = 0.62, D = 0.46, H = 0.48, LEG = 0.2;
  iron.merge(kit.box(W, H, D, { radius: 0.025, segments: 2, base: true }).translate(0, LEG, 0));
  iron.merge(kit.box(W + 0.06, 0.03, D + 0.06, { radius: 0.01, base: true }).translate(0, LEG + H, 0));       // top plate
  iron.merge(kit.box(W + 0.03, 0.03, D + 0.03, { radius: 0.01, base: true }).translate(0, LEG - 0.01, 0));    // bottom rim
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) iron.merge(kit.cylinder(0.025, LEG, { radiusTop: 0.018, segments: 8 }).translate(x * (W / 2 - 0.05), 0, z * (D / 2 - 0.05)));
  // door with a rim, hinges, a handle; draft slots in it glow from the fire
  iron.merge(kit.box(0.36, 0.28, 0.025, { radius: 0.01, base: true }).translate(0.02, LEG + 0.1, D / 2 + 0.012));
  iron.merge(kit.cylinder(0.012, 0.12, { segments: 8, center: true }).rotate(0, 0, 90).translate(0.27, LEG + 0.24, D / 2 + 0.05));
  for (let i = 0; i < 4; i++) glow.merge(kit.box(0.035, 0.012, 0.01, { base: true }).translate(-0.06 + i * 0.055, LEG + 0.15, D / 2 + 0.026));
  glow.merge(kit.box(0.5, 0.01, 0.3, { base: true }).translate(0, LEG + 0.005, 0.0));                              // embers seen under the door gap
  iron.merge(kit.cylinder(0.09, 0.06, { segments: 14 }).translate(0, LEG + H + 0.03, -D / 2 + 0.13));               // pipe collar
  return {
    parts: [
      { mesh: iron, material: { name: 'stove iron', texture: tex(kit, 'iron', { rustAmount: 0.18 }, seed), scale: 0.5 } },
      { mesh: glow, material: { name: 'stove glow', color: '#ff7a2a', emissive: '#ff6a1a', emissiveStrength: lit ? 14 : 0, castShadow: false } },
    ],
    lights: lit ? [{ position: [0, LEG + 0.32, D / 2 + 0.22], color: '#ff8a3c', intensity: 3, range: 5.5, flicker: 0.25, shadow: true, shadowBias: 0.04 }] : [],
    collider: { type: 'box', size: [W + 0.06, LEG + H + 0.03, D + 0.06], name: 'stove', surface: 'metal' },
  };
}
