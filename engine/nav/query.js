import { NavMesh, NULL_IDX, insidePoly } from './navmesh.js';

const V = new Float64Array(64);

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(n) { const a = this.a; a.push(n); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p].f <= n.f) break; a[i] = a[p]; i = p; } a[i] = n; }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) { let i = 0; const n = a.length; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && a[c + 1].f < a[c].f) c++; if (a[c].f >= last.f) break; a[i] = a[c]; i = c; } a[i] = last; }
    return top;
  }
  update(n) { const a = this.a; let i = a.indexOf(n); while (i > 0) { const p = (i - 1) >> 1; if (a[p].f <= n.f) break; a[i] = a[p]; i = p; } a[i] = n; }
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const cross = (o, a, b) => (a[0] - o[0]) * (b[2] - o[2]) - (a[2] - o[2]) * (b[0] - o[0]);
const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[2] - b[2]) < 1e-4;

function edgeVerts(t, p, j) {
  const nvp = t.nvp, a = t.polys[p * nvp + j], nx = j + 1 < nvp && t.polys[p * nvp + j + 1] !== NULL_IDX ? j + 1 : 0, b = t.polys[p * nvp + nx];
  return [a, b];
}
function vtx(t, v) { return [t.verts[v * 3], t.verts[v * 3 + 1], t.verts[v * 3 + 2]]; }
function lerp(a, b, s) { return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s]; }

Object.assign(NavMesh.prototype, {
  centroid(ref) {
    const t = this.tileOf(ref), n = this.polyVerts(t, this.polyOf(ref), V); let x = 0, y = 0, z = 0;
    for (let i = 0; i < n; i++) { x += V[i * 3]; y += V[i * 3 + 1]; z += V[i * 3 + 2]; }
    return [x / n, y / n, z / n];
  },
  portal(from, link) {
    if (link.off) return null;
    const t = this.tileOf(from), [va, vb] = edgeVerts(t, this.polyOf(from), link.edge), a = vtx(t, va), b = vtx(t, vb);
    return link.tmin > 0 || link.tmax < 1 ? [lerp(a, b, link.tmin), lerp(a, b, link.tmax)] : [a, b];
  },
  linkBetween(from, to) {
    const t = this.tileOf(from); if (!t) return null;
    for (const l of t.links[this.polyOf(from)]) if (l.ref === to) return l;
    return null;
  },

  findPath(start, end, opts = {}) {
    const q = this.pathSearch(start, end, opts);
    q.step(Infinity);
    return q.result();
  },

  pathSearch(start, end, opts = {}) {
    const nav = this, filter = this.filter(opts.filter), maxNodes = opts.maxNodes ?? 4096;
    const a = opts.startRef ? { ref: opts.startRef, point: start } : this.nearest(start, { extents: opts.extents, filter });
    const b = opts.endRef ? { ref: opts.endRef, point: end } : this.nearest(end, { extents: opts.extents, filter });
    if (!a) return { done: true, expanded: 0, step: () => true, result: () => ({ status: 'none', reason: 'start is not on the navmesh', points: [], refs: [], links: [], length: 0 }) };
    const goal = b ? b.point : end, endRef = b ? b.ref : 0;
    let minCost = Infinity; for (let i = 1; i < 64; i++) if (filter.allowed[i]) minCost = Math.min(minCost, filter.costs[i]);
    const H = Math.min(1, minCost) * 0.999;
    const nodes = new Map(), open = new Heap();
    const s = { key: a.ref, ref: a.ref, pos: a.point, g: 0, f: dist(a.point, goal) * H, parent: null, closed: false, link: null };
    nodes.set(s.key, s); open.push(s);
    let best = s, bestH = s.f, found = null;
    const q = {
      done: false, expanded: 0,
      step(budget = Infinity, deadline = Infinity) {
        let n = 0;
        while (!q.done && open.size) {
          if (n >= budget || ((n & 15) === 15 && performance.now() > deadline)) return false;
          n++;
          const cur = open.pop(); cur.closed = true; q.expanded++;
          if (cur.ref === endRef) { found = cur; q.done = true; break; }
          let neighbors;
          if (cur.ref < 0) {
            const l = cur.link, exit = cur.side === 0 ? l.endRef : l.startRef, exitPos = cur.side === 0 ? l.endPoint : l.startPoint;
            neighbors = [{ ref: exit, key: exit, pos: exitPos, cost: dist(cur.pos, exitPos) * filter.costs[l.areaId] + l.cost, link: null }];
          } else {
            const t = nav.tileOf(cur.ref); if (!t) continue;
            const ownCost = filter.costs[t.areas[nav.polyOf(cur.ref)]];
            neighbors = [];
            for (const l of t.links[nav.polyOf(cur.ref)]) {
              if (l.off) {
                const L = l.off;
                if (!L.enabled || !L.attached || !filter.allowed[L.areaId] || (filter.links && !filter.links(L))) continue;
                const entry = l.side === 0 ? L.startPoint : L.endPoint;
                neighbors.push({ ref: L.ref, key: -(L.id * 2 + l.side) - 1, pos: entry, cost: dist(cur.pos, entry) * ownCost, link: L, side: l.side });
                continue;
              }
              const nt = nav.tileOf(l.ref); if (!nt) continue;
              const area = nt.areas[nav.polyOf(l.ref)];
              if (!filter.allowed[area]) continue;
              const [p0, p1] = nav.portal(cur.ref, l), mid = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2];
              neighbors.push({ ref: l.ref, key: l.ref, pos: mid, cost: dist(cur.pos, mid) * ownCost, link: null });
            }
          }
          for (const nb of neighbors) {
            if (cur.parent && nb.key === cur.parent.key) continue;
            let g = cur.g + nb.cost;
            if (nb.ref === endRef) g += dist(nb.pos, goal) * filter.costs[nav.areaOf(endRef)];
            let nd = nodes.get(nb.key);
            if (nd && (nd.closed || g >= nd.g)) continue;
            const h = dist(nb.pos, goal) * H;
            if (!nd) {
              if (nodes.size >= maxNodes) continue;
              nd = { key: nb.key, ref: nb.ref, pos: nb.pos, g, f: g + h, parent: cur, closed: false, link: nb.link, side: nb.side, inOpen: true };
              nodes.set(nd.key, nd); open.push(nd);
            } else { nd.g = g; nd.f = g + h; nd.parent = cur; nd.pos = nb.pos; nd.link = nb.link; nd.side = nb.side; if (nd.inOpen) open.update(nd); else { nd.inOpen = true; open.push(nd); } }
            if (h < bestH) { bestH = h; best = nd; }
          }
        }
        q.done = true;
        return true;
      },
      result() {
        const last = found || best;
        const chain = [];
        for (let n = last; n; n = n.parent) chain.push(n);
        chain.reverse();
        const refs = chain.map((n) => n.ref), sides = chain.map((n) => n.side ?? 0);
        const target = found ? goal : nav.closestOnPoly(last.ref < 0 ? (last.side === 0 ? last.link.startRef : last.link.endRef) : last.ref, goal, [0, 0, 0]);
        const status = found ? (b && dist(b.point, end) > (opts.tolerance ?? nav.cfg.radius * 2) ? 'partial' : 'complete') : refs.length > 1 || dist(a.point, target) > 1e-3 ? 'partial' : 'none';
        const end3 = [target[0], target[1], target[2]];
        if (opts.points === false) return { status, points: [], links: [], refs, sides, length: 0, nodes: nodes.size, expanded: q.expanded, start: a.point, end: end3, startRef: a.ref, endRef: refs[refs.length - 1] };
        const straight = nav.straightPath(a.point, end3, refs, sides);
        let length = 0; for (let i = 1; i < straight.points.length; i++) length += dist(straight.points[i - 1], straight.points[i]);
        return { status, points: straight.points, links: straight.links, refs, sides, length, nodes: nodes.size, expanded: q.expanded, start: a.point, end: end3, startRef: a.ref, endRef: refs[refs.length - 1] };
      },
    };
    return q;
  },

  walls(ref, pos, range, filter, out = []) {
    out.length = 0;
    const r2 = range * range, seen = this._wallSeen || (this._wallSeen = new Set()), stack = this._wallStack || (this._wallStack = []);
    seen.clear(); stack.length = 0; stack.push(ref); seen.add(ref);
    const px = pos[0], pz = pos[2], max = 24;
    while (stack.length) {
      const r = stack.pop(), t = this.tileOf(r); if (!t) continue;
      const p = this.polyOf(r), n = this.polyVerts(t, p, V);
      let cx = 0, cz = 0; for (let i = 0; i < n; i++) { cx += V[i * 3]; cz += V[i * 3 + 2]; } cx /= n; cz /= n;
      for (let j = 0; j < n; j++) {
        const k = (j + 1) % n, ax = V[j * 3], az = V[j * 3 + 2], bx = V[k * 3], bz = V[k * 3 + 2], ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez;
        if (L2 < 1e-10) continue;
        let u = ((px - ax) * ex + (pz - az) * ez) / L2; u = u < 0 ? 0 : u > 1 ? 1 : u;
        const qx = ax + ex * u - px, qz = az + ez * u - pz;
        if (qx * qx + qz * qz > r2) continue;
        let pass = null;
        const open = [];
        for (const l of t.links[p]) {
          if (l.off || l.edge !== j) continue;
          const nt = this.tileOf(l.ref); if (!nt || !filter.allowed[nt.areas[this.polyOf(l.ref)]]) continue;
          open.push(l.tmin, l.tmax); pass = l;
          if (!seen.has(l.ref) && seen.size < max) { seen.add(l.ref); stack.push(l.ref); }
        }
        let nx = -ez, nz = ex; if (nx * (cx - ax) + nz * (cz - az) < 0) { nx = -nx; nz = -nz; }
        const il = 1 / Math.sqrt(L2); nx *= il; nz *= il;
        if (!pass) { out.push(ax, az, bx, bz, nx, nz); continue; }
        const iv = []; for (let i = 0; i < open.length; i += 2) iv.push([open[i], open[i + 1]]);
        iv.sort((x, y) => x[0] - y[0]);
        let lo = 0;
        for (const [a0, a1] of iv) { if (a0 - lo > 0.02) out.push(ax + ex * lo, az + ez * lo, ax + ex * a0, az + ez * a0, nx, nz); lo = Math.max(lo, a1); }
        if (1 - lo > 0.02) out.push(ax + ex * lo, az + ez * lo, bx, bz, nx, nz);
      }
    }
    return out;
  },

  straightPath(start, end, refs, sides = [], maxPoints = Infinity) {
    const points = [start.slice()], links = [];
    let segStart = start, i0 = 0;
    for (let i = 0; i <= refs.length; i++) {
      const isLink = i < refs.length && refs[i] < 0;
      if (i < refs.length && !isLink) continue;
      const segEnd = isLink ? this.linkEntry(refs[i], sides[i]) : end;
      const portals = [[segStart, segStart]];
      for (let k = i0; k < i - 1; k++) {
        const l = this.linkBetween(refs[k], refs[k + 1]);
        if (!l || l.off) continue;
        portals.push(this.orient(refs[k], this.portal(refs[k], l)));
      }
      portals.push([segEnd, segEnd]);
      const pts = funnel(portals);
      for (let k = 1; k < pts.length; k++) if (!same(pts[k], points[points.length - 1]) || k === pts.length - 1) points.push(pts[k]);
      if (points.length >= maxPoints) { points.length = maxPoints; return { points, links }; }
      if (isLink) {
        const L = this.linkById.get(-refs[i]), exit = sides[i] === 0 ? L.endPoint : L.startPoint;
        if (!same(points[points.length - 1], segEnd)) points.push(segEnd);
        links.push({ index: points.length - 1, link: L, side: sides[i] });
        points.push(exit.slice());
        segStart = exit; i0 = i + 1;
      }
    }
    return { points, links };
  },
  linkEntry(ref, side) { const L = this.linkById.get(-ref); return (side === 0 ? L.startPoint : L.endPoint).slice(); },
  orient(fromRef, [a, b]) {
    const c = this.centroid(fromRef), m = [(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2];
    return cross(c, m, a) > 0 ? [a, b] : [b, a];
  },

  raycast(start, end, opts = {}) {
    const filter = this.filter(opts.filter);
    const s = opts.startRef ? { ref: opts.startRef, point: start } : this.nearest(start, { filter });
    if (!s) return null;
    let ref = s.ref, prevRef = 0;
    const o = s.point, d = [end[0] - o[0], 0, end[2] - o[2]], refs = [ref];
    for (let iter = 0; iter < 4096; iter++) {
      const t = this.tileOf(ref), p = this.polyOf(ref), n = this.polyVerts(t, p, V);
      let cx = 0, cz = 0; for (let i = 0; i < n; i++) { cx += V[i * 3]; cz += V[i * 3 + 2]; } cx /= n; cz /= n;
      let tmax = 1, exitEdge = -1, enx = 0, enz = 0, tmin = 0;
      for (let j = 0; j < n; j++) {
        const k = (j + 1) % n, ax = V[j * 3], az = V[j * 3 + 2], ex = V[k * 3] - ax, ez = V[k * 3 + 2] - az;
        let nx = ez, nz = -ex; if (nx * (cx - ax) + nz * (cz - az) > 0) { nx = -nx; nz = -nz; }
        const num = nx * (ax - o[0]) + nz * (az - o[2]), den = nx * d[0] + nz * d[2];
        if (Math.abs(den) < 1e-12) { if (num < -1e-6) { tmax = -1; break; } continue; }
        const tt = num / den;
        if (den < 0) { if (tt > tmin) tmin = tt; } else if (tt < tmax) { tmax = tt; exitEdge = j; enx = nx; enz = nz; }
      }
      if (tmax < 0) tmax = 0;
      if (exitEdge < 0 || tmax >= 1) {
        const pt = [end[0], 0, end[2]]; pt[1] = this.polyHeight(t, p, pt[0], pt[2]);
        return { hit: false, t: 1, point: pt, normal: null, refs, ref };
      }
      const x = o[0] + d[0] * tmax, z = o[2] + d[2] * tmax;
      let next = 0;
      for (const l of t.links[p]) {
        if (l.off || l.edge !== exitEdge || l.ref === prevRef) continue;
        if (l.tmin > 0 || l.tmax < 1) {
          const [va, vb] = edgeVerts(t, p, exitEdge), A = vtx(t, va), B = vtx(t, vb), L2 = (B[0] - A[0]) ** 2 + (B[2] - A[2]) ** 2;
          const u = L2 > 0 ? ((x - A[0]) * (B[0] - A[0]) + (z - A[2]) * (B[2] - A[2])) / L2 : 0;
          if (u < l.tmin - 1e-4 || u > l.tmax + 1e-4) continue;
        }
        const nt = this.tileOf(l.ref); if (!nt || !filter.allowed[nt.areas[this.polyOf(l.ref)]]) continue;
        next = l.ref; break;
      }
      if (!next) {
        const len = Math.hypot(enx, enz) || 1, pt = [x, this.polyHeight(t, p, x, z), z];
        return { hit: true, t: tmax, point: pt, normal: [-enx / len, 0, -enz / len], refs, ref };
      }
      prevRef = ref; ref = next; refs.push(ref);
    }
    return null;
  },

  moveAlong(ref, start, end, opts = {}) {
    const filter = opts.filterObj || this.filter(opts.filter), maxVisit = opts.maxVisit ?? 16;
    const r2 = ((end[0] - start[0]) ** 2 + (end[2] - start[2]) ** 2) / 4 + 1e-6, mx = (start[0] + end[0]) / 2, mz = (start[2] + end[2]) / 2;
    const stack = [{ ref, parent: null }], seen = new Set([ref]);
    let best = null, bestD = Infinity, bestNode = null;
    while (stack.length) {
      const node = stack.shift(), t = this.tileOf(node.ref); if (!t) continue;
      const p = this.polyOf(node.ref), n = this.polyVerts(t, p, V);
      if (insidePoly(V, n, end[0], end[2])) { best = [end[0], end[2]]; bestNode = node; bestD = 0; break; }
      for (let j = 0; j < n; j++) {
        const k = (j + 1) % n, ax = V[j * 3], az = V[j * 3 + 2], bx = V[k * 3], bz = V[k * 3 + 2];
        let pass = null;
        for (const l of t.links[p]) {
          if (l.off || l.edge !== j) continue;
          const nt = this.tileOf(l.ref); if (!nt || !filter.allowed[nt.areas[this.polyOf(l.ref)]]) continue;
          pass = l; break;
        }
        if (!pass || (pass.tmin > 0.001 || pass.tmax < 0.999)) {
          const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez;
          let u = L2 > 0 ? ((end[0] - ax) * ex + (end[2] - az) * ez) / L2 : 0; u = Math.max(0, Math.min(1, u));
          if (pass && u >= pass.tmin && u <= pass.tmax) u = u - pass.tmin < pass.tmax - u ? pass.tmin : pass.tmax;
          const qx = ax + ex * u, qz = az + ez * u, dd = (qx - end[0]) ** 2 + (qz - end[2]) ** 2;
          if (dd < bestD) { bestD = dd; best = [qx, qz]; bestNode = node; }
          if (!pass) continue;
        }
        if (seen.has(pass.ref) || seen.size >= maxVisit) continue;
        const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez;
        let u = L2 > 0 ? ((mx - ax) * ex + (mz - az) * ez) / L2 : 0; u = Math.max(0, Math.min(1, u));
        if ((ax + ex * u - mx) ** 2 + (az + ez * u - mz) ** 2 > r2) continue;
        seen.add(pass.ref); stack.push({ ref: pass.ref, parent: node });
      }
    }
    if (!bestNode) return { point: start.slice(), ref, visited: [ref] };
    const visited = [];
    for (let nd = bestNode; nd; nd = nd.parent) visited.push(nd.ref);
    visited.reverse();
    const fr = bestNode.ref, t = this.tileOf(fr), pt = [best[0], this.polyHeight(t, this.polyOf(fr), best[0], best[1]), best[1]];
    return { point: pt, ref: fr, visited };
  },
});

export function funnel(portals) {
  const pts = [portals[0][0].slice()];
  let apex = portals[0][0], left = portals[0][0], right = portals[0][1], ai = 0, li = 0, ri = 0;
  for (let i = 1; i < portals.length; i++) {
    const l = portals[i][0], r = portals[i][1];
    if (cross(apex, right, r) >= 0) {
      if (same(apex, right) || cross(apex, left, r) < 0) { right = r; ri = i; }
      else {
        if (!same(pts[pts.length - 1], left)) pts.push(left.slice());
        apex = left; ai = li; right = apex; ri = ai; i = ai; continue;
      }
    }
    if (cross(apex, left, l) <= 0) {
      if (same(apex, left) || cross(apex, right, l) > 0) { left = l; li = i; }
      else {
        if (!same(pts[pts.length - 1], right)) pts.push(right.slice());
        apex = right; ai = ri; left = apex; li = ai; i = ai; continue;
      }
    }
  }
  const last = portals[portals.length - 1][0];
  if (!same(pts[pts.length - 1], last) || pts.length === 1) pts.push(last.slice());
  return pts;
}
