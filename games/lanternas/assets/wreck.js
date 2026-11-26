const TEX = '/games/lanternas/textures/island.js';

export async function build({ seed = 1 } = {}, kit) {
  const { sdf } = kit;
  const r = kit.noise.rng(seed);
  const tex = (name, params) => kit.tex(name, params, { module: TEX, seed });
  const hullOuter = sdf.ellipsoid(0.72, 0.6, 1.95).move(0, 0.6, 0);
  const sheer = sdf.plane([0, 1, -0.06], 0.6);
  const transom = sdf.plane([0, 0, 1], 1.55);
  const hole = sdf.sphere(0.34).move(0.62, 0.42, -0.75).displace({ amount: 0.08, frequency: 4, octaves: 2, seed });
  const shell = hullOuter.intersect(transom).shell(0.035).intersect(sheer).subtract(hole);
  const keel = sdf.box(0.07, 0.1, 3.4, { radius: 0.02 }).move(0, 0.03, -0.12);
  const gunwale = hullOuter.intersect(transom).shell(0.05).intersect(sheer).intersect(sdf.plane([0, -1, 0.06], -0.52));
  const thwarts = sdf.box(1.2, 0.05, 0.24, { radius: 0.01 }).move(0, 0.42, 0.55)
    .union(sdf.box(1.25, 0.05, 0.24, { radius: 0.01 }).move(0, 0.42, -0.45))
    .intersect(hullOuter.round(-0.02));
  const boat = shell.union(keel, 0.03).union(gunwale.region('trim'), thwarts.region('trim'));
  const { default: hull, trim } = await kit.sdf.regions(boat, { voxel: 0.022 });
  const pose = (m) => m.translate(0, 0, 0).rotate(0, 0, 24).translate(0.2, -0.16, 0);
  const hullMesh = pose(hull);
  const oarShaft = kit.cylinder(0.025, 1.6, { segments: 6 }).rotate(90, 0, 0).translate(0, 0.03, -0.8);
  const blade = kit.box(0.14, 0.02, 0.5, { radius: 0.008, base: true }).translate(0, 0.02, 0.95);
  const oar = oarShaft.merge(blade).rotate(0, r.range(60, 80), 0).translate(1.45, 0, 0.9);
  const planks = new kit.Mesh();
  for (let i = 0; i < 3; i++) {
    planks.merge(kit.box(r.range(0.7, 1.2), 0.025, 0.13, { radius: 0.008, base: true }).rotate(r.range(-3, 3), r.range(0, 180), r.range(-3, 3)).translate(r.range(-1.6, -0.9), 0, r.range(-1.2, 1.4)));
  }
  return {
    parts: [
      { name: 'hull', mesh: hullMesh, material: { name: 'boat paint', texture: tex('paintedBoards', { paint: '#4b7672', peel: 0.45 }), triplanar: true, scale: 1.0 } },
      { name: 'trim', mesh: pose(trim), material: { name: 'boat trim', texture: tex('boards', { color: '#8a6644', weather: 0.6, count: 1, gap: 0 }), triplanar: true, scale: 0.8 } },
      { name: 'oar and planks', mesh: oar.merge(planks), material: { name: 'driftwood', texture: tex('boards', { color: '#9a8166', grey: '#b0a796', weather: 0.75, count: 1, gap: 0 }), scale: 0.7 } },
    ],
    collider: { type: 'hull', mesh: hullMesh, name: 'wreck hull' },
  };
}
