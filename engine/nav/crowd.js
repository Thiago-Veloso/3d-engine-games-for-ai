import { NavMesh } from './navmesh.js';

const now = () => performance.now();
const EPS = 1e-5, NONE = [];

class Agent {
  constructor(crowd, id, o) {
    const nav = crowd.nav;
    this.crowd = crowd; this.id = id;
    this.radius = o.radius ?? nav.cfg.radius; this.height = o.height ?? nav.cfg.height;
    this.maxSpeed = o.maxSpeed ?? 3.5; this.maxAccel = o.maxAccel ?? 10;
    this.arrive = o.arrive ?? Math.max(0.1, this.radius * 0.5);
    this.slowDown = o.slowDown ?? Math.max(0.5, (this.maxSpeed * this.maxSpeed) / (2 * this.maxAccel));
    this.avoidance = o.avoidance !== false; this.priority = o.priority ?? 0.5;
    this.filterSpec = o.filter || null; this.filter = nav.filter(o.filter);
    this.entity = o.entity ?? null; this.face = o.face !== false; this.userData = o.userData;
    this.position = [0, 0, 0]; this.velocity = [0, 0, 0]; this.desired = [0, 0, 0]; this.next = [0, 0, 0];
    this.ref = 0; this.corridor = []; this.sides = []; this.corners = []; this.cornerLinks = [];
    this.target = null; this.targetRef = 0; this.state = 'idle'; this.partial = false; this.replanAt = 0;
    this.link = null; this.neighbors = []; this.disp = [0, 0];
    this.walls = []; this.wallsOn = o.walls !== false; this.wallMargin = o.wallMargin ?? crowd.wallMargin ?? this.radius * 0.5; this.wallAt = null; this.wallRef = 0;
    this.search = null; this.cornerKey = null;
    this.yaw = 0; this.enabled = true;
    this.teleport(o.position || [0, 0, 0]);
  }
  teleport(p) {
    const r = this.crowd.nav.nearest(p, { filter: this.filter });
    this.position = r ? r.point.slice() : p.slice();
    this.ref = r ? r.ref : 0;
    this.velocity = [0, 0, 0]; this.link = null;
    if (this.target) this.moveTo(this.target); else { this.corridor = this.ref ? [this.ref] : []; this.sides = [0]; }
    this.sync();
    return this;
  }
  moveTo(p, opts = {}) {
    this.target = p.slice(); this.targetRef = 0; this.state = 'waiting'; this.partial = false; this.search = null;
    if (opts.filter !== undefined) { this.filterSpec = opts.filter; this.filter = this.crowd.nav.filter(opts.filter); }
    this.crowd.request(this);
    return this;
  }
  stop() { this.target = null; this.search = null; this.state = 'idle'; this.corridor = this.ref ? [this.ref] : []; this.sides = [0]; this.corners = []; return this; }
  remove() { this.crowd.remove(this); }
  get speed() { return Math.hypot(this.velocity[0], this.velocity[2]); }
  get path() { return this.corners; }
  sync() {
    if (this.entity === null) return;
    const t = this.crowd.engine.world.get(this.entity, 'transform');
    if (!t) return;
    t.position[0] = this.position[0]; t.position[1] = this.position[1]; t.position[2] = this.position[2];
    if (this.face && t.rotation) t.rotation[1] = this.yaw;
  }
}

export class Crowd {
  constructor(nav, opts = {}) {
    this.nav = nav; this.engine = nav.engine;
    this.agents = []; this.nextId = 1;
    this.neighborDist = opts.neighborDist ?? 4; this.maxNeighbors = opts.maxNeighbors ?? 8; this.timeHorizon = opts.timeHorizon ?? 1.6;
    this.budget = opts.budget ?? 1.5; this.nodeBudget = opts.nodeBudget ?? 4096; this.maxNodes = opts.maxNodes ?? 2048; this.cornerPolys = opts.cornerPolys ?? 24; this.replanTime = opts.replan ?? 2;
    this.onLink = opts.onLink || null; this.onArrive = opts.onArrive || null;
    this.wallsOn = opts.walls !== false; this.wallMargin = opts.wallMargin; this.wallHorizon = opts.wallHorizon ?? 1; this.cornerEvery = opts.cornerEvery ?? 0.25;
    this.queue = []; this.grid = new Map();
    this.enabled = true; this.debug = opts.debug !== false;
    this.time = 0;
    this.frameTimes = new Float32Array(300); this.frameIndex = 0; this.frameCount = 0;
    this.stats = { agents: 0, moving: 0, ms: 0, pathMs: 0, cornerMs: 0, avoidMs: 0, moveMs: 0, paths: 0, queued: 0 };
    this.offChange = nav.onChange(() => { this.navChanged = true; });
    this.lines = []; for (let i = 0; i < 96; i++) this.lines.push({ px: 0, pz: 0, dx: 0, dz: 0 });
    this.proj = []; for (let i = 0; i < 96; i++) this.proj.push({ px: 0, pz: 0, dx: 0, dz: 0 });
  }

  add(o = {}) { const a = new Agent(this, this.nextId++, o); this.agents.push(a); return a; }
  remove(a) { const i = this.agents.indexOf(a); if (i >= 0) this.agents.splice(i, 1); const q = this.queue.indexOf(a); if (q >= 0) this.queue.splice(q, 1); a.enabled = false; }
  request(a) { if (!this.queue.includes(a)) this.queue.push(a); }
  close() { this.offChange(); for (const L of [this.engine.crowds, this.nav.crowds]) { const i = L ? L.indexOf(this) : -1; if (i >= 0) L.splice(i, 1); } }

  plan(a) {
    if (!this.startPlan(a)) return;
    a.search.step(Infinity);
    this.finishPlan(a);
  }
  startPlan(a) {
    if (!a.target || !a.enabled) return false;
    if (!a.ref || !this.nav.valid(a.ref)) { const r = this.nav.nearest(a.position, { filter: a.filter }); if (!r) { a.state = 'failed'; return false; } a.ref = r.ref; a.position = r.point.slice(); }
    a.search = this.nav.pathSearch(a.position, a.target, { filter: a.filter, startRef: a.ref, maxNodes: this.maxNodes, points: false });
    return true;
  }
  finishPlan(a) {
    const r = a.search.result();
    a.search = null;
    this.stats.paths++;
    if (r.status === 'none' || !r.refs.length) { a.state = 'failed'; a.corridor = [a.ref]; a.sides = [0]; return; }
    a.corridor = r.refs; a.sides = r.sides; a.targetPoint = r.end; a.partial = r.status === 'partial'; a.cornerKey = null;
    a.state = 'moving'; a.replanAt = this.time + (a.partial ? this.replanTime : 1e9);
  }
  planQueued(deadline) {
    let nodes = this.nodeBudget, expanded = 0;
    while (this.queue.length && nodes > 0) {
      const a = this.queue[0];
      if (!a.search && !this.startPlan(a)) { this.queue.shift(); continue; }
      const before = a.search.expanded, done = a.search.step(nodes, deadline);
      nodes -= a.search.expanded - before; expanded += a.search.expanded - before;
      if (!done) break;
      this.queue.shift(); this.finishPlan(a);
      if (now() > deadline) break;
    }
    return expanded;
  }

  corners(a) {
    const C = a.corridor, K = Math.min(C.length, this.cornerPolys), nav = this.nav;
    let end = a.targetPoint || a.position, last = K === C.length;
    let refs = C, sides = a.sides;
    if (!last) {
      refs = C.slice(0, K); sides = a.sides.slice(0, K);
      const l = refs[K - 1] > 0 && C[K] > 0 ? nav.linkBetween(refs[K - 1], C[K]) : null;
      if (l) { const [p, q] = nav.portal(refs[K - 1], l); end = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]; }
      else if (C[K] < 0) end = nav.linkEntry(C[K], a.sides[K]);
      else last = true;
    }
    const sp = nav.straightPath(a.position, end, refs, sides, 4);
    a.corners = sp.points.slice(1); a.cornerLinks = sp.links; a.cornersFinal = last;
  }

  update(dt) {
    if (!this.enabled || dt <= 0) return;
    const t0 = now(), st = this.stats, nav = this.nav, A = this.agents;
    this.time += dt;
    if (this.navChanged) {
      this.navChanged = false;
      for (const a of A) {
        a.wallStale = true;
        if (a.ref && nav.valid(a.ref) && a.corridor.every((r) => nav.valid(r))) continue;
        const r = nav.nearest(a.position, { filter: a.filter });
        if (r) { a.ref = r.ref; if (!a.link) a.position[1] = r.point[1]; }
        a.search = null; a.wallAt = null; a.cornerKey = null;
        if (a.target) this.request(a); else { a.corridor = a.ref ? [a.ref] : []; a.sides = [0]; }
      }
    }
    st.paths = 0;
    const tp = now();
    st.expanded = this.planQueued(tp + this.budget);
    st.pathMs = now() - tp; st.queued = this.queue.length;

    const tc = now();
    let moving = 0;
    for (const a of A) {
      a.desired[0] = a.desired[2] = 0;
      if (a.link || a.state !== 'moving' || !a.target) continue;
      if (this.time >= a.replanAt) { a.replanAt = 1e9; this.request(a); }
      if (!a.corridor.length || a.corridor[0] !== a.ref) {
        const i = a.corridor.indexOf(a.ref);
        if (i > 0) { a.corridor = a.corridor.slice(i); a.sides = a.sides.slice(i); } else { a.corridor.unshift(a.ref); a.sides.unshift(0); }
      }
      const c0 = a.corners[0];
      if (a.cornerKey !== a.corridor || a.cornerRef !== a.ref || a.cornerLen !== a.corridor.length || !c0 || this.time >= a.cornerAt || (c0[0] - a.position[0]) ** 2 + (c0[2] - a.position[2]) ** 2 < (a.radius * 2) ** 2) {
        this.corners(a);
        a.cornerKey = a.corridor; a.cornerRef = a.ref; a.cornerLen = a.corridor.length; a.cornerAt = this.time + this.cornerEvery * (0.75 + 0.5 * ((a.id * 0.618034) % 1));
      }
      const c = a.corners[0];
      if (!c) continue;
      const lk = a.cornerLinks[0];
      const dx = c[0] - a.position[0], dz = c[2] - a.position[2], d = Math.hypot(dx, dz);
      if (lk && lk.index === 1 && d < Math.max(a.radius, lk.link.radius * 0.5)) { this.startLink(a, lk); continue; }
      const finalCorner = a.cornersFinal && a.corners.length === 1;
      if (finalCorner && d <= a.arrive) {
        a.state = a.partial ? 'partial' : 'arrived'; a.velocity[0] = a.velocity[2] = 0;
        if (this.onArrive) this.onArrive(a);
        continue;
      }
      let speed = a.maxSpeed;
      if (finalCorner) speed *= Math.min(1, d / a.slowDown);
      a.desired[0] = (dx / (d || 1)) * speed; a.desired[2] = (dz / (d || 1)) * speed;
      if (this.wallsOn && a.wallsOn) this.steerFromWalls(a, finalCorner ? d : Infinity, speed);
      moving++;
    }
    st.cornerMs = now() - tc;

    const ta = now();
    this.buildGrid();
    for (const a of A) {
      if (a.link) continue;
      this.findNeighbors(a);
      const active = a.state === 'moving' || a.speed > 0.01, walls = this.wallsOn && a.wallsOn && active && a.walls.length > 0;
      if (active && (walls || (a.avoidance && a.neighbors.length))) this.orca(a, dt, walls);
      else { a.next[0] = a.desired[0]; a.next[2] = a.desired[2]; }
    }
    st.avoidMs = now() - ta;

    const tm = now();
    for (const a of A) {
      if (a.link) { this.stepLink(a, dt); continue; }
      const ax = a.next[0] - a.velocity[0], az = a.next[2] - a.velocity[2], al = Math.hypot(ax, az), maxDv = a.maxAccel * dt;
      const k = al > maxDv ? maxDv / al : 1;
      a.velocity[0] += ax * k; a.velocity[2] += az * k;
      a.disp[0] = a.disp[1] = 0;
    }
    for (const a of A) {
      if (a.link) continue;
      let w = 0;
      for (const b of a.neighbors) {
        const dx = a.position[0] - b.position[0], dz = a.position[2] - b.position[2], d = Math.hypot(dx, dz), minD = a.radius + b.radius;
        if (d >= minD) continue;
        const pen = minD - d, s = (d > EPS ? 1 / d : 0) * pen * 0.5;
        a.disp[0] += (d > EPS ? dx : (a.id - b.id)) * s; a.disp[1] += (d > EPS ? dz : 1) * s; w++;
      }
      if (w) { a.disp[0] /= w * 0.7 + 0.3; a.disp[1] /= w * 0.7 + 0.3; }
    }
    for (const a of A) {
      if (a.link) continue;
      const mx = a.velocity[0] * dt + a.disp[0], mz = a.velocity[2] * dt + a.disp[1];
      if (Math.abs(mx) + Math.abs(mz) < 1e-6 || !a.ref) { a.sync(); continue; }
      const to = [a.position[0] + mx, a.position[1], a.position[2] + mz];
      const r = nav.moveAlong(a.ref, a.position, to, { filterObj: a.filter, maxVisit: 12 });
      const movedX = r.point[0] - a.position[0], movedZ = r.point[2] - a.position[2];
      a.position = r.point;
      if (r.ref !== a.ref) { a.corridor = mergeStart(a.corridor, a.sides, r.visited, a); a.ref = r.ref; }
      if (dt > 0) { const vx = movedX / dt, vz = movedZ / dt, sp = Math.hypot(vx, vz); if (sp < Math.hypot(a.velocity[0], a.velocity[2]) * 0.98) { a.velocity[0] = vx - a.disp[0] / dt; a.velocity[2] = vz - a.disp[1] / dt; } }
      const sp = Math.hypot(a.velocity[0], a.velocity[2]);
      if (sp > 0.2) { const target = Math.atan2(-a.velocity[0], -a.velocity[2]) * 180 / Math.PI; let dy = ((target - a.yaw + 540) % 360) - 180; a.yaw += dy * Math.min(1, dt * 10); }
      a.sync();
    }
    st.moveMs = now() - tm;
    st.agents = A.length; st.moving = moving;
    st.ms = now() - t0;
    this.frameTimes[this.frameIndex] = st.ms; this.frameIndex = (this.frameIndex + 1) % this.frameTimes.length; this.frameCount = Math.min(this.frameCount + 1, this.frameTimes.length);
  }

  timing() {
    const n = this.frameCount, v = Array.from(this.frameTimes.subarray(0, n)).sort((x, y) => x - y);
    if (!n) return null;
    const q = (f) => +v[Math.min(n - 1, Math.floor(n * f))].toFixed(3);
    return { frames: n, median: q(0.5), p95: q(0.95), p99: q(0.99), max: +v[n - 1].toFixed(3) };
  }
  summary() {
    const s = this.stats, f = (x) => +x.toFixed(3);
    const states = {}; for (const a of this.agents) states[a.state] = (states[a.state] || 0) + 1;
    return { agents: s.agents, states, ms: f(s.ms), pathMs: f(s.pathMs), cornerMs: f(s.cornerMs), avoidMs: f(s.avoidMs), moveMs: f(s.moveMs), paths: s.paths, expanded: s.expanded || 0, queued: s.queued, searching: this.queue.filter((a) => a.search).length, timing: this.timing() };
  }

  buildGrid() {
    const g = this.grid, cs = this.neighborDist;
    for (const list of g.values()) list.length = 0;
    for (const a of this.agents) {
      const k = Math.floor(a.position[0] / cs) * 73856093 ^ Math.floor(a.position[2] / cs) * 19349663;
      let l = g.get(k); if (!l) g.set(k, (l = [])); l.push(a);
    }
  }
  findNeighbors(a) {
    const cs = this.neighborDist, N = a.neighbors, maxN = this.maxNeighbors, r2 = cs * cs;
    N.length = 0; const D = this.nd || (this.nd = []); D.length = 0;
    const ix = Math.floor(a.position[0] / cs), iz = Math.floor(a.position[2] / cs);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const l = this.grid.get((ix + dx) * 73856093 ^ (iz + dz) * 19349663); if (!l) continue;
      for (const b of l) {
        if (b === a || b.link) continue;
        const ex = b.position[0] - a.position[0], ez = b.position[2] - a.position[2], d2 = ex * ex + ez * ez;
        if (d2 > r2 || Math.abs(b.position[1] - a.position[1]) > (a.height + b.height) * 0.5) continue;
        let i = N.length;
        if (i === maxN) { if (d2 >= D[i - 1]) continue; i--; }
        while (i > 0 && D[i - 1] > d2) { N[i] = N[i - 1]; D[i] = D[i - 1]; i--; }
        N[i] = b; D[i] = d2;
        if (N.length > maxN) { N.length = maxN; D.length = maxN; }
      }
    }
  }

  wallRange(a) { return a.radius + a.wallMargin + a.maxSpeed * this.wallHorizon; }
  updateWalls(a) {
    const range = this.wallRange(a), w = a.wallAt;
    if (a.wallStale && w && ((a.id + this.frameIndex) & 3) === 0) a.wallStale = false, a.wallAt = null;
    else if (w && a.wallRef === a.ref && (w[0] - a.position[0]) ** 2 + (w[2] - a.position[2]) ** 2 < (range * 0.25) ** 2) return;
    if (!a.ref) { a.walls.length = 0; return; }
    this.nav.walls(a.ref, a.position, range * 1.25, a.filter, a.walls);
    a.wallAt = a.position.slice(); a.wallRef = a.ref; a.wallStale = false;
  }
  steerFromWalls(a, toTarget, speed) {
    this.updateWalls(a);
    const W = a.walls, m = a.wallMargin * Math.min(1, toTarget / Math.max(1e-3, 4 * a.wallMargin)), px = a.position[0], pz = a.position[2];
    if (m <= 1e-4) return;
    let fx = 0, fz = 0;
    for (let k = 0; k < W.length; k += 6) {
      const ax = W[k], az = W[k + 1], ex = W[k + 2] - ax, ez = W[k + 3] - az, inx = W[k + 4], inz = W[k + 5];
      if ((px - ax) * inx + (pz - az) * inz < -0.05) continue;
      const L2 = ex * ex + ez * ez; let u = L2 > 0 ? ((px - ax) * ex + (pz - az) * ez) / L2 : 0; u = u < 0 ? 0 : u > 1 ? 1 : u;
      const dx = px - ax - ex * u, dz = pz - az - ez * u, d = Math.hypot(dx, dz);
      if (d >= m) continue;
      let nx = inx, nz = inz; if (d > 1e-3 && dx * inx + dz * inz > 0) { nx = dx / d; nz = dz / d; }
      const k2 = (m - d) / m; fx += nx * k2; fz += nz * k2;
    }
    if (!fx && !fz) return;
    const dx = a.desired[0] + fx * speed * 0.6, dz = a.desired[2] + fz * speed * 0.6, l = Math.hypot(dx, dz);
    const k = l > speed ? speed / l : 1;
    a.desired[0] = dx * k; a.desired[2] = dz * k;
  }
  wallLines(a) {
    const W = a.walls, lines = this.lines, tau = this.wallHorizon, m = a.wallMargin, range = this.wallRange(a), px = a.position[0], pz = a.position[2];
    let n = 0;
    for (let k = 0; k < W.length && n < 32; k += 6) {
      const ax = W[k], az = W[k + 1], ex = W[k + 2] - ax, ez = W[k + 3] - az, inx = W[k + 4], inz = W[k + 5];
      if ((px - ax) * inx + (pz - az) * inz < -0.05) continue;
      const L2 = ex * ex + ez * ez; let u = L2 > 0 ? ((px - ax) * ex + (pz - az) * ez) / L2 : 0; u = u < 0 ? 0 : u > 1 ? 1 : u;
      const dx = px - ax - ex * u, dz = pz - az - ez * u, d = Math.hypot(dx, dz);
      if (d > range) continue;
      let nx = inx, nz = inz; if (d > 1e-3 && dx * inx + dz * inz > 0) { nx = dx / d; nz = dz / d; }
      const allow = Math.max(0, d - m) / tau, L = lines[n++];
      L.px = -nx * allow; L.pz = -nz * allow; L.dx = nz; L.dz = -nx;
    }
    return n;
  }
  orca(a, dt, walls = false) {
    const lines = this.lines, invT = 1 / this.timeHorizon, vx = a.velocity[0], vz = a.velocity[2];
    const nw = walls ? this.wallLines(a) : 0;
    let n = nw;
    for (const b of (a.avoidance ? a.neighbors : NONE)) {
      const px = b.position[0] - a.position[0], pz = b.position[2] - a.position[2];
      const share = b.state === 'moving' || b.speed > 0.05 ? (b.avoidance ? 0.5 : 1) : 1;
      const rvx = vx - b.velocity[0], rvz = vz - b.velocity[2], d2 = px * px + pz * pz, R = a.radius + b.radius, R2 = R * R;
      const L = lines[n++];
      let ux, uz;
      if (d2 > R2) {
        const wx = rvx - invT * px, wz = rvz - invT * pz, wl2 = wx * wx + wz * wz, dp = wx * px + wz * pz;
        if (dp < 0 && dp * dp > R2 * wl2) {
          const wl = Math.sqrt(wl2), nx = wx / wl, nz = wz / wl;
          L.dx = nz; L.dz = -nx;
          ux = (R * invT - wl) * nx; uz = (R * invT - wl) * nz;
        } else {
          const leg = Math.sqrt(d2 - R2);
          if (px * wz - pz * wx > 0) { L.dx = (px * leg - pz * R) / d2; L.dz = (px * R + pz * leg) / d2; }
          else { L.dx = -(px * leg + pz * R) / d2; L.dz = -(-px * R + pz * leg) / d2; }
          const dp2 = rvx * L.dx + rvz * L.dz;
          ux = dp2 * L.dx - rvx; uz = dp2 * L.dz - rvz;
        }
      } else {
        const invS = 1 / Math.max(dt, 1 / 120), wx = rvx - invS * px, wz = rvz - invS * pz, wl = Math.hypot(wx, wz) || EPS, nx = wx / wl, nz = wz / wl;
        L.dx = nz; L.dz = -nx;
        ux = (R * invS - wl) * nx; uz = (R * invS - wl) * nz;
      }
      L.px = vx + share * ux; L.pz = vz + share * uz;
    }
    const out = a.next, max = a.maxSpeed;
    const fail = lp2(lines, n, max, a.desired[0], a.desired[2], false, out);
    if (fail < n) lp3(lines, n, nw, fail, max, out, this.proj);
  }

  startLink(a, lk) {
    const L = lk.link, side = lk.side, from = a.position.slice(), to = (side === 0 ? L.endPoint : L.startPoint).slice();
    const ci = a.corridor.indexOf(L.ref);
    a.link = { link: L, side, from, to, t: 0, duration: Math.max(0.2, Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / a.maxSpeed), corridorIndex: ci, done: false, custom: false };
    a.velocity[0] = a.velocity[2] = 0;
    if (this.onLink && this.onLink(a, L, side, a.link) === true) a.link.custom = true;
  }
  stepLink(a, dt) {
    const k = a.link;
    if (!k.custom) {
      k.t += dt / k.duration;
      const u = Math.min(1, k.t), h = Math.max(0.3, Math.abs(k.to[1] - k.from[1]) * 0.5);
      for (let i = 0; i < 3; i++) a.position[i] = k.from[i] + (k.to[i] - k.from[i]) * u;
      a.position[1] += 4 * h * u * (1 - u) * (k.link.kind === 'ladder' ? 0 : 1);
      const dx = k.to[0] - k.from[0], dz = k.to[2] - k.from[2]; if (Math.hypot(dx, dz) > 0.1) a.yaw = Math.atan2(-dx, -dz) * 180 / Math.PI;
      if (u >= 1) k.done = true;
      a.sync();
    }
    if (k.done) this.endLink(a);
  }
  endLink(a) {
    const k = a.link; if (!k) return;
    a.link = null;
    a.position = k.to.slice();
    const exit = k.side === 0 ? k.link.endRef : k.link.startRef;
    a.ref = exit;
    const i = a.corridor.indexOf(k.link.ref);
    a.cornerKey = null; a.wallAt = null;
    if (i >= 0) { a.corridor = a.corridor.slice(i + 1); a.sides = a.sides.slice(i + 1); }
    if (!a.corridor.length || a.corridor[0] !== exit) { a.corridor.unshift(exit); a.sides.unshift(0); }
    a.sync();
  }
}

function mergeStart(path, sides, visited, a) {
  let fp = -1, fv = -1;
  for (let i = path.length - 1; i >= 0 && fp < 0; i--) for (let j = visited.length - 1; j >= 0; j--) if (path[i] === visited[j]) { fp = i; fv = j; break; }
  if (fp < 0) { a.sides = [0]; if (a.target) a.crowd.request(a); return [visited[visited.length - 1]]; }
  const head = [];
  for (let j = visited.length - 1; j > fv; j--) head.push(visited[j]);
  const out = head.concat(path.slice(fp));
  a.sides = new Array(head.length).fill(0).concat(sides.slice(fp));
  return out;
}

function lp1(lines, no, radius, ox, oz, dirOpt, out) {
  const L = lines[no], dot = L.px * L.dx + L.pz * L.dz, disc = dot * dot + radius * radius - (L.px * L.px + L.pz * L.pz);
  if (disc < 0) return false;
  const sq = Math.sqrt(disc);
  let tl = -dot - sq, tr = -dot + sq;
  for (let i = 0; i < no; i++) {
    const M = lines[i], den = L.dx * M.dz - L.dz * M.dx, num = M.dx * (L.pz - M.pz) - M.dz * (L.px - M.px);
    if (Math.abs(den) <= EPS) { if (num < 0) return false; continue; }
    const t = num / den;
    if (den >= 0) tr = Math.min(tr, t); else tl = Math.max(tl, t);
    if (tl > tr) return false;
  }
  let t;
  if (dirOpt) t = ox * L.dx + oz * L.dz > 0 ? tr : tl;
  else { t = L.dx * (ox - L.px) + L.dz * (oz - L.pz); if (t < tl) t = tl; else if (t > tr) t = tr; }
  out[0] = L.px + t * L.dx; out[2] = L.pz + t * L.dz;
  return true;
}
function lp2(lines, n, radius, ox, oz, dirOpt, out) {
  if (dirOpt) { out[0] = ox * radius; out[2] = oz * radius; }
  else { const l2 = ox * ox + oz * oz; if (l2 > radius * radius) { const l = Math.sqrt(l2); out[0] = (ox / l) * radius; out[2] = (oz / l) * radius; } else { out[0] = ox; out[2] = oz; } }
  for (let i = 0; i < n; i++) {
    const L = lines[i];
    if (L.dx * (L.pz - out[2]) - L.dz * (L.px - out[0]) > 0) {
      const sx = out[0], sz = out[2];
      if (!lp1(lines, i, radius, ox, oz, dirOpt, out)) { out[0] = sx; out[2] = sz; return i; }
    }
  }
  return n;
}
function lp3(lines, n, nw, begin, radius, out, proj) {
  let distance = 0;
  for (let i = Math.max(begin, nw); i < n; i++) {
    const Li = lines[i];
    if (Li.dx * (Li.pz - out[2]) - Li.dz * (Li.px - out[0]) <= distance) continue;
    let m = 0;
    for (let j = 0; j < nw; j++) { const P = proj[m++], Lj = lines[j]; P.px = Lj.px; P.pz = Lj.pz; P.dx = Lj.dx; P.dz = Lj.dz; }
    for (let j = nw; j < i; j++) {
      const Lj = lines[j], P = proj[m];
      const det = Li.dx * Lj.dz - Li.dz * Lj.dx;
      if (Math.abs(det) <= EPS) {
        if (Li.dx * Lj.dx + Li.dz * Lj.dz > 0) continue;
        P.px = 0.5 * (Li.px + Lj.px); P.pz = 0.5 * (Li.pz + Lj.pz);
      } else {
        const s = (Lj.dx * (Li.pz - Lj.pz) - Lj.dz * (Li.px - Lj.px)) / det;
        P.px = Li.px + s * Li.dx; P.pz = Li.pz + s * Li.dz;
      }
      let dx = Lj.dx - Li.dx, dz = Lj.dz - Li.dz; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      P.dx = dx; P.dz = dz; m++;
    }
    const sx = out[0], sz = out[2];
    if (lp2(proj, m, radius, -Li.dz, Li.dx, true, out) < m) { out[0] = sx; out[2] = sz; }
    distance = Li.dx * (Li.pz - out[2]) - Li.dz * (Li.px - out[0]);
  }
}

NavMesh.prototype.crowd = function (opts = {}) {
  const c = new Crowd(this, opts);
  (this.crowds || (this.crowds = [])).push(c);
  this.engine.crowds?.push(c);
  return c;
};
