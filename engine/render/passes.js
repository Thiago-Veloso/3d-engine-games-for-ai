// Renderer passes: frame setup (sky, camera, lights, shadow cascades, frame uniforms), then the shadow, reflection and
// main passes that encode the visible lists (visibility.js), plus water and particles in the main pass.
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { m4, v3, frustumPlanes, linearColor, DEG } from '../core/math.js';
import { FRAME_FLOATS } from './shaders/common.js';
import { sunDirection, sunColor, directionalColor, atmosphereParams, dirFromAngles, SKY_INTENSITY, SUN_SHARE, MAX_DIRECTIONAL } from './sky.js';
import { toHalf } from '../gpu/gpu.js';

/** What pipelines read of a mesh drawn skinned: its layout key with '+skin' (cached on the mesh). */
const skinKey = (mesh) => mesh.skinKey || (mesh.skinKey = { layout: mesh.layout + '+skin', lodLevel: mesh.lodLevel });

/** Screen rectangle [x0, y0, x1, y1] (NDC) of a sphere, or the whole screen when it reaches behind the camera. */
function screenRect(vp, p, r) {
  const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
  if (w <= r) return [-1, -1, 1, 1];
  const x = (vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12]) / w, y = (vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13]) / w;
  const e = (r / (w - r)) * Math.max(Math.abs(vp[0]), Math.abs(vp[5]));
  return [x - e, y - e, x + e, y + e];
}
const overlaps = (a, b) => !a || !b || (a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]);

export const passes = {
  /** Per-frame state shared by every pass: sun, camera matrices and planes, water, cascades, reflection view. */
  setupFrame(enc, world, camera, env) {
    const sunDir = sunDirection(env);
    const A = this.atmosphere = atmosphereParams(env), skyI = env.sky?.intensity ?? 1;
    const sunCol = env.sun === false ? [0, 0, 0] : sunColor(sunDir, A).map((x) => x * (env.sunIntensity ?? 1));
    const dirs = this.directionalLights(env, A);
    this.sky.update(enc, sunDir, A, { energy: env.sun === false ? 0 : SKY_INTENSITY * skyI, albedo: env.groundAlbedo ?? 0.22,
      lights: dirs.filter((d) => d.atmosphere).map((d) => ({ dir: d.dir, energy: d.rgb.map((v) => (v * skyI) / SUN_SHARE) })) });

    // camera
    const aspect = this.w / this.h, fov = camera.fov || 60 * DEG, near = camera.near || 0.1;
    this.fov = fov; this.frameNo = (this.frameNo || 0) + 1;
    const fwd = camera.forward();
    const view = m4.lookAt(camera.position, v3.add(camera.position, fwd));
    const proj = m4.perspectiveRevInf(fov, aspect, near);
    const viewProjNJ = m4.mul(proj, view);
    // TAA: the projection is shifted by a sub-pixel jitter each frame (Halton 2,3); motion vectors and culling use the unjittered one
    const sc = this.screenState(env, viewProjNJ, camera.position);
    const viewProj = sc.taa ? m4.mul(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, sc.jitter[0], sc.jitter[1], 0, 1]), viewProjNJ) : viewProjNJ;
    this.ensureScreenTargets();
    const cullVP = m4.mul(m4.perspective(fov, aspect, near, env.drawDistance || 3000), view);
    const planes = frustumPlanes(cullVP);
    this.framePlanes = planes; // animation LOD reads last frame's view
    const water = [...world.query('water')][0]?.[1];

    this.uploadLights(world, camera.position, planes);

    // shadows: the sun's cascades, then those of shadowed directional lights (slots after the sun's layers). Each cascade
    // is re-rendered on its own interval and keeps the matrix (and light direction) it was rendered with, so a light that
    // moves slowly (a day cycle) costs nothing more than a still one; a cascade whose light turned more than half a degree
    // since its render, or a new quality or size, renders at once.
    const nC = this.q.cascades, slots = Math.max(0, Math.floor(this.shadowLayers.length / nC) - 1);
    const shadowOn = !this.skip.has('shadows');
    const cacheKey = this.qualityName + this.w;
    if (!this.cascadeCache || this.cascadeCache.key !== cacheKey) this.cascadeCache = { key: cacheKey, lights: [] };
    const jobs = [];
    const plan = (li, dir, lit) => {
      const cascades = this.computeCascades(camera, fwd, fov, aspect, near, dir);
      const cache = this.cascadeCache.lights[li] || (this.cascadeCache.lights[li] = []);
      cascades.list.forEach((c, i) => {
        const every = this.q.shadowInterval?.[i] || 1, old = cache[i];
        const turned = old && old.dir[0] * dir[0] + old.dir[1] * dir[1] + old.dir[2] * dir[2] < 0.99996; // 0.5 degrees
        const due = lit && shadowOn && (!old || turned || (this.frameNo + i) % every === 0);
        if (due) { cache[i] = { ...c, dir: dir.slice() }; jobs.push({ layer: li * nC + i, cascade: i, viewProj: c.viewProj }); }
        else if (old) cascades.list[i] = old;
      });
      return cascades;
    };
    const cascades = plan(0, sunDir, Math.max(...sunCol) > 1e-6);
    let slot = 0;
    for (const d of dirs) {
      d.slot = -1;
      if (!d.shadow || slot >= slots || Math.max(...d.rgb) <= 1e-6) continue;
      d.slot = slot++; d.cascades = plan(1 + d.slot, d.dir, true);
    }
    this.dirShadowWanted = dirs.filter((d) => d.shadow && Math.max(...d.rgb) > 1e-6).length; // layers for next frame (ensureTargets)
    this.dirFrame = this.packDirectional(env, dirs);
    this.lastEnv = env; this.writeSkyParams();
    this.gpu.write(this.frameMain, this.frameData(env, viewProj, view, camera.position, sunDir, sunCol, cascades, null, { main: true, proj }));
    const shadowCount = shadowOn ? Math.min(nC, this.shadowLayers.length) : 0;
    const f = { env, camera, camPos: camera.position, sunDir, sunCol, dirs, fov, aspect, near, view, proj, viewProj, planes, water, cascades, shadowJobs: shadowOn ? jobs : [], shadowCount };
    this.lastFrame = f;

    // water: drawn and reflected only while some of it is in view (wet tiles in the frustum, not behind hills)
    f.waterRect = water ? this.waterRect(water, viewProj, planes, camera.position) : null;
    f.waterOn = !!f.waterRect;
    // planar reflection view
    f.reflOn = !!(f.waterOn && this.q.reflection > 0 && this.reflDepth && !this.skip.has('reflection'));
    f.waterLevel = water ? water.level - this.origin[1] : 0; // in render space
    if (f.reflOn) {
      const R = m4.reflectY(f.waterLevel);
      f.rView = m4.mul(view, R);
      f.rVP = m4.mul(proj, f.rView);
      f.rPos = [camera.position[0], 2 * f.waterLevel - camera.position[1], camera.position[2]];
      // the reflection is sampled only where water is on screen (same screen position in both views): cull and scissor
      // it to that rectangle, widened for the waves' distortion of the lookup
      const pad = 0.08, r = f.waterRect, rx0 = Math.max(-1, r[0] - pad), ry0 = Math.max(-1, r[1] - pad), rx1 = Math.min(1, r[2] + pad), ry1 = Math.min(1, r[3] + pad);
      const sx = 2 / (rx1 - rx0), sy = 2 / (ry1 - ry0), cx = (rx0 + rx1) / 2, cy = (ry0 + ry1) / 2;
      const crop = new Float32Array([sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, -sx * cx, -sy * cy, 0, 1]);
      f.rPlanes = frustumPlanes(m4.mul(crop, m4.mul(m4.perspective(fov, aspect, near, env.drawDistance || 3000), f.rView)));
      const RW = this.refl.width, RH = this.refl.height, px0 = Math.floor((rx0 * 0.5 + 0.5) * RW), py0 = Math.floor((0.5 - ry1 * 0.5) * RH);
      f.rScissor = [px0, py0, Math.min(RW, Math.ceil((rx1 * 0.5 + 0.5) * RW)) - px0, Math.min(RH, Math.ceil((0.5 - ry0 * 0.5) * RH)) - py0];
    }
    return f;
  },

  shadowPasses(enc, f, stats) {
    for (const job of f.shadowJobs) {
      this.gpu.write(this.shadowViews[job.layer], new Float32Array([...job.viewProj, ...f.camPos, this.time, ...this.windVec(f.env), ...this.origin, 0]));
      const pass = enc.beginRenderPass({ label: 'shadow ' + job.layer, colorAttachments: [], depthStencilAttachment: { view: this.shadowLayers[job.layer], depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
        timestampWrites: this.tsw('shadows') });
      pass.setBindGroup(0, this.shadowBindGroups[job.layer]);
      this.drawList(pass, this.visible.shadows[job.layer], (m, mesh) => this.shadowPipeline(m.alpha, m, mesh.layout), stats, 'shadows');
      this.drawGrassShadow(pass, job.cascade);
      pass.end();
    }
  },

  /** Directional lights besides the sun from env.directional: [{ dir, rgb (light on the ground), atmosphere, shadow, disk }]. */
  directionalLights(env, A) {
    const list = Array.isArray(env.directional) ? env.directional : [];
    if (list.length > MAX_DIRECTIONAL && !this.warnedDirectional) { this.warnedDirectional = true; console.warn(`[motor] env.directional: only the first ${MAX_DIRECTIONAL} lights are used`); }
    const out = [];
    for (const l of list.slice(0, MAX_DIRECTIONAL)) {
      if (!l || l.enabled === false) continue;
      const dir = l.direction ? v3.norm(l.direction) : dirFromAngles(l.elevation ?? 45, l.azimuth ?? 180);
      const c = typeof l.color === 'string' ? linearColor(l.color) : (l.color || [1, 1, 1]), k = l.intensity ?? 1;
      const atmosphere = l.atmosphere !== false;
      const rgb = c.map((v) => v * k); // above the air (or as given, without atmosphere)
      out.push({ dir, rgb, ground: directionalColor(dir, rgb, atmosphere, A), atmosphere, shadow: l.shadow === true, disk: l.disk });
    }
    return out;
  },
  /** Frame floats 240..419: directional lights, sun disk, their shadow cascades (shaders/common.js Frame). */
  packDirectional(env, dirs) {
    const f = new Float32Array(180);
    const disk = (d, dflt) => {
      if (d === false || (!d && !dflt)) return [1, 1, 0];
      const o = { size: 1.15, edge: 0.37, intensity: 1, ...(typeof d === 'object' ? d : {}) }, r = (o.size / 2) * DEG;
      return [Math.cos(r), Math.cos(r * (1 - Math.min(0.999, Math.max(0, o.edge)))), o.intensity];
    };
    const sd = disk(env.sunDisk, true);
    f.set([dirs.length, sd[0], sd[1], env.sun === false ? 0 : sd[2]], 0);
    dirs.forEach((d, i) => {
      const dk = disk(d.disk, false);
      f.set([...d.dir, 0, ...d.ground, 0, dk[0], dk[1], dk[2], 0, d.slot >= 0 ? d.slot + 1 : 0, 0, 0, 0], 4 + i * 16);
      if (d.slot >= 0) d.cascades.list.forEach((c, k) => f.set(c.viewProj, 52 + (d.slot * 4 + k) * 16));
    });
    return f;
  },

  reflectionPass(enc, f, stats) {
    if (!f.reflOn) return;
    this.gpu.write(this.frameRefl, this.frameData(f.env, f.rVP, f.rView, f.rPos, f.sunDir, f.sunCol, f.cascades, [0, 1, 0, -f.waterLevel + 0.02]));
    const pass = enc.beginRenderPass({ label: 'reflection', colorAttachments: [{ view: this.reflView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
      depthStencilAttachment: { view: this.reflDepthView, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' }, timestampWrites: this.tsw('reflection') });
    pass.setBindGroup(0, this.frameBindGroups.refl);
    pass.setScissorRect(...f.rScissor);
    const list = this.visible.reflection, solid = list.filter((it) => !it.material.transparent);
    this.drawList(pass, solid, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, m.alpha, 1, true, m, mesh.layout), stats, 'reflection');
    pass.setPipeline(this.skyPipeline(1)); pass.setBindGroup(0, this.frameBindGroups.refl); pass.setBindGroup(1, this.skyBG); pass.draw(3);
    if (solid.length < list.length && !this.skip.has('transparent')) {
      const tr = this.sortTransparent(list.filter((it) => it.material.transparent), f.rPos);
      this.drawTransparent(pass, tr, 1, true, stats, 'reflection');
    }
    pass.end();
  },

  /**
   * Main pass: HDR (MSAA, or one sample with TAA / no AA), opaque and alpha groups, water, sky (where depth is still clear),
   * transparent surfaces sorted back to front, particles. After a prepass with shared depth (TAA, AO, SSR without MSAA)
   * every surface shades once with depth-equal. Refractive transparents split the pass: the opaque image is copied with
   * mips (scene color) first, and again before a glass that overlaps an earlier one (within the quality's budget).
   * Debug views (renderer.debug): normals, uv, lod and overdraw replace the shading and leave out water, sky and particles;
   * cascades and lights tint the lit scene; wire draws edge lines over it.
   */
  mainPass(enc, f, world, stats) {
    const S = this.mainSamples(), env = f.env, dbg = this.debug || '', raw = this.debugRaw(), sc = this.screen;
    const clear = raw ? [0.08, 0.08, 0.08, 1] : env.background ? [...linearColor(env.background), 1] : [0, 0, 0, 1];
    const opaque = [], cut = [], trans = [];
    for (const it of this.visible.main) (it.material.transparent ? trans : it.material.alpha ? cut : opaque).push(it);
    const tItems = trans.length && !raw && !this.skip.has('transparent') ? this.sortTransparent(trans, f.camPos) : [];
    const refract = this.q.refractionCopies > 0 && tItems.some((t) => t.refract);
    this.transparentDrawn = tItems.length; this.refractionCopiesUsed = 0;
    // frame.misc.z: this frame's scene color is there for refraction
    this.gpu.write(this.frameMain, new Float32Array([refract ? 1 : 0]), 222 * 4);
    const begin = (first, keep, label) => enc.beginRenderPass({ label,
      colorAttachments: [{ ...(S > 1 ? { view: this.colorView, resolveTarget: this.resolvedView, storeOp: keep ? 'store' : 'discard' } : { view: this.resolvedView, storeOp: 'store' }), loadOp: first ? 'clear' : 'load', clearValue: clear }],
      depthStencilAttachment: { view: this.depthView, depthClearValue: 0, depthLoadOp: first && !sc.sharedDepth ? 'clear' : 'load', depthStoreOp: keep ? 'store' : 'discard' },
      timestampWrites: this.tsw(first ? 'main' : 'transparent') });
    let main = begin(true, refract, 'main');
    main.setBindGroup(0, this.frameBindGroups.main);
    const shade = dbg === 'lod' ? (mesh) => 'lod' + (mesh.lodLevel || 0) : dbg === 'wire' ? () => '' : () => dbg;
    if (sc.sharedDepth) {
      // the prepass wrote the depth of everything opaque and cut out: shade each visible pixel once
      this.drawList(main, opaque.concat(cut), (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, 'equal', S, false, m, mesh.layout), stats, 'main');
      this.drawMeshlets(main, 'equal', S, stats);
    } else if (this.alphaPrepass && !dbg) {
      // opaque first; then alpha-tested surfaces twice: their coverage into depth (cheap, the only shader with a cutout),
      // then shaded with depth-equal, once per visible pixel and with no discard (keeps Apple GPUs' hidden-surface removal)
      this.drawList(main, opaque, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, false, S, false, m, mesh.layout), stats, 'main');
      this.drawMeshlets(main, 'main', S, stats);
      if (cut.length) {
        this.drawList(main, cut, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, 'depth', S, false, m, mesh.layout), stats, 'main', true);
        this.drawList(main, cut, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, 'equal', S, false, m, mesh.layout), stats, 'main');
      }
    } else { this.drawList(main, raw || dbg ? this.visible.main : opaque.concat(cut), (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, m.alpha, S, false, m, mesh.layout, shade(mesh)), stats, 'main'); this.drawMeshlets(main, 'main', S, stats); }
    this.drawGrass(main, sc.sharedDepth ? 'equal' : 'main', S, stats);
    if (dbg === 'wire') this.drawWire(main, this.visible.main, S);
    if (!raw) {
      if (f.waterOn && !this.skip.has('water')) this.drawWater(main, f.water, S, f.reflOn, stats);
      if (!env.background && !this.skip.has('sky')) { main.setPipeline(this.skyPipeline(S)); main.setBindGroup(0, this.frameBindGroups.main); main.setBindGroup(1, this.skyBG); main.draw(3); }
      if (tItems.length) {
        let copies = 0;
        const done = [];
        const restart = () => { main.end(); this.copySceneColor(enc); copies++; this.refractionCopiesUsed = copies; main = begin(false, true, 'transparent'); main.setBindGroup(0, this.frameBindGroups.main); };
        if (refract) restart();
        for (const t of tItems) {
          // a glass over an earlier one: refresh the scene color so the earlier one shows through (budgeted)
          if (t.refract && copies < 1 + this.q.refractionCopies && done.some((r) => overlaps(r, t.rect))) { restart(); done.length = 0; }
          this.drawTransparent(main, [t], S, false, stats, 'main');
          if (t.refract) done.push(t.rect);
        }
      }
      if (!this.skip.has('particles')) this.drawParticles(main, world, S, stats);
    }
    main.end();
    if (sc.ssr && !refract) this.copySceneColor(enc); // SSR reads it next frame
  },

  /**
   * Transparent items one copy each, far to near from `eye`: [{ material, mesh, first (instance slot), dist, refract, rect }].
   * Static copies take their position from the batch matrices, dynamic ones from their group.
   */
  sortTransparent(list, eye) {
    const out = [], vp = this.lastFrame?.viewProj;
    for (const it of list) {
      const m = it.material, c = it.mesh.bounds.center;
      for (let k = 0; k < it.count; k++) {
        const slot = it.first + k;
        let p, r;
        if (slot < this.staticCount) {
          const M = this.staticData.subarray(slot * 16, slot * 16 + 16);
          p = [M[0] * c[0] + M[4] * c[1] + M[8] * c[2] + M[12], M[1] * c[0] + M[5] * c[1] + M[9] * c[2] + M[13], M[2] * c[0] + M[6] * c[1] + M[10] * c[2] + M[14]];
          r = it.mesh.bounds.radius * Math.hypot(M[0], M[1], M[2]);
        } else { p = it.group.center; r = it.group.radius; }
        if (r === 0) continue; // a removed copy
        out.push({ material: m, mesh: it.mesh, group: it.group, skin: it.skin, first: slot, count: 1, dist: v3.dist(p, eye), refract: (m.spec.transmission || 0) > 0, rect: vp ? screenRect(vp, p, r) : null });
      }
    }
    return out.sort((a, b) => b.dist - a.dist);
  },
  /** Draws sorted transparent items: double-sided ones back faces first, then front faces. */
  drawTransparent(pass, items, samples, mirrored, stats, passName) {
    for (const t of items) {
      const m = t.material, mesh = t.mesh, layout = t.skin ? mesh.layout + '+skin' : mesh.layout;
      for (const mode of m.doubleSided ? ['blendBack', 'blend'] : ['blend']) {
        pass.setPipeline(this.meshPipeline(m.kind, m.doubleSided, mode, samples, mirrored, m, layout));
        pass.setBindGroup(1, m.bindGroup); pass.setVertexBuffer(0, mesh.vb); pass.setIndexBuffer(mesh.ib, 'uint32');
        pass.drawIndexed(mesh.indexCount, 1, 0, 0, t.first);
        stats.draws++;
      }
      stats.triangles += mesh.triangles; stats.instances++;
      if (stats.byMaterial) {
        const key = passName + ':' + (m.spec.name || 'material#' + m.id);
        const e = stats.byMaterial[key] || (stats.byMaterial[key] = { pass: passName, material: m.spec.name || 'material#' + m.id, draws: 0, triangles: 0, instances: 0, transparent: true });
        e.draws++; e.triangles += mesh.triangles; e.instances++;
      }
    }
  },
  /** Debug views that replace the shading (shown untone-mapped, without water, sky, particles, bloom or effects). */
  debugRaw() { return ['normals', 'uv', 'lod', 'overdraw', 'albedo', 'roughness', 'metallic', 'occlusion', 'height', 'mip', 'texel', 'tiling', 'layers'].includes(this.debug); },
  /** Debug views drawn from screen buffers instead of the tone-mapped image (screen.js screenDebug). */
  debugScreen() { return ['ao', 'velocity', 'atlas', 'gbuffer', 'scenecolor'].includes(this.debug); },

  /** Wireframe overlay: each visible mesh's edges as lines (edge lists are read back from the index buffers once, on demand). */
  drawWire(pass, list, samples) {
    let lastPipe = null, lastMat = null, lastMesh = null;
    for (const it of list) {
      const m = it.material, mesh = it.mesh, w = this.wireOf(mesh);
      if (!w) continue;
      const pipe = this.meshPipeline(m.kind, m.doubleSided, m.alpha, samples, false, m, it.skin ? skinKey(mesh).layout : mesh.layout, 'wire');
      if (pipe !== lastPipe) { pass.setPipeline(pipe); lastPipe = pipe; }
      if (m !== lastMat) { pass.setBindGroup(1, m.bindGroup); lastMat = m; }
      if (mesh !== lastMesh) { pass.setVertexBuffer(0, mesh.vb); pass.setIndexBuffer(w.ib, 'uint32'); lastMesh = mesh; }
      pass.drawIndexed(w.count, it.count, 0, 0, it.first);
    }
  },
  wireOf(mesh) {
    if (mesh.wire !== undefined) return mesh.wire;
    mesh.wire = null; // pending
    const d = this.device, size = mesh.indexCount * 4, read = d.createBuffer({ size: Math.ceil(size / 4) * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = d.createCommandEncoder(); enc.copyBufferToBuffer(mesh.ib, 0, read, 0, Math.ceil(size / 4) * 4); d.queue.submit([enc.finish()]);
    read.mapAsync(GPUMapMode.READ).then(() => {
      const idx = new Uint32Array(read.getMappedRange().slice(0, size)), seen = new Set(), lines = [];
      for (let i = 0; i + 2 < idx.length; i += 3) for (const [a, b] of [[idx[i], idx[i + 1]], [idx[i + 1], idx[i + 2]], [idx[i + 2], idx[i]]]) {
        const k = a < b ? a * 4294967296 + b : b * 4294967296 + a;
        if (!seen.has(k)) { seen.add(k); lines.push(a, b); }
      }
      read.unmap(); read.destroy();
      mesh.wire = { ib: this.gpu.buffer(new Uint32Array(lines), GPUBufferUsage.INDEX, (mesh.label || '') + ' wire'), count: lines.length };
    }).catch(() => {});
    return null;
  },

  /** Encodes a visible list: consecutive items with the same pipeline, material and mesh that are contiguous in the instance buffer become one draw. */
  // prepass: a second encoding of the same items (alpha depth prepass) counts its draws but not triangles or instances again
  drawList(pass, list, pipelineFor, stats, passName, prepass = false) {
    let lastPipe = null, lastMat = null, lastMesh = null, pend = null;
    const flush = () => {
      if (!pend) return;
      pass.drawIndexed(pend.mesh.indexCount, pend.count, 0, 0, pend.first);
      stats.draws++;
      if (!prepass) { stats.triangles += pend.mesh.triangles * pend.count; stats.instances += pend.count; }
      pend = null;
    };
    for (const it of list) {
      const m = it.material, mesh = it.mesh;
      const pipe = pipelineFor(m, it.skin ? skinKey(mesh) : mesh); // skinned copies: the '+skin' pipeline variants
      if (pend && pend.pipe === pipe && pend.mat === m && pend.mesh === mesh && pend.first + pend.count === it.first) { pend.count += it.count; }
      else {
        flush();
        if (pipe !== lastPipe) { pass.setPipeline(pipe); lastPipe = pipe; }
        if (m !== lastMat) { pass.setBindGroup(1, m.bindGroup); lastMat = m; }
        if (mesh !== lastMesh) { pass.setVertexBuffer(0, mesh.vb); pass.setIndexBuffer(mesh.ib, 'uint32'); lastMesh = mesh; }
        pend = { pipe, mat: m, mesh, first: it.first, count: it.count };
      }
      if (stats.byMaterial && !prepass) {
        const key = passName + ':' + (m.spec.name || 'material#' + m.id);
        const e = stats.byMaterial[key] || (stats.byMaterial[key] = { pass: passName, material: m.spec.name || 'material#' + m.id, draws: 0, triangles: 0, instances: 0, alpha: m.alpha });
        e.draws++; e.triangles += it.group.mesh.triangles * it.count; e.instances += it.count;
      }
    }
    flush();
  },

  drawWater(pass, water, samples, reflOn, stats) {
    if (!water.gpu) {
      const g = this.gpu;
      const size = water.size || 2000, n = 64;
      const verts = [], idx = [];
      const cx = water.center?.[0] || 0, cz = water.center?.[1] || 0;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) verts.push(cx - size / 2 + (size * i) / n, 0, cz - size / 2 + (size * j) / n, 0, 1, 0, 0, 0, 1, 1, 1, 1);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; idx.push(a, a + n + 1, a + n + 2, a, a + n + 2, a + 1); }
      water.gpu = { mesh: this.createMesh({ vertices: new Float32Array(verts), indices: new Uint32Array(idx), triangles: idx.length / 3, bounds: { center: [cx, water.level, cz], radius: size } }, 'water'), buf: g.uniform(64, 'water') };
      let height = this.flatHeight, area = [0, 0, 1, 0];
      if (water.heightmap) {
        const hm = water.heightmap;
        height = this.device.createTexture({ size: [hm.res, hm.res], format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
        this.device.queue.writeTexture({ texture: height }, toHalf(hm.data), { bytesPerRow: hm.res * 2 }, [hm.res, hm.res]);
        const hc = hm.center || [0, 0];
        area = [hc[0] - hm.size / 2, hc[1] - hm.size / 2, hm.size, 1];
      }
      water.gpu.height = height; water.gpu.area = area;
      water.gpu.wave = this.texgen.set([{ recipe: 'waterNormal', seed: 3 }], 512, { share: true, label: 'water waves' }).then((t) => { water.gpu.waveTex = t.normal; water.gpu.bg = null; });
    }
    const wg = water.gpu;
    const deep = linearColor(water.deep || '#0e2a33'), shallow = linearColor(water.shallow || '#2f6f6a');
    this.gpu.write(wg.buf, new Float32Array([...deep, water.level, ...shallow, water.clarity ?? 1.2, ...wg.area, water.waveScale ?? 1, water.waveStrength ?? 0.35, reflOn ? 1 : 0, water.foam ?? 0.6]));
    const reflKey = this.reflView; // the texture is recreated with the targets: rebind
    if (!wg.bg || wg.bgRefl !== reflKey || wg.bgSize !== this.size.join()) {
      wg.bg = this.device.createBindGroup({ layout: this.waterLayout, entries: [
        { binding: 0, resource: { buffer: wg.buf } }, { binding: 1, resource: (wg.waveTex || this.defaults.normal).createView() },
        { binding: 2, resource: wg.height.createView() }, { binding: 3, resource: this.reflView }, { binding: 4, resource: this.samplerRepeatClampless() }] });
      wg.bgRefl = reflKey; wg.bgSize = this.size.join();
    }
    pass.setPipeline(this.waterPipeline(samples));
    pass.setBindGroup(1, wg.bg);
    pass.setVertexBuffer(0, wg.mesh.vb); pass.setIndexBuffer(wg.mesh.ib, 'uint32');
    pass.drawIndexed(wg.mesh.indexCount);
    stats.draws++; stats.triangles += wg.mesh.triangles;
  },
  samplerRepeatClampless() { return this.gpu.sampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 4 }); },

  /** Particle emitters from the world (`particles` component). Finished bursts are removed. */
  drawParticles(pass, world, samples, stats) {
    let bound = null;
    for (const [id, pe] of world.query('particles')) {
      const p = pe;
      const kind = p.kind === 'column' ? 1 : p.kind === 'burst' ? 2 : 0;
      if (kind === 2) {
        if (p.start === undefined) pe.start = p.start = this.time;
        if (this.time - p.start > (p.life ?? 1)) { world.destroy(id); continue; }
      }
      if (p.enabled === false) continue;
      if (!pe._gpu) {
        const buf = this.gpu.uniform(128, 'emitter');
        pe._gpu = { buf, bg: this.device.createBindGroup({ layout: this.particleLayout, entries: [{ binding: 0, resource: { buffer: buf } }] }) };
      }
      const count = Math.max(1, Math.round((p.count ?? 100) * (kind === 0 ? Math.min(1, this.q.density) : 1)));
      const c = linearColor(p.color || '#ffffff'), pos = this.toRender(p.position || [0, 0, 0]);
      this.gpu.write(pe._gpu.buf, new Float32Array([
        ...pos, kind, p.size ?? 0.05, p.life ?? 2, p.speed ?? 1, p.spread ?? 0.3,
        ...c, p.opacity ?? 1, p.start ?? 0, count, p.gravity ?? 9.8, p.extent ?? 20,
        p.wind ?? 0.5, p.emissive ?? 0, p.seed ?? id, p.growth ?? 1, p.stretch ?? 0, p.wobble ?? 0, p.upward ?? 1, 0,
        ...[...(p.params || []), 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 8)]));
      const pipe = this.particlePipeline(samples, p.shader);
      if (pipe !== bound) { pass.setPipeline(pipe); if (!bound) pass.setBindGroup(0, this.frameBindGroups.main); bound = pipe; }
      pass.setBindGroup(1, pe._gpu.bg);
      pass.draw(6, count);
      stats.draws++; stats.triangles += count * 2;
    }
  },

  windVec(env) {
    const w = env.wind || {}, a = (w.direction ?? 60) * DEG, s = w.strength ?? 0.25;
    const gust = Math.sin(this.time * 0.37) * Math.sin(this.time * 0.11) * (w.gust ?? 0.4);
    return [Math.cos(a), Math.sin(a), s, gust];
  },

  computeCascades(camera, fwd, fov, aspect, near, sunDir) {
    const n = this.q.cascades, far = this.q.shadowDistance, size = this.q.shadowSize;
    const splits = [];
    for (let i = 1; i <= n; i++) { const t = i / n; splits.push(0.6 * near * Math.pow(far / near, t) + 0.4 * (near + (far - near) * t)); }
    const up = Math.abs(sunDir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const lightView = m4.lookAt(sunDir, [0, 0, 0], up);
    const O = this.origin, RO = [lightView[0] * O[0] + lightView[4] * O[1] + lightView[8] * O[2], lightView[1] * O[0] + lightView[5] * O[1] + lightView[9] * O[2]]; // the origin in light space
    const right = v3.norm(v3.cross(fwd, [0, 1, 0])), camUp = v3.cross(right, fwd);
    const th = Math.tan(fov / 2);
    const list = [];
    let prev = near;
    for (let i = 0; i < n; i++) {
      const dn = prev, df = splits[i];
      const corners = [];
      for (const dd of [dn, df]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        corners.push(v3.add(camera.position, v3.add(v3.scale(fwd, dd), v3.add(v3.scale(right, sx * th * aspect * dd), v3.scale(camUp, sy * th * dd)))));
      }
      const center = corners.reduce((a, c) => v3.add(a, c), [0, 0, 0]).map((x) => x / 8);
      let r = 0; for (const c of corners) r = Math.max(r, v3.dist(c, center));
      r = Math.ceil(r * 16) / 16;
      const lc = m4.point(lightView, center);
      const texel = (2 * r) / size;
      // snapped to texels on a world-aligned grid (the render origin's share added in doubles), so moving the origin does not shift shadow edges
      const ox = RO[0] % texel, oy = RO[1] % texel;
      const sx = Math.floor((lc[0] + ox) / texel) * texel - ox, sy = Math.floor((lc[1] + oy) / texel) * texel - oy;
      const proj = m4.ortho(sx - r, sx + r, sy - r, sy + r, -lc[2] - r - 400, -lc[2] + r);
      list.push({ viewProj: m4.mul(proj, lightView), split: df, texel });
      prev = df;
    }
    return { list, splits };
  },

  // opts.main: the main view (clusters, screen-space features, motion vectors); other views (reflection, probes) loop lights
  frameData(env, viewProj, view, camPos, sunDir, sunCol, cascades, clip, opts = {}) {
    const f = new Float32Array(FRAME_FLOATS);
    f.set(viewProj, 0); f.set(view, 16); f.set(m4.invert(viewProj), 32);
    cascades.list.forEach((c, i) => f.set(c.viewProj, 48 + i * 16));
    f.set([...camPos, this.time], 112);
    f.set([...sunDir, env.groundAlbedo ?? 0.22], 116);
    f.set([...sunCol, 0], 120);
    const fog = env.fog || {};
    f.set([fog.density ?? 0.0025, fog.heightFalloff ?? 0.05, (fog.height ?? 0) - this.origin[1], fog.max ?? 0.92], 124); // fog height in render space
    const sp = [0, 0, 0, 0]; cascades.list.forEach((c, i) => (sp[i] = c.split));
    f.set(sp, 128);
    f.set([1 / this.q.shadowSize, 0.0004, 1.5, this.q.cascades], 132);
    f.set(clip || [0, 0, 0, 0], 136);
    f.set([this.w, this.h, 1 / this.w, 1 / this.h], 140);
    f.set(this.windVec(env), 144);
    const sky = env.sky || {};
    f.set([env.clouds ?? 0.45, env.cloudSpeed ?? 4, sky.ambient ?? 1.5, sky.reflections ?? 1], 148);
    const ct = [0, 0, 0, 0]; cascades.list.forEach((c, i) => (ct[i] = c.texel));
    f.set(ct, 152);
    f.set([this.lightCount || 0, this.volumeCount || 0, opts.probes === false ? 0 : this.probeCount || 0, 0], 156);
    const sc = this.screen || {};
    f.set(opts.main && sc.prevViewProj ? sc.prevViewProj : viewProj, 160);
    f.set(opts.main && sc.viewProjNJ ? sc.viewProjNJ : viewProj, 176);
    const P = opts.proj || viewProj;
    f.set([P[0], P[5], sc.jitter?.[0] || 0, sc.jitter?.[1] || 0], 192);
    f.set([opts.main && sc.ao ? 1 : 0, opts.main && sc.ssr ? 1 : 0, opts.main && this.clustersOn() ? 1 : 0, this.frameNo || 0], 196);
    f.set([sc.prevTime ?? this.time, this.staticCount || 0, 0, 0], 200);
    const cp = this.clusterParams();
    f.set(cp.grid, 204); f.set(cp.z, 208);
    f.set(sc.ssrParams || [0, 0, 0, 0], 212);
    f.set(sc.aoParams || [0, 0, 0, 0], 216);
    f.set([1 / (this.atlasSize || 1), sc.colorMips || 1, 0, 0], 220);
    f.set([...this.origin, 0], 224);
    // grass tint of the far field (grass.js) and decals (decals.js, main view only: their lists follow its clusters)
    const gt = this.grassTintField;
    if (gt && this.frameExt) {
      const o = gt.opts, R = o.radius * this.grassQuality().radius;
      f.set([...gt.tintArea, o.tint.strength], 228); f.set([R * o.tint.start, R, 1, o.tint.rootShade], 232);
    }
    f.set([this.decalCount || 0, this.decalsPerCluster?.() || 24, opts.main && this.decalsOn?.() ? 1 : 0, 0], 236);
    if (opts.dirs !== false && this.dirFrame) f.set(this.dirFrame, 240);
    else f.set([0, 0.99995, 0.99998, 0], 240);
    if (fog.color) f.set([...(typeof fog.color === 'string' ? linearColor(fog.color) : fog.color), 1], 420); // the game's fog color (a cave, smoke, under water)
    return f;
  },
};
