// <Game name>: composes the game and holds no logic. Each author adds the lines that import and call its own module (level/, assets/, textures/, lighting/, systems/, ui/, sounds/...).
export async function setup(scene, kit) {
  scene.environment({ time: 16 });
  // Placeholder floor with the engine's plain 'solid' recipe; the game replaces it with its own surfaces.
  const ground = await scene.build((p, k) => ({ mesh: k.plane(200, 200, { segX: 4, segZ: 4 }), material: { name: 'ground', texture: k.tex('solid', { color: '#7a8068', noise: 0.08 }), roughness: 0.9, scale: 3 } }));
  scene.add(ground);
  // Development placeholder: the engine's first-person walker, so the scene can be walked before the game has its own controller. The game replaces it with its own camera and controls.
  scene.player({ position: [0, 5], yaw: 0 });
}
