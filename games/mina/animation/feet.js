export const PLAYER_SOLE = {
  foot: [[0.094, -0.005, -0.046], [0.22, -0.004, -0.109], [0.126, 0.023, 0.018], [0.253, 0.023, -0.04]],
  toe: [[0.231, -0.004, 0.194], [0.333, -0.003, 0.142]],
};

export const PLANT = { release: 0.3, blendOut: 0.28, reach: 1, land: 0.08, press: 0.02, settle: 0.06, bend: 0.03, track: 0.2 };

const smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

export function solePoints(side, rest, frame) {
  const o = side === 'L' ? 1 : -1, out = [];
  for (const [part, list] of Object.entries(PLAYER_SOLE)) {
    const j = `${part}.${side}`, r = rest(j), M = frame(j);
    for (const p of list) {
      const d = [p[0] * o - r[0], p[1] - r[1], p[2] - r[2]];
      out.push([M[0] * d[0] + M[4] * d[1] + M[8] * d[2] + M[12], M[1] * d[0] + M[5] * d[1] + M[9] * d[2] + M[13], M[2] * d[0] + M[6] * d[1] + M[10] * d[2] + M[14]]);
    }
  }
  return out;
}

export function plantFeet(anim, { legs, ...opts }) {
  const skel = anim.skeleton, cfg = { ...PLANT, ...opts };
  const rest = (n) => skel.restPosition(n);
  const sides = legs.map(([thigh, shin, foot]) => {
    const side = foot.slice(-1);
    const ik = anim.ik(`plant.${side}`, { chain: [thigh, shin, foot], target: [0, 0, 0], weight: 0 });
    return { side, thigh, shin, foot, ik, planted: false, blocked: false, pivot: -1, anchor: [0, 0], off: [0, 0], w: 0, dy: 0 };
  });
  const goal = {
    type: 'plant', weight: 1, legs: sides,
    solve(a, g, dt) {
      for (const L of sides) {
        const c = a.contact(L.foot) ?? 0, A = a.jointPosition(L.foot), P = solePoints(L.side, rest, (n) => a.jointMatrix(n));
        let m = 0;
        for (let k = 1; k < P.length; k++) if (P[k][1] < P[m][1]) m = k;
        if (c < 0.5) { L.planted = false; L.blocked = false; }
        else if (!L.planted && !L.blocked && dt > 0) { L.planted = true; L.pivot = m; L.anchor = [P[m][0] + L.off[0] * smooth(L.w), P[m][2] + L.off[1] * smooth(L.w)]; L.w = 1; }
        if (L.planted) {
          if (m !== L.pivot && P[m][1] < P[L.pivot][1] - 0.001) { L.anchor = [L.anchor[0] + P[m][0] - P[L.pivot][0], L.anchor[1] + P[m][2] - P[L.pivot][2]]; L.pivot = m; }
          L.off = [L.anchor[0] - P[L.pivot][0], L.anchor[1] - P[L.pivot][2]];
          const H = a.jointPosition(L.thigh), T = [A[0] + L.off[0], A[1], A[2] + L.off[1]];
          const reach = Math.hypot(T[0] - H[0], T[1] - H[1], T[2] - H[2]), len = L.len ?? (L.len = chain(skel, L));
          if (Math.hypot(L.off[0], L.off[1]) > cfg.release || reach > len * cfg.reach) { L.planted = false; L.blocked = true; }
          else L.w = 1;
        }
        if (!L.planted && dt > 0) { L.w = Math.max(0, L.w - dt / cfg.blendOut); if (L.w === 0) L.blocked = false; }
        const k = (L.planted ? 1 : smooth(L.w)) * g.weight;
        let want = 0;
        const n = L.planted ? m : P.length - 1 - (P[P.length - 1][1] > P[P.length - 2][1] ? 1 : 0);
        if (cfg.heightAt) { const h = cfg.heightAt(P[n][0], P[n][2], A[1] + 0.5); if (Number.isFinite(h)) want = Math.min(cfg.press, Math.max(L.planted ? -cfg.land : 0, h - P[n][1])); }
        if (dt > 0) L.dy += (want - L.dy) * (1 - Math.exp(-dt / cfg.settle));
        L.ik.target = [A[0] + L.off[0] * k, A[1] + L.dy * g.weight, A[2] + L.off[1] * k];
        const K = a.jointPosition(L.shin), Mt = a.jointMatrix(L.thigh), Ms = a.jointMatrix(L.shin), Hp = a.jointPosition(L.thigh);
        const bend = [K[0] - (Hp[0] + A[0]) / 2, K[1] - (Hp[1] + A[1]) / 2, K[2] - (Hp[2] + A[2]) / 2], bl = Math.hypot(...bend), u = Math.min(1, bl / cfg.bend);
        const fz = [Mt[8] + Ms[8], Mt[9] + Ms[9], Mt[10] + Ms[10]], fl = Math.hypot(...fz) || 1, Mf = a.jointMatrix(L.foot), toe = [Mf[8], 0, Mf[10]], tl = Math.hypot(...toe) || 1;
        const knee = [0, 1, 2].map((c) => (bl > 1e-6 ? bend[c] / bl : 0) * u + (fz[c] / fl) * (1 - u)), kl = Math.hypot(...knee) || 1, tr = cfg.track * u;
        L.ik.pole = [0, 1, 2].map((c) => K[c] + ((knee[c] / kl) * (1 - tr) + (toe[c] / tl) * tr) * 0.25);
        L.ik.weight = 1;
        if (!(k > 1e-4)) L.off = [0, 0];
      }
    },
    save() { return sides.map((L) => ({ planted: L.planted, blocked: L.blocked, pivot: L.pivot, anchor: L.anchor.slice(), off: L.off.slice(), w: L.w, dy: L.dy })); },
    load(d) { d.forEach((s, i) => Object.assign(sides[i], { ...s, anchor: s.anchor.slice(), off: s.off.slice() })); },
  };
  anim.goal('plant', goal);
  for (const L of sides) { anim.removeGoal(`plant.${L.side}`); anim.goals[`plant.${L.side}`] = L.ik; }
  return goal;
}

function chain(skel, L) {
  const p = (n) => skel.restPosition(n), d = (x, y) => Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
  return d(p(L.thigh), p(L.shin)) + d(p(L.shin), p(L.foot));
}
