const GEAR = '/games/lanternas/textures/gear.js';
const ISLAND = '/games/lanternas/textures/island.js';

export const length = 26;
export const funnelTop = [0, 7.6, -0.6];

const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function halfBreadth(t) {
  if (t > 0.55) return 1 - ((t - 0.55) / 0.45) ** 1.7;
  if (t < -0.75) return 0.78 + 0.22 * Math.sqrt(Math.max(0, 1 - ((t + 0.75) / 0.25) ** 2));
  return 1;
}

function hullMesh(kit) {
  const half = length / 2, beam = 3.1, depth = 3.4, keel = -1.3;
  const n = 28, pts = [];
  for (let i = 0; i <= n; i++) { const t = -1 + (2 * i) / n; pts.push([beam * Math.max(0.02, halfBreadth(t)), -t * half]); }
  for (let i = n - 1; i >= 1; i--) { const t = -1 + (2 * i) / n; pts.push([-beam * Math.max(0.02, halfBreadth(t)), -t * half]); }
  const levels = [0.2, 0.5, 0.9, 1.4, 1.9, 2.4, 2.9, 3.2];
  const sheer = (z) => (z > 0 ? 1.1 * (z / half) ** 2 : 0.5 * (z / half) ** 2);
  return kit.extrude(pts, depth, { levels, bevel: 0.08 }).rotate(-90, 0, 0).translate(0, keel, 0)
    .deform(([x, y, z]) => {
      const h = (y - keel) / depth;
      const narrow = 0.35 + 0.65 * sstep(0, 0.75, h);
      const bowCut = z > half * 0.6 ? 1 - 0.5 * (1 - h) * sstep(half * 0.6, half, z) : 1;
      return [x * narrow * bowCut, y + h * sheer(z), z];
    })
    .colorize(([x, y, z]) => {
      const s = sheer(z) * Math.max(0, (y - keel) / (depth + sheer(z)));
      const yy = y - s;
      if (yy < 0.25) return [0.62, 0.24, 0.18];
      if (yy > 1.85) return [0.92, 0.9, 0.85];
      return [0.16, 0.17, 0.18];
    });
}

function sail(kit, w, h, belly, taper = 0) {
  const s = kit.plane(w, h, { segX: 8, segZ: 8 }).rotate(90, 0, 0)
    .deform(([x, y, z]) => {
      const u = x / (w / 2), v = y / (h / 2);
      return [x * (1 - taper * (v * 0.5 + 0.5)), y, z + belly * (1 - u * u) * (1 - v * v * 0.6)];
    });
  return s;
}

export function build({ seed = 1 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const hull = hullMesh(kit);
  const deckY = 2.1;

  const house = new kit.Mesh();
  house.merge(kit.box(4.2, 1.9, 6.5, { base: true, radius: 0.12 }).translate(0, deckY, -3.2));
  house.merge(kit.box(3.0, 1.7, 2.6, { base: true, radius: 0.1 }).translate(0, deckY + 1.9, -4.6));
  house.merge(kit.box(3.3, 0.14, 3.0, { base: true, radius: 0.05 }).translate(0, deckY + 3.6, -4.6));
  house.merge(kit.box(1.6, 0.9, 1.6, { base: true, radius: 0.1 }).translate(0, deckY, 6.5));
  for (const x of [-1, 1]) house.merge(kit.cylinder(0.12, 1.2, { segments: 6 }).translate(x * 1.3, deckY, 2.2));

  const iron = new kit.Mesh();
  const funnel = kit.cylinder(0.62, 3.9, { segments: 14, radiusTop: 0.58 }).rotate(-7, 0, 0).translate(0, deckY + 1.5, -0.4);
  const masts = [[6.2, 13.5], [-8.6, 11.2]];
  for (const [z, h] of masts) {
    iron.merge(kit.cylinder(0.17, h, { segments: 8, radiusTop: 0.09 }).translate(0, deckY, z));
    iron.merge(kit.sphere(0.16, { widthSegments: 8, heightSegments: 5 }).translate(0, deckY + h, z));
  }
  const fore = masts[0], main = masts[1];
  const yards = [[deckY + 5.0, 6.4], [deckY + 8.2, 5.2], [deckY + 10.9, 3.8]];
  const brace = (m) => m.rotate(0, 32, 0).translate(0, 0, fore[0]);
  for (const [y, w] of yards) iron.merge(brace(kit.cylinder(0.07, w, { segments: 6 }).rotate(0, 0, 90).translate(w / 2, y, 0.25)));
  iron.merge(kit.cylinder(0.09, 7.5, { segments: 6, radiusTop: 0.05 }).rotate(80, 0, 0).translate(0, deckY + 1.4, length / 2 - 0.6));
  iron.merge(kit.cylinder(0.08, 5.6, { segments: 6 }).rotate(-88, 0, 0).translate(0, deckY + 1.6, main[0]));
  const stay = (a, b) => kit.sweep([a, b], { radius: 0.025, segments: 4 });
  const bowTip = [0, deckY + 2.7, length / 2 + 6.5];
  iron.merge(stay([0, deckY + fore[1], fore[0]], bowTip));
  iron.merge(stay([0, deckY + fore[1] - 0.4, fore[0]], [0, deckY + main[1] - 0.3, main[0]]));
  iron.merge(stay([0, deckY + main[1], main[0]], [0, deckY + 1.6, -length / 2 + 0.4]));
  for (const [z, h] of masts) for (const x of [-1, 1]) iron.merge(stay([0, deckY + h * 0.75, z], [x * 2.9, deckY + 0.6, z - 1.2]));
  const rail = Array.from({ length: 25 }, (_, i) => (-0.95 + (1.9 * i) / 24) * length / 2);
  for (const x of [-1, 1]) {
    const path = rail.map((z) => [x * 3.1 * Math.max(0.05, halfBreadth(z / (length / 2))) * 0.98, deckY + 0.95 + (z > 0 ? 1.1 * (z / (length / 2)) ** 2 : 0.5 * (z / (length / 2)) ** 2), z]);
    iron.merge(kit.sweep(path, { radius: 0.04, segments: 4 }));
  }

  const sails = new kit.Mesh();
  const sq = [[deckY + 3.4, 6.0, 3.0], [deckY + 6.6, 5.0, 3.0], [deckY + 9.6, 3.8, 2.5]];
  for (const [y, w, h] of sq) sails.merge(brace(sail(kit, w, h, 0.55, 0.08).translate(0, y, 0.45)));
  const jib = kit.extrude([[0, 0], [5.8, 0.3], [0.2, 7.2]], 0.03).rotate(0, -90, 0).translate(0, deckY + 1.9, fore[0] + 1.2)
    .deform(([x, y, z]) => [x + 0.35 * Math.sin(((z - fore[0]) / 6) * Math.PI) * Math.sin(((y - deckY) / 9) * Math.PI), y, z]);
  sails.merge(jib);
  const gaff = kit.extrude([[0, 0], [-5.2, 0], [-4.4, 5.6], [0, 7.6]], 0.03).rotate(0, -90, 0).translate(0, deckY + 1.6, main[0] - 0.25)
    .deform(([x, y, z]) => [x + 0.5 * Math.sin(((main[0] - z) / 5.2) * Math.PI) * Math.sin(((y - deckY - 1.6) / 7.6) * Math.PI), y, z]);
  sails.merge(gaff);

  const lights = new kit.Mesh();
  for (const x of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const z = -8 + i * 2.4 + r.range(-0.2, 0.2);
      if (r() < 0.25) continue;
      const hb = 3.1 * halfBreadth(z / (length / 2));
      lights.merge(kit.cylinder(0.17, 0.08, { segments: 8 }).rotate(0, 0, 90).translate(x * (hb + 0.02), 1.15, z));
    }
    for (const z of [-5.6, -3.6, -1.6]) lights.merge(kit.box(0.06, 0.55, 0.8, { base: true }).translate(x * 2.11, deckY + 0.8, z));
    lights.merge(kit.box(0.06, 0.6, 1.8, { base: true }).translate(x * 1.51, deckY + 2.65, -4.6));
  }
  lights.merge(kit.sphere(0.2, { widthSegments: 8, heightSegments: 6 }).translate(0, deckY + fore[1] - 1.0, fore[0] + 0.25));
  lights.merge(kit.box(1.9, 0.6, 0.06, { base: true }).translate(0, deckY + 2.65, -3.28));

  const funnelBand = kit.cylinder(0.64, 0.7, { segments: 14, caps: false }).rotate(-7, 0, 0).translate(0, deckY + 4.7, -0.78);

  const tex = (name, params) => kit.tex(name, params, { module: ISLAND, seed });
  const gear = (name, params) => kit.tex(name, params, { module: GEAR, seed });
  return {
    parts: [
      { name: 'hull', mesh: hull, material: { name: 'ship hull paint', texture: tex('paintedBoards', { paint: '#e6e0d4', under: '#8a7a66', peel: 0.15, count: 6 }), scale: 2 } },
      { name: 'deckhouse', mesh: house, material: { name: 'ship deckhouse', texture: tex('paintedBoards', { paint: '#ddd3c0', under: '#7a5a3c', peel: 0.2, count: 8 }), scale: 1.5 } },
      { name: 'funnel', mesh: funnel, material: { name: 'ship funnel', texture: tex('ironwork', { color: '#b88a4a', rust: '#6a3a22', rustAmount: 0.25 }), scale: 1.5 } },
      { name: 'funnel top', mesh: funnelBand, material: { name: 'ship funnel soot', texture: tex('ironwork', { color: '#1b1a19', rustAmount: 0.1 }), scale: 1.5 } },
      { name: 'spars and rigging', mesh: iron, material: { name: 'ship spars', texture: tex('ironwork', { color: '#3a2c22', rustAmount: 0.15 }), scale: 1 } },
      { name: 'sails', mesh: sails, material: { name: 'ship sails', texture: gear('sailcloth'), scale: 3, doubleSided: true, translucency: 0.35, translucencyColor: '#ffe6b8' } },
      { name: 'lit windows', mesh: lights, material: { name: 'ship lights', texture: kit.tex('glass', { sootAmount: 0.1 }, { module: ISLAND, seed }), emissive: '#ffc070', emissiveStrength: 6, castShadow: false } },
    ].map((p) => ({ ...p, material: { ...p.material, textureSize: 256 } })),
  };
}
