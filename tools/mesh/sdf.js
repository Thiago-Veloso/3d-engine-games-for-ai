// Signed distance modeling: shapes are small data trees (primitives, booleans with smooth or chamfered blends, domain
// operations, noise displacement, colors and regions) compiled to plain JS functions that contour.js meshes to triangles.
// Pure: pages, workers and Node. A shape serializes to JSON (shape.toJSON(), sdf.fromJSON) so it can be meshed in a worker
// and cached by its content. Distances are in meters; every primitive is centered on the origin (place it with move()).
import { quat } from '../../engine/core/math.js';
import { noise3 } from '../noise.js';
import { MeshDistance } from './meshdist.js';

const DEG = Math.PI / 180;

/** A shape: wraps one node of the tree. Every method returns a new shape (the original is unchanged). */
export class Shape {
  constructor(node) { this.node = node; }
  toJSON() { return this.node; }
  /** Union with other shapes; a last number (or { blend, chamfer }) blends them: smooth radius in meters, or a chamfer. */
  union(...args) { return bool('union', [this, ...args]); }
  /** This shape minus the others (blend as in union: a rounded or chamfered cut edge). */
  subtract(...args) { return bool('subtract', [this, ...args]); }
  /** Only where this shape and the others overlap. */
  intersect(...args) { return bool('intersect', [this, ...args]); }
  move(x, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; return wrap({ t: 'move', v: [x, y, z] }, this); }
  /** Rotation in degrees, applied like the mesh kit's (yaw Y, then pitch X, then roll Z). */
  rotate(x = 0, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; return wrap({ t: 'rotate', v: [x, y, z] }, this); }
  /** Uniform scale (non-uniform shapes: ellipsoid, box sizes, elongate). */
  scale(s) { return wrap({ t: 'scale', s }, this); }
  /** Mirror across the given axes ('x', 'xz', ...): the half on the positive side is copied to the negative side. */
  mirror(axes = 'x') { return wrap({ t: 'mirror', axes }, this); }
  /** Copies on a grid: spacing [sx, sy, sz] (meters), count [nx, ny, nz], centered on the origin. Each copy must fit its cell. */
  repeat(spacing, count) { return wrap({ t: 'repeat', s: vec3(spacing), n: vec3(count, 1).map((v) => Math.max(1, Math.round(v))) }, this); }
  /** count copies around the Y axis (the shape placed along +X is the first copy). */
  repeatPolar(count) { return wrap({ t: 'polar', n: Math.max(1, Math.round(count)) }, this); }
  /** Twist about the Y axis (radians per meter of height). */
  twist(k) { return wrap({ t: 'twist', k }, this); }
  /** Bend along +Y towards +X (radians per meter), like mesh.bend(). */
  bend(k) { return wrap({ t: 'bend', k }, this); }
  /** Stretches the shape by inserting a straight section of half sizes [x, y, z] at the origin. */
  elongate(x, y = 0, z = 0) { if (Array.isArray(x)) [x, y, z] = x; return wrap({ t: 'elongate', v: [x, y, z] }, this); }
  /** Grows the surface outward by r (rounds every edge of a sharp shape that was first made r smaller). */
  round(r) { return wrap({ t: 'round', r }, this); }
  /** Hollow shell of the given thickness around the surface (combine with intersect or subtract to open it). */
  shell(thickness) { return wrap({ t: 'shell', r: thickness / 2 }, this); }
  /**
   * Surface displacement. { amount, frequency, octaves, seed, lacunarity, gain, ridged }: fractal noise (meters, cycles per
   * meter); or { body: 'return ...;' (JS with x, y, z, p), params, amount (largest displacement, for bounds) }.
   */
  displace(o = {}) { return wrap({ t: 'displace', ...o }, this); }
  /** Surface color ('#rrggbb' as in materials), a vertex color multiplied with the material; blends follow smooth unions. */
  color(hex) { return wrap({ t: 'color', rgb: hexRgb(hex) }, this); }
  /** Region name: kit.sdf.regions() returns one mesh per region (one material each). */
  region(name) { return wrap({ t: 'region', name: String(name) }, this); }
}

const wrap = (node, child) => new Shape({ ...node, c: [child.node] });
const vec3 = (v, d = 0) => (Array.isArray(v) ? [v[0] ?? d, v[1] ?? d, v[2] ?? d] : [v, v, v]);
function bool(t, list) {
  let opts = {};
  const last = list[list.length - 1];
  if (typeof last === 'number') { opts = { blend: last }; list = list.slice(0, -1); }
  else if (last && !(last instanceof Shape) && typeof last === 'object' && !last.t) { opts = last; list = list.slice(0, -1); }
  const shapes = list.flat().map(asShape);
  if (shapes.length === 1) return shapes[0];
  return new Shape({ t, k: opts.blend || 0, chamfer: !!opts.chamfer, c: shapes.map((s) => s.node) });
}
const asShape = (s) => (s instanceof Shape ? s : new Shape(s));
function hexRgb(hex) {
  const h = String(hex).replace('#', ''), n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
  // linear, like material colors: a white material with this vertex color looks like a material of this color
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return +(c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).toFixed(5); });
}

// ---------- primitives (all centered on the origin) ----------
export const sphere = (r = 0.5) => new Shape({ t: 'sphere', r });
/** Box of full size w x h x d; radius rounds every edge (the outer size stays w x h x d). */
export const box = (w = 1, h = w, d = w, { radius = 0 } = {}) => new Shape({ t: 'box', s: [w / 2, h / 2, d / 2], r: Math.min(radius, w / 2, h / 2, d / 2) });
export const ellipsoid = (rx = 0.5, ry = rx, rz = rx) => new Shape({ t: 'ellipsoid', s: Array.isArray(rx) ? rx : [rx, ry, rz] });
/** Upright cylinder (axis Y) of radius r and full height h; radius rounds its rims. */
export const cylinder = (r = 0.5, h = 1, { radius = 0 } = {}) => new Shape({ t: 'cylinder', r, h: h / 2, rr: Math.min(radius, r, h / 2) });
/** Capsule: the segment a-b ([x, y, z] points) grown by radius r. */
export const capsule = (a = [0, -0.5, 0], b = [0, 0.5, 0], r = 0.25) => new Shape({ t: 'capsule', a, b, r });
/** Capsule with a different radius at each end (limbs, horns, roots). */
export const roundCone = (a = [0, 0, 0], b = [0, 1, 0], r1 = 0.3, r2 = 0.1) => new Shape({ t: 'roundCone', a, b, r1, r2 });
/** Capped cone (axis Y): radius r1 at the bottom, r2 at the top, full height h. */
export const cone = (r1 = 0.5, r2 = 0, h = 1) => new Shape({ t: 'cone', r1, r2, h: h / 2 });
/** Torus in the XZ plane: ring radius R, tube radius r. */
export const torus = (R = 0.5, r = 0.15) => new Shape({ t: 'torus', R, r });
/** Half-space below a plane: inside where dot(p, normal) < offset. Infinite: use it in intersect or subtract. */
export const plane = (normal = [0, 1, 0], offset = 0) => { const l = Math.hypot(...normal) || 1; return new Shape({ t: 'plane', n: normal.map((v) => v / l), o: offset }); };
/** A 2D polygon [[x, y], ...] in the XY plane extruded along Z, centered (full depth); radius rounds its edges. */
export const extrude = (polygon, depth = 1, { radius = 0 } = {}) => new Shape({ t: 'extrude', poly: polygon.flat(), h: depth / 2 - radius, rr: radius });
/** A 2D profile [[r, y], ...] (r >= 0, closed polygon) revolved around the Y axis: vases, columns, wheels. */
export const revolve = (profile) => new Shape({ t: 'revolve', poly: profile.flat() });
/**
 * Any distance function: body is JS source using x, y, z and p (params) that returns the signed distance in meters
 * (negative inside). bounds [[minX, minY, minZ], [maxX, maxY, maxZ]] (needed unless intersected with a bounded shape);
 * lipschitz: how much faster than 1 m per m the value can change (1 for exact distances; larger for distorted ones).
 */
export const custom = (body, { params = {}, bounds = null, lipschitz = 1 } = {}) => new Shape({ t: 'custom', body, params, bounds, lip: lipschitz });
/**
 * Signed distance to a closed triangle mesh (a kit Mesh or mesh data): any mesh joins SDF modeling (smooth blends with
 * shapes, booleans that always give a closed result, round, shell). Its uvs are not kept (unwrap the result).
 */
export const fromMesh = (mesh) => {
  const d = mesh.toData ? mesh.toData() : mesh, S = d.stride || 12, n = d.vertices.length / S, positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { positions[i * 3] = d.vertices[i * S]; positions[i * 3 + 1] = d.vertices[i * S + 1]; positions[i * 3 + 2] = d.vertices[i * S + 2]; }
  return new Shape({ t: 'mesh', positions, indices: Uint32Array.from(d.indices) });
};
export const union = (...a) => bool('union', a);
export const subtract = (...a) => bool('subtract', a);
export const intersect = (...a) => bool('intersect', a);
/** Shape from its JSON (shape.toJSON()). */
export const fromJSON = (node) => new Shape(node);

// ---------- compiler ----------
/**
 * Compiles a shape: { dist(x, y, z) -> meters, full(x, y, z, out) -> out = [d, r, g, b, region], bounds { min, max } (null
 * when unbounded), lipschitz, regions: names by index (0 = 'default') }.
 */
export function compile(shapeOrNode) {
  const root = shapeOrNode instanceof Shape ? shapeOrNode.node : shapeOrNode;
  const info = analyze(root);
  const regions = ['default'];
  collectRegions(root, regions);
  const make = (full) => {
    const g = new Gen(full, regions), out = g.emit(root, 'x', 'y', 'z');
    const ret = full ? `out[0] = ${out.d}; out[1] = ${out.r}; out[2] = ${out.g}; out[3] = ${out.b}; out[4] = ${out.m}; return out;` : `return ${out.d};`;
    const src = `"use strict";\n${g.helpers.join('\n')}\nreturn function (x, y, z${full ? ', out' : ''}) {\n${g.lines.join('\n')}\n${ret}\n};`;
    return new Function('N3', 'K', src)(noise3, g.K);
  };
  return { dist: make(false), full: make(true), bounds: info.bounds, lipschitz: info.lip, regions };
}

function collectRegions(n, list) { if (n.t === 'region' && !list.includes(n.name)) list.push(n.name); for (const c of n.c || []) collectRegions(c, list); }
const styled = (n) => n.t === 'color' || n.t === 'region' || (n.c || []).some(styled);

class Gen {
  constructor(full, regions) { this.full = full; this.regions = regions; this.lines = []; this.helpers = []; this.K = []; this.n = 0; this.used = new Set(); }
  v(prefix = 'v') { return prefix + this.n++; }
  num(x) { return Number.isFinite(x) ? (Object.is(x, -0) ? '0' : String(x)) : '0'; }
  konst(value) { this.K.push(value); return `K[${this.K.length - 1}]`; }
  helper(name, code) { if (!this.used.has(name)) { this.used.add(name); this.helpers.push(code); } }
  line(s) { this.lines.push(s); }
  leaf(d) { return this.full ? { d, r: '1', g: '1', b: '1', m: '0' } : { d }; }
  /** Emits code for node n at coordinates (x, y, z) (variable names); returns the result's variable names. */
  emit(n, x, y, z) {
    const N = (k) => this.num(k), c = n.c || [];
    switch (n.t) {
      case 'sphere': { const d = this.v('d'); this.line(`const ${d} = Math.sqrt(${x}*${x} + ${y}*${y} + ${z}*${z}) - ${N(n.r)};`); return this.leaf(d); }
      case 'box': {
        const [qx, qy, qz, d] = [this.v('q'), this.v('q'), this.v('q'), this.v('d')];
        this.line(`const ${qx} = Math.abs(${x}) - ${N(n.s[0] - n.r)}, ${qy} = Math.abs(${y}) - ${N(n.s[1] - n.r)}, ${qz} = Math.abs(${z}) - ${N(n.s[2] - n.r)};`);
        this.line(`const ${d} = Math.sqrt(Math.max(${qx}, 0) ** 2 + Math.max(${qy}, 0) ** 2 + Math.max(${qz}, 0) ** 2) + Math.min(Math.max(${qx}, ${qy}, ${qz}), 0) - ${N(n.r)};`);
        return this.leaf(d);
      }
      case 'ellipsoid': {
        const [a, b, d] = [this.v('e'), this.v('e'), this.v('d')], [rx, ry, rz] = n.s;
        this.line(`const ${a} = Math.sqrt((${x}/${N(rx)})**2 + (${y}/${N(ry)})**2 + (${z}/${N(rz)})**2), ${b} = Math.sqrt((${x}/${N(rx * rx)})**2 + (${y}/${N(ry * ry)})**2 + (${z}/${N(rz * rz)})**2);`);
        this.line(`const ${d} = ${b} > 1e-12 ? ${a} * (${a} - 1) / ${b} : -${N(Math.min(rx, ry, rz))};`);
        return this.leaf(d);
      }
      case 'cylinder': {
        const [dx, dy, d] = [this.v('q'), this.v('q'), this.v('d')];
        this.line(`const ${dx} = Math.sqrt(${x}*${x} + ${z}*${z}) - ${N(n.r - n.rr)}, ${dy} = Math.abs(${y}) - ${N(n.h - n.rr)};`);
        this.line(`const ${d} = Math.min(Math.max(${dx}, ${dy}), 0) + Math.sqrt(Math.max(${dx}, 0) ** 2 + Math.max(${dy}, 0) ** 2) - ${N(n.rr)};`);
        return this.leaf(d);
      }
      case 'capsule': {
        const [a, b] = [n.a, n.b], ba = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l2 = ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2 || 1e-12;
        const [px, py, pz, h, d] = [this.v('q'), this.v('q'), this.v('q'), this.v('h'), this.v('d')];
        this.line(`const ${px} = ${x} - ${N(a[0])}, ${py} = ${y} - ${N(a[1])}, ${pz} = ${z} - ${N(a[2])};`);
        this.line(`const ${h} = Math.min(Math.max((${px}*${N(ba[0])} + ${py}*${N(ba[1])} + ${pz}*${N(ba[2])}) / ${N(l2)}, 0), 1);`);
        this.line(`const ${d} = Math.sqrt((${px} - ${h}*${N(ba[0])})**2 + (${py} - ${h}*${N(ba[1])})**2 + (${pz} - ${h}*${N(ba[2])})**2) - ${N(n.r)};`);
        return this.leaf(d);
      }
      case 'roundCone': {
        // exact distance to a capsule with different end radii (Inigo Quilez)
        this.helper('roundCone', `function roundCone(px, py, pz, ax, ay, az, bx, by, bz, r1, r2) {
  const bax = bx - ax, bay = by - ay, baz = bz - az, l2 = bax*bax + bay*bay + baz*baz, rr = r1 - r2, a2 = l2 - rr*rr, il2 = 1 / l2;
  const pax = px - ax, pay = py - ay, paz = pz - az, yy = pax*bax + pay*bay + paz*baz, zz = yy - l2;
  const wx = pax*l2 - bax*yy, wy = pay*l2 - bay*yy, wz = paz*l2 - baz*yy, x2 = wx*wx + wy*wy + wz*wz, y2 = yy*yy*l2, z2 = zz*zz*l2;
  const k = Math.sign(rr)*rr*rr*x2;
  if (Math.sign(zz)*a2*z2 > k) return Math.sqrt(x2 + z2)*il2 - r2;
  if (Math.sign(yy)*a2*y2 < k) return Math.sqrt(x2 + y2)*il2 - r1;
  return (Math.sqrt(x2*a2*il2) + yy*rr)*il2 - r1;
}`);
        const d = this.v('d');
        this.line(`const ${d} = roundCone(${x}, ${y}, ${z}, ${[...n.a, ...n.b, n.r1, n.r2].map(N).join(', ')});`);
        return this.leaf(d);
      }
      case 'cone': {
        this.helper('cappedCone', `function cappedCone(px, py, pz, h, r1, r2) {
  const qx = Math.sqrt(px*px + pz*pz), qy = py, k2x = r2 - r1, k2y = 2*h;
  const cax = qx - Math.min(qx, qy < 0 ? r1 : r2), cay = Math.abs(qy) - h;
  const t = Math.min(Math.max(((r2 - qx)*k2x + (h - qy)*k2y) / (k2x*k2x + k2y*k2y), 0), 1);
  const cbx = qx - r2 + k2x*t, cby = qy - h + k2y*t, s = cbx < 0 && cay < 0 ? -1 : 1;
  return s*Math.sqrt(Math.min(cax*cax + cay*cay, cbx*cbx + cby*cby));
}`);
        const d = this.v('d');
        this.line(`const ${d} = cappedCone(${x}, ${y}, ${z}, ${N(n.h)}, ${N(n.r1)}, ${N(n.r2)});`);
        return this.leaf(d);
      }
      case 'torus': {
        const [q, d] = [this.v('q'), this.v('d')];
        this.line(`const ${q} = Math.sqrt(${x}*${x} + ${z}*${z}) - ${N(n.R)}; const ${d} = Math.sqrt(${q}*${q} + ${y}*${y}) - ${N(n.r)};`);
        return this.leaf(d);
      }
      case 'plane': { const d = this.v('d'); this.line(`const ${d} = ${x}*${N(n.n[0])} + ${y}*${N(n.n[1])} + ${z}*${N(n.n[2])} - ${N(n.o)};`); return this.leaf(d); }
      case 'extrude': case 'revolve': {
        this.helper('poly2', `function poly2(v, px, py) {
  const n = v.length / 2; let d = (px - v[0])**2 + (py - v[1])**2, s = 1;
  for (let i = 0, j = n - 1; i < n; j = i, i++) {
    const vix = v[2*i], viy = v[2*i + 1], ex = v[2*j] - vix, ey = v[2*j + 1] - viy, wx = px - vix, wy = py - viy;
    const t = Math.min(Math.max((wx*ex + wy*ey) / (ex*ex + ey*ey || 1e-30), 0), 1), bx = wx - ex*t, by = wy - ey*t;
    d = Math.min(d, bx*bx + by*by);
    const c1 = py >= viy, c2 = py < v[2*j + 1], c3 = ex*wy > ey*wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s*Math.sqrt(d);
}`);
        const P = this.konst(Float64Array.from(n.poly)), d = this.v('d');
        if (n.t === 'revolve') { this.line(`const ${d} = poly2(${P}, Math.sqrt(${x}*${x} + ${z}*${z}), ${y});`); return this.leaf(d); }
        const [a, w] = [this.v('q'), this.v('q')];
        this.line(`const ${a} = poly2(${P}, ${x}, ${y}) + ${N(n.rr)}, ${w} = Math.abs(${z}) - ${N(n.h)};`);
        this.line(`const ${d} = Math.min(Math.max(${a}, ${w}), 0) + Math.sqrt(Math.max(${a}, 0) ** 2 + Math.max(${w}, 0) ** 2) - ${N(n.rr)};`);
        return this.leaf(d);
      }
      case 'mesh': {
        const d = this.v('d');
        this.line(`const ${d} = ${this.konst(meshDistance(n))}.distance(${x}, ${y}, ${z});`);
        return this.leaf(d);
      }
      case 'custom': {
        const fn = this.v('custom'), d = this.v('d');
        this.helpers.push(`const ${fn} = (function (x, y, z, p) { ${n.body}\n });`);
        this.line(`const ${d} = ${fn}(${x}, ${y}, ${z}, ${this.konst(n.params || {})});`);
        return this.leaf(d);
      }
      case 'union': case 'subtract': case 'intersect': {
        let acc = this.emit(c[0], x, y, z);
        for (let i = 1; i < c.length; i++) acc = this.combine(n, acc, this.emit(c[i], x, y, z), styled(c[i]));
        return acc;
      }
      case 'move': { const [a, b, e] = [this.v('x'), this.v('y'), this.v('z')]; this.line(`const ${a} = ${x} - ${N(n.v[0])}, ${b} = ${y} - ${N(n.v[1])}, ${e} = ${z} - ${N(n.v[2])};`); return this.emit(c[0], a, b, e); }
      case 'rotate': {
        const m = invRotation(n.v), [a, b, e] = [this.v('x'), this.v('y'), this.v('z')];
        this.line(`const ${a} = ${N(m[0])}*${x} + ${N(m[1])}*${y} + ${N(m[2])}*${z}, ${b} = ${N(m[3])}*${x} + ${N(m[4])}*${y} + ${N(m[5])}*${z}, ${e} = ${N(m[6])}*${x} + ${N(m[7])}*${y} + ${N(m[8])}*${z};`);
        return this.emit(c[0], a, b, e);
      }
      case 'scale': {
        const [a, b, e] = [this.v('x'), this.v('y'), this.v('z')];
        this.line(`const ${a} = ${x} / ${N(n.s)}, ${b} = ${y} / ${N(n.s)}, ${e} = ${z} / ${N(n.s)};`);
        const r = this.emit(c[0], a, b, e), d = this.v('d');
        this.line(`const ${d} = ${r.d} * ${N(n.s)};`);
        return { ...r, d };
      }
      case 'mirror': {
        const ax = n.axes.toLowerCase(), [a, b, e] = [this.v('x'), this.v('y'), this.v('z')];
        this.line(`const ${a} = ${ax.includes('x') ? `Math.abs(${x})` : x}, ${b} = ${ax.includes('y') ? `Math.abs(${y})` : y}, ${e} = ${ax.includes('z') ? `Math.abs(${z})` : z};`);
        return this.emit(c[0], a, b, e);
      }
      case 'repeat': {
        const out = [x, y, z].map((p, k) => {
          if (n.n[k] <= 1 || !n.s[k]) return p;
          const v = this.v('r'), s = n.s[k], cc = (n.n[k] - 1) / 2;
          this.line(`const ${v} = ${p} - ${N(s)} * (Math.min(Math.max(Math.round(${p} / ${N(s)} + ${N(cc)}), 0), ${N(n.n[k] - 1)}) - ${N(cc)});`);
          return v;
        });
        return this.emit(c[0], ...out);
      }
      case 'polar': {
        const [a, r, s, xx, zz] = [this.v('a'), this.v('r'), 2 * Math.PI / n.n, this.v('x'), this.v('z')];
        this.line(`let ${a} = Math.atan2(${z}, ${x}); ${a} -= ${N(s)} * Math.round(${a} / ${N(s)}); const ${r} = Math.sqrt(${x}*${x} + ${z}*${z});`);
        this.line(`const ${xx} = ${r} * Math.cos(${a}), ${zz} = ${r} * Math.sin(${a});`);
        return this.emit(c[0], xx, y, zz);
      }
      case 'twist': {
        const [co, si, a, e] = [this.v('c'), this.v('s'), this.v('x'), this.v('z')];
        this.line(`const ${co} = Math.cos(${N(n.k)}*${y}), ${si} = Math.sin(${N(n.k)}*${y}); const ${a} = ${co}*${x} + ${si}*${z}, ${e} = -${si}*${x} + ${co}*${z};`);
        return this.emit(c[0], a, y, e);
      }
      case 'bend': {
        if (Math.abs(n.k) < 1e-9) return this.emit(c[0], x, y, z);
        const r = 1 / n.k, sg = Math.sign(r), [s, a, b] = [this.v('s'), this.v('x'), this.v('y')];
        this.line(`const ${s} = ${N(sg)} * Math.sqrt((${N(r)} - ${x})**2 + ${y}*${y}); const ${a} = ${N(r)} - ${s}, ${b} = Math.atan2(${y}*${N(sg)}, (${N(r)} - ${x})*${N(sg)}) * ${N(r)};`);
        return this.emit(c[0], a, b, z);
      }
      case 'elongate': {
        const [a, b, e] = [this.v('x'), this.v('y'), this.v('z')], [hx, hy, hz] = n.v;
        this.line(`const ${a} = ${x} - Math.min(Math.max(${x}, -${N(hx)}), ${N(hx)}), ${b} = ${y} - Math.min(Math.max(${y}, -${N(hy)}), ${N(hy)}), ${e} = ${z} - Math.min(Math.max(${z}, -${N(hz)}), ${N(hz)});`);
        return this.emit(c[0], a, b, e);
      }
      case 'round': case 'shell': {
        const r = this.emit(c[0], x, y, z), d = this.v('d');
        this.line(n.t === 'round' ? `const ${d} = ${r.d} - ${N(n.r)};` : `const ${d} = Math.abs(${r.d}) - ${N(n.r)};`);
        return { ...r, d };
      }
      case 'displace': {
        const r = this.emit(c[0], x, y, z), d = this.v('d');
        if (n.body) {
          const fn = this.v('disp');
          this.helpers.push(`const ${fn} = (function (x, y, z, p) { ${n.body}\n });`);
          this.line(`const ${d} = ${r.d} + ${fn}(${x}, ${y}, ${z}, ${this.konst(n.params || {})});`);
          return { ...r, d };
        }
        const { amount = 0.05, frequency = 4, octaves = 4, seed = 0, lacunarity = 2, gain = 0.5, ridged = false } = n;
        let amp = 0.5, f = frequency, norm = 0; const terms = [];
        for (let i = 0; i < octaves; i++) {
          const nz = `N3(${x}*${N(f)}, ${y}*${N(f)}, ${z}*${N(f)}, ${N(seed + i * 31)})`;
          terms.push(`${N(amp)}*${ridged ? `(1 - 2*Math.abs(${nz}))` : nz}`);
          norm += amp; amp *= gain; f *= lacunarity;
        }
        this.line(`const ${d} = ${r.d} + ${N(amount / norm)} * (${terms.join(' + ')});`);
        return { ...r, d };
      }
      case 'color': {
        const r = this.emit(c[0], x, y, z);
        return this.full ? { ...r, r: N(n.rgb[0]), g: N(n.rgb[1]), b: N(n.rgb[2]) } : r;
      }
      case 'region': {
        const r = this.emit(c[0], x, y, z);
        return this.full ? { ...r, m: N(this.regions.indexOf(n.name)) } : r;
      }
      default: throw new Error(`sdf: unknown node "${n.t}"`);
    }
  }
  /** Boolean of two results. Subtract and intersect show B's color only where B's surface is the result's and B is styled. */
  combine(n, a, b, bStyled) {
    const N = (k) => this.num(k), k = n.k || 0, d = this.v('d');
    const bd = n.t === 'subtract' ? `(-${b.d})` : b.d;
    let t = null; // weight of A's style (1 = A), as an expression over d's
    if (n.t === 'union') {
      if (k > 0 && n.chamfer) this.line(`const ${d} = Math.min(${a.d}, ${b.d}, (${a.d} + ${b.d} - ${N(k)}) * Math.SQRT1_2);`);
      else if (k > 0) { const h = this.v('h'); this.line(`const ${h} = Math.max(${N(k)} - Math.abs(${a.d} - ${b.d}), 0) / ${N(k)}; const ${d} = Math.min(${a.d}, ${b.d}) - ${h}*${h}*${N(k * 0.25)};`); }
      else this.line(`const ${d} = ${a.d} < ${b.d} ? ${a.d} : ${b.d};`);
      if (this.full) t = k > 0 && !n.chamfer ? `Math.min(Math.max(0.5 + 0.5 * (${b.d} - ${a.d}) / ${N(k)}, 0), 1)` : `(${a.d} <= ${b.d} ? 1 : 0)`;
    } else {
      if (k > 0 && n.chamfer) this.line(`const ${d} = Math.max(${a.d}, ${bd}, (${a.d} + ${bd} + ${N(k)}) * Math.SQRT1_2);`);
      else if (k > 0) { const h = this.v('h'); this.line(`const ${h} = Math.max(${N(k)} - Math.abs(${a.d} - ${bd}), 0) / ${N(k)}; const ${d} = Math.max(${a.d}, ${bd}) + ${h}*${h}*${N(k * 0.25)};`); }
      else this.line(`const ${d} = ${a.d} > ${bd} ? ${a.d} : ${bd};`);
      if (this.full) t = !bStyled ? '1' : k > 0 && !n.chamfer ? `Math.min(Math.max(0.5 + 0.5 * (${a.d} - ${bd}) / ${N(k)}, 0), 1)` : `(${a.d} >= ${bd} ? 1 : 0)`;
    }
    if (!this.full) return { d };
    if (t === '1') return { ...a, d };
    const w = this.v('w'), [r, g, bb, m] = [this.v('cr'), this.v('cg'), this.v('cb'), this.v('m')];
    this.line(`const ${w} = ${t}; const ${r} = ${b.r} + (${a.r} - ${b.r}) * ${w}, ${g} = ${b.g} + (${a.g} - ${b.g}) * ${w}, ${bb} = ${b.b} + (${a.b} - ${b.b}) * ${w}, ${m} = ${w} >= 0.5 ? ${a.m} : ${b.m};`);
    return { d, r, g: g, b: bb, m };
  }
}

const meshCache = new WeakMap();
const meshDistance = (n) => { let m = meshCache.get(n); if (!m) { m = new MeshDistance({ positions: n.positions, indices: n.indices }); meshCache.set(n, m); } return m; };

/** Inverse of the kit's euler rotation (degrees), row-major 3x3: local = M * world. */
function invRotation([x, y, z]) {
  const q = quat.euler(x * DEG, y * DEG, z * DEG), c = [-q[0], -q[1], -q[2], q[3]];
  const col = (v) => quat.rotate(c, v);
  const ex = col([1, 0, 0]), ey = col([0, 1, 0]), ez = col([0, 0, 1]); // images of world axes in local space
  return [ex[0], ey[0], ez[0], ex[1], ey[1], ez[1], ex[2], ey[2], ez[2]];
}
const fwdRotate = ([x, y, z], v) => quat.rotate(quat.euler(x * DEG, y * DEG, z * DEG), v);

// ---------- bounds and Lipschitz bound (how fast the value may change: the mesher skips space by it) ----------
function analyze(n) {
  const c = (n.c || []).map(analyze), first = c[0];
  const box = (min, max) => ({ min, max });
  const grow = (b, r) => (b ? box(b.min.map((v) => v - r), b.max.map((v) => v + r)) : null);
  const lip = Math.max(1, ...c.map((x) => x.lip));
  switch (n.t) {
    case 'sphere': return { bounds: box([-n.r, -n.r, -n.r], [n.r, n.r, n.r]), lip: 1 };
    case 'box': return { bounds: box(n.s.map((v) => -v), n.s.slice()), lip: 1 };
    case 'ellipsoid': return { bounds: box(n.s.map((v) => -v), n.s.slice()), lip: Math.max(...n.s) / Math.min(...n.s) };
    case 'cylinder': return { bounds: box([-n.r, -n.h, -n.r], [n.r, n.h, n.r]), lip: 1 };
    case 'capsule': return { bounds: box([0, 1, 2].map((k) => Math.min(n.a[k], n.b[k]) - n.r), [0, 1, 2].map((k) => Math.max(n.a[k], n.b[k]) + n.r)), lip: 1 };
    case 'roundCone': return { bounds: box([0, 1, 2].map((k) => Math.min(n.a[k] - n.r1, n.b[k] - n.r2)), [0, 1, 2].map((k) => Math.max(n.a[k] + n.r1, n.b[k] + n.r2))), lip: 1 };
    case 'cone': { const r = Math.max(n.r1, n.r2); return { bounds: box([-r, -n.h, -r], [r, n.h, r]), lip: 1 }; }
    case 'torus': return { bounds: box([-n.R - n.r, -n.r, -n.R - n.r], [n.R + n.r, n.r, n.R + n.r]), lip: 1 };
    case 'plane': return { bounds: null, lip: 1 };
    case 'extrude': { const xs = n.poly.filter((_, i) => i % 2 === 0), ys = n.poly.filter((_, i) => i % 2 === 1), h = n.h + n.rr; return { bounds: box([Math.min(...xs) - n.rr, Math.min(...ys) - n.rr, -h], [Math.max(...xs) + n.rr, Math.max(...ys) + n.rr, h]), lip: 1 }; }
    case 'revolve': { const rs = n.poly.filter((_, i) => i % 2 === 0), ys = n.poly.filter((_, i) => i % 2 === 1), r = Math.max(...rs.map(Math.abs)); return { bounds: box([-r, Math.min(...ys), -r], [r, Math.max(...ys), r]), lip: 1 }; }
    case 'custom': return { bounds: n.bounds ? box(n.bounds[0], n.bounds[1]) : null, lip: n.lip || 1 };
    case 'mesh': return { bounds: meshDistance(n).bounds(), lip: 1 };
    case 'union': {
      const all = c.every((x) => x.bounds);
      const b = all ? box([0, 1, 2].map((k) => Math.min(...c.map((x) => x.bounds.min[k]))), [0, 1, 2].map((k) => Math.max(...c.map((x) => x.bounds.max[k])))) : null;
      return { bounds: grow(b, (n.k || 0) * 0.3), lip };
    }
    case 'subtract': return { bounds: first.bounds, lip };
    case 'intersect': {
      const bs = c.map((x) => x.bounds).filter(Boolean);
      const b = bs.length ? box([0, 1, 2].map((k) => Math.max(...bs.map((x) => x.min[k]))), [0, 1, 2].map((k) => Math.min(...bs.map((x) => x.max[k])))) : null;
      return { bounds: b, lip };
    }
    case 'move': return { bounds: first.bounds && box(first.bounds.min.map((v, k) => v + n.v[k]), first.bounds.max.map((v, k) => v + n.v[k])), lip };
    case 'rotate': return { bounds: mapBounds(first.bounds, (p) => fwdRotate(n.v, p)), lip };
    case 'scale': return { bounds: first.bounds && box(first.bounds.min.map((v) => v * n.s), first.bounds.max.map((v) => v * n.s)), lip };
    case 'mirror': {
      const b = first.bounds; if (!b) return { bounds: null, lip };
      const ax = n.axes.toLowerCase(), min = b.min.slice(), max = b.max.slice();
      'xyz'.split('').forEach((a, k) => { if (ax.includes(a)) { const m = Math.max(Math.abs(b.max[k]), 0); max[k] = m; min[k] = -m; } });
      return { bounds: box(min, max), lip };
    }
    case 'repeat': return { bounds: first.bounds && box(first.bounds.min.map((v, k) => v - n.s[k] * (n.n[k] - 1) / 2), first.bounds.max.map((v, k) => v + n.s[k] * (n.n[k] - 1) / 2)), lip };
    case 'polar': case 'twist': {
      const b = first.bounds; if (!b) return { bounds: null, lip };
      const R = Math.max(...[b.min[0], b.max[0]].flatMap((x) => [b.min[2], b.max[2]].map((z) => Math.hypot(x, z))));
      const L = n.t === 'twist' ? lip * Math.sqrt(1 + (n.k * R) ** 2) : lip;
      return { bounds: box([-R, b.min[1], -R], [R, b.max[1], R]), lip: L };
    }
    case 'bend': {
      const b = first.bounds; if (!b || Math.abs(n.k) < 1e-9) return { bounds: b, lip };
      const r = 1 / n.k, fwd = ([x, y, z]) => { const a = y * n.k; return [r - (r - x) * Math.cos(a), (r - x) * Math.sin(a), z]; };
      const mb = mapBounds(b, fwd, 8), xs = [b.min[0], b.max[0]];
      const f = Math.max(...xs.map((x) => Math.max(Math.abs(r / ((r - x) || 1e-3)), Math.abs((r - x) / r))));
      return { bounds: grow(mb, Math.max(...mb.max.map((v, k) => v - mb.min[k])) * 0.03), lip: lip * Math.min(f, 20) };
    }
    case 'elongate': return { bounds: first.bounds && box(first.bounds.min.map((v, k) => v - n.v[k]), first.bounds.max.map((v, k) => v + n.v[k])), lip };
    case 'round': case 'shell': return { bounds: grow(first.bounds, n.r), lip };
    case 'displace': {
      if (n.body) return { bounds: grow(first.bounds, Math.abs(n.amount ?? 0.1)), lip: lip + (n.lipschitz ?? 1) };
      // fractal noise changes at most about 3 per unit (measured: 3.0 for one octave, 3.8 for four, 4.6 for six with the
      // default lacunarity and gain); the sum of the octaves' bounds overestimates it, so 0.75 of it, never under 3.2
      const { amount = 0.05, frequency = 4, octaves = 4, lacunarity = 2, gain = 0.5, ridged = false } = n;
      let sum = 0, norm = 0, a = 0.5, fr = 1;
      for (let i = 0; i < octaves; i++) { sum += a * fr * 3; norm += a; a *= gain; fr *= lacunarity; }
      return { bounds: grow(first.bounds, Math.abs(amount)), lip: lip + Math.abs(amount) * frequency * Math.max(3.2, 0.75 * sum / (norm || 1)) * (ridged ? 2 : 1) };
    }
    case 'color': case 'region': return first;
    default: throw new Error(`sdf: unknown node "${n.t}"`);
  }
}
/** Axis-aligned bounds of a box mapped point by point (corners and a grid of steps per axis). */
function mapBounds(b, f, steps = 1) {
  if (!b) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps; j++) for (let k = 0; k <= steps; k++) {
    const p = f([b.min[0] + (b.max[0] - b.min[0]) * i / steps, b.min[1] + (b.max[1] - b.min[1]) * j / steps, b.min[2] + (b.max[2] - b.min[2]) * k / steps]);
    for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], p[a]); max[a] = Math.max(max[a], p[a]); }
  }
  return { min, max };
}
