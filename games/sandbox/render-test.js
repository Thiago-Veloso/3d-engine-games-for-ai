// Engine check for rendering quality: a gallery behind the start (open toward it) with a polished floor (screen-space
// reflections and a baked reflection probe), crowded corners (ambient occlusion), glass and liquid (sorted transparency
// with refraction and Fresnel), many local lights (clustered; ?lights=N sets how many, default 96) and three lights with
// shadows (a spot and two points, from the atlas), and a spinning object (motion vectors for TAA). The features are the
// game's choice: open with ?aa=taa&ao=1&ssr=1 (or call scene.rendering) to see them.
export async function addRenderTest(scene, kit, tex) {
  const at = [0, 0, 24], W = 14, D = 12, H = 4.5;
  const params = new URLSearchParams(location.search);
  const nLights = Math.max(0, Math.min(2000, Number(params.get('lights') ?? 96)));

  const shell = await scene.build((p, k) => {
    const wall = (w, h, d, x, y, z) => k.box(w, h, d).translate(x, y, z);
    return { parts: [
      { mesh: k.Mesh.merge(wall(W, 0.2, D, 0, H + 0.1, D / 2), wall(0.3, H, D, -W / 2, H / 2, D / 2), wall(0.3, H, D, W / 2, H / 2, D / 2), wall(W, H, 0.3, 0, H / 2, D)),
        material: { name: 'gallery walls', texture: tex('plaster'), scale: 2, color: '#e8e2d6' } },
      { mesh: k.box(W, 0.1, D).translate(0, 0.05, D / 2), material: { name: 'polished floor', color: '#3a3c42', roughness: 0.08, metallic: 0 } },
    ], collider: [{ type: 'box', size: [W, 0.1, D], center: [0, 0, D / 2], walkable: true }] };
  });
  scene.add(shell, { position: at });
  scene.ambientVolume({ center: [at[0], H / 2, at[2] + D / 2], size: [W, H, D], ambient: 0.45 });
  // two broad ceiling lamps light the room (unshadowed: they are above everything)
  for (const z of [3.5, 8.5]) scene.light({ position: [at[0], H - 0.4, at[2] + z], intensity: 4, range: 11, color: '#fff1dc', name: 'gallery ceiling lamp' });
  scene.reflectionProbe({ position: [at[0], 1.6, at[2] + D / 2], min: [at[0] - W / 2 + 0.15, 0.1, at[2]], max: [at[0] + W / 2 - 0.15, H, at[2] + D - 0.15], blend: 0.6 });

  // crowded corners: crate stacks against the back corners, columns along the walls, steps (contact shadows for AO)
  const crate = await scene.build((p, k) => ({ mesh: k.box(0.8, 0.8, 0.8, { radius: 0.03, base: true }), material: { name: 'gallery crate', texture: tex('planks', { plankCount: 3 }), scale: 0.8 } }));
  const stacks = [[-W / 2 + 0.6, D - 0.6], [-W / 2 + 1.45, D - 0.6], [-W / 2 + 0.6, D - 1.45], [W / 2 - 0.6, D - 0.6], [W / 2 - 1.45, D - 0.6]];
  stacks.forEach(([x, z], i) => { scene.add(crate, { position: [at[0] + x, 0.1, at[2] + z], rotation: [0, (i * 7) % 11 - 5, 0] }); if (i % 2 === 0) scene.add(crate, { position: [at[0] + x, 0.9, at[2] + z], rotation: [0, (i * 13) % 9 - 4, 0] }); });
  const column = await scene.build((p, k) => ({ mesh: k.Mesh.merge(k.cylinder(0.22, H - 0.4, { segments: 20 }).translate(0, 0.3, 0), k.box(0.6, 0.2, 0.6).translate(0, 0.2, 0), k.box(0.6, 0.2, 0.6).translate(0, H - 0.1, 0)),
    material: { name: 'gallery column', texture: tex('plaster'), scale: 1.5, color: '#d8d0c2' } }));
  for (const z of [3, 6, 9]) for (const x of [-W / 2 + 0.5, W / 2 - 0.5]) scene.add(column, { position: [at[0] + x, 0, at[2] + z] });
  const steps = await scene.build((p, k) => ({ mesh: k.Mesh.merge(...[0, 1, 2].map((i) => k.box(2.4 - i * 0.6, 0.3, 1.2 - i * 0.3, { base: true }).translate(0, 0.1 + i * 0.3, -i * 0.15))),
    material: { name: 'gallery steps', texture: tex('rock'), scale: 1.2, triplanar: true } }));
  scene.add(steps, { position: [at[0] + 3.2, 0, at[2] + D - 1.2] });

  // a statue under a shadowed spot, a spinning gold piece (moving: motion vectors)
  const statue = await scene.build((p, k) => ({ mesh: k.Mesh.merge(k.box(0.7, 1, 0.7, { base: true }).translate(0, 0.1, 0), k.torus(0.32, 0.1, { radialSegments: 40, tubularSegments: 16 }).rotate(90, 0, 0).translate(0, 1.55, 0)),
    material: { name: 'statue', color: '#b9b4ab', roughness: 0.45 } }));
  scene.add(statue, { position: [at[0] - 3, 0, at[2] + 8] });
  scene.light({ type: 'spot', position: [at[0] - 3, H - 0.3, at[2] + 6.2], direction: [0, -1, 0.75], angle: 50, intensity: 22, range: 9, color: '#ffe2b8', shadow: true, name: 'statue spot' });
  const spinner = await scene.build((p, k) => ({ mesh: k.torus(0.35, 0.12, { radialSegments: 40, tubularSegments: 16 }), material: { name: 'spinner', color: '#e8c27a', roughness: 0.2, metallic: 1 } }));
  const spinId = scene.add(spinner, { position: [at[0] + 3.2, 1.6, at[2] + D - 1.6], static: false });
  scene.system((w, dt, t) => { const tr = w.get(spinId, 'transform'); tr.rotation = [t * 40, t * 70, 0]; });
  scene.light({ position: [at[0] + 4.6, 1.2, at[2] + D - 2.2], intensity: 5, range: 6, color: '#ffb46b', shadow: true, name: 'corner lamp' });
  scene.light({ position: [at[0] - 4.8, 1.4, at[2] + D - 2.4], intensity: 5, range: 6, color: '#9fc4ff', shadow: true, name: 'crate lamp' });

  // glass and liquid: a pane, a sphere, a frosted block, a tinted bottle with amber liquid, a half-opaque colored panel
  const glass = (name, mesh, spec) => scene.build(() => ({ mesh, material: { name, ...spec } }));
  scene.add(await glass('glass pane', kit.box(1.6, 2.2, 0.04, { base: true }), { color: '#e9f4f1', roughness: 0.04, transmission: 0.95, ior: 1.5, thickness: 0.04, doubleSided: true }), { position: [at[0] - 0.6, 0.1, at[2] + 4.2], rotation: [0, 20, 0] });
  scene.add(await glass('glass sphere', kit.sphere(0.5, { widthSegments: 48, heightSegments: 32 }), { color: '#ffffff', roughness: 0.02, transmission: 1, ior: 1.5, thickness: 0.35 }), { position: [at[0] + 0.9, 0.6, at[2] + 5.4] });
  scene.add(await glass('frosted glass', kit.box(0.9, 1.2, 0.9, { radius: 0.05, base: true }), { color: '#d9ecf2', roughness: 0.35, transmission: 0.9, ior: 1.5, thickness: 0.6 }), { position: [at[0] + 1.6, 0.1, at[2] + 3.6], rotation: [0, 30, 0] });
  scene.add(await glass('bottle', kit.lathe([[0, 0], [0.22, 0], [0.24, 0.05], [0.24, 0.6], [0.12, 0.8], [0.07, 0.95], [0.07, 1.1]], { segments: 40 }), { color: '#9cc9a8', roughness: 0.05, transmission: 0.92, ior: 1.5, thickness: 0.05, doubleSided: true }), { position: [at[0] - 1.8, 0.1, at[2] + 6] });
  scene.add(await glass('liquid', kit.cylinder(0.215, 0.42, { segments: 40 }).translate(0, 0.03, 0), { color: '#d68a2a', roughness: 0.05, transmission: 0.85, ior: 1.33, thickness: 0.35 }), { position: [at[0] - 1.8, 0.1, at[2] + 6] });
  scene.add(await glass('tinted panel', kit.box(1.2, 1.6, 0.03, { base: true }), { color: '#c0392b', roughness: 0.3, opacity: 0.45, doubleSided: true }), { position: [at[0] - 4.6, 0.1, at[2] + 4], rotation: [0, -30, 0] });

  // many small lights along the floor and walls (clustered: each pixel adds only those that reach it)
  const palette = ['#ff6b4a', '#ffd24a', '#5ad1ff', '#9b7bff', '#5aff9b', '#ff5ad1'];
  for (let i = 0; i < nLights; i++) {
    const u = (i * 0.6180339) % 1, v = ((i * 0.7548777) % 1);
    scene.light({ position: [at[0] + (u - 0.5) * (W - 1.2), 0.25 + ((i * 0.5698) % 1) * 1.2, at[2] + 0.8 + v * (D - 1.6)], intensity: 0.6, range: 1.6 + ((i * 0.31) % 1), color: palette[i % palette.length], name: 'gallery light' });
  }
}
