export function build({ normals = true } = {}, kit) {
  const { outline } = kit, o = { normals };
  const levels = Array.from({ length: 23 }, (_, i) => (i + 1) * 0.025);
  const bar = () => kit.extrude(outline.roundedRect(0.06, 0.03, 0.006), 0.6, { bevel: 0.004, levels }).rotate(-90, 0, 0);
  const parts = [
    bar().translate(-0.3, 0, 0).deform(([x, y, z]) => { const s = 1 - 0.45 * y / 0.6; return [-0.3 + (x + 0.3) * s, y, z * s]; }, o),
    bar().deform(([x, y, z]) => { const a = y * 2.2, c = Math.cos(a), s = Math.sin(a); return [x * c - z * s, y, x * s + z * c]; }, o),
    bar().translate(0.3, 0, 0).deform(([x, y, z]) => { const r = 1 / 1.4, a = y * 1.4; return [0.3 + r - (r - (x - 0.3)) * Math.cos(a), (r - (x - 0.3)) * Math.sin(a), z]; }, o),
  ];
  return { parts: [{ mesh: kit.Mesh.merge(...parts), material: { name: 'deformed bars', color: '#b9b2a6', roughness: 0.35 } }] };
}
