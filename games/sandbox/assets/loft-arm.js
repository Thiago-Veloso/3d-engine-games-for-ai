export async function build({ subdivide = 0, snap = false, jitter = 0.06, seed = 2 } = {}, kit) {
  const { loft, sdf } = kit;
  const sleeve = '#b8452f', skin = '#e2a57c', cuff = '#e9dcc0', shirt = '#e6d6b4', trousers = '#6f7d4a';
  const rings = [
    { at: [0.17, 1.43, 0], scale: [0.05, 0.055], color: sleeve },
    { at: [0.21, 1.4, 0], scale: [0.06, 0.065], color: sleeve },
    { at: [0.24, 1.25, -0.01], scale: [0.052, 0.058], color: sleeve },
    { at: [0.25, 1.15, 0.0], scale: [0.056, 0.06], color: cuff },
    { at: [0.255, 1.11, 0.01], scale: [0.042, 0.045], color: skin },
    { at: [0.26, 0.99, 0.03], scale: [0.038, 0.042], rotate: 10, color: skin },
    { at: [0.262, 0.89, 0.04], scale: [0.03, 0.034], rotate: 20, color: skin },
    { at: [0.265, 0.85, 0.045], scale: [0.042, 0.05], rotate: 20, color: skin },
    { at: [0.265, 0.79, 0.045], scale: [0.04, 0.046], rotate: 20, color: skin },
  ];
  const form = sdf.roundCone([0.21, 1.4, 0], [0.255, 1.11, 0.01], 0.062, 0.045).union(sdf.roundCone([0.255, 1.11, 0.01], [0.262, 0.89, 0.04], 0.042, 0.032), sdf.sphere(0.047).move(0.265, 0.81, 0.045), 0.03).mirror('x');
  const arm = loft({ sides: 6, phase: 30, rings, caps: { start: true, end: 0.02 }, subdivide, mirror: 'x', snap: snap ? { shape: form, amount: 0.7 } : null });
  const torso = loft({ shape: loft.arc(5), open: true, mirror: 'x', subdivide, rings: [
    { at: [0, 0.86, 0], scale: [0.15, 0.1], color: trousers }, { at: [0, 0.96, 0], scale: [0.155, 0.1], color: sleeve },
    { at: [0, 1.02, 0.005], scale: [0.15, 0.1], color: shirt }, { at: [0, 1.25, 0.01], scale: [0.16, 0.105], color: shirt },
    { at: [0, 1.4, 0], scale: [0.18, 0.1], color: shirt }, { at: [0, 1.48, -0.01], scale: [0.06, 0.055], color: skin }], caps: true });
  const mesh = arm.merge(torso);
  if (jitter) mesh.jitterColors({ amount: jitter, seed });
  return { parts: [{ mesh, material: { name: 'lofted', color: '#ffffff', roughness: 0.85 } }] };
}
