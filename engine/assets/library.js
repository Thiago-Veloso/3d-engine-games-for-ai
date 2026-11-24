// Asset library: loads asset modules from games/<game>/assets/<name>.js, builds them with the kit and uploads to the GPU.
// An asset module exports `build(params, kit)` returning { parts: [{ mesh, material }], collider? } (or a single { mesh, material }).
import * as meshKit from '../../tools/mesh/index.js';
import * as noise from '../../tools/noise.js';
import * as math from '../core/math.js';
import { buildLods } from '../../tools/mesh/lod.js';

/** Everything an asset author gets as `kit`. */
export const kit = {
  ...meshKit,
  noise,
  math,
  /** Material spec helper (documents the fields; returns the spec unchanged). */
  material: (spec) => spec,
  /** Procedural texture reference: kit.tex('bark', { color: '#5a4636' }, { module: '/games/<g>/textures/x.js', seed: 2 }). Without module: the engine's recipes (solid, waterNormal). */
  tex: (recipe, params = {}, { seed = 1, module } = {}) => ({ recipe, params, seed, module }),
};

export class AssetLibrary {
  constructor(renderer, game) {
    this.renderer = renderer;
    this.game = game;
    this.cache = new Map();
    this.materials = new Map();
    this.info = [];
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
    const p = (async () => {
      let build = nameOrFn;
      if (typeof nameOrFn === 'string') {
        const mod = await import(`/games/${this.game}/assets/${nameOrFn}.js`);
        build = mod.build || mod.default;
        if (!build) throw new Error(`asset ${nameOrFn} has no build() export`);
      }
      const t0 = performance.now();
      const res = await build(params, kit);
      return this.fromParts(res, typeof nameOrFn === 'string' ? nameOrFn : 'inline', params, performance.now() - t0);
    })();
    cache.set(key, p);
    return p;
  }
  /** Turns built meshes + material specs into a GPU asset. */
  fromParts(res, name = 'inline', params = {}, ms = 0) {
    const parts = (res.parts || [res]).filter((p) => p.mesh && p.mesh.vertexCount > 0);
    const asset = { name, params, parts: [], collider: res.collider, lights: res.lights, triangles: 0, buildMs: ms };
    for (const p of parts) {
      const data = p.mesh.toData(), spec = p.material || {};
      const mesh = this.renderer.createMesh(data, name);
      // automatic levels of detail (spec.lod === false or a terrain turns them off)
      if (spec.lod !== false && !spec.layers && !res.noLod) {
        mesh.lods = buildLods(data, { cards: (spec.alphaTest || 0) > 0 }).map((l, i) => {
          const lod = this.renderer.createMesh(l.data, name + ' lod'); lod.lodLevel = i + 1;
          return { mesh: lod, distance: l.distance };
        });
      }
      const material = this.material(spec);
      material.layouts.add(mesh.layout); // prewarm compiles this material for every vertex layout it is drawn with
      asset.parts.push({ mesh, material });
      asset.triangles += data.triangles;
    }
    const b = parts.map((p) => p.mesh.bounds());
    asset.bounds = b.length ? { min: [0, 1, 2].map((k) => Math.min(...b.map((x) => x.min[k]))), max: [0, 1, 2].map((k) => Math.max(...b.map((x) => x.max[k]))) } : { min: [0, 0, 0], max: [0, 0, 0] };
    this.info.push({ name, params, triangles: asset.triangles, parts: asset.parts.length, buildMs: Math.round(ms) });
    return asset;
  }
  /** Shares GPU materials between assets that use the same spec. */
  material(spec) {
    const key = JSON.stringify(spec);
    if (!this.materials.has(key)) this.materials.set(key, this.renderer.createMaterial(spec));
    return this.materials.get(key);
  }
  ready() { return Promise.all([...this.materials.values()].map((m) => m.ready)); }
}
