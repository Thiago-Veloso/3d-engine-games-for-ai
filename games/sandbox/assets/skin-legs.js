const JOINT_COLORS = ['#d9c9a8', '#d0503a', '#3a6fd0'];
export async function build({ weights = 'voxel', spread = 28, show = 'weights' } = {}, kit) {
  const { loft } = kit;
  const skel = kit.skeleton([
    { name: 'hips', at: [0, 0.9, 0] },
    { name: 'legL', parent: 'hips', at: [0.075, 0.86, 0], tail: [0.075, 0.06, 0] },
    { name: 'legR', parent: 'hips', at: [-0.075, 0.86, 0], tail: [-0.075, 0.06, 0] },
  ]);
  const leg = (x) => loft({ sides: 8, phase: 22.5, rings: Array.from({ length: 11 }, (_, i) => ({ at: [x, 0.04 + i * 0.08, 0], scale: [0.058 + i * 0.0022, 0.062 + i * 0.002] })), caps: true });
  const body = loft({ sides: 10, rings: [{ at: [0, 0.78, 0], scale: [0.14, 0.085] }, { at: [0, 0.9, 0], scale: [0.16, 0.095] }, { at: [0, 1.08, 0], scale: [0.15, 0.09] }], caps: true });
  let mesh = leg(0.075).merge(leg(-0.075), body);
  mesh = weights === 'voxel' ? await kit.skinWeights(mesh, skel, { voxel: 0.006 }) : kit.autoWeights(mesh, skel);
  const J = mesh.x.joints, W = mesh.x.weights, a = spread * Math.PI / 180;
  const pivots = { 1: [0.075, 0.86], 2: [-0.075, 0.86] }, rot = { 1: a, 2: -a };
  const rgb = JOINT_COLORS;
  for (let v = 0; v < mesh.vertexCount; v++) {
    const p = mesh.p.slice(v * 3, v * 3 + 3), out = [0, 0, 0], col = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const j = J[v * 4 + k], w = W[v * 4 + k]; if (!w) continue;
      let q = p;
      if (pivots[j]) { const [px, py] = pivots[j], c = Math.cos(rot[j]), s = Math.sin(rot[j]), dx = p[0] - px, dy = p[1] - py; q = [px + dx * c - dy * s, py + dx * s + dy * c, p[2]]; }
      for (let i = 0; i < 3; i++) out[i] += q[i] * w;
      const h = parseInt(rgb[j].slice(1), 16); col[0] += ((h >> 16) & 255) / 255 * w; col[1] += ((h >> 8) & 255) / 255 * w; col[2] += (h & 255) / 255 * w;
    }
    mesh.p[v * 3] = out[0]; mesh.p[v * 3 + 1] = out[1]; mesh.p[v * 3 + 2] = out[2];
    if (show === 'weights') { mesh.c[v * 4] = col[0] ** 2.2; mesh.c[v * 4 + 1] = col[1] ** 2.2; mesh.c[v * 4 + 2] = col[2] ** 2.2; }
  }
  mesh.computeNormals({ flat: true });
  return { parts: [{ mesh, material: { name: `legs ${weights}`, color: '#ffffff', roughness: 0.8 } }] };
}
