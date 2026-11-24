// Wood helpers for builders: grain(kit, rng, mesh) gives a box-like piece uvs along its longest axis on one of the 4 planks
// of a 'planks' tile (plankCount 4) and its own tone, so every piece reads as one board; board(...) makes such a piece.
export function grain(kit, r, m, { tone = [0.84, 1.08] } = {}) {
  const b = m.bounds(), size = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
  const la = size.indexOf(Math.max(...size)), k = r.int(0, 3), vo = r.range(0, 10);
  for (let i = 0; i < m.vertexCount; i++) {
    const n = [0, 1, 2].map((a) => Math.abs(m.n[i * 3 + a])), na = n.indexOf(Math.max(...n));
    const ax = na !== la ? 3 - na - la : (la + 1) % 3, alt = na !== la ? la : (la + 2) % 3;
    const f = (m.p[i * 3 + ax] - b.min[ax]) / (size[ax] || 1);
    m.uv[i * 2] = (k + Math.min(0.96, Math.max(0.04, f))) / 4;
    m.uv[i * 2 + 1] = vo + m.p[i * 3 + alt] / 3.2;
  }
  const t = r.range(tone[0], tone[1]), g = t * r.range(0.97, 1.01), bl = t * r.range(0.94, 1);
  return m.colorize(() => [t, g, bl]);
}

/** A board w x h x d centered on (x, y, z) (y is its bottom when base is true), slightly bevelled when radius > 0. */
export function board(kit, r, w, h, d, x = 0, y = 0, z = 0, { radius = 0, base = true, rotate = null, tone } = {}) {
  const m = kit.box(w, h, d, { radius, segments: 1, base });
  if (rotate) m.rotate(...rotate);
  return grain(kit, r, m.translate(x, y, z), { tone });
}

/** Sets a mesh's uvs from a function of its position (meters in, uv out). */
export function uvFrom(m, fn) {
  for (let i = 0; i < m.vertexCount; i++) { const uv = fn([m.p[i * 3], m.p[i * 3 + 1], m.p[i * 3 + 2]], [m.n[i * 3], m.n[i * 3 + 1], m.n[i * 3 + 2]]); m.uv[i * 2] = uv[0]; m.uv[i * 2 + 1] = uv[1]; }
  return m;
}
