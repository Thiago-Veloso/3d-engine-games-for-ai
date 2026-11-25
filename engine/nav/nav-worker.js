import { bakeTile } from './bake.js';

self.onmessage = ({ data }) => {
  const { id, op, input, cfg } = data;
  try {
    if (op !== 'bake') throw new Error('nav worker: unknown op ' + op);
    const tile = bakeTile(input, cfg);
    delete tile.compact;
    const transfer = [tile.verts.buffer, tile.polys.buffer, tile.neis.buffer, tile.areas.buffer, tile.detail.offsets.buffer, tile.detail.samples.buffer];
    self.postMessage({ id, tile }, transfer);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.stack || err) });
  }
};
