const TEX = '/games/sandbox/textures/surfaces.js';
const MODES = ['replace', 'multiply', 'screen', 'overlay', 'add'];

export function build({ light = '#d8cdbd', dark = '#5a4a3a' } = {}, kit) {
  const tex = (n) => kit.tex(n, {}, { module: TEX });
  const half = { wgsl: 'm = select(0.0, 1.0, fract(in.lpos.x / 0.6 + 0.5) > 0.5);' };
  const parts = [];
  const rows = [
    { name: 'light color', layer: (mode) => ({ color: light, roughness: 0.35, blend: mode, mask: half }) },
    { name: 'dark color', layer: (mode) => ({ color: dark, roughness: 0.35, blend: mode, mask: half }) },
    { name: 'grit texture', layer: (mode) => ({ texture: tex('grit'), scale: 0.5, blend: { albedo: mode, roughness: mode, normal: mode === 'replace' ? 'replace' : 'over' }, mask: half }) },
  ];
  rows.forEach((row, j) => MODES.forEach((mode, i) => {
    const x = (i - 2) * 0.6, z = (j - 1) * 0.6;
    parts.push({ name: `${row.name} ${mode}`, mesh: kit.box(0.56, 0.06, 0.56, { base: true }).translate(x, 0, z),
      material: { name: `${row.name}, ${mode}`, texture: tex('planks'), scale: 1, layers: [row.layer(mode)] } });
  }));
  return { parts };
}
