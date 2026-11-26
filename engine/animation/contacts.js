import { PS, modelSpace, qmul, qslerp } from './skeleton.js';
import { twoBone, toWorld, setModelRotation } from './ik.js';

export function detectContacts(clip, skel, feet, { height = 0.03, fps = 60, minTime = 0.06 } = {}) {
  const d = clip.duration || 0, n = Math.max(2, Math.round(d * fps)), pose = skel.rest.slice(), model = new Float32Array(skel.count * PS), out = {};
  const ids = feet.map((f) => skel.joint(f)), hs = ids.map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    pose.set(skel.rest); clip.sample(skel, (i / n) * d, pose); modelSpace(skel, pose, model);
    ids.forEach((j, k) => { const o = j * PS, R = skel.root; hs[k][i] = R ? R[1] * model[o] + R[5] * model[o + 1] + R[9] * model[o + 2] + R[13] : model[o + 1]; });
  }
  feet.forEach((f, k) => {
    const h = hs[k], lo = Math.min(...h), on = Array.from(h, (y) => y <= lo + height), list = [];
    let i = 0;
    while (i < n) {
      if (!on[i]) { i++; continue; }
      let j = i; while (j + 1 < n && on[j + 1]) j++;
      list.push([i / n * d, Math.min(d, (j + 1) / n * d)]); i = j + 1;
    }
    if (clip.loop && list.length > 1 && on[0] && on[n - 1]) { const first = list.shift(); list[list.length - 1][1] = first[1]; }
    out[typeof f === 'number' ? skel.names[f] : f] = list.filter(([a, b]) => ((b - a + d) % d || d) >= minTime).map(([a, b]) => [+a.toFixed(4), +b.toFixed(4)]);
  });
  return out;
}

function matQuat(m) {
  const sx = Math.hypot(m[0], m[1], m[2]) || 1, sy = Math.hypot(m[4], m[5], m[6]) || 1, sz = Math.hypot(m[8], m[9], m[10]) || 1;
  const a = m[0] / sx, b = m[4] / sy, c = m[8] / sz, d = m[1] / sx, e = m[5] / sy, f = m[9] / sz, g = m[2] / sx, h = m[6] / sy, i = m[10] / sz, tr = a + e + i;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; return [(h - f) / s, (c - g) / s, (d - b) / s, 0.25 * s]; }
  if (a > e && a > i) { const s = Math.sqrt(1 + a - e - i) * 2; return [0.25 * s, (b + d) / s, (c + g) / s, (h - f) / s]; }
  if (e > i) { const s = Math.sqrt(1 + e - a - i) * 2; return [(b + d) / s, 0.25 * s, (f + h) / s, (c - g) / s]; }
  const s = Math.sqrt(1 + i - a - e) * 2; return [(c + g) / s, (f + h) / s, 0.25 * s, (d - b) / s];
}
const smooth = (x) => x * x * (3 - 2 * x);

export function footLockGoal(a, g) {
  const s = a.skeleton, J = (n) => s.joint(n), e = a.engine;
  const legs = g.legs.map((l) => {
    const c = Array.isArray(l) ? l : l.chain;
    return { root: J(c[0]), mid: J(c[1]), end: J(c[2]), pole: l.pole, contact: l.contact ?? (typeof c[2] === 'string' ? c[2] : s.names[J(c[2])]), locked: false, blocked: false, w: 0, lock: [0, 0, 0], rot: [0, 0, 0, 1], last: null, slide: 0 };
  });
  return { type: 'footLock', weight: 1, blendIn: 0, blendOut: 0.2, release: 0.3, height: 0.04, rotation: true, detect: true,
    heightAt: (x, z, y) => e.player.groundAt(x, z, y), ...g, legs, solve: solveFootLock,
    save() { return this.legs.map((L) => ({ locked: L.locked, blocked: L.blocked, w: L.w, lock: L.lock.slice(), rot: L.rot.slice(), last: L.last && L.last.slice() })); },
    load(d) { d.forEach((s, i) => Object.assign(this.legs[i], { ...s, lock: s.lock.slice(), rot: s.rot.slice(), last: s.last && s.last.slice() })); } };
}

function solveFootLock(a, g, dt) {
  const M = a.model, W = a.toWorld, qe = matQuat(W), qeInv = [-qe[0], -qe[1], -qe[2], qe[3]];
  for (const L of g.legs) {
    const o = L.end * PS, F = toWorld(a, [M[o], M[o + 1], M[o + 2]]);
    let c = a.contact(L.contact);
    if (c === null && g.detect) {
      if (L.restH === undefined) { const r = a.skeleton.restModel; L.restH = toWorld(a, [r[o], r[o + 1], r[o + 2]])[1] - W[13]; }
      const floor = g.heightAt(F[0], F[2], F[1] + 0.6), base = Number.isFinite(floor) && floor > -1e8 ? floor : W[13];
      const vy = L.last && dt > 0 ? (F[1] - L.last[1]) / dt : 0;
      c = F[1] - base - L.restH < g.height && Math.abs(vy) < 0.5 ? 1 : 0;
    }
    L.contactNow = c ?? 0;
    if (dt > 0) {
      if (c < 0.5) L.blocked = false;
      if (!L.locked && !L.blocked && c >= 0.5) {
        L.locked = true; const at = L.w > 0 && L.out ? L.out : F; L.lock[0] = at[0]; L.lock[1] = at[1]; L.lock[2] = at[2];
        const r = [0, 0, 0, 1]; qmul(qe, 0, M, o + 3, r, 0); L.rot = r;
      }
      if (L.locked) {
        const ro = L.root * PS, R = toWorld(a, [M[ro], M[ro + 1], M[ro + 2]]), reach = L.reach ?? (L.reach = chainLength(a, L));
        const far = Math.hypot(L.lock[0] - F[0], L.lock[1] - F[1], L.lock[2] - F[2]) > g.release || Math.hypot(L.lock[0] - R[0], L.lock[1] - R[1], L.lock[2] - R[2]) > reach * 1.04;
        if (c < 0.5 || far) { L.locked = false; if (far) L.blocked = true; }
      }
      L.w = L.locked ? Math.min(1, L.w + dt / Math.max(1e-4, g.blendIn)) : Math.max(0, L.w - dt / Math.max(1e-4, g.blendOut));
    }
    L.last = F;
    const k = smooth(L.w) * g.weight;
    if (k <= 0) { L.out = null; continue; }
    const T = [F[0] + (L.lock[0] - F[0]) * k, F[1] + (L.lock[1] - F[1]) * k, F[2] + (L.lock[2] - F[2]) * k];
    L.out = T;
    const animRot = [M[o + 3], M[o + 4], M[o + 5], M[o + 6]];
    twoBone(a, { root: L.root, mid: L.mid, end: L.end, target: T, pole: L.pole, weight: 1, keepEnd: true });
    if (g.rotation) {
      const want = [0, 0, 0, 1], out = new Float32Array(4); qmul(qeInv, 0, L.rot, 0, want, 0);
      qslerp(animRot, 0, want, 0, k, out, 0);
      setModelRotation(a, L.end, out);
    }
  }
}

function chainLength(a, L) {
  const r = a.skeleton.restModel, p = (j) => [r[j * PS], r[j * PS + 1], r[j * PS + 2]], d = (x, y) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
  const W = a.toWorld, sc = Math.hypot(W[0], W[1], W[2]);
  return (d(p(L.root), p(L.mid)) + d(p(L.mid), p(L.end))) * sc;
}
