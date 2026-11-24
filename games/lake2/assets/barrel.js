// Rain barrel: a bulging body of staves (lathe, planks texture with one plank per stave), three iron hoops, a lid.
// Origin at the base center. Params: seed, height, color.
import { tex } from '../textures/tex.js';

export function build({ seed = 1, height = 0.9, color = '#6e5238' } = {}, kit) {
  const R = height * 0.36, prof = [[0, 0], [R * 0.86, 0], [R * 0.95, height * 0.25], [R, height * 0.5], [R * 0.95, height * 0.75], [R * 0.86, height], [R * 0.8, height], [R * 0.8, height - 0.04], [0, height - 0.04]];
  const body = kit.lathe(prof, { segments: 20 });
  for (let i = 0; i < body.vertexCount; i++) { // uv: around the barrel in staves (u), up the barrel (v)
    const a = Math.atan2(body.p[i * 3 + 2], body.p[i * 3]); body.uv[i * 2] = (a / (Math.PI * 2) + 0.5) * 4; body.uv[i * 2 + 1] = body.p[i * 3 + 1];
  }
  body.colorize((q) => { const s = 0.6 + 0.4 * Math.min(1, q[1] / 0.3); return [s, s, s]; });
  const hoops = new kit.Mesh();
  for (const t of [0.12, 0.5, 0.88]) { const rr = t === 0.5 ? R + 0.004 : R * 0.93 + 0.006; hoops.merge(kit.cylinder(rr, 0.045, { segments: 24, caps: false, center: true }).translate(0, height * t, 0)); }
  return {
    parts: [
      { mesh: body, material: { name: 'barrel staves', texture: tex(kit, 'planks', { color, plankCount: 4, weathered: 0.3, gap: 0.006 }, seed + 20), scale: 1 } },
      { mesh: hoops, material: { name: 'barrel hoops', texture: tex(kit, 'iron', { rustAmount: 0.55 }, 3), scale: 0.4, doubleSided: true } },
    ],
    collider: { type: 'cylinder', radius: R, height, surface: 'wood' },
  };
}
