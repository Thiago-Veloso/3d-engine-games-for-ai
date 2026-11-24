import { MeshDistance } from '../../tools/mesh/meshdist.js';
import { EXTRA } from '../../tools/mesh/mesh.js';
import { matrixOf } from '../render/batching.js';
import { m4 } from '../core/math.js';

const geometry = new WeakMap();
const r3 = (v) => +v.toFixed(3);

async function readBuffer(device, buffer, bytes) {
  const size = Math.ceil(bytes / 4) * 4, tmp = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = device.createCommandEncoder({ label: 'pick readback' });
  enc.copyBufferToBuffer(buffer, 0, tmp, 0, size);
  device.queue.submit([enc.finish()]);
  await tmp.mapAsync(GPUMapMode.READ);
  const out = tmp.getMappedRange().slice(0);
  tmp.unmap(); tmp.destroy();
  return out;
}

function geo(e, part) {
  const mesh = part.mesh;
  if (!geometry.has(mesh)) {
    geometry.set(mesh, (async () => {
      let data = part.data;
      if (!data) {
        const stride = 12 + (mesh.attributes || []).reduce((s, a) => s + (EXTRA[a] || 0), 0), d = e.renderer.device;
        const ib = new Uint32Array(await readBuffer(d, mesh.ib, mesh.indexCount * 4)), vb = new Float32Array(await readBuffer(d, mesh.vb, mesh.bytes - mesh.indexCount * 4));
        data = { vertices: vb, indices: ib, stride };
      }
      return { data, md: new MeshDistance(data) };
    })());
  }
  return geometry.get(mesh);
}

export function nameOf(named, asset) {
  if (named && named !== asset.name) return named;
  return asset.params?.name || asset.parts.find((p) => p.name)?.name || asset.parts[0]?.material?.spec?.name || named || String(asset.name || 'inline').split('/').pop();
}

export function objects(e) {
  const w = e.world, out = [];
  const push = (id, copy, asset, t) => {
    const M = matrixOf(t), b = asset.bounds, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < 8; i++) {
      const p = m4.point(M, [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]);
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
    }
    const s = t.scale ?? 1;
    out.push({ id, copy, asset, t, M, box: { min, max }, scale: typeof s === 'number' ? s : Math.max(...s), name: nameOf(w.get(id, 'name'), asset) });
  };
  for (const [id, t, m] of w.query('transform', 'model')) if (m.asset && !m.asset.released) push(id, null, m.asset, t);
  for (const [id, inst] of w.query('instances')) if (inst.asset && !inst.asset.released) inst.list.forEach((t, i) => { if (!t.removed) push(id, i, inst.asset, t); });
  return out;
}

function slab(box, o, d) {
  let lo = 0, hi = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-12) { if (o[k] < box.min[k] || o[k] > box.max[k]) return null; continue; }
    const a = (box.min[k] - o[k]) / d[k], b = (box.max[k] - o[k]) / d[k];
    lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
  }
  return hi >= lo ? lo : null;
}
const dirTo = (M, d) => [M[0] * d[0] + M[4] * d[1] + M[8] * d[2], M[1] * d[0] + M[5] * d[1] + M[9] * d[2], M[2] * d[0] + M[6] * d[1] + M[10] * d[2]];

export function rayFromPixel(e, x, y, { width, height } = {}) {
  const c = e.camera, w = width || e.canvas.width, h = height || e.canvas.height;
  const inv = m4.invert(m4.mul(m4.perspective(c.viewFov ? c.viewFov() : c.fov, w / h, c.near || 0.1, 1e5), m4.lookAt([0, 0, 0], c.forward())));
  const nx = ((x + 0.5) / w) * 2 - 1, ny = 1 - ((y + 0.5) / h) * 2, a = m4.point(inv, [nx, ny, 0]), b = m4.point(inv, [nx, ny, 1]);
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d);
  return { origin: c.position.slice(), dir: d.map((v) => v / l) };
}

export async function pickRay(e, origin, dir, { list = objects(e), maxDist = 1e5, skinned = true } = {}) {
  const cand = [];
  for (const o of list) { const t = slab(o.box, origin, dir); if (t !== null && t < maxDist) cand.push([t, o]); }
  cand.sort((a, b) => a[0] - b[0]);
  let best = null;
  for (const [t0, o] of cand) {
    if (best && t0 > best.t) break;
    const Minv = m4.invert(o.M), lo = m4.point(Minv, origin), ld = dirTo(Minv, dir);
    for (const p of o.asset.parts) {
      if (p.skinned && !skinned) continue;
      const g = await geo(e, p), h = g.md.ray(lo[0], lo[1], lo[2], ld[0], ld[1], ld[2], best ? best.t : maxDist);
      if (h && (!best || h.t < best.t)) {
        const n = dirTo(o.M, h.normal), nl = Math.hypot(...n) || 1;
        best = { t: h.t, o, part: p, triangle: h.triangle, normal: n.map((v) => v / nl), data: g.data };
      }
    }
  }
  if (e.heightAt) {
    let prev = 0;
    for (let t = 0.5, step = 0.5; t < Math.min(maxDist, best ? best.t : 4000); t += step, step *= 1.02) {
      const p = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
      if (p[1] <= e.heightAt(p[0], p[2])) {
        let a = prev, b = t;
        for (let k = 0; k < 24; k++) { const m = (a + b) / 2, q = [origin[0] + dir[0] * m, origin[1] + dir[1] * m, origin[2] + dir[2] * m]; if (q[1] <= e.heightAt(q[0], q[2])) b = m; else a = m; }
        if (!best || b < best.t - 1e-3) best = { t: b, terrain: true };
        break;
      }
      prev = t;
    }
  }
  return best ? describe(e, best, origin, dir) : null;
}

function describe(e, hit, origin, dir) {
  const point = origin.map((v, k) => r3(v + dir[k] * hit.t));
  if (hit.terrain && !hit.o) return { entity: null, name: 'terrain', asset: 'terrain', point, distance: r3(hit.t), terrain: true };
  const o = hit.o, p = hit.part, spec = p.material?.spec || {}, g = hit.data?.groups;
  const group = g && g.names.length > 1 ? g.names[g.ids[hit.triangle]] : null;
  return { entity: o.id, name: o.name, asset: String(o.asset.name || 'inline'), ...(o.copy !== null ? { copy: o.copy } : {}), part: p.name || g?.names?.[0] || null, ...(group ? { group } : {}),
    material: spec.name || null, point, normal: hit.normal.map(r3), distance: r3(hit.t), triangle: hit.triangle, lod: lodOf(e, o, p), ...(p.skinned ? { skinned: true } : {}),
    ...(spec.alphaTest > 0 ? { alphaTest: spec.alphaTest } : {}) };
}

function lodOf(e, o, p) {
  const r = e.renderer, mesh = p.mesh, levels = (mesh.lods?.length || 0) + 1;
  if (!mesh.lods) return { level: 0, levels, triangles: mesh.triangles };
  if (r.lodForce != null) { const k = Math.min(r.lodForce, mesh.lods.length); return { level: k, levels, triangles: k ? mesh.lods[k - 1].triangles : mesh.triangles, forced: true }; }
  const b = mesh.bounds, c = m4.point(o.M, [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2]), rad = b.radius ?? Math.hypot(...b.max.map((v, k) => v - b.min[k])) / 2;
  const cam = e.camera.position, near = Math.max(0, Math.hypot(cam[0] - c[0], cam[1] - c[1], cam[2] - c[2]) - rad * o.scale);
  const pxPerRad = (r.h / 2) / Math.tan((r.fov || 1.1) / 2), limit = 1 / r.q.lodScale;
  let level = 0, tris = mesh.triangles;
  if (near > 0) mesh.lods.forEach((l, i) => { if (l.error !== undefined ? l.error * (pxPerRad * o.scale / near) <= limit : near > l.distance * rad * r.q.lodScale) { level = i + 1; tris = l.triangles; } });
  return { level, levels, triangles: tris };
}

export async function pickPixel(e, x, y, opts = {}) {
  const { origin, dir } = rayFromPixel(e, x, y, opts);
  const r = await pickRay(e, origin, dir, opts);
  return r ? { pixel: [x, y], ...r } : null;
}

export async function labels(e, project, { width, height, max = 40, minPx = 14, parts = false, spacing = 36 } = {}) {
  const w = width || e.canvas.width, h = height || e.canvas.height, list = objects(e), c = e.camera.position;
  const r = e.renderer, pxPerRad = (h / 2) / Math.tan((e.camera.viewFov ? e.camera.viewFov() : e.camera.fov) / 2), seen = new Map();
  const cand = [];
  for (const o of list) {
    const ctr = o.box.min.map((v, k) => (v + o.box.max[k]) / 2), rad = Math.hypot(...o.box.max.map((v, k) => v - o.box.min[k])) / 2;
    const dist = Math.hypot(c[0] - ctr[0], c[1] - ctr[1], c[2] - ctr[2]), px = dist > rad ? (rad / dist) * pxPerRad : 1e4;
    if (px < minPx || o.name === 'terrain') continue;
    const s = project(ctr, { width: w, height: h });
    if (!s || s[0] < 0 || s[1] < 0 || s[0] >= w || s[1] >= h) continue;
    cand.push({ o, s, px, ctr });
  }
  cand.sort((a, b) => b.px - a.px);
  const out = [];
  for (const { o, s, ctr } of cand.slice(0, max * 4)) {
    if (out.length >= max) break;
    const pts = [s, ...[[0.25, 0.5], [0.75, 0.5], [0.5, 0.3], [0.5, 0.7]].map(([u, v]) => project([o.box.min[0] + (o.box.max[0] - o.box.min[0]) * u, o.box.min[1] + (o.box.max[1] - o.box.min[1]) * v, (o.box.min[2] + o.box.max[2]) / 2], { width: w, height: h }))].filter((p) => p && p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h);
    for (const p of pts) {
      const hit = await pickPixel(e, Math.floor(p[0]), Math.floor(p[1]), { width: w, height: h, list });
      if (!hit || hit.entity !== o.id || (hit.copy ?? null) !== o.copy) continue;
      if (out.some((l) => Math.hypot(l.x - p[0], l.y - p[1]) < spacing)) break;
      const key = o.id + ':' + o.copy + (parts ? ':' + (hit.group || hit.part) : '');
      if (seen.has(key)) break;
      seen.set(key, true);
      out.push({ x: Math.round(p[0]), y: Math.round(p[1]), text: (hit.name || hit.asset) + (parts && (hit.group || hit.part) && (hit.group || hit.part) !== hit.name ? ' / ' + (hit.group || hit.part) : ''),
        entity: hit.entity, ...(hit.copy !== undefined ? { copy: hit.copy } : {}), asset: hit.asset, part: hit.group || hit.part, material: hit.material, lod: hit.lod.level, distance: hit.distance });
      void ctr; void r;
      break;
    }
  }
  return out;
}

export function drawLabels(g, list, x0 = 0, y0 = 0, w = Infinity) {
  g.save();
  g.font = '12px system-ui'; g.textBaseline = 'middle';
  const boxes = [];
  for (const l of list) {
    const tw = g.measureText(l.text).width + 10, th = 17;
    let bx = l.x + 8, by = l.y - 22;
    if (bx + tw > w) bx = l.x - 8 - tw;
    for (let k = 0; k < 12 && boxes.some((b) => bx < b[0] + b[2] && bx + tw > b[0] && by < b[1] + b[3] && by + th > b[1]); k++) by += th + 2;
    boxes.push([bx, by, tw, th]);
    g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 3; g.beginPath(); g.moveTo(x0 + l.x, y0 + l.y); g.lineTo(x0 + bx, y0 + by + th / 2); g.stroke();
    g.strokeStyle = '#ffd34d'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x0 + l.x, y0 + l.y); g.lineTo(x0 + bx, y0 + by + th / 2); g.stroke();
    g.fillStyle = '#ffd34d'; g.beginPath(); g.arc(x0 + l.x, y0 + l.y, 3, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(x0 + bx, y0 + by, tw, th); g.fillStyle = '#fff'; g.fillText(l.text, x0 + bx + 5, y0 + by + th / 2 + 1);
  }
  g.restore();
}
