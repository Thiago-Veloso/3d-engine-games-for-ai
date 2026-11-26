import { lin, mix, blade, plantMaterial, windWeights } from '../shapes/plants.js';

const ROOT = lin('#6aa632');
const MID = lin('#7ab83a');
const TIP = lin('#b8d85a');

export function build({ seed = 1, height = 0.7, radius = 0.22, blades } = {}, kit) {
  const r = kit.noise.rng(seed);
  const n = blades ?? Math.round(r.range(18, 24));
  const tone = r.range(0, 1);
  const list = [];
  for (let i = 0; i < n; i++) {
    const a = r.range(0, Math.PI * 2), d = radius * Math.sqrt(r.range(0, 1));
    const out = d / radius;
    const h = height * r.range(0.55, 1.1) * (1 - out * 0.3);
    const lean = 4 + out * 14 + r.range(0, 6);
    const tip = mix(mix(MID, TIP, r.range(0.3, 1)), TIP, tone * 0.4);
    list.push(blade(kit, {
      width: r.range(0.08, 0.12), height: h, thick: 0.012, taper: r.range(0.82, 0.95),
      color0: mix(ROOT, MID, r.range(0.3, 0.6)), color1: tip,
      twist: r.range(-50, 50), tilt: [lean, 0], yaw: 90 - (a * 180) / Math.PI,
      at: [Math.cos(a) * d, -0.02, Math.sin(a) * d],
    }));
  }
  const mesh = windWeights(kit.Mesh.merge(...list), height, 1);
  return { parts: [{ name: 'blades', mesh: mesh.named('blades'), material: plantMaterial('tall grass', { translucency: 0.45, translucencyColor: '#e8f08a' }) }] };
}
