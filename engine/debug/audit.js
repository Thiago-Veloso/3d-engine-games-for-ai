import { MeshDistance } from '../../tools/mesh/meshdist.js';
import { inspect } from '../../tools/mesh/inspect.js';
import { matrixOf } from '../render/batching.js';
import { m4, linearColor } from '../core/math.js';

export const AUDIT_CHECKS = ['floating', 'sunk', 'interpenetration', 'parts', 'collider', 'size', 'headroom', 'material', 'shared', 'geometry'];

export const SIZE_RULES = [
  { words: ['door', 'doorway', 'gate'], measure: 'height', range: [1.1, 1.35], what: 'door height' },
  { words: ['door', 'doorway'], measure: 'width', range: [0.42, 0.9], what: 'door width' },
  { words: ['chair', 'stool', 'bench', 'seat', 'sofa', 'couch', 'armchair'], measure: 'surface', range: [0.22, 0.28], what: 'seat height' },
  { words: ['table', 'desk'], measure: 'surface', range: [0.38, 0.45], what: 'table top' },
  { words: ['counter', 'worktop', 'workbench'], measure: 'surface', range: [0.47, 0.58], what: 'counter top' },
  { words: ['bed', 'cot', 'bunk'], measure: 'surface', range: [0.2, 0.36], what: 'bed top' },
  { words: ['stair', 'stairs', 'step', 'steps', 'staircase'], measure: 'riser', range: [0.07, 0.115], what: 'step riser' },
  { words: ['stair', 'stairs', 'staircase'], measure: 'tread', range: [0.14, 0.2], what: 'step tread' },
  { words: ['handrail', 'railing', 'banister', 'balustrade'], measure: 'top', range: [0.47, 0.6], what: 'rail height' },
  { words: ['ceiling'], measure: 'bottom', range: [1.2, 2.2], what: 'ceiling height' },
];

const r3 = (v) => +v.toFixed(3);
const p3 = (p) => [r3(p[0]), r3(p[1]), r3(p[2])];
const SEV = { error: 0, warn: 1, info: 2 };

export async function audit(e, api, opts = {}) {
  const t0 = performance.now(), notes = [], offenders = [];
  const checks = new Set(opts.checks ? [].concat(opts.checks).flatMap((c) => String(c).split(',')).map((c) => c.trim()) : AUDIT_CHECKS);
  const H = opts.height || +(e.player.eye / 0.94).toFixed(2), bodyFrom = opts.height ? 'option height' : `player eye ${e.player.eye} m`;
  const tol = { floating: 0.01, sunk: 0.02, penetration: 0.005, parts: 0.002, collider: 0.05, excess: 0.1, ...(opts.tolerance || {}) };
  const ctx = scene(e, opts);
  ctx.H = H;
  if (ctx.missing) notes.push(`${ctx.missing} asset parts have no CPU geometry (the page was not opened with keepData=1): only their bounds were used`);
  const add = (o) => offenders.push(o);
  const run = async (name, fn) => { if (!checks.has(name)) return; const t = performance.now(); await fn(); ctx.ms[name] = Math.round(performance.now() - t); };

  await run('floating', () => support(e, ctx, tol, checks, add));
  if (!checks.has('floating') && checks.has('sunk')) await run('sunk', () => support(e, ctx, tol, checks, add));
  await run('interpenetration', () => penetration(ctx, tol, add));
  await run('parts', () => partsOverlap(ctx, tol, add));
  await run('collider', () => colliderFit(e, ctx, tol, add));
  await run('size', () => sizes(ctx, H, opts.rules || SIZE_RULES, add));
  await run('headroom', () => headroom(e, ctx, H, opts.spacing || 1, add));
  await run('material', () => materials(ctx, api, add, notes));
  await run('shared', () => shared(ctx, add));
  await run('geometry', () => geometry(ctx, add, notes));

  offenders.sort((a, b) => SEV[a.severity] - SEV[b.severity] || (b.score || 0) - (a.score || 0));
  const counts = {};
  for (const o of offenders) counts[o.check] = (counts[o.check] || 0) + 1;
  const max = opts.max ?? 200;
  if (offenders.length > max) notes.push(`${offenders.length - max} more offenders not listed (raise max)`);
  for (const o of offenders) delete o.score;
  return { bodyHeight: H, bodyFrom, objects: ctx.objects.length, checks: [...checks].filter((c) => AUDIT_CHECKS.includes(c)), counts,
    bySeverity: { error: offenders.filter((o) => o.severity === 'error').length, warn: offenders.filter((o) => o.severity === 'warn').length, info: offenders.filter((o) => o.severity === 'info').length },
    offenders: offenders.slice(0, max), notes, ms: { total: Math.round(performance.now() - t0), ...ctx.ms } };
}

export function scene(e, opts = {}) {
  const w = e.world, objects = [], geos = new Map(), ms = {};
  let missing = 0;
  const geo = (data) => {
    let g = geos.get(data);
    if (!g) {
      g = { data, S: data.stride || 12, _md: null, get md() { return this._md || (this._md = new MeshDistance(data)); } };
      geos.set(data, g);
    }
    return g;
  };
  const push = (id, copy, asset, t, extra = {}) => {
    const M = matrixOf(t), Minv = m4.invert(M), s = t.scale ?? 1, scale = typeof s === 'number' ? s : Math.min(...s);
    const parts = asset.parts.map((p) => { if (!p.data) missing++; return { name: p.name, material: p.material, data: p.data || null, geo: p.data ? geo(p.data) : null, skip: !p.data || p.skinned || (p.material?.spec?.alphaTest || 0) > 0 || (p.material?.spec?.opacity ?? 1) < 1 || (p.material?.spec?.transmission || 0) > 0 }; });
    const named = w.get(id, 'name'), generic = !named || named === asset.name;
    const name = generic ? asset.params?.name || asset.parts.find((p) => p.name)?.name || asset.parts[0]?.material?.spec?.name || named || asset.name : named, b = asset.bounds, box = boxOf(M, b.min, b.max);
    objects.push({ index: objects.length, id, copy, name, asset: assetName(asset), assetRef: asset, t, M, Minv, scale, parts, box, terrain: named === 'terrain' && asset.name === 'terrain',
      skinned: !!asset.skeleton, dynamic: !!w.get(id, 'body') && w.get(id, 'body').type !== 'static', ...extra });
  };
  for (const [id, t, m] of w.query('transform', 'model')) if (m.asset && !m.asset.released) push(id, null, m.asset, t);
  for (const [id, inst] of w.query('instances')) if (inst.asset && !inst.asset.released) inst.list.forEach((t, i) => { if (!t.removed) push(id, i, inst.asset, t, { inst }); });
  const solid = objects.filter((o) => !o.terrain && !o.skinned && o.parts.some((p) => !p.skip));
  const grid = new Map(), large = [], CELL = 4;
  for (const o of solid) {
    const x0 = Math.floor(o.box.min[0] / CELL), x1 = Math.floor(o.box.max[0] / CELL), z0 = Math.floor(o.box.min[2] / CELL), z1 = Math.floor(o.box.max[2] / CELL);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 64) { large.push(o); continue; }
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const k = x + ',' + z; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(o); }
  }
  const column = (x, z) => [...(grid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL)) || []), ...large].filter((o) => x >= o.box.min[0] && x <= o.box.max[0] && z >= o.box.min[2] && z <= o.box.max[2]);
  const vertical = (x, y, z, dir, maxT, exclude) => {
    let best = null;
    for (const o of column(x, z)) {
      if (o === exclude) continue;
      if (dir < 0 ? o.box.min[1] > y : o.box.max[1] < y) continue;
      const h = rayObject(o, [x, y, z], [0, dir, 0], best ? best.t : maxT);
      if (h && (!best || h.t < best.t)) best = { ...h, object: o };
    }
    return best;
  };
  return { e, objects, solid, missing, ms, vertical, column, opts };
}

function assetName(a) { return String(a.name || 'inline').split('/').pop().replace(/\.js$/, '') + (a.params && Object.keys(a.params).length && JSON.stringify(a.params).length < 60 ? ' ' + JSON.stringify(a.params) : ''); }
const thingIds = new WeakMap();
function thing(o) {
  const a = o.assetRef;
  if (!thingIds.has(a)) thingIds.set(a, String(o.name || o.asset).toLowerCase().replace(/\s+x\d+$/, '').trim());
  return thingIds.get(a);
}
function things(set) { const names = [...set].map((a) => thingIds.get(a)); return names; }
function label(o, extra = {}) { return { name: o.name, asset: o.asset, entity: o.id, ...(o.copy !== null ? { copy: o.copy } : {}), ...extra, bounds: { min: p3(o.box.min), max: p3(o.box.max) } }; }

function boxOf(M, mn, mx) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const p = m4.point(M, [i & 1 ? mx[0] : mn[0], i & 2 ? mx[1] : mn[1], i & 4 ? mx[2] : mn[2]]);
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  }
  return { min, max };
}
function dirTo(M, d) { return [M[0] * d[0] + M[4] * d[1] + M[8] * d[2], M[1] * d[0] + M[5] * d[1] + M[9] * d[2], M[2] * d[0] + M[6] * d[1] + M[10] * d[2]]; }
function unit(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

function rayObject(o, origin, dir, maxT) {
  const lo = m4.point(o.Minv, origin), ld = dirTo(o.Minv, dir);
  let best = null;
  for (const p of o.parts) {
    if (p.skip) continue;
    const h = p.geo.md.ray(lo[0], lo[1], lo[2], ld[0], ld[1], ld[2], best ? best.t : maxT);
    if (h && (!best || h.t < best.t)) best = { t: h.t, normal: unit(dirTo(o.M, h.normal)), part: partName(p, h.triangle) };
  }
  return best;
}
function partName(p, tri) {
  const g = p.data?.groups;
  if (g && g.names.length > 1 && tri !== undefined && tri >= 0) return g.names[g.ids[tri]] ?? p.name;
  return p.name || g?.names?.[0];
}

function worldVerts(o, cap = 4000, filter = null) {
  const out = [];
  let total = 0;
  for (const p of o.parts) if (p.data && !p.skinned) total += p.data.vertices.length / p.geo.S;
  const step = Math.max(1, Math.ceil(total / cap));
  for (const p of o.parts) {
    if (!p.data || (filter && !filter(p))) continue;
    const v = p.data.vertices, S = p.geo.S, M = o.M;
    for (let i = 0; i < v.length; i += S * step) {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      out.push(M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[2] * x + M[6] * y + M[10] * z + M[14]);
    }
  }
  return out;
}

function support(e, ctx, tol, checks, add) {
  for (const o of ctx.objects) {
    if (o.terrain || o.skinned || !o.parts.some((p) => p.data)) continue;
    const V = worldVerts(o, 6000), n = V.length / 3;
    if (!n) continue;
    let minY = Infinity, maxY = -Infinity;
    for (let i = 1; i < V.length; i += 3) { minY = Math.min(minY, V[i]); maxY = Math.max(maxY, V[i]); }
    const h = maxY - minY, band = Math.min(0.3, Math.max(0.01, 0.1 * h)), probe = Math.min(0.5, Math.max(0.05, 0.5 * h));
    const foot = [];
    for (let i = 0; i < n; i++) if (V[i * 3 + 1] <= minY + band) foot.push(i);
    const pick = foot.filter((_, k) => k % Math.max(1, Math.ceil(foot.length / 24)) === 0);
    let minGap = Infinity, maxSink = -Infinity, gapAt = null, sinkAt = null, on = null, sinkOn = null, any = false;
    for (const i of pick) {
      const x = V[i * 3], y = V[i * 3 + 1], z = V[i * 3 + 2];
      const hit = ctx.vertical(x, y + probe, z, -1, 1e4, o);
      let sy = hit ? y + probe - hit.t : -Infinity, what = hit ? hit.object.name + (hit.part && hit.part !== hit.object.name ? ' / ' + hit.part : '') : null;
      const ty = e.heightAt ? e.heightAt(x, z) : null;
      if (ty !== null && ty > sy) { sy = ty; what = 'terrain'; }
      if (!Number.isFinite(sy)) continue;
      any = true;
      const gap = y - sy;
      if (gap < minGap) { minGap = gap; gapAt = [x, y, z]; on = what; }
      if (-gap > maxSink) { maxSink = -gap; sinkAt = [x, y, z]; sinkOn = what; }
    }
    const ground = !any && Math.min(o.box.max[0] - o.box.min[0], o.box.max[2] - o.box.min[2]) > 4;
    if (checks.has('floating') && !ground && (!any || minGap > tol.floating) && !attached(ctx, o, V, tol.floating)) {
      add({ check: 'floating', severity: o.dynamic ? 'info' : !any || minGap > 0.05 ? 'error' : 'warn', ...label(o), gap: any ? r3(minGap) : null, below: on, at: any ? p3(gapAt) : p3([V[0], minY, V[2]]),
        ...(o.dynamic ? { body: 'dynamic' } : {}), message: any ? `lowest point ${r3(minGap)} m above ${on}` : 'nothing below it', score: any ? minGap : 1e3 });
    } else if (checks.has('sunk') && maxSink > tol.sunk) {
      const frac = maxSink / Math.max(h, 1e-3);
      add({ check: 'sunk', severity: frac > 0.25 || maxSink > 0.3 ? 'warn' : 'info', ...label(o), depth: r3(maxSink), height: r3(h), into: sinkOn, at: p3(sinkAt),
        message: `${r3(maxSink)} m of its ${r3(h)} m height is below ${sinkOn}`, score: frac });
    }
  }
}

function attached(ctx, o, V, eps) {
  const near = ctx.solid.filter((b) => b !== o && overlap(grow(o.box, 0.02), b.box));
  if (!near.length) return false;
  const step = Math.max(1, Math.floor(V.length / 3 / 400));
  for (const b of near) for (let i = 0; i < V.length / 3; i += step) {
    const lp = m4.point(b.Minv, [V[i * 3], V[i * 3 + 1], V[i * 3 + 2]]);
    for (const p of b.parts) if (!p.skip && Math.abs(p.geo.md.distance(lp[0], lp[1], lp[2]) * b.scale) < eps) return b;
  }
  return false;
}
const grow = (b, d) => ({ min: b.min.map((v) => v - d), max: b.max.map((v) => v + d) });
const overlap = (a, b) => a.min[0] <= b.max[0] && a.max[0] >= b.min[0] && a.min[1] <= b.max[1] && a.max[1] >= b.min[1] && a.min[2] <= b.max[2] && a.max[2] >= b.min[2];
const inside = (b, x, y, z) => x >= b.min[0] && x <= b.max[0] && y >= b.min[1] && y <= b.max[1] && z >= b.min[2] && z <= b.max[2];

function deepest(A, B, box, cap) {
  const V = worldVerts(A, 20000, (p) => !p.skip);
  const idx = [];
  for (let i = 0; i < V.length / 3; i++) if (inside(box, V[i * 3], V[i * 3 + 1], V[i * 3 + 2])) idx.push(i);
  const step = Math.max(1, Math.ceil(idx.length / cap));
  let depth = 0, at = null, normal = null, part = null, count = 0;
  for (let k = 0; k < idx.length; k += step) {
    const i = idx[k], wp = [V[i * 3], V[i * 3 + 1], V[i * 3 + 2]], lp = m4.point(B.Minv, wp);
    for (const p of B.parts) {
      if (p.skip) continue;
      const d = -p.geo.md.distance(lp[0], lp[1], lp[2]) * B.scale;
      if (d > 0) count++;
      if (d > depth) { depth = d; at = wp; normal = unit(dirTo(B.M, Array.from(p.geo.md.lastNormal))); part = p.name; }
    }
  }
  return { depth, at, normal, part, count, sampled: Math.ceil(idx.length / step) };
}

function penetration(ctx, tol, add) {
  const list = ctx.solid.slice().sort((a, b) => a.box.min[0] - b.box.min[0]);
  let pairs = 0;
  for (let i = 0; i < list.length; i++) {
    const A = list[i];
    for (let j = i + 1; j < list.length && list[j].box.min[0] <= A.box.max[0]; j++) {
      const B = list[j];
      if (!overlap(A.box, B.box) || pairs++ > 4000) continue;
      const box = { min: A.box.min.map((v, k) => Math.max(v, B.box.min[k])), max: A.box.max.map((v, k) => Math.min(v, B.box.max[k])) };
      const ab = deepest(A, B, box, 600), ba = deepest(B, A, box, 600);
      const [d, X, Y] = ab.depth >= ba.depth ? [ab, A, B] : [ba, B, A];
      if (d.depth <= tol.penetration) continue;
      const resting = d.normal && d.normal[1] > 0.7 && d.at[1] < Math.min(...worldVerts(X, 3000).filter((_, k) => k % 3 === 1)) + d.depth + 0.02;
      const carried = d.normal && d.normal[1] < -0.7 && d.at[1] < Y.box.min[1] + d.depth + 0.05;
      if (resting || carried) continue;
      add({ check: 'interpenetration', severity: d.depth > 0.05 ? 'error' : 'warn', ...label(X), into: { ...label(Y), ...(d.part && d.part !== Y.name ? { part: d.part } : {}) },
        depth: r3(d.depth), at: p3(d.at), overlap: { min: p3(box.min), max: p3(box.max) }, message: `${X.name} goes ${r3(d.depth)} m into ${Y.name}`, score: d.depth });
    }
  }
}

function groupsOf(data) {
  const g = data.groups, S = data.stride || 12, v = data.vertices, I = data.indices, out = new Map();
  for (let t = 0; t < I.length / 3; t++) {
    const id = g.ids[t];
    if (!out.has(id)) out.set(id, { name: g.names[id], idx: [], used: new Map(), pos: [] });
    const o = out.get(id);
    for (let c = 0; c < 3; c++) {
      const vi = I[t * 3 + c];
      let k = o.used.get(vi);
      if (k === undefined) { k = o.pos.length / 3; o.used.set(vi, k); o.pos.push(v[vi * S], v[vi * S + 1], v[vi * S + 2]); }
      o.idx.push(k);
    }
  }
  return [...out.values()].map((o) => {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < o.pos.length; i++) { min[i % 3] = Math.min(min[i % 3], o.pos[i]); max[i % 3] = Math.max(max[i % 3], o.pos[i]); }
    const data = { positions: Float32Array.from(o.pos), indices: Uint32Array.from(o.idx) };
    return { name: o.name, pos: data.positions, box: { min, max }, get md() { return this._md || (this._md = new MeshDistance(data)); } };
  });
}

function partsOverlap(ctx, tol, add) {
  const seen = new Set();
  for (const o of ctx.objects) for (const p of o.parts) {
    if (p.skip || !p.data?.groups || p.data.groups.names.length < 2 || p.data.groups.names.length > 96 || seen.has(p.data)) continue;
    seen.add(p.data);
    const G = groupsOf(p.data);
    for (let i = 0; i < G.length; i++) for (let j = 0; j < G.length; j++) {
      if (i === j || !overlap(G[i].box, G[j].box)) continue;
      const box = { min: G[i].box.min.map((v, k) => Math.max(v, G[j].box.min[k])), max: G[i].box.max.map((v, k) => Math.min(v, G[j].box.max[k])) };
      let depth = 0, at = null, n = 0;
      const P = G[i].pos;
      for (let k = 0; k < P.length; k += 3) {
        if (!inside(box, P[k], P[k + 1], P[k + 2])) continue;
        const d = -G[j].md.distance(P[k], P[k + 1], P[k + 2]);
        if (d > 0) n++;
        if (d > depth) { depth = d; at = [P[k], P[k + 1], P[k + 2]]; }
      }
      depth *= o.scale;
      if (depth <= tol.parts) continue;
      add({ check: 'parts', severity: 'info', ...label(o, { part: G[i].name }), into: G[j].name, depth: r3(depth), vertices: n, at: p3(m4.point(o.M, at)),
        message: `part "${G[i].name}" goes ${r3(depth)} m into "${G[j].name}" (fine for a hidden joint, wrong where it shows)`, score: depth });
    }
  }
}

function colliderSet(e, o) {
  const out = [];
  if (o.copy !== null) { for (const r of o.inst?.colliders?.[o.copy] || []) if (r.physics || r.aabb) out.push(r.physics || r); return out; }
  for (const r of e.world.get(o.id, 'colliders') || []) out.push(r.physics || r);
  for (const x of e.physics.owned.get(o.id) || []) {
    if (x.colliders) out.push(...x.colliders); else if (x.aabb && !x.character) out.push(x);
  }
  return [...new Set(out)].filter((c) => c.aabb && c.enabled !== false && !c.trigger);
}
function outsideDist(c, x, y, z) {
  const r = c.record;
  if (r && r.type === 'box') {
    const dx = x - r.x, dz = z - r.z, cs = Math.cos(r.yaw || 0), sn = Math.sin(r.yaw || 0), lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
    const ox = Math.max(0, Math.abs(lx) - r.hx), oz = Math.max(0, Math.abs(lz) - r.hz), oy = Math.max(0, r.bottom - y, y - r.top);
    return Math.hypot(ox, oy, oz);
  }
  if (r && r.type === 'cylinder') return Math.hypot(Math.max(0, Math.hypot(x - r.x, z - r.z) - r.radius), Math.max(0, r.bottom - y, y - r.top));
  const b = c.aabb();
  return Math.hypot(Math.max(0, b[0] - x, x - b[3]), Math.max(0, b[1] - y, y - b[4]), Math.max(0, b[2] - z, z - b[5]));
}

function colliderFit(e, ctx, tol, add) {
  for (const o of ctx.objects) {
    if (o.terrain || o.skinned || !o.parts.some((p) => p.data && !p.skip)) continue;
    const cols = colliderSet(e, o), size = o.box.max.map((v, k) => v - o.box.min[k]);
    if (!cols.length) {
      if (Math.max(size[0], size[2]) >= 0.5 && size[1] >= 0.3 && !o.dynamic) add({ check: 'collider', severity: 'warn', kind: 'none', ...label(o), size: p3(size), at: p3(o.box.min.map((v, k) => (v + o.box.max[k]) / 2)),
        message: `${p3(size).join(' x ')} m and solid-looking, but no collider: the player walks through it`, score: size[0] * size[1] * size[2] });
      continue;
    }
    const V = worldVerts(o, 3000, (p) => !p.skip), reach = o.box.min[1] + ctx.H + 0.1;
    let out = 0, worst = 0, at = null, counted = 0;
    for (let i = 0; i < V.length; i += 3) {
      if (V[i + 1] > reach) continue;
      counted++;
      let d = Infinity;
      for (const c of cols) d = Math.min(d, outsideDist(c, V[i], V[i + 1], V[i + 2]));
      if (d > tol.collider) out++;
      if (d > worst) { worst = d; at = [V[i], V[i + 1], V[i + 2]]; }
    }
    const frac = out / Math.max(1, counted);
    const cb = cols.map((c) => c.aabb()), cmin = [0, 1, 2].map((k) => Math.min(...cb.map((b) => b[k]))), cmax = [0, 1, 2].map((k) => Math.max(...cb.map((b) => b[k + 3])));
    const excess = { '-x': o.box.min[0] - cmin[0], '+x': cmax[0] - o.box.max[0], '+y': cmax[1] - o.box.max[1], '-z': o.box.min[2] - cmin[2], '+z': cmax[2] - o.box.max[2] };
    const big = Object.entries(excess).filter(([, v]) => v > tol.excess).map(([k, v]) => [k, r3(v)]);
    if (frac > 0.05 && worst > tol.collider) add({ check: 'collider', severity: worst > 0.25 ? 'error' : 'warn', kind: 'uncovered', ...label(o), outside: +(frac * 100).toFixed(1) + '%', worst: r3(worst), at: p3(at),
      colliders: cols.map((c) => c.record?.name || c.name || c.type).filter(Boolean), message: `${(frac * 100).toFixed(0)}% of the visible surface is outside its colliders (up to ${r3(worst)} m): the player passes through it there`, score: worst });
    if (big.length) add({ check: 'collider', severity: 'warn', kind: 'excess', ...label(o), excess: Object.fromEntries(big), at: p3(cmax.map((v, k) => (v + cmin[k]) / 2)),
      message: `colliders reach beyond the visible shape (${big.map(([k, v]) => `${k} ${v} m`).join(', ')}): an invisible wall`, score: Math.max(...big.map((b) => b[1])) });
  }
}

function pieces(o) {
  const out = [];
  for (const p of o.parts) {
    if (!p.data) continue;
    const g = p.data.groups;
    if (g && g.names.length > 1) g.names.forEach((n, id) => out.push({ name: n, part: p, group: id }));
    else out.push({ name: p.name || g?.names?.[0] || '', part: p, group: null });
  }
  return out;
}
function upLevels(o, pc) {
  const d = pc.part.data, v = d.vertices, I = d.indices, S = pc.part.geo.S, M = o.M, bins = new Map();
  const ids = d.groups?.ids;
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < I.length / 3; t++) {
    if (pc.group !== null && ids[t] !== pc.group) continue;
    const P = [0, 1, 2].map((c) => m4.point(M, [v[I[t * 3 + c] * S], v[I[t * 3 + c] * S + 1], v[I[t * 3 + c] * S + 2]]));
    for (const q of P) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], q[k]); max[k] = Math.max(max[k], q[k]); }
    const e1 = P[1].map((x, k) => x - P[0][k]), e2 = P[2].map((x, k) => x - P[0][k]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], a = Math.hypot(...n) / 2;
    if (a <= 0 || n[1] / (2 * a) < 0.9) continue;
    const y = Math.round(((P[0][1] + P[1][1] + P[2][1]) / 3) * 100), bin = bins.get(y) || { a: 0, x: 0, z: 0 };
    bin.a += a; bin.x += a * (P[0][0] + P[1][0] + P[2][0]) / 3; bin.z += a * (P[0][2] + P[1][2] + P[2][2]) / 3; bins.set(y, bin);
  }
  const merged = [];
  for (const [y, b] of [...bins].sort((x, z) => x[0] - z[0])) {
    const last = merged[merged.length - 1];
    if (last && y - last.top <= 1) { last.y = (last.y * last.area + y * b.a) / (last.area + b.a); last.area += b.a; last.x += b.x; last.z += b.z; last.top = y; }
    else merged.push({ y, top: y, area: b.a, x: b.x, z: b.z });
  }
  return { levels: merged.map((m) => ({ y: m.y / 100, area: m.area, x: m.x / m.area, z: m.z / m.area })), min, max };
}

function sizes(ctx, H, rules, add) {
  ctx.H = H;
  const word = (s, w) => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`, 'i').test(s || '');
  for (const o of ctx.objects) {
    if (o.terrain || o.skinned || !o.parts.some((p) => p.data)) continue;
    const pcs = pieces(o), floor = o.box.min[1];
    for (const rule of rules) {
      const own = pcs.filter((pc) => rule.words.some((w) => word(pc.name, w)));
      const whole = !own.length && rule.words.some((w) => word(o.name, w) || word(o.asset, w));
      if (!own.length && !whole) continue;
      const targets = own.length ? own.map((pc) => ({ name: pc.name, list: [pc] })) : [{ name: null, list: pcs }];
      for (const tg of targets) {
        const lv = tg.list.map((pc) => upLevels(o, pc)), levels = lv.flatMap((l) => l.levels).sort((a, b) => a.y - b.y);
        const min = [0, 1, 2].map((k) => Math.min(...lv.map((l) => l.min[k]))), max = [0, 1, 2].map((k) => Math.max(...lv.map((l) => l.max[k])));
        if (!Number.isFinite(min[0])) continue;
        const ground = tg.name ? floor : min[1];
        let value = null, at = null;
        const big = levels.filter((l) => l.y - ground > 0.05);
        const top = big.reduce((a, l) => (l.area > (a?.area || 0) ? l : a), null);
        if (rule.measure === 'height') { value = max[1] - min[1]; at = [(min[0] + max[0]) / 2, max[1], (min[2] + max[2]) / 2]; }
        else if (rule.measure === 'width') { value = Math.max(max[0] - min[0], max[2] - min[2]); at = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]; }
        else if (rule.measure === 'top') { value = max[1] - ground; at = [(min[0] + max[0]) / 2, max[1], (min[2] + max[2]) / 2]; }
        else if (rule.measure === 'bottom') { value = min[1] - (ctx.e.heightAt ? ctx.e.heightAt((min[0] + max[0]) / 2, (min[2] + max[2]) / 2) : 0); at = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2]; }
        else if (rule.measure === 'surface' && top) { value = top.y - ground; at = [(min[0] + max[0]) / 2, top.y, (min[2] + max[2]) / 2]; }
        else if (rule.measure === 'riser' || rule.measure === 'tread') {
          const steps = levels.filter((l) => l.area >= 0.02);
          if (steps.length < 2) continue;
          const rises = steps.slice(1).map((l, i) => l.y - steps[i].y);
          if (rule.measure === 'riser') { value = Math.max(...rises, steps[0].y - ground); at = [(min[0] + max[0]) / 2, steps[steps.length - 1].y, (min[2] + max[2]) / 2]; }
          else { const runs = steps.slice(1).map((l, i) => Math.hypot(l.x - steps[i].x, l.z - steps[i].z)).sort((a, b) => a - b); value = runs[runs.length >> 1]; at = [steps[0].x, steps[0].y, steps[0].z]; }
        }
        if (value === null) continue;
        const lo = rule.range[0] * H, hi = rule.range[1] * H;
        if (value >= lo && value <= hi) continue;
        const off = value < lo ? lo - value : value - hi;
        add({ check: 'size', severity: off > 0.15 * (hi - lo + lo * 0.2) + 0.05 ? 'error' : 'warn', ...label(o, tg.name ? { part: tg.name } : {}), what: rule.what, value: r3(value), expected: [r3(lo), r3(hi)], at: p3(at),
          message: `${rule.what} ${r3(value)} m; a ${H} m body expects ${r3(lo)} to ${r3(hi)} m`, score: off });
      }
    }
  }
}

export function walkable(e, ctx, { spacing = 1, bounds = null, maxSamples = 6000 } = {}) {
  let b = bounds;
  if (!b) {
    const src = ctx.solid.length ? ctx.solid : ctx.objects;
    b = { min: [Infinity, 0, Infinity], max: [-Infinity, 0, -Infinity] };
    for (const o of src) for (const k of [0, 2]) { b.min[k] = Math.min(b.min[k], o.box.min[k]); b.max[k] = Math.max(b.max[k], o.box.max[k]); }
    for (const c of e.colliders || []) if (c.x !== undefined) { const r = c.radius || Math.max(c.hx || 0, c.hz || 0); b.min[0] = Math.min(b.min[0], c.x - r); b.max[0] = Math.max(b.max[0], c.x + r); b.min[2] = Math.min(b.min[2], c.z - r); b.max[2] = Math.max(b.max[2], c.z + r); }
    if (!Number.isFinite(b.min[0])) return [];
  }
  const w = b.max[0] - b.min[0], d = b.max[2] - b.min[2];
  const sp = Math.max(spacing, Math.sqrt((w * d) / maxSamples));
  const out = [];
  for (let x = b.min[0] + sp / 2; x < b.max[0]; x += sp) for (let z = b.min[2] + sp / 2; z < b.max[2]; z += sp) {
    let maxY = Infinity, above = null;
    for (let level = 0; level < 4; level++) {
      const f = e.player.floorAt(x, z, maxY);
      if (!Number.isFinite(f.y) || (above && above[1] < f.y + 0.1)) break;
      above = f.collider?.aabb ? f.collider.aabb() : null;
      out.push({ x, y: f.y, z, on: f.collider ? f.collider.name || f.collider.type || 'collider' : e.heightAt ? 'terrain' : null, spacing: sp, level });
      if (!f.collider) break;
      maxY = f.y - 0.4;
    }
  }
  return out;
}

function headroom(e, ctx, H, spacing, add) {
  const floors = walkable(e, ctx, { spacing });
  const low = [];
  for (const f of floors) {
    const up = ctx.vertical(f.x, f.y + 0.02, f.z, 1, H + 0.1, null);
    const ph = e.physics.raycast([f.x, f.y + 0.05, f.z], [0, 1, 0], H + 0.1, { filter: (c) => !c.body?.dynamic && !c.character && !c.trigger });
    const render = up && up.normal[1] < 0.2 ? up.t + 0.02 : Infinity, phys = ph ? ph.distance + 0.05 : Infinity, clear = Math.min(render, phys);
    if (clear > 0.55 * H && clear < H + 0.05) low.push({ ...f, clear, what: render <= phys ? up.object.name + (up.part && up.part !== up.object.name ? ' / ' + up.part : '') : (ph.name || 'collider'), visual: render <= phys });
  }
  const key = (s) => Math.round(s.x / s.spacing) + ',' + Math.round(s.z / s.spacing) + ',' + s.level, map = new Map(low.map((s) => [key(s), s])), done = new Set();
  for (const s of low) {
    if (done.has(s)) continue;
    const group = [], stack = [s]; done.add(s);
    while (stack.length) {
      const c = stack.pop(); group.push(c);
      const gx = Math.round(c.x / c.spacing), gz = Math.round(c.z / c.spacing);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = map.get(gx + dx + ',' + (gz + dz) + ',' + c.level); if (n && !done.has(n)) { done.add(n); stack.push(n); } }
    }
    const worst = group.reduce((a, c) => (c.clear < a.clear ? c : a));
    add({ check: 'headroom', severity: worst.clear < 0.92 * H ? 'error' : 'warn', name: worst.what, under: worst.what, clearance: r3(worst.clear), floor: worst.on, area: r3(group.length * worst.spacing ** 2),
      at: p3([worst.x, worst.y + worst.clear, worst.z]), message: `${r3(worst.clear)} m from the floor (${worst.on}) to ${worst.what} over about ${r3(group.length * worst.spacing ** 2)} m2: a ${H} m body hits it`, score: H - worst.clear });
  }
  ctx.floors = floors.length;
}

function lum(c) { const l = linearColor(c); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; }
function texRefs(spec) {
  const out = [];
  const take = (t, role) => { if (t && (t.recipe || t.image)) out.push({ ref: t, role }); };
  take(spec.texture, 'texture');
  if (Array.isArray(spec.layers)) spec.layers.forEach((l, i) => take(l?.texture, 'layer ' + i));
  for (const k of ['albedoMap', 'normalMap', 'ormMap', 'emissiveMap']) take(spec[k], k);
  if (spec.detail?.texture) take(spec.detail.texture, 'detail');
  return out;
}
const refKey = (r) => JSON.stringify(r.image ? { image: r.image } : { recipe: r.recipe, params: r.params || {}, seed: r.seed ?? 1, module: r.module || null, solid: r.solid || null });

function users(ctx) {
  const mats = new Map();
  for (const o of ctx.objects) for (const p of o.parts) {
    const m = p.material; if (!m?.spec) continue;
    if (!mats.has(m)) mats.set(m, { spec: m.spec, things: new Set(), objects: [], at: null });
    const u = mats.get(m); thing(o); u.things.add(o.assetRef); if (u.objects.length < 6) u.objects.push(o.name);
    if (!u.at) u.at = o.box.min.map((v, k) => (v + o.box.max[k]) / 2);
  }
  return mats;
}

async function materials(ctx, api, add, notes) {
  const mats = users(ctx), stats = new Map();
  let built = 0;
  for (const [, u] of mats) for (const { ref, role } of texRefs(u.spec)) {
    if (role !== 'texture' && !role.startsWith('layer 0') || !ref.recipe || stats.has(refKey(ref))) continue;
    if (built >= (ctx.opts.textureLimit ?? 48)) { notes.push('texture statistics limited to ' + built + ' recipes'); break; }
    try { stats.set(refKey(ref), (await api.texture(ref, { size: 64 })).stats); built++; } catch (err) { stats.set(refKey(ref), null); }
  }
  let unknown = 0;
  for (const [, u] of mats) {
    const s = u.spec, name = s.name || '(unnamed material)';
    if (s.params || s.maps || s.emissiveStrength > 0) continue;
    const tr = texRefs(s).find((t) => t.role === 'texture' || t.role === 'layer 0'), ts = tr?.ref.recipe ? stats.get(refKey(tr.ref)) : null;
    if ((tr && !tr.ref.recipe) || s.albedoMap || s.ormMap) continue;
    if (tr && !ts) { unknown++; continue; }
    const tint = s.color ? lum(s.color) : 1;
    const metal = s.metallic ?? (ts ? ts.orm.metal.mean : 0), rough = s.roughness ?? (ts ? ts.orm.rough.mean : 0.5);
    const albedo = (ts ? ts.albedo.luminance : 1) * tint;
    const base = { check: 'material', material: name, used: u.objects, at: p3(u.at) };
    const glass = (s.transmission || 0) > 0 || (s.opacity ?? 1) < 1;
    if (metal < 0.5 && !glass) {
      if (albedo < 0.012) add({ ...base, severity: 'warn', albedo: r3(albedo), message: `albedo ${r3(albedo)} (linear): darker than charcoal (about 0.02); real dielectrics are about 0.02 to 0.85`, score: 0.012 - albedo });
      else if (albedo > 0.85) add({ ...base, severity: !ts && !s.color ? 'warn' : 'warn', albedo: r3(albedo), message: `albedo ${r3(albedo)} (linear): brighter than fresh snow${!tr && !s.color ? ' (no texture and no color: the white default)' : ''}`, score: albedo - 0.85 });
    } else if (metal >= 0.5 && albedo < 0.3) add({ ...base, severity: 'warn', albedo: r3(albedo), metallic: r3(metal), message: `metal with albedo ${r3(albedo)} (linear): real metals reflect about 0.5 to 1.0; dark metal reads as plastic`, score: 0.3 - albedo });
    if (metal > 0.15 && metal < 0.85) add({ ...base, severity: 'warn', metallic: r3(metal), message: `metallic ${r3(metal)}${s.metallic === undefined ? ' on average' : ''}: a surface is metal (1) or not (0); values between belong only to thin transitions such as rust edges`, score: 0.5 - Math.abs(metal - 0.5) });
    if (!glass && rough < 0.05) add({ ...base, severity: 'info', roughness: r3(rough), message: `roughness ${r3(rough)}: mirror-smooth; almost nothing real is below 0.05 except glass, water and polished chrome`, score: 0.05 - rough });
    if (ts && ts.orm.rough.max - ts.orm.rough.min < 0.03 && s.roughness === undefined) add({ ...base, severity: 'info', roughness: ts.orm.rough, message: 'roughness has no variation across the texture: real surfaces vary with wear, dirt and grain', score: 0 });
  }
  if (unknown) notes.push(`${unknown} materials not checked for albedo and metal: their texture could not be read back alone (solid textures need their mesh; image textures are not read)`);
}

function shared(ctx, add) {
  const mats = users(ctx), tex = new Map();
  for (const [, u] of mats) {
    if (u.things.size > 1) add({ check: 'shared', severity: 'warn', kind: 'material', material: u.spec.name || '(unnamed material)', things: things(u.things).slice(0, 12), at: p3(u.at),
      message: `${u.things.size} different assets share one material: ${things(u.things).slice(0, 6).join(', ')}`, score: u.things.size });
    for (const { ref } of texRefs(u.spec)) {
      if (ref.recipe === 'solid') continue;
      const k = refKey(ref);
      if (!tex.has(k)) tex.set(k, { ref, things: new Set(), materials: new Set(), at: u.at });
      for (const t of u.things) tex.get(k).things.add(t);
      tex.get(k).materials.add(u.spec.name || '(unnamed)');
    }
  }
  for (const [, t] of tex) if (t.things.size > 1) add({ check: 'shared', severity: 'warn', kind: 'texture', texture: t.ref.image || `${t.ref.recipe} ${JSON.stringify(t.ref.params || {})} seed ${t.ref.seed ?? 1}`,
    materials: [...t.materials].slice(0, 8), things: things(t.things).slice(0, 12), at: p3(t.at), message: `${t.things.size} different assets use one texture (${t.ref.recipe || t.ref.image}): ${things(t.things).slice(0, 6).join(', ')}`, score: t.things.size });
}

function geometry(ctx, add, notes) {
  const seen = new Map();
  let skipped = 0;
  for (const o of ctx.objects) for (const p of o.parts) {
    if (!p.data || o.terrain || seen.has(p.data)) continue;
    seen.set(p.data, true);
    if (p.data.triangles > (ctx.opts.geometryLimit ?? 300000)) { skipped++; continue; }
    const r = inspect(p.data, { detail: true, parts: false });
    const det = r.detail || {}, d = p.data, S = d.stride || 12;
    const tri = (list) => { if (!list?.length) return null; const t = list[0], c = [0, 0, 0]; for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) c[j] += d.vertices[d.indices[t * 3 + k] * S + j] / 3; return c; };
    const seg = (list) => (list?.length ? [list[0], list[1], list[2]] : null);
    const size = r.bounds.size, thin = Math.min(...size) < 0.01 * Math.max(...size);
    const top = r.topology, solidish = !thin && top.openEdges > 0 && top.openEdges / (top.edges || 1) < 0.02;
    const found = [];
    if (solidish && !p.skip) found.push(['open', `${top.openEdges} open edges in ${top.openLoops} holes on a solid-looking shape`, seg(det.openEdges), 'warn']);
    if (top.nonManifoldEdges) found.push(['non-manifold', `${top.nonManifoldEdges} non-manifold edges`, seg(det.nonManifoldEdges), 'warn']);
    if (top.inconsistentWinding) found.push(['inverted', `${top.inconsistentWinding} edges between faces wound in opposite directions`, null, 'warn']);
    if (r.normals.facesAgainstNormals && !p.skip) found.push(['inverted', `${r.normals.facesAgainstNormals} faces whose vertex normals point away from them (inside-out, or shading normals bent past the face)`, tri(det.facesAgainstNormals), r.normals.facesAgainstNormals > 0.01 * r.triangles ? 'error' : 'warn']);
    if (r.faces.degenerate) found.push(['degenerate', `${r.faces.degenerate} degenerate triangles`, tri(det.degenerate), 'info']);
    if (r.faces.duplicates) found.push(['duplicate', `${r.faces.duplicates} duplicate triangles (z-fighting)`, null, 'warn']);
    if (r.normals.notUnit) found.push(['normals', `${r.normals.notUnit} vertex normals are not unit length`, null, 'info']);
    for (const [kind, message, pt, severity] of found) {
      const at = pt ? m4.point(o.M, pt) : o.box.min.map((v, k) => (v + o.box.max[k]) / 2);
      add({ check: 'geometry', severity, kind, ...label(o, p.name ? { part: p.name } : {}), at: p3(at), message, score: 0 });
    }
  }
  if (skipped) notes.push(`${skipped} meshes over the geometry limit were not inspected`);
}
