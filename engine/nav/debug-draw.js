import { NULL_IDX, PORTAL, TILE_POLYS } from './navmesh.js';

const HUES = [0, 0, 30, 280, 205, 330, 55, 120, 15, 250, 90, 180];
const areaColor = (id, a) => id === 1 ? `rgba(40,200,170,${a})` : `hsla(${HUES[id % HUES.length]},85%,58%,${a})`;

export function drawNavmesh(nav, g, P, opts = {}) {
  const range = opts.range ?? 60, C = P.camera, lift = opts.lift ?? 0.06, s = nav.cfg.tileSize;
  const pts = [];
  g.lineJoin = 'round';
  for (const t of nav.tiles.values()) {
    const cx = (t.tx + 0.5) * s, cz = (t.tz + 0.5) * s;
    if (Math.hypot(cx - C[0], cz - C[2]) > range + s) continue;
    const nvp = t.nvp;
    for (let p = 0; p < t.npolys; p++) {
      const B = t.boxes, o = p * 6;
      if (Math.max(B[o] - C[0], 0, C[0] - B[o + 3]) > range || Math.max(B[o + 2] - C[2], 0, C[2] - B[o + 5]) > range) continue;
      pts.length = 0;
      let behind = false;
      for (let j = 0; j < nvp; j++) {
        const v = t.polys[p * nvp + j]; if (v === NULL_IDX) break;
        const q = P.point([t.verts[v * 3], t.verts[v * 3 + 1] + lift, t.verts[v * 3 + 2]]);
        if (!q) { behind = true; break; }
        pts.push(q);
      }
      if (behind || pts.length < 3) continue;
      g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.closePath();
      g.fillStyle = areaColor(t.areas[p], 0.26); g.fill();
      g.lineWidth = 1; g.strokeStyle = 'rgba(10,40,35,0.55)'; g.stroke();
      for (let j = 0; j < pts.length; j++) {
        const nb = t.neis[p * nvp + j];
        if (nb && !(nb & PORTAL)) continue;
        let color = 'rgba(255,70,50,0.95)';
        if (nb & PORTAL) color = t.links[p].some((l) => l.edge === j && l.tile !== t.id) ? 'rgba(90,170,255,0.8)' : 'rgba(255,170,40,0.95)';
        g.beginPath(); g.moveTo(pts[j][0], pts[j][1]); const k = (j + 1) % pts.length; g.lineTo(pts[k][0], pts[k][1]);
        g.lineWidth = nb & PORTAL ? 1.5 : 2.2; g.strokeStyle = color; g.stroke();
      }
    }
  }
  for (const l of nav.links) {
    const a = l.startPoint || l.start, b = l.endPoint || l.end, h = Math.max(0.6, Math.hypot(b[0] - a[0], b[2] - a[2]) * 0.25) + Math.max(0, b[1] - a[1]) * 0.5;
    if (Math.hypot(a[0] - C[0], a[2] - C[2]) > range * 1.5) continue;
    g.beginPath(); let started = false;
    for (let i = 0; i <= 16; i++) {
      const u = i / 16, q = P.point([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u + 4 * h * u * (1 - u) + lift, a[2] + (b[2] - a[2]) * u]);
      if (!q) { started = false; continue; }
      if (started) g.lineTo(q[0], q[1]); else { g.moveTo(q[0], q[1]); started = true; }
    }
    g.lineWidth = 2.5; g.strokeStyle = !l.attached ? 'rgba(150,150,150,0.9)' : l.enabled ? 'rgba(255,230,60,0.95)' : 'rgba(200,60,60,0.9)'; g.stroke();
    ring(g, P, a, 0.22, lift); ring(g, P, b, 0.22, lift);
  }
  for (const o of nav.obstacles) if (o.enabled) shapeOutline(g, P, o.shape, 'rgba(255,60,200,0.95)', lift);
  for (const v of nav.volumes) shapeOutline(g, P, v.shape, areaColor(v.shape.area, 0.95), lift);
  for (const path of nav.drawn || []) {
    const pts = path.points || path;
    g.beginPath(); let started = false;
    for (const p of pts) { const q = P.point([p[0], p[1] + lift * 3, p[2]]); if (!q) { started = false; continue; } if (started) g.lineTo(q[0], q[1]); else { g.moveTo(q[0], q[1]); started = true; } }
    g.lineWidth = 3; g.strokeStyle = path.status === 'partial' ? 'rgba(255,150,40,0.95)' : 'rgba(255,255,255,0.95)'; g.stroke();
    g.fillStyle = g.strokeStyle;
    for (const p of pts) { const q = P.point([p[0], p[1] + lift * 3, p[2]]); if (q) { g.beginPath(); g.arc(q[0], q[1], 3.5, 0, Math.PI * 2); g.fill(); } }
  }
  const STATE = { moving: 'rgba(255,255,255,0.95)', arrived: 'rgba(120,255,120,0.95)', waiting: 'rgba(120,180,255,0.95)', partial: 'rgba(255,160,40,0.95)', failed: 'rgba(255,50,50,0.95)', idle: 'rgba(200,200,200,0.8)' };
  for (const c of nav.crowds || []) {
    if (!c.debug) continue;
    for (const a of c.agents) {
      const p = a.position;
      if (Math.hypot(p[0] - C[0], p[2] - C[2]) > range) continue;
      g.lineWidth = 1.5; g.strokeStyle = a.link ? 'rgba(255,230,60,0.95)' : STATE[a.state] || STATE.idle;
      ring(g, P, p, a.radius, lift * 2, 12);
      const q0 = P.point([p[0], p[1] + lift * 2, p[2]]), q1 = P.point([p[0] + a.velocity[0] * 0.5, p[1] + lift * 2, p[2] + a.velocity[2] * 0.5]);
      if (q0 && q1) { g.beginPath(); g.moveTo(q0[0], q0[1]); g.lineTo(q1[0], q1[1]); g.stroke(); }
      if (opts.paths !== false && a.state === 'moving' && a.corners.length) {
        g.beginPath(); g.moveTo(q0 ? q0[0] : 0, q0 ? q0[1] : 0); let ok = !!q0;
        for (const k of a.corners) { const q = P.point([k[0], k[1] + lift * 2, k[2]]); if (!q) { ok = false; break; } g.lineTo(q[0], q[1]); }
        if (ok) { g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,0.35)'; g.stroke(); }
      }
    }
  }
  if (opts.extra) opts.extra(g, P);
}

export function ring(g, P, c, r, lift = 0.05, seg = 20) {
  g.beginPath(); let started = false;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2, q = P.point([c[0] + Math.cos(a) * r, c[1] + lift, c[2] + Math.sin(a) * r]);
    if (!q) { started = false; continue; }
    if (started) g.lineTo(q[0], q[1]); else { g.moveTo(q[0], q[1]); started = true; }
  }
  g.stroke();
}

function shapeOutline(g, P, s, color, lift) {
  const y = (s.ymin === -Infinity ? P.camera[1] - 1.6 : s.ymin) + lift + 0.02, pts = [];
  if (s.type === 'cylinder') for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; pts.push([s.x + Math.cos(a) * s.radius, y, s.z + Math.sin(a) * s.radius]); }
  else if (s.type === 'box') { const c = Math.cos(s.yaw), n = Math.sin(s.yaw); for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const x = lx * s.hx, z = lz * s.hz; pts.push([s.x + x * c + z * n, y, s.z - x * n + z * c]); } }
  else for (let i = 0; i < s.points.length; i += 2) pts.push([s.points[i], y, s.points[i + 1]]);
  const q = pts.map((p) => P.point(p));
  if (q.some((x) => !x)) return;
  g.beginPath(); g.moveTo(q[0][0], q[0][1]); for (let i = 1; i < q.length; i++) g.lineTo(q[i][0], q[i][1]); g.closePath();
  g.lineWidth = 2; g.strokeStyle = color; g.setLineDash([6, 4]); g.stroke(); g.setLineDash([]);
}
export { TILE_POLYS };
