// Engine check for asset import (files in media/, made by cli/make-test-media.mjs): a GLB with every glTF feature the
// loader reads (textures, composed and packed orm, normal maps, emissive, cutout, vertex colors, strips, flat normals,
// sparse and quantized accessors, node tree, skin in rest pose, animations, light, camera), a .gltf with external images,
// image panels (PNG with a normal map and an orm composed from separate maps, JPEG, WebP, KTX2 BC1 / ASTC / RGBA8 / zlib),
// and a WAV sound played with J near the model.
export async function addImportTest(scene, kit) {
  const at = [8.5, 0, -10];
  scene.add(await scene.asset('media/test-model.glb', { collider: true }), { position: at, rotation: [0, -30, 0] });
  scene.add(await scene.asset('media/test-crate.gltf'), { position: [at[0] + 3, 0, at[2] + 0.5] });

  // one panel per image kind, in a row behind the model; uv 0..1 so each image shows exactly once
  const panel = (material) => scene.build((p, k) => {
    const m = new k.Mesh(), w = 1.2, h = 1.2;
    const a = m.addVertex([-w / 2, 0.3, 0], [0, 0, 1], [0, 1]), b = m.addVertex([w / 2, 0.3, 0], [0, 0, 1], [1, 1]);
    const c = m.addVertex([w / 2, 0.3 + h, 0], [0, 0, 1], [1, 0]), d = m.addVertex([-w / 2, 0.3 + h, 0], [0, 0, 1], [0, 0]);
    m.addQuad(a, b, c, d);
    return { mesh: m, material: { roughness: 1, ...material } };
  }, { name: material.name });
  const img = (path, opts) => kit.image('media/' + path, opts);
  const panels = [
    { name: 'png + normal + orm', albedoMap: img('brick-albedo.png'), normalMap: img('brick-normal.png'), ormMap: kit.orm({ ao: 'media/brick-ao.png', roughness: 'media/brick-rough.png' }) },
    { name: 'jpeg', albedoMap: img('brick-albedo.jpg') },
    { name: 'webp', albedoMap: img('checker.webp') },
    { name: 'ktx2 bc1', albedoMap: img('checker-bc1.ktx2', { fallback: 'media/checker.png' }) },
    { name: 'ktx2 astc', albedoMap: img('checker-astc.ktx2', { fallback: 'media/checker.png' }) },
    { name: 'ktx2 rgba8', albedoMap: img('checker-rgba.ktx2') },
    { name: 'ktx2 zlib', albedoMap: img('checker-rgba-zlib.ktx2'), emissiveMap: img('checker.png'), emissive: '#202020' },
  ];
  for (let i = 0; i < panels.length; i++) scene.add(await panel(panels[i]), { position: [at[0] - 4.2 + i * 1.4, 0, at[2] - 3] });

  await scene.audio.load('chime', 'media/chime.wav');
  addEventListener('keydown', (e) => { if (e.code === 'KeyJ' && !e.repeat) scene.audio.play('chime', { position: [at[0], 1, at[2]], maxDistance: 30 }); });
}
