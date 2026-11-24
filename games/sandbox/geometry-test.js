// Engine check for geometry (south of the start, behind it: x -45..45, z 43..333), using only the engine's general tools:
// a ladder of levels of detail made by QEM simplification (a dense noisy rock of 82 k triangles, a rounded crate with UV
// seams and a swept trefoil knot, each shown at full detail and at every level, with lod: false so they stay as built),
// a line of rocks from 6 to 200 m that switch levels by projected error (see it with ?debug=lod from the camera below),
// skinned walkers at growing distances (their levels keep joints and weights), and ?field=N rocks scattered for scale
// (?lodMethod=cluster switches the line and the field to vertex clustering, for comparison); six rocks with meshlets
// (GPU cluster culling) east of the line at x 24..30, and ?mlfield=N for the same field drawn with meshlets.
// Camera for the line: position [-28, 2.2, 52], looking at [-28, 1, 120]; the ladder: [-2, 6, 50] looking at [-2, 0.8, 64].
export const GEOMETRY_VIEW = { position: [-28, 2.2, 52], target: [-28, 1, 120] };

export async function addGeometryTest(scene, kit, tex) {
  const floor = await scene.build((p, k) => ({ mesh: k.plane(90, 290, { segX: 6, segZ: 16 }).translate(0, 0, 188), material: { name: 'geometry floor', color: '#6f7466', roughness: 0.9 } }));
  scene.add(floor);
  const rockMat = { name: 'geometry rock', texture: tex('rock'), scale: 1.5, triplanar: true };
  const crateMat = { name: 'geometry crate', texture: tex('planks', { plankCount: 3 }), scale: 1.4 };
  const knotMat = { name: 'geometry knot', color: '#c8a46a', roughness: 0.35, metallic: 1 };
  const meshes = {
    rock: (k) => { const m = k.icosphere(1.2, 6); m.weld(); m.noiseDisplace({ amount: 0.18, frequency: 1.6, octaves: 6, seed: 7 }); m.computeNormals(); return m.flattenBelow(-0.9).translate(0, 0.9, 0); },
    crate: (k) => k.box(1.4, 1.4, 1.4, { radius: 0.06, base: true }),
    knot: (k) => {
      const path = [];
      for (let i = 0; i <= 480; i++) { const t = (i / 480) * Math.PI * 2; path.push([(Math.sin(t) + 2 * Math.sin(2 * t)) * 0.35, 1.4 + (Math.cos(t) - 2 * Math.cos(2 * t)) * 0.35, -Math.sin(3 * t) * 0.35]); }
      return k.sweep(path, { profile: 0.14, segments: 28 });
    },
  };
  const mats = { rock: rockMat, crate: crateMat, knot: knotMat };
  // the ladder: full detail at x = -20, then each level 4.5 m apart (lod: false keeps each one as built)
  const z0 = { rock: 58, crate: 64, knot: 70 };
  // the three ladders are simplified in the worker pool (cached across visits) at the same time, off the main thread
  const ladders = await Promise.all(Object.keys(meshes).map((name) => scene.build(async (p, k) => {
    const d = meshes[name](k).toData(), out = [];
    for (let t = d.triangles / 2; t >= 24 && out.length < 8; t /= 2) out.push({ triangles: Math.floor(t) });
    return { parts: (await k.offthread.simplifyChain(d, out, { measure: false })).map((l) => ({ data: l, material: { ...mats[name], lod: false } })) };
  }, { name, ladder: true })));
  for (const [n, name] of Object.keys(meshes).entries()) {
    const full = await scene.build((p, k) => ({ mesh: meshes[name](k), material: { ...mats[name], lod: false } }), { name, level: 0 });
    scene.add(full, { position: [-20, 0, z0[name]], name: `ladder ${name} 0` });
    const levels = ladders[n];
    levels.parts.forEach((part, i) => {
      const one = { ...levels, parts: [part], triangles: part.mesh.triangles };
      scene.add(one, { position: [-20 + (i + 1) * 4.5, 0, z0[name]], name: `ladder ${name} ${i + 1}` });
    });
  }
  // a line of rocks with automatic levels: 6 to 200 m from the camera at z = 52
  // ?lodMethod=cluster: the older vertex clustering for comparison
  const method = new URLSearchParams(location.search).get('lodMethod');
  const rock = await scene.build((p, k) => ({ mesh: meshes.rock(k), material: method ? { ...rockMat, lod: { method } } : rockMat }), { name: 'rock', method });
  for (const [i, d] of [6, 12, 22, 36, 56, 85, 125, 200].entries()) scene.add(rock, { position: [-28 + (i % 2 ? 3 : -3) * Math.min(1, 20 / d + 0.3), 0, 52 + d], rotation: [0, d * 11, 0], name: `lod rock ${d}` });
  // skinned walkers at growing distances (levels of detail keep joints and weights)
  const walker = await scene.asset('media/walker.glb');
  for (const d of [8, 20, 45, 90]) {
    const e = scene.add(walker, { position: [-37, 0, 52 + d], rotation: [0, 180, 0], name: `lod walker ${d}` });
    scene.skeleton(e).play('idle');
  }
  // meshlets (GPU cluster culling): six rocks of the same mesh with `meshlets: true`, east of the line
  const mlRock = await scene.build((p, k) => ({ mesh: meshes.rock(k), material: { ...rockMat, name: 'geometry rock meshlets', meshlets: true } }), { name: 'rock', meshlets: true });
  for (let i = 0; i < 6; i++) scene.add(mlRock, { position: [24 + (i % 2) * 6, 0, 60 + i * 9], rotation: [0, i * 47, 0], scale: 0.8 + (i % 3) * 0.25, name: `meshlet rock ${i}` });
  // ?field=N: N rocks scattered over the floor (scale test for levels of detail); ?mlfield=N the same with meshlets
  const q = new URLSearchParams(location.search);
  for (const [param, asset] of [['field', rock], ['mlfield', mlRock]]) {
    const n = Number(q.get(param) || 0);
    if (!(n > 0)) continue;
    const rng = kit.noise.rng(5), list = [];
    for (let i = 0; i < n; i++) list.push({ position: [(rng() - 0.5) * 60, 0, 80 + rng() * 240], rotation: [0, rng() * 360, 0], scale: 0.6 + rng() * 0.8 });
    scene.instances(asset, list);
  }
}
