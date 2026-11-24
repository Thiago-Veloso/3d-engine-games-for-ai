// Texture reference helper: tex(kit, 'planks', params, seed) points kit.tex at this game's recipes (./surfaces.js).
export const TEX = '/games/lake2/textures/surfaces.js';
export const tex = (kit, name, params = {}, seed = 1) => kit.tex(name, params, { module: TEX, seed });
