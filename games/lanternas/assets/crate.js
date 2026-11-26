const TEX = '/games/lanternas/textures/island.js';

export function build({ seed = 1, size = 0.7, broken = false } = {}, kit) {
  const r = kit.noise.rng(seed);
  const tex = (name, params) => kit.tex(name, params, { module: TEX, seed });
  const s = size, h = size * 0.8, t = 0.05;
  const panels = kit.box(s - 0.04, h - 0.04, s - 0.04, { radius: 0.01, base: true }).translate(0, 0.02, 0);
  const frame = new kit.Mesh();
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) frame.merge(kit.box(t * 1.4, h, t * 1.4, { radius: 0.01, base: true }).translate(x * (s / 2 - t * 0.6), 0, z * (s / 2 - t * 0.6)));
  for (const y of [0, h - t]) {
    frame.merge(kit.box(s, t, t, { radius: 0.008, base: true }).translate(0, y, s / 2 - t / 2));
    frame.merge(kit.box(s, t, t, { radius: 0.008, base: true }).translate(0, y, -s / 2 + t / 2));
    frame.merge(kit.box(t, t, s - t * 2.2, { radius: 0.008, base: true }).translate(s / 2 - t / 2, y, 0));
    frame.merge(kit.box(t, t, s - t * 2.2, { radius: 0.008, base: true }).translate(-s / 2 + t / 2, y, 0));
  }
  const tilt = [r.range(-3, 3), r.range(0, 360), broken ? r.range(8, 14) : r.range(-2, 2)];
  const lift = broken ? 0.03 : 0;
  return {
    parts: [
      { name: 'panels', mesh: panels.rotate(...tilt).translate(0, -lift, 0), material: { name: 'crate boards', texture: tex('boards', { color: '#a7845a', grey: '#a59a88', weather: 0.55, count: 5, gap: 0.012 }), scale: s } },
      { name: 'frame', mesh: frame.rotate(...tilt).translate(0, -lift, 0), material: { name: 'crate frame', texture: tex('boards', { color: '#7e5e3e', weather: 0.5, count: 1, gap: 0 }), scale: 0.5 } },
    ],
    collider: { type: 'box', size: [s, h, s], yaw: tilt[1] },
    compress: true,
  };
}
