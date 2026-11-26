const TEX = '/games/lanternas/textures/island.js';

export function build({ seed = 1, tipped = false } = {}, kit) {
  const r = kit.noise.rng(seed);
  const tex = (name, params) => kit.tex(name, params, { module: TEX, seed });
  const h = 0.86, rm = 0.3, re = 0.25;
  const prof = [[0, 0.02], [re - 0.01, 0.02], [re, 0.04]];
  for (let i = 1; i < 8; i++) { const t = i / 8; prof.push([re + (rm - re) * Math.sin(t * Math.PI), 0.04 + t * (h - 0.08)]); }
  prof.push([re, h - 0.04], [re - 0.01, h - 0.02], [0, h - 0.02]);
  const body = kit.lathe(prof, { segments: 16 });
  const hoops = new kit.Mesh();
  for (const y of [0.1, 0.27, h - 0.27, h - 0.1]) {
    const t = (y - 0.04) / (h - 0.08), rr = re + (rm - re) * Math.sin(t * Math.PI);
    hoops.merge(kit.cylinder(rr + 0.008, 0.035, { segments: 16 }).translate(0, y - 0.017, 0));
  }
  const place = (m) => tipped ? m.translate(0, -h / 2, 0).rotate(90, r.range(0, 360), 0).translate(0, rm - 0.02, 0) : m.rotate(0, r.range(0, 360), 0);
  const ry = r.range(0, 360);
  return {
    parts: [
      { name: 'staves', mesh: place(body), material: { name: 'barrel staves', texture: tex('boards', { color: '#6a4a32', grey: '#8d8273', weather: 0.4, vertical: 1, count: 3, gap: 0.01 }), scale: 0.6 } },
      { name: 'hoops', mesh: place(hoops), material: { name: 'barrel hoops', texture: tex('ironwork', { rustAmount: 0.55 }), scale: 0.5 } },
    ],
    collider: tipped ? { type: 'capsule', a: [0, rm, -0.3], b: [0, rm, 0.3], radius: rm } : { type: 'cylinder', radius: rm, height: h },
    compress: true,
  };
}
