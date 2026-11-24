// Generates procedural texture sets off the main thread. Also rebuilds mip chains for sets loaded from the cache, builds
// meshes' levels of detail (type 'lods': tools/mesh/lod.js, cached in IndexedDB by mesh content and LOD code) and runs
// the kit's heavy modeling operations (type 'mesh': SDF meshing, CSG, unwrap, simplification; tools/mesh/ops.js, cached
// in IndexedDB by their inputs and the code they depend on).
import { TexCanvas, mipChain } from '../../tools/texture/canvas.js';
import * as builtin from '../../tools/texture/recipes.js';

self.onmessage = async ({ data }) => {
  const { id } = data;
  try {
    let baked;
    if (data.type === 'lods') {
      const r = await lods(data.mesh, data.opts || {});
      const transfer = r.levels.flatMap((l) => [l.data.vertices.buffer, l.data.indices.buffer, ...(l.meshlets ? [l.meshlets.vertices.buffer, l.meshlets.triangles.buffer] : [])]);
      if (r.meshlets) transfer.push(r.meshlets.vertices.buffer, r.meshlets.triangles.buffer);
      self.postMessage({ id, baked: r }, transfer);
      return;
    }
    if (data.type === 'call') { // a game's pure function run off the main thread (world streaming builds: engine/world/streaming.js)
      const r = await callJob(data);
      const transfer = [];
      const out = pack(r, transfer, new Set());
      self.postMessage({ id, baked: out }, transfer);
      return;
    }
    if (data.type === 'mesh') {
      const r = await meshJob(data.op, data.args);
      self.postMessage({ id, baked: r }, (await meshOps).transferables(r));
      return;
    }
    if (data.type === 'mips') {
      const { size, albedo, normal, orm } = data;
      baked = { size, albedo: mipChain(albedo, size, 'srgb'), normal: mipChain(normal, size, 'normal'), orm: mipChain(orm, size, 'linear') };
    } else {
      const { recipe, module, params, size, seed } = data;
      const lib = module ? await import(module) : builtin;
      const fn = lib[recipe] || (module ? lib.default : null);
      if (typeof fn !== 'function') throw new Error(`texture recipe "${recipe}" not found${module ? ' in ' + module : ''}`);
      const t = new TexCanvas(size, seed ?? 1);
      fn(t, params || {});
      baked = t.bake();
    }
    const transfer = [...baked.albedo, ...baked.normal, ...baked.orm].map((a) => a.buffer);
    self.postMessage({ id, baked }, transfer);
  } catch (e) {
    self.postMessage({ id, error: String(e && e.stack || e) });
  }
};

// levels of detail: persistent cache keyed by the mesh's bytes, the options and a hash of the LOD source code
// (opts.meshlets: also the meshlets of the mesh and of every level, tools/mesh/meshlets.js). Returns { levels, meshlets, ms }.
const LOD_SOURCES = ['../../tools/mesh/lod.js', '../../tools/mesh/simplify.js', '../../tools/mesh/meshlets.js'];
let lodLib, mlLib, lodVersion, lodDb;
async function lods(mesh, opts) {
  const t0 = performance.now();
  lodLib = lodLib || import('../../tools/mesh/lod.js');
  if (opts.meshlets) mlLib = mlLib || import('../../tools/mesh/meshlets.js');
  lodVersion = lodVersion || Promise.all(LOD_SOURCES.map((u) => fetch(new URL(u, import.meta.url)).then((r) => r.text()).catch(() => ''))).then((t) => hashText(t.join('\n')));
  lodDb = lodDb || openDb('motor-lods');
  const key = (await lodVersion) + ':' + hashArray(new Uint32Array(mesh.vertices.buffer, mesh.vertices.byteOffset, mesh.vertices.length)) + ':' +
    hashArray(mesh.indices) + ':' + mesh.stride + ':' + JSON.stringify(opts);
  const hit = await dbGet(await lodDb, key);
  if (hit?.levels) return { ...hit, ms: performance.now() - t0, cached: true };
  const { lodOff, ...lodOpts } = opts;
  const levels = lodOff ? [] : (await lodLib).buildLods(mesh, lodOpts).map((l) => ({ data: { vertices: l.data.vertices, indices: l.data.indices, triangles: l.data.triangles,
    stride: l.data.stride, attributes: l.data.attributes, bounds: l.data.bounds }, error: l.error, distance: l.distance }));
  let meshlets = null;
  if (opts.meshlets) {
    const ml = await mlLib;
    meshlets = ml.buildMeshlets(mesh);
    for (const l of levels) l.meshlets = ml.buildMeshlets(l.data);
  }
  const out = { levels, meshlets, ms: performance.now() - t0 };
  dbPut(await lodDb, key, out);
  return out;
}
function hashArray(a) { let h = 2166136261, g = 0x9e3779b9; for (let i = 0; i < a.length; i++) { h = Math.imul(h ^ a[i], 16777619); g = Math.imul(g ^ a[i], 2246822519); } return (h >>> 0).toString(36) + (g >>> 0).toString(36) + a.length.toString(36); }
function hashText(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function openDb(name) {
  return new Promise((resolve) => {
    try { const req = indexedDB.open(name, 1); req.onupgradeneeded = () => req.result.createObjectStore('lods'); req.onsuccess = () => resolve(req.result); req.onerror = () => resolve(null); }
    catch { resolve(null); }
  });
}
function dbGet(db, key) {
  if (!db) return null;
  return new Promise((resolve) => { try { const r = db.transaction('lods').objectStore('lods').get(key); r.onsuccess = () => resolve(r.result || null); r.onerror = () => resolve(null); } catch { resolve(null); } });
}
function dbPut(db, key, value) { if (!db) return; try { db.transaction('lods', 'readwrite').objectStore('lods').put(value, key); } catch { /* the cache is optional */ } }

// modeling operations: persistent cache keyed by the job's inputs and a hash of the code they run
let meshOps, meshVersion, meshDb;
async function meshJob(op, args) {
  meshOps = meshOps || import('../../tools/mesh/ops.js');
  const ops = await meshOps;
  meshVersion = meshVersion || Promise.all(ops.SOURCES.map((u) => fetch(new URL('../../tools/mesh/' + u, import.meta.url)).then((r) => r.text()).catch(() => ''))).then((t) => hashText(t.join('\n')));
  meshDb = meshDb || openDb('motor-meshes');
  const key = (await meshVersion) + ':' + op + ':' + ops.hashValue(args);
  const hit = await dbGet(await meshDb, key);
  if (hit) return { ...hit, cached: true };
  const t0 = performance.now(), out = ops.runOp(op, args);
  out.ms = performance.now() - t0;
  dbPut(await meshDb, key, out);
  return out;
}

// game functions run here: fn(...args, kit) from the game's module (export name), with the pure part of the kit (mesh
// toolkit, noise, math). Results are packed for the trip back: kit meshes become mesh data ({ meshData: true, vertices,
// indices, ... }), functions are dropped, typed arrays are transferred.
let workerKit;
async function callJob({ module, export: name, args }) {
  workerKit = workerKit || Promise.all([import('../../tools/mesh/index.js'), import('../../tools/noise.js'), import('../core/math.js')]).then(([mesh, noise, math]) => ({ ...mesh, noise, math }));
  const lib = await import(module), fn = lib[name || 'default'];
  if (typeof fn !== 'function') throw new Error(`"${name || 'default'}" is not a function exported by ${module}`);
  return fn(...(args || []), await workerKit);
}
function pack(v, transfer, seen) {
  if (v === null || typeof v !== 'object') return typeof v === 'function' ? undefined : v;
  if (ArrayBuffer.isView(v)) { if (!seen.has(v.buffer)) { seen.add(v.buffer); transfer.push(v.buffer); } return v; }
  if (typeof v.toData === 'function' && 'vertexCount' in v) { const d = v.toData(); return pack({ meshData: true, ...d }, transfer, seen); }
  if (Array.isArray(v)) return v.map((x) => pack(x, transfer, seen));
  const o = {};
  for (const [k, x] of Object.entries(v)) { const p = pack(x, transfer, seen); if (p !== undefined) o[k] = p; }
  return o;
}
