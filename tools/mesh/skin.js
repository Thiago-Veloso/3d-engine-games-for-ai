// Skinning helpers for meshes built in code: automatic joint weights for simple shapes (each vertex follows the bones
// nearest to it, blended smoothly where bones meet) and rigid binding of a whole mesh to one joint. The mesh must be
// in the skeleton's bind pose (its rest pose, model space: build the body where the joints are).
// Pure functions on kit meshes (tools/mesh/mesh.js); the skeleton is a kit.skeleton (engine/animation/skeleton.js).

/** Bone segments per joint in model space: to each child, or along `tail`, or a short stub past a leaf. */
export function boneSegments(skel) {
  const P = (i) => skel.restPosition(i), segs = Array.from({ length: skel.count }, () => []);
  for (let i = 0; i < skel.count; i++) {
    const a = P(i), kids = [];
    for (let c = i + 1; c < skel.end[i]; c++) if (skel.parents[c] === i) kids.push(c);
    if (skel.tails[i]) segs[i].push([a, skel.tails[i]]);
    else if (kids.length) for (const c of kids) segs[i].push([a, P(c)]);
    else if (skel.parents[i] >= 0) { const p = P(skel.parents[i]); segs[i].push([a, [a[0] + (a[0] - p[0]) * 0.4, a[1] + (a[1] - p[1]) * 0.4, a[2] + (a[2] - p[2]) * 0.4]]); }
    else segs[i].push([a, a]);
  }
  return segs;
}
function distSeg(p, [a, b]) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2], t = l2 > 0 ? Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / l2)) : 0;
  return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t);
}

/**
 * Automatic weights: every vertex gets up to 4 joints by distance to their bones. opts: blend (m: how far past the
 * nearest bone others still share the vertex; default a fifth of the median bone length), only / exclude (joint
 * names), weight(p, jointName, distance) to bias by hand (return a multiplier). Returns the mesh (joints and weights set).
 */
export function autoWeights(mesh, skel, { blend, only, exclude = [], weight } = {}) {
  const segs = boneSegments(skel);
  const allowed = new Set((only ? [].concat(only) : skel.names).map((n) => skel.joint(n)));
  for (const n of [].concat(exclude)) allowed.delete(skel.joint(n));
  const lens = segs.flat().map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])).filter((l) => l > 1e-4).sort((x, y) => x - y);
  const B = blend ?? Math.max(0.01, (lens[lens.length >> 1] || 0.2) * 0.2);
  const ids = [...allowed];
  for (let v = 0; v < mesh.vertexCount; v++) {
    const p = [mesh.p[v * 3], mesh.p[v * 3 + 1], mesh.p[v * 3 + 2]];
    const d = ids.map((j) => Math.min(...segs[j].map((s) => distSeg(p, s))));
    const dmin = Math.min(...d);
    let list = ids.map((j, k) => {
      let w = Math.max(0, 1 - (d[k] - dmin) / B); w *= w;
      if (weight) w *= weight(p, skel.names[j], d[k]);
      return [j, w];
    }).filter(([, w]) => w > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
    if (!list.length) list = [[ids[d.indexOf(dmin)], 1]];
    const sum = list.reduce((s, [, w]) => s + w, 0);
    const J = [0, 0, 0, 0], W = [0, 0, 0, 0];
    list.forEach(([j, w], k) => { J[k] = j; W[k] = w / sum; });
    mesh.setAttribute(v, 'joints', J).setAttribute(v, 'weights', W);
  }
  return mesh;
}

/** Binds every vertex of a mesh to one joint (rigid parts: armor plates, robot limbs, props held in a hand). */
export function bindJoint(mesh, skel, joint) {
  const j = skel.joint(joint);
  for (let v = 0; v < mesh.vertexCount; v++) mesh.setAttribute(v, 'joints', [j, 0, 0, 0]).setAttribute(v, 'weights', [1, 0, 0, 0]);
  return mesh;
}
