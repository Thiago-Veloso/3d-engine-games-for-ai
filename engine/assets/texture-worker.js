// Generates procedural texture sets off the main thread. Also rebuilds mip chains for sets loaded from the cache.
import { TexCanvas, mipChain } from '../../tools/texture/canvas.js';
import * as builtin from '../../tools/texture/recipes.js';

self.onmessage = async ({ data }) => {
  const { id } = data;
  try {
    let baked;
    if (data.type === 'mips') {
      const { size, albedo, normal, orm } = data;
      baked = { size, albedo: mipChain(albedo, size, 'srgb'), normal: mipChain(normal, size, 'normal'), orm: mipChain(orm, size, 'linear') };
    } else {
      const { recipe, module, params, size, seed } = data;
      const lib = module ? await import(module) : builtin;
      const fn = lib[recipe] || (module ? lib.default : null);
      if (typeof fn !== 'function') throw new Error(`texture recipe "${recipe}" not found${module ? ' in ' + module : ''}`);
      const t = new TexCanvas(size, seed ?? 1);
      fn(t, params || {});
      baked = t.bake();
    }
    const transfer = [...baked.albedo, ...baked.normal, ...baked.orm].map((a) => a.buffer);
    self.postMessage({ id, baked }, transfer);
  } catch (e) {
    self.postMessage({ id, error: String(e && e.stack || e) });
  }
};
