const TEX = '/games/sandbox/textures/solid.js';

export async function build({ size = 1024 } = {}, kit) {
  const block = kit.box(0.24, 0.12, 0.16, { radius: 0.012, segments: 3, base: true });
  const post = kit.cylinder(0.05, 0.22, { segments: 32 }).translate(0.22, 0, 0);
  const mesh = await kit.unwrap(kit.Mesh.merge(block, post), { layout: 'atlas', target: 'uv2', resolution: size });
  return { parts: [{ name: 'solid wood', mesh, material: { name: 'solid oak on uv2', mapping: 'uv2', scale: 1, textureSize: size,
    texture: kit.tex('solidWood', {}, { module: TEX, solid: 'uv2' }) } }] };
}
