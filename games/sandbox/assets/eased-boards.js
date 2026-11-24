export function build({ seed = 1 } = {}, kit) {
  const { outline } = kit, r = kit.noise.rng(seed);
  const stand = (m, x, z) => m.translate(x, 0, z);
  const board = (opts) => kit.extrude(outline.rect(-0.09, 0, 0.09, 0.42), 0.03, opts);
  const parts = [
    stand(board({}), -0.6, 0),
    stand(board({ bevel: 0.006 }), -0.36, 0),
    stand(board({ bevel: 0.006, corners: 0.02 }), -0.12, 0),
    stand(board({ bevel: 0.008, bevelShape: 'chamfer', corners: 0.004 }), 0.12, 0),
    stand(board({ bevel: { front: 0.012, back: 0.002 }, corners: [0, 0, 0.06, 0.012] }), 0.36, 0),
    stand(board({ bevel: (p) => 0.002 + 0.01 * (p[1] / 0.42) + r.range(0, 0.0005), corners: 0.01, maxEdge: 0.03 }), 0.6, 0),
  ];
  const arch = [];
  for (let i = 0; i <= 12; i++) { const x = -0.3 + 0.6 * i / 12; arch.push([x, 0.06 + 0.03 * Math.cos(x / 0.3 * Math.PI / 2) ** 1.5]); }
  const rail = kit.extrude([...arch, [0.3, 0.16], [-0.3, 0.16]], 0.025, { bevel: 0.004, corners: (p) => (p[1] > 0.15 ? 0.008 : 0.003), crease: 35 });
  parts.push(rail.translate(0, 0, 0.35));
  parts.push(kit.extrude(outline.roundedRect(0.04, 0.04, 0.005), 0.45, { bevel: { front: 0.006, back: 0.003 }, levels: [0.1, 0.2, 0.3] }).rotate(-90, 0, 0).translate(-0.5, 0, 0.35));
  return { parts: [{ mesh: kit.Mesh.merge(...parts), material: { name: 'eased boards', color: '#c8b8a0', roughness: 0.6 } }] };
}
