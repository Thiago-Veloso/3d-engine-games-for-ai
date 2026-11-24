// Renderer passes: frame setup (sky, camera, lights, shadow cascades, frame uniforms), then the shadow, reflection and
// main passes that encode the visible lists (visibility.js), plus water and particles in the main pass.
// Methods installed on Renderer (renderer.js); `this` is the renderer.
import { m4, v3, frustumPlanes, linearColor, DEG } from '../core/math.js';
import { FRAME_FLOATS, MAX_LIGHTS, MAX_VOLUMES } from './shaders/common.js';
import { sunDirection, sunColor } from './sky.js';
import { toHalf } from '../gpu/gpu.js';

/** What pipelines read of a mesh drawn skinned: its layout key with '+skin' (cached on the mesh). */
const skinKey = (mesh) => mesh.skinKey || (mesh.skinKey = { layout: mesh.layout + '+skin', lodLevel: mesh.lodLevel });

export const passes = {
  /** Per-frame state shared by every pass: sun, camera matrices and planes, water, cascades, reflection view. */
  setupFrame(enc, world, camera, env) {
    const sunDir = sunDirection(env);
    const haze = env.haze ?? 1;
    this.sky.update(enc, sunDir, haze);
    const sunCol = env.sun === false ? [0, 0, 0] : sunColor(sunDir, haze).map((x) => x * (env.sunIntensity ?? 1));

    // camera
    const aspect = this.w / this.h, fov = camera.fov || 60 * DEG, near = camera.near || 0.1;
    this.fov = fov; this.frameNo = (this.frameNo || 0) + 1;
    const fwd = camera.forward();
    const view = m4.lookAt(camera.position, v3.add(camera.position, fwd));
    const proj = m4.perspectiveRevInf(fov, aspect, near);
    const viewProj = m4.mul(proj, view);
    const cullVP = m4.mul(m4.perspective(fov, aspect, near, env.drawDistance || 3000), view);
    const planes = frustumPlanes(cullVP);
    this.framePlanes = planes; // animation LOD reads last frame's view
    const water = [...world.query('water')][0]?.[1];

    this.uploadLights(world, camera.position);

    // shadows: far cascades are re-rendered every few frames; between renders they keep the matrix they were rendered with
    const cascades = this.computeCascades(camera, fwd, fov, aspect, near, sunDir);
    const sunKey = sunDir.map((v) => v.toFixed(3)).join() + this.qualityName + this.w;
    const force = this.cascadeKey !== sunKey || !this.cascadeCache; this.cascadeKey = sunKey;
    this.cascadeCache = force ? [] : this.cascadeCache;
    const renderCascade = cascades.list.map((c, i) => {
      const every = this.q.shadowInterval?.[i] || 1;
      const due = force || !this.cascadeCache[i] || (this.frameNo + i) % every === 0;
      if (due) this.cascadeCache[i] = c; else cascades.list[i] = this.cascadeCache[i];
      return due;
    });
    this.gpu.write(this.frameMain, this.frameData(env, viewProj, view, camera.position, sunDir, sunCol, cascades, null));
    const shadowCount = this.skip.has('shadows') ? 0 : Math.min(this.q.cascades, this.shadowLayers.length);
    const f = { env, camera, camPos: camera.position, sunDir, sunCol, fov, aspect, near, view, proj, viewProj, planes, water, cascades, renderCascade, shadowCount };

    // water: drawn and reflected only while some of it is in view (wet tiles in the frustum, not behind hills)
    f.waterRect = water ? this.waterRect(water, viewProj, planes, camera.position) : null;
    f.waterOn = !!f.waterRect;
    // planar reflection view
    f.reflOn = !!(f.waterOn && this.q.reflection > 0 && this.reflDepth && !this.skip.has('reflection'));
    if (f.reflOn) {
      const R = m4.reflectY(water.level);
      f.rView = m4.mul(view, R);
      f.rVP = m4.mul(proj, f.rView);
      f.rPos = [camera.position[0], 2 * water.level - camera.position[1], camera.position[2]];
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
    for (let c = 0; c < f.shadowCount; c++) {
      if (!f.renderCascade[c]) continue;
      const cs = f.cascades.list[c];
      this.gpu.write(this.shadowViews[c], new Float32Array([...cs.viewProj, ...f.camPos, this.time, ...this.windVec(f.env), 0, 0, 0, 0]));
      const pass = enc.beginRenderPass({ label: 'shadow ' + c, colorAttachments: [], depthStencilAttachment: { view: this.shadowLayers[c], depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
        timestampWrites: this.tsw('shadows') });
      pass.setBindGroup(0, this.shadowBindGroups[c]);
      this.drawList(pass, this.visible.shadows[c], (m, mesh) => this.shadowPipeline(m.alpha, m, mesh.layout), stats, 'shadows');
      pass.end();
    }
  },

  reflectionPass(enc, f, stats) {
    if (!f.reflOn) return;
    const water = f.water;
    this.gpu.write(this.frameRefl, this.frameData(f.env, f.rVP, f.rView, f.rPos, f.sunDir, f.sunCol, f.cascades, [0, 1, 0, -water.level + 0.02]));
    const pass = enc.beginRenderPass({ label: 'reflection', colorAttachments: [{ view: this.reflView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
      depthStencilAttachment: { view: this.reflDepthView, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' }, timestampWrites: this.tsw('reflection') });
    pass.setBindGroup(0, this.frameBindGroups.refl);
    pass.setScissorRect(...f.rScissor);
    this.drawList(pass, this.visible.reflection, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, m.alpha, 1, true, m, mesh.layout), stats, 'reflection');
    pass.setPipeline(this.skyPipeline(1)); pass.setBindGroup(0, this.frameBindGroups.refl); pass.draw(3);
    pass.end();
  },

  /**
   * Main pass: MSAA HDR, opaque and alpha groups, water, sky (where depth is still clear), particles. Debug views
   * (renderer.debug): normals, uv, lod and overdraw replace the shading and leave out water, sky and particles;
   * cascades tints the lit scene; wire draws edge lines over it.
   */
  mainPass(enc, f, world, stats) {
    const S = this.q.msaa, env = f.env, dbg = this.debug || '', raw = this.debugRaw();
    const clear = raw ? [0.08, 0.08, 0.08, 1] : env.background ? [...linearColor(env.background), 1] : [0, 0, 0, 1];
    const main = enc.beginRenderPass({ label: 'main',
      colorAttachments: [{ ...(S > 1 ? { view: this.colorView, resolveTarget: this.resolvedView, storeOp: 'discard' } : { view: this.resolvedView, storeOp: 'store' }), loadOp: 'clear', clearValue: clear }],
      depthStencilAttachment: { view: this.depthView, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' }, timestampWrites: this.tsw('main') });
    main.setBindGroup(0, this.frameBindGroups.main);
    const shade = dbg === 'lod' ? (mesh) => 'lod' + (mesh.lodLevel || 0) : dbg === 'wire' ? () => '' : () => dbg;
    if (this.alphaPrepass && !dbg) {
      // opaque first; then alpha-tested surfaces twice: their coverage into depth (cheap, the only shader with a cutout),
      // then shaded with depth-equal, once per visible pixel and with no discard (keeps Apple GPUs' hidden-surface removal)
      const opaque = [], cut = [];
      for (const it of this.visible.main) (it.material.alpha ? cut : opaque).push(it);
      this.drawList(main, opaque, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, false, S, false, m, mesh.layout), stats, 'main');
      if (cut.length) {
        this.drawList(main, cut, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, 'depth', S, false, m, mesh.layout), stats, 'main', true);
        this.drawList(main, cut, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, 'equal', S, false, m, mesh.layout), stats, 'main');
      }
    } else this.drawList(main, this.visible.main, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, m.alpha, S, false, m, mesh.layout, shade(mesh)), stats, 'main');
    if (dbg === 'wire') this.drawWire(main, this.visible.main, S);
    if (!raw) {
      if (f.waterOn && !this.skip.has('water')) this.drawWater(main, f.water, S, f.reflOn, stats);
      if (!env.background && !this.skip.has('sky')) { main.setPipeline(this.skyPipeline(S)); main.setBindGroup(0, this.frameBindGroups.main); main.draw(3); }
      if (!this.skip.has('particles')) this.drawParticles(main, world, S, stats);
    }
    main.end();
  },
  /** Debug views that replace the shading (shown untone-mapped, without water, sky, particles, bloom or effects). */
  debugRaw() { return ['normals', 'uv', 'lod', 'overdraw'].includes(this.debug); },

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
        area = [-hm.size / 2, -hm.size / 2, hm.size, 1];
      }
      water.gpu.height = height; water.gpu.area = area;
      water.gpu.wave = this.textures.get({ recipe: 'waterNormal', seed: 3 }, 512).then((b) => {
        const t = g.textureFromMips(b.normal, b.size, 'rgba8unorm', 'water waves'); g.uploadMips(t, b.normal, b.size); water.gpu.waveTex = t; water.gpu.bg = null;
      });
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
      const c = linearColor(p.color || '#ffffff'), pos = p.position || [0, 0, 0];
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

  /** Local lights and ambient volumes from the world: `light` + `transform`, `ambientVolume`. Nearest lights win when over the limit. */
  uploadLights(world, camPos) {
    const list = [];
    for (const [, t, l] of world.query('transform', 'light')) {
      if (l.enabled === false) continue;
      const p = t.position || [0, 0, 0], off = l.offset || [0, 0, 0];
      const pos = [p[0] + off[0], p[1] + off[1], p[2] + off[2]];
      list.push({ l, pos, d: v3.dist(pos, camPos) - (l.range || 8) });
    }
    list.sort((a, b) => a.d - b.d);
    const n = Math.min(list.length, MAX_LIGHTS), data = new Float32Array(Math.max(1, n) * 16);
    for (let i = 0; i < n; i++) {
      const { l, pos } = list[i];
      const c = linearColor(l.color || '#ffd9a0');
      let intensity = l.intensity ?? 3;
      if (l.flicker) intensity *= 1 - l.flicker * (0.5 + 0.5 * Math.sin(this.time * 13.1 + i * 7) * Math.sin(this.time * 7.3 + i));
      const dir = v3.norm(l.direction || [0, -1, 0]);
      const outer = Math.cos(((l.angle ?? 45) / 2) * DEG), inner = Math.cos(((l.angle ?? 45) / 2) * DEG * (1 - (l.softness ?? 0.3)));
      data.set([...pos, l.range || 8, ...c, intensity, ...dir, outer, inner, 0, l.type === 'spot' ? 1 : 0, 0], i * 16);
    }
    if (n) this.gpu.write(this.lightBuffer, data);
    this.lightCount = n;
    const vols = [];
    for (const [, v] of world.query('ambientVolume')) if (vols.length < MAX_VOLUMES) vols.push(v);
    if (vols.length) {
      const vd = new Float32Array(vols.length * 8);
      vols.forEach((v, i) => vd.set([...v.center, v.ambient ?? 0.15, v.size[0] / 2, v.size[1] / 2, v.size[2] / 2, v.softness ?? 0.6], i * 8));
      this.gpu.write(this.volumeBuffer, vd);
    }
    this.volumeCount = vols.length;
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
      const sx = Math.floor(lc[0] / texel) * texel, sy = Math.floor(lc[1] / texel) * texel;
      const proj = m4.ortho(sx - r, sx + r, sy - r, sy + r, -lc[2] - r - 400, -lc[2] + r);
      list.push({ viewProj: m4.mul(proj, lightView), split: df, texel });
      prev = df;
    }
    return { list, splits };
  },

  frameData(env, viewProj, view, camPos, sunDir, sunCol, cascades, clip) {
    const f = new Float32Array(FRAME_FLOATS);
    f.set(viewProj, 0); f.set(view, 16); f.set(m4.invert(viewProj), 32);
    cascades.list.forEach((c, i) => f.set(c.viewProj, 48 + i * 16));
    f.set([...camPos, this.time], 112);
    f.set([...sunDir, env.groundAlbedo ?? 0.22], 116);
    f.set([...sunCol, 0], 120);
    const fog = env.fog || {};
    f.set([fog.density ?? 0.0025, fog.heightFalloff ?? 0.05, fog.height ?? 0, fog.max ?? 0.92], 124);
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
    f.set([this.lightCount || 0, this.volumeCount || 0, 0, 0], 156);
    return f;
  },
};
