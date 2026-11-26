const TEX = '/games/lanternas/textures/island.js';

export function build({ seed = 1, width = 1.22, height = 2.32 } = {}, kit) {
  const tex = (name, params) => kit.tex(name, params, { module: TEX, seed });
  const leaf = kit.box(width, height, 0.08, { radius: 0.012, base: true }).translate(width / 2, 0, 0);
  const iron = new kit.Mesh();
  for (const y of [0.35, height - 0.45]) {
    iron.merge(kit.box(width * 0.82, 0.07, 0.02, { radius: 0.006, base: true }).translate(width * 0.41, y, 0.05));
    iron.merge(kit.cylinder(0.03, 0.12, { segments: 8 }).translate(0, y - 0.025, 0.0));
  }
  iron.merge(kit.torus(0.07, 0.012, { segments: 12 }).rotate(90, 0, 0).translate(width - 0.2, 1.02, 0.07));
  iron.merge(kit.cylinder(0.03, 0.03, { segments: 8 }).rotate(90, 0, 0).translate(width - 0.2, 1.1, 0.04));
  return {
    parts: [
      { name: 'door leaf', mesh: leaf, material: { name: 'lighthouse door', texture: tex('boards', { color: '#5d3a26', grey: '#7f7466', weather: 0.35, vertical: 1, count: 6, gap: 0.008 }), scale: 1.25 } },
      { name: 'door iron', mesh: iron, material: { name: 'door iron', texture: tex('ironwork', { rustAmount: 0.35 }), scale: 0.5 } },
    ],
    collider: { type: 'box', size: [width, height, 0.3], center: [width / 2, 0, 0], name: 'door' },
  };
}
