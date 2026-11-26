import { mix, STONE_LIT, STONE_MID, STONE_SHADE, STONE_MATERIAL } from '../shapes/stone.js';
import { lin } from '../shapes/stone.js';
import { barkTint } from '../shapes/wood.js';

const ASH = lin('#3a3632');
const CHAR = lin('#1e1a17');
const IRON = lin('#2a2725');

export function build({ seed = 1, radius = 0.5, tripod = true } = {}, kit) {
  const r = kit.noise.rng(seed);
  const n = 11;
  const stones = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r.range(-0.08, 0.08), s = r.range(0.15, 0.2);
    const c = mix(mix(STONE_SHADE, STONE_MID, r.range(0.3, 1)), STONE_LIT, r.range(0, 0.3));
    stones.push(kit.icosphere(1, 0).scale(s * 1.25, s * 0.85, s).rotate(r.range(-10, 10), -(a * 180) / Math.PI + 90 + r.range(-15, 15), r.range(-12, 12))
      .translate(Math.cos(a) * radius, s * 0.45, Math.sin(a) * radius).computeNormals({ flat: true }).colorize(() => [c[0], c[1], c[2], 0]));
  }
  const ash = kit.cylinder(radius * 0.9, 0.05, { radiusTop: radius * 0.8, segments: 10 }).translate(0, -0.01, 0).computeNormals({ flat: true })
    .colorize((p) => { const t = Math.min(1, Math.hypot(p[0], p[2]) / radius); const c = mix(ASH, CHAR, 1 - t); return [c[0], c[1], c[2], 0]; });
  const sticks = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + r.range(-0.3, 0.3), len = radius * r.range(1.15, 1.4);
    sticks.push(kit.cylinder(r.range(0.04, 0.055), len, { segments: 6 }).translate(0, -len / 2, 0).rotate(0, 0, 68).rotate(0, (a * 180) / Math.PI, 0).translate(0, 0.2, 0));
  }
  const wood = barkTint(kit.Mesh.merge(...sticks).computeNormals({ flat: true }), kit, seed, 0.3).colorize((p) => { const t = Math.min(1, Math.hypot(p[0], p[2]) / (radius * 0.6)); const c = mix(CHAR, lin('#5a3a22'), t); return [c[0], c[1], c[2], 0]; });
  const parts = [
    { name: 'stones', mesh: kit.Mesh.merge(...stones, ash).named('stones'), material: STONE_MATERIAL },
    { name: 'charred wood', mesh: wood.named('charred wood'), material: { name: 'charred wood', color: '#ffffff', roughness: 0.95 } },
  ];
  if (tripod) {
    const top = 1.25, spread = radius + 0.28;
    const legs = [0, 1, 2].map((i) => {
      const a = (i / 3) * Math.PI * 2 + 0.4;
      const foot = [Math.cos(a) * spread, -0.05, Math.sin(a) * spread];
      return kit.sweep([foot, [-foot[0] * 0.08, top + 0.12, -foot[2] * 0.08]], { profile: 1, radius: 0.028, segments: 5, caps: true });
    });
    const lash = kit.cylinder(0.05, 0.12, { segments: 6 }).translate(0, top - 0.06, 0);
    const poles = barkTint(kit.Mesh.merge(...legs, lash).computeNormals({ flat: true }), kit, seed + 5, top);
    const potY = 0.42, potR = 0.17;
    const pot = kit.Mesh.merge(
      kit.lathe([[0.001, 0], [potR * 0.7, 0.005], [potR, 0.06], [potR * 1.04, 0.16], [potR * 0.95, 0.22], [potR * 1.0, 0.235], [potR * 0.9, 0.24], [0.001, 0.2]], { segments: 9 }).translate(0, potY, 0),
      kit.box(0.012, top - potY - 0.3, 0.012).translate(0, potY + 0.3 + (top - potY - 0.3) / 2, 0),
      ...[-1, 1].map((s) => kit.box(0.012, 0.09, 0.012).rotate(0, 0, s * 38).translate(s * potR * 0.6, potY + 0.27, 0)),
    ).computeNormals({ flat: true }).colorize(() => [...IRON, 0]);
    parts.push({ name: 'tripod', mesh: poles.named('tripod'), material: { name: 'tripod wood', color: '#ffffff', roughness: 0.9 } });
    parts.push({ name: 'pot', mesh: pot.named('pot'), material: { name: 'pot iron', color: '#ffffff', roughness: 0.55, metallic: 0.7 } });
  }
  return { parts, collider: { type: 'cylinder', radius: radius + 0.2, height: 0.35 } };
}
