// Engine check for the modeling tools (behind the start, east: x 20..36, z 22..38), using only the engine's general tools:
// assets modeled in code with signed distances (a sawn stump with roots and an end-grain cut, mushrooms with colored
// spots, kit.sdf), booleans on meshes (a wall with a door, an arched window and chamfered top edges, kit.csg), and
// automatic uvs (kit.unwrap) under the game's own texture recipes. Every heavy step runs in the worker pool and is cached
// across visits. Camera: position [28, 1.7, 37.5] looking at [28, 1.0, 28] (MODELING_VIEW).
export const MODELING_VIEW = { position: [28, 1.7, 37.5], target: [28, 1.0, 28] };

/** Resolves when the showcase is placed (playtests await it: `(await import('/games/sandbox/modeling-test.js')).modelingReady`). */
export let modelingReady = Promise.resolve();

// Lazy: the showcase builds in the background (worker jobs queued behind the textures of the first view) and appears
// when ready, so it adds nothing to the sandbox's load time; ?modeling=0 leaves it out.
export function addModelingTest(scene) {
  if (new URLSearchParams(location.search).get('modeling') === '0') return;
  modelingReady = build(scene);
}

async function build(scene) {
  const [wall, stump, stump2, ...mushrooms] = await Promise.all([
    scene.asset('arch-wall'), scene.asset('stump'), scene.asset('stump', { seed: 4, radius: 0.28, height: 0.55, roots: 4 }),
    scene.asset('mushroom'), scene.asset('mushroom', { seed: 2, height: 0.24, cap: 0.11 }),
  ]);
  scene.add(wall, { position: [28, 0, 27], name: 'modeling wall' });
  scene.add(stump, { position: [24.5, 0, 30.5], rotation: [0, 20, 0], name: 'modeling stump' });
  scene.add(stump2, { position: [32.2, 0, 31], rotation: [0, -40, 0], name: 'modeling stump small' });
  const spots = [[25.6, 31.4, 0, 0], [25.9, 31.1, 1, 70], [23.6, 31.6, 1, 140], [31.4, 31.8, 1, 200], [32.9, 31.7, 0, 300]];
  spots.forEach(([x, z, k, yaw], i) => scene.add(mushrooms[k], { position: [x, 0, z], rotation: [0, yaw, 0], name: `modeling mushroom ${i}` }));
}
