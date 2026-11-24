// Tree: swept trunk with a root flare, branches, and foliage cards (broadleaf clusters or conifer sprays along the
// branches). Params: seed, type 'broadleaf' | 'conifer', height, autumn (0..1 share of turning leaves), tint (leaf hue shift).
import { tex } from '../textures/tex.js';

export function build({ seed = 1, type = 'broadleaf', height = 9, autumn = 0, tint = 0 } = {}, kit) {
  const conifer = type === 'conifer';
  const r = kit.noise.rng(seed), { noise3 } = kit.noise;
  const bark = new kit.Mesh(), leaves = new kit.Mesh();
  const H = height, trunkR = conifer ? H * 0.024 : H * 0.03;

  // trunk: a gently wandering path, wider at the foot (root flare), sunk 0.3 m so slopes never show its end
  const lean = r() * Math.PI * 2, leanAmt = Math.tan(r.range(1, 5) * Math.PI / 180), seg = 12;
  const trunk = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, y = -0.3 + t * (H + 0.3);
    trunk.push([Math.cos(lean) * leanAmt * y * t + noise3(t * 2, 0, 0, seed) * H * 0.012, y, Math.sin(lean) * leanAmt * y * t + noise3(0, t * 2, 0, seed) * H * 0.012]);
  }
  const flare = (t) => (1 - t * (conifer ? 0.92 : 0.8)) * (1 + 0.55 * Math.max(0, 0.07 - t) / 0.07);
  bark.merge(kit.sweep(trunk, { profile: trunkR, segments: 12, radius: flare }));
  const trunkAt = (y) => { const i = Math.max(0, Math.min(seg, Math.round(((y + 0.3) / (H + 0.3)) * seg))); return trunk[i]; };
  const top = trunk[seg];
  const crownC = [top[0], H * (conifer ? 0.5 : 0.68), top[2]], crownR = conifer ? H * 0.3 : H * 0.36;

  // a foliage card: corners from a center, a right axis and an up axis; normals bent out of the crown for soft shading
  const card = (c, right, up, inner = 1) => {
    const base = leaves.vertexCount;
    const hue = 1 + tint * 0.1;
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => {
      const q = [c[0] + right[0] * a + up[0] * b, c[1] + right[1] * a + up[1] * b, c[2] + right[2] * a + up[2] * b];
      const o = [q[0] - crownC[0], (q[1] - crownC[1]) * (conifer ? 0.5 : 0.9), q[2] - crownC[2]], l = Math.hypot(...o) || 1;
      const n = [o[0] / l, o[1] / l + 0.35, o[2] / l], nl = Math.hypot(...n);
      const depth = Math.min(1, l / crownR), shade = (0.55 + 0.45 * depth) * inner;
      leaves.addVertex(q, n.map((x) => x / nl), [[0, 0], [1, 0], [1, 1], [0, 1]][i], [shade * hue, shade * (0.98 + r() * 0.06), shade * (2 - hue), Math.min(1, 0.3 + q[1] / H * 0.8)]);
    });
    leaves.addQuad(base, base + 1, base + 2, base + 3);
  };
  const cluster = (p, size) => { // three crossed cards around a point (broadleaf)
    for (let k = 0; k < 3; k++) {
      const yaw = r() * Math.PI * 2, pitch = (r() - 0.5) * 1.2, hs = size / 2, ax = [Math.cos(yaw), 0, Math.sin(yaw)];
      card(p, ax.map((x) => x * hs), [-ax[2] * Math.sin(pitch) * hs, Math.cos(pitch) * hs, ax[0] * Math.sin(pitch) * hs]);
    }
  };
  const spray = (p, dir, size, inner) => { // two crossed cards along a conifer branch: twigs start at the inner end (v = 1)
    const out = [dir[0], 0, dir[2]], ol = Math.hypot(...out) || 1; out[0] /= ol; out[2] /= ol;
    const side = [-out[2], 0, out[0]], hs = size / 2;
    for (let k = 0; k < 2; k++) {
      const roll = (k ? 1 : -1) * r.range(0.4, 0.7), droop = r.range(0.15, 0.45);
      const upv = [-out[0] * Math.cos(droop) * hs, Math.sin(droop) * hs * 0.6, -out[2] * Math.cos(droop) * hs]; // v = 1 toward the trunk, higher
      const rt = [side[0] * Math.cos(roll) * hs, Math.sin(roll) * hs * 0.6, side[2] * Math.cos(roll) * hs];
      card([p[0] + out[0] * hs * 0.5, p[1], p[2] + out[2] * hs * 0.5], rt, upv, inner);
    }
  };

  // branches
  const startY = H * (conifer ? 0.16 : r.range(0.2, 0.3));
  const count = conifer ? Math.round(26 + H * 0.8) : 7 + r.int(0, 3);
  for (let b = 0; b < count; b++) {
    const t = conifer ? b / count : r.range(0, 1);
    const y = startY + (H * 0.97 - startY) * t, o = trunkAt(y), origin = [o[0], y, o[2]];
    const yaw = b * 2.39996 + r.range(-0.35, 0.35);
    const up = conifer ? r.range(-0.25, 0.05) : r.range(0.35, 0.85);
    const len = conifer ? Math.pow(1 - t, 0.9) * H * 0.34 + 0.4 : H * r.range(0.24, 0.4) * (1 - t * 0.35);
    const dir = [Math.cos(yaw), up, Math.sin(yaw)], droop = conifer ? 0.35 : 0.15;
    const path = [];
    for (let k = 0; k <= 5; k++) { const s = k / 5; path.push([origin[0] + dir[0] * len * s, origin[1] + dir[1] * len * s - droop * len * s * s, origin[2] + dir[2] * len * s]); }
    const br = trunkR * (conifer ? 0.16 : 0.42) * (1 - t * 0.5);
    bark.merge(kit.sweep(path, { profile: br, segments: 4, radius: (s) => 1 - s * 0.85 }));
    const at = (s) => { const i0 = Math.min(4, Math.floor(s * 5)), f = s * 5 - i0, a = path[i0], c = path[i0 + 1]; return [a[0] + (c[0] - a[0]) * f, a[1] + (c[1] - a[1]) * f, a[2] + (c[2] - a[2]) * f]; };
    if (conifer) {
      const n = Math.max(2, Math.round(len / 0.45));
      for (let k = 0; k < n; k++) {
        const s = 0.1 + 0.85 * (k / Math.max(1, n - 1)), q = at(s);
        spray([q[0], q[1] + 0.05, q[2]], dir, H * 0.13 * (1.1 - t * 0.45) * r.range(0.85, 1.15), 0.7 + 0.3 * s);
      }
    } else {
      // two twigs off each branch carry most of the leaves, so the crown is clumpy rather than a ball
      for (let k = 0; k < 13; k++) {
        const q = at(0.3 + 0.7 * r()), sz = H * r.range(0.09, 0.13);
        cluster([q[0] + r.range(-0.6, 0.6), q[1] + r.range(-0.3, 0.6), q[2] + r.range(-0.6, 0.6)], sz);
      }
    }
  }
  if (conifer) { // the leader: a few small sprays around the tip
    for (let k = 0; k < 5; k++) { const a = k * 1.3, q = [top[0], H * (0.93 + k * 0.016), top[2]]; spray(q, [Math.cos(a), 0, Math.sin(a)], H * 0.05, 1); }
  } else {
    for (let k = 0; k < 13; k++) { const a = r() * Math.PI * 2, d = r() * crownR * 0.6; cluster([crownC[0] + Math.cos(a) * d, H * r.range(0.78, 1.0), crownC[2] + Math.sin(a) * d], H * 0.12); }
  }

  bark.wind({ from: 0, to: H, strength: 0.3 }).uvScale(1, 0.5);
  bark.colorize((q) => { const k = Math.min(1, Math.max(0, (q[1] + 0.3) / 1.2)); const s = 0.6 + 0.4 * k; return [s, s, s]; }); // darker, damp foot
  const barkTex = conifer ? tex(kit, 'bark', { color: '#4a3528', light: '#8a6a52', ridges: 6, plates: 0.8, moss: 0.15 }, seed % 3 + 1)
    : tex(kit, 'bark', { color: '#5c5248', light: '#8e8676', ridges: 8, plates: 0.1, moss: 0.35 }, seed % 3 + 4);
  const leafTex = conifer ? tex(kit, 'needles', { color: '#26402a', light: '#55703a', twigs: 9 }, seed % 2 + 1)
    : tex(kit, 'leaves', { color: '#3c5a26', light: '#748c3c', count: 30, leafLength: 0.22, leafWidth: 0.36, autumn }, seed % 3 + 1);
  return {
    parts: [
      { mesh: bark, material: { name: conifer ? 'pine bark' : 'oak bark', texture: barkTex, scale: 1, wind: 1, reflect: !conifer } },
      { mesh: leaves, material: conifer
        ? { name: 'needles ' + (seed % 2), texture: leafTex, alphaTest: 0.45, doubleSided: true, wind: 0.7, translucency: 0.45, translucencyColor: '#c8d27a', specular: 0.35 }
        : { name: 'leaves ' + (seed % 3) + (autumn ? ' autumn' : ''), texture: leafTex, alphaTest: 0.5, doubleSided: true, wind: 1, translucency: 0.7, translucencyColor: '#ecee8c', specular: 0.42, sheen: 0.12, sheenColor: '#dfe6c0', sheenRoughness: 0.6 } },
    ],
    collider: { type: 'cylinder', radius: trunkR * 1.1, height: H },
  };
}
