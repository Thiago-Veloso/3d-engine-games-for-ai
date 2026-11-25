import { bakeTile } from './bake.js';

const cache = new Map(), LIMIT = 32;

self.onmessage = ({ data }) => {
  const { id, op, input, cfg } = data;
  try {
    if (op !== 'bake') throw new Error('nav worker: unknown op ' + op);
    let cached = null;
    if (input.reuse) {
      const e = cache.get(input.key);
      if (!e || e.version !== input.version) { self.postMessage({ id, miss: true }); return; }
      cached = e.cf;
    }
    const tile = bakeTile(input, cfg, cached);
    if (input.keep) { cache.delete(input.key); cache.set(input.key, { version: input.version, cf: tile.compact }); while (cache.size > LIMIT) cache.delete(cache.keys().next().value); }
    else cache.delete(input.key);
    delete tile.compact;
    const transfer = [tile.verts.buffer, tile.polys.buffer, tile.neis.buffer, tile.areas.buffer, tile.detail.offsets.buffer, tile.detail.samples.buffer];
    self.postMessage({ id, tile }, transfer);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.stack || err) });
  }
};
