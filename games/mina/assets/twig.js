import { lin, mix } from '../shapes/plants.js';

const BARK = lin('#241d18');
const BARK_TIP = lin('#4a3a2e');

export function build({ seed = 1, size = 0.9, lying = false } = {}, kit) {
  const r = kit.noise.rng(seed);
  const pieces = [];
  const grow = (start, dir, len, rad, depth) => {
    const pts = [start];
    let p = start, d = dir;
    const steps = 4;
    for (let i = 0; i < steps; i++) {
      d = [d[0] + r.range(-0.35, 0.35), lying ? -d[1] * 0.5 + r.range(-0.03, 0.03) : d[1] + r.range(-0.15, 0.2), d[2] + r.range(-0.35, 0.35)];
      const l = Math.hypot(...d); d = d.map((x) => x / l);
      p = [p[0] + d[0] * len / steps, p[1] + d[1] * len / steps, p[2] + d[2] * len / steps];
      pts.push(p);
      if (depth < 2 && i > 0 && r.range(0, 1) < 0.55) grow(p, [d[0] + r.range(-0.8, 0.8), lying ? 0 : d[1] + 0.2, d[2] + r.range(-0.8, 0.8)], len * 0.5, rad * 0.6, depth + 1);
      if (r.range(0, 1) < 0.6) {
        const t = [r.range(-1, 1), r.range(-0.2, 0.6), r.range(-1, 1)];
        pieces.push(kit.sweep([p, [p[0] + t[0] * 0.04, p[1] + t[1] * 0.04, p[2] + t[2] * 0.04]], { profile: 1, radius: (u) => (1 - u) * rad * 0.7 + 0.001, segments: 4 }));
      }
    }
    pieces.push(kit.sweep(pts, { profile: 1, radius: (u) => rad * (1 - u * 0.75), segments: 5 }));
  };
  const n = Math.round(r.range(3, 5));
  for (let i = 0; i < n; i++) {
    const a = r.range(0, Math.PI * 2);
    grow([r.range(-0.05, 0.05), lying ? 0.015 : -0.02, r.range(-0.05, 0.05)], [Math.cos(a) * 0.6, lying ? r.range(-0.02, 0.06) : r.range(0.4, 0.9), Math.sin(a) * 0.6], size * r.range(0.6, 1), lying ? 0.014 : 0.018, 0);
  }
  const mesh = kit.Mesh.merge(...pieces).computeNormals({ flat: true }).colorize((p) => { const c = mix(BARK, BARK_TIP, Math.min(1, p[1] / size)); return [c[0], c[1], c[2], 0]; }).wind((p) => Math.min(1, p[1] / size) * 0.3);
  return { parts: [{ name: 'twigs', mesh: mesh.named('twigs'), material: { name: 'thorny twig', color: '#ffffff', roughness: 0.85, wind: 0.4 } }] };
}
