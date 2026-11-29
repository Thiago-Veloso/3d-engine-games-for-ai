export const GEAR_PALETTE = {
  wood: '#9b6b40',
  woodDark: '#7a5233',
  steel: '#8d9196',
  edge: '#cfd2d4',
  iron: '#6c7075',
  leather: '#6a4029',
  leatherDark: '#4e2f1f',
  wrap: '#b88a55',
  brass: '#c9a35c',
};

const flat = (m, color) => m.computeNormals({ flat: true }).paintFaces(() => color);

function handle(kit, C, length, r, from = -0.09) {
  const shaft = flat(kit.cylinder(r, length, { segments: 7 }).translate(0, from, 0), C.wood);
  const knob = flat(kit.cylinder(r * 1.35, 0.03, { segments: 7 }).translate(0, from - 0.012, 0), C.woodDark);
  const wrap = flat(kit.cylinder(r * 1.12, 0.1, { segments: 7 }).translate(0, -0.05, 0), C.wrap);
  return [shaft, knob, wrap];
}

export const GEAR_SIZE = { axe: { top: 0.36, handle: 0.5, radius: 0.02 }, pickaxe: { top: 0.4, handle: 0.55, radius: 0.022 }, sword: { blade: 0.3 } };

function axe(kit, C) {
  const { top, handle: len, radius } = GEAR_SIZE.axe;
  const cheek = kit.extrude([[0, -0.056], [0.04, -0.05], [0.13, -0.095], [0.148, 0], [0.13, 0.085], [0.04, 0.046], [0, 0.05]], 0.042);
  const head = flat(cheek.rotate(0, -90, 0).translate(0.021, top, 0), C.steel);
  const edge = flat(kit.box(0.044, 0.168, 0.018).translate(0, top - 0.005, 0.14), C.edge);
  const poll = flat(kit.box(0.048, 0.064, 0.046, { radius: 0.008 }).translate(0, top, -0.034), C.iron);
  return [...handle(kit, C, len, radius), head, edge, poll];
}

function pickaxe(kit, C) {
  const { top, handle: len, radius } = GEAR_SIZE.pickaxe;
  const eye = flat(kit.box(0.06, 0.07, 0.06, { radius: 0.01 }).translate(0, top, 0), C.iron);
  const spike = (dir) => flat(kit.cylinder(0.027, 0.24, { radiusTop: 0.005, segments: 6 }).rotate(dir * 82, 0, 0).translate(0, top - 0.005, dir * 0.022), C.steel);
  return [...handle(kit, C, len, radius), eye, spike(1), spike(-1)];
}

function sword(kit, C) {
  const b = GEAR_SIZE.sword.blade;
  const blade = flat(kit.extrude([[-0.022, 0], [0.022, 0], [0.02, b - 0.05], [0, b], [-0.02, b - 0.05]], 0.009).translate(0, 0.07, -0.0045), C.edge);
  const guard = flat(kit.box(0.13, 0.022, 0.03, { radius: 0.006 }).translate(0, 0.07, 0), C.brass);
  const grip = flat(kit.cylinder(0.016, 0.11, { segments: 7 }).translate(0, -0.045, 0), C.leatherDark);
  const pommel = flat(kit.box(0.035, 0.03, 0.035, { radius: 0.01 }).translate(0, -0.06, 0), C.brass);
  return [blade, guard, grip, pommel];
}

function scabbard(kit, C) {
  const b = GEAR_SIZE.sword.blade;
  const sheath = flat(kit.extrude([[-0.033, 0], [0.033, 0], [0.029, b - 0.03], [0, b + 0.02], [-0.029, b - 0.03]], 0.026).translate(0, 0.07, -0.013), C.leather);
  const throat = flat(kit.box(0.078, 0.032, 0.036, { radius: 0.007 }).translate(0, 0.085, 0), C.brass);
  const tip = flat(kit.box(0.05, 0.044, 0.032, { radius: 0.009 }).translate(0, b + 0.065, 0), C.brass);
  return [sheath, throat, tip];
}

export const GEAR = { axe, pickaxe, sword, scabbard };

export function build({ kind = 'axe' } = {}, kit) {
  const C = GEAR_PALETTE;
  const list = kind === 'sheathed' ? [...scabbard(kit, C), ...sword(kit, C).slice(1)] : GEAR[kind](kit, C);
  return { parts: [{ name: kind, mesh: kit.Mesh.merge(...list).named(kind), material: { name: 'gear ' + kind, color: '#ffffff', roughness: kind === 'sword' ? 0.4 : 0.7, metallic: 0 } }] };
}
