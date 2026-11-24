// Engine check for realistic surfaces (east of the ground, x 50..90; docs/assets.md "Surface features", docs/scene.md
// "Terrain", docs/modeling.md "Baking"), using only the engine's general tools:
// - a terrain patch (kit.terrain with uv2) under one layered material of a base and eight layers blended per pixel by
//   height: a path and its gravel from a terrain-wide splat mask (t.mask + kit.pixels), rock on slopes, moss, sand and
//   wet ground low, snow high, dry patches by noise; the base grass hex-tiled with a grit detail map and macro variation;
// - two floors of the same repeating cobbles, plain and anti-tiled (TILING_VIEW);
// - two cobbled floors seen at a grazing angle, normal map only and with parallax occlusion and self-shadow (POM_VIEW);
// - two plank boxes up close, plain and with a detail map (DETAIL_VIEW);
// - three rocks: a dense signed-distance rock, a 320-triangle version of it raw, and the same light version with the
//   dense shape baked into its normal and occlusion maps (BAKE_VIEW).
// ?surfaces=0 leaves it out.
export const TERRAIN_VIEW = { position: [63, 7.5, 50], target: [73, 1.2, 30] };
export const TILING_VIEW = { position: [67, 9, 13], target: [67, 0, 0] };
export const POM_VIEW = { position: [84.5, 0.75, 3.6], target: [84.5, 0.0, -1.2] };
export const DETAIL_VIEW = { position: [59.1, 0.9, -8.2], target: [59.1, 0.55, -10] };
export const BAKE_VIEW = { position: [72.5, 1.4, -6.4], target: [72.5, 0.5, -10] };
const GPU = '/games/sandbox/textures/surfaces.js';

export async function addSurfaceTest(scene, kit) {
  const q = new URLSearchParams(location.search);
  if (q.get('surfaces') === '0') return;
  const tex = (name, params = {}, seed = 1) => kit.tex(name, params, { module: GPU, seed });
  const off = q.get('surfaceFx') === '0'; // the same scene without the surface features (A/B cost and look)
  const fx = (o) => (off ? {} : o);

  // ---------------- terrain patch ----------------
  const C = [72, 30], S = 36, n2 = (x, z, f, s, o = 4) => kit.noise.fbm2(x * f, z * f, { octaves: o, seed: s });
  const pathX = (z) => 70 + 3.2 * Math.sin((z - 12) * 0.16) + 1.2 * Math.sin(z * 0.41);
  const height = (x, z) => {
    const ridge = Math.max(0, x - 78) * 0.42 * (0.8 + 0.4 * n2(x, z, 0.12, 3));
    const pond = Math.exp(-((x - 62) ** 2 + (z - 36) ** 2) / 18);
    const path = Math.exp(-((x - pathX(z)) ** 2) / 1.2);
    return 0.9 + n2(x, z, 0.09, 1) * 1.1 + n2(x, z, 0.5, 2, 3) * 0.12 + ridge * 0.85 - pond * 1.1 - path * 0.08;
  };
  const t = kit.terrain({ size: S, resolution: 48, chunks: 2, center: C, height, uv2: true, skirt: 0.5 });
  // terrain-wide splat (0.07 m per texel): r the trodden path, g its gravel centre, b forest-floor damp under the ridge
  const splat = kit.pixels(t.mask((x, z, y) => {
    const d = Math.abs(x - pathX(z)) + n2(x, z, 1.3, 7, 3) * 0.35;
    return [1 - Math.min(1, Math.max(0, (d - 0.55) / 0.7)), 1 - Math.min(1, Math.max(0, (d - 0.15) / 0.35)), Math.min(1, Math.max(0, (x - 76) / 6)), 1];
  }, 512));
  const map = (channel) => ({ map: splat, mapUv: 'uv2', channel });
  const ground = await scene.build(() => ({
    parts: t.chunks.map((mesh) => ({ mesh, material: { name: 'surface terrain', texture: tex('grass'), scale: 2.5, mapping: 'world', lod: false,
      ...fx({ antiTiling: { rotation: 180, contrast: 0.5 }, detail: { texture: tex('grit'), scale: 0.3, albedo: 0.35, normal: 0.6, distance: [3, 12] }, variation: [0.8, 1.15], variationScale: 14 }),
      layers: [
        { name: 'dirt', texture: tex('mud'), scale: 2, heightBlend: 0.3, mask: { ...map('r'), noise: { scale: 0.9, range: [0.25, 0.45] } } },
        { name: 'gravel', texture: tex('cobbles', { count: 14 }), scale: 0.8, heightBlend: 0.12, mask: { ...map('g') }, ...fx({ antiTiling: { rotation: 180 } }) },
        { name: 'rock', texture: tex('rock'), scale: 3, mapping: 'triplanar', heightBlend: 0.25, mask: { facing: [0.86, 0.7] } },
        { name: 'moss', texture: tex('moss'), scale: 1.2, heightBlend: 0.3, mask: { ...map('b'), facing: [0.7, 0.9], noise: { scale: 2.5, range: [0.4, 0.6] } } },
        { name: 'sand', texture: tex('sand'), scale: 2, heightBlend: 0.2, mask: { altitude: [0.55, 0.2], noise: { scale: 1.5, range: [0.2, 0.45] } } },
        { name: 'wet', color: '#8a8a8a', roughness: 0.25, normalScale: 0.4, heightBlend: 0.08, mask: { altitude: [0.12, -0.05] } },
        { name: 'snow', texture: tex('snow'), scale: 3, normal: 'over', heightBlend: 0.2, mask: { altitude: [3.0, 3.6], facing: [0.55, 0.8] } },
        { name: 'dry', texture: tex('grass', { dryAmount: 0.9, color: '#6b6a34' }), scale: 2.5, heightBlend: 0.25, mask: { noise: { scale: 6, range: [0.55, 0.7], octaves: 3 } } },
      ] } })),
  }), { name: 'surface terrain' });
  scene.add(ground, { position: [C[0], 0, C[1]], name: 'surface terrain' });

  // a plain floor under the small showcases (south of the terrain patch)
  const base = await scene.build(() => ({ mesh: kit.plane(42, 26, { segX: 2, segZ: 2 }), material: { name: 'surface floor', texture: kit.tex('solid', { color: '#6f6a60', rough: 0.9, noise: 0.15 }), scale: 4 } }), { name: 'surface floor' });
  scene.add(base, { position: [72, 0, -1], name: 'surface floor' });

  // ---------------- anti-tiling: the same cobbles plain and hex-tiled ----------------
  for (const [i, hex] of [[0, false], [1, true]]) {
    const floor = await scene.build(() => ({ mesh: kit.plane(10, 10, { segX: 2, segZ: 2 }),
      material: { name: hex ? 'tiles hex' : 'tiles plain', texture: tex('cobbles'), scale: 1.2, ...(hex ? fx({ antiTiling: { rotation: 180, contrast: 0.6 } }) : {}) } }), { name: 'tiles ' + i });
    scene.add(floor, { position: [61.5 + i * 11, 0.01, 0], name: hex ? 'tiles hex' : 'tiles plain' });
  }

  // ---------------- parallax occlusion: cobbles seen at a grazing angle ----------------
  for (const [i, pom] of [[0, false], [1, true]]) {
    const floor = await scene.build(() => ({ mesh: kit.plane(3.4, 9, { segX: 1, segZ: 2 }),
      material: { name: pom ? 'pom on' : 'pom off', texture: tex('cobbles', { count: 5 }), scale: 0.9, ...(pom ? fx({ parallax: { depth: 0.045, steps: [10, 40], shadow: 0.8 } }) : {}) } }), { name: 'pom ' + i });
    scene.add(floor, { position: [82.7 + i * 3.6, 0.01, -2], name: pom ? 'pom on' : 'pom off' });
  }

  // ---------------- detail maps: planks up close ----------------
  for (const [i, det] of [[0, false], [1, true]]) {
    const box = await scene.build(() => ({ mesh: kit.box(1.0, 1.1, 1.0, { radius: 0.02, base: true }),
      material: { name: det ? 'planks detail' : 'planks plain', texture: tex('planks', { weathered: 0.5 }), scale: 1, ...(det ? fx({ detail: { texture: tex('grit', { grains: 45 }), scale: 0.2, albedo: 0.6, normal: 0.8, roughness: 0.5, distance: [1.5, 6] } }) : {}) } }), { name: 'detail ' + i });
    scene.add(box, { position: [58.5 + i * 1.2, 0, -10], name: det ? 'planks detail' : 'planks plain' });
  }

  // ---------------- baking: a dense rock onto a light one ----------------
  const form = kit.sdf.ellipsoid(0.62, 0.5, 0.55).intersect(kit.sdf.plane([0.3, 1, 0.2], 0.36), kit.sdf.plane([-1, 0.25, 0.4], 0.45), kit.sdf.plane([0.2, -1, 0.1], 0.3))
    .displace({ amount: 0.05, frequency: 1.6, octaves: 2, seed: 4 });
  const rockShape = form.displace({ amount: 0.03, frequency: 5, octaves: 4, seed: 7 }).displace({ amount: 0.012, frequency: 18, octaves: 3, seed: 9, ridged: true });
  const high = await kit.sdf.mesh(rockShape, { voxel: 0.012 });
  // the light version: the large form alone, meshed coarse (a few hundred triangles), unwrapped into an atlas on uv2
  const low = await kit.unwrap(await kit.sdf.mesh(form, { voxel: 0.1 }), { layout: 'atlas', target: 'uv2' });
  const baked = off ? null : await kit.bake(low, rockShape, { size: 512, aoSamples: 24, distance: 0.05 });
  const rockMat = (name, extra = {}) => ({ name, texture: tex('rock', { lichenAmount: 0.05 }), scale: 0.8, triplanar: true, ...extra });
  const rocks = [['rock dense', high, {}], ['rock low', low, {}], ['rock baked', low, baked ? { bake: baked } : {}]];
  for (let i = 0; i < rocks.length; i++) {
    const [name, mesh, extra] = rocks[i];
    const a = await scene.build(() => ({ mesh: mesh.clone().translate(0, 0.45, 0), material: rockMat(name, extra) }), { name });
    scene.add(a, { position: [71 + i * 1.5, 0.01, -10], name });
  }
  scene.engine.surfaceTest = { bake: baked?.stats, high: high.vertexCount ? Math.round(high.toData().triangles) : 0, low: low.toData().triangles };
}
