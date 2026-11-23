// Sandbox: material and lighting test scene. Not a game; used to check the renderer.
import { addWalkTest } from './walk-test.js';
import { addLightTest } from './light-test.js';
import { addParticleTest } from './particle-test.js';
import { addShaderTest } from './shader-test.js';
import { addAudioTest } from './audio-test.js';

export async function setup(scene, kit) {
  scene.environment({ time: 16.5, clouds: 0.4, fog: { density: 0.004, heightFalloff: 0.08 } });

  const ground = await scene.build((p, k) => ({
    mesh: k.plane(80, 80, { segX: 8, segZ: 8 }),
    material: { name: 'ground', texture: k.tex('grass'), scale: 3 },
  }));
  scene.add(ground);

  const specs = [
    ['rock', { texture: kit.tex('rock'), scale: 1.5, triplanar: true }],
    ['planks', { texture: kit.tex('planks'), scale: 1 }],
    ['metal', { texture: kit.tex('metal', { rustAmount: 0.3 }), scale: 1 }],
    ['stones', { texture: kit.tex('stones'), scale: 1.5, triplanar: true }],
    ['bark', { texture: kit.tex('bark'), scale: 1 }],
    ['plaster', { texture: kit.tex('plaster'), scale: 2 }],
    ['gold', { color: '#e8c27a', roughness: 0.25, metallic: 1 }],
    ['plastic', { color: '#b03a2e', roughness: 0.35 }],
  ];
  for (let i = 0; i < specs.length; i++) {
    const [name, mat] = specs[i];
    const ball = await scene.build((p, k) => ({ mesh: k.sphere(0.9, { widthSegments: 48, heightSegments: 32 }), material: { name, ...mat } }), { name });
    scene.add(ball, { position: [(i % 4) * 2.6 - 3.9, 1, Math.floor(i / 4) * 2.6 - 6] });
  }
  const crate = await scene.build((p, k) => ({ mesh: k.box(1.4, 1.4, 1.4, { radius: 0.06, base: true }), material: { name: 'crate', texture: k.tex('planks', { plankCount: 3 }), scale: 1.4 }, collider: { type: 'box', size: [1.4, 1.4, 1.4] } }));
  scene.add(crate, { position: [5, 0, -2], rotation: [0, 25, 0] });

  const t = kit.tree({ seed: 4, height: 7 });
  const tree = await scene.build(() => ({ parts: [
    { mesh: t.bark, material: { name: 'bark', texture: kit.tex('bark'), scale: 1, wind: 1 } },
    { mesh: t.leaves, material: { name: 'leaves', texture: kit.tex('leaves'), alphaTest: 0.5, doubleSided: true, wind: 1, translucency: 0.6 } }],
    collider: t.collider }));
  scene.add(tree, { position: [-8, 0, -10] });

  await addWalkTest(scene, kit);
  await addLightTest(scene, kit);
  addParticleTest(scene, kit);
  await addShaderTest(scene, kit);
  await addAudioTest(scene, kit);

  scene.player({ position: [0, 6], yaw: 0 });
}
