const TEX = '/games/lanternas/textures/island.js';

export const gallery = 13.2;
export const plinth = 0.3;
export const door = { width: 1.3, height: 2.4, setback: 0.2 };

export const radiusAt = (y) => 2.9 - ((y - plinth) / (gallery - plinth)) * 0.7;

function band(kit, y0, y1) {
  return kit.lathe([[0, y0], [radiusAt(y0), y0], [radiusAt(y1), y1], [0, y1]], { segments: 18 });
}

export async function build({ seed = 1, lit = false } = {}, kit) {
  const tex = (name, params) => kit.tex(name, params, { module: TEX, seed });
  const G = gallery;
  const cuts = [plinth, 3.4, 5.6, 8.0, 10.2, G];
  const white = new kit.Mesh(), red = new kit.Mesh();
  const opening = kit.box(door.width, door.height, 3.2, { base: true }).translate(0, plinth, radiusAt(1.5) - 0.1);
  const { a: lowWall, b: reveal } = await kit.csg.subtract(band(kit, cuts[0], cuts[1]), opening, { split: true });
  white.merge(lowWall);
  for (let i = 1; i < cuts.length - 1; i++) (i % 2 ? red : white).merge(band(kit, cuts[i], cuts[i + 1]));

  const stone = kit.lathe([[0, -0.4], [3.5, -0.4], [3.5, plinth - 0.06], [3.44, plinth], [0, plinth]], { segments: 8 });
  const rz = radiusAt(1.2);
  const frame = kit.extrude(kit.outline.rect(-door.width / 2 - 0.2, 0, door.width / 2 + 0.2, door.height + 0.22), 0.3, { bevel: 0.03 })
    .translate(0, plinth, rz - 0.26);
  const hole = kit.box(door.width, door.height, 1, { base: true }).translate(0, plinth, rz - 0.1);
  const portal = await kit.csg.subtract(frame, hole);
  stone.merge(portal);
  for (const [y, a] of [[6.6, 0.6], [9.3, 3.4], [11.6, 1.9]]) {
    const r = radiusAt(y + 0.4);
    const sill = kit.box(0.7, 0.1, 0.3, { radius: 0.02, base: true }).translate(0, y - 0.1, r - 0.05).rotate(0, (a * 180) / Math.PI, 0);
    stone.merge(sill);
  }

  const iron = new kit.Mesh();
  iron.merge(kit.cylinder(3.6, 0.25, { segments: 18 }).translate(0, G - 0.25, 0));
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    iron.merge(kit.extrude([[0, 0], [0.9, 0.7], [0, 0.7]], 0.14).rotate(0, -90, 0).translate(0.07, G - 0.95, radiusAt(G) - 0.1).rotate(0, (a * 180) / Math.PI, 0));
  }
  const railR = 3.45, posts = 18;
  for (let i = 0; i < posts; i++) {
    const a = (i / posts) * Math.PI * 2;
    iron.merge(kit.cylinder(0.035, 1.02, { segments: 6 }).translate(Math.sin(a) * railR, G, Math.cos(a) * railR));
  }
  iron.merge(kit.torus(railR, 0.04, { segments: 54 }).translate(0, G + 1.02, 0));
  iron.merge(kit.torus(railR, 0.025, { segments: 54 }).translate(0, G + 0.5, 0));
  iron.merge(kit.cylinder(1.6, 0.55, { segments: 10 }).translate(0, G, 0));
  for (let i = 0; i < 10; i++) {
    const a = ((i + 0.5) / 10) * Math.PI * 2;
    iron.merge(kit.box(0.11, 1.8, 0.11, { base: true }).translate(0, G + 0.55, 1.52).rotate(0, (a * 180) / Math.PI, 0));
  }
  iron.merge(kit.cylinder(1.62, 0.08, { segments: 10 }).translate(0, G + 2.35, 0));
  iron.merge(kit.cylinder(1.58, 0.06, { segments: 10 }).translate(0, G + 1.45, 0));
  iron.merge(kit.cylinder(1.8, 0.85, { radiusTop: 0.18, segments: 10 }).translate(0, G + 2.43, 0));
  iron.merge(kit.sphere(0.22, { widthSegments: 10, heightSegments: 7 }).translate(0, G + 3.42, 0));
  iron.merge(kit.cylinder(0.025, 0.9, { segments: 5 }).translate(0, G + 3.5, 0));
  iron.merge(kit.extrude([[0, 0], [0.55, 0.08], [0.55, 0.22], [0, 0.3]], 0.02).translate(0.03, G + 4.05, -0.01));

  const glass = kit.cylinder(1.5, 1.8, { segments: 10 }).translate(0, G + 0.55, 0);
  const windows = new kit.Mesh();
  for (const [y, a] of [[6.6, 0.6], [9.3, 3.4], [11.6, 1.9]]) {
    const r = radiusAt(y + 0.4);
    windows.merge(kit.box(0.5, 0.8, 0.3, { base: true }).translate(0, y, r - 0.11).rotate(0, (a * 180) / Math.PI, 0));
  }
  const glassMat = lit
    ? { name: 'beacon glass lit', texture: tex('glass', { sootAmount: 0.15 }), emissive: '#ffcf7a', emissiveStrength: 8, castShadow: false }
    : { name: 'beacon glass', texture: tex('glass', { color: '#7d878c', sootAmount: 0.25 }), roughness: 0.6, castShadow: false };

  const ring = [];
  for (let i = 0; i < posts; i++) {
    const a = ((i + 0.5) / posts) * Math.PI * 2;
    ring.push({ type: 'box', size: [1.25, 1.1, 0.12], center: [Math.sin(a) * railR, G, Math.cos(a) * railR], yaw: (a * 180) / Math.PI, walkable: false, name: 'gallery rail' });
  }
  return {
    parts: [
      { name: 'white bands', mesh: white, material: { name: 'lighthouse whitewash', texture: tex('masonry', { color: '#e9e1d0', grime: 0.35 }), scale: 2.2 } },
      { name: 'red bands', mesh: red, material: { name: 'lighthouse red', texture: tex('masonry', { color: '#a5463a', stain: '#6a3a32', grime: 0.3 }), scale: 2.2 } },
      { name: 'stonework', mesh: stone.merge(reveal), material: { name: 'lighthouse stone', texture: tex('cliff', { color: '#8f877b', warm: '#a39582' }), triplanar: true, scale: 1.6 } },
      { name: 'ironwork', mesh: iron, material: { name: 'lighthouse iron', texture: tex('ironwork', { color: '#25282a', rustAmount: 0.2 }), scale: 1 } },
      { name: 'lamp glass', mesh: glass, material: glassMat },
      { name: 'windows', mesh: windows, material: { name: 'lighthouse windows', texture: tex('glass', { color: '#2a2c2e', sootAmount: 0.6 }), castShadow: false } },
    ],
    collider: [
      { type: 'cylinder', radius: 3.5, height: plinth, walkable: true, name: 'plinth', surface: 'stone' },
      { type: 'cylinder', radius: 2.9, height: G, name: 'tower' },
      { type: 'cylinder', radius: 3.6, height: 0.25, base: G - 0.25, walkable: true, name: 'gallery', surface: 'iron' },
      { type: 'cylinder', radius: 1.62, height: 3.3, base: G, walkable: false, name: 'lamp room' },
      ...ring,
    ],
  };
}
