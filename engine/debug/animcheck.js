import { PS } from '../animation/skeleton.js';
import { matrixOf } from '../render/batching.js';
import { m4 } from '../core/math.js';
import { scene as sceneObjects } from './audit.js';
import { MeshDistance } from '../../tools/mesh/meshdist.js';

export const ANIMCHECK_THRESHOLDS = {
  sinkCm: 1.5,
  floatCm: 2,
  slideCm: 2,
  selfPenCm: 1.5,
  worldPenCm: 2,
  toolBodyPenCm: 1,
  toolWorldPenCm: 3,
  toolDetachCm: 3,
  gripCm: 3,
  bladeDeg: 30,
  headMissCm: 10,
  kneeBackDeg: 3,
  elbowBackDeg: 8,
  kneeMaxDeg: 160,
  elbowMaxDeg: 155,
  footTwistDeg: 30,
  footYawDeg: 45,
  neckYawDeg: 75,
  neckPitchDeg: 50,
  spineTwistDeg: 45,
  flipDeg: 60,
  popRatio: 2.5,
  popDegS: 300,
  popMs: 0.4,
  rootJumpCm: 4,
  standSpineDeg: 20,
  actSpineDeg: 40,
  sitSpineDeg: 15,
  seatGapCm: 3,
  faceDeg: 25,
  boundsCm: 1,
  rateCm: 3,
  ratePathCm: 10,
  refDeg: 20,
};

const CHECKS = ['ground', 'slide', 'self', 'world', 'tool', 'limits', 'pops', 'posture', 'visibility', 'rates', 'reference'];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const flat = (a) => unit([a[0], 0, a[2]]);
const DEG = 180 / Math.PI;
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) * DEG;
const yawBetween = (a, b) => { const x = flat(a), y = flat(b); return Math.atan2(x[0] * y[2] - x[2] * y[0], dot(x, y)) * DEG; };
const r1 = (v) => +v.toFixed(1), r2 = (v) => +v.toFixed(2), r3 = (v) => +v.toFixed(3);
const pt = (M, p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]];
const dir = (M, d) => [M[0] * d[0] + M[4] * d[1] + M[8] * d[2], M[1] * d[0] + M[5] * d[1] + M[9] * d[2], M[2] * d[0] + M[6] * d[1] + M[10] * d[2]];

function segPoint(p, a, b) {
  const ab = sub(b, a), l2 = dot(ab, ab), t = l2 > 1e-12 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return add(a, mul(ab, t));
}
function segSeg(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2), a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s, t;
  if (a < 1e-12 && e < 1e-12) return [p1, p2];
  if (a < 1e-12) { s = 0; t = Math.max(0, Math.min(1, f / e)); }
  else {
    const c = dot(d1, r);
    if (e < 1e-12) { t = 0; s = Math.max(0, Math.min(1, -c / a)); }
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-12 ? Math.max(0, Math.min(1, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.max(0, Math.min(1, -c / a)); } else if (t > 1) { t = 1; s = Math.max(0, Math.min(1, (b - c) / a)); }
    }
  }
  return [add(p1, mul(d1, s)), add(p2, mul(d2, t))];
}

function pickAnimator(e, entity) {
  const list = [...(e.skeletal?.list.values() || [])];
  if (!list.length) throw new Error('animcheck: no skeletal character in the scene');
  if (entity === undefined || entity === null || entity === '') return list[0];
  if (typeof entity === 'number' || /^\d+$/.test(String(entity))) { const a = e.skeletal.list.get(Number(entity)); if (a) return a; }
  const nameOf = (x) => String(e.world.get(x.entity, 'name') || ''), assetOf = (x) => String(e.world.get(x.entity, 'model')?.asset?.name || '').split('/').pop().replace(/\.js$/, '');
  const a = list.find((x) => nameOf(x) === entity) || list.find((x) => assetOf(x) === entity) || list.find((x) => nameOf(x).includes(entity));
  if (!a) throw new Error(`animcheck: no character "${entity}" (characters: ${list.map((x) => `${x.entity} ${nameOf(x)}`).join(', ')})`);
  return a;
}

const SIDE = [[/(^|[._\s-])(l|left)$|^(l|left)[._\s-]|left/i, 'L'], [/(^|[._\s-])(r|right)$|^(r|right)[._\s-]|right/i, 'R']];
function sideOf(n) { for (const [re, s] of SIDE) if (re.test(n)) return s; return ''; }
function bare(n) { return n.toLowerCase().replace(/(^|[._\s-])(l|r|left|right)$/, '').replace(/^(l|r|left|right)[._\s-]/, '').replace(/left|right/, ''); }
const ROLE_RE = {
  hips: /^(hips|pelvis|hip)$/, spine: /^spine$|spine0?1?$|^abdomen/, chest: /chest|spine0?2$|upperchest|thorax/, neck: /neck/, head: /^head$|head$/,
  thigh: /thigh|upleg|upperleg/, shin: /shin|calf|lowerleg|^leg$|knee/, foot: /foot|ankle/, toe: /toe|ball/,
  shoulder: /shoulder|clavicle/, upperarm: /upperarm|uparm|^arm$/, forearm: /forearm|lowerarm|elbow/, hand: /^hand$|wrist/,
};
export function rigRoles(s, override = {}) {
  const roles = {};
  const topMost = (pred) => { for (let j = 0; j < s.count; j++) if (pred(s.names[j]) && !(s.parents[j] >= 0 && pred(s.names[s.parents[j]]))) return j; return -1; };
  for (const [role, re] of Object.entries(ROLE_RE)) {
    const sided = ['thigh', 'shin', 'foot', 'toe', 'shoulder', 'upperarm', 'forearm', 'hand'].includes(role);
    for (const sd of sided ? ['L', 'R'] : ['']) {
      const j = topMost((n) => re.test(bare(n)) && sideOf(n) === sd);
      if (j >= 0) roles[role + sd] = j;
    }
  }
  if (roles.spine === roles.chest) delete roles.chest;
  for (const [k, v] of Object.entries(override)) { const j = s.joint(v); if (j >= 0) roles[k] = j; }
  return roles;
}

function skinVerts(a) {
  const s = a.skeleton, asset = a.asset, out = [];
  out.tris = [];
  if (!asset) return out;
  for (const p of asset.parts) {
    const d = p.data;
    if (!d || !d.vertices) continue;
    const S = d.stride || 12, attrs = d.attributes || [];
    let off = 12, jo = -1, wo = -1;
    for (const k of attrs) { if (k === 'joints') jo = off; if (k === 'weights') wo = off; off += { tangent: 4, uv2: 2, joints: 4, weights: 4 }[k] || 0; }
    const rigid = p.joint !== undefined && p.joint !== null ? s.joint(p.joint) : -1;
    for (let i = 0; i < d.vertices.length; i += S) {
      let j = rigid, w = 1;
      const inf = [];
      if (jo >= 0 && wo >= 0) { w = 0; for (let k = 0; k < 4; k++) { const wk = d.vertices[i + wo + k], jk = s.paletteJoints[d.vertices[i + jo + k] | 0]; if (wk > 0) inf.push([jk, wk]); if (wk > w) { w = wk; j = jk; } } }
      else if (j >= 0) inf.push([j, 1]);
      out.push({ p: [d.vertices[i], d.vertices[i + 1], d.vertices[i + 2]], j: j === undefined ? -1 : j, w, inf });
    }
    const base = out.length - d.vertices.length / S;
    if (d.indices) for (let t = 0; t < d.indices.length; t += 3) out.tris.push([base + d.indices[t], base + d.indices[t + 1], base + d.indices[t + 2]]);
  }
  return out;
}

function bodyModel(a, roles) {
  const s = a.skeleton, verts = skinVerts(a), groups = new Map();
  const ibm = (j) => { const k = Array.prototype.indexOf.call(s.paletteJoints, j); return k >= 0 ? s.ibm.subarray(k * 16, k * 16 + 16) : m4.invert(m4.trs([s.restModel[j * PS], s.restModel[j * PS + 1], s.restModel[j * PS + 2]], [s.restModel[j * PS + 3], s.restModel[j * PS + 4], s.restModel[j * PS + 5], s.restModel[j * PS + 6]])); };
  for (const v of verts) { if (v.w < 0.5) continue; if (!groups.has(v.j)) groups.set(v.j, []); groups.get(v.j).push(v.p); }
  const capsules = [];
  for (const [j, P] of groups) {
    if (P.length < 12) continue;
    const c = P.reduce((m, p) => add(m, p), [0, 0, 0]).map((x) => x / P.length);
    const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const p of P) { const q = sub(p, c); for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) C[r * 3 + k] += q[r] * q[k]; }
    let ax = [0.3, 1, 0.2];
    for (let it = 0; it < 24; it++) ax = unit([C[0] * ax[0] + C[1] * ax[1] + C[2] * ax[2], C[3] * ax[0] + C[4] * ax[1] + C[5] * ax[2], C[6] * ax[0] + C[7] * ax[1] + C[8] * ax[2]]);
    const proj = P.map((p) => dot(sub(p, c), ax)).sort((x, y) => x - y), lo = proj[Math.floor(proj.length * 0.04)], hi = proj[Math.floor(proj.length * 0.96)];
    const A0 = add(c, mul(ax, lo)), B0 = add(c, mul(ax, hi));
    const d = P.map((p) => len(sub(p, segPoint(p, A0, B0)))).sort((x, y) => x - y), r = d[Math.floor(d.length * 0.5)];
    const shrink = Math.min(r, (hi - lo) / 2 - 0.005);
    const A = add(A0, mul(ax, Math.max(0, shrink))), B = add(B0, mul(ax, -Math.max(0, shrink)));
    const I = ibm(j);
    const tris = [], idx = new Map(), pos = [];
    const vid = (k) => { if (!idx.has(k)) { idx.set(k, pos.length / 3); pos.push(...pt(I, verts[k].p)); } return idx.get(k); };
    for (const t of verts.tris) if (t.every((k) => verts[k].j === j && verts[k].w >= 0.5)) tris.push(vid(t[0]), vid(t[1]), vid(t[2]));
    const loc = P.filter((_, k) => k % Math.max(1, Math.ceil(P.length / 90)) === 0).map((p) => pt(I, p));
    let md = null;
    capsules.push({ j, name: s.names[j], a: pt(I, A), b: pt(I, B), r, rest: [A, B], loc, I, get md() { return md || (md = tris.length >= 12 ? new MeshDistance({ positions: Float32Array.from(pos), indices: Uint32Array.from(tris) }) : null); } });
  }
  const soles = {};
  for (const side of ['L', 'R']) {
    const js = [roles['foot' + side], roles['toe' + side]].filter((x) => x !== undefined);
    if (!js.length) continue;
    const footSet = new Set(js);
    for (let j = 0; j < s.count; j++) { let p = s.parents[j]; while (p >= 0) { if (js.includes(p)) { footSet.add(j); break; } p = s.parents[p]; } }
    const P = verts.filter((v) => footSet.has(v.j) && v.w >= 0.5);
    if (P.length < 4) continue;
    const minY = Math.min(...P.map((v) => v.p[1]));
    soles[side] = P.filter((v) => v.p[1] < minY + 0.012).map((v) => ({ j: v.j, inf: v.inf.map(([jk, wk]) => ({ j: jk, w: wk, p: pt(ibm(jk), v.p) })) }));
    soles[side].restMin = minY;
  }
  const hops = (x, y) => {
    const up = (j) => { const l = []; while (j >= 0) { l.push(j); j = s.parents[j]; } return l; };
    const A = up(x), B = up(y);
    for (let i = 0; i < A.length; i++) { const k = B.indexOf(A[i]); if (k >= 0) return i + k; }
    return 99;
  };
  const pairs = [];
  for (let i = 0; i < capsules.length; i++) for (let k = i + 1; k < capsules.length; k++) {
    if (hops(capsules[i].j, capsules[k].j) <= 2) continue;
    const [p, q] = segSeg(capsules[i].rest[0], capsules[i].rest[1], capsules[k].rest[0], capsules[k].rest[1]);
    const A = capsules[i], B = capsules[k], IA = m4.invert(A.I), IB = m4.invert(B.I);
    const restPen = (X, IX, Y) => { if (!Y.md) return 0; let m = 0; for (const v of X.loc) { const b = pt(Y.I, pt(IX, v)), d = Y.md.distance(b[0], b[1], b[2]); if (-d > m) m = -d; } return m; };
    pairs.push({ i, k, rest: Math.max(0, capsules[i].r + capsules[k].r - len(sub(p, q))), restMesh: Math.max(restPen(A, IA, B), restPen(B, IB, A)) });
  }
  return { capsules, soles, pairs, hops };
}

function jointWorlds(a, out) {
  const s = a.skeleton, M = a.model, T = a.toWorld, tmp = new Float32Array(16);
  for (let j = 0; j < s.count; j++) {
    const o = j * PS;
    m4.trs([M[o], M[o + 1], M[o + 2]], [M[o + 3], M[o + 4], M[o + 5], M[o + 6]], [M[o + 7], M[o + 8], M[o + 9]], tmp);
    m4.mul(T, tmp, out.subarray(j * 16, j * 16 + 16));
  }
  return out;
}
const jp = (W, j) => [W[j * 16 + 12], W[j * 16 + 13], W[j * 16 + 14]];
const jm = (W, j) => W.subarray(j * 16, j * 16 + 16);

function restFrames(a, forward) {
  const s = a.skeleton, f = [], u = [];
  for (let j = 0; j < s.count; j++) {
    const o = j * PS, q = [s.restModel[o + 3], s.restModel[o + 4], s.restModel[o + 5], s.restModel[o + 6]], iq = [-q[0], -q[1], -q[2], q[3]];
    const R = m4.trs([0, 0, 0], iq, 1);
    f.push(dir(R, forward)); u.push(dir(R, [0, 1, 0]));
  }
  return { f, u };
}

function stepper(e, a) {
  return (dt) => {
    e.input.update(dt);
    const C = e.clock;
    C.advance(dt);
    e.world.update(dt, e.renderer.time, C);
    if (e.controller && e.player.enabled) e.controller.update(C.dtFor('controller', dt), e.input, e);
    if (a.pending || a.acc > 0) { a.update(a.acc || 0); a.acc = 0; }
  };
}

function statesOf(a) {
  const list = [];
  for (const L of a.order) for (const st of L.states) {
    if (st.target <= 0 && st.weight < 0.05) continue;
    const names = st.blend ? st.blend.map((b) => b.clip.name) : [st.clip.name];
    const phase = st.blend ? st.phase % 1 : st.clip.duration ? (st.loop ? (st.time / st.clip.duration) % 1 : Math.min(1, st.time / st.clip.duration)) : 0;
    list.push({ layer: L.name, names, phase, weight: st.weight * (L.weight ?? 1), params: st.blend ? a.params[st.param] : null, blend: st.blend || null });
  }
  return list;
}
function blendShare(st, name) {
  if (!st.blend) return 1;
  const pts = st.blend.map((b) => ({ name: b.clip.name, v: typeof b.at === 'number' ? b.at : 0 })), v = st.params;
  if (typeof v !== 'number') return 1 / pts.length;
  pts.sort((x, y) => x.v - y.v);
  if (v <= pts[0].v) return pts[0].name === name ? 1 : 0;
  if (v >= pts[pts.length - 1].v) return pts[pts.length - 1].name === name ? 1 : 0;
  for (let i = 0; i < pts.length - 1; i++) if (v >= pts[i].v && v <= pts[i + 1].v) { const u = (v - pts[i].v) / ((pts[i + 1].v - pts[i].v) || 1); return pts[i].name === name ? 1 - u : pts[i + 1].name === name ? u : 0; }
  return 0;
}

function objectsNear(ctx, box) {
  return ctx.solid.filter((o) => {
    const b = o.boxNow || o.box;
    return b.max[0] > box[0] && b.min[0] < box[3] && b.max[1] > box[1] && b.min[1] < box[4] && b.max[2] > box[2] && b.min[2] < box[5];
  });
}
const RAYS = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
function enclosed(md, x, y, z) {
  let votes = 0;
  for (const d of RAYS) { const h = md.ray(x, y, z, d[0] || 1e-9, d[1] || 1e-9, d[2] || 1e-9); if (h && h.normal[0] * d[0] + h.normal[1] * d[1] + h.normal[2] * d[2] > 0) votes++; }
  return votes >= 4;
}
function signedInto(o, p) {
  let best = Infinity, part = null;
  const L = m4.point(o.MinvNow || o.Minv, p);
  for (const pr of o.parts) {
    if (pr.skip || !pr.geo) continue;
    let d = pr.geo.md.distance(L[0], L[1], L[2]) * o.scale;
    if (d < 0 && !enclosed(pr.geo.md, L[0], L[1], L[2])) d = -d;
    if (d < best) { best = d; part = pr.name; }
  }
  return { d: best, part };
}

export async function animCheck(e, api, opts = {}) {
  const T = { ...ANIMCHECK_THRESHOLDS, ...(opts.thresholds || {}) };
  const specMod = opts.spec ? await import(opts.spec) : { default: {} };
  const spec = specMod.default || specMod;
  const stage = opts.stage || 'default';
  const checks = new Set(opts.checks || CHECKS);
  const a = pickAnimator(e, opts.entity ?? spec.entity), s = a.skeleton, w = e.world, tr = w.get(a.entity, 'transform');
  a.asset = a.asset || w.get(a.entity, 'model')?.asset;
  const forward = spec.forward || [0, 0, 1];
  const roles = rigRoles(s, spec.rig || {});
  const body = bodyModel(a, roles), rest = restFrames(a, forward);
  const wasRunning = e.running, wasLod = a.lod; e.running = false; a.lod = false; a.rate = 1;
  const step = stepper(e, a);
  const ctx = {
    scene: e.scene, engine: e, anim: a, id: a.entity, stage, query: new URLSearchParams(location.search), fps: 60,
    async step(seconds) { const n = Math.round(seconds * ctx.fps); for (let i = 0; i < n; i++) { step(1 / ctx.fps); await null; } },
    position() { return tr.position.slice(); },
    nearest(assetName, filter) {
      let best = null, bd = Infinity;
      for (const [id, t, m] of w.query('transform', 'model')) {
        const n = String(m.asset?.name || '').split('/').pop().replace(/\.js$/, '');
        if (n !== assetName || (filter && !filter(id, t, m))) continue;
        const d = Math.hypot(t.position[0] - tr.position[0], t.position[2] - tr.position[2]);
        if (d < bd) { bd = d; best = { id, position: t.position.slice(), asset: m.asset, distance: d }; }
      }
      return best;
    },
    time: 0, later: [],
    at(seconds, fn) { ctx.later.push([seconds, fn]); ctx.later.sort((x, y) => x[0] - y[0]); },
    groundAt(x, z, y = Infinity) { const g = e.player.groundAt(x, z, y); return Number.isFinite(g) && g > -1e8 ? g : null; },
  };
  const runLater = () => { while (ctx.later.length && ctx.later[0][0] <= ctx.time + 1e-9) ctx.later.shift()[1](ctx); };
  const toolsOf = () => (spec.tools ? spec.tools(ctx) : []).map((t) => {
    const asset = w.get(t.entity, 'model')?.asset, pts = [];
    if (asset) for (const p of asset.parts) { const d = p.data; if (!d) continue; const S = d.stride || 12, stepV = Math.max(1, Math.ceil(d.vertices.length / S / 160)); for (let i = 0; i < d.vertices.length; i += S * stepV) pts.push([d.vertices[i], d.vertices[i + 1], d.vertices[i + 2]]); }
    const handJoints = new Set();
    for (const h of t.hands || []) { const j = s.joint(h); if (j < 0) continue; for (let k = 0; k < s.count; k++) { let p = k; while (p >= 0 && p !== j) p = s.parents[p]; if (p === j) handJoints.add(k); } }
    return { ...t, pts, handJoints };
  });
  if (spec.prepare) await spec.prepare(ctx);
  let snap = null;
  try { snap = e.state.snapshot(); } catch (err) { snap = null; }
  const restore = async () => { if (snap) { e.state.restore(snap); e.skeletal.flush(); a.update(0); } if (spec.reset) await spec.reset(ctx); };
  const objCtx = sceneObjects(e);
  const ignore = new Set(spec.ignore || []);
  const selfIds = new Set([a.entity]);
  objCtx.solid = objCtx.solid.filter((o) => !ignore.has(o.asset.split(' ')[0]) && o.box.max[1] - o.box.min[1] > 0.12);

  const actionNames = opts.actions || Object.keys(spec.actions || {}).filter((n) => !spec.actions[n].stages || spec.actions[n].stages.includes(stage));
  const results = [];
  const rates = opts.rates || [12, 30, 60, 144];
  const main = 60;

  const measure = async (act, fps, record) => {
    await restore();
    ctx.fps = fps; ctx.time = 0; ctx.later = [];
    const started = act.start ? await act.start(ctx) : null;
    const tools = toolsOf();
    for (const t of tools) selfIds.add(t.entity);
    const seconds = started?.seconds || act.seconds || 6, n = Math.round(seconds * fps), dt = 1 / fps;
    const frames = [], raw = [], calib = {};
    const W = new Float32Array(s.count * 16);
    let impact = [];
    const off = a.on(act.impact || spec.impact || 'impact', () => impact.push(true));
    const hit = (check, key, i, value, limit, msg, extra = {}) => raw.push({ check, key, i, t: r3(i / fps), value: r2(value), limit, msg, ...extra });
    const localQ = new Float32Array(s.count * 4), prevQ = new Float32Array(s.count * 4);
    const fl = (j) => { const M = jm(W, j); return unit(dir(M, rest.f[j])); };
    const ul = (j) => { const M = jm(W, j); return unit(dir(M, rest.u[j])); };
    const capW = (c) => { const M = jm(W, c.j); return [pt(M, c.a), pt(M, c.b)]; };
    const em0 = matrixOf(tr), sc = Math.hypot(em0[0], em0[1], em0[2]) || 1;
    for (let i = 0; i <= n; i++) {
      if (i > 0) step(dt);
      ctx.time = i / fps; runLater();
      await null;
      jointWorlds(a, W);
      const t = i / fps, em = matrixOf(tr);
      const mode = (act.mode || spec.mode)?.(ctx) || 'move';
      const target = act.target ? act.target(ctx) : started?.target || null;
      const seat = act.seat ? act.seat(ctx) : started?.seat || null;
      const st = statesOf(a);
      const f = { i, t, W: W.slice(), ent: [em[12], em[13], em[14]], yaw: Math.atan2(em[8], em[10]), mode, target, seat, states: st, sig: st.filter((x) => x.weight > 0.3).map((x) => x.layer + ':' + x.names.join('+')).join(' '), tools: tools.map((x) => ({ M: matrixOf(w.get(x.entity, 'transform')), held: !!x.held?.(ctx) })), contact: {}, impact: impact.length > 0 };
      impact = [];
      for (let j = 0; j < s.count; j++) { const o = j * PS; localQ[j * 4] = a.pose[o + 3]; localQ[j * 4 + 1] = a.pose[o + 4]; localQ[j * 4 + 2] = a.pose[o + 5]; localQ[j * 4 + 3] = a.pose[o + 6]; }
      f.q = localQ.slice();
      if (record) frames.push(f);
      let finite = true;
      for (let k = 0; k < W.length; k++) if (!Number.isFinite(W[k])) { finite = false; break; }
      if (!finite) { hit('visibility', 'nan', i, 1, 0, 'joint transforms are not finite (NaN): the character vanishes'); prevQ.set(localQ); continue; }
      const caps = body.capsules.map(capW);
      const hips = roles.hips ?? 0, fwd = flat(fl(hips)), up = [0, 1, 0];

      if (checks.has('ground')) for (const side of ['L', 'R']) {
        const sole = body.soles[side]; if (!sole) continue;
        const foot = roles['foot' + side];
        let low = Infinity, at = null;
        const sp = sole.map((q) => { const p = [0, 0, 0], ws = q.inf.reduce((m, x) => m + x.w, 0) || 1; for (const x of q.inf) { const r = pt(jm(W, x.j), x.p); p[0] += r[0] * x.w / ws; p[1] += r[1] * x.w / ws; p[2] += r[2] * x.w / ws; } if (p[1] < low) { low = p[1]; at = p; } return p; });
        const g = ctx.groundAt(at[0], at[2], at[1] + 0.6);
        const c = foot !== undefined ? a.contact(s.names[foot]) : null;
        f.contact[side] = { planted: c !== null && c !== undefined ? c >= 0.5 : g !== null && low - g < 0.03, sole: at, pts: sp, ground: g, low, source: c !== null && c !== undefined ? 'clip' : 'detected' };
        if (i === 0 && g !== null) calib[side] = r1((low - g) * 100);
        if (g === null || mode === 'sit') continue;
        if (g - low > T.sinkCm / 100) hit('ground', 'sink.' + side, i, (g - low) * 100, T.sinkCm, `${s.names[foot] || 'foot ' + side} sinks ${r1((g - low) * 100)} cm into the ground`, { point: at });
        if (f.contact[side].planted && low - g > T.floatCm / 100) hit('ground', 'float.' + side, i, (low - g) * 100, T.floatCm, `${s.names[foot] || 'foot ' + side} floats ${r1((low - g) * 100)} cm above the ground while planted`, { point: at });
      }

      if (checks.has('self')) for (const pr of body.pairs) {
        const A = body.capsules[pr.i], B = body.capsules[pr.k], [p, q] = segSeg(caps[pr.i][0], caps[pr.i][1], caps[pr.k][0], caps[pr.k][1]);
        const broad = (A.r + B.r) * sc - len(sub(p, q)) - pr.rest * sc;
        if (broad <= 0) continue;
        const deep = (X, Y) => { if (!Y.md) return { d: broad, at: mul(add(p, q), 0.5) }; const MX = jm(W, X.j), IY = m4.invert(jm(W, Y.j)); let m = 0, at = null, cnt = 0; for (const v of X.loc) { const w0 = pt(MX, v), b = pt(IY, w0), d = -Y.md.distance(b[0], b[1], b[2]) * sc; if (d > T.selfPenCm / 100) cnt++; if (d > m) { m = d; at = w0; } } return { d: cnt >= 2 ? m : 0, at }; };
        const da = deep(A, B), db = deep(B, A), best = da.d >= db.d ? da : db, pen = Math.min(broad, best.d - pr.restMesh * sc);
        if (pen > T.selfPenCm / 100) hit('self', A.name + '|' + B.name, i, pen * 100, T.selfPenCm, `${A.name} passes ${r1(pen * 100)} cm into ${B.name}`, { point: best.at || mul(add(p, q), 0.5), segs: [caps[pr.i], caps[pr.k]] });
      }

      const tsp = [];
      if (checks.has('world') || checks.has('tool')) {
        const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        for (const c of caps) for (const p of c) for (let k = 0; k < 3; k++) { box[k] = Math.min(box[k], p[k] - 0.25); box[k + 3] = Math.max(box[k + 3], p[k] + 0.25); }
        f.tools.forEach((tf, ti) => { const P = tools[ti].pts.map((p) => pt(tf.M, p)); tsp.push(P); for (const p of P) for (let k = 0; k < 3; k++) { box[k] = Math.min(box[k], p[k]); box[k + 3] = Math.max(box[k + 3], p[k]); } });
        const near = objectsNear(objCtx, box).filter((o) => !selfIds.has(o.id));
        for (const o of near) { if (o.t) { const M = matrixOf(o.t); o.MinvNow = m4.invert(M); } }
        if (checks.has('world')) for (const o of near) {
          let worst = 0, wp = null, wc = null, part = null;
          body.capsules.forEach((c, ci) => {
            for (const u of [0, 0.5, 1]) {
              const p = add(caps[ci][0], mul(sub(caps[ci][1], caps[ci][0]), u)), r = signedInto(o, p), pen = c.r * sc - r.d;
              if (pen > worst) { worst = pen; wp = p; wc = c.name; part = r.part; }
            }
          });
          if (worst > T.worldPenCm / 100) hit('world', wc + '|' + o.name, i, worst * 100, T.worldPenCm, `${wc} passes ${r1(worst * 100)} cm into ${o.name}${part && part !== o.name ? ' (' + part + ')' : ''}`, { point: wp, object: o.name });
        }
        if (checks.has('tool')) tools.forEach((tool, ti) => {
          const P = tsp[ti], tf = f.tools[ti];
          let worst = 0, wp = null, wc = null, gap = Infinity;
          body.capsules.forEach((c, ci) => {
            const skipHand = tf.held && tool.handJoints.has(c.j);
            let inv = null;
            for (const p of P) {
              const d = len(sub(p, segPoint(p, caps[ci][0], caps[ci][1]))) - c.r * sc;
              gap = Math.min(gap, d);
              if (skipHand || d >= 0) continue;
              let pen = -d;
              if (c.md) { inv = inv || m4.invert(jm(W, c.j)); const b = pt(inv, p); pen = Math.min(pen, -c.md.distance(b[0], b[1], b[2]) * sc); }
              if (pen > worst) { worst = pen; wp = p; wc = c.name; }
            }
          });
          if (worst > T.toolBodyPenCm / 100) hit('tool', tool.name + '.body|' + wc, i, worst * 100, T.toolBodyPenCm, `${tool.name}${tf.held ? ' (held)' : ''} passes ${r1(worst * 100)} cm into ${wc}`, { point: wp });
          if (!tf.held && gap > T.toolDetachCm / 100) hit('tool', tool.name + '.detached', i, gap * 100, T.toolDetachCm, `${tool.name} (not held) floats ${r1(gap * 100)} cm off the body`, { point: pt(tf.M, tool.head || [0, 0, 0]) });
          if (tf.held && tool.handle) {
            const ha = pt(tf.M, tool.handle[0]), hb = pt(tf.M, tool.handle[1]);
            for (const h of (typeof tool.grip === 'function' ? tool.grip(ctx) : tool.grip) || tool.hands || []) {
              const j = s.joint(h); if (j < 0) continue;
              const p = jp(W, j), d = len(sub(p, segPoint(p, ha, hb)));
              if (d > T.gripCm / 100) hit('tool', tool.name + '.grip.' + h, i, d * 100, T.gripCm, `${tool.name} handle is ${r1(d * 100)} cm from ${h}: not in the hand`, { point: p });
            }
          }
          for (const o of near) {
            let worst2 = 0, wp2 = null;
            for (const p of P) { const r = signedInto(o, p); if (-r.d > worst2) { worst2 = -r.d; wp2 = p; } }
            if (worst2 > T.toolWorldPenCm / 100) hit('tool', tool.name + '.world|' + o.name, i, worst2 * 100, T.toolWorldPenCm, `${tool.name} passes ${r1(worst2 * 100)} cm into ${o.name}`, { point: wp2 });
          }
          if (tf.held && f.impact && tool.head && target) {
            const head = pt(tf.M, tool.head), edge = unit(dir(tf.M, tool.edge || [0, 0, 1]));
            let aim = target.point ? sub(target.point, head) : null, miss = aim ? len(aim) : null;
            const tobj = target.entity !== undefined ? objCtx.objects.find((o) => o.id === target.entity) : null;
            if (tobj) { const r = signedInto(tobj, head); miss = Math.max(0, r.d); const n = tobj.parts.find((p) => p.geo && !p.skip)?.geo.md.lastNormal; if (n) aim = mul(dir(matrixOf(tobj.t), [n[0], n[1], n[2]]), -1); }
            if (aim) {
              const ang = tool.symmetric ? Math.min(angle(edge, aim), angle(mul(edge, -1), aim)) : angle(edge, aim);
              if (ang > T.bladeDeg) hit('tool', tool.name + '.facing', i, ang, T.bladeDeg, `${tool.name} head faces ${Math.round(ang)} deg away from the target at impact`, { point: head });
            }
            if (miss !== null && miss > T.headMissCm / 100) hit('tool', tool.name + '.miss', i, miss * 100, T.headMissCm, `${tool.name} head is ${r1(miss * 100)} cm from the target at impact`, { point: head });
          }
        });
      }

      if (checks.has('limits')) {
        for (const side of ['L', 'R']) {
          for (const [A, B, C, kind] of [[roles['thigh' + side], roles['shin' + side], roles['foot' + side], 'knee'], [roles['upperarm' + side], roles['forearm' + side], roles['hand' + side], 'elbow']]) {
            if (A === undefined || B === undefined || C === undefined) continue;
            const pa = jp(W, A), pb = jp(W, B), pc = jp(W, C), u = unit(sub(pb, pa)), v = unit(sub(pc, pb)), flex = angle(u, v);
            const fold = sub(v, mul(u, dot(v, u))), front = fl(A);
            const sign = len(fold) > 1e-4 ? dot(unit(fold), front) : 0, back = kind === 'knee' ? sign > 0.35 : sign < -0.35;
            const limBack = kind === 'knee' ? T.kneeBackDeg : T.elbowBackDeg, limMax = kind === 'knee' ? T.kneeMaxDeg : T.elbowMaxDeg;
            if (back && flex > limBack) hit('limits', kind + '.' + side + '.backward', i, flex, limBack, `${kind} ${side} bends the wrong way by ${Math.round(flex)} deg`, { point: pb });
            if (flex > limMax) hit('limits', kind + '.' + side + '.max', i, flex, limMax, `${kind} ${side} folds ${Math.round(flex)} deg, past what a body can`, { point: pb });
          }
          const foot = roles['foot' + side], shin = roles['shin' + side];
          if (foot !== undefined && shin !== undefined) {
            const ff = fl(foot), sf = fl(shin);
            const tw = Math.abs(yawBetween(sf, ff)), yb = Math.abs(yawBetween(fwd, ff));
            if (tw > T.footTwistDeg) hit('limits', 'foot.' + side + '.twist', i, tw, T.footTwistDeg, `foot ${side} twisted ${Math.round(tw)} deg against the knee`, { point: jp(W, foot) });
            if (yb > T.footYawDeg) hit('limits', 'foot.' + side + '.yaw', i, yb, T.footYawDeg, `foot ${side} points ${Math.round(yb)} deg away from the body's facing`, { point: jp(W, foot) });
          }
        }
        const head = roles.head, neckBase = roles.chest ?? roles.spine;
        if (head !== undefined && neckBase !== undefined) {
          const hf = fl(head), cf = fl(neckBase), cu = ul(neckBase), yawD = Math.abs(yawBetween(cf, hf));
          const pitch = Math.abs(Math.asin(Math.max(-1, Math.min(1, dot(hf, cu)))) - Math.asin(Math.max(-1, Math.min(1, dot(cf, cu))))) * DEG;
          if (yawD > T.neckYawDeg) hit('limits', 'neck.yaw', i, yawD, T.neckYawDeg, `head turned ${Math.round(yawD)} deg from the chest`, { point: jp(W, head) });
          if (pitch > T.neckPitchDeg) hit('limits', 'neck.pitch', i, pitch, T.neckPitchDeg, `head pitched ${Math.round(pitch)} deg from the chest`, { point: jp(W, head) });
        }
        if (roles.chest !== undefined) {
          const twist = Math.abs(yawBetween(fwd, fl(roles.chest)));
          if (twist > T.spineTwistDeg) hit('limits', 'spine.twist', i, twist, T.spineTwistDeg, `chest twisted ${Math.round(twist)} deg from the hips`, { point: jp(W, roles.chest) });
        }
        if (i > 0) for (let j = 0; j < s.count; j++) {
          const d = Math.abs(localQ[j * 4] * prevQ[j * 4] + localQ[j * 4 + 1] * prevQ[j * 4 + 1] + localQ[j * 4 + 2] * prevQ[j * 4 + 2] + localQ[j * 4 + 3] * prevQ[j * 4 + 3]);
          const ang = 2 * Math.acos(Math.min(1, d)) * DEG;
          if (ang > T.flipDeg) hit('limits', s.names[j] + '.flip', i, ang, T.flipDeg, `${s.names[j]} turns ${Math.round(ang)} deg in one frame (a flip)`, { point: jp(W, j) });
        }
      }
      prevQ.set(localQ);

      if (checks.has('posture')) {
        const top = roles.neck ?? roles.chest ?? roles.head, spineA = top !== undefined ? angle(sub(jp(W, top), jp(W, hips)), up) : 0;
        const lim = mode === 'sit' ? T.sitSpineDeg : mode === 'act' ? T.actSpineDeg : T.standSpineDeg;
        if (mode !== 'transition' && spineA > lim) hit('posture', 'spine.' + mode, i, spineA, lim, `spine leans ${Math.round(spineA)} deg from vertical while ${mode === 'sit' ? 'seated' : mode === 'act' ? 'acting' : 'standing or moving'}`, { point: jp(W, top) });
        if (mode === 'sit' && seat) {
          let low = Infinity, lp = null;
          for (const name of ['hips', 'thighL', 'thighR']) {
            const ci = body.capsules.findIndex((c) => c.j === roles[name]); if (ci < 0) continue;
            for (const u of [0, 0.25, 0.5]) { const p = add(caps[ci][0], mul(sub(caps[ci][1], caps[ci][0]), u)); const y = p[1] - body.capsules[ci].r * sc; if (y < low) { low = y; lp = p; } }
          }
          const gap = low - seat[1];
          if (Math.abs(gap) > T.seatGapCm / 100) hit('posture', 'seat.gap', i, Math.abs(gap) * 100, T.seatGapCm, gap > 0 ? `seated body floats ${r1(gap * 100)} cm above the seat` : `seated body sinks ${r1(-gap * 100)} cm into the seat`, { point: lp });
        }
        if (mode === 'act' && target) {
          const tp = target.point || (target.entity !== undefined ? w.get(target.entity, 'transform')?.position : null);
          if (tp) { const d = Math.abs(yawBetween(fwd, sub(tp, jp(W, hips)))); if (d > T.faceDeg) hit('posture', 'facing', i, d, T.faceDeg, `body faces ${Math.round(d)} deg away from the target while acting`, { point: jp(W, hips) }); }
        }
      }

      if (checks.has('visibility')) {
        const sk = a.bounds, c = pt(em, sk.center), rad = sk.radius * sc;
        let out = 0, op = null;
        caps.forEach((cp, ci) => { for (const p of cp) { const o = len(sub(p, c)) + body.capsules[ci].r * sc - rad; if (o > out) { out = o; op = p; } } });
        if (out > T.boundsCm / 100) hit('visibility', 'bounds', i, out * 100, T.boundsCm, `body reaches ${r1(out * 100)} cm outside its culling bounds: it can vanish at the screen edge`, { point: op });
        if (spec.camera !== false && act.camera !== false) {
          const cam = e.camera, aspect = (e.canvas?.width || 16) / (e.canvas?.height || 9);
          const pts = [jp(W, hips), roles.head !== undefined ? jp(W, roles.head) : c];
          const inView = pts.some((p) => { const q = cam.project(p, aspect); return q && Math.abs(q[0]) <= 1 && Math.abs(q[1]) <= 1; });
          if (!inView) hit('visibility', 'offscreen', i, 1, 0, 'character is outside the game camera view', { point: c, gameCamera: true });
        }
      }
    }
    off();
    for (const t of tools) selfIds.delete(t.entity);
    return { frames, raw, seconds, fps, n, calib };
  };

  const post = (run) => {
    const { frames, raw, fps } = run;
    if (checks.has('slide')) for (const side of ['L', 'R']) {
      let i = 0;
      while (i < frames.length) {
        const c = frames[i].contact[side];
        if (!c?.planted || frames[i].mode === 'sit') { i++; continue; }
        let j = i; while (j + 1 < frames.length && frames[j + 1].contact[side]?.planted) j++;
        let max = 0, at = i, net = 0;
        const f0 = roles['foot' + side] !== undefined ? jp(frames[i].W, roles['foot' + side]) : frames[i].contact[side].sole;
        for (let k = i + 1; k <= j; k++) {
          const fk = roles['foot' + side] !== undefined ? jp(frames[k].W, roles['foot' + side]) : frames[k].contact[side].sole;
          net = Math.max(net, Math.hypot(fk[0] - f0[0], fk[2] - f0[2]));
          const A = frames[k - 1].contact[side], B = frames[k].contact[side], gA = A.ground ?? A.low, gB = B.ground ?? B.low, moves = [];
          for (let v = 0; v < B.pts.length; v++) if (A.pts[v][1] - gA < 0.012 && B.pts[v][1] - gB < 0.012) moves.push(Math.hypot(B.pts[v][0] - A.pts[v][0], B.pts[v][2] - A.pts[v][2]));
          if (moves.length) { moves.sort((x, y) => x - y); max += moves[0]; if (moves[0] > 0.0005) at = k; }
        }
        if (max > T.slideCm / 100) raw.push({ check: 'slide', key: 'slide.' + side, i: at, t: r3(at / fps), value: r1(max * 100), limit: T.slideCm, msg: `foot ${side} skates ${r1(max * 100)} cm on the ground while planted (${r2(i / fps)}-${r2(j / fps)} s, ankle drifts ${r1(net * 100)} cm)`, point: frames[at].contact[side].sole, from: r3(i / fps), to: r3(j / fps) });
        i = j + 1;
      }
    }
    if (checks.has('pops')) {
      const n = frames.length, sp = (j) => frames.map((f, i) => {
        if (!i) return 0;
        const q = f.q, p = frames[i - 1].q, d = Math.abs(q[j * 4] * p[j * 4] + q[j * 4 + 1] * p[j * 4 + 1] + q[j * 4 + 2] * p[j * 4 + 2] + q[j * 4 + 3] * p[j * 4 + 3]);
        return 2 * Math.acos(Math.min(1, d)) * DEG * fps;
      });
      const transitionNear = (i) => { for (let k = Math.max(1, i - Math.round(0.15 * fps)); k <= Math.min(n - 1, i + Math.round(0.15 * fps)); k++) if (frames[k].sig !== frames[k - 1].sig) return `${frames[k - 1].sig || 'nothing'} -> ${frames[k].sig || 'nothing'}`; return null; };
      for (let j = 0; j < s.count; j++) {
        const v = sp(j);
        for (let i = 2; i < n - 1; i++) {
          const nb = Math.max(v[i - 1], v[i + 1]);
          if (v[i] > T.popRatio * nb && v[i] - nb > T.popDegS) {
            const tr2 = transitionNear(i);
            raw.push({ check: 'pops', key: s.names[j] + '.pop', i, t: r3(i / fps), value: Math.round(v[i]), limit: T.popDegS, msg: `${s.names[j]} snaps at ${Math.round(v[i])} deg/s (neighbours ${Math.round(nb)})${tr2 ? ' at a transition ' + tr2 : ''}`, point: jp(frames[i].W, j), transition: tr2 });
          }
        }
      }
      const tracked = [roles.hips, roles.head, roles.handL, roles.handR, roles.footL, roles.footR].filter((x) => x !== undefined);
      for (const j of tracked) {
        const v = frames.map((f, i) => (i ? len(sub(jp(f.W, j), jp(frames[i - 1].W, j))) * fps : 0));
        for (let i = 2; i < n - 1; i++) { const nb = Math.max(v[i - 1], v[i + 1]); if (v[i] > T.popRatio * nb + 0.1 && v[i] - nb > T.popMs) { const tr2 = transitionNear(i); raw.push({ check: 'pops', key: s.names[j] + '.jump', i, t: r3(i / fps), value: r2(v[i]), limit: T.popMs, msg: `${s.names[j]} jumps at ${r2(v[i])} m/s (neighbours ${r2(nb)})${tr2 ? ' at a transition ' + tr2 : ''}`, point: jp(frames[i].W, j), transition: tr2 }); } }
      }
      const ev = frames.map((f, i) => (i ? len(sub(f.ent, frames[i - 1].ent)) : 0));
      for (let i = 2; i < n - 1; i++) { const nb = Math.max(ev[i - 1], ev[i + 1]); if (ev[i] > T.popRatio * nb + 0.002 && ev[i] - nb > T.rootJumpCm / 100) raw.push({ check: 'pops', key: 'root.jump', i, t: r3(i / fps), value: r1(ev[i] * 100), limit: T.rootJumpCm, msg: `character root jumps ${r1(ev[i] * 100)} cm in one frame`, point: frames[i].ent }); }
    }
  };

  const group = (raw, fps) => {
    const by = new Map();
    for (const r of raw.sort((x, y) => x.i - y.i)) {
      const k = r.check + '|' + r.key, list = by.get(k) || [];
      const last = list[list.length - 1];
      if (last && r.i - last.lastI <= Math.max(2, Math.round(0.05 * fps))) { last.lastI = r.i; last.to = r.t; if (r.value > last.value) Object.assign(last, { value: r.value, t: r.t, i: r.i, msg: r.msg, point: r.point, segs: r.segs }); last.frames++; }
      else list.push({ ...r, from: r.from ?? r.t, to: r.to ?? r.t, lastI: r.i, frames: 1 });
      by.set(k, list);
    }
    return [...by.values()].flat().map((x) => { const { lastI, ...rest } = x; return { ...rest, severity: r2(x.limit ? x.value / x.limit : 9) }; }).sort((x, y) => y.severity - x.severity);
  };

  const referencePass = (act, run) => {
    const ref = act.reference;
    if (!ref || !checks.has('reference')) return null;
    const clips = [].concat(ref.clips || ref.clip);
    const pairs = [['hips', 'chest'], ['chest', 'neck'], ['neck', 'head'], ...['L', 'R'].flatMap((x) => [['upperarm' + x, 'forearm' + x], ['forearm' + x, 'hand' + x], ['thigh' + x, 'shin' + x], ['shin' + x, 'foot' + x], ['foot' + x, 'toe' + x]])]
      .filter(([p, c]) => roles[p] !== undefined && roles[c] !== undefined).map(([p, c]) => [roles[p], roles[c]]);
    const keys = [];
    const rows = [];
    for (const f of run.frames) {
      let best = null;
      for (const st of f.states) for (const nm of st.names) if (clips.includes(nm)) { const wgt = st.weight * blendShare(st, nm); if (wgt > 0.6 && (!best || wgt > best.w)) best = { clip: nm, phase: st.phase, w: wgt }; }
      if (!best) continue;
      const R = ref.joints(best.clip, best.phase, ctx);
      if (!R) continue;
      const names = s.names, P = {};
      for (let j = 0; j < s.count; j++) P[names[j]] = jp(f.W, j);
      const rightC = roles.thighR !== undefined && roles.thighL !== undefined ? sub(P[names[roles.thighR]], P[names[roles.thighL]]) : [1, 0, 0];
      const rightR = R[names[roles.thighR]] && R[names[roles.thighL]] ? sub(R[names[roles.thighR]], R[names[roles.thighL]]) : [1, 0, 0];
      const fc = flat(cross([0, 1, 0], rightC)), fr = flat(cross([0, 1, 0], rightR)), yaw = Math.atan2(fr[0], fr[2]) - Math.atan2(fc[0], fc[2]);
      const hipsN = names[roles.hips], legC = roles.footL !== undefined ? len(sub(P[names[roles.thighL]], P[names[roles.shinL]])) + len(sub(P[names[roles.shinL]], P[names[roles.footL]])) : 1;
      const legR = R[names[roles.thighL]] && R[names[roles.shinL]] && R[names[roles.footL]] ? len(sub(R[names[roles.thighL]], R[names[roles.shinL]])) + len(sub(R[names[roles.shinL]], R[names[roles.footL]])) : legC;
      const k = legC / (legR || 1), cy = Math.cos(yaw), sy = Math.sin(yaw), o = R[hipsN] || Object.values(R)[0];
      const A = {};
      for (const [nm, p] of Object.entries(R)) { const d = mul(sub(p, o), k); A[nm] = add(P[hipsN], [cy * d[0] - sy * d[2], d[1], sy * d[0] + cy * d[2]]); }
      const diffs = {};
      for (const [j, c] of pairs) { const a1 = names[j], c1 = names[c]; if (!A[a1] || !A[c1] || len(sub(P[c1], P[a1])) < 0.02) continue; diffs[a1 + '>' + c1] = angle(sub(P[c1], P[a1]), sub(A[c1], A[a1])); }
      rows.push({ i: f.i, clip: best.clip, phase: best.phase, diffs, aligned: A });
    }
    if (!rows.length) return { matched: 0, clips };
    const byBone = {};
    for (const r of rows) for (const [b, d] of Object.entries(r.diffs)) { const x = byBone[b] || (byBone[b] = { max: 0, sum: 0, n: 0, at: null }); x.sum += d; x.n++; if (d > x.max) { x.max = d; x.at = r; } }
    const bones = Object.entries(byBone).map(([b, x]) => ({ bone: b, maxDeg: r1(x.max), meanDeg: r1(x.sum / x.n), atPhase: r2(x.at.phase), clip: x.at.clip, t: r3(x.at.i / run.fps), i: x.at.i })).sort((p, q) => q.meanDeg - p.meanDeg);
    for (const b of bones) if (b.meanDeg > T.refDeg || b.maxDeg > T.refDeg * 2) run.raw.push({ check: 'reference', key: b.bone, i: b.i, t: b.t, value: Math.max(b.meanDeg, b.maxDeg / 2), limit: T.refDeg, msg: `${b.bone} differs from the reference by ${b.meanDeg} deg on average, ${b.maxDeg} deg at phase ${b.atPhase} of ${b.clip}`, point: jp(run.frames[b.i].W, s.joint(b.bone.split('>')[0])) });
    const phases = ref.phases || [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875];
    for (const ph of phases) {
      let pick = null, bd = Infinity;
      for (const r of rows) { const d = Math.min(Math.abs(r.phase - ph), 1 - Math.abs(r.phase - ph)); if (d < bd) { bd = d; pick = r; } }
      if (pick && bd < 0.08) keys.push({ phase: ph, i: pick.i, clip: pick.clip, at: r2(pick.phase), worst: Object.entries(pick.diffs).sort((p, q) => q[1] - p[1]).slice(0, 3).map(([b, d]) => `${b} ${Math.round(d)}`), row: pick });
    }
    return { matched: rows.length, clips, bones: bones.slice(0, 12), keys };
  };

  for (const name of actionNames) {
    const act = spec.actions?.[name];
    if (!act) { results.push({ action: name, stage, error: `no action "${name}" in the spec` }); continue; }
    const t0 = performance.now();
    try {
      const run = await measure(act, main, true);
      post(run);
      const ref = referencePass(act, run);
      const events = group(run.raw, main);
      const byRate = {}, rateEvents = [];
      const keyset = new Set(events.map((x) => x.check + '|' + x.key));
      const sample = (fr, fps) => { const out = []; const every = fps / 6; for (let i = 0; i < fr.length; i += every) { const f = fr[Math.round(i)]; if (!f) break; const inv = m4.invert(m4.trs(f.ent, [0, Math.sin(f.yaw / 2), 0, Math.cos(f.yaw / 2)], 1)); out.push({ ent: f.ent, J: [roles.hips, roles.head, roles.handL, roles.handR, roles.footL, roles.footR].filter((x) => x !== undefined).map((j) => m4.point(inv, jp(f.W, j))) }); } return out; };
      const base = sample(run.frames, main);
      let control = null;
      if (checks.has('rates')) {
        const again = await measure(act, main, true), smp = sample(again.frames, main), m = Math.min(base.length, smp.length);
        let d = 0; for (let i = 0; i < m; i++) base[i].J.forEach((p, k) => { d = Math.max(d, len(sub(p, smp[i].J[k]))); });
        control = r1(d * 100);
        if (d * 100 > T.rateCm) rateEvents.push({ check: 'rates', key: 'replay', t: 0, value: control, limit: T.rateCm, severity: r2(control / T.rateCm), msg: `two runs at 60 fps from the same start differ by ${control} cm: the action is not reproducible (state outside the snapshot and the spec's reset), so the rate comparison below is not trustworthy` });
      }
      if (checks.has('rates')) for (const fps of rates.filter((r) => r !== main)) {
        const r2run = await measure(act, fps, true);
        post(r2run);
        const ev = group(r2run.raw, fps);
        const smp = sample(r2run.frames, fps), m = Math.min(base.length, smp.length);
        let maxD = 0, maxP = 0, at = 0;
        for (let i = 0; i < m; i++) { maxP = Math.max(maxP, len(sub(base[i].ent, smp[i].ent))); base[i].J.forEach((p, k) => { const d = len(sub(p, smp[i].J[k])); if (d > maxD) { maxD = d; at = i / 6; } }); }
        byRate[fps] = { replayCm: control, events: ev.length, poseDiffCm: r1(maxD * 100), pathDiffCm: r1(maxP * 100), at: r2(at) };
        if (maxD * 100 > T.rateCm) rateEvents.push({ check: 'rates', key: 'pose.' + fps, t: r2(at), value: r1(maxD * 100), limit: T.rateCm, severity: r2(maxD * 100 / T.rateCm), msg: `pose at ${fps} fps differs from 60 fps by ${r1(maxD * 100)} cm (at ${r2(at)} s)`, fps });
        if (maxP * 100 > T.ratePathCm) rateEvents.push({ check: 'rates', key: 'path.' + fps, t: r2(at), value: r1(maxP * 100), limit: T.ratePathCm, severity: r2(maxP * 100 / T.ratePathCm), msg: `character path at ${fps} fps drifts ${r1(maxP * 100)} cm from 60 fps`, fps });
        for (const x of ev) if (!keyset.has(x.check + '|' + x.key)) { keyset.add(x.check + '|' + x.key); rateEvents.push({ ...x, fps, msg: x.msg + ` (only at ${fps} fps)` }); }
      }
      const all = [...group(run.raw, main), ...rateEvents].sort((x, y) => y.severity - x.severity);
      const trace = opts.trace ? run.frames.filter((f, k) => k % (opts.traceEvery || 1) === 0).map((f) => ({ t: r3(f.t), mode: f.mode, sig: f.sig, ent: f.ent.map(r3), feet: Object.fromEntries(Object.entries(f.contact).map(([k, c]) => [k, { planted: c.planted, low: r3(c.low), ground: c.ground === null ? null : r3(c.ground), sole: c.sole.map(r3) }])), joints: Object.fromEntries([].concat(opts.trace).filter((n) => s.joint(n) >= 0).map((n) => [n, jp(f.W, s.joint(n)).map(r3)])) })) : undefined;
      results.push({ action: name, stage, trace, seconds: run.seconds, frames: run.frames.length, soleAtStartCm: run.calib, issues: all, byRate, reference: ref, ms: Math.round(performance.now() - t0), _run: run, _act: act });
    } catch (err) {
      results.push({ action: name, stage, error: String(err && err.stack || err) });
    }
  }

  const sheets = {};
  if (opts.sheet !== false) {
    const [cw, ch] = opts.cell || [300, 300];
    const cam = e.camera, saved = { position: cam.position.slice(), yaw: cam.yaw, pitch: cam.pitch, zoom: cam.zoom, projection: cam.projection, orthoSize: cam.orthoSize, near: cam.near, far: cam.far, fov: cam.fov };
    const prevSize = e.renderer.fixedSize; e.renderer.fixedSize = [cw, ch];
    const grab = document.createElement('canvas'); grab.width = cw; grab.height = ch;
    const gg = grab.getContext('2d', { willReadFrequently: true });
    let settled = false;
    const shoot = async () => {
      if (!settled) { await e.renderer.settleExposure(() => e.render()); settled = true; }
      await e.renderer.renderPaced(() => e.render(), Math.max(3, e.renderer.settleFrames()) - 1);
      e.render();
      const c = document.createElement('canvas'); c.width = cw; c.height = ch;
      c.getContext('2d').drawImage(e.canvas, 0, 0, cw, ch);
      return c;
    };
    const proj = (p) => { const q = cam.project(p, cw / ch); return q ? [(q[0] * 0.5 + 0.5) * cw, (0.5 - q[1] * 0.5) * ch] : null; };
    const issueCells = [], refCells = [];
    const maxPer = opts.shotsPerAction ?? 3;
    for (const r of results) {
      if (r.error) continue;
      const seen = new Set(), firsts = [], rest2 = [];
      for (const x of r.issues.filter((y) => y.i !== undefined && !y.fps)) (seen.has(x.check) ? rest2 : (seen.add(x.check), firsts)).push(x);
      const shots = [...firsts, ...rest2].slice(0, maxPer).map((x) => ({ kind: 'issue', i: x.i, issue: x }));
      for (const k of r.reference?.keys || []) shots.push({ kind: 'ref', i: k.i, key: k });
      if (!shots.length) continue;
      shots.sort((p, q) => p.i - q.i);
      await restore();
      ctx.fps = main; ctx.time = 0; ctx.later = [];
      if (r._act.start) await r._act.start(ctx);
      let at = 0;
      const W = new Float32Array(s.count * 16);
      for (const sh of shots) {
        while (at < sh.i) { step(1 / main); at++; ctx.time = at / main; runLater(); await null; }
        jointWorlds(a, W);
        const hipsP = jp(W, roles.hips ?? 0), fwd = flat(dir(jm(W, roles.hips ?? 0), rest.f[roles.hips ?? 0])), right = cross([0, 1, 0], fwd);
        const gameView = sh.issue?.gameCamera;
        if (!gameView) {
          cam.projection = 'perspective'; cam.zoom = 1; cam.fov = 40 / DEG;
          const ht = (body.capsules.length ? Math.max(...body.capsules.map((c) => pt(jm(W, c.j), c.a)[1])) : hipsP[1] * 2) - tr.position[1];
          if (sh.kind === 'ref') { const mid = [hipsP[0], tr.position[1] + ht * 0.52, hipsP[2]], d = (ht * 0.62) / Math.tan(20 / DEG); api.setCamera({ position: add(mid, mul(right, -d)), target: mid }); cam.near = Math.max(0.1, d - 1.1); }
          else { const p = sh.issue.point || hipsP, mid = [hipsP[0] * 0.5 + p[0] * 0.5, (tr.position[1] + ht * 0.5) * 0.7 + p[1] * 0.3, hipsP[2] * 0.5 + p[2] * 0.5], d = (ht * 0.64) / Math.tan(20 / DEG), v = unit(add(mul(right, -1), mul(fwd, 0.45))); api.setCamera({ position: add(mid, add(mul(v, d), [0, 0.15, 0])), target: mid }); cam.near = Math.max(0.1, d - 1.0); }
        }
        const img = await shoot(), g = img.getContext('2d');
        g.lineCap = 'round';
        if (sh.kind === 'issue') {
          const x = sh.issue, q = x.point ? proj(x.point) : null;
          for (const sg of x.segs || []) { const a0 = proj(sg[0]), b0 = proj(sg[1]); if (a0 && b0) { g.strokeStyle = '#ff3b3b'; g.lineWidth = 3; g.beginPath(); g.moveTo(a0[0], a0[1]); g.lineTo(b0[0], b0[1]); g.stroke(); } }
          if (q) { g.strokeStyle = '#ff2020'; g.lineWidth = 3; g.beginPath(); g.arc(q[0], q[1], 14, 0, 7); g.stroke(); }
          if (x.point && (x.check === 'ground' || x.check === 'slide' || x.key === 'seat.gap')) {
            const gy = x.check === 'posture' ? null : ctx.groundAt(x.point[0], x.point[2], x.point[1] + 0.6);
            if (gy !== null) { const a0 = proj(add([x.point[0], gy, x.point[2]], mul(fwd, -0.35))), b0 = proj(add([x.point[0], gy, x.point[2]], mul(fwd, 0.35))); if (a0 && b0) { g.strokeStyle = '#3cf0ff'; g.lineWidth = 2; g.setLineDash([6, 4]); g.beginPath(); g.moveTo(a0[0], a0[1]); g.lineTo(b0[0], b0[1]); g.stroke(); g.setLineDash([]); } }
          }
          issueCells.push({ img, check: x.check, severity: x.severity, title: `${r.stage} / ${r.action}  ${x.t} s  ${x.check}`, text: x.msg, limit: `x${x.severity} of limit ${x.limit}` });
        } else {
          const k = sh.key, A = k.row.aligned, names = s.names;
          const P = {}; for (let j = 0; j < s.count; j++) P[names[j]] = jp(W, j);
          for (const [b, d] of Object.entries(k.row.diffs)) {
            const [pa, pc] = b.split('>'), a0 = proj(A[pa]), c0 = proj(A[pc]), a1 = proj(P[pa]), c1 = proj(P[pc]);
            if (a0 && c0) { g.strokeStyle = 'rgba(80,220,255,0.95)'; g.lineWidth = 3; g.beginPath(); g.moveTo(a0[0], a0[1]); g.lineTo(c0[0], c0[1]); g.stroke(); }
            if (a1 && c1) { g.strokeStyle = d > T.refDeg ? '#ff3030' : d > T.refDeg / 2 ? '#ffd43b' : 'rgba(255,255,255,0.9)'; g.lineWidth = d > T.refDeg ? 4 : 2; g.beginPath(); g.moveTo(a1[0], a1[1]); g.lineTo(c1[0], c1[1]); g.stroke(); }
          }
          refCells.push({ img, action: r.action, stage: r.stage, phase: k.phase, title: `${r.action} ${k.clip} phase ${k.at}`, text: k.worst.join(', ') });
        }
      }
    }
    const labelH = 46;
    const compose = (cells, cols) => {
      const rows = Math.ceil(cells.length / cols), sheet = document.createElement('canvas');
      sheet.width = cols * cw; sheet.height = 30 + rows * (ch + labelH);
      const g = sheet.getContext('2d'); g.fillStyle = '#121212'; g.fillRect(0, 0, sheet.width, sheet.height);
      return { sheet, g };
    };
    if (issueCells.length) {
      issueCells.sort((p, q) => q.severity - p.severity);
      const seenC = new Set(), lead = [], tail = [];
      for (const c of issueCells) (seenC.has(c.check) ? tail : (seenC.add(c.check), lead)).push(c);
      issueCells.splice(0, issueCells.length, ...lead, ...tail);
      const cells = issueCells.slice(0, opts.maxShots ?? 20), cols = Math.min(4, cells.length), { sheet, g } = compose(cells, cols);
      g.font = '14px system-ui'; g.fillStyle = '#ddd'; g.fillText(`animcheck ${stage}: worst frames, most severe first`, 10, 20);
      cells.forEach((c, k) => {
        const x = (k % cols) * cw, y = 30 + Math.floor(k / cols) * (ch + labelH);
        g.drawImage(c.img, x, y);
        g.fillStyle = '#ffb3b3'; g.font = '12px system-ui'; g.fillText(c.title, x + 6, y + ch + 14);
        g.fillStyle = '#eee'; const t = c.text.length > 52 ? [c.text.slice(0, 52), c.text.slice(52, 104)] : [c.text]; t.forEach((l, li) => g.fillText(l, x + 6, y + ch + 28 + li * 13));
      });
      sheets.issues = sheet.toDataURL('image/png');
    }
    if (refCells.length) {
      refCells.sort((p, q) => p.phase - q.phase);
      const acts = [...new Set(refCells.map((c) => c.action))], refsBy = opts.refImages || {};
      const cols = Math.max(...acts.map((x) => refCells.filter((c) => c.action === x).length));
      const rowsList = [];
      for (const x of acts) { rowsList.push({ kind: 'render', action: x }); if (refsBy[x]?.length) rowsList.push({ kind: 'images', action: x }); }
      const sheet = document.createElement('canvas'); sheet.width = cols * cw; sheet.height = 30 + rowsList.length * (ch + labelH);
      const g = sheet.getContext('2d'); g.fillStyle = '#121212'; g.fillRect(0, 0, sheet.width, sheet.height);
      g.font = '14px system-ui'; g.fillStyle = '#ddd'; g.fillText(`animcheck ${stage}: character (white, red where it departs) against the reference (cyan), matched by phase`, 10, 20);
      const load = (url) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = url; });
      for (let r = 0; r < rowsList.length; r++) {
        const row = rowsList[r], y = 30 + r * (ch + labelH), cells = refCells.filter((c) => c.action === row.action);
        for (let k = 0; k < cells.length; k++) {
          const x = k * cw, c = cells[k];
          if (row.kind === 'render') {
            g.drawImage(c.img, x, y);
            g.fillStyle = '#9ee7ff'; g.font = '12px system-ui'; g.fillText(c.title, x + 6, y + ch + 14);
            g.fillStyle = '#eee'; g.fillText(c.text.slice(0, 50), x + 6, y + ch + 28);
          } else {
            const list = refsBy[row.action];
            let best = null, bd = Infinity;
            list.forEach((im, idx) => { const ph = im.phase ?? idx / list.length, d = Math.min(Math.abs(ph - c.phase), 1 - Math.abs(ph - c.phase)); if (d < bd) { bd = d; best = im; } });
            const im = best ? await load(best.url) : null;
            if (im) { const sc2 = Math.min(cw / im.width, ch / im.height); g.drawImage(im, x + (cw - im.width * sc2) / 2, y + (ch - im.height * sc2) / 2, im.width * sc2, im.height * sc2); }
            g.fillStyle = '#ccc'; g.font = '12px system-ui'; g.fillText(`reference ${best ? best.name : 'none'}`, x + 6, y + ch + 14);
          }
        }
      }
      sheets.reference = sheet.toDataURL('image/png');
    }
    e.renderer.fixedSize = prevSize;
    Object.assign(cam, saved);
  }
  a.lod = wasLod; e.running = wasRunning;
  for (const r of results) { delete r._run; delete r._act; if (r.reference) for (const k of r.reference.keys || []) delete k.row; }
  const failures = results.reduce((m, r) => m + (r.issues?.length || 0) + (r.error ? 1 : 0), 0);
  return {
    stage, entity: a.entity, name: w.get(a.entity, 'name') || null, thresholds: T,
    rig: Object.fromEntries(Object.entries(roles).map(([k, v]) => [k, s.names[v]])), capsules: body.capsules.map((c) => ({ joint: c.name, radiusCm: r1(c.r * 100) })), soleRestCm: Object.fromEntries(Object.entries(body.soles).map(([k, v]) => [k, r1(v.restMin * 100)])),
    snapshot: !!snap, pass: failures === 0, failures,
    actions: results.map((r) => r.error ? r : { action: r.action, stage: r.stage, trace: r.trace, pass: !r.issues.length, seconds: r.seconds, frames: r.frames, soleAtStartCm: r.soleAtStartCm, ms: r.ms, counts: r.issues.reduce((m, x) => ((m[x.check] = (m[x.check] || 0) + 1), m), {}), byRate: r.byRate, reference: r.reference, issues: r.issues.map(({ segs, ...x }) => ({ ...x, point: x.point ? x.point.map((v) => r3(v)) : undefined })) }),
    sheets,
  };
}
