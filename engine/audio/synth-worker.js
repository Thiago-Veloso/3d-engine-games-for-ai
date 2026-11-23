// Renders built-in sound recipes off the main thread (long ambient loops take ~100 ms each).
import { RECIPES, renderRecipe } from './synth.js';

onmessage = ({ data: { id, name, params } }) => {
  try {
    const s = renderRecipe(RECIPES[name], params);
    postMessage({ id, sample: s }, s.channels.map((c) => c.buffer));
  } catch (err) {
    postMessage({ id, error: String(err) });
  }
};
