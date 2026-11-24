// Sandbox: the engine's own test scene (not a game). Checks materials, texture recipes, foliage, lights, particles,
// custom shaders, vertex and material layouts, post-effect hook, animation, skeletal animation, walking, audio, asset
// import (glTF, images, KTX2, audio files), collision and physics (bodies, joints, character controllers, triggers) and
// rendering quality (TAA, AO, SSR, probes, glass, clustered lights, light shadows), geometry (QEM levels of detail),
// modeling (signed distances, booleans, automatic uvs: assets/), layered materials with GPU texture recipes, realistic
// surfaces (terrain layers per pixel, anti-tiling, detail maps, parallax, baking: surface-test.js), input
// (actions, contexts, gamepad, touch: input-test.js), GPU grass, decals, foliage shading and impostors (vegetation-test.js), using only
// the engine's general tools.
// Everything specific (texture recipes, sounds, the tree) is written here, like any game would.
import { addWalkTest } from './walk-test.js';
import { addLightTest } from './light-test.js';
import { addParticleTest } from './particle-test.js';
import { addShaderTest } from './shader-test.js';
import { addAudioTest } from './audio-test.js';
import { addFoliageTest } from './foliage-test.js';
import { addLayoutTest } from './layout-test.js';
import { addImportTest } from './import-test.js';
import { addSkeletalTest } from './skeletal-test.js';
import { addPhysicsTest } from './physics-test.js';
import { addRenderTest } from './render-test.js';
import { addGeometryTest } from './geometry-test.js';
import { addModelingTest } from './modeling-test.js';
import { addMaterialTest } from './material-test.js';
import { addInputTest } from './input-test.js';
import { addSurfaceTest } from './surface-test.js';
import { addVegetationTest } from './vegetation-test.js';

export async function setup(scene, kit) {
  // ?compress=1: texture sets block-compressed on the GPU (a quarter of the memory; A/B of look and memory)
  if (new URLSearchParams(location.search).get('compress') === '1') scene.rendering({ textures: { compress: true } });
  // a light warm grade (the engine's tone map is neutral by default)
  scene.environment({ time: 16.5, clouds: 0.4, fog: { density: 0.004, heightFalloff: 0.08 }, warmth: 0.3, vignette: 0.25, saturation: 1.05, contrast: 1.04 });
  // the sandbox's texture recipes (games/sandbox/textures/surfaces.js)
  const tex = (name, params) => kit.tex(name, params, { module: '/games/sandbox/textures/surfaces.js' });

  const ground = await scene.build((p, k) => ({
    mesh: k.plane(80, 80, { segX: 8, segZ: 8 }),
    material: { name: 'ground', texture: tex('grass'), scale: 3 },
  }));
  scene.add(ground);

  const specs = [
    ['rock', { texture: tex('rock'), scale: 1.5, triplanar: true }],
    ['planks', { texture: tex('planks'), scale: 1 }],
    ['metal', { texture: tex('metal', { rustAmount: 0.3 }), scale: 1 }],
    ['bark', { texture: tex('bark'), scale: 1 }],
    ['plaster', { texture: tex('plaster'), scale: 2 }],
    ['solid', { texture: kit.tex('solid', { color: '#3f6f8f', rough: 0.45, noise: 0.1 }), scale: 1 }], // engine recipe
    ['gold', { color: '#e8c27a', roughness: 0.25, metallic: 1 }],
    ['plastic', { color: '#b03a2e', roughness: 0.35 }],
  ];
  for (let i = 0; i < specs.length; i++) {
    const [name, mat] = specs[i];
    const ball = await scene.build((p, k) => ({ mesh: k.sphere(0.9, { widthSegments: 48, heightSegments: 32 }), material: { name, ...mat } }), { name });
    scene.add(ball, { position: [(i % 4) * 2.6 - 3.9, 1, Math.floor(i / 4) * 2.6 - 6] });
  }
  const crate = await scene.build((p, k) => ({ mesh: k.box(1.4, 1.4, 1.4, { radius: 0.06, base: true }), material: { name: 'crate', texture: tex('planks', { plankCount: 3 }), scale: 1.4 }, collider: { type: 'box', size: [1.4, 1.4, 1.4] } }));
  scene.add(crate, { position: [5, 0, -2], rotation: [0, 25, 0] });

  await addFoliageTest(scene, kit, tex);
  await addWalkTest(scene, kit, tex);
  await addLightTest(scene, kit, tex);
  addParticleTest(scene, kit);
  await addShaderTest(scene, kit);
  await addAudioTest(scene, kit, tex);
  await addLayoutTest(scene, kit, tex);
  await addImportTest(scene, kit);
  await addSkeletalTest(scene, kit, tex);
  await addPhysicsTest(scene, kit, tex);
  await addRenderTest(scene, kit, tex);
  await addGeometryTest(scene, kit, tex);
  await addMaterialTest(scene, kit);
  await addSurfaceTest(scene, kit);
  addInputTest(scene);
  await addVegetationTest(scene, kit, tex);
  addModelingTest(scene); // lazy: not awaited, the showcase appears when its worker jobs finish

  scene.player({ position: [0, 6], yaw: 0 });
}
