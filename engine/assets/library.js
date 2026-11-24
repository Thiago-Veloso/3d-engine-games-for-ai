// Asset library: loads asset modules from games/<game>/assets/<name>.js, builds them with the kit and uploads to the GPU.
// An asset module exports `build(params, kit)` returning { parts: [{ mesh, material }], collider? } (or a single { mesh, material }).
// Names ending in .glb / .gltf load an imported model instead (engine/assets/gltf.js, docs/import.md).
import * as meshKit from '../../tools/mesh/index.js';
import * as noise from '../../tools/noise.js';
import * as math from '../core/math.js';
import { buildLods } from '../../tools/mesh/lod.js';
import { loadGltf, sampleChannel, withJoint } from './gltf.js';
import { Skeleton, Clip } from '../animation/skeleton.js';
import { checkKeys } from '../core/validate.js';
import { isTerrainLayers } from '../render/shaders/layers.js';
import * as sdfShapes from '../../tools/mesh/sdf.js';
import { runOp, hashValue } from '../../tools/mesh/ops.js';
import { inspect } from '../../tools/mesh/inspect.js';

const MODEL_PARAMS = { scene: true, node: true, merge: true, scale: true, position: true, rotation: true, lod: true, meshlets: true, collider: true, skeleton: true };

// Heavy modeling operations run here (Node, or a page without a worker pool) or in the pool, cached across visits
// (AssetLibrary sets the pool runner). Inputs are copied to the worker, never transferred: the caller keeps its meshes.
let runMesh = async (op, args) => runOp(op, args);
// in-memory pixels (kit.pixels, kit.bake) go to the renderer's image loader once there is one (the AssetLibrary sets it)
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

/** A short hash of a mesh's bytes (vertices, indices, stride): equal meshes give equal keys. */
function contentKey(d) {
  const v = new Uint32Array(d.vertices.buffer, d.vertices.byteOffset, d.vertices.byteLength >> 2), x = d.indices;
  let h = 2166136261, g = 0x9e3779b9;
  for (let i = 0; i < v.length; i++) { h = Math.imul(h ^ v[i], 16777619); g = Math.imul(g ^ v[i], 2246822519); }
  for (let i = 0; i < x.length; i++) { h = Math.imul(h ^ x[i], 16777619); g = Math.imul(g ^ x[i], 2246822519); }
  return (h >>> 0).toString(36) + (g >>> 0).toString(36) + ':' + v.length + ':' + x.length + ':' + d.stride + ':';
}

/** Everything an asset author gets as `kit`. */
export const kit = {
  ...meshKit,
  noise,
  math,
  /** Material spec helper (documents the fields; returns the spec unchanged). */
  material: (spec) => spec,
  /** Procedural texture reference: kit.tex('bark', { color: '#5a4636' }, { module: '/games/<g>/textures/x.js', seed: 2 }). Without module: the engine's recipes (solid, waterNormal). */
  tex: (recipe, params = {}, { seed = 1, module } = {}) => ({ recipe, params, seed, module }),
  /**
   * Image file for a material slot (albedoMap, normalMap, ormMap, emissiveMap, maps): PNG, JPEG, WebP or KTX2. Path relative
   * to the game folder ('media/wood.jpg') or absolute. opts: fallback (an image used when a KTX2 cannot be read here),
   * channel ('r'|'g'|'b'|'a', inside kit.orm), srgb (maps only), y ('up' default: normal maps with green toward the top of
   * the image, OpenGL/glTF; 'down': DirectX-style and the engine's own recipes).
   */
  image: (path, opts = {}) => ({ image: path, ...opts }),
  /**
   * An ao/rough/metal texture (ormMap) composed from separate images: kit.orm({ ao, roughness, metallic, aoStrength,
   * roughnessFactor, metallicFactor }); each source a path or kit.image (channel: r for ao, g for roughness, b for metallic
   * by default; use channel 'r' for grayscale files). Factors are baked in: keep the material's roughness 1 and metallic 0.
   */
  orm: (o) => ({ orm: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? { image: v, channel: 'r' } : v])) }),
  /** Samples an imported animation channel at time t (seconds): engine/assets/gltf.js sampleChannel. */
  sampleChannel,
  /**
   * Skeleton from code: kit.skeleton([{ name, parent, at: [x,y,z] model-space | position (local), rotation, scale, tail }]).
   * Return it from a builder as `skeleton` (with skinned parts: kit.autoWeights(mesh, skeleton) or part.joint) to make
   * an animated asset. docs/animation.md.
   */
  skeleton: (list, opts) => Skeleton.from(list, opts),
  /** Clip from code: kit.clip({ name, duration, loop, relative, interpolation, tracks: { joint: { rotation, position, scale } }, events }). */
  clip: (spec) => Clip.from(spec),
  /**
   * Signed distance modeling (tools/mesh/sdf.js, docs/modeling.md): shapes (sphere, box, capsule, roundCone, extrude,
   * revolve, fromMesh, custom...) combined with smooth or chamfered union / subtract / intersect, domain operations and
   * noise displacement, colors and regions. `await kit.sdf.mesh(shape, opts)` meshes it (dual contouring, sharp features,
   * adaptive density) in the worker pool, cached across visits; `await kit.sdf.regions(shape, opts)` gives one mesh per region.
   */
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
  /**
   * Booleans on triangle meshes (tools/mesh/csg.js): exact planes, kept uvs and attributes, closed results for closed
   * inputs. kit.csg.subtract(wall, door, window[, { split: true }]) -> Mesh (or { a, b }: faces from the base, faces cut
   * by the cutters). Curved against curved at shallow angles: use kit.sdf.fromMesh booleans (always closed).
   */
  csg: { union: csgOp('union'), subtract: csgOp('subtract'), intersect: csgOp('intersect') },
  /**
   * Automatic uvs (tools/mesh/unwrap.js): charts by angle and hard edges, conformal flattening, then 'tile' (meters, for
   * repeating textures) or 'atlas' (packed in 0..1 at one texel density, for baked maps; target 'uv2' keeps the first set).
   * Returns a new Mesh (seams split vertices); `.unwrapStats` has charts, density and fill.
   */
  unwrap: async (mesh, opts = {}) => {
    const d = asData(mesh), r = await runMesh('unwrap', { mesh: d, opts }), m = asMesh(r.data);
    if (d.attributes?.includes('tangent') && (opts.target || 'uv') === 'uv') m.computeTangents();
    m.unwrapStats = r.stats; return m;
  },
  /**
   * An image from pixels in memory: kit.pixels({ width, height, data: Uint8Array RGBA }) -> an image ref for any material
   * slot or mask map (equal pixels give the same ref). Terrain masks: kit.pixels(t.mask((x, z, y, n) => [r, g, b, a], 512)).
   */
  pixels: (px) => pixelsRef(px),
  /**
   * Bakes a detailed source onto a cheap mesh's uvs (tools/mesh/bake.js, docs/modeling.md, Baking): high is a dense Mesh
   * (or mesh data) or a kit.sdf shape; opts: size (512), uv ('uv2' default when the mesh has it, else 'uv'), distance
   * (cage, m), ao (true), aoSamples (24), aoDistance (m), padding (4), seed. Runs in the worker pool, cached across visits.
   * Returns { normal, occlusion, uv, stats }: put it in the material as `bake` (combined with its tiling texture).
   */
  bake: async (low, high, opts = {}) => {
    const lowD = asData(low), uv = opts.uv || (lowD.attributes?.includes('uv2') ? 'uv2' : 'uv');
    const src = high instanceof sdfShapes.Shape ? { sdf: high.node } : high?.t ? { sdf: high } : asData(high);
    const r = await runMesh('bake', { low: lowD, high: src, opts: { ...opts, uv } });
    return { normal: { ...pixelsRef(r.normal, 'bake') }, occlusion: { ...pixelsRef(r.orm, 'bake') }, uv, stats: r.stats };
  },
  /** Mesh report (tools/mesh/inspect.js): topology, closed, degenerate faces, normals, uv stretch, overlap, texel density. */
  inspect: (mesh, opts) => inspect(asData(mesh), opts),
  /** The kit's simplification run in the worker pool (cached): same arguments and results as kit.simplify / simplifyChain. */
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
    this.lodJobs = new Set(); // levels of detail being built in the worker pool
    if (renderer.images) renderer.images.resolve = (u) => this.resolve(u);
    const pool = renderer.textures;
    if (pool?.run) runMesh = (op, args) => { this.meshJobs = (this.meshJobs || 0) + 1; return pool.run({ type: 'mesh', op, args }, [], false); }; // in order with the textures (first asked, first done)
    /** Parsed glTF/GLB for asset builders: await kit.gltf('media/x.glb') -> model (parts(), nodes, skins, animations...). */
    kit.gltf = (path) => this.gltf(path);
    if (renderer.images) { registerPixels = (key, px) => renderer.images.register(key, px); for (const [k, px] of pendingPixels) registerPixels(k, px); pendingPixels.clear(); }
  }
  /** Path relative to the game folder ('media/x.png') -> URL path; absolute paths and URLs stay as they are. */
  resolve(path) {
    if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(path)) return path;
    return `/games/${this.game}/${path}`;
  }
  /** Parsed glTF model, cached per file (shared by every asset made from it). */
  gltf(path) {
    const url = this.resolve(path);
    if (!this.models.has(url)) {
      const job = loadGltf(url, this.renderer.images);
      job.catch(() => { if (this.models.get(url) === job) this.models.delete(url); });
      this.models.set(url, job);
    }
    return this.models.get(url);
  }
  /**
   * Asset from a glTF/GLB file. params: scene (index), node (index or name: only that subtree), merge (default true: one
   * part per material), scale (number or [x, y, z]), position, rotation ([x, y, z] degrees) applied to the whole model,
   * lod (false: no automatic levels of detail; { ... }: their options, docs/assets.md), meshlets (true: GPU cluster
   * culling, docs/assets.md), collider (true: a box around the model; or a collider spec).
   */
  async loadModel(name, params) {
    checkKeys(params, MODEL_PARAMS, `model ${name} params`);
    const t0 = performance.now(), model = await this.gltf(name);
    const { scale, position, rotation } = params;
    const transform = scale !== undefined || position || rotation ? math.m4.trs(position || [0, 0, 0],
      rotation ? math.quat.euler(rotation[0] * math.DEG, rotation[1] * math.DEG, rotation[2] * math.DEG) : undefined, scale ?? 1) : null;
    // skinned or animated files become skeletal assets (skeleton: false bakes the rest pose as a static model)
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
  /** Loads and builds an asset by name (or a build function), cached by name + params. */
  async load(nameOrFn, params = {}) {
    let cache = this.cache;
    if (typeof nameOrFn === 'function') { // inline builders are cached per function object
      this.fnCache = this.fnCache || new WeakMap();
      if (!this.fnCache.has(nameOrFn)) this.fnCache.set(nameOrFn, new Map());
      cache = this.fnCache.get(nameOrFn);
    }
    const key = (typeof nameOrFn === 'string' ? nameOrFn : '') + JSON.stringify(params);
    if (cache.has(key)) return cache.get(key);
    this.loading = (this.loading || 0) + 1; // builds in flight (idle() waits for them, lazy ones included)
    const p = (async () => {
      let build = nameOrFn;
      if (typeof nameOrFn === 'string' && /\.(glb|gltf)$/i.test(nameOrFn)) return this.loadModel(nameOrFn, params);
      if (typeof nameOrFn === 'string') {
        const mod = await import(`/games/${this.game}/assets/${nameOrFn}.js`);
        build = mod.build || mod.default;
        if (!build) throw new Error(`asset ${nameOrFn} has no build() export`);
      }
      const t0 = performance.now();
      const res = await build(params, kit);
      return this.fromParts(res, typeof nameOrFn === 'string' ? nameOrFn : 'inline', params, performance.now() - t0);
    })();
    p.finally(() => { this.loading--; }).catch(() => {});
    p.catch(() => { if (cache.get(key) === p) cache.delete(key); }); // a failed build (a file still being written, a typo) is retried on the next request
    p.then((a) => { a.cached = { map: cache, key, job: p }; }, () => {}); // release() takes it out of the cache
    cache.set(key, p);
    return p;
  }
  /** Turns built meshes + material specs into a GPU asset. */
  fromParts(res, name = 'inline', params = {}, ms = 0) {
    // a part is { mesh: kit Mesh, material } or { data: mesh data (Mesh.toData() shape, e.g. from kit.gltf), material };
    // with a skeleton: parts with joints and weights are skinned, `joint: name` binds a whole part to one joint
    const parts = (res.parts || [res]).filter((p) => (p.mesh && p.mesh.vertexCount > 0) || (p.data && p.data.indices.length > 0));
    const skel = res.skeleton || null;
    const asset = { name, params, parts: [], collider: res.collider, lights: res.lights, triangles: 0, buildMs: ms };
    if (skel) {
      asset.skeleton = skel;
      const list = Array.isArray(res.clips) ? res.clips : Object.values(res.clips || {});
      asset.clips = new Map(list.map((c) => (c instanceof Clip ? c : Clip.from(c))).map((c) => [c.name, c]));
    }
    const levelInfo = []; // per part: triangles, then lods (triangles per level), meshlets (clusters per level), lodMs
    for (const p of parts) {
      let data = p.data || p.mesh.toData(), spec = p.material || {};
      if (skel && p.joint !== undefined) data = withJoint(data, skel.joint(p.joint));
      const skinned = !!skel && p.skinned !== false && data.attributes.includes('joints');
      if (skinned) skel.pad = Math.max(skel.pad, skinReach(data, skel));
      const mesh = this.renderer.createMesh(data, name);
      // automatic levels of detail (spec.lod === false or a terrain turns them off; spec.lod: { ... } passes options)
      const levels = { triangles: data.triangles }; levelInfo.push(levels);
      if (!res.noLod) this.buildLods(mesh, data, name, spec, levels, skinned);
      const material = this.material(spec);
      material.layouts.add(mesh.layout + (skinned ? '+skin' : '')); // prewarm compiles this material for every vertex layout it is drawn with
      asset.parts.push(this.keepData ? { mesh, material, skinned, data } : { mesh, material, skinned }); // keepData: the asset viewer inspects the mesh
      asset.triangles += data.triangles;
    }
    const b = parts.map((p) => (p.data ? p.data.bounds : p.mesh.bounds()));
    asset.bounds = b.length ? { min: [0, 1, 2].map((k) => Math.min(...b.map((x) => x.min[k]))), max: [0, 1, 2].map((k) => Math.max(...b.map((x) => x.max[k]))) } : { min: [0, 0, 0], max: [0, 0, 0] };
    if (!res.transient) this.info.push({ name, params, triangles: asset.triangles, parts: asset.parts.length, buildMs: Math.round(ms), levels: levelInfo }); // streamed cells' own meshes come and go
    return asset;
  }
  /**
   * Levels of detail for a mesh: card thinning and clustering here (fast), QEM simplification in the worker pool (cached
   * across visits), with the meshlets of every level when the material asks for them (`meshlets: true`, GPU culling:
   * render/meshlets.js). The mesh draws at full detail until its levels arrive; ready() waits for them.
   */
  buildLods(mesh, data, name, spec, info, skinned) {
    const lodOn = spec.lod !== false && !isTerrainLayers(spec.layers);
    const wantMeshlets = !!spec.meshlets && !skinned && !isTerrainLayers(spec.layers) && !(spec.alphaTest > 0) && (spec.opacity ?? 1) >= 1 && !(spec.transmission > 0);
    const opts = { ...(typeof spec.lod === 'object' ? spec.lod : {}), cards: (spec.alphaTest || 0) > 0 };
    const attach = (levels) => {
      if (mesh.released) return; // its cell unloaded while the levels were being built
      mesh.lods = levels.map((l, i) => {
        const lod = this.renderer.createMesh(l.data, name + ' lod'); lod.lodLevel = i + 1;
        return { mesh: lod, distance: l.distance, error: l.error, triangles: l.data.triangles };
      });
      if (info) info.lods = mesh.lods.map((l) => l.triangles);
    };
    if (!wantMeshlets && (!lodOn || data.triangles < 300)) return;
    const pool = this.renderer.textures;
    if (!wantMeshlets && (opts.cards || opts.method === 'cluster' || !pool?.run)) return attach(buildLods(data, opts));
    if (wantMeshlets) { opts.meshlets = true; if (!lodOn || opts.method === 'cluster') opts.lodOff = true; }
    // equal meshes (one shape built for several materials or params) share one job in the page; across visits the
    // worker's IndexedDB cache does the same
    const key = contentKey(data) + JSON.stringify(opts);
    this.lodShared = this.lodShared || new Map();
    if (!this.lodShared.has(key)) {
      const copy = { vertices: data.vertices.slice(), indices: data.indices.slice(), triangles: data.triangles, stride: data.stride, attributes: data.attributes, bounds: data.bounds };
      const run = pool.run({ type: 'lods', mesh: copy, opts }, [copy.vertices.buffer, copy.indices.buffer], true);
      run.catch(() => { if (this.lodShared.get(key) === run) this.lodShared.delete(key); }); // a failed job is retried next time
      this.lodShared.set(key, run);
    }
    mesh.lodKey = key;
    const job = this.lodShared.get(key).then((r) => {
      attach(r.levels);
      if (r.meshlets && !mesh.released) {
        mesh.meshletGPU = this.renderer.createMeshlets([{ data, meshlets: r.meshlets, error: 0 }, ...r.levels], name);
        this.renderer.meshletMeshes = (this.renderer.meshletMeshes || 0) + 1;
        this.renderer.staticVersion = -1; // regroup the batches with the meshlet path
        if (info) info.meshlets = mesh.meshletGPU.clusterCounts;
      }
      if (info) info.lodMs = Math.round(r.ms);
    }, (err) => {
      console.warn(`[motor] levels of detail for ${name} failed: ${err.message.split('\n')[0]}`);
    });
    this.lodJobs.add(job); job.finally(() => this.lodJobs.delete(job));
  }
  /**
   * Frees an asset once nothing draws it: its GPU meshes (and their levels of detail), and each material it used when no
   * other live asset uses an equal spec (with the material, its texture set, images and maps lose one use each; the last
   * use frees them, and the last material of a custom shader drops its pipelines). Destroyed after the batches of `region`
   * (or the base world) were rebuilt without them. Streamed cells release their own meshes; a game releases an asset it
   * no longer places (scene.releaseAsset: a state swapped out by setAsset, a variant made for one moment). A cached asset
   * leaves the cache: asking for it again builds it again.
   */
  release(asset, region) {
    if (!asset || asset.released) return;
    asset.released = true;
    const c = asset.cached;
    if (c && c.map.get(c.key) === c.job) c.map.delete(c.key);
    const r = this.renderer;
    for (const p of asset.parts) {
      p.mesh.released = true; r.releaseQueue.push({ mesh: p.mesh, region, frame: r.frameNo || 0 });
      if (p.mesh.lodKey) this.lodShared?.delete(p.mesh.lodKey); // its levels (full vertex arrays) are not kept for a mesh that is gone
      this.dropMaterial(p.material, region);
    }
  }
  /** Shares GPU materials between assets that use the same spec, counting the parts that use each. */
  material(spec) {
    const key = JSON.stringify(spec);
    let m = this.materials.get(key);
    if (!m) { m = this.renderer.createMaterial(spec); m.key = key; m.refs = 0; this.materials.set(key, m); }
    m.refs++;
    return m;
  }
  /** One part using `m` is gone; the last one queues the material to be destroyed once nothing draws it. */
  dropMaterial(m, region) {
    if (!m || --m.refs > 0) return;
    if (this.materials.get(m.key) === m) this.materials.delete(m.key); // an equal spec asked again makes a new one
    const r = this.renderer;
    r.releaseQueue.push({ material: m, region, frame: r.frameNo || 0 });
  }
  ready() { return Promise.all([...[...this.materials.values()].map((m) => m.ready), ...this.lodJobs]); }
}

/** Largest distance of a skinned vertex from the bind position of its main joint (bounds of posed characters). */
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
