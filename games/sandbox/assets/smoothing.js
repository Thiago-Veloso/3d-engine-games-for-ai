export function build({ crease = 35 } = {}, kit) {
  const profile = [[0.001, 0], [0.11, 0], [0.12, 0.012], [0.12, 0.03], [0.07, 0.06], [0.09, 0.2], [0.14, 0.3], [0.14, 0.32], [0.125, 0.32], [0.075, 0.21], [0.055, 0.07], [0.001, 0.07]];
  const smooth = kit.lathe(profile, { segments: 40 }).translate(-0.18, 0, 0).named('vase smooth');
  const hard = kit.lathe(profile, { segments: 40 }).computeNormals({ crease }).translate(0.18, 0, 0).named('vase crease');
  return { parts: [{ mesh: kit.Mesh.merge(smooth, hard), material: { name: 'smoothing', color: '#9aa7b4', roughness: 0.3 } }] };
}
