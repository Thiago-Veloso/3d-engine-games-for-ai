// Procedural vegetation: trees, bushes, grass. Returns separate meshes per material (bark / leaves).
import { Mesh } from './mesh.js';
import { sweep } from './primitives.js';
import { rng, noise3 } from '../noise.js';

/**
 * Tree with branching trunk and leaf cards (use an alpha-tested leaf texture on the leaves material).
 * opts: seed, height, trunkRadius, shape 'round' | 'conical' | 'tall', branches (main branch count), leafSize, leafDensity,
 * crown (0..1 height where the crown starts), droop (branch droop, 0..1), lean (degrees).
 * Returns { bark: Mesh, leaves: Mesh, collider: { type:'cylinder', radius, height } }.
 */
export function tree({ seed = 1, height = 8, trunkRadius = 0.25, shape = 'round', branches = 7, leafSize = 1.1, leafDensity = 1, crown = 0.35, droop = 0.2, lean = 4 } = {}) {
  const r = rng(seed), bark = new Mesh(), leaves = new Mesh();
  const conical = shape === 'conical';
  // trunk path with a gentle irregular curve
  const leanDir = r() * Math.PI * 2, leanAmt = Math.tan((lean * Math.PI) / 180);
  const trunkPath = [];
  const seg = 10;
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, y = t * height;
    trunkPath.push([Math.cos(leanDir) * leanAmt * y * t + noise3(t * 2, 0, 0, seed) * 0.15 * height * 0.05, y, Math.sin(leanDir) * leanAmt * y * t + noise3(0, t * 2, 0, seed) * 0.15 * height * 0.05]);
  }
  const trunkTaper = (t) => (1 - t * 0.82) * (1 + 0.35 * Math.max(0, 0.08 - t) / 0.08);
  bark.merge(sweep(trunkPath, { profile: trunkRadius, segments: 10, radius: trunkTaper }));
  const crownCenter = [trunkPath[seg][0], height * (conical ? 0.55 : crown + (1 - crown) * 0.55), trunkPath[seg][2]];
  const crownRadius = conical ? height * 0.32 : height * 0.38;

  const addLeafCluster = (p, size, dir) => {
    // 3 crossed cards around a point, normals bent outward from the crown center for soft, volumetric shading
    for (let k = 0; k < 3; k++) {
      const yaw = r() * Math.PI * 2, pitch = (r() - 0.5) * 1.2 + (dir ? -0.2 : 0);
      const ax = [Math.cos(yaw), 0, Math.sin(yaw)], hs = size / 2;
      const right = [ax[0] * hs, 0, ax[2] * hs];
      // card "up" = world up tilted around the card's right axis by pitch
      const upv = [-ax[2] * Math.sin(pitch) * hs, Math.cos(pitch) * hs, ax[0] * Math.sin(pitch) * hs];
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [p[0] + right[0] * a + upv[0] * b, p[1] + right[1] * a + upv[1] * b, p[2] + right[2] * a + upv[2] * b]);
      const base = leaves.vertexCount;
      corners.forEach((c, i) => {
        const o = [c[0] - crownCenter[0], (c[1] - crownCenter[1]) * (conical ? 0.6 : 1), c[2] - crownCenter[2]], l = Math.hypot(...o) || 1;
        const n = [o[0] / l, o[1] / l + 0.25, o[2] / l], nl = Math.hypot(...n);
        const depth = Math.min(1, l / crownRadius); // 0 inside the crown, 1 at the surface
        const shade = 0.45 + 0.55 * depth;
        const windW = Math.min(1, 0.35 + c[1] / height * 0.8);
        leaves.addVertex(c, [n[0] / nl, n[1] / nl, n[2] / nl], [[0, 0], [1, 0], [1, 1], [0, 1]][i], [shade, shade * (0.97 + r() * 0.06), shade, windW]);
      });
      leaves.addQuad(base, base + 1, base + 2, base + 3);
    }
  };

  // main branches
  const startY = height * (conical ? 0.18 : crown);
  const count = conical ? Math.round(branches * 3) : branches;
  for (let b = 0; b < count; b++) {
    const t = conical ? b / count : r.range(0, 1);
    const y = startY + (height * 0.97 - startY) * t;
    const ti = Math.min(seg, Math.round((y / height) * seg));
    const origin = [trunkPath[ti][0], y, trunkPath[ti][2]];
    const yaw = b * 2.39996 + r.range(-0.3, 0.3); // golden angle
    const up = conical ? r.range(-0.15, 0.1) - droop * 0.3 : r.range(0.35, 0.85);
    const len = conical ? (1 - t) * height * 0.38 + 0.5 : height * r.range(0.25, 0.42) * (1 - t * 0.35);
    const dir = [Math.cos(yaw), up, Math.sin(yaw)];
    const path = [];
    for (let k = 0; k <= 5; k++) {
      const s = k / 5;
      path.push([origin[0] + dir[0] * len * s, origin[1] + dir[1] * len * s - droop * len * s * s * (conical ? 0.6 : 0.4), origin[2] + dir[2] * len * s]);
    }
    const br = trunkRadius * (conical ? 0.18 : 0.45) * (1 - t * 0.5);
    bark.merge(sweep(path, { profile: br, segments: 6, radius: (s) => 1 - s * 0.85 }));
    // leaves along the branch
    const nLeaves = Math.round((conical ? 4 + 6 * (1 - t) : 9) * leafDensity);
    for (let k = 0; k < nLeaves; k++) {
      const s = conical ? 0.25 + 0.75 * (k / Math.max(1, nLeaves - 1)) : 0.35 + 0.65 * r();
      const i0 = Math.floor(s * 5), f = s * 5 - i0, a = path[i0], c = path[Math.min(5, i0 + 1)];
      const p = [a[0] + (c[0] - a[0]) * f + r.range(-0.4, 0.4), a[1] + (c[1] - a[1]) * f + r.range(-0.3, 0.4), a[2] + (c[2] - a[2]) * f + r.range(-0.4, 0.4)];
      addLeafCluster(p, leafSize * (conical ? 0.9 + 0.5 * (1 - t) : r.range(0.8, 1.25)), conical);
    }
  }
  if (!conical) for (let k = 0; k < Math.round(10 * leafDensity); k++) {
    // fill the top of the crown
    const a = r() * Math.PI * 2, d = r() * crownRadius * 0.6;
    addLeafCluster([crownCenter[0] + Math.cos(a) * d, height * r.range(0.8, 1.02), crownCenter[2] + Math.sin(a) * d], leafSize * 1.1);
  } else {
    addLeafCluster([trunkPath[seg][0], height * 1.0, trunkPath[seg][2]], leafSize * 0.9, true);
  }
  bark.wind({ from: 0, to: height, strength: 0.35 }).uvScale(1, 0.5);
  return { bark, leaves, collider: { type: 'cylinder', radius: trunkRadius * 1.1, height } };
}

/** Grass clump: a few curved, tapered blades. Use a double-sided material; color alpha carries the wind. */
export function grassClump({ seed = 1, blades = 9, height = 0.5, width = 0.05, spread = 0.18, bend = 0.25 } = {}) {
  const r = rng(seed), m = new Mesh();
  for (let b = 0; b < blades; b++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * spread, bx = Math.cos(a) * d, bz = Math.sin(a) * d;
    const h = height * r.range(0.6, 1.2), w = width * r.range(0.7, 1.3), yaw = r() * Math.PI, lean = r.range(0.2, 1) * bend;
    const dx = Math.cos(yaw), dz = Math.sin(yaw), lx = Math.cos(a), lz = Math.sin(a);
    const segs = 4, base = m.vertexCount;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs, ww = w * (1 - t * 0.92), off = lean * h * t * t;
      const cx = bx + lx * off, cz = bz + lz * off, y = h * t * (1 - lean * 0.25 * t);
      const tint = 0.55 + 0.45 * t;
      m.addVertex([cx - dx * ww, y, cz - dz * ww], [lx * 0.3, 1, lz * 0.3], [0, t], [tint, tint, tint, t * t]);
      m.addVertex([cx + dx * ww, y, cz + dz * ww], [lx * 0.3, 1, lz * 0.3], [1, t], [tint, tint, tint, t * t]);
    }
    for (let s = 0; s < segs; s++) { const i = base + s * 2; m.addQuad(i, i + 1, i + 3, i + 2); }
  }
  // normals of grass point mostly up so it lights like the ground under it
  for (let i = 0; i < m.n.length; i += 3) { const l = Math.hypot(m.n[i], m.n[i + 1], m.n[i + 2]); m.n[i] /= l; m.n[i + 1] /= l; m.n[i + 2] /= l; }
  return m;
}

/** Bush: a cluster of leaf cards around a few short stems. */
export function bush({ seed = 1, radius = 0.8, height = 1, leafSize = 0.6, density = 1 } = {}) {
  const t = tree({ seed, height: height * 1.2, trunkRadius: 0.04, branches: 5, leafSize, leafDensity: density * 1.4, crown: 0.05, lean: 10, droop: 0.4 });
  t.leaves.deform(([x, y, z]) => [x * radius / (height * 0.45), y * 0.85, z * radius / (height * 0.45)]);
  return { bark: t.bark, leaves: t.leaves };
}
