const DEG = Math.PI / 180;

export async function addViewTest(scene, kit, tex) {
  const q = new URLSearchParams(location.search);
  if (q.get('camera') === 'ortho') {
    scene.controller('none');
    scene.camera({ projection: 'orthographic', orthoSize: Number(q.get('orthoSize') || 30), position: [36, 34, 36], target: [0, 0, 0], near: 1 });
  }
  if (q.get('views') !== '1' && q.get('split') !== '1') return null;
  const at = [-30, 0, -30];

  const cctv = scene.view({
    name: 'cctv', size: [640, 360], every: 2, quality: 'low', rendering: { antialias: 'msaa' },
    camera: { position: [-4, 5.5, 2], target: [0, 1, -5], fov: 55 },
    grading: { vignette: 0.35, saturation: 0.7, contrast: 1.15 },
  });
  const screenMesh = (w, h) => {
    const m = kit.plane(w, h);
    for (let i = 0; i < m.uv.length; i += 2) { m.uv[i] = m.uv[i] / w + 0.5; m.uv[i + 1] = m.uv[i + 1] / h + 0.5; }
    return m.rotate(90, 0, 0);
  };
  const monitor = await scene.build((p, k) => ({
    parts: [
      { mesh: k.box(2.6, 1.55, 0.12, { radius: 0.03 }).translate(0, 1.5, 0), material: { name: 'monitor shell', color: '#1b1c1f', roughness: 0.45 } },
      { mesh: k.cylinder(0.06, 0.8).translate(0, 0, -0.1), material: { name: 'monitor stand', color: '#2a2b2e', roughness: 0.35, metallic: 1 } },
      { mesh: screenMesh(2.4, 1.35).translate(0, 1.5, 0.065), material: { name: 'monitor screen', color: '#040404', roughness: 0.18, emissive: '#ffffff', emissiveStrength: 0.45, emissiveMap: cctv } },
    ],
  }), { cctv: 1 });
  scene.add(monitor, { position: [at[0] + 4, 0, at[2] + 3], rotation: [0, -20, 0] });

  const mirrorX = at[0] - 4;
  const mirror = scene.view({
    name: 'mirror', size: [960, 540], output: 'hdr', shadows: 'main', rendering: { antialias: 'msaa' },
    update(v, cam) {
      const dist = cam.position[0] - mirrorX;
      if (dist <= 0.05) return false;
      const f = cam.forward(), fr = [-f[0], f[1], f[2]];
      v.camera.position = [mirrorX - dist, cam.position[1], cam.position[2]];
      v.camera.yaw = Math.atan2(-fr[0], -fr[2]); v.camera.pitch = Math.asin(Math.max(-1, Math.min(1, fr[1])));
      v.camera.fov = cam.fov; v.camera.zoom = cam.zoom; v.camera.near = 0.05;
      v.camera.clip = [1, 0, 0, -mirrorX];
      const c = scene.engine.canvas, s = Math.min(1, 1280 / Math.max(1, c.width));
      v.set({ size: [Math.round(c.width * s), Math.round(c.height * s)] });
    },
  });
  const glass = await scene.build((p, k) => ({
    parts: [
      { mesh: k.box(0.08, 2.6, 2.1).translate(-0.04, 1.35, 0), material: { name: 'mirror back', color: '#3a2a1d', roughness: 0.6 } },
      { mesh: k.box(0.1, 0.12, 2.2).translate(0, 0.1, 0), material: { name: 'mirror frame low', color: '#5a3d24', roughness: 0.5 } },
      { mesh: k.box(0.1, 0.12, 2.2).translate(0, 2.6, 0), material: { name: 'mirror frame top', color: '#5a3d24', roughness: 0.5 } },
      { mesh: kit.plane(2.4, 2.0).rotate(0, 0, -90).translate(0.004, 1.35, 0), material: { name: 'mirror glass', color: '#000000', roughness: 1, params: [0.92],
        maps: [mirror], shader: { surface: 'let suv = vec2f(1.0 - fragXY.x * frame.res.z, fragXY.y * frame.res.w); s.emissive = textureSampleLevel(userTex0, matSampler, suv, 0.0).rgb * mat.user[0].x; s.albedo = vec3f(0.0); s.specular = 0.0; s.rough = 1.0;' } } },
    ],
  }), { mirror: 1 });
  scene.add(glass, { position: [mirrorX, 0, at[2]] });
  const post = await scene.build((p, k) => ({ mesh: k.cylinder(0.25, 2.2, { segments: 24 }), material: { name: 'mirror test post', texture: tex('metal', { rustAmount: 0.5 }), scale: 1 } }));
  const cube = await scene.build((p, k) => ({ mesh: k.box(0.9, 0.9, 0.9, { radius: 0.04, base: true }), material: { name: 'mirror test cube', color: '#c23b22', roughness: 0.4 } }));
  scene.add(post, { position: [mirrorX + 2.5, 0, at[2] - 0.6] });
  scene.add(cube, { position: [mirrorX + 1.6, 0, at[2] + 0.7], rotation: [0, 30, 0] });

  if (q.get('minimap') !== '0') {
    scene.view({
      name: 'minimap', target: 'screen', order: 10, shadows: 'main', quality: 'low', rendering: { antialias: 'msaa' }, grading: { vignette: 0 },
      camera: { projection: 'orthographic', orthoSize: 44, near: 1, far: 400, viewport: [0.755, 0.035, 0.22, 0.3] },
      update(v, cam) { v.camera.position = [cam.position[0], cam.position[1] + 120, cam.position[2]]; v.camera.yaw = cam.yaw; v.camera.pitch = -89.9 * DEG; },
    });
  }

  if (q.get('split') === '1') {
    scene.camera({ viewport: [0, 0, 0.5, 1] });
    let a = 0;
    scene.view({
      name: 'player two', target: 'screen', camera: { fov: 62, viewport: [0.5, 0, 0.5, 1] },
      update(v, cam, dt = 1 / 60) {
        a += dt * 0.15;
        v.camera.position = [Math.sin(a) * 14, 3.2, -4 + Math.cos(a) * 14];
        v.camera.lookAt([0, 1, -5]);
      },
    });
  }
  return { cctv, mirror };
}
