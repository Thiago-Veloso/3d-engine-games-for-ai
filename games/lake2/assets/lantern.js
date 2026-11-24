// Hurricane lantern: a turned iron fount, a glass globe around a small flame, a wire guard and a bail handle. It brings its
// own warm light (shadowed when shadow is true). Origin at the base center. Params: seed, intensity, range, shadow, hanging,
// chain (meters of chain above the bail, for hanging from a beam).
import { tex } from '../textures/tex.js';

export function build({ seed = 1, intensity = 2.4, range = 6, shadow = true, hanging = false, chain = 0 } = {}, kit) {
  const iron = new kit.Mesh();
  iron.merge(kit.lathe([[0, 0], [0.075, 0], [0.08, 0.02], [0.075, 0.06], [0.05, 0.075], [0.035, 0.08], [0, 0.08]], { segments: 18 }));   // fount
  iron.merge(kit.lathe([[0, 0.255], [0.045, 0.255], [0.05, 0.27], [0.03, 0.29], [0.012, 0.3], [0, 0.3]], { segments: 14 }));            // top cap
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.4; iron.merge(kit.cylinder(0.004, 0.18, { segments: 4 }).translate(Math.cos(a) * 0.068, 0.078, Math.sin(a) * 0.068)); }
  iron.merge(kit.torus(0.068, 0.004, { radialSegments: 20, tubularSegments: 4 }).rotate(90, 0, 0).translate(0, 0.17, 0));
  const bail = kit.sweep(Array.from({ length: 9 }, (_, i) => { const a = Math.PI * (i / 8); return [Math.cos(a) * 0.08, 0.29 + Math.sin(a) * (hanging ? 0.1 : 0.06), 0]; }), { profile: 0.004, segments: 4 });
  iron.merge(bail);
  if (chain > 0) iron.merge(kit.cylinder(0.005, chain, { segments: 4 }).translate(0, 0.39, 0), kit.torus(0.012, 0.003, { radialSegments: 8, tubularSegments: 4 }).translate(0, 0.39, 0));
  const globe = kit.lathe([[0, 0.08], [0.04, 0.08], [0.06, 0.12], [0.064, 0.17], [0.055, 0.22], [0.035, 0.255], [0, 0.255]], { segments: 18 });
  const flame = kit.lathe([[0, 0.12], [0.008, 0.125], [0.01, 0.14], [0.004, 0.165], [0, 0.175]], { segments: 8 });
  return {
    parts: [
      { mesh: iron, material: { name: 'lantern iron', texture: tex(kit, 'iron', { color: '#3a3a36', rustAmount: 0.3 }, seed + 2), scale: 0.3, castShadow: false } },
      { mesh: globe, material: { name: 'lantern globe', color: '#fff1d8', emissive: '#ffb860', emissiveStrength: 1.6, roughness: 0.1, opacity: 0.55, castShadow: false } },
      { mesh: flame, material: { name: 'lantern flame', color: '#ffd28a', emissive: '#ffb050', emissiveStrength: 30, castShadow: false } },
    ],
    lights: [{ position: [0, 0.2, 0], color: '#ffb35c', intensity, range, flicker: 0.08, shadow, shadowBias: 0.03 }],
  };
}
