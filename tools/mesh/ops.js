import { contourShape } from './contour.js';
import { csg } from './csg.js';
import { unwrap } from './unwrap.js';
import { simplify, simplifyChain } from './simplify.js';
import { bake, bakeTile, bakeFinish } from './bake.js';
import { facet } from './facet.js';
import { skinWeights } from './skinvox.js';

export const SOURCES = ['ops.js', 'bake.js', 'sdf.js', 'contour.js', 'csg.js', 'unwrap.js', 'simplify.js', 'meshdist.js', 'flip.js', 'facet.js', 'skinvox.js', '../noise.js', '../../engine/core/math.js'];

export function runOp(op, args) {
  switch (op) {
    case 'sdf': return contourShape(args.shape, args.opts || {});
    case 'csg': {
      const [first, ...rest] = args.meshes, o = args.opts || {};
      if (!rest.length) return { data: first };
      if (args.op === 'subtract') {
        const cutter = rest.reduce((acc, m) => (acc ? csg('union', acc, m) : m), null);
        return { data: csg('subtract', first, cutter, o) };
      }
      let acc = first;
      for (let i = 0; i < rest.length; i++) acc = csg(args.op, acc, rest[i], i === rest.length - 1 ? o : {});
      return { data: acc };
    }
    case 'unwrap': return unwrap(args.mesh, args.opts || {});
    case 'simplify': return { data: simplify(args.mesh, args.opts || {}) };
    case 'simplifyChain': return { levels: simplifyChain(args.mesh, args.targets, args.opts || {}) };
    case 'facet': return facet(args.mesh, args.opts || {});
    case 'skinWeights': return skinWeights(args.mesh, args.bones, args.opts || {});
    case 'bake': return bake(args.low, args.high, args.opts || {});
    case 'bakeTile': return bakeTile(args.low, args.high, args.opts || {});
    case 'bakeFinish': return bakeFinish(args.tiles, args.opts || {});
    default: throw new Error(`unknown mesh operation "${op}"`);
  }
}

export function transferables(r, out = []) {
  if (!r || typeof r !== 'object') return out;
  if (ArrayBuffer.isView(r)) { if (!out.includes(r.buffer)) out.push(r.buffer); return out; }
  for (const k in r) transferables(r[k], out);
  return out;
}

export function hashValue(v) {
  let h1 = 2166136261, h2 = 0x9e3779b9;
  const mix = (x) => { h1 = Math.imul(h1 ^ x, 16777619); h2 = Math.imul(h2 ^ x, 2246822519); };
  const str = (s) => { for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i)); mix(0xff); };
  const walk = (x) => {
    if (x === null || x === undefined) { mix(1); return; }
    if (typeof x === 'number') { str(String(x)); return; }
    if (typeof x === 'string' || typeof x === 'boolean') { str(typeof x + String(x)); return; }
    if (ArrayBuffer.isView(x)) {
      str(x.constructor.name + x.length);
      const u8 = new Uint8Array(x.buffer, x.byteOffset, x.byteLength), n4 = Math.floor(x.byteLength / 4);
      const u32 = (x.byteOffset % 4 === 0) ? new Uint32Array(x.buffer, x.byteOffset, n4) : null;
      if (u32) for (let i = 0; i < n4; i++) mix(u32[i]); else for (let i = 0; i < n4 * 4; i++) mix(u8[i]);
      for (let i = n4 * 4; i < x.byteLength; i++) mix(u8[i]);
      return;
    }
    if (Array.isArray(x)) { mix(2); for (const y of x) walk(y); mix(3); return; }
    if (typeof x === 'object') { mix(4); for (const k of Object.keys(x).sort()) { str(k); walk(x[k]); } mix(5); return; }
    str(String(x));
  };
  walk(v);
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
