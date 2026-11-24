// Fishing rod: a tapered varnished cane blank with wire guides and silk wraps, a cork grip, a small brass-and-iron
// centrepin reel under it. Origin at the hand on the grip; the rod points along -Z (forward when held), the tip at
// z = -length + 0.3. The blank bends at runtime: its material's params[0..2] are a world-space offset of the tip (a
// vertex hook bends it in a smooth curve, more toward the tip). Params: seed, length.
import { tex } from '../textures/tex.js';

export const ROD = { length: 2.4, butt: 0.3 };   // butt: how far the rod reaches behind the hand

export function build({ seed = 1, length = ROD.length } = {}, kit) {
  const L = length, B = ROD.butt, r = kit.noise.rng(seed);
  // the blank: a cylinder along +Y from the butt, turned to point along -Z
  const blank = kit.cylinder(0.0085, L, { radiusTop: 0.0022, segments: 8, heightSegments: 24 }).rotate(-90, 0, 0).translate(0, 0, B);
  for (let i = 1; i <= 6; i++) {                                     // guides: small rings standing under the blank, closer toward the tip
    const z = B - L * (0.28 + 0.7 * Math.pow(i / 6, 1.15)), rr = 0.009 - i * 0.0009;
    blank.merge(kit.torus(rr, 0.0011, { radialSegments: 10, tubularSegments: 3 }).translate(0, -0.012 - rr, z));
    blank.merge(kit.cylinder(0.0035, 0.024, { radiusTop: 0.0028, segments: 6 }).rotate(-90, 0, 0).translate(0, 0, z + 0.012));   // silk wrap
  }
  blank.merge(kit.cylinder(0.0034, 0.012, { segments: 6 }).rotate(-90, 0, 0).translate(0, 0, B - L + 0.006));   // tip-top
  blank.colorize((q) => { const t = Math.min(1, (B - q[2]) / L); const s = 0.85 + 0.15 * Math.sin(t * 40 + r() * 0.1); return [s, s * 0.97, s * 0.92]; });
  const cork = kit.lathe([[0, 0], [0.0125, 0], [0.0145, 0.02], [0.0155, 0.12], [0.0145, 0.3], [0.0115, 0.34], [0, 0.34]], { segments: 14 }).rotate(-90, 0, 0).translate(0, 0, B - 0.02);
  cork.uvBox(0.06);
  const reel = new kit.Mesh();
  reel.merge(kit.cylinder(0.038, 0.026, { segments: 22, center: true }).rotate(0, 0, 90).translate(0, -0.055, B - 0.06));   // drum
  reel.merge(kit.box(0.012, 0.03, 0.05, { radius: 0.003 }).translate(0, -0.03, B - 0.06));                            // foot
  reel.merge(kit.cylinder(0.004, 0.035, { segments: 6 }).rotate(0, 0, 90).translate(0.03, -0.055 + 0.022, B - 0.06));   // handle
  return {
    parts: [
      { mesh: blank, material: { name: 'rod blank', color: '#a8743e', roughness: 0.3, params: [0, 0, 0, 0],
        shader: { vertex: `let rk = clamp((${B.toFixed(3)} - local.z) / ${L.toFixed(3)}, 0.0, 1.0); wp += mat.user[0].xyz * (rk * rk * (1.6 - 0.6 * rk));` } } },
      { mesh: cork, material: { name: 'rod cork', texture: tex(kit, 'endGrain', { color: '#b8915e' }, seed + 4), scale: 0.06, roughness: 0.8 } },
      { mesh: reel, material: { name: 'rod reel', texture: tex(kit, 'iron', { color: '#4a4640', rustAmount: 0.15 }, seed + 5), scale: 0.15, metallic: 0.6, roughness: 0.45 } },
    ],
  };
}
