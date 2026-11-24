// Sandbox modeling check: a wall piece made with booleans on triangle meshes (kit.csg): a door and an arched window cut
// through a box, the top edges chamfered, the reveals the cutters left as their own part (stone), every part given uvs by
// kit.unwrap ('tile': meters, courses upright). Params: width, height, thickness, door, window.
const TEX = '/games/sandbox/textures/surfaces.js';

export async function build({ width = 4, height = 2.8, thickness = 0.3, door = [-0.9, 1.0, 2.1], window = [1.15, 0.8, 1.5] } = {}, kit) {
  const t = thickness, deep = t + 0.4;
  const wall = kit.box(width, height, t, { base: true });
  const doorCut = kit.box(door[1], door[2] + 0.05, deep, { base: true }).translate(door[0], -0.05, 0);
  const [wx, ww, wy] = window, r = ww / 2;
  const winBox = kit.box(ww, 0.7, deep, { base: true }).translate(wx, wy - 0.35, 0);
  const winArc = kit.cylinder(r, deep, { segments: 32, center: true }).rotate(90, 0, 0).translate(wx, wy + 0.35, 0);
  const chamfer = (z) => kit.box(width + 0.2, 0.12, 0.12).rotate(45, 0, 0).translate(0, height, z);
  const { a: body, b: reveals } = await kit.csg.subtract(wall, doorCut, winBox, winArc, chamfer(t / 2), chamfer(-t / 2), { split: true });
  return {
    parts: [
      { mesh: await kit.unwrap(body, { layout: 'tile' }), material: { name: 'arch wall plaster', texture: kit.tex('plaster', {}, { module: TEX }), scale: 2 } },
      { mesh: await kit.unwrap(reveals, { layout: 'tile' }), material: { name: 'arch wall stone', texture: kit.tex('rock', { lichenAmount: 0.05 }, { module: TEX }), scale: 1.2 } },
    ],
    collider: [
      { type: 'box', size: [width / 2 + door[0] - door[1] / 2, height, t], center: [-width / 4 + (door[0] - door[1] / 2) / 2, 0, 0] },
      { type: 'box', size: [width / 2 - door[0] - door[1] / 2, height, t], center: [width / 4 + (door[0] + door[1] / 2) / 2, 0, 0] },
    ],
  };
}
