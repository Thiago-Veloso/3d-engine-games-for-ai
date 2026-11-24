// Renders sound recipes off the main thread (long ambient loops can take ~100 ms each). The recipe lives in an ES module
// the worker imports by URL: a recipe defined with { module, export } (scene.audio.define).
import { renderRecipe } from './synth.js';

onmessage = async ({ data: { id, module, exportName, params } }) => {
  try {
    const mod = await import(module), recipe = mod[exportName || 'default'];
    if (!recipe) throw new Error(`sound recipe "${exportName}" not found in ${module}`);
    const s = renderRecipe(recipe, params);
    postMessage({ id, sample: s }, s.channels.map((c) => c.buffer));
  } catch (err) {
    postMessage({ id, error: String(err) });
  }
};
