import { build as chair } from '../chair/textured.js';

export const ROOM = { x0: -2.4, x1: 1.3, z0: -1.6, z1: 2.8, h: 2.6, t: 0.2 };
export const WINDOW = { z0: -0.75, z1: 0.45, y0: 0.85, y1: 2.2 };
export const LAMP = { at: [0.62, 0, -0.5], bulb: 1.4, shade: [1.27, 1.55], r: [0.21, 0.16] };
export const LANTERN = { at: [-0.9, 1.55, -2.275], glow: [-0.9, 1.5, -2.16] };

const CONCRETE = { name: 'patio concrete', color: '#8f8a82', roughness: 0.92 };
const STUCCO = { name: 'garden wall stucco', color: '#c9bfae', roughness: 0.95 };
const PLASTER = { name: 'wall plaster', color: '#d6d0c4', roughness: 0.93 };
const CEILING = { name: 'ceiling paint', color: '#e4e1da', roughness: 0.95 };
const FLOOR = { name: 'painted floorboards', color: '#8b847a', roughness: 0.6 };
const FRAME = { name: 'window frame paint', color: '#e8e6e0', roughness: 0.45 };
const BRASS = { name: 'lamp brass', color: '#b8955a', roughness: 0.35, metallic: 1 };
const IRON = { name: 'lantern iron', color: '#3a3836', roughness: 0.55, metallic: 1 };
const LINEN = { name: 'lamp shade linen', color: '#efe4cf', roughness: 0.9, doubleSided: true, emissive: '#ffcf96' };

function patio(k, glow) {
  const [x, y, z] = LANTERN.at, [gx, gy, gz] = LANTERN.glow;
  return [
    { name: 'patio', mesh: k.box(30, 0.2, 30).translate(0, -0.1, 0), material: CONCRETE },
    { name: 'garden wall', mesh: k.box(9, 1.6, 0.25, { radius: 0.02 }).translate(-0.5, 0.8, -2.4), material: STUCCO },
    { name: 'lantern bracket', mesh: k.Mesh.merge(k.box(0.12, 0.2, 0.012).translate(x, y, z + 0.006), k.box(0.02, 0.02, 0.11).translate(x, y + 0.06, z + 0.06)), material: IRON },
    { name: 'lantern globe', mesh: k.sphere(0.06, { widthSegments: 20, heightSegments: 12 }).translate(gx, gy, gz), material: { name: 'lantern glass', color: '#f4efe6', roughness: 0.3, emissive: '#ffd9a8', emissiveStrength: glow, castShadow: false } },
  ];
}

function room(k) {
  const { x0, x1, z0, z1, h, t } = ROOM, W = WINDOW;
  const slab = (x, y, z, w, hh, d) => k.box(w, hh, d).translate(x, y, z);
  const span = (a, b) => [(a + b) / 2, b - a];
  const [cx, wx] = span(x0 - t, x1 + t), [cz, dz] = span(z0 - t, z1 + t);
  const walls = [
    slab(x0 - t / 2, h / 2, cz, t, h, dz),
    slab(cx, h / 2, z0 - t / 2, wx, h, t),
    slab(cx, h / 2, z1 + t / 2, wx, h, t),
    slab(x1 + t / 2, W.y0 / 2, cz, t, W.y0, dz),
    slab(x1 + t / 2, (W.y1 + h) / 2, cz, t, h - W.y1, dz),
    slab(x1 + t / 2, (W.y0 + W.y1) / 2, (z0 - t + W.z0) / 2, t, W.y1 - W.y0, W.z0 - (z0 - t)),
    slab(x1 + t / 2, (W.y0 + W.y1) / 2, (W.z1 + z1 + t) / 2, t, W.y1 - W.y0, z1 + t - W.z1),
  ];
  const f = 0.05, fx = x1 + 0.12, wz = W.z1 - W.z0, wy = W.y1 - W.y0, mz = (W.z0 + W.z1) / 2, my = W.y0 + wy * 0.7;
  const frame = [
    slab(fx, W.y0 + f / 2, mz, 0.07, f, wz), slab(fx, W.y1 - f / 2, mz, 0.07, f, wz),
    slab(fx, (W.y0 + W.y1) / 2, W.z0 + f / 2, 0.07, wy, f), slab(fx, (W.y0 + W.y1) / 2, W.z1 - f / 2, 0.07, wy, f),
    slab(fx, (W.y0 + W.y1) / 2, mz, 0.07, wy, 0.04), slab(fx, my, mz, 0.07, 0.04, wz),
    slab(x1 - 0.03, W.y0 - 0.015, mz, 0.1, 0.03, wz + 0.12),
  ];
  return [
    { name: 'floor', mesh: slab(cx, -0.1, cz, wx, 0.2, dz), material: FLOOR },
    { name: 'ceiling', mesh: slab(cx, h + 0.1, cz, wx, 0.2, dz), material: CEILING },
    { name: 'walls', mesh: k.Mesh.merge(...walls), material: PLASTER },
    { name: 'window frame', mesh: k.Mesh.merge(...frame), material: FRAME },
  ];
}

function lamp(k, glow) {
  const [x, , z] = LAMP.at, [s0, s1] = LAMP.shade, [rb, rt] = LAMP.r;
  const metal = k.Mesh.merge(
    k.cylinder(0.15, 0.025, { segments: 40 }).translate(x, 0, z),
    k.cylinder(0.011, s0 + 0.08, { segments: 16 }).translate(x, 0.02, z),
    k.cylinder(0.018, 0.06, { segments: 16 }).translate(x, LAMP.bulb - 0.08, z),
  );
  const bulb = k.sphere(0.03, { widthSegments: 16, heightSegments: 10 }).translate(x, LAMP.bulb, z);
  return [
    { name: 'lamp stand', mesh: metal, material: BRASS },
    { name: 'lamp shade', mesh: k.cylinder(rb, s1 - s0, { radiusTop: rt, caps: false, segments: 48 }).translate(x, s0, z), material: { ...LINEN, emissiveStrength: glow } },
    { name: 'lamp bulb', mesh: bulb, material: { name: 'bulb', color: '#ffffff', emissive: '#ffd6a0', emissiveStrength: glow * 40, castShadow: false } },
  ];
}

export async function build(params = {}, kit) {
  const set = params.set || 'patio', glow = params.glow ?? 0;
  const seat = await chair({}, kit);
  const parts = [...seat.parts, ...(set === 'patio' ? patio(kit, glow) : [...room(kit), ...lamp(kit, glow)])];
  return { parts, collider: seat.collider };
}
