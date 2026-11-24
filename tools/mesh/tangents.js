// MikkTSpace-compatible tangents (the convention of Blender, Substance, xNormal and glTF): per-triangle dP/du and dP/dv,
// projected on each vertex normal and weighted by the corner angle, shared by vertices with identical position, normal and
// uv, and split where triangles of opposite uv orientation meet (mirrored uv seams). Engine convention: bitangent along +v,
// B = w * cross(N, T), with the shader building the frame per pixel without re-normalizing (mesh.js tbn), like the bakers.
const EPS = 1e-20;

/**
 * pos, nrm: Float32Array (3 per vertex), uv (2 per vertex), idx: triangle indices. Returns { tangents: Float32Array (4 per
 * vertex: xyz, w = handedness), indices, dup }: when a vertex is shared by triangles of both uv orientations it is split,
 * so `dup` lists, for each vertex appended after the original ones, the vertex it copies, and `indices` points at them.
 */
export function mikkTangents(pos, nrm, uv, idx) {
  const n = pos.length / 3, tris = idx.length / 3;
  // weld: vertices equal in position, normal and uv share one tangent space (as MikkTSpace does)
  const weld = new Int32Array(n), keys = new Map();
  for (let v = 0; v < n; v++) {
    const k = `${pos[v * 3]},${pos[v * 3 + 1]},${pos[v * 3 + 2]},${nrm[v * 3]},${nrm[v * 3 + 1]},${nrm[v * 3 + 2]},${uv[v * 2]},${uv[v * 2 + 1]}`;
    let w = keys.get(k); if (w === undefined) { w = v; keys.set(k, v); } weld[v] = w;
  }
  // per triangle: unit dP/du (vOs) and dP/dv (vOt) and the uv orientation (MikkTSpace InitTriInfo)
  const os = new Float64Array(tris * 3), orient = new Int8Array(tris); // 1 preserving, -1 reversing, 0 degenerate uv (groups with any)
  for (let f = 0; f < tris; f++) {
    const a = idx[f * 3], b = idx[f * 3 + 1], c = idx[f * 3 + 2];
    const t21x = uv[b * 2] - uv[a * 2], t21y = uv[b * 2 + 1] - uv[a * 2 + 1], t31x = uv[c * 2] - uv[a * 2], t31y = uv[c * 2 + 1] - uv[a * 2 + 1];
    const area = t21x * t31y - t21y * t31x;
    if (Math.abs(area) < EPS) continue;
    const s = area > 0 ? 1 : -1;
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 3; k++) {
      const d1 = pos[b * 3 + k] - pos[a * 3 + k], d2 = pos[c * 3 + k] - pos[a * 3 + k], o = t31y * d1 - t21y * d2;
      if (k === 0) x = o; else if (k === 1) y = o; else z = o;
    }
    const l = Math.hypot(x, y, z);
    if (l < EPS) continue;
    os[f * 3] = (s * x) / l; os[f * 3 + 1] = (s * y) / l; os[f * 3 + 2] = (s * z) / l;
    orient[f] = s;
  }
  // per (welded vertex, orientation) group: angle-weighted sum of the tangents projected on the vertex normal
  const sum = new Map(); // key weld*2 + (orient > 0) -> [x, y, z]
  const keyOf = (v, o) => weld[v] * 2 + (o > 0 ? 1 : 0);
  for (let f = 0; f < tris; f++) {
    if (!orient[f]) continue;
    for (let k = 0; k < 3; k++) {
      const v = idx[f * 3 + k], vp = idx[f * 3 + (k + 2) % 3], vn = idx[f * 3 + (k + 1) % 3];
      const nx = nrm[v * 3], ny = nrm[v * 3 + 1], nz = nrm[v * 3 + 2], nl = Math.hypot(nx, ny, nz) || 1, Nx = nx / nl, Ny = ny / nl, Nz = nz / nl;
      let tx = os[f * 3], ty = os[f * 3 + 1], tz = os[f * 3 + 2];
      let d = tx * Nx + ty * Ny + tz * Nz; tx -= Nx * d; ty -= Ny * d; tz -= Nz * d;
      const tl = Math.hypot(tx, ty, tz); if (tl < EPS) continue;
      tx /= tl; ty /= tl; tz /= tl;
      // corner angle between the two edges, both projected on the normal's plane
      const e = (u) => { let x = pos[u * 3] - pos[v * 3], y = pos[u * 3 + 1] - pos[v * 3 + 1], z = pos[u * 3 + 2] - pos[v * 3 + 2]; const dd = x * Nx + y * Ny + z * Nz; x -= Nx * dd; y -= Ny * dd; z -= Nz * dd; const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
      const e1 = e(vp), e2 = e(vn), angle = Math.acos(Math.max(-1, Math.min(1, e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2])));
      const key = keyOf(v, orient[f]);
      const s = sum.get(key) || sum.set(key, [0, 0, 0]).get(key);
      s[0] += tx * angle; s[1] += ty * angle; s[2] += tz * angle;
    }
  }
  // corners -> group: a triangle with degenerate uv takes whichever group its vertex has (MikkTSpace GROUP_WITH_ANY)
  const cornerKey = new Float64Array(idx.length);
  for (let f = 0; f < tris; f++) for (let k = 0; k < 3; k++) {
    const v = idx[f * 3 + k];
    let key = orient[f] ? keyOf(v, orient[f]) : -1;
    if (key < 0) key = sum.has(keyOf(v, 1)) ? keyOf(v, 1) : sum.has(keyOf(v, -1)) ? keyOf(v, -1) : keyOf(v, 1);
    cornerKey[f * 3 + k] = key;
  }
  // vertices used by two groups are split: the first group keeps the vertex, the other gets a copy
  const owner = new Float64Array(n).fill(-1), copyOf = new Map(), dup = [], dupKey = [], indices = new Uint32Array(idx.length);
  for (let c = 0; c < idx.length; c++) {
    const v = idx[c], key = cornerKey[c];
    if (owner[v] < 0 || owner[v] === key) { owner[v] = key; indices[c] = v; continue; }
    const ck = v + ':' + key;
    let nv = copyOf.get(ck);
    if (nv === undefined) { nv = n + dup.length; dup.push(v); dupKey.push(key); copyOf.set(ck, nv); }
    indices[c] = nv;
  }
  const total = n + dup.length, tangents = new Float32Array(total * 4);
  for (let v = 0; v < total; v++) {
    const src = v < n ? v : dup[v - n];
    const key = v < n ? owner[src] : dupKey[v - n];
    const Nx = nrm[src * 3], Ny = nrm[src * 3 + 1], Nz = nrm[src * 3 + 2];
    let t = key >= 0 ? sum.get(key) : null, l = t ? Math.hypot(t[0], t[1], t[2]) : 0;
    if (l < 1e-9) { // no usable uv around this vertex: any unit vector orthogonal to the normal
      t = Math.abs(Nx) < 0.9 ? [1 - Nx * Nx, -Nx * Ny, -Nx * Nz] : [-Ny * Nx, 1 - Ny * Ny, -Ny * Nz]; l = Math.hypot(t[0], t[1], t[2]) || 1;
    }
    tangents[v * 4] = t[0] / l; tangents[v * 4 + 1] = t[1] / l; tangents[v * 4 + 2] = t[2] / l;
    tangents[v * 4 + 3] = key >= 0 && key % 2 === 0 ? -1 : 1;
  }
  return { tangents, indices, dup };
}

/** Appends the copies `dup` lists (vertex indices) to a per-vertex array of `size` floats. Returns a new typed array. */
export function appendCopies(arr, size, dup, Type = Float32Array) {
  if (!arr || !dup.length) return arr;
  const n = arr.length / size, out = new Type((n + dup.length) * size);
  out.set(arr);
  dup.forEach((v, i) => { for (let k = 0; k < size; k++) out[(n + i) * size + k] = arr[v * size + k]; });
  return out;
}
