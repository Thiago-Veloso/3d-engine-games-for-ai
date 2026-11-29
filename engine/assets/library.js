import { REF } from '../core/state.js';
import * as meshKit from '../../tools/mesh/index.js';
import * as noise from '../../tools/noise.js';
import * as math from '../core/math.js';
import { buildLods } from '../../tools/mesh/lod.js';
import { loadGltf, sampleChannel, withJoint } from './gltf.js';
import { Skeleton, Clip } from '../animation/skeleton.js';
import { PoseLibrary, mirrorPose, mirrorClip, mirrorName, clipFromPoses } from '../animation/poses.js';
import { detectContacts } from '../animation/contacts.js';
import { recordSoles } from '../animation/feet.js';
import { checkKeys } from '../core/validate.js';
import { isTerrainLayers } from '../render/shaders/layers.js';
import * as sdfShapes from '../../tools/mesh/sdf.js';
import { runOp, hashValue } from '../../tools/mesh/ops.js';
import { inspect } from '../../tools/mesh/inspect.js';
import { trimSheet, trimWGSL, trimMap } from '../../tools/mesh/trim.js';
import * as referenceTools from '../../tools/view/reference.js';

const MODEL_PARAMS = { scene: true, node: true, merge: true, scale: true, position: true, rotation: true, lod: true, meshlets: true, collider: true, skeleton: true };

let runMesh = async (op, args) => runOp(op, args), meshWorkers = 1;
const pendingPixels = new Map();
let registerPixels = (key, px) => pendingPixels.set(key, px);
const pixelsRef = (px, prefix = 'pixels') => { const key = `${prefix}:${hashValue(px.data)}:${px.width}x${px.height}`; registerPixels(key, px); return { image: key }; };
const asData = (m) => (m && m.toData ? m.toData() : m);
const asMesh = (d) => meshKit.Mesh.fromData(d);
const nodeOf = (shape) => (shape instanceof sdfShapes.Shape ? shape.node : shape);
function warnOpen(what, d, inputs) {
  const closed = (x) => inspect(x).topology.closed;
  if (inputs.every(closed) && !closed(d)) console.warn(`[motor] ${what}: the result is not watertight (curved faces crossing at shallow angles); kit.sdf.fromMesh() booleans are always closed`);
}
const csgOp = (op) => async (...args) => {
  const opts = args.length > 2 && !(args[args.length - 1].toData || args[args.length - 1].vertices) ? args.pop() : {};
  const meshes = args.map(asData), r = await runMesh('csg', { op, meshes, opts });
  if (opts.split) return { a: asMesh(r.data.a), b: asMesh(r.data.b) };
  if (opts.check !== false) warnOpen(`csg ${op}`, r.data, meshes);
  return asMesh(r.data);
};

function contentKey(d) {
  const v = new Uint32Array(d.vertices.buffer, d.vertices.byteOffset, d.vertices.byteLength >> 2), x = d.indices;
  let h = 2166136261, g = 0x9e3779b9;
  for (let i = 0; i < v.length; i++) { h = Math.imul(h ^ v[i], 16777619); g = Math.imul(g ^ v[i], 2246822519); }
  for (let i = 0; i < x.length; i++) { h = Math.imul(h ^ x[i], 16777619); g = Math.imul(g ^ x[i], 2246822519); }
  return (h >>> 0).toString(36) + (g >>> 0).toString(36) + ':' + v.length + ':' + x.length + ':' + d.stride + ':';
}

export const kit = {
  ...meshKit,
  noise,
  math,
  material: (spec) => spec,
  tex: (recipe, params = {}, { seed = 1, module, solid } = {}) => ({ recipe, params, seed, module, ...(solid ? { solid: solid === true ? 'uv2' : solid } : {}) }),
  image: (path, opts = {}) => ({ image: path, ...opts }),
  orm: (o) => ({ orm: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? { image: v, channel: 'r' } : v])) }),
  sampleChannel,
  skeleton: (list, opts) => Skeleton.from(list, opts),
  clip: (spec) => Clip.from(spec),
  poses: (skel, specs, opts) => new PoseLibrary(skel, specs, opts),
  mirrorPose, mirrorClip, mirrorName,
  clipFromPoses: (skel, name, keys, opts) => clipFromPoses(skel, name, keys, opts),
  contacts: (clip, skel, feet, opts) => detectContacts(clip, skel, feet, opts),
  sdf: {
    ...sdfShapes,
    mesh: async (shape, opts = {}) => {
      const r = await runMesh('sdf', { shape: nodeOf(shape), opts });
      const m = r.regions.length === 1 ? asMesh(r.regions[0].data) : meshKit.Mesh.merge(...r.regions.map((g) => asMesh(g.data)));
      m.stats = r.stats; return m;
    },
    regions: async (shape, opts = {}) => {
      const r = await runMesh('sdf', { shape: nodeOf(shape), opts }), out = {};
      for (const g of r.regions) { out[g.name] = asMesh(g.data); out[g.name].stats = r.stats; }
      return out;
    },
  },
  csg: { union: csgOp('union'), subtract: csgOp('subtract'), intersect: csgOp('intersect') },
  unwrap: async (mesh, opts = {}) => {
    const d = asData(mesh), r = await runMesh('unwrap', { mesh: d, opts }), m = asMesh(r.data);
    if (d.attributes?.includes('tangent') && (opts.target || 'uv') === 'uv') m.computeTangents();
    m.unwrapStats = r.stats; return m;
  },
  facet: async (mesh, opts = {}) => {
    const r = await runMesh('facet', { mesh: asData(mesh), opts }), m = asMesh(r.data);
    m.facetStats = r.stats; return m;
  },
  skinWeights: async (mesh, skel, opts = {}) => {
    const segs = meshKit.boneSegments(skel), allowed = new Set((opts.only ? [].concat(opts.only) : skel.names).map((n) => skel.joint(n)));
    for (const n of [].concat(opts.exclude || [])) allowed.delete(skel.joint(n));
    const bones = [...allowed].map((j) => ({ joint: j, segments: segs[j] })), { only, exclude, ...rest } = opts;
    const r = await runMesh('skinWeights', { mesh: asData(mesh), bones, opts: rest }), m = mesh.toData ? mesh : asMesh(mesh);
    for (let v = 0; v < m.vertexCount; v++) m.setAttribute(v, 'joints', Array.from(r.joints.subarray(v * 4, v * 4 + 4))).setAttribute(v, 'weights', Array.from(r.weights.subarray(v * 4, v * 4 + 4)));
    m.skinStats = r.stats; return m;
  },
  reference: {
    measure: async (image, opts = {}) => referenceTools.measure(await referenceTools.loadImage(image), opts),
    silhouette: async (image, opts = {}) => referenceTools.silhouette(await referenceTools.loadImage(image), opts),
  },
  pixels: (px) => pixelsRef(px),
  bake: async (low, high, opts = {}) => {
    const lowD = asData(low), uv = opts.uv || (lowD.attributes?.includes('uv2') ? 'uv2' : 'uv');
    const src = high instanceof sdfShapes.Shape ? { sdf: high.node } : high?.t ? { sdf: high } : asData(high);
    const size = opts.size || 512, n = Math.max(1, Math.min(meshWorkers * 2, Math.floor(size / 32)));
    let r;
    if (n === 1) r = await runMesh('bake', { low: lowD, high: src, opts: { ...opts, uv } });
    else {
      const t0 = performance.now(), cuts = Array.from({ length: n + 1 }, (_, i) => Math.round((size * i) / n));
      const tiles = await Promise.all(cuts.slice(0, -1).map((y, i) => runMesh('bakeTile', { low: lowD, high: src, opts: { ...opts, uv, rows: [y, cuts[i + 1]] } })));
      r = await runMesh('bakeFinish', { tiles, opts });
      r.stats.ms = Math.round(performance.now() - t0);
    }
    return { normal: { ...pixelsRef(r.normal, 'bake') }, occlusion: { ...pixelsRef(r.orm, 'bake') }, uv, ...(opts.space === 'object' ? { space: 'object' } : {}), stats: r.stats };
  },
  inspect: (mesh, opts) => inspect(asData(mesh), opts),
  trim: {
    sheet: trimSheet,
    wgsl: trimWGSL,
    map: async (mesh, sheet, opts = {}) => {
      const d = asData(mesh), hasUv = opts.unwrap === false;
      const tiled = hasUv ? d : (await runMesh('unwrap', { mesh: d, opts: { layout: 'tile', angle: opts.angle, crease: opts.crease } })).data;
      const r = trimMap(tiled, sheet, opts), m = asMesh(r.data);
      if (d.groups && tiled === d) { m.groupNames = d.groups.names.slice(); m.tg = Array.from(d.groups.ids); }
      m.trimStats = r.stats; return m;
    },
  },
  offthread: {
    simplify: async (data, opts = {}) => (await runMesh('simplify', { mesh: asData(data), opts })).data,
    simplifyChain: async (data, targets, opts = {}) => (await runMesh('simplifyChain', { mesh: asData(data), targets, opts })).levels,
  },
};

export class AssetLibrary {
  constructor(renderer, game) {
    this.renderer = renderer;
    this.game = game;
    this.cache = new Map();
    this.materials = new Map();
    this.models = new Map();
    this.info = [];
    this.lodJobs = new Set();
    if (renderer.images) renderer.images.resolve = (u) => this.resolve(u);
    const pool = renderer.textures;
    if (pool?.run) { runMesh = (op, args) => { this.meshJobs = (this.meshJobs || 0) + 1; return pool.run({ type: 'mesh', op, args }, [], false); }; meshWorkers = pool.workers?.length || 1; }
    kit.gltf = (path) => this.gltf(path);
    if (renderer.images) { registerPixels = (key, px) => renderer.images.register(key, px); for (const [k, px] of pendingPixels) registerPixels(k, px); pendingPixels.clear(); }
  }
  resolve(path) {
    if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(path)) return path;
    return `/games/${this.game}/${path}`;
  }
  gltf(path) {
    const url = this.resolve(path);
    if (!this.models.has(url)) {
      const job = loadGltf(url, this.renderer.images);
      job.catch(() => { if (this.models.get(url) === job) this.models.delete(url); });
      this.models.set(url, job);
    }
    return this.models.get(url);
  }
  async loadModel(name, params) {
    checkKeys(params, MODEL_PARAMS, `model ${name} params`);
    const t0 = performance.now(), model = await this.gltf(name);
    const { scale, position, rotation } = params;
    const transform = scale !== undefined || position || rotation ? math.m4.trs(position || [0, 0, 0],
      rotation ? math.quat.euler(rotation[0] * math.DEG, rotation[1] * math.DEG, rotation[2] * math.DEG) : undefined, scale ?? 1) : null;
    const rig = params.skeleton !== false ? model.rig({ scene: params.scene, node: params.node, merge: params.merge !== false, transform }) : null;
    let parts = rig ? rig.parts : model.parts({ scene: params.scene, node: params.node, merge: params.merge !== false, transform });
    if (params.lod !== undefined && params.lod !== true) parts = parts.map((p) => ({ ...p, material: { ...p.material, lod: params.lod } }));
    if (params.meshlets) parts = parts.map((p) => ({ ...p, material: { ...p.material, meshlets: true } }));
    const res = { parts, ...(rig ? { skeleton: rig.skeleton, clips: rig.clips } : {}) };
    if (params.collider) {
      const b = boundsOfParts(parts);
      res.collider = params.collider === true ? { type: 'box', size: [0, 1, 2].map((k) => b.max[k] - b.min[k]), center: [(b.min[0] + b.max[0]) / 2, b.min[1], (b.min[2] + b.max[2]) / 2] } : params.collider;
    }
    const asset = this.fromParts(res, name, params, performance.now() - t0);
    asset.model = model;
    return asset;
  }
  async load(nameOrFn, params = {}) {
    let cache = this.cache;
    if (typeof nameOrFn === 'function') {
      this.fnCache = this.fnCache || new WeakMap();
      if (!this.fnCache.has(nameOrFn)) this.fnCache.set(nameOrFn, new Map());
      cache = this.fnCache.get(nameOrFn);
    }
    const key = (typeof nameOrFn === 'string' ? nameOrFn : '') + JSON.stringify(params);
    if (cache.has(key)) return cache.get(key);
    this.loading = (this.loading || 0) + 1;
    const glb = typeof nameOrFn === 'string' && /\.(glb|gltf)$/i.test(nameOrFn), bakeKey = (this.pack || this.recorder) && !glb ? this.bakeKey(nameOrFn, params) : null;
    const p = (async () => {
      let build = nameOrFn, runtime = typeof nameOrFn === 'function' && nameOrFn.runtime;
      if (glb) return this.loadModel(nameOrFn, params);
      const name = typeof nameOrFn === 'string' ? nameOrFn : 'inline';
      if (bakeKey && this.pack?.has('asset', bakeKey)) { const t0 = performance.now(), baked = await this.pack.get('asset', bakeKey); return this.fromParts(baked, name, params, performance.now() - t0); }
      if (typeof nameOrFn === 'string') {
        const mod = await import(nameOrFn.startsWith('/') ? (nameOrFn.endsWith('.js') ? nameOrFn : nameOrFn + '.js') : `/games/${this.game}/assets/${nameOrFn}.js`);
        build = mod.build || mod.default;
        runtime = !!mod.runtime;
        if (!build) throw new Error(`asset ${nameOrFn} has no build() export`);
      }
      const t0 = performance.now();
      const res = await build(params, kit);
      if (this.recorder && bakeKey) this.recorder.asset(bakeKey, res, { name, runtime, ms: performance.now() - t0 });
      return this.fromParts(res, name, params, performance.now() - t0);
    })();
    p.finally(() => { this.loading--; }).catch(() => {});
    p.catch(() => { if (cache.get(key) === p) cache.delete(key); });
    p.then((a) => { a.cached = { map: cache, key, job: p }; }, () => {});
    cache.set(key, p);
    return p;
  }
  data(fn, params = {}) {
    const memo = this.dataMemo || (this.dataMemo = new Map()), seen = this.dataFns || (this.dataFns = new Map());
    const base = (fn.name || 'inline') + '|' + JSON.stringify(params), list = seen.get(base) || [];
    let i = list.indexOf(fn);
    if (i < 0) { i = list.length; list.push(fn); seen.set(base, list); }
    const key = base + '|' + i;
    if (!memo.has(key)) {
      const job = (async () => {
        if (this.pack?.has('data', key)) return this.pack.get('data', key);
        const t0 = performance.now(), v = await fn(params, kit);
        this.recorder?.data(key, v, Math.round(performance.now() - t0));
        return v;
      })();
      job.catch(() => { if (memo.get(key) === job) memo.delete(key); });
      memo.set(key, job);
    }
    return memo.get(key);
  }
  bakeKey(nameOrFn, params) {
    const base = JSON.stringify(params);
    if (typeof nameOrFn === 'string') return nameOrFn + '|' + base;
    const seen = this.bakeFns || (this.bakeFns = new Map()), k = (nameOrFn.name || 'inline') + '|' + base, list = seen.get(k) || [];
    let i = list.indexOf(nameOrFn);
    if (i < 0) { i = list.length; list.push(nameOrFn); seen.set(k, list); }
    return 'fn:' + k + '|' + i;
  }
  fromParts(res, name = 'inline', params = {}, ms = 0) {
    const parts = (res.parts || [res]).filter((p) => (p.mesh && p.mesh.vertexCount > 0) || (p.data && p.data.indices.length > 0));
    const skel = res.skeleton || null;
    const asset = { name, params, parts: [], collider: res.collider, lights: res.lights, triangles: 0, buildMs: ms };
    Object.defineProperty(asset, REF, { value: true });
    if (skel) {
      asset.skeleton = skel;
      const list = Array.isArray(res.clips) ? res.clips : Object.values(res.clips || {});
      asset.clips = new Map(list.map((c) => (c instanceof Clip ? c : Clip.from(c))).map((c) => [c.name, c]));
    }
    const levelInfo = [];
    for (const p of parts) {
      let data = p.data || p.mesh.toData(), spec = p.material || {};
      if (skel && p.joint !== undefined) data = withJoint(data, skel.joint(p.joint));
      const skinned = !!skel && p.skinned !== false && data.attributes.includes('joints');
      if (skinned) { skel.pad = Math.max(skel.pad, skinReach(data, skel)); recordSoles(data, skel); }
      const mesh = this.renderer.createMesh(data, name);
      const levels = { triangles: data.triangles }; levelInfo.push(levels);
      if (!res.noLod) this.buildLods(mesh, data, name, spec, levels, skinned);
      if (res.compress !== undefined && spec.compress === undefined) spec = { ...spec, compress: !!res.compress };
      const material = this.material(spec, data);
      material.layouts.add(mesh.layout + (skinned ? '+skin' : ''));
      const partName = p.name || (data.groups?.names.length === 1 ? data.groups.names[0] : undefined);
      if (partName) levels.name = partName;
      if (data.groups?.names.length > 1) levels.names = data.groups.names.slice();
      asset.parts.push(this.keepData ? { mesh, material, skinned, data, name: partName } : { mesh, material, skinned, name: partName });
      asset.triangles += data.triangles;
    }
    const b = parts.map((p) => (p.data ? p.data.bounds : p.mesh.bounds()));
    asset.bounds = b.length ? { min: [0, 1, 2].map((k) => Math.min(...b.map((x) => x.min[k]))), max: [0, 1, 2].map((k) => Math.max(...b.map((x) => x.max[k]))) } : { min: [0, 0, 0], max: [0, 0, 0] };
    if (!res.transient) { const entry = { name, params, triangles: asset.triangles, parts: asset.parts.length, buildMs: Math.round(ms), levels: levelInfo }; Object.defineProperty(entry, 'asset', { value: asset }); this.info.push(entry); }
    return asset;
  }
  buildLods(mesh, data, name, spec, info, skinned) {
    const lodOn = spec.lod !== false && !isTerrainLayers(spec.layers);
    const wantMeshlets = !!spec.meshlets && !skinned && !isTerrainLayers(spec.layers) && !(spec.alphaTest > 0) && (spec.opacity ?? 1) >= 1 && !(spec.transmission > 0);
    const opts = { ...(spec.bake?.space === 'object' && spec.bake.normal ? { shading: 0 } : {}), ...(typeof spec.lod === 'object' ? spec.lod : {}), cards: (spec.alphaTest || 0) > 0 };
    const attach = (levels) => {
      if (mesh.released) return;
      mesh.lods = levels.map((l, i) => {
        const lod = this.renderer.createMesh(l.data, name + ' lod'); lod.lodLevel = i + 1;
        return { mesh: lod, distance: l.distance, error: l.error, triangles: l.data.triangles };
      });
      if (info) info.lods = mesh.lods.map((l) => l.triangles);
    };
    if (!wantMeshlets && (!lodOn || data.triangles < 300)) return;
    const pool = this.renderer.textures, sync = !wantMeshlets && (opts.cards || opts.method === 'cluster' || !pool?.run);
    if (wantMeshlets) { opts.meshlets = true; if (!lodOn || opts.method === 'cluster') opts.lodOff = true; }
    const key = contentKey(data) + JSON.stringify(opts);
    this.lodShared = this.lodShared || new Map();
    if (!this.lodShared.has(key) && this.pack?.has('lod', key)) this.lodShared.set(key, this.pack.get('lod', key));
    if (sync && !this.lodShared.has(key)) { const t0 = performance.now(), levels = buildLods(data, opts); this.recorder?.put('lod', key, { levels, meshlets: null, ms: performance.now() - t0 }); return attach(levels); }
    if (!this.lodShared.has(key)) {
      const copy = { vertices: data.vertices.slice(), indices: data.indices.slice(), triangles: data.triangles, stride: data.stride, attributes: data.attributes, bounds: data.bounds };
      const run = pool.run({ type: 'lods', mesh: copy, opts }, [copy.vertices.buffer, copy.indices.buffer], true);
      run.catch(() => { if (this.lodShared.get(key) === run) this.lodShared.delete(key); });
      this.lodShared.set(key, run);
    }
    mesh.lodKey = key;
    const job = this.lodShared.get(key).then((r) => {
      this.recorder?.put('lod', key, r);
      attach(r.levels);
      if (r.meshlets && !mesh.released) {
        mesh.meshletGPU = this.renderer.createMeshlets([{ data, meshlets: r.meshlets, error: 0 }, ...r.levels], name);
        this.renderer.meshletMeshes = (this.renderer.meshletMeshes || 0) + 1;
        this.renderer.staticVersion = -1;
        if (info) info.meshlets = mesh.meshletGPU.clusterCounts;
      }
      if (info) info.lodMs = Math.round(r.ms);
    }, (err) => {
      console.warn(`[motor] levels of detail for ${name} failed: ${err.message.split('\n')[0]}`);
    });
    this.lodJobs.add(job); job.finally(() => this.lodJobs.delete(job));
  }
  release(asset, region) {
    if (!asset || asset.released) return;
    asset.released = true;
    const c = asset.cached;
    if (c && c.map.get(c.key) === c.job) c.map.delete(c.key);
    const r = this.renderer;
    for (const p of asset.parts) {
      p.mesh.released = true; r.releaseQueue.push({ mesh: p.mesh, region, frame: r.frameNo || 0 });
      if (p.mesh.lodKey) this.lodShared?.delete(p.mesh.lodKey);
      this.dropMaterial(p.material, region);
    }
  }
  material(spec, data = null) {
    const solid = data && [spec.texture, ...(Array.isArray(spec.layers) ? spec.layers.map((l) => l?.texture) : [])].some((r) => r?.solid);
    const gkey = solid ? contentKey(data) : '', key = JSON.stringify(spec) + gkey;
    let m = this.materials.get(key);
    if (!m) { m = this.renderer.createMaterial(spec, solid ? { geometry: data, geometryKey: gkey } : {}); m.key = key; m.refs = 0; this.materials.set(key, m); }
    m.refs++;
    return m;
  }
  dropMaterial(m, region) {
    if (!m || --m.refs > 0) return;
    if (this.materials.get(m.key) === m) this.materials.delete(m.key);
    const r = this.renderer;
    r.releaseQueue.push({ material: m, region, frame: r.frameNo || 0 });
  }
  ready() { return Promise.all([...[...this.materials.values()].map((m) => m.ready), ...this.lodJobs]); }
}

function skinReach(data, skel) {
  const s = data.stride, jo = 12 + (data.attributes.includes('tangent') ? 4 : 0) + (data.attributes.includes('uv2') ? 2 : 0), v = data.vertices, bind = [];
  let r = 0;
  for (let o = 0; o < v.length; o += s) {
    let k = 0; for (let c = 1; c < 4; c++) if (v[o + jo + 4 + c] > v[o + jo + 4 + k]) k = c;
    const e = v[o + jo + k] | 0, b = bind[e] || (bind[e] = e < skel.paletteCount ? skel.bindPosition(e) : [0, 0, 0]);
    r = Math.max(r, Math.hypot(v[o] - b[0], v[o + 1] - b[1], v[o + 2] - b[2]));
  }
  return r;
}
function boundsOfParts(parts) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p.data.bounds.min[k]); max[k] = Math.max(max[k], p.data.bounds.max[k]); }
  return { min, max };
}
