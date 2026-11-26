import { lin, mix, blade, plantMaterial, windWeights } from '../shapes/plants.js';

const STEM = lin('#4f8a2a');
const STEM_TIP = lin('#6fa832');
const KINDS = {
  lavender: { petals: ['#7c5cc8', '#9478dc', '#6a4ab4'], height: [0.32, 0.5], stems: [12, 18] },
  white: { petals: ['#f2f4f6', '#e4ecf2'], center: '#f2d24a', height: [0.2, 0.32], stems: [12, 18] },
  blue: { petals: ['#9cc8ee', '#b8dcf6', '#86b6e6'], center: '#f4e070', height: [0.22, 0.34], stems: [12, 18] },
  yellow: { petals: ['#f2c81e', '#ffd93a', '#e8b014'], height: [0.14, 0.26], stems: [12, 18] },
};

function star(kit, r, size, petal, center) {
  const parts = [];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const c = petal;
    parts.push(kit.plane(size * 0.42, size * 0.5).translate(0, 0, size * 0.27).rotate(-12, (i / n) * 360, 0).colorize(() => [c[0], c[1], c[2], 0]));
  }
  if (center) parts.push(kit.box(size * 0.22, size * 0.12, size * 0.22).colorize(() => [center[0], center[1], center[2], 0]));
  return kit.Mesh.merge(...parts);
}

export function build({ seed = 1, kind = 'lavender', spread = 0.2 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const k = KINDS[kind] || KINDS.lavender;
  const petals = k.petals.map(lin);
  const center = k.center ? lin(k.center) : null;
  const n = Math.round(r.range(k.stems[0], k.stems[1]));
  const stems = [], heads = [];
  for (let i = 0; i < n; i++) {
    const a = r.range(0, Math.PI * 2), d = spread * Math.sqrt(r.range(0, 1));
    const h = r.range(k.height[0], k.height[1]);
    const lean = 4 + (d / spread) * 10;
    const dir = [Math.cos(a), Math.sin(a)];
    const tipX = dir[0] * d + dir[0] * Math.sin(lean * Math.PI / 180) * h, tipZ = dir[1] * d + dir[1] * Math.sin(lean * Math.PI / 180) * h;
    stems.push(blade(kit, { width: 0.014, height: h, thick: 0.012, taper: 0.8, color0: STEM, color1: STEM_TIP, tilt: [lean, 0], yaw: 90 - (a * 180) / Math.PI, at: [dir[0] * d, -0.01, dir[1] * d] }));
    const top = [tipX, h * Math.cos(lean * Math.PI / 180), tipZ];
    const pc = petals[Math.floor(r.range(0, petals.length))];
    if (kind === 'lavender') {
      const buds = Math.round(r.range(5, 8));
      for (let b = 0; b < buds; b++) {
        const s = 0.05 * (1 - b / buds * 0.45);
        const c = mix(pc, petals[(b + 1) % petals.length], r.range(0, 0.5));
        heads.push(kit.box(s, s * 0.9, s).rotate(0, r.range(0, 90), 0).translate(top[0] + r.range(-0.008, 0.008), top[1] - 0.14 + b * 0.034, top[2] + r.range(-0.008, 0.008)).colorize(() => [c[0], c[1], c[2], 0]));
      }
    } else if (kind === 'yellow') {
      const florets = Math.round(r.range(3, 5));
      for (let f = 0; f < florets; f++) {
        const s = r.range(0.04, 0.055);
        const c = mix(pc, petals[(f + 1) % petals.length], r.range(0, 0.6));
        heads.push(kit.box(s, s * 0.6, s).rotate(0, r.range(0, 90), 0).translate(top[0] + r.range(-0.035, 0.035), top[1] + r.range(-0.02, 0.01), top[2] + r.range(-0.035, 0.035)).colorize(() => [c[0], c[1], c[2], 0]));
      }
    } else {
      heads.push(star(kit, r, r.range(0.1, 0.13), pc, center).rotate(r.range(-15, 15), r.range(0, 360), r.range(-15, 15)).translate(top[0], top[1], top[2]));
    }
  }
  for (let i = 0; i < 7; i++) {
    const a = r.range(0, Math.PI * 2), d = spread * 0.5 * Math.sqrt(r.range(0, 1));
    stems.push(blade(kit, { width: 0.04, height: r.range(0.1, 0.18), thick: 0.01, taper: 0.5, color0: STEM, color1: mix(STEM_TIP, lin('#9ccc44'), 0.5), twist: r.range(-40, 40), tilt: [r.range(20, 40), 0], yaw: 90 - (a * 180) / Math.PI, at: [Math.cos(a) * d, -0.01, Math.sin(a) * d] }));
  }
  const top = k.height[1] + 0.05;
  return {
    parts: [
      { name: 'stems', mesh: windWeights(kit.Mesh.merge(...stems), top).named('stems'), material: plantMaterial('flower stems', { translucency: 0.4, castShadow: false }) },
      { name: 'petals', mesh: windWeights(kit.Mesh.merge(...heads), top).named('petals'), material: plantMaterial('flower petals ' + kind, { doubleSided: true, translucency: 0.5, roughness: 0.6, castShadow: false }) },
    ],
  };
}
