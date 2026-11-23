// Engine check for custom material shaders: a waving flag (vertex), a pulsing glow (surface) and toon bands (color).
export async function addShaderTest(scene) {
  const flag = await scene.build((p, k) => ({
    mesh: k.plane(2, 1.2, { segX: 24, segZ: 12 }).rotate(90, 0, 0).translate(0, 2.4, 0),
    material: { name: 'flag', color: '#c0392b', doubleSided: true, params: [2.5, 0.25, 0, 0],
      shader: { vertex: 'let k = clamp((local.x + 1.0) / 2.0, 0.0, 1.0); wp.z += sin(local.x * mat.user[0].x - t * 4.0) * mat.user[0].y * k;' } },
  }));
  scene.add(flag, { position: [-6, 0, 2] });
  const orb = await scene.build((p, k) => ({
    mesh: k.sphere(0.6), material: { name: 'pulse', color: '#3a7bd5', shader: { surface: 's.emissive = vec3f(0.2, 0.6, 1.0) * (0.5 + 0.5 * sin(t * 3.0)) * 2.0;' } },
  }));
  scene.add(orb, { position: [-6, 0.8, 4] });
  const toon = await scene.build((p, k) => ({
    mesh: k.sphere(0.6), material: { name: 'toon', color: '#f1c40f', shader: { color: 'let l = luma3(col); col = col / max(l, 1e-3) * floor(l * 4.0 + 0.5) / 4.0;', functions: 'fn luma3(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }' } },
  }));
  scene.add(toon, { position: [-4.5, 0.8, 4] });
}
