const TEX = '/games/sandbox/textures/surfaces.js';

export function build({ base = 512 } = {}, kit) {
  const tex = (n, p = {}) => kit.tex(n, p, { module: TEX });
  const detail = (size, extra = {}) => ({ texture: tex('grit', { grains: 45 }), scale: 0.12, albedo: 0.6, normal: 0.9, roughness: 0.5, distance: [1.5, 6], ...(size ? { size } : {}), ...extra });
  const tiles = [['no detail', null], ['detail in the base array', detail(0)], ['detail at 256', detail(256)], ['detail at 2048', detail(2048)], ['detail at 256, anti-tiling', detail(256, { antiTiling: true })], ['in the base array, anti-tiling', detail(0, { antiTiling: true })]];
  return { parts: tiles.map(([name, d], i) => ({ name, mesh: kit.box(0.3, 0.04, 0.3, { base: true }).translate((i - 2.5) * 0.32, 0, 0),
    material: { name: `${name}, base ${base}`, texture: tex('planks', { weathered: 0.5 }), scale: 1, textureSize: base, ...(d ? { detail: d } : {}) } })) };
}
