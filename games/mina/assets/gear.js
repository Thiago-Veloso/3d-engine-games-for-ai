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

function axe(kit, C) {
  const top = 0.5;
  const cheek = kit.extrude([[0, -0.05], [0.035, -0.045], [0.12, -0.085], [0.135, 0], [0.12, 0.075], [0.035, 0.04], [0, 0.045]], 0.034);
  const head = flat(cheek.rotate(0, -90, 0).translate(0.017, top, 0), C.steel);
  const edge = flat(kit.box(0.036, 0.15, 0.016).translate(0, top - 0.005, 0.128), C.edge);
  const poll = flat(kit.box(0.04, 0.055, 0.04, { radius: 0.006 }).translate(0, top, -0.03), C.iron);
  return [...handle(kit, C, 0.63, 0.017), head, edge, poll];
}

function pickaxe(kit, C) {
  const top = 0.56;
  const eye = flat(kit.box(0.05, 0.06, 0.05, { radius: 0.008 }).translate(0, top, 0), C.iron);
  const spike = (dir) => flat(kit.cylinder(0.022, 0.24, { radiusTop: 0.004, segments: 6 }).rotate(dir * 82, 0, 0).translate(0, top - 0.005, dir * 0.02), C.steel);
  return [...handle(kit, C, 0.7, 0.019), eye, spike(1), spike(-1)];
}

function sword(kit, C) {
  const blade = flat(kit.extrude([[-0.02, 0], [0.02, 0], [0.018, 0.36], [0, 0.41], [-0.018, 0.36]], 0.008).translate(0, 0.07, -0.004), C.edge);
  const guard = flat(kit.box(0.13, 0.022, 0.03, { radius: 0.006 }).translate(0, 0.07, 0), C.brass);
  const grip = flat(kit.cylinder(0.016, 0.11, { segments: 7 }).translate(0, -0.045, 0), C.leatherDark);
  const pommel = flat(kit.box(0.035, 0.03, 0.035, { radius: 0.01 }).translate(0, -0.06, 0), C.brass);
  return [blade, guard, grip, pommel];
}

function scabbard(kit, C) {
  const sheath = flat(kit.extrude([[-0.03, 0], [0.03, 0], [0.026, 0.38], [0, 0.43], [-0.026, 0.38]], 0.024).translate(0, 0.07, -0.012), C.leather);
  const throat = flat(kit.box(0.072, 0.03, 0.034, { radius: 0.006 }).translate(0, 0.085, 0), C.brass);
  const tip = flat(kit.box(0.045, 0.04, 0.03, { radius: 0.008 }).translate(0, 0.48, 0), C.brass);
  return [sheath, throat, tip];
}

export const GEAR = { axe, pickaxe, sword, scabbard };

export function build({ kind = 'axe' } = {}, kit) {
  const C = GEAR_PALETTE;
  const list = kind === 'sheathed' ? [...scabbard(kit, C), ...sword(kit, C).slice(1)] : GEAR[kind](kit, C);
  return { parts: [{ name: kind, mesh: kit.Mesh.merge(...list).named(kind), material: { name: 'gear ' + kind, color: '#ffffff', roughness: kind === 'sword' ? 0.4 : 0.7, metallic: 0 } }] };
}
