// Engine check for layered materials and GPU texture recipes (behind the start, west: x -38..-18, z 22..39),
// using only the engine's general tools: a ground patch splatted with six layers (mud by noise, a cobbled path from a
// mask texture, rock on steep slopes, sand low, snow high, puddles that fill the low spots), a boulder with moss painted
// by vertex color on its top, a boulder under a thin coat of snow that keeps the rock's bumps, a plastered wall with mud
// splashed up from the ground, damp above it and grime streaks from a WGSL mask, and a row of swatches of every GPU
// recipe. Camera: MATERIALS_VIEW (the composition), SWATCHES_VIEW (the row).
export const MATERIALS_VIEW = { position: [-27, 3.4, 40.2], target: [-28, 0.5, 29.5] };
export const SWATCHES_VIEW = { position: [-28, 1.25, 41.4], target: [-28, 0.35, 37.8] };
export const AT = [-28, 0, 30];
const GPU = '/games/sandbox/textures/surfaces.js';

export async function addMaterialTest(scene, kit) {
  if (new URLSearchParams(location.search).get('materials') === '0') return; // ?materials=0 leaves it out (A/B costs)
  const tex = (name, params, seed = 1) => kit.tex(name, params, { module: GPU, seed });
  const noLayers = new URLSearchParams(location.search).get('layers') === '0'; // ?layers=0: the same scene without its layers (A/B cost)
  const L = (list) => (noLayers ? undefined : list);
  const [ax, , az] = AT;

  // ground patch: a displaced plane whose material is a layer stack (terrain splatting on any mesh)
  const patch = await scene.build((p, k) => {
    const m = k.plane(14, 12, { segX: 84, segZ: 72 });
    m.displace((v) => {
      const [x, , z] = v, n = (f, sd, o = 4) => k.noise.fbm2(x * f, z * f, { octaves: o, seed: sd });
      const back = Math.max(0, -z - 1.2) / 4.8 * Math.min(1, Math.max(0, (x + 1) / 3)); // rises towards the back right into a rocky ridge
      const dip = Math.exp(-((x + 2.6) ** 2 + (z - 2.2) ** 2) / 3.5); // a hollow where water and sand collect
      const h = 0.25 + 0.1 * n(0.45, 5) + Math.pow(back, 1.5) * 2.2 * (0.75 + 0.5 * n(0.6, 9, 3)) - 0.15 * dip;
      const e = Math.min(1, Math.max(0, Math.min(7 - Math.abs(x), 6 - Math.abs(z)) / 1.5)); // skirt: the border slopes down under the ground
      return [0, h * e * e * (3 - 2 * e) - 0.05, 0];
    });
    // painted by vertex color: green marks where loose sand and water may lie (not on the sloped border)
    m.colorize((pos) => [1, Math.min(1, Math.max(0, Math.min(5.2 - Math.abs(pos[0]), 4.2 - Math.abs(pos[2])) / 0.8)), 1]);
    m.computeNormals();
    return { mesh: m, material: { name: 'layered ground', texture: tex('grass'), scale: 3, layers: L([
      { name: 'mud', texture: tex('mud'), scale: 2, mapping: 'world', heightBlend: 0.25, mask: { noise: { scale: 4, range: [0.5, 0.62] } } },
      { name: 'path', texture: tex('cobbles'), scale: 1.6, mapping: 'world', heightBlend: 0.1, mask: { map: { ...tex('pathMask'), map: 'orm' }, channel: 'a', mapUv: 'uv', mapScale: 14 } },
      { name: 'rock', texture: tex('rock'), scale: 2.5, mapping: 'triplanar', heightBlend: 0.2, mask: { facing: [0.8, 0.62] } },
      { name: 'sand', texture: tex('sand'), scale: 2, mapping: 'world', heightBlend: 0.15, mask: { vertex: 'g', altitude: [0.17, 0.1], noise: { scale: 2, range: [0.2, 0.4] }, space: 'object' } },
      { name: 'snow', texture: tex('snow'), scale: 3, mapping: 'world', heightBlend: 0.2, mask: { altitude: [0.85, 1.1], facing: [0.5, 0.8], space: 'object' } },
      { name: 'puddles', color: '#9a9a9a', roughness: 0.04, normalScale: 0, heightBlend: 0.08, mask: { vertex: 'g', altitude: [0.12, 0.05], space: 'object' } },
    ]) } };
  }, { name: 'layered ground' });
  scene.add(patch, { position: [ax, 0.005, az], name: 'layered ground' });

  // boulder with moss painted by vertex color (red channel: more on the top and the north side)
  const mossy = await scene.build((p, k) => {
    const m = k.icosphere(1.1, 4).noiseDisplace({ amount: 0.22, frequency: 0.9, octaves: 4, seed: 3 }).scale(1, 0.75, 1).translate(0, 0.62, 0);
    m.colorize((pos) => { const t = Math.min(1, Math.max(0, (pos[1] - 0.45) / 0.8 + Math.max(0, -pos[2]) * 0.25)); return [t, 1, 1]; });
    return { mesh: m.computeNormals(), material: { name: 'mossy boulder', texture: tex('rock'), scale: 1.5, triplanar: true, layers: L([
      { name: 'moss', texture: tex('moss'), scale: 0.9, heightBlend: 0.3, mask: { vertex: 'r', facing: [0.1, 0.5], noise: { scale: 1.2, range: [0.3, 0.5] } } },
    ]) } };
  }, { name: 'mossy boulder' });
  scene.add(mossy, { position: [ax - 4.2, 0, az + 0.6], rotation: [0, 30, 0], name: 'mossy boulder' });

  // boulder under thin snow: the coat follows the rock's bumps ('over'), only where it faces up
  const snowy = await scene.build((p, k) => {
    const m = k.icosphere(1.0, 4).noiseDisplace({ amount: 0.25, frequency: 1.1, octaves: 4, seed: 8 }).scale(1.1, 0.8, 0.95).translate(0, 0.6, 0);
    return { mesh: m.computeNormals(), material: { name: 'snowy boulder', texture: tex('rock', { lichenAmount: 0.1 }), scale: 1.5, triplanar: true, layers: L([
      { name: 'snow', texture: tex('snow'), scale: 1.2, normal: 'over', normalScale: 0.6, heightBlend: 0.2, mask: { facing: [0.45, 0.75] } },
    ]) } };
  }, { name: 'snowy boulder' });
  scene.add(snowy, { position: [ax + 4.2, 0, az + 0.4], rotation: [0, -20, 0], name: 'snowy boulder' });

  // plastered wall: mud splashed up from the ground, damp above it (no texture: the plaster darker and smoother), and
  // grime streaks running down from the top (a WGSL mask in the wall's own space)
  const wall = await scene.build((p, k) => ({ mesh: k.box(6, 2.6, 0.3, { radius: 0.03, base: true }), material: { name: 'layered wall', texture: tex('plaster'), scale: 2, layers: L([
    { name: 'damp', color: '#a8a8a8', roughness: 0.45, mask: { altitude: [1.1, 0.5], noise: { scale: 1.3, range: [0.35, 0.6] }, space: 'object' } },
    { name: 'mud', texture: tex('mud'), scale: 1.2, heightBlend: 0.15, mask: { altitude: [0.55, 0.12], noise: { scale: 2.5, range: [0.3, 0.55] }, space: 'object' } },
    { name: 'grime', color: '#9a9288', roughness: 1.05, mask: { wgsl: 'let s = lfbm(vec3f(in.lpos.x * 9.0, in.lpos.y * 0.5, 0.0), 3, 11u); m *= lstep(0.56, 0.78, s) * lstep(1.2 + s * 0.8, 2.6, in.lpos.y) * 0.8;' } },
  ]) } }), { name: 'layered wall' });
  scene.add(wall, { position: [ax - 3.2, 0.2, az - 3.2], rotation: [0, 12, 0], name: 'layered wall' });

  // swatches: every GPU recipe on a small rounded block (a JS recipe would show the same: playtests/materials.js compares them)
  const swatches = ['grass', 'rock', 'bark', 'planks', 'plaster', 'metal', 'leaves', 'endGrain', 'moss', 'snow', 'mud', 'cobbles', 'sand'];
  for (let i = 0; i < swatches.length; i++) {
    const name = swatches[i];
    const block = await scene.build((p, k) => ({ mesh: k.box(0.42, 0.42, 0.42, { radius: 0.025, base: true }),
      material: { name: `swatch ${name}`, texture: tex(name, {}), scale: 0.42, alphaTest: name === 'leaves' ? 0.5 : 0 } }), { name: 'swatch ' + i });
    scene.add(block, { position: [ax - 3.9 + i * 0.6, 0.02, az + 7.8], rotation: [0, 18, 0], name: `swatch ${name}` });
  }
}
