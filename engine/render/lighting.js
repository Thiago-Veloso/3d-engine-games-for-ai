// Renderer local lights: upload (nearest first, up to the quality's maxLights), clustered assignment on the GPU (a 16x9x24
// froxel grid; each pixel loops only the lights that reach its cluster), and shadows of spot and point lights in one depth
// atlas (tiles sized by on-screen importance, packed in powers of two, cached while nothing in range moves, a budget of
// tile renders per frame). Methods installed on Renderer (renderer.js); `this` is the renderer.
import { m4, v3, linearColor, DEG, sphereInFrustum, frustumPlanes } from '../core/math.js';
import { CLUSTER_WGSL } from './shaders/clusters.js';
import { DEPTH } from './resources.js';
import { castsShadow } from './visibility.js';

export const CLUSTER_GRID = [16, 9, 24];
export const CLUSTER_NEAR = 0.5, CLUSTER_FAR = 300;
export const LIGHT_FLOATS = 16, LSHADOW_FLOATS = 24; // Light and LShadow structs (shaders/common.js)
const FACES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]; // point light faces (shader order)
const FACE_UP = [[0, -1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0], [0, -1, 0]];

export const lighting = {
  initLighting() {
    const d = this.device;
    this.lightCapacity = 0;
    this.ensureLightBuffer(64);
    this.clusterUniform = this.gpu.uniform(112, 'clusters');
    this.clusterLayout = d.createBindGroupLayout({ label: 'clusters', entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } }] });
    this.clusterPipeline = d.createComputePipeline({ label: 'clusters', layout: d.createPipelineLayout({ bindGroupLayouts: [this.clusterLayout] }),
      compute: { module: this.compile(CLUSTER_WGSL, 'clusters'), entryPoint: 'main' } });
    this.lshadowBuffer = d.createBuffer({ size: LSHADOW_FLOATS * 4 * 6, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'light shadows' });
    this.lshadowCapacity = 6;
    this.atlasDummy = d.createTexture({ size: [1, 1], format: DEPTH, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT, label: 'no light shadows' });
    this.tileViews = []; this.shadowed = new Map(); this.lightStats = { lights: 0, shadowed: 0, tiles: 0, tilesRendered: 0, clustered: false };
  },
  ensureLightBuffer(n) {
    if (n <= this.lightCapacity) return;
    this.lightBuffer?.destroy();
    this.lightCapacity = Math.max(64, n);
    this.lightBuffer = this.device.createBuffer({ size: this.lightCapacity * LIGHT_FLOATS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'lights' });
    this.clusterBG = null; this.frameBindGroups = null;
  },
  /** Cluster index buffer: per cluster, a count then up to `perCluster` light indices. */
  ensureClusters() {
    const per = this.q.lightsPerCluster || 64, n = CLUSTER_GRID[0] * CLUSTER_GRID[1] * CLUSTER_GRID[2];
    if (this.clusterBuffer && this.clusterPer === per) return;
    this.clusterBuffer?.destroy();
    this.clusterPer = per;
    this.clusterBuffer = this.device.createBuffer({ size: n * (per + 1) * 4, usage: GPUBufferUsage.STORAGE, label: 'cluster lights' });
    this.clusterBG = null; this.frameBindGroups = null;
  },

  /**
   * Local lights and ambient volumes from the world: `light` + `transform`, `ambientVolume`. Nearest lights win over the
   * quality's maxLights. Lights with `shadow: true` get atlas tiles (localShadows).
   */
  uploadLights(world, camPos, planes, viewProj) {
    const list = [];
    for (const [id, t, l] of world.query('transform', 'light')) {
      if (l.enabled === false) continue;
      const p = t.position || [0, 0, 0], off = l.offset || [0, 0, 0], O = this.origin;
      const pos = [p[0] + off[0] - O[0], p[1] + off[1] - O[1], p[2] + off[2] - O[2]]; // render space
      list.push({ id, l, pos, d: v3.dist(pos, camPos) - (l.range || 8) });
    }
    list.sort((a, b) => a.d - b.d);
    const n = Math.min(list.length, this.q.maxLights || 256);
    this.ensureLightBuffer(n);
    const data = new Float32Array(Math.max(1, n) * LIGHT_FLOATS);
    const shadows = this.skip.has('lightShadows') || !this.q.lightShadows ? new Map() : this.planLightShadows(list.slice(0, n), camPos, planes);
    for (let i = 0; i < n; i++) {
      const { l, pos, id } = list[i];
      const c = linearColor(l.color || '#ffd9a0');
      let intensity = l.intensity ?? 3;
      if (l.flicker) intensity *= 1 - l.flicker * (0.5 + 0.5 * Math.sin(this.time * 13.1 + i * 7) * Math.sin(this.time * 7.3 + i));
      const dir = v3.norm(l.direction || [0, -1, 0]);
      const outer = Math.cos(((l.angle ?? 45) / 2) * DEG), inner = Math.cos(((l.angle ?? 45) / 2) * DEG * (1 - (l.softness ?? 0.3)));
      const sh = shadows.get(id);
      data.set([...pos, l.range || 8, ...c, intensity, ...dir, outer, inner, sh ? sh.first + 1 : 0, l.type === 'spot' ? 1 : 0, 0], i * LIGHT_FLOATS);
    }
    if (n) this.gpu.write(this.lightBuffer, data);
    this.lightCount = n;
    this.lightStats.lights = n; this.lightStats.total = list.length;
    const vols = [];
    for (const [, v] of world.query('ambientVolume')) if (vols.length < 16) vols.push(v);
    if (vols.length) {
      const vd = new Float32Array(vols.length * 8);
      vols.forEach((v, i) => vd.set([...this.toRender(v.center), v.ambient ?? 0.15, v.size[0] / 2, v.size[1] / 2, v.size[2] / 2, v.softness ?? 0.6], i * 8));
      this.gpu.write(this.volumeBuffer, vd);
    }
    this.volumeCount = vols.length;
  },

  /** Whether the main view assigns lights per cluster (off: every pixel loops the nearest 64; renderer.skip 'clusters'). */
  clustersOn() { return this.lightCount > 0 && !this.skip.has('clusters') && this.q.clusters !== false; },
  /** GPU light assignment for the main view (compute pass before the frame's render passes). */
  clusterPass(enc, f) {
    this.lightStats.clustered = this.clustersOn();
    if (!this.lightStats.clustered) return;
    this.ensureClusters();
    const [gx, gy, gz] = CLUSTER_GRID;
    const u = new Float32Array(28);
    u.set(f.view, 0);
    u.set([f.proj[0], f.proj[5], this.w, this.h], 16);
    u.set([gx, gy, gz, this.clusterPer], 20);
    u.set([CLUSTER_NEAR, CLUSTER_FAR, this.lightCount, 0], 24);
    this.gpu.write(this.clusterUniform, u);
    if (!this.clusterBG) this.clusterBG = this.device.createBindGroup({ layout: this.clusterLayout, entries: [
      { binding: 0, resource: { buffer: this.clusterUniform } }, { binding: 1, resource: { buffer: this.lightBuffer } }, { binding: 2, resource: { buffer: this.clusterBuffer } }] });
    const pass = enc.beginComputePass({ label: 'clusters', timestampWrites: this.tsw('clusters') });
    pass.setPipeline(this.clusterPipeline); pass.setBindGroup(0, this.clusterBG);
    pass.dispatchWorkgroups(Math.ceil(gx * gy * gz / 64));
    pass.end();
  },
  /** Frame uniform values for the clusters: grid and depth slicing. */
  clusterParams() {
    const [gx, gy, gz] = CLUSTER_GRID;
    return { grid: [gx, gy, gz, this.clusterPer || 64], z: [CLUSTER_NEAR, CLUSTER_FAR, gz / Math.log(CLUSTER_FAR / CLUSTER_NEAR), 0] };
  },

  // ---------------- local light shadows ----------------
  /**
   * Picks the shadowed lights of this frame (light.shadow, in view, most important first, up to the quality's count), gives
   * each a tile size by its on-screen size and packs the tiles in the atlas. Returns Map(light entity -> { first entry }).
   */
  planLightShadows(lights, camPos, planes) {
    const Q = this.q.lightShadows, out = new Map(), pxPerRad = (this.h / 2) / Math.tan((this.fov || 1.1) / 2);
    const cand = [];
    for (const it of lights) {
      if (!it.l.shadow) continue;
      const r = it.l.range || 8;
      if (planes && !sphereInFrustum(planes, it.pos, r)) continue;
      const dist = Math.max(0.5, v3.dist(it.pos, camPos) - r * 0.5);
      cand.push({ ...it, r, screen: Math.min(this.h * 2, (r / dist) * pxPerRad) });
    }
    cand.sort((a, b) => b.screen - a.screen);
    const chosen = cand.slice(0, Q.count);
    if (!chosen.length) { this.lightStats.shadowed = 0; this.lightStats.tiles = 0; return out; }
    this.ensureAtlas(Q.atlas);
    const area = Q.atlas * Q.atlas;
    // tile size: power of two near the light's on-screen radius, kept while within 2x (no flicker of resolution)
    for (const c of chosen) {
      const prev = this.shadowed.get(c.id)?.size;
      let s = Math.min(Q.maxTile, Math.max(64, 2 ** Math.round(Math.log2(Math.max(1, c.screen)))));
      if (prev && s <= prev * 2 && s >= prev / 2) s = Math.min(prev, Q.maxTile);
      c.faces = c.l.type === 'spot' ? 1 : 6; c.size = s;
    }
    // fit: halve the least important lights' tiles until everything fits
    let used = chosen.reduce((s, c) => s + c.faces * c.size * c.size, 0);
    for (let k = chosen.length - 1; used > area && k >= -64; k--) {
      const c = chosen[(k % chosen.length + chosen.length) % chosen.length];
      if (c.size > 32) { used -= c.faces * c.size * c.size * 0.75; c.size /= 2; }
    }
    // pack in Morton order, largest first (power-of-two tiles in a power-of-two atlas always fit when the area does)
    const tiles = [];
    for (const c of chosen) for (let f = 0; f < c.faces; f++) tiles.push({ c, f, size: c.size });
    tiles.sort((a, b) => b.size - a.size);
    const unit = 32; let at = 0;
    for (const t of tiles) {
      const k = at / (unit * unit); // Morton index in units
      let x = 0, y = 0; for (let b = 0; b < 16; b++) { x |= ((k >> (2 * b)) & 1) << b; y |= ((k >> (2 * b + 1)) & 1) << b; }
      t.x = x * unit; t.y = y * unit; at += t.size * t.size;
    }
    // entries: one per tile, in the order the shader expects (spot: 1, point: +x -x +y -y +z -z)
    const next = new Map(); let first = 0;
    const data = new Float32Array(Math.max(1, tiles.length) * LSHADOW_FLOATS);
    for (const c of chosen) {
      const own = tiles.filter((t) => t.c === c).sort((a, b) => a.f - b.f);
      const prev = this.shadowed.get(c.id);
      const key = [c.pos.map((v) => v.toFixed(3)), c.r, c.l.type, c.l.direction, c.l.angle, own.map((t) => t.x + ',' + t.y + ',' + t.size)].join('|');
      const rec = { id: c.id, first, size: c.size, key, tiles: own, pos: c.pos, r: c.r, light: c.l, rendered: prev?.key === key ? prev.rendered : false, groups: prev?.key === key ? prev.groups : null, staticVersion: prev?.staticVersion };
      own.forEach((t, i) => {
        const { vp, tanHalf } = this.tileMatrix(c, t.f);
        t.vp = vp;
        const A = this.atlasSize, sx = t.size / A, ox = (2 * (t.x + t.size / 2)) / A - 1, oy = 1 - (2 * (t.y + t.size / 2)) / A;
        const T = new Float32Array([sx, 0, 0, 0, 0, sx, 0, 0, 0, 0, 1, 0, ox, oy, 0, 1]);
        const pad = 1.5;
        data.set(m4.mul(T, vp), (first + i) * LSHADOW_FLOATS);
        data.set([(t.x + pad) / A, (t.y + pad) / A, (t.x + t.size - pad) / A, (t.y + t.size - pad) / A], (first + i) * LSHADOW_FLOATS + 16);
        data.set([(2 * tanHalf) / t.size, c.l.shadowBias ?? 0.0006, 0, 0], (first + i) * LSHADOW_FLOATS + 20);
      });
      first += own.length;
      next.set(c.id, rec); out.set(c.id, rec);
    }
    if (first > this.lshadowCapacity) {
      this.lshadowBuffer.destroy(); this.lshadowCapacity = Math.ceil(first * 1.5);
      this.lshadowBuffer = this.device.createBuffer({ size: this.lshadowCapacity * LSHADOW_FLOATS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'light shadows' });
      this.frameBindGroups = null;
    }
    this.gpu.write(this.lshadowBuffer, data.subarray(0, first * LSHADOW_FLOATS));
    this.shadowed = next;
    this.lightStats.shadowed = chosen.length; this.lightStats.tiles = tiles.length;
    return out;
  },
  /** View-projection of one shadow tile: a spot's cone, or one cube face of a point light (fov widened by the filter border). */
  tileMatrix(c, face) {
    const near = Math.max(0.02, c.r * 0.004), size = c.size;
    if (c.l.type === 'spot') {
      const dir = v3.norm(c.l.direction || [0, -1, 0]), up = Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
      const fov = Math.min(170 * DEG, (c.l.angle ?? 45) * DEG + 4 * DEG), tanHalf = Math.tan(fov / 2) * (1 + 4 / size);
      return { vp: m4.mul(m4.perspective(2 * Math.atan(tanHalf), 1, near, c.r), m4.lookAt(c.pos, v3.add(c.pos, dir), up)), tanHalf };
    }
    const tanHalf = 1 + 4 / size; // 90 degrees plus a few texels for the filter
    return { vp: m4.mul(m4.perspective(2 * Math.atan(tanHalf), 1, near, c.r), m4.lookAt(c.pos, v3.add(c.pos, FACES[face]), FACE_UP[face])), tanHalf };
  },
  ensureAtlas(size) {
    if (this.atlas && this.atlasSize === size) return;
    this.atlas?.destroy();
    this.atlasSize = size;
    this.atlas = this.device.createTexture({ size: [size, size], format: DEPTH, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, label: 'light shadow atlas' });
    this.atlasView = this.atlas.createView();
    this.atlasFresh = true; this.shadowed = new Map(); this.frameBindGroups = null;
  },
  /** Bind group of tile k (its view uniform with the instance and palette buffers), recreated with the frame bind groups. */
  tileView(k) {
    let t = this.tileViews[k];
    if (!t) t = this.tileViews[k] = { buf: this.gpu.uniform(112, 'light shadow view ' + k) };
    if (!t.bg || t.inst !== this.instanceBuffer || t.pal !== this.paletteBuffer) {
      t.bg = this.device.createBindGroup({ layout: this.shadowLayout, entries: [
        { binding: 0, resource: { buffer: t.buf } }, { binding: 6, resource: { buffer: this.instanceBuffer } }, { binding: 9, resource: { buffer: this.paletteBuffer } }] });
      t.inst = this.instanceBuffer; t.pal = this.paletteBuffer;
    }
    return t;
  },
  /**
   * Renders the atlas tiles that need it, most important light first, up to the quality's tile budget per frame: a light
   * whose tiles moved or that has moving things in range (dynamic models) is redrawn; a still light with only static
   * casters keeps its tiles.
   */
  lightShadowPass(enc, f, stats) {
    this.lightStats.tilesRendered = 0;
    if (!this.shadowed.size || this.skip.has('lightShadows')) return;
    const budget = this.q.lightShadows.updates, work = [];
    for (const rec of this.shadowed.values()) {
      if (!rec.groups || rec.staticVersion !== this.layoutVersion) { rec.groups = this.groupsNear(rec.pos, rec.r, false); rec.staticVersion = this.layoutVersion; rec.rendered = false; }
      const dyn = this.groupsNear(rec.pos, rec.r, true);
      rec.dynamic = dyn;
      if (!rec.rendered || dyn.length) work.push(rec);
    }
    if (!work.length) return;
    let used = 0;
    const pass = enc.beginRenderPass({ label: 'light shadows', colorAttachments: [], timestampWrites: this.tsw('lightShadows'),
      depthStencilAttachment: { view: this.atlasView, depthClearValue: 1, depthLoadOp: this.atlasFresh ? 'clear' : 'load', depthStoreOp: 'store' } });
    this.atlasFresh = false;
    // fairness: lights that waited longest go first among equals (round-robin when over budget)
    work.sort((a, b) => (a.rendered - b.rendered) || ((a.waited || 0) < (b.waited || 0) ? 1 : -1));
    for (const rec of work) {
      if (used + rec.tiles.length > budget && used > 0) { rec.waited = (rec.waited || 0) + 1; continue; }
      rec.waited = 0;
      for (const t of rec.tiles) {
        const tv = this.tileView(this.lightStats.tilesRendered++);
        this.gpu.write(tv.buf, new Float32Array([...t.vp, ...f.camPos, this.time, ...this.windVec(f.env), ...this.origin, 0]));
        pass.setViewport(t.x, t.y, t.size, t.size, 0, 1); pass.setScissorRect(t.x, t.y, t.size, t.size);
        pass.setPipeline(this.clearDepthPipeline()); pass.draw(3);
        pass.setBindGroup(0, tv.bg);
        const planes = frustumPlanes(t.vp);
        const list = this.cull({ pass: 'shadows', planes, camPos: f.camPos, filter: castsShadow, groups: [rec.groups, rec.dynamic] });
        this.drawList(pass, list, (m, mesh) => this.shadowPipeline(m.alpha, m, mesh.layout), stats, 'lightShadows');
      }
      used += rec.tiles.length; rec.rendered = true;
    }
    pass.end();
  },
  /** Batched groups whose bounds touch a sphere (static batches, or this frame's dynamic models). */
  groupsNear(c, r, dynamic) {
    const out = [], list = dynamic ? this.dynamicGroups : this.staticGroups;
    for (const g of list) if (v3.dist(g.center, c) < g.radius + r) out.push(g);
    return out;
  },
  /** Writes depth 1 over the viewport (clears one atlas tile inside a pass that keeps the others). */
  clearDepthPipeline() {
    if (this._clearDepth) return this._clearDepth;
    const mod = this.compile(`@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return vec4f(p * 2.0 - 1.0, 1.0, 1.0); }`, 'clear depth');
    this._clearDepth = this.device.createRenderPipeline({ label: 'clear depth', layout: 'auto', vertex: { module: mod, entryPoint: 'vs' },
      depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'always' } });
    return this._clearDepth;
  },
};
