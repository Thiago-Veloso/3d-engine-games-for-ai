// glTF 2.0 / GLB loader: meshes (every primitive, triangles, strips and fans), PBR metal/rough materials mapped to engine
// material specs with image slots, the node tree with local and world matrices, skins and animations as plain data
// (for skeletal animation), KHR_lights_punctual and cameras as data. Zero dependencies; accessors may be interleaved,
// sparse or quantized (KHR_mesh_quantization). Meshes come out in the engine's conventions (mesh data like
// Mesh.toData(), normal maps with tangents along +v: see docs/import.md).
import { m4 } from '../core/math.js';
import { warn } from '../core/validate.js';
import { Skeleton, Clip } from '../animation/skeleton.js';

const COMP = { 5120: [Int8Array, 1, 127], 5121: [Uint8Array, 1, 255], 5122: [Int16Array, 2, 32767], 5123: [Uint16Array, 2, 65535], 5125: [Uint32Array, 4, 0], 5126: [Float32Array, 4, 0] };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const GET = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' };
/** Extensions the loader understands; a file that requires any other one is refused with its name. */
export const GLTF_EXTENSIONS = ['KHR_materials_emissive_strength', 'KHR_texture_transform', 'KHR_lights_punctual', 'KHR_mesh_quantization',
  'EXT_texture_webp', 'KHR_materials_unlit'];
const EXTRA = { tangent: 4, uv2: 2, joints: 4, weights: 4 }; // tools/mesh/mesh.js EXTRA (same order and sizes)
const EXTRA_DEFAULT = { tangent: [1, 0, 0, 1], uv2: [0, 0], joints: [0, 0, 0, 0], weights: [1, 0, 0, 0] };

/** Fetches and parses a .gltf (with its .bin and images) or .glb. images: the renderer's ImageLoader (embedded images). */
export async function loadGltf(url, images) {
  const base = new URL(url, location.href);
  const res = await fetch(base);
  if (!res.ok) throw new Error(`model ${url}: HTTP ${res.status}`);
  const ab = await res.arrayBuffer(), dv = new DataView(ab);
  let json, bin = null;
  if (ab.byteLength >= 12 && dv.getUint32(0, true) === 0x46546c67) { // 'glTF'
    const len = Math.min(dv.getUint32(8, true), ab.byteLength);
    for (let o = 12; o + 8 <= len;) {
      const cl = dv.getUint32(o, true), ct = dv.getUint32(o + 4, true), data = new Uint8Array(ab, o + 8, cl);
      if (ct === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data)); else if (ct === 0x004e4942 && !bin) bin = data;
      o += 8 + cl;
    }
  } else json = JSON.parse(new TextDecoder().decode(ab));
  if (!json || !String(json.asset?.version || '').startsWith('2')) throw new Error(`model ${url}: not glTF 2.0`);
  const missing = (json.extensionsRequired || []).filter((e) => !GLTF_EXTENSIONS.includes(e));
  if (missing.length) throw new Error(`model ${url}: requires ${missing.join(', ')}, which the engine does not support (${missing.some((e) => /draco|meshopt/i.test(e)) ? 'export without mesh compression' : 'export without it'})`);
  for (const e of json.extensionsUsed || []) if (!GLTF_EXTENSIONS.includes(e)) warn(`model ${url}: extension ${e} is ignored`);
  const buffers = await Promise.all((json.buffers || []).map(async (b, i) => {
    if (b.uri === undefined) { if (!bin) throw new Error(`model ${url}: buffer ${i} has no data`); return bin; }
    const r = await fetch(new URL(b.uri, base));
    if (!r.ok) throw new Error(`model ${url}: buffer ${b.uri}: HTTP ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  }));
  return new GltfModel(json, buffers, base, images, url);
}

export class GltfModel {
  constructor(json, buffers, base, images, url) {
    Object.assign(this, { json, buffers, url, info: { generator: json.asset?.generator, version: json.asset.version, extensionsUsed: json.extensionsUsed || [] } });
    this.accessorCache = new Map();
    this.images = this.registerImages(base, images);
    this.materials = (json.materials || []).map((m, i) => this.material(m, i));
    this.defaultMaterial = { name: 'default', spec: { name: 'gltf default', color: '#ffffff', roughness: 1, metallic: 1 }, alphaMode: 'OPAQUE' };
    this.nodes = (json.nodes || []).map((n, i) => ({
      index: i, name: n.name || `node ${i}`, children: n.children || [], parent: null, mesh: n.mesh ?? null, skin: n.skin ?? null, camera: n.camera ?? null,
      light: n.extensions?.KHR_lights_punctual?.light ?? null, weights: n.weights || null,
      translation: n.translation || [0, 0, 0], rotation: n.rotation || [0, 0, 0, 1], scale: n.scale || [1, 1, 1],
      local: n.matrix ? new Float32Array(n.matrix) : m4.trs(n.translation, n.rotation, n.scale || 1), world: null,
    }));
    for (const n of this.nodes) for (const c of n.children) this.nodes[c].parent = n.index;
    for (const n of this.nodes) this.worldOf(n.index);
    this.scenes = (json.scenes || [{ nodes: this.nodes.filter((n) => n.parent === null).map((n) => n.index) }]).map((s, i) => ({ name: s.name || `scene ${i}`, nodes: s.nodes || [] }));
    this.scene = json.scene ?? 0;
    this.meshes = (json.meshes || []).map((m, i) => ({ name: m.name || `mesh ${i}`, weights: m.weights || null,
      primitives: m.primitives.map((p, j) => this.primitive(p, `${m.name || 'mesh ' + i}[${j}]`)).filter(Boolean) }));
    this.skins = (json.skins || []).map((s, i) => ({ name: s.name || `skin ${i}`, joints: s.joints, skeleton: s.skeleton ?? null,
      inverseBindMatrices: s.inverseBindMatrices !== undefined ? this.floats(s.inverseBindMatrices) : identities(s.joints.length) }));
    this.animations = (json.animations || []).map((a, i) => {
      const channels = a.channels.filter((c) => c.target.node !== undefined).map((c) => {
        const smp = a.samplers[c.sampler], times = this.floats(smp.input), values = this.floats(smp.output);
        const cubic = smp.interpolation === 'CUBICSPLINE';
        return { node: c.target.node, path: c.target.path, interpolation: smp.interpolation || 'LINEAR', times, values,
          stride: values.length / times.length / (cubic ? 3 : 1) };
      });
      return { name: a.name || `animation ${i}`, channels, duration: Math.max(0, ...channels.map((c) => c.times[c.times.length - 1] || 0)) };
    });
    const ext = json.extensions?.KHR_lights_punctual?.lights || [];
    // lights and cameras as data, placed at their nodes (glTF light units: candela for point/spot, lux for directional)
    this.lights = this.nodes.filter((n) => n.light !== null && ext[n.light]).map((n) => {
      const L = ext[n.light], w = n.world;
      return { node: n.index, name: L.name || n.name, type: L.type, color: L.color || [1, 1, 1], intensity: L.intensity ?? 1, range: L.range ?? null,
        innerConeAngle: L.spot?.innerConeAngle ?? 0, outerConeAngle: L.spot?.outerConeAngle ?? Math.PI / 4,
        position: [w[12], w[13], w[14]], direction: norm3([-w[8], -w[9], -w[10]]) };
    });
    this.cameras = this.nodes.filter((n) => n.camera !== null).map((n) => ({ node: n.index, ...json.cameras[n.camera], position: [n.world[12], n.world[13], n.world[14]] }));
  }

  worldOf(i) {
    const n = this.nodes[i];
    if (!n.world) n.world = n.parent === null ? n.local : m4.mul(this.worldOf(n.parent), n.local);
    return n.world;
  }
  /** Node index by index or name. */
  nodeIndex(node) {
    if (typeof node === 'number') return node;
    const n = this.nodes.find((x) => x.name === node);
    if (!n) throw new Error(`model ${this.url}: no node named "${node}"`);
    return n.index;
  }

  // ---------------- accessors ----------------
  raw(index) {
    const a = this.json.accessors[index], [T, bytes] = COMP[a.componentType], size = SIZE[a.type], n = a.count * size;
    const out = new T(n);
    const read = (viewIndex, byteOffset, comp, count, compSize, target) => {
      const bv = this.json.bufferViews[viewIndex], buf = this.buffers[bv.buffer], [TT, b] = COMP[comp];
      const stride = bv.byteStride || compSize * b, off = (bv.byteOffset || 0) + (byteOffset || 0);
      if (stride === compSize * b && (buf.byteOffset + off) % b === 0) target.set(new TT(buf.buffer, buf.byteOffset + off, count * compSize));
      else {
        const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), g = GET[comp];
        for (let i = 0; i < count; i++) for (let k = 0; k < compSize; k++) target[i * compSize + k] = dv[g](off + i * stride + k * b, true);
      }
    };
    if (a.bufferView !== undefined) read(a.bufferView, a.byteOffset, a.componentType, a.count, size, out);
    if (a.sparse) {
      const s = a.sparse, idx = new (COMP[s.indices.componentType][0])(s.count), vals = new T(s.count * size);
      read(s.indices.bufferView, s.indices.byteOffset, s.indices.componentType, s.count, 1, idx);
      read(s.values.bufferView, s.values.byteOffset, a.componentType, s.count, size, vals);
      for (let j = 0; j < s.count; j++) out.set(vals.subarray(j * size, (j + 1) * size), idx[j] * size);
    }
    return { array: out, size, count: a.count, normalized: !!a.normalized, componentType: a.componentType };
  }
  /** Accessor as floats (normalized integers mapped to 0..1 or -1..1). */
  floats(index) {
    const key = 'f' + index;
    if (!this.accessorCache.has(key)) {
      const r = this.raw(index);
      let f = r.array;
      if (!(f instanceof Float32Array)) {
        const d = r.normalized ? COMP[r.componentType][2] : 1, signed = r.componentType === 5120 || r.componentType === 5122;
        f = new Float32Array(r.array.length);
        for (let i = 0; i < f.length; i++) f[i] = signed && r.normalized ? Math.max(r.array[i] / d, -1) : r.array[i] / d;
      }
      this.accessorCache.set(key, f);
    }
    return this.accessorCache.get(key);
  }

  // ---------------- images and materials ----------------
  registerImages(base, loader) {
    return (this.json.images || []).map((im, i) => {
      if (im.uri !== undefined && !im.uri.startsWith('data:')) return new URL(im.uri, base).href;
      const key = `gltf:${this.url}#image${i}${im.mimeType === 'image/ktx2' ? '.ktx2' : ''}`;
      if (!loader) return key;
      if (im.uri) loader.register(key, fetch(im.uri).then((r) => r.blob()));
      else {
        const bv = this.json.bufferViews[im.bufferView], buf = this.buffers[bv.buffer];
        loader.register(key, new Blob([buf.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength)], { type: im.mimeType || '' }));
      }
      return key;
    });
  }
  /** Image ref for a glTF textureInfo (kit.image shape), or null. */
  texRef(info, where) {
    if (!info) return null;
    const t = this.json.textures?.[info.index];
    const src = t?.extensions?.EXT_texture_webp?.source ?? t?.source ?? t?.extensions?.KHR_texture_basisu?.source;
    if (src === undefined || !this.images[src]) { warn(`model ${this.url}: ${where} texture ${info.index} has no image it can read`); return null; }
    if ((info.texCoord || 0) > 0) warn(`model ${this.url}: ${where} uses TEXCOORD_${info.texCoord}; the engine samples material maps with TEXCOORD_0 (TEXCOORD_1 is in uv2)`);
    return { image: this.images[src] };
  }
  material(m, i) {
    const name = m.name || `material ${i}`, pbr = m.pbrMetallicRoughness || {}, where = `material "${name}"`;
    const spec = { name: `${this.url.split('/').pop()} ${name}` };
    const bcf = pbr.baseColorFactor || [1, 1, 1, 1];
    if (bcf.slice(0, 3).some((x) => x !== 1)) spec.color = hexOfLinear(bcf);
    const albedo = this.texRef(pbr.baseColorTexture, where);
    if (albedo) spec.albedoMap = albedo;
    // roughness and metallic: factors baked into a composed ao/rough/metal texture when there are textures
    const rf = pbr.roughnessFactor ?? 1, mf = pbr.metallicFactor ?? 1;
    const mr = this.texRef(pbr.metallicRoughnessTexture, where), oc = this.texRef(m.occlusionTexture, where), ocs = m.occlusionTexture?.strength ?? 1;
    if (mr || oc) {
      spec.ormMap = mr && oc && mr.image === oc.image && ocs === 1 && rf === 1 && mf === 1 ? mr // already packed ORM: used as it is
        : { orm: { ...(oc ? { ao: { ...oc, channel: 'r' }, aoStrength: ocs } : {}), ...(mr ? { roughness: { ...mr, channel: 'g' }, metallic: { ...mr, channel: 'b' } } : {}), roughnessFactor: rf, metallicFactor: mf } };
      spec.roughness = 1; spec.metallic = 0;
    } else { spec.roughness = rf; spec.metallic = mf; }
    const normal = this.texRef(m.normalTexture, where);
    if (normal) { spec.normalMap = normal; if ((m.normalTexture.scale ?? 1) !== 1) spec.normalScale = m.normalTexture.scale; }
    const ef = m.emissiveFactor || [0, 0, 0], es = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    const emissive = this.texRef(m.emissiveTexture, where);
    if (ef.some((x) => x > 0)) { spec.emissive = hexOfLinear(ef); if (es !== 1) spec.emissiveStrength = es; if (emissive) spec.emissiveMap = emissive; }
    const unlit = !!m.extensions?.KHR_materials_unlit;
    if (unlit) { // no lighting: the base color becomes emission over a black surface
      spec.emissive = spec.color || '#ffffff'; spec.color = '#000000'; spec.roughness = 1; spec.metallic = 0;
      if (albedo) spec.emissiveMap = albedo;
      delete spec.ormMap; delete spec.normalMap;
    }
    const alphaMode = m.alphaMode || 'OPAQUE';
    if (alphaMode === 'MASK') spec.alphaTest = Math.min(1, (m.alphaCutoff ?? 0.5) / Math.max(bcf[3], 1e-3));
    if (alphaMode === 'BLEND') { spec.alphaTest = 0.5; warn(`model ${this.url}: ${where} is alphaMode BLEND; imported as alpha-tested (cutoff 0.5) until sorted transparency exists`); }
    if (spec.alphaTest) spec.lod = false; // the automatic card LOD expects quads; imported cutouts keep full detail
    if (m.doubleSided) spec.doubleSided = true;
    const tt = [pbr.baseColorTexture, m.normalTexture, pbr.metallicRoughnessTexture, m.occlusionTexture, m.emissiveTexture]
      .map((t) => t?.extensions?.KHR_texture_transform).find(Boolean);
    return { name, spec, alphaMode, alphaCutoff: m.alphaCutoff ?? 0.5, doubleSided: !!m.doubleSided, unlit, uvTransform: tt ? uvMatrix(tt) : null, hasNormalMap: !!normal };
  }

  // ---------------- meshes ----------------
  /** One primitive as engine mesh data (vertices interleaved like Mesh.toData(), indices, attributes, bounds). */
  primitive(p, label) {
    const mode = p.mode ?? 4;
    if (mode < 4) { warn(`model ${this.url}: ${label} is ${['points', 'lines', 'line loop', 'line strip'][mode]}; only triangles are imported`); return null; }
    const A = p.attributes;
    if (A.POSITION === undefined) return null;
    const mat = p.material !== undefined ? this.materials[p.material] : null;
    let pos = this.floats(A.POSITION), n = pos.length / 3;
    let nrm = A.NORMAL !== undefined ? this.floats(A.NORMAL) : null;
    let uv = A.TEXCOORD_0 !== undefined ? this.floats(A.TEXCOORD_0) : null;
    let uv2 = A.TEXCOORD_1 !== undefined ? this.floats(A.TEXCOORD_1) : null;
    let col = A.COLOR_0 !== undefined ? this.floats(A.COLOR_0) : null, colSize = col ? col.length / n : 0;
    let tan = A.TANGENT !== undefined ? this.floats(A.TANGENT) : null;
    let joints = A.JOINTS_0 !== undefined && A.WEIGHTS_0 !== undefined ? this.floats(A.JOINTS_0) : null;
    let weights = joints ? this.floats(A.WEIGHTS_0) : null;
    let idx = p.indices !== undefined ? Uint32Array.from(this.raw(p.indices).array) : Uint32Array.from({ length: n }, (_, i) => i);
    if (mode === 5 || mode === 6) idx = unstrip(idx, mode);
    if (!nrm) { // glTF: flat normals when the file has none (vertices split per triangle)
      const ex = (a, k) => (a ? expand(a, idx, k) : null);
      pos = ex(pos, 3); uv = ex(uv, 2); uv2 = ex(uv2, 2); col = ex(col, colSize); tan = ex(tan, 4); joints = ex(joints, 4); weights = ex(weights, 4);
      n = idx.length; idx = Uint32Array.from({ length: n }, (_, i) => i);
      nrm = flatNormals(pos);
    }
    if (uv && mat?.uvTransform) uv = transformUv(uv, mat.uvTransform);
    if (tan) { tan = tan.slice(); for (let i = 3; i < tan.length; i += 4) tan[i] = -tan[i]; } // glTF bitangent points to -v; the engine's to +v
    else if (mat?.hasNormalMap && uv) tan = computeTangents(pos, nrm, uv, idx);
    const attributes = [tan && 'tangent', uv2 && 'uv2', joints && 'joints', joints && 'weights'].filter(Boolean);
    const stride = 12 + attributes.reduce((s, k) => s + EXTRA[k], 0), v = new Float32Array(n * stride);
    for (let i = 0; i < n; i++) {
      let o = i * stride;
      v[o] = pos[i * 3]; v[o + 1] = pos[i * 3 + 1]; v[o + 2] = pos[i * 3 + 2];
      v[o + 3] = nrm[i * 3]; v[o + 4] = nrm[i * 3 + 1]; v[o + 5] = nrm[i * 3 + 2];
      if (uv) { v[o + 6] = uv[i * 2]; v[o + 7] = uv[i * 2 + 1]; }
      // vertex color multiplies the albedo; its alpha is the engine's wind weight (0: rigid)
      if (col) { v[o + 8] = col[i * colSize]; v[o + 9] = col[i * colSize + 1]; v[o + 10] = col[i * colSize + 2]; } else { v[o + 8] = v[o + 9] = v[o + 10] = 1; }
      o += 12;
      if (tan) { v.set(tan.subarray(i * 4, i * 4 + 4), o); o += 4; }
      if (uv2) { v[o] = uv2[i * 2]; v[o + 1] = uv2[i * 2 + 1]; o += 2; }
      if (joints) {
        v.set(joints.subarray(i * 4, i * 4 + 4), o);
        const w = weights.subarray(i * 4, i * 4 + 4), s = w[0] + w[1] + w[2] + w[3] || 1;
        for (let k = 0; k < 4; k++) v[o + 4 + k] = w[k] / s;
      }
    }
    const targets = (p.targets || []).map((t) => ({ position: t.POSITION !== undefined ? this.floats(t.POSITION) : null, normal: t.NORMAL !== undefined ? this.floats(t.NORMAL) : null }));
    return { data: { vertices: v, indices: idx, attributes, stride, triangles: idx.length / 3, bounds: boundsOf(v, stride) }, material: p.material ?? null, targets };
  }

  /**
   * Parts for the asset library: every primitive of a scene (or of one node's subtree) in model space, the node
   * transforms baked in; skinned primitives in their rest pose. merge: one part per material (fewest draws).
   * transform: optional matrix applied on top (scale, offset).
   */
  parts({ scene = this.scene, node, merge = true, transform = null } = {}) {
    const roots = node !== undefined ? [this.nodeIndex(node)] : this.scenes[scene]?.nodes || [];
    const items = [];
    const visit = (i) => {
      const nd = this.nodes[i];
      if (nd.mesh !== null) for (const prim of this.meshes[nd.mesh].primitives) {
        let data = nd.skin !== null ? this.restPose(prim.data, this.skins[nd.skin]) : transformData(prim.data, nd.world);
        if (transform) data = transformData(data, transform);
        items.push({ data, material: prim.material });
      }
      for (const c of nd.children) visit(c);
    };
    roots.forEach(visit);
    const spec = (mi) => (mi === null ? this.defaultMaterial : this.materials[mi]).spec;
    if (!merge) return items.map((it) => ({ data: it.data, material: spec(it.material) }));
    const groups = new Map();
    for (const it of items) { const k = String(it.material); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it.data); }
    return [...groups].map(([k, list]) => ({ data: mergeData(list), material: spec(k === 'null' ? null : Number(k)) }));
  }
  /**
   * Parts and skeleton for skeletal animation, or null when nothing in scope is skinned or animated. The skeleton has
   * every skin joint and every animated node (with their ancestors), in the file's rest pose; skinned primitives keep
   * their bind-space vertices (joints remapped to the palette); meshes under animated nodes become rigid single-joint
   * skins; the rest is baked like parts(). Clips: the file's animations (translation, rotation, scale tracks).
   */
  rig({ scene = this.scene, node, merge = true, transform = null } = {}) {
    const roots = node !== undefined ? [this.nodeIndex(node)] : this.scenes[scene]?.nodes || [];
    const scope = [], seen = new Set(), walk = (i) => { if (seen.has(i)) return; seen.add(i); scope.push(i); this.nodes[i].children.forEach(walk); };
    roots.forEach(walk);
    const animated = new Set();
    for (const a of this.animations) for (const c of a.channels) if (c.path !== 'weights') animated.add(c.node);
    const movesWith = (i) => { for (let n = i; n !== null; n = this.nodes[n].parent) if (animated.has(n)) return true; return false; };
    const meshNodes = scope.filter((i) => this.nodes[i].mesh !== null);
    const skins = [...new Set(meshNodes.map((i) => this.nodes[i].skin).filter((s) => s !== null))];
    const rigid = meshNodes.filter((i) => this.nodes[i].skin === null && movesWith(i));
    const want = new Set([...skins.flatMap((s) => this.skins[s].joints), ...scope.filter((i) => animated.has(i)), ...rigid]);
    if (!want.size) return null;
    for (const i of [...want]) for (let n = this.nodes[i].parent; n !== null; n = this.nodes[n].parent) want.add(n);
    const list = [...want].sort((a, b) => a - b), jIndex = new Map(list.map((n, k) => [n, k])), names = new Map();
    const joints = list.map((n) => {
      const nd = this.nodes[n], base = nd.name; let name = base, k = 1;
      while (names.has(name)) name = `${base}#${k++}`; names.set(name, n);
      const trs = this.json.nodes[n].matrix ? decompose(nd.local) : { t: nd.translation, r: nd.rotation, s: nd.scale };
      return { name, parent: nd.parent !== null ? jIndex.get(nd.parent) : -1, ...trs };
    });
    const jointName = (n) => joints[jIndex.get(n)].name;
    // palette: each skin's joints (with its inverse bind matrices), then one entry per rigid animated mesh node
    const pal = { joints: [], ibm: [] }, skinBase = new Map(), rigidEntry = new Map();
    for (const s of skins) { skinBase.set(s, pal.joints.length); const sk = this.skins[s]; sk.joints.forEach((j, k) => { pal.joints.push(jIndex.get(j)); pal.ibm.push(...sk.inverseBindMatrices.subarray(k * 16, k * 16 + 16)); }); }
    for (const n of rigid) { rigidEntry.set(n, pal.joints.length); pal.joints.push(jIndex.get(n)); pal.ibm.push(...m4.invert(this.nodes[n].world)); }
    const skeleton = new Skeleton(joints, { palette: pal, root: transform });
    const items = [];
    for (const i of meshNodes) {
      const nd = this.nodes[i];
      for (const prim of this.meshes[nd.mesh].primitives) {
        let data, skinned = true;
        if (nd.skin !== null && prim.data.attributes.includes('joints')) data = remapJoints(prim.data, skinBase.get(nd.skin));
        else if (rigidEntry.has(i)) data = withJoint(transformData(prim.data, nd.world), rigidEntry.get(i));
        else { data = nd.skin !== null ? this.restPose(prim.data, this.skins[nd.skin]) : transformData(prim.data, nd.world); if (transform) data = transformData(data, transform); skinned = false; }
        items.push({ data, material: prim.material, skinned });
      }
    }
    const spec = (mi) => (mi === null ? this.defaultMaterial : this.materials[mi]).spec;
    let parts;
    if (!merge) parts = items.map((it) => ({ data: it.data, material: spec(it.material), skinned: it.skinned }));
    else {
      const groups = new Map();
      for (const it of items) { const k = it.material + '|' + it.skinned; if (!groups.has(k)) groups.set(k, { list: [], material: it.material, skinned: it.skinned }); groups.get(k).list.push(it.data); }
      parts = [...groups.values()].map((g) => ({ data: mergeData(g.list), material: spec(g.material), skinned: g.skinned }));
    }
    const clips = this.animations.map((a) => new Clip({ name: a.name, duration: a.duration, loop: true,
      tracks: a.channels.filter((c) => c.path !== 'weights' && jIndex.has(c.node)).map((c) => ({ joint: jointName(c.node), path: c.path, times: c.times, values: c.values, interpolation: c.interpolation })) }));
    if (this.animations.some((a) => a.channels.some((c) => c.path === 'weights'))) warn(`model ${this.url}: morph target weight animations are not applied yet`);
    return { parts, skeleton, clips };
  }
  /** Skinned primitive posed by its skin at the nodes' rest transforms: sum of weight * jointWorld * inverseBind. */
  restPose(data, skin) {
    const J = skin.joints.map((j, k) => m4.mul(this.nodes[j].world, skin.inverseBindMatrices.subarray(k * 16, k * 16 + 16)));
    const s = data.stride, v = data.vertices.slice(), jo = 12 + (data.attributes.includes('tangent') ? 4 : 0) + (data.attributes.includes('uv2') ? 2 : 0);
    for (let o = 0; o < v.length; o += s) {
      const p = [0, 0, 0], nn = [0, 0, 0], x = v[o], y = v[o + 1], z = v[o + 2], a = v[o + 3], b = v[o + 4], c = v[o + 5];
      for (let k = 0; k < 4; k++) {
        const w = v[o + jo + 4 + k]; if (!w) continue;
        const m = J[v[o + jo + k]] || J[0];
        p[0] += w * (m[0] * x + m[4] * y + m[8] * z + m[12]); p[1] += w * (m[1] * x + m[5] * y + m[9] * z + m[13]); p[2] += w * (m[2] * x + m[6] * y + m[10] * z + m[14]);
        nn[0] += w * (m[0] * a + m[4] * b + m[8] * c); nn[1] += w * (m[1] * a + m[5] * b + m[9] * c); nn[2] += w * (m[2] * a + m[6] * b + m[10] * c);
      }
      const l = Math.hypot(nn[0], nn[1], nn[2]) || 1;
      v[o] = p[0]; v[o + 1] = p[1]; v[o + 2] = p[2]; v[o + 3] = nn[0] / l; v[o + 4] = nn[1] / l; v[o + 5] = nn[2] / l;
    }
    return { ...data, vertices: v, bounds: boundsOf(v, s) };
  }
  /** Summary for logs and the viewer. */
  summary() {
    return { url: this.url, generator: this.info.generator, nodes: this.nodes.length, meshes: this.meshes.length,
      primitives: this.meshes.reduce((n, m) => n + m.primitives.length, 0), materials: this.materials.length, images: this.images.length,
      skins: this.skins.map((s) => ({ name: s.name, joints: s.joints.length })), animations: this.animations.map((a) => ({ name: a.name, duration: +a.duration.toFixed(3), channels: a.channels.length })),
      lights: this.lights.length, cameras: this.cameras.length };
  }
}

/**
 * Value of an animation channel at time t (seconds), into `out` (array of channel.stride numbers). Clamps outside the
 * keys. LINEAR (rotations: spherical), STEP and CUBICSPLINE (Hermite with the file's tangents).
 */
export function sampleChannel(ch, t, out = new Array(ch.stride)) {
  const T = ch.times, V = ch.values, s = ch.stride, cubic = ch.interpolation === 'CUBICSPLINE', last = T.length - 1;
  const at = (k, part = 1) => (cubic ? (k * 3 + part) * s : k * s); // cubic keys: in-tangent, value, out-tangent
  if (t <= T[0] || last === 0) { for (let i = 0; i < s; i++) out[i] = V[at(0) + i]; return out; }
  if (t >= T[last]) { for (let i = 0; i < s; i++) out[i] = V[at(last) + i]; return out; }
  let lo = 0, hi = last;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
  const dt = T[hi] - T[lo], u = dt > 0 ? (t - T[lo]) / dt : 0;
  if (ch.interpolation === 'STEP') { for (let i = 0; i < s; i++) out[i] = V[at(lo) + i]; return out; }
  if (cubic) {
    const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    for (let i = 0; i < s; i++) out[i] = h00 * V[at(lo) + i] + h10 * dt * V[at(lo, 2) + i] + h01 * V[at(hi) + i] + h11 * dt * V[at(hi, 0) + i];
  } else if (ch.path === 'rotation') {
    const a = lo * s, b = hi * s;
    let d = V[a] * V[b] + V[a + 1] * V[b + 1] + V[a + 2] * V[b + 2] + V[a + 3] * V[b + 3], sign = 1;
    if (d < 0) { d = -d; sign = -1; }
    let ka = 1 - u, kb = u;
    if (d < 0.9995) { const th = Math.acos(d), st = Math.sin(th); ka = Math.sin((1 - u) * th) / st; kb = Math.sin(u * th) / st; }
    for (let i = 0; i < 4; i++) out[i] = ka * V[a + i] + kb * sign * V[b + i];
  } else for (let i = 0; i < s; i++) out[i] = V[lo * s + i] + (V[hi * s + i] - V[lo * s + i]) * u;
  if (ch.path === 'rotation') { const l = Math.hypot(out[0], out[1], out[2], out[3]) || 1; for (let i = 0; i < 4; i++) out[i] /= l; }
  return out;
}

// ---------------- mesh data helpers ----------------
function identities(n) { const a = new Float32Array(n * 16); for (let i = 0; i < n; i++) a[i * 16] = a[i * 16 + 5] = a[i * 16 + 10] = a[i * 16 + 15] = 1; return a; }
function norm3(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
const toSrgb = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
/** Linear factor [r, g, b] -> '#rrggbb' (the engine's material colors are sRGB hex). */
export function hexOfLinear(c) { return '#' + [0, 1, 2].map((i) => Math.round(Math.min(1, Math.max(0, toSrgb(c[i]))) * 255).toString(16).padStart(2, '0')).join(''); }
function unstrip(idx, mode) {
  const out = [];
  for (let i = 2; i < idx.length; i++) {
    if (mode === 6) out.push(idx[0], idx[i - 1], idx[i]);
    else if (i % 2 === 0) out.push(idx[i - 2], idx[i - 1], idx[i]); else out.push(idx[i - 1], idx[i - 2], idx[i]);
  }
  return Uint32Array.from(out);
}
function expand(a, idx, k) { const out = new Float32Array(idx.length * k); for (let i = 0; i < idx.length; i++) for (let j = 0; j < k; j++) out[i * k + j] = a[idx[i] * k + j]; return out; }
function flatNormals(pos) {
  const n = new Float32Array(pos.length);
  for (let t = 0; t < pos.length; t += 9) {
    const e1 = [pos[t + 3] - pos[t], pos[t + 4] - pos[t + 1], pos[t + 5] - pos[t + 2]], e2 = [pos[t + 6] - pos[t], pos[t + 7] - pos[t + 1], pos[t + 8] - pos[t + 2]];
    const c = norm3([e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]);
    for (let k = 0; k < 9; k += 3) n.set(c, t + k);
  }
  return n;
}
/** KHR_texture_transform -> 3x3 (row-major [a, b, c, d, e, f]: u' = a u + b v + c, v' = d u + e v + f). */
function uvMatrix({ offset = [0, 0], rotation = 0, scale = [1, 1] }) {
  const c = Math.cos(rotation), s = Math.sin(rotation);
  return [c * scale[0], s * scale[1], offset[0], -s * scale[0], c * scale[1], offset[1]];
}
function transformUv(uv, m) { const out = new Float32Array(uv.length); for (let i = 0; i < uv.length; i += 2) { out[i] = m[0] * uv[i] + m[1] * uv[i + 1] + m[2]; out[i + 1] = m[3] * uv[i] + m[4] * uv[i + 1] + m[5]; } return out; }
/** Per-vertex tangents from uv (engine convention: bitangent along +v), w = handedness. */
function computeTangents(pos, nrm, uv, idx) {
  const n = pos.length / 3, t1 = new Float64Array(n * 3), t2 = new Float64Array(n * 3), out = new Float32Array(n * 4);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    const e1 = [0, 1, 2].map((k) => pos[b * 3 + k] - pos[a * 3 + k]), e2 = [0, 1, 2].map((k) => pos[c * 3 + k] - pos[a * 3 + k]);
    const du1 = uv[b * 2] - uv[a * 2], dv1 = uv[b * 2 + 1] - uv[a * 2 + 1], du2 = uv[c * 2] - uv[a * 2], dv2 = uv[c * 2 + 1] - uv[a * 2 + 1];
    const d = du1 * dv2 - du2 * dv1; if (Math.abs(d) < 1e-12) continue;
    const r = 1 / d;
    for (let k = 0; k < 3; k++) {
      const sd = (e1[k] * dv2 - e2[k] * dv1) * r, td = (e2[k] * du1 - e1[k] * du2) * r;
      t1[a * 3 + k] += sd; t1[b * 3 + k] += sd; t1[c * 3 + k] += sd; t2[a * 3 + k] += td; t2[b * 3 + k] += td; t2[c * 3 + k] += td;
    }
  }
  for (let i = 0; i < n; i++) {
    const N = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]], T = [t1[i * 3], t1[i * 3 + 1], t1[i * 3 + 2]], dd = N[0] * T[0] + N[1] * T[1] + N[2] * T[2];
    let t = [T[0] - N[0] * dd, T[1] - N[1] * dd, T[2] - N[2] * dd];
    if (Math.hypot(...t) < 1e-9) t = Math.abs(N[0]) < 0.9 ? [1 - N[0] * N[0], -N[0] * N[1], -N[0] * N[2]] : [-N[1] * N[0], 1 - N[1] * N[1], -N[1] * N[2]];
    t = norm3(t);
    const cx = N[1] * t[2] - N[2] * t[1], cy = N[2] * t[0] - N[0] * t[2], cz = N[0] * t[1] - N[1] * t[0];
    out.set([t[0], t[1], t[2], cx * t2[i * 3] + cy * t2[i * 3 + 1] + cz * t2[i * 3 + 2] < 0 ? -1 : 1], i * 4);
  }
  return out;
}
/** Bounds of interleaved vertices: { min, max, center, radius } (like Mesh.bounds()). */
export function boundsOf(v, stride) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let o = 0; o < v.length; o += stride) for (let k = 0; k < 3; k++) { const x = v[o + k]; if (x < min[k]) min[k] = x; if (x > max[k]) max[k] = x; }
  if (!(v.length > 0)) return { min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], radius: 0 };
  const center = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
  let r = 0; for (let o = 0; o < v.length; o += stride) r = Math.max(r, Math.hypot(v[o] - center[0], v[o + 1] - center[1], v[o + 2] - center[2]));
  return { min, max, center, radius: r };
}
/** Mesh data transformed by a matrix: positions, normals (inverse-transpose), tangents; winding flipped by mirrors. */
export function transformData(data, m) {
  const s = data.stride, v = data.vertices.slice(), nm = m4.invert(m), hasT = data.attributes.includes('tangent');
  for (let o = 0; o < v.length; o += s) {
    const x = v[o], y = v[o + 1], z = v[o + 2], a = v[o + 3], b = v[o + 4], c = v[o + 5];
    v[o] = m[0] * x + m[4] * y + m[8] * z + m[12]; v[o + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; v[o + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    const nx = nm[0] * a + nm[1] * b + nm[2] * c, ny = nm[4] * a + nm[5] * b + nm[6] * c, nz = nm[8] * a + nm[9] * b + nm[10] * c, l = Math.hypot(nx, ny, nz) || 1;
    v[o + 3] = nx / l; v[o + 4] = ny / l; v[o + 5] = nz / l;
    if (hasT) {
      const p = o + 12, tx = v[p], ty = v[p + 1], tz = v[p + 2];
      const ux = m[0] * tx + m[4] * ty + m[8] * tz, uy = m[1] * tx + m[5] * ty + m[9] * tz, uz = m[2] * tx + m[6] * ty + m[10] * tz, lt = Math.hypot(ux, uy, uz) || 1;
      v[p] = ux / lt; v[p + 1] = uy / lt; v[p + 2] = uz / lt;
    }
  }
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  let idx = data.indices;
  if (det < 0) {
    idx = idx.slice(); for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    if (hasT) for (let o = 15; o < v.length; o += s) v[o] = -v[o];
  }
  return { ...data, vertices: v, indices: idx, bounds: boundsOf(v, s) };
}
/** Mesh data with every joint index shifted by `base` (a skin's first palette entry). */
function remapJoints(data, base) {
  if (!base) return data;
  const v = data.vertices.slice(), s = data.stride, jo = 12 + (data.attributes.includes('tangent') ? 4 : 0) + (data.attributes.includes('uv2') ? 2 : 0);
  for (let o = jo; o < v.length; o += s) for (let k = 0; k < 4; k++) v[o + k] += base;
  return { ...data, vertices: v };
}
/** Mesh data bound rigidly to palette entry `entry` (joints [entry, 0, 0, 0], weights [1, 0, 0, 0]). */
export function withJoint(data, entry) {
  const attrs = Object.keys(EXTRA).filter((k) => data.attributes.includes(k) || k === 'joints' || k === 'weights');
  const d = relayout(data, attrs), s = d.stride, jo = 12 + (attrs.includes('tangent') ? 4 : 0) + (attrs.includes('uv2') ? 2 : 0);
  const v = d === data ? d.vertices.slice() : d.vertices;
  for (let o = jo; o < v.length; o += s) { v[o] = entry; v[o + 1] = v[o + 2] = v[o + 3] = 0; v[o + 4] = 1; v[o + 5] = v[o + 6] = v[o + 7] = 0; }
  return { ...d, vertices: v };
}
/** Translation, rotation (quaternion) and scale of an affine matrix. */
function decompose(m) {
  const s = [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])];
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  if (det < 0) s[0] = -s[0];
  const a = m[0] / s[0], b = m[4] / s[1], c = m[8] / s[2], d = m[1] / s[0], e = m[5] / s[1], f = m[9] / s[2], g = m[2] / s[0], h = m[6] / s[1], i = m[10] / s[2];
  const tr = a + e + i; let r;
  if (tr > 0) { const k = Math.sqrt(tr + 1) * 2; r = [(h - f) / k, (c - g) / k, (d - b) / k, 0.25 * k]; }
  else if (a > e && a > i) { const k = Math.sqrt(1 + a - e - i) * 2; r = [0.25 * k, (b + d) / k, (c + g) / k, (h - f) / k]; }
  else if (e > i) { const k = Math.sqrt(1 + e - a - i) * 2; r = [(b + d) / k, 0.25 * k, (f + h) / k, (c - g) / k]; }
  else { const k = Math.sqrt(1 + i - a - e) * 2; r = [(c + g) / k, (f + h) / k, 0.25 * k, (d - b) / k]; }
  return { t: [m[12], m[13], m[14]], r, s };
}
/** Mesh data with exactly these optional attributes (missing ones get their defaults, extra ones are dropped). */
function relayout(data, attrs) {
  if (data.attributes.join() === attrs.join()) return data;
  const s0 = data.stride, s1 = 12 + attrs.reduce((n, k) => n + EXTRA[k], 0), n = data.vertices.length / s0, v = new Float32Array(n * s1);
  const off0 = {}; let o = 12; for (const k of data.attributes) { off0[k] = o; o += EXTRA[k]; }
  for (let i = 0; i < n; i++) {
    v.set(data.vertices.subarray(i * s0, i * s0 + 12), i * s1);
    let q = i * s1 + 12;
    for (const k of attrs) { if (off0[k] !== undefined) v.set(data.vertices.subarray(i * s0 + off0[k], i * s0 + off0[k] + EXTRA[k]), q); else v.set(EXTRA_DEFAULT[k], q); q += EXTRA[k]; }
  }
  return { ...data, vertices: v, attributes: attrs, stride: s1 };
}
/** Concatenates mesh data (one vertex layout: the union of their attributes). */
export function mergeData(list) {
  if (list.length === 1) return list[0];
  const attrs = Object.keys(EXTRA).filter((k) => list.some((d) => d.attributes.includes(k)));
  const all = list.map((d) => relayout(d, attrs)), stride = all[0].stride;
  const v = new Float32Array(all.reduce((n, d) => n + d.vertices.length, 0)), idx = new Uint32Array(all.reduce((n, d) => n + d.indices.length, 0));
  let vo = 0, io = 0;
  for (const d of all) {
    v.set(d.vertices, vo);
    const base = vo / stride; for (let i = 0; i < d.indices.length; i++) idx[io + i] = d.indices[i] + base;
    vo += d.vertices.length; io += d.indices.length;
  }
  return { vertices: v, indices: idx, attributes: attrs, stride, triangles: idx.length / 3, bounds: boundsOf(v, stride) };
}
