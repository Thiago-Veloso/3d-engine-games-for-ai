const mat = (kit, name, color, extra = {}) => ({ name, texture: kit.tex('solid', { color, noise: 0.05 }), textureSize: 64, roughness: 0.85, ...extra });

function heroFigure(p, kit) {
  const body = kit.lathe([[0, 0.05], [0.2, 0.08], [0.25, 0.4], [0.26, 0.8], [0.22, 1.15], [0.12, 1.3], [0, 1.32]], { segments: 16 });
  const head = kit.sphere(0.16, { widthSegments: 14, heightSegments: 10 }).translate(0, 1.5, 0);
  const arm = kit.cylinder(0.05, 0.45, { segments: 8 }).rotate(0, 0, 0).translate(0.3, 0.85, 0.12);
  const frame = kit.box(0.16, 0.2, 0.16, { base: true }).translate(0.32, 0.62, 0.18);
  const handle = kit.torus(0.06, 0.012, { segments: 10 }).rotate(90, 0, 0).translate(0.32, 0.86, 0.18);
  const glass = kit.cylinder(0.055, 0.14, { segments: 10 }).translate(0.32, 0.65, 0.18);
  return {
    parts: [
      { name: 'body', mesh: body.merge(arm), material: mat(kit, 'hero cloth', '#3d5a74') },
      { name: 'head', mesh: head, material: mat(kit, 'hero skin', '#d8a07a', { roughness: 0.7 }) },
      { name: 'hand lantern', mesh: frame.merge(handle), material: mat(kit, 'hand lantern iron', '#2a2420', { roughness: 0.5, metallic: 0.6 }) },
      { name: 'hand lantern glass', mesh: glass, material: { name: 'hand lantern flame', texture: kit.tex('solid', { color: '#ffcf80' }), textureSize: 64, emissive: '#ffb35c', emissiveStrength: 3, castShadow: false } },
    ],
  };
}

function lanternPost({ lit = false }, kit) {
  const post = kit.cylinder(0.07, 2.0, { segments: 10 });
  const foot = kit.cylinder(0.18, 0.12, { radiusTop: 0.12, segments: 10 });
  const cap = kit.cone(0.2, 0.16, { segments: 10 }).translate(0, 2.28, 0);
  const cage = kit.box(0.26, 0.04, 0.26, { base: true }).translate(0, 2.0, 0);
  const glass = kit.cylinder(0.1, 0.26, { segments: 12 }).translate(0, 2.02, 0);
  return {
    parts: [
      { name: 'post', mesh: post.merge(foot), material: mat(kit, 'lantern post wood', '#5a4330') },
      { name: 'lamp iron', mesh: cap.merge(cage), material: mat(kit, 'lantern iron', '#2b2622', { roughness: 0.5, metallic: 0.6 }) },
      { name: 'lamp glass', mesh: glass, material: lit
        ? { name: 'lantern flame lit', texture: kit.tex('solid', { color: '#ffd28a' }), textureSize: 64, emissive: '#ffad52', emissiveStrength: 6, castShadow: false }
        : { name: 'lantern glass dark', texture: kit.tex('solid', { color: '#3a3a40' }), textureSize: 64, roughness: 0.2, castShadow: false } },
    ],
    collider: { type: 'cylinder', radius: 0.15, height: 2.3, walkable: false, name: 'lantern post' },
  };
}

function lighthouseTower(p, kit) {
  const tower = kit.cylinder(3, 14, { radiusTop: 2.4, segments: 24 });
  const gallery = kit.cylinder(4.2, 0.4, { segments: 24 }).translate(0, 13.6, 0);
  const room = kit.cylinder(1.6, 2.6, { segments: 16 }).translate(0, 14, 0);
  const roof = kit.cone(2, 1.6, { segments: 16 }).translate(0, 16.6, 0);
  const rails = [];
  const railCols = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2, x = Math.sin(a) * 4.05, z = Math.cos(a) * 4.05;
    rails.push(kit.cylinder(0.04, 1.0, { segments: 6 }).translate(x, 14, z));
    railCols.push({ type: 'box', size: [1.6, 1.1, 0.12], center: [x, 14, z], yaw: (a * 180) / Math.PI, walkable: false, name: 'gallery rail' });
  }
  const ring = kit.torus(4.05, 0.04, { segments: 48 }).translate(0, 15, 0);
  return {
    parts: [
      { name: 'tower', mesh: tower, material: mat(kit, 'lighthouse plaster', '#d8d0c2') },
      { name: 'gallery', mesh: gallery.merge(roof), material: mat(kit, 'lighthouse iron', '#3a3330', { roughness: 0.6, metallic: 0.4 }) },
      { name: 'lamp room', mesh: room, material: { name: 'lamp room glass', texture: kit.tex('solid', { color: '#2c3238' }), textureSize: 64, roughness: 0.15 } },
      { name: 'rail', mesh: rails.reduce((m, r) => m.merge(r)).merge(ring), material: mat(kit, 'rail iron', '#2b2622', { metallic: 0.6, roughness: 0.5 }) },
    ],
    collider: [
      { type: 'cylinder', radius: 3, height: 14, name: 'tower' },
      { type: 'cylinder', radius: 4.2, height: 0.4, base: 13.6, name: 'gallery' },
      { type: 'cylinder', radius: 1.6, height: 2.6, base: 14, walkable: false, name: 'lamp room' },
      ...railCols,
    ],
  };
}

function lighthouseDoor(p, kit) {
  return {
    parts: [{ name: 'door', mesh: kit.box(1.2, 2.2, 0.12, { base: true }).translate(0.6, 0, 0), material: mat(kit, 'door wood', '#6b3f26') }],
    collider: { type: 'box', size: [1.2, 2.2, 0.3], center: [0.6, 0, 0], name: 'door' },
  };
}

function shadowBlob(p, kit) {
  const blob = kit.sphere(0.5, { widthSegments: 14, heightSegments: 10 }).scale(1, 1.5, 1).translate(0, 0.75, 0);
  const eyeL = kit.sphere(0.07, { widthSegments: 8, heightSegments: 6 }).scale(1, 0.7, 0.6).translate(-0.15, 1.05, 0.43);
  const eyeR = kit.sphere(0.07, { widthSegments: 8, heightSegments: 6 }).scale(1, 0.7, 0.6).translate(0.15, 1.05, 0.43);
  return {
    parts: [
      { name: 'shadow body', mesh: blob, material: { name: 'shadow body', texture: kit.tex('solid', { color: '#07060b' }), textureSize: 64, roughness: 1 } },
      { name: 'shadow eyes', mesh: eyeL.merge(eyeR), material: { name: 'shadow eyes', texture: kit.tex('solid', { color: '#d8f0ff' }), textureSize: 64, emissive: '#bfe6ff', emissiveStrength: 8, castShadow: false } },
    ],
  };
}

function shipHull(p, kit) {
  const hull = kit.box(4, 2.2, 16, { base: true, radius: 0.4 });
  const mast = kit.cylinder(0.2, 12, { segments: 8 }).translate(0, 2, 0);
  const sail = kit.box(6, 6, 0.1, { base: true }).translate(0, 6, 0.4);
  return {
    parts: [
      { name: 'hull', mesh: hull.merge(mast), material: mat(kit, 'ship hull', '#3a2a20') },
      { name: 'sail', mesh: sail, material: mat(kit, 'ship sail', '#d8cdb8') },
    ],
  };
}

function beamCone(p, kit) {
  const cone = kit.cylinder(0.4, 60, { radiusTop: 4.5, segments: 20, caps: false }).rotate(90, 0, 0);
  return { parts: [{ name: 'beam', mesh: cone, material: { name: 'beam shaft', texture: kit.tex('solid', { color: '#ffe2a8' }), textureSize: 64, emissive: '#ffd590', emissiveStrength: 0.5, opacity: 0.08, doubleSided: true, castShadow: false, reflect: false } }] };
}

const placeholders = {
  hero: [heroFigure, {}],
  lanternUnlit: [lanternPost, { lit: false }],
  lanternLit: [lanternPost, { lit: true }],
  lighthouse: [lighthouseTower, {}],
  door: [lighthouseDoor, {}],
  shadow: [shadowBlob, {}],
  ship: [shipHull, {}],
  beam: [beamCone, {}],
};

export async function resolveModels(scene, given = {}) {
  const keys = Object.keys(placeholders);
  const built = await Promise.all(keys.map((k) => given[k] || scene.build(...placeholders[k])));
  return { ...given, ...Object.fromEntries(keys.map((k, i) => [k, built[i]])) };
}
