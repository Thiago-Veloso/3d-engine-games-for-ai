import { lin, mix, cutBlock, meshStone, paintStone, scatterOnSurface, STONE_MATERIAL } from '../shapes/stone.js';

const COPPER = lin('#e08a3c');
const COPPER_DARK = lin('#9a4c20');

const FRESH = lin('#b8b4a8');
const CRACK_TONE = '#2e342d';

export function oreChunks({ seed = 1, size = 1.15 } = {}, kit) {
  const inside = kit.sdf.compile(rockShape(kit, kit.noise.rng(seed), size)).dist;
  const r = kit.noise.rng(seed * 31 + 5);
  const k = Math.round(r.range(6, 10.4));
  const gap = size * 0.2;
  const sites = [];
  for (let tries = 0; tries < 4000 && sites.length < k; tries++) {
    const p = [r.range(-0.7, 0.7) * size, r.range(0, 1.05) * size, r.range(-0.7, 0.7) * size];
    if (inside(p[0], p[1], p[2]) > -size * 0.07) continue;
    if (sites.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < gap)) continue;
    sites.push(p);
  }
  return sites;
}

const CRACK_STAGE = [1, 2, 3, 3];

function crackCutters(kit, seed, size, stage) {
  const r = kit.noise.rng(seed * 7 + 1);
  const out = [];
  CRACK_STAGE.forEach((from, c) => {
    const a = r.range(0, Math.PI * 2) + c * 1.7, el = r.range(0.1, 0.9);
    const dir = [Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)];
    const center = [dir[0] * size * 0.5, size * 0.45 + dir[1] * size * 0.45, dir[2] * size * 0.5];
    const t = [r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)];
    const n = [dir[1] * t[2] - dir[2] * t[1], dir[2] * t[0] - dir[0] * t[2], dir[0] * t[1] - dir[1] * t[0]];
    const l = Math.hypot(...n) || 1;
    const nn = n.map((x) => x / l);
    const o = nn[0] * center[0] + nn[1] * center[1] + nn[2] * center[2];
    if (stage < from) return;
    const w = size * (0.025 + 0.013 * (stage - from));
    const slab = kit.sdf.intersect(kit.sdf.plane(nn, o + w / 2), kit.sdf.plane(nn.map((x) => -x), -(o - w / 2)));
    out.push(slab.intersect(kit.sdf.sphere(size * r.range(0.28, 0.4)).move(...center)).color(CRACK_TONE));
  });
  return out;
}

function rockShape(kit, r, size) {
  const n = r.range(0, 1) < 0.5 ? 2 : 3;
  const pieces = [];
  for (let i = 0; i < n; i++) {
    const s = i === 0 ? size : size * r.range(0.55, 0.75);
    const w = s * r.range(0.85, 1.1), h = s * r.range(0.85, 1.05), d = s * r.range(0.8, 1.0);
    const a = (i / n) * Math.PI * 2 + r.range(-0.5, 0.5), reach = i === 0 ? 0 : size * r.range(0.38, 0.5);
    pieces.push(cutBlock(kit, r, { w, h, d, cuts: 9, depth: [0.66, 0.8], up: [-0.3, 1.1], chamfer: s * 0.05 })
      .rotate(r.range(-12, 12), r.range(0, 360), r.range(-12, 12))
      .move(Math.cos(a) * reach, h / 2 - h * 0.1, Math.sin(a) * reach));
  }
  return kit.sdf.union(...pieces).intersect(kit.sdf.plane([0, -1, 0], 0.15));
}

function cellPlanes(sites, i) {
  const out = [];
  sites.forEach((q, j) => {
    if (j === i) return;
    const p = sites[i], d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], l = Math.hypot(...d);
    const n = d.map((x) => x / l), m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
    out.push({ n, o: n[0] * m[0] + n[1] * m[1] + n[2] * m[2] });
  });
  return out;
}

function crystalsOn(kit, mesh, r, size, count, accept) {
  const spots = scatterOnSurface(kit, mesh, Math.floor(r.range(1, 1e6)), count, accept);
  return spots.map((s) => {
    const k = size * r.range(0.055, 0.08);
    const c = mix(COPPER_DARK, COPPER, r.range(0.45, 1));
    const nn = s.n, sink = k * 0.6;
    return kit.icosphere(1, 0).scale(k * r.range(0.8, 1.2), k * r.range(1.2, 1.7), k * r.range(0.8, 1.1))
      .rotate(r.range(-20, 20), r.range(0, 360), r.range(-20, 20))
      .transform({ rotation: alignY(nn) })
      .translate(s.p[0] - nn[0] * sink, s.p[1] - nn[1] * sink, s.p[2] - nn[2] * sink)
      .computeNormals({ flat: true })
      .colorize(() => [c[0], c[1], c[2], 0]);
  });
}

const COPPER_MATERIAL = { name: 'copper ore', color: '#ffffff', roughness: 0.4, metallic: 0.7 };

export async function build({ seed = 1, size = 1.15, ore = 'none', chunk, crack = 0 } = {}, kit) {
  const r = kit.noise.rng(seed);
  const shape = rockShape(kit, r, size);
  const fine = size / 100;
  const whole = paintStone(kit, await meshStone(kit, shape, fine), seed, { tint: 0.5 });
  const crystals = ore === 'copper' ? crystalsOn(kit, whole, r, size, Math.round(r.range(7, 11)), (nn, A) => nn[1] > -0.2 && A[1] > 0.1) : [];
  if (chunk === undefined) {
    let mesh = whole;
    if (crack > 0) {
      const cracked = await kit.sdf.mesh(shape.color('#ffffff').subtract(...crackCutters(kit, seed, size, crack)), { voxel: fine, normals: false });
      cracked.computeNormals({ flat: true });
      const tone = cracked.c.slice();
      mesh = paintStone(kit, cracked, seed, { tint: 0.5 });
      const dark = lin(CRACK_TONE);
      mesh.colorize((p, nn, i) => (tone[i * 4] < 0.5 ? [dark[0], dark[1], dark[2], 0] : [mesh.c[i * 4], mesh.c[i * 4 + 1], mesh.c[i * 4 + 2], 0]));
    }
    const parts = [{ name: 'stone', mesh: mesh.named('stone'), material: STONE_MATERIAL }];
    if (crystals.length) parts.push({ name: 'copper', mesh: kit.Mesh.merge(...crystals).named('copper'), material: COPPER_MATERIAL });
    return { parts, collider: { type: 'hull', mesh: whole } };
  }
  const sites = oreChunks({ seed, size }, kit);
  const site = sites[chunk];
  const planes = cellPlanes(sites, chunk);
  const cell = shape.intersect(...planes.map((q) => kit.sdf.plane(q.n, q.o)));
  const voxel = size / 64;
  const onCut = (p, nn) => planes.some((q) => Math.abs(p[0] * q.n[0] + p[1] * q.n[1] + p[2] * q.n[2] - q.o) < voxel * 1.2 && nn[0] * q.n[0] + nn[1] * q.n[1] + nn[2] * q.n[2] > 0.9);
  const mesh = paintStone(kit, await meshStone(kit, cell, voxel), seed, { tint: 0.5 });
  mesh.colorize((p, nn, i) => {
    if (!onCut(p, nn)) return [mesh.c[i * 4], mesh.c[i * 4 + 1], mesh.c[i * 4 + 2], 0];
    const v = 0.92 + 0.08 * (kit.noise.noise3(p[0] * 6, p[1] * 6, p[2] * 6) * 0.5 + 0.5);
    return [FRESH[0] * v, FRESH[1] * v, FRESH[2] * v, 0];
  });
  const parts = [{ name: 'stone', mesh: mesh.named('stone'), material: STONE_MATERIAL }];
  if (ore === 'copper') {
    const cr = kit.noise.rng(seed * 13 + chunk);
    const list = crystalsOn(kit, mesh, cr, size, Math.round(cr.range(1, 3)), (nn, A, B, C) => nn[1] > -0.2 && !onCut(A, nn) && !onCut(B, nn) && !onCut(C, nn));
    if (list.length) parts.push({ name: 'copper', mesh: kit.Mesh.merge(...list).named('copper'), material: COPPER_MATERIAL });
  }
  for (const part of parts) part.mesh.translate(-site[0], -site[1], -site[2]);
  const hull = mesh.clone().scale(0.88).deform(([x, y, z]) => [x, Math.max(y, 0.03 - site[1]), z]);
  return { parts, collider: { type: 'hull', mesh: hull } };
}

function alignY(n) {
  const axis = [n[2], 0, -n[0]], l = Math.hypot(axis[0], axis[2]);
  if (l < 1e-6) return n[1] > 0 ? [0, 0, 0, 1] : [1, 0, 0, 0];
  const a = Math.acos(Math.max(-1, Math.min(1, n[1]))), s = Math.sin(a / 2);
  return [axis[0] / l * s, 0, axis[2] / l * s, Math.cos(a / 2)];
}
