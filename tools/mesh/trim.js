export function trimSheet({ strips, resolution = 1024, meters = 1, gutter = 4 } = {}) {
  if (!Array.isArray(strips) || !strips.length) throw new Error('trimSheet needs strips: [{ name, size }]');
  const g = gutter / resolution, total = strips.reduce((s, x) => s + (x.size ?? 1), 0), free = 1 - g * strips.length;
  let v = 0;
  const out = strips.map((x) => {
    const h = free * (x.size ?? 1) / total, s = { name: x.name, v0: v + g / 2, v1: v + g / 2 + h, area: [v, v + h + g], meters: h * meters, mode: x.mode, flip: !!x.flip };
    v += h + g;
    return s;
  });
  return { strips: out, resolution, meters, gutter };
}

export function trimWGSL(sheet) {
  const id = (n) => 'TRIM_' + String(n).toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  return sheet.strips.map((s) => `const ${id(s.name)} = vec4f(${s.v0}, ${s.v1}, ${s.area[0]}, ${s.area[1]});`).join('\n');
}

export function trimCharts(data) {
  const S = data.stride || 12, V = data.vertices, I = data.indices, nt = I.length / 3, nv = V.length / S;
  const parent = new Int32Array(nv).map((_, i) => i), find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let t = 0; t < nt; t++) { const a = find(I[t * 3]); parent[find(I[t * 3 + 1])] = a; parent[find(I[t * 3 + 2])] = a; }
  const map = new Map(), charts = [];
  for (let t = 0; t < nt; t++) { const r = find(I[t * 3]); let c = map.get(r); if (c === undefined) { c = charts.length; map.set(r, c); charts.push({ tris: [] }); } charts[c].tris.push(t); }
  return charts;
}

export function trimMap(data, sheet, { strip, mode = 'fit', target = 'uv', seed = 1, offset = true } = {}) {
  const S = data.stride || 12, V = Float32Array.from(data.vertices), I = data.indices, attrs = data.attributes || [];
  const uvOff = target === 'uv2' ? 12 + (attrs.includes('tangent') ? 4 : 0) : 6, src = 6;
  if (target === 'uv2' && !attrs.includes('uv2')) throw new Error('trim map to uv2 needs a mesh with uv2 (unwrap with target uv2 first)');
  const charts = trimCharts(data), byName = new Map(sheet.strips.map((s) => [s.name, s])), count = {};
  let h = (seed * 2654435761) >>> 0;
  const rand = () => { h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); h ^= h >>> 15; return (h >>> 0) / 4294967296; };
  charts.forEach((ch, index) => {
    const verts = [...new Set(ch.tris.flatMap((t) => [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]]))];
    const pts = verts.map((v) => [V[v * S + src], V[v * S + src + 1]]);
    const hull = hullOf(pts);
    let best = { area: Infinity, a: 0 };
    for (let i = 0; i < hull.length; i++) {
      const [x0, y0] = hull[i], [x1, y1] = hull[(i + 1) % hull.length], a = Math.atan2(y1 - y0, x1 - x0), c = Math.cos(-a), s = Math.sin(-a);
      let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity;
      for (const [x, y] of hull) { const u = x * c - y * s, w = x * s + y * c; mnx = Math.min(mnx, u); mxx = Math.max(mxx, u); mny = Math.min(mny, w); mxy = Math.max(mxy, w); }
      const ar = (mxx - mnx) * (mxy - mny); if (ar < best.area - 1e-12) best = { area: ar, a, w: mxx - mnx, h: mxy - mny };
    }
    let ang = -best.a; if (best.h > best.w) ang += Math.PI / 2;
    const c = Math.cos(ang), s = Math.sin(ang), rot = pts.map(([x, y]) => [x * c - y * s, x * s + y * c]);
    const umin = Math.min(...rot.map((p) => p[0])), umax = Math.max(...rot.map((p) => p[0])), vmin = Math.min(...rot.map((p) => p[1])), vmax = Math.max(...rot.map((p) => p[1]));
    const width = vmax - vmin || 1e-9, length = umax - umin;
    const n = [0, 0, 0], ctr = [0, 0, 0]; let area = 0;
    for (const t of ch.tris) {
      const P = [0, 1, 2].map((k) => [V[I[t * 3 + k] * S], V[I[t * 3 + k] * S + 1], V[I[t * 3 + k] * S + 2]]);
      const e1 = P[1].map((x, k) => x - P[0][k]), e2 = P[2].map((x, k) => x - P[0][k]), f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      for (let k = 0; k < 3; k++) { n[k] += f[k] / 2; ctr[k] += (P[0][k] + P[1][k] + P[2][k]) / 3 * Math.hypot(...f) / 2; }
      area += Math.hypot(...f) / 2;
    }
    const nl = Math.hypot(...n) || 1, info = { index, width, length, area, normal: n.map((x) => x / nl), center: ctr.map((x) => x / (area || 1)), part: data.groups ? data.groups.names[data.groups.ids[ch.tris[0]]] : undefined };
    let pick = typeof strip === 'function' ? strip(info) : strip;
    if (!pick || !byName.has(pick)) {
      const fits = sheet.strips.filter((x) => x.meters >= width * 0.9).sort((a, b) => a.meters - b.meters);
      pick = (fits[0] || sheet.strips.slice().sort((a, b) => b.meters - a.meters)[0]).name;
    }
    const st = byName.get(pick), m = st.mode || mode, k = m === 'scale' && width <= st.meters * 1.001 ? (st.v1 - st.v0) / st.meters : (st.v1 - st.v0) / width;
    const du = offset ? rand() : 0, vpad = m === 'scale' ? Math.max(0, ((st.v1 - st.v0) - width * k) * rand()) : 0;
    count[pick] = (count[pick] || 0) + 1;
    verts.forEach((v, i) => {
      const [u, w] = rot[i], vv = (w - vmin) * k;
      V[v * S + uvOff] = du + (u - umin) * k;
      V[v * S + uvOff + 1] = st.flip ? st.v1 - vv - vpad : st.v0 + vv + vpad;
    });
  });
  return { data: { ...data, vertices: V }, stats: { charts: charts.length, strips: count } };
}

function hullOf(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  up.pop(); lo.pop();
  const h = lo.concat(up); return h.length ? h : p.slice(0, 1);
}
