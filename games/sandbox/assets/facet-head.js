export async function build({ mode = 'facet', facets = 90, triangles = 360, jitter = 0.05, seed = 1 } = {}, kit) {
  const { sdf } = kit;
  const skull = sdf.ellipsoid(0.1, 0.12, 0.11).move(0, 0.02, -0.01);
  const jaw = sdf.roundCone([0, -0.02, 0.01], [0, -0.085, 0.045], 0.085, 0.045);
  const nose = sdf.roundCone([0, 0.01, 0.1], [0, -0.025, 0.125], 0.014, 0.022);
  const brow = sdf.capsule([-0.05, 0.035, 0.088], [0.05, 0.035, 0.088], 0.018);
  const ears = sdf.ellipsoid(0.014, 0.03, 0.022).move(0.1, 0.0, -0.005).mirror('x');
  const sockets = sdf.sphere(0.022).move(0.038, 0.012, 0.105).mirror('x');
  const face = skull.union(jaw, 0.04).union(nose, 0.012).union(brow, 0.02).union(ears, 0.01).subtract(sockets, 0.012).color('#e2a57c');
  const beard = sdf.roundCone([0, -0.03, 0.03], [0, -0.1, 0.06], 0.09, 0.05).intersect(sdf.plane([0, 1, -0.35], -0.025)).color('#4a2e20');
  const hair = sdf.ellipsoid(0.108, 0.085, 0.118).move(0, 0.075, -0.018).intersect(sdf.plane([0, -1, -0.5], -0.02)).color('#5a3826');
  const head = face.union(beard, 0.008).union(hair, 0.008);
  const dense = await kit.sdf.mesh(head, { voxel: 0.0025, simplify: false });
  let mesh;
  if (mode === 'decimate') mesh = kit.Mesh.fromData(await kit.offthread.simplify(dense, { triangles })).computeNormals({ flat: true });
  else if (mode === 'dense') mesh = dense;
  else mesh = await kit.facet(dense, { facets, featureWeight: 1 });
  if (jitter && mode !== 'dense') mesh.jitterColors({ amount: jitter, seed });
  return { parts: [{ mesh, material: { name: 'head', color: '#ffffff', roughness: 0.8 } }] };
}
