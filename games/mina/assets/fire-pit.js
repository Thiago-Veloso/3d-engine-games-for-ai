import { mix, STONE_LIT, STONE_MID, STONE_SHADE, STONE_MATERIAL } from '../shapes/stone.js';
import { lin } from '../shapes/stone.js';
import { barkTint } from '../shapes/wood.js';

const ASH = lin('#3a3632');
const CHAR = lin('#1e1a17');

export function build({ seed = 1, radius = 0.55 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const n = 9;
  const stones = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r.range(-0.12, 0.12), s = r.range(0.13, 0.18);
    const c = mix(mix(STONE_SHADE, STONE_MID, r.range(0.3, 1)), STONE_LIT, r.range(0, 0.3));
    stones.push(kit.icosphere(1, 0).scale(s * 1.2, s * 0.75, s).rotate(r.range(-10, 10), (a * 180) / Math.PI + r.range(-20, 20), r.range(-10, 10))
      .translate(Math.cos(a) * radius, s * 0.35, Math.sin(a) * radius).computeNormals({ flat: true }).colorize(() => [c[0], c[1], c[2], 0]));
  }
  const ash = kit.cylinder(radius * 0.85, 0.04, { segments: 9 }).translate(0, -0.01, 0).computeNormals({ flat: true }).colorize(() => [...ASH, 0]);
  const sticks = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + r.range(-0.3, 0.3), len = radius * r.range(1.1, 1.4);
    sticks.push(kit.cylinder(0.04, len, { segments: 5 }).translate(0, -len / 2, 0).rotate(0, 0, 70).rotate(0, (a * 180) / Math.PI, 0).translate(0, 0.15, 0));
  }
  const wood = barkTint(kit.Mesh.merge(...sticks).computeNormals({ flat: true }), kit, seed, 0.3).colorize((p) => { const t = Math.min(1, Math.hypot(p[0], p[2]) / (radius * 0.6)); const c = mix(CHAR, lin('#5a3a22'), t); return [c[0], c[1], c[2], 0]; });
  return {
    parts: [
      { name: 'stones', mesh: kit.Mesh.merge(...stones, ash).named('stones'), material: STONE_MATERIAL },
      { name: 'charred wood', mesh: wood.named('charred wood'), material: { name: 'charred wood', color: '#ffffff', roughness: 0.95 } },
    ],
    collider: { type: 'cylinder', radius: radius + 0.15, height: 0.3 },
  };
}
