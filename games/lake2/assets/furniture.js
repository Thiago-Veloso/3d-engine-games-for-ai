// Cabin furniture, one family of plank-built pieces: kind 'table' (1.1 x 0.7 m, 75 cm), 'stool' (three splayed legs,
// 45 cm), 'bed' (a cot with a straw mattress, a wool blanket and a pillow), 'bench' (porch bench), 'shelf' (wall shelf
// with jars and tins), 'rug' (striped wool). Origin at the base center, front +Z. Params: kind, seed, color (blanket, rug).
import { tex } from '../textures/tex.js';
import { board, grain } from '../components/wood.js';

const WOOD = (kit, seed, color = '#8a6440') => tex(kit, 'planks', { color, plankCount: 4, weathered: 0.15, knots: 0.6 }, seed);

export function build({ kind = 'table', seed = 1, color = '#7a2f2a' } = {}, kit) {
  const r = kit.noise.rng(seed), wood = new kit.Mesh();
  const Wd = (w, h, d, x, y, z, rad = 0.008) => wood.merge(board(kit, r, w, h, d, x, y, z, { radius: rad }));
  const woodPart = (name, c) => ({ mesh: wood, material: { name, texture: WOOD(kit, seed + 10, c), scale: 1 } });
  if (kind === 'table') {
    for (let i = 0; i < 3; i++) Wd(1.1, 0.04, 0.7 / 3 - 0.006, 0, 0.71, -0.7 / 3 + i * 0.7 / 3, 0.006);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) Wd(0.06, 0.71, 0.06, x * 0.47, 0, z * 0.27);
    for (const s of [-1, 1]) { Wd(0.88, 0.09, 0.025, 0, 0.6, s * 0.27); Wd(0.025, 0.09, 0.48, s * 0.47, 0.6, 0); }
    Wd(0.88, 0.05, 0.04, 0, 0.14, 0);                                                     // stretcher
    return { parts: [woodPart('table wood', '#8c6a46')], collider: { type: 'box', size: [1.1, 0.75, 0.7], name: 'table', surface: 'wood' } };
  }
  if (kind === 'stool') {
    wood.merge(grain(kit, r, kit.cylinder(0.17, 0.04, { segments: 18 }).translate(0, 0.42, 0)));
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + r.range(-0.1, 0.1);
      wood.merge(grain(kit, r, kit.cylinder(0.02, 0.46, { radiusTop: 0.016, segments: 6 }).rotate(0, 0, 9).rotate(0, (-a * 180) / Math.PI, 0).translate(Math.cos(a) * 0.1, -0.02, Math.sin(a) * 0.1)));
    }
    return { parts: [woodPart('stool wood', '#7e5e40')], collider: { type: 'cylinder', radius: 0.18, height: 0.46, surface: 'wood' } };
  }
  if (kind === 'bench') {
    for (const z of [-0.08, 0.08]) Wd(1.5, 0.04, 0.15, 0, 0.42, z);
    for (const s of [-1, 1]) { Wd(0.05, 0.42, 0.32, s * 0.6, 0, 0); Wd(0.05, 0.06, 0.4, s * 0.6, 0.3, 0); }
    Wd(1.25, 0.05, 0.04, 0, 0.18, 0);
    return { parts: [woodPart('bench wood', '#7a6a58')], collider: { type: 'box', size: [1.5, 0.46, 0.4], surface: 'wood' } };
  }
  if (kind === 'bed') {
    const L = 1.95, Wb = 0.9;
    for (const s of [-1, 1]) { Wd(L, 0.18, 0.05, 0, 0.22, s * (Wb / 2 - 0.025)); }
    Wd(0.05, 0.75, Wb, -L / 2 + 0.025, 0, 0); Wd(0.05, 0.5, Wb, L / 2 - 0.025, 0, 0);       // head and foot boards
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) Wd(0.07, 0.42, 0.07, x * (L / 2 - 0.035), 0, z * (Wb / 2 - 0.035));
    for (let i = 0; i < 6; i++) Wd(0.08, 0.025, Wb - 0.1, -L / 2 + 0.2 + i * 0.31, 0.36, 0);  // slats
    const mattress = kit.box(L - 0.12, 0.13, Wb - 0.1, { radius: 0.05, segments: 3, base: true }).translate(0, 0.385, 0);
    // a wool blanket over the foot two thirds, sagging over the sides
    const blanket = kit.box(1.25, 0.03, Wb + 0.06, { radius: 0.012, segments: 2, base: true });
    blanket.deform(([x, y, z]) => { const out = Math.max(0, Math.abs(z) - (Wb - 0.12) / 2); return [x + Math.sin(z * 9 + x * 3) * 0.01, y - out * 2.4 + Math.sin(x * 7) * 0.008, Math.sign(z) * Math.min(Math.abs(z), (Wb - 0.12) / 2 + out * 0.25)]; });
    blanket.translate(0.3, 0.505, 0).computeNormals();
    const pillow = kit.box(0.32, 0.1, 0.55, { radius: 0.045, segments: 3, base: true }).translate(-L / 2 + 0.26, 0.51, 0);
    pillow.deform(([x, y, z]) => [x, y - Math.pow(Math.abs(z) / 0.28, 4) * 0.03, z]);
    return {
      parts: [
        woodPart('bed wood', '#86623f'),
        { mesh: kit.Mesh.merge(mattress, pillow), material: { name: 'linen', texture: tex(kit, 'wool', { color: '#cfc4ad', stripe: '#b8ab92', threads: 64, stripes: 1 }, 2), scale: 0.6 } },
        { mesh: blanket, material: { name: 'blanket', texture: tex(kit, 'wool', { color, stripe: '#2a2a2a', threads: 40, stripes: 2 }, 3), scale: 1.25 } },
      ],
      collider: { type: 'box', size: [L, 0.52, Wb], name: 'bed', surface: 'cloth' },
    };
  }
  if (kind === 'shelf') {
    for (const y of [0, 0.38]) Wd(1.0, 0.03, 0.22, 0, y, 0);
    for (const s of [-1, 1]) { const br = kit.box(0.03, 0.14, 0.18, { base: true }).translate(s * 0.4, -0.15, -0.01); wood.merge(grain(kit, r, br)); }
    const jars = new kit.Mesh(), tins = new kit.Mesh();
    for (let i = 0; i < 5; i++) {
      const x = -0.4 + i * 0.2 + r.range(-0.03, 0.03), y = i % 2 ? 0.03 : 0.41, h = r.range(0.1, 0.18), rad = r.range(0.035, 0.05);
      if (i % 3 === 1) tins.merge(kit.cylinder(rad, h * 0.8, { segments: 12 }).translate(x, y, r.range(-0.03, 0.03)));
      else jars.merge(kit.lathe([[0, 0], [rad, 0], [rad, h * 0.8], [rad * 0.7, h * 0.9], [rad * 0.7, h], [0, h]], { segments: 12 }).translate(x, y, r.range(-0.03, 0.03)));
    }
    return { parts: [woodPart('shelf wood', '#7a5a3a'),
      { mesh: jars, material: { name: 'jar glass', color: '#9fb59a', roughness: 0.1, transmission: 0.7, ior: 1.5, thickness: 0.02 } },
      { mesh: tins, material: { name: 'tins', texture: tex(kit, 'iron', { color: '#6a6a62', rustAmount: 0.45 }, 4), scale: 0.3 } }] };
  }
  // rug
  const rug = kit.box(1.7, 0.012, 1.05, { radius: 0.004, segments: 1, base: true });
  rug.deform(([x, y, z]) => [x, y + (y > 0.006 ? Math.max(0, Math.sin(x * 2.1 + 1) * 0.004) : 0), z]);
  return { parts: [{ mesh: rug, material: { name: 'rug', texture: tex(kit, 'wool', { color, stripe: '#d8c49a', threads: 36, stripes: 3 }, 5), scale: 1.05 } }] };
}
