// Engine check for vertex and material layouts: tangent-space normal mapping (a crate with computed tangents beside one
// without), a second uv set driving a decal from an extra texture slot (material.maps, userTex0) with a param past the
// first 8 (mat.user[2]), and a mesh carrying joints and weights (skinning data) that must render like any other.
export async function addLayoutTest(scene, kit, tex) {
  const at = [-13, 0, -2];
  const crate = (tangents) => scene.build((p, k) => {
    const mesh = k.box(1.2, 1.2, 1.2, { radius: 0.05, base: true });
    if (p.tangents) mesh.computeTangents();
    return { mesh, material: { name: 'crate', texture: tex('planks', { plankCount: 3 }), scale: 1.2, normalScale: 2 } };
  }, { tangents });
  scene.add(await crate(false), { position: [at[0] - 0.8, 0, at[2]], rotation: [0, 20, 0] });
  scene.add(await crate(true), { position: [at[0] + 0.8, 0, at[2]], rotation: [0, 20, 0] });

  const panel = await scene.build((p, k) => {
    const mesh = k.plane(2, 1.4, { segX: 2, segZ: 2 }).rotate(90, 0, 0).translate(0, 1.2, 0);
    for (let i = 0; i < mesh.vertexCount; i++) { // uv2: a 0..1 frame across the panel, zoomed on its middle
      const x = mesh.p[i * 3], y = mesh.p[i * 3 + 1];
      mesh.setAttribute(i, 'uv2', [(x / 2 + 0.5 - 0.5) * 1.6 + 0.5, (1 - (y - 0.5) / 1.4 - 0.5) * 1.6 + 0.5]);
    }
    return { mesh, material: { name: 'decal panel', texture: tex('plaster'), scale: 1, doubleSided: true,
      maps: [kit.tex('leaves', { count: 6, leafLength: 0.6, leafWidth: 0.5 }, { module: '/games/sandbox/textures/surfaces.js', seed: 5 })],
      params: [0, 0, 0, 0, 0, 0, 0, 0, 0.75, 0.12, 0.08, 0],
      shader: { surface: 'let d = textureSample(userTex0, matSampler, uv2); let inside = all(uv2 >= vec2f(0.0)) && all(uv2 <= vec2f(1.0)); s.albedo = mix(s.albedo, mat.user[2].rgb, select(0.0, d.a, inside));' } } };
  });
  scene.add(panel, { position: [at[0], 0, at[2] - 1.6] });

  const skinned = await scene.build((p, k) => {
    const mesh = k.cylinder(0.25, 1.6, { segments: 16, heightSegments: 4 });
    for (let i = 0; i < mesh.vertexCount; i++) { const h = mesh.p[i * 3 + 1] / 1.6; mesh.setAttribute(i, 'joints', [0, 1, 0, 0]).setAttribute(i, 'weights', [1 - h, h, 0, 0]); }
    return { mesh, material: { name: 'skinned', color: '#7a9a5a', roughness: 0.5 } };
  });
  scene.add(skinned, { position: [at[0] + 2.4, 0, at[2] - 0.6] });
}
