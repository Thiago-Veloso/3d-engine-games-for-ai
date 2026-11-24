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
