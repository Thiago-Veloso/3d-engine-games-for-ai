// Engine check for realistic vegetation and ground detail, far east of the start: a meadow of GPU grass (three kinds in
// clumps, a trodden path cut by a density hook, dry patches by a blade hook, a rolling ball and the player bending it),
// projected decals on the ground mesh and on a wall and a rock (puddles, footprints, leaf litter, a stain), a backlit
// broadleaf tree with the foliage shading (translucency tinted by the leaf, waxy specular), and a row of trees drawn as
// octahedral impostors far away. Everything specific (blade colors, recipes, the tree) is written here, like a game would.
// ?vegetation=0 leaves it out; ?grass=0 keeps the meadow without blades; ?impostors=0 draws the far trees as meshes.
export const MEADOW = [120, 0, -20];
const C = MEADOW;
/** Ground height of the meadow (local x, z), also used by the density hook's path. */
const groundH = (x, z) => 1.3 * Math.exp(-((x - 8) ** 2 + (z + 6) ** 2) / 160) + 0.35 * Math.sin(x * 0.21 + 1.3) * Math.sin(z * 0.17 + 0.4);
const pathZ = (x) => 7 * Math.sin(x / 11);
export const MEADOW_VIEW = { position: [C[0] + 22, groundH(22, pathZ(22)) + 1.65, C[2] + pathZ(22)], target: [C[0] + 4, groundH(4, pathZ(4)) + 0.9, C[2] + pathZ(4) + 1] };
// looking into the low sun (sandbox time 16.5: sun toward -x, +z) across the meadow, the tree backlit
export const BACKLIT_VIEW = { position: [C[0] + 14, groundH(14, -14) + 1.7, C[2] - 14], target: [C[0] - 2, groundH(-2, -6) + 2.2, C[2] - 6] };
export const DECALS_VIEW = { position: [C[0] + 9, groundH(9, pathZ(9)) + 2.6, C[2] + pathZ(9) + 3.5], target: [C[0] + 4, groundH(4, pathZ(4)), C[2] + pathZ(4)] };
export const IMPOSTOR_VIEW = { position: [C[0] - 30, 2.5, C[2] - 30], target: [C[0] - 30, 4, C[2] - 160] };
const DECALS = '/games/sandbox/textures/decals.js';

export async function addVegetationTest(scene, kit, tex) {
  const url = new URLSearchParams(location.search);
  if (url.get('vegetation') === '0') return;
  // the meadow's ground: a mesh marked ground (grass grows on it, decals and the grass tint reach it), thatch texture
  const ground = await scene.build((p, k) => {
    const m = k.plane(70, 70, { segX: 70, segZ: 70 });
    m.displace((q) => [0, groundH(q[0], q[2]), 0]).computeNormals();
    return { parts: [{ mesh: m, material: { name: 'meadow ground', ground: true, texture: tex('grass', { color: '#4a5626', dry: '#7d7444', dark: '#2a3014', dryAmount: 0.45 }), scale: 2.5 } }],
      collider: { type: 'mesh', mesh: m } };
  });
  scene.add(ground, { position: C, name: 'meadow ground' });

  // grass: three kinds by clumps; no blades on the path (density hook), dry patches (blade hook); far: the ground tint
  const ball = await scene.build((p, k) => ({ mesh: k.sphere(0.45, { widthSegments: 32, heightSegments: 20 }), material: { name: 'meadow ball', color: '#b8382a', roughness: 0.45 } }));
  const ballId = scene.add(ball, { position: [C[0], 1, C[2]], static: false, collider: false, name: 'meadow ball' });
  scene.system((w, dt, t) => {
    const tr = w.get(ballId, 'transform'), a = t * 0.35, x = -6 + Math.cos(a) * 7, z = -14 + Math.sin(a) * 5;
    tr.position = [C[0] + x, groundH(x, z) + 0.45, C[2] + z]; tr.rotation = [Math.sin(a) * 300, 0, -Math.cos(a) * 300];
  });
  if (url.get('grass') !== '0') {
    scene.grass({
      radius: 38, density: 520, near: 5,
      clump: { size: 0.6, follow: 0.4, lean: 0.3, heightVariation: 0.35 },
      kinds: [
        { weight: 0.55, height: [0.22, 0.5], width: [0.003, 0.005], bend: 0.55, lean: 0.25, base: '#1f2c0e', tip: '#8a9448', translucency: 0.85, roughness: 0.5, specular: 0.4, sheen: 0.04 },
        { weight: 0.3, height: [0.28, 0.6], width: [0.006, 0.01], bend: 0.7, lean: 0.35, base: '#1d3012', tip: '#6c8a36', translucency: 0.8, roughness: 0.45, specular: 0.45 },
        { weight: 0.15, height: [0.45, 0.85], width: [0.0025, 0.004], bend: 0.3, lean: 0.15, base: '#3d3d1c', tip: '#b8a866', translucency: 0.6, roughness: 0.6, specular: 0.35 },
      ],
      wgsl: {
        functions: /* wgsl */ `
fn meadowPath(p: vec2f) -> f32 { let q = p - vec2f(${C[0]}.0, ${C[2]}.0); return abs(q.y - 7.0 * sin(q.x / 11.0)); }`,
        // a trodden path: bare in the middle, thinning in tufts at its edges; the meadow ends at its border
        density: /* wgsl */ `
  let q = p - vec2f(${C[0]}.0, ${C[2]}.0);
  let tufts = gnoise(p * 2.3) * 0.6;
  d = smoothstep(0.45, 1.4, meadowPath(p) + tufts - 0.3) * (1.0 - smoothstep(30.0, 34.0, max(abs(q.x), abs(q.y))));`,
        // dry patches every 5 to 20 m: shorter, straw-colored tips
        blade: /* wgsl */ `
  let dry = smoothstep(0.55, 0.8, gnoise(p * 0.09) * 0.7 + gnoise(p * 0.31) * 0.3);
  b.tip = mix(b.tip, vec3f(0.42, 0.36, 0.17), dry * 0.7);
  b.base = mix(b.base, vec3f(0.12, 0.1, 0.05), dry * 0.4);
  b.height *= 1.0 - dry * 0.3;
  b.height *= smoothstep(0.45, 1.6, meadowPath(p));`,
      },
      benders: ['player', { entity: ballId, radius: 0.55 }],
      tint: { distance: 90 },
    });
  }

  // a wall and a rock for decals on meshes
  const wall = await scene.build((p, k) => ({ mesh: k.box(5, 2.6, 0.4, { radius: 0.03, base: true }), material: { name: 'meadow wall', texture: tex('plaster'), scale: 2 } }));
  scene.add(wall, { position: [C[0] + 2, groundH(2, 12) - 0.1, C[2] + 12], rotation: [0, 8, 0], name: 'meadow wall' });
  const rock = await scene.build((p, k) => ({ mesh: k.sphere(1, { widthSegments: 28, heightSegments: 18 }).weld().noiseDisplace({ amount: 0.18, frequency: 1.3, seed: 3 }).computeNormals(), material: { name: 'meadow rock', texture: tex('rock'), triplanar: true, scale: 1.5 } }));
  scene.add(rock, { position: [C[0] + 7, groundH(7, pathZ(7) - 2.2) - 0.3, C[2] + pathZ(7) - 2.2], scale: [1.4, 0.8, 1.1], name: 'meadow rock' });

  // decals: puddles and footprints on the path, leaf litter under the tree and across ground and rock, a stain on the wall
  const dtex = (name, params) => kit.tex(name, params || {}, { module: DECALS });
  const onPath = (x, dz = 0) => [C[0] + x, groundH(x, pathZ(x) + dz), C[2] + pathZ(x) + dz];
  const yawAt = (x) => -Math.atan(7 / 11 * Math.cos(x / 11)) * 180 / Math.PI;
  for (const [x, s, seed] of [[3, 1.6, 1], [-6, 1.1, 2], [12.5, 0.9, 3]]) {
    scene.decal({ position: onPath(x, 0.1), rotation: [0, yawAt(x) + seed * 40, 0], size: [s * 1.4, 0.8, s], texture: { ...dtex('puddle'), seed }, normal: 1, roughness: 1, order: 1 });
  }
  for (let i = 0; i < 10; i++) {
    const x = 8.5 - i * 0.75, side = i % 2 ? 0.16 : -0.16;
    scene.decal({ position: onPath(x, side), rotation: [0, yawAt(x) + 90 + (i % 3) * 4, 0], size: [0.14, 0.5, 0.32], texture: dtex('footprint'), opacity: 0.9, order: 2 });
  }
  scene.decal({ position: [C[0] + 6.6, groundH(6.6, pathZ(6.6) - 1.2) + 0.4, C[2] + pathZ(6.6) - 1.2], rotation: [0, 25, 0], size: [1.6, 2.4, 1.6], texture: dtex('leafLitter'), order: 0 });
  scene.decal({ position: [C[0] - 3, groundH(-3, -9), C[2] - 9], rotation: [0, -30, 0], size: [2.2, 1.5, 2.2], texture: { ...dtex('leafLitter', { count: 60, size: 0.045 }), seed: 5 }, order: 0 });
  scene.decal({ position: [C[0] + 2.3, groundH(2, 12) + 0.8, C[2] + 11.75], rotation: [-90, 8, 0], size: [2.2, 0.6, 1.8], texture: dtex('stain'), normal: 0.3 });

  // a broadleaf tree: crowns of leaf cards with volume normals; translucent, tinted transmission, waxy specular
  const tree = await scene.build((p, k) => {
    const r = k.noise.rng(p.seed), h = p.height, bark = new k.Mesh(), leaves = new k.Mesh();
    bark.merge(k.sweep([[0, 0, 0], [0.15, h * 0.45, 0.05], [0.05, h * 0.9, -0.1]], { profile: 0.3, segments: 12, radius: (s) => 1 - s * 0.8 }));
    const card = (c, size) => {
      for (let n = 0; n < 3; n++) {
        const yaw = r() * Math.PI * 2, ax = [Math.cos(yaw) * size / 2, 0, Math.sin(yaw) * size / 2], base = leaves.vertexCount, tilt = r.range(-0.4, 0.4);
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => {
          const q = [c[0] + ax[0] * a, c[1] + b * size / 2 + tilt * a * size * 0.3, c[2] + ax[2] * a], o = [q[0], q[1] - h * 0.7, q[2]], l = Math.hypot(...o) || 1;
          leaves.addVertex(q, o.map((x) => x / l), [[0, 0], [1, 0], [1, 1], [0, 1]][i], [1, 1, 1, Math.min(1, q[1] / h)]);
        });
        leaves.addQuad(base, base + 1, base + 2, base + 3);
      }
    };
    for (let b = 0; b < 9; b++) {
      const y = h * r.range(0.4, 0.8), yaw = b * 2.4 + r(), len = h * r.range(0.25, 0.4);
      const dir = [Math.cos(yaw), r.range(0.3, 0.7), Math.sin(yaw)], path = [0, 0.5, 1].map((s) => [dir[0] * len * s, y + dir[1] * len * s, dir[2] * len * s]);
      bark.merge(k.sweep(path, { profile: 0.1, segments: 6, radius: (s) => 1 - s * 0.85 }));
      for (let n = 0; n < 11; n++) { const s = r.range(0.3, 1); card([dir[0] * len * s + r.range(-0.6, 0.6), y + dir[1] * len * s + r.range(-0.4, 0.6), dir[2] * len * s + r.range(-0.6, 0.6)], r.range(1, 1.4)); }
    }
    for (let n = 0; n < 14; n++) { const a = r() * Math.PI * 2, d = r() * h * 0.25; card([Math.cos(a) * d, h * r.range(0.75, 0.98), Math.sin(a) * d], 1.3); }
    bark.wind({ from: 0, to: h, strength: 0.3 }).uvScale(1, 0.5);
    return { parts: [
      { mesh: bark, material: { name: 'meadow bark', texture: tex('bark'), scale: 1, wind: 1 } },
      { mesh: leaves, material: { name: 'meadow leaves', texture: tex('leaves', { color: '#3f6324', light: '#7f9a3a' }), alphaTest: 0.5, doubleSided: true, wind: 1,
        translucency: 0.85, translucencyColor: '#f2f08a', specular: 0.35, roughness: 0.75 } }],
      collider: { type: 'cylinder', radius: 0.3, height: h } };
  }, { seed: 7, height: 8 });
  scene.add(tree, { position: [C[0] - 2, groundH(-2, -6) - 0.1, C[2] - 6], name: 'meadow tree' });

  // impostors: a row of the same tree from 15 to 220 m on a strip of ground; beyond 45 m each copy is its impostor
  const strip = await scene.build((p, k) => ({ mesh: k.plane(60, 240, { segX: 6, segZ: 24 }), material: { name: 'impostor strip', texture: tex('grass'), scale: 3 } }));
  scene.add(strip, { position: [C[0] - 30, 0, C[2] - 150], collider: false, name: 'impostor strip' });
  const r = kit.noise.rng(11), row = [];
  for (let i = 0; i < 26; i++) { const z = 15 + i * 8; row.push({ position: [C[0] - 30 + r.range(-12, 12), 0, C[2] - 30 - z], rotation: [0, r() * 360, 0], scale: r.range(0.85, 1.15) }); }
  scene.instances(tree, row, { name: 'impostor row' });
  if (url.get('impostors') !== '0') scene.impostor(tree, { distance: 45, fade: 0.25, frames: 10, size: 1280 });
  return { tree, ballId };
}
