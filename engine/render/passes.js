import { m4, v3, frustumPlanes, linearColor, DEG } from '../core/math.js';
import { FRAME_FLOATS } from './shaders/common.js';
import { sunDirection, sunColor, directionalColor, atmosphereParams, dirFromAngles, cloudStats, CLOUD_DEFAULTS, SKY_INTENSITY, SUN_SHARE, MAX_DIRECTIONAL } from './sky.js';
import { toHalf } from '../gpu/gpu.js';

const skinKey = (mesh) => mesh.skinKey || (mesh.skinKey = { layout: mesh.layout + '+skin', lodLevel: mesh.lodLevel });

function screenRect(vp, p, r) {
  const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
  if (w <= r) return [-1, -1, 1, 1];
  const x = (vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12]) / w, y = (vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13]) / w;
  const e = (r / (w - r)) * Math.max(Math.abs(vp[0]), Math.abs(vp[5]));
  return [x - e, y - e, x + e, y + e];
}
const CASCADE_REACH = 400, CASCADE_SLACK = 0.1, RECEIVER_TEXELS = 32, BLEND = 0.12;

function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  lo.pop(); hi.pop();
  return lo.concat(hi);
}

function receiverHull(L, pts, dmax, margin, motion) {
  const poly = convexHull(pts), edges = [], planes = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    if (l < 1e-9) continue;
    const nx = dy / l, ny = -dx / l, c = nx * a[0] + ny * a[1];
    edges.push([nx, ny, c]);
    planes.push([-(nx * L[0] + ny * L[1]), -(nx * L[4] + ny * L[5]), -(nx * L[8] + ny * L[9]), c + margin - (nx * L[12] + ny * L[13])]);
  }
  if (poly.length < 3) return null;
  planes.push([L[2], L[6], L[10], L[14] + dmax + margin]);
  return { edges, dmax, motion, planes };
}
function receiversInside(old, c) {
  const h = old.hull;
  if (!h) return true;
  if (!c.recv) return false;
  for (const p of c.recv) {
    if (p[2] > h.dmax + h.motion) return false;
    for (const e of h.edges) if (e[0] * p[0] + e[1] * p[1] > e[2] + h.motion) return false;
  }
  return true;
}
const overlaps = (a, b) => !a || !b || (a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]);

export const passes = {
  setupFrame(enc, world, camera, env) {
    const sunDir = sunDirection(env);
    if (this.skyHook?.update && !this.inView) this.skyHook.update({ env, sunDir, time: this.time, hook: this.skyHook });
    const A = this.atmosphere = atmosphereParams(env), skyI = env.sky?.intensity ?? 1;
    const sunCol = env.sun === false ? [0, 0, 0] : sunColor(sunDir, A).map((x) => x * (env.sunIntensity ?? 1));
    const dirs = this.directionalLights(env, A);
    const P = this.exposureFrame(env, this.frameDt || 0);
    const cs = this.cloudState = this.cloudsFor(env, sunDir);
    this.sky.update(enc, sunDir, A, { scale: P, cloud: cs, user: this.skyHook?.glow ? this.skyHook.glowParams || null : null, energy: env.sun === false ? 0 : SKY_INTENSITY * skyI, albedo: env.groundAlbedo ?? 0.22,
      lights: dirs.filter((d) => d.atmosphere).map((d) => ({ dir: d.dir, energy: d.rgb.map((v) => (v * skyI) / SUN_SHARE) })) });

    const aspect = this.w / this.h, fov0 = camera.fov || 60 * DEG, zoom = Math.max(1, camera.zoom || 1), fov = zoom > 1 ? 2 * Math.atan(Math.tan(fov0 / 2) / zoom) : fov0;
    const ortho = camera.projection === 'orthographic', near = ortho ? camera.near ?? 0.1 : camera.near || 0.1, far = camera.far || env.drawDistance || 3000;
    this.fov = fov0; this.zoom = zoom; this.frameNo = (this.frameNo || 0) + 1;
    const fwd = camera.forward();
    const view = m4.lookAt(camera.position, v3.add(camera.position, fwd), camera.up ? camera.up() : [0, 1, 0]);
    let proj, cullProj;
    if (ortho) {
      const hh = Math.max(1e-3, camera.orthoSize || 20) / 2, hw = hh * aspect, zh = hh / zoom, zw = hw / zoom;
      this.ortho = { hh, hw, near, far, pxPerM: (this.detailH || this.h) / (2 * hh) };
      proj = m4.orthoRev(-zw, zw, -zh, zh, near, far); cullProj = m4.ortho(-zw, zw, -zh, zh, near, far);
    } else { this.ortho = null; proj = m4.perspectiveRevInf(fov, aspect, near); cullProj = m4.perspective(fov, aspect, near, far); if (camera.clip) this.obliqueClip(proj, view, camera.clip, fov, aspect); }
    const viewProjNJ = m4.mul(proj, view);
    const sc = this.screenState(env, viewProjNJ, camera.position);
    const viewProj = sc.taa ? m4.mul(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, sc.jitter[0], sc.jitter[1], 0, 1]), viewProjNJ) : viewProjNJ;
    this.ensureScreenTargets();
    const cullVP = m4.mul(cullProj, view);
    const planes = frustumPlanes(cullVP);
    this.framePlanes = planes;
    const water = [...world.query('water')][0]?.[1];

    this.uploadLights(world, camera.position, planes);

    const nC = this.q.cascades, slots = Math.max(0, Math.floor(this.shadowLayers.length / nC) - 1), share = this.shadowShare;
    const shadowOn = !this.skip.has('shadows');
    const cacheKey = this.qualityName;
    if (!this.cascadeCache || this.cascadeCache.key !== cacheKey) this.cascadeCache = { key: cacheKey, lights: [] };
    const jobs = [];
    const rc = this.shadowReceivers(water);
    const skinDepths = [];
    for (const g of this.dynamicGroups || []) if (g.skin) skinDepths.push([(g.center[0] - camera.position[0]) * fwd[0] + (g.center[1] - camera.position[1]) * fwd[1] + (g.center[2] - camera.position[2]) * fwd[2], g.radius]);
    const holdsSkin = (lo, hi) => skinDepths.some(([d, r]) => d + r > lo && d - r < hi);
    const plan = (li, dir, lit) => {
      const cascades = this.computeCascades(camera, fwd, this.fov, aspect, near, dir, rc);
      const cache = this.cascadeCache.lights[li] || (this.cascadeCache.lights[li] = []);
      cascades.list.forEach((c, i) => {
        const lo = i ? cascades.list[i - 1].split * 0.85 : 0, every = skinDepths.length && holdsSkin(lo, c.split) ? 1 : this.q.shadowInterval?.[i] || 1, old = cache[i];
        const turned = old && old.dir[0] * dir[0] + old.dir[1] * dir[1] + old.dir[2] * dir[2] < 0.99996;
        const moved = old && (old.r !== c.r || Math.abs(old.cx - c.cx) > old.slack || Math.abs(old.cy - c.cy) > old.slack || Math.abs(old.cz - c.cz) > old.slack || !receiversInside(old, c));
        const fresh = !old || turned || moved, due = lit && shadowOn && (fresh || (this.frameNo + i) % every === 0);
        if (due && fresh) cache[i] = { ...c, dir: dir.slice() };
        else if (old) cascades.list[i] = old;
        if (due) jobs.push({ layer: li * nC + i, cascade: i, viewProj: cache[i].viewProj, fresh, entry: cache[i], sun: li === 0, every });
      });
      return cascades;
    };
    let cascades;
    if (share) { cascades = share.cascades; this.dirShadowWanted = share.dirShadowWanted; this.dirFrame = share.dirFrame; }
    else {
      this.sunMapsSkipped = this.sunMapsReplaced(water);
      cascades = plan(0, sunDir, Math.max(...sunCol) > 1e-6 && !this.sunMapsSkipped);
      if (this.sunMapsSkipped) this.cascadeCache.lights[0] = [];
      let slot = 0;
      for (const d of dirs) {
        d.slot = -1;
        if (!d.shadow || slot >= slots || Math.max(...d.rgb) <= 1e-6) continue;
        d.slot = slot++; d.cascades = plan(1 + d.slot, d.dir, true);
      }
      this.dirShadowWanted = dirs.filter((d) => d.shadow && Math.max(...d.rgb) > 1e-6).length;
      this.dirFrame = this.packDirectional(env, dirs);
    }
    this.lastEnv = env; this.writeSkyParams();
    this.gpu.write(this.frameMain, this.frameData(env, viewProj, view, camera.position, sunDir, sunCol, cascades, null, { main: true, proj }));
    const shadowCount = shadowOn ? Math.min(nC, this.shadowLayers.length) : 0;
    const f = { env, camera, camPos: camera.position, sunDir, sunCol, dirs, fov, aspect, near, view, proj, viewProj, planes, water, cascades, shadowJobs: shadowOn && !share ? jobs : [], shadowCount };
    this.lastFrame = f;
    f.fogDist = this.fogCullDistance(f, cullVP, far, sc.vol);
    if (!this.inView) this.fogCullDist = f.fogDist;

    f.waterRect = water ? this.waterRect(water, viewProj, planes, camera.position) : null;
    f.waterOn = !!f.waterRect;
    const wr = f.waterRect, wpx = wr ? (wr[2] - wr[0]) * (wr[3] - wr[1]) * this.w * this.h / 4 : 0;
    f.rtWater = !!(f.waterOn && this.rtWaterView && this.screen?.rtRefl && !this.inView);
    f.reflOn = !!(f.waterOn && !f.rtWater && this.q.reflection > 0 && this.reflDepth && !this.skip.has('reflection') && wpx >= 64 && !this.waterHidden());
    f.waterLevel = water ? water.level - this.origin[1] : 0;
    if (f.reflOn) {
      const R = m4.reflectY(f.waterLevel);
      f.rView = m4.mul(view, R);
      f.rVP = m4.mul(proj, f.rView);
      f.rPos = [camera.position[0], 2 * f.waterLevel - camera.position[1], camera.position[2]];
      const pad = 0.08, r = f.waterRect, rx0 = Math.max(-1, r[0] - pad), ry0 = Math.max(-1, r[1] - pad), rx1 = Math.min(1, r[2] + pad), ry1 = Math.min(1, r[3] + pad);
      const sx = 2 / (rx1 - rx0), sy = 2 / (ry1 - ry0), cx = (rx0 + rx1) / 2, cy = (ry0 + ry1) / 2;
      const crop = new Float32Array([sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, -sx * cx, -sy * cy, 0, 1]);
      f.rPlanes = frustumPlanes(m4.mul(crop, m4.mul(cullProj, f.rView)));
      const RW = this.refl.width, RH = this.refl.height, px0 = Math.floor((rx0 * 0.5 + 0.5) * RW), py0 = Math.floor((0.5 - ry1 * 0.5) * RH);
      f.rScissor = [px0, py0, Math.min(RW, Math.ceil((rx1 * 0.5 + 0.5) * RW)) - px0, Math.min(RH, Math.ceil((0.5 - ry0 * 0.5) * RH)) - py0];
    }
    return f;
  },

  shadowPasses(enc, f, stats) {
    const pipe = (m, mesh) => this.shadowPipeline(m.alpha, m, mesh.layout, true), ss = this.q.shadowSize;
    for (const job of f.shadowJobs) {
      const sv = this.shadowViewData || (this.shadowViewData = new Float32Array(28)), wv = this.windVec(f.env);
      sv.set(job.viewProj, 0); sv[16] = f.camPos[0]; sv[17] = f.camPos[1]; sv[18] = f.camPos[2]; sv[19] = this.time;
      sv[20] = wv[0]; sv[21] = wv[1]; sv[22] = wv[2]; sv[23] = wv[3]; sv[24] = this.origin[0]; sv[25] = this.origin[1]; sv[26] = this.origin[2]; sv[27] = 0;
      this.gpu.write(this.shadowViews[job.layer], sv);
      const begin = (load) => {
        const pass = enc.beginRenderPass({ label: 'shadow ' + job.layer, colorAttachments: [], depthStencilAttachment: { view: this.shadowLayers[job.layer], depthClearValue: 1, depthLoadOp: load ? 'load' : 'clear', depthStoreOp: 'store' },
          timestampWrites: this.tsw('shadows') });
        pass.setBindGroup(0, this.shadowBindGroups[job.layer]);
        return pass;
      };
      const list = this.visible.shadows[job.layer], copy = (from, to) => enc.copyTextureToTexture({ texture: from, origin: [0, 0, job.layer] }, { texture: to, origin: [0, 0, job.layer] }, [ss, ss, 1]);
      if (job.skip) continue;
      const cache = job.cached || job.store ? this.shadowCacheTexture() : null;
      let pass;
      if (job.cached) { copy(cache, this.shadowTex); pass = begin(true); this.drawList(pass, list, pipe, stats, 'shadows'); }
      else if (job.store) {
        const still = [], moving = [];
        for (const it of list) (this.castsMoving(it) ? moving : still).push(it);
        pass = begin(false); this.drawList(pass, still, pipe, stats, 'shadows'); pass.end();
        copy(this.shadowTex, cache); this.shadowCached[job.layer] = { key: this.shadowStaticKey(), entry: job.entry };
        pass = begin(true); this.drawList(pass, moving, pipe, stats, 'shadows');
      } else { pass = begin(false); this.drawList(pass, list, pipe, stats, 'shadows'); if (job.sun && this.shadowCached) this.shadowCached[job.layer] = null; }
      this.drawGrassShadow(pass, job.cascade);
      pass.end();
      (this.shadowDrawn || (this.shadowDrawn = []))[job.layer] = { key: this.shadowStaticKey(), entry: job.entry, tex: this.shadowTex };
    }
  },
  shadowCacheOn() { return !!this.features.shadows?.cache && !this.skip.has('shadowCache'); },
  grassShadowIn(cascade) { return !!this.grassActive?.() && (this.grassFields || []).some((f) => f.enabled && f.gpu && f.viewKey && f.opts.castShadow && cascade < f.opts.shadowCascades); },
  shadowCacheTexture() {
    const t = this.shadowTex;
    if (this.shadowCacheTex?.width !== t.width || this.shadowCacheTex?.depthOrArrayLayers !== this.q.cascades || this.shadowCacheFor !== t) {
      this.shadowCacheTex?.destroy();
      this.shadowCacheTex = this.device.createTexture({ size: [t.width, t.height, this.q.cascades], format: t.format, usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST, label: 'static shadow cache' });
      this.shadowCacheFor = t; this.shadowCached = [];
    }
    return this.shadowCacheTex;
  },
  sunMapsReplaced(water) {
    const s = this.screen;
    if (!s?.rtShadows || this.inView || this.views?.length || water || this.transparentDrawn || this.volumeOn?.() || this.debug === 'cascades') return false;
    return !(this.probes || []).some((p) => !p.baked);
  },
  shadowStaticKey() { return this.layoutVersion + '|' + (this.staticBoundsVersion || 0) + '|' + (this.materialVersion || 0) + '|' + this.origin.join() + '|' + [...this.skip].join() + '|' + this.qualityName; },
  movesInShadow(m) { return (m.spec.wind || 0) > 0 || !!m.spec.shader?.vertex || !!m.maxDistance; },
  castsMoving(it) { return (it.group.first !== undefined && it.group.first >= this.staticCount) || this.movesInShadow(it.material); },
  planShadowCache(job) {
    job.cached = job.store = job.skip = false;
    const drawn = this.shadowDrawn?.[job.layer];
    job.unchanged = !job.fresh && !this.skip.has('shadowCache') && !!drawn && drawn.entry === job.entry && drawn.tex === this.shadowTex && drawn.key === this.shadowStaticKey() && !this.grassShadowIn(job.cascade);
    if (!job.sun || !this.shadowCacheOn()) return;
    if (this.shadowCacheFor !== this.shadowTex) this.shadowCached = [];
    const have = this.shadowCached?.[job.layer];
    if (have && have.entry === job.entry && have.key === this.shadowStaticKey()) job.cached = true;
    else job.store = !job.fresh || job.every > 1;
  },

  directionalLights(env, A) {
    const list = Array.isArray(env.directional) ? env.directional : [];
    if (list.length > MAX_DIRECTIONAL && !this.warnedDirectional) { this.warnedDirectional = true; console.warn(`[motor] env.directional: only the first ${MAX_DIRECTIONAL} lights are used`); }
    const out = [];
    for (const l of list.slice(0, MAX_DIRECTIONAL)) {
      if (!l || l.enabled === false) continue;
      const dir = l.direction ? v3.norm(l.direction) : dirFromAngles(l.elevation ?? 45, l.azimuth ?? 180);
      const c = typeof l.color === 'string' ? linearColor(l.color) : (l.color || [1, 1, 1]), k = l.intensity ?? 1;
      const atmosphere = l.atmosphere !== false;
      const rgb = c.map((v) => v * k);
      out.push({ dir, rgb, ground: directionalColor(dir, rgb, atmosphere, A), atmosphere, shadow: l.shadow === true, disk: l.disk });
    }
    return out;
  },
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

  mainPass(enc, f, world, stats) {
    const S = this.mainSamples(), env = f.env, dbg = this.debug || '', raw = this.debugRaw(), sc = this.screen;
    const clear = raw ? [0.08, 0.08, 0.08, 1] : env.background ? [...linearColor(env.background).map((v) => Math.min(v * this.preExposure, 6e4)), 1] : [0, 0, 0, 1];
    const opaque = [], cut = [], trans = [];
    for (const it of this.visible.main) (it.material.transparent ? trans : it.material.alpha ? cut : opaque).push(it);
    const tItems = trans.length && !raw && !this.skip.has('transparent') ? this.sortTransparent(trans, f.camPos) : [];
    const refract = this.q.refractionCopies > 0 && !this.rtGlassOn && tItems.some((t) => t.refract);
    this.transparentDrawn = tItems.length; this.refractionCopiesUsed = 0;
    this.gpu.write(this.frameMain, new Float32Array([refract ? 1 : 0]), 222 * 4);
    const wq = f.waterOn && !raw && !this.skip.has('water') && this.q.reflection > 0 && !this.wqBusy;
    if (wq && !this.wqSet) { const d = this.device; this.wqSet = d.createQuerySet({ type: 'occlusion', count: 1 }); this.wqResolve = d.createBuffer({ size: 256, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }); this.wqRead = d.createBuffer({ size: 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }); }
    const tg = this.mainTargets(refract || this.keepDepth); this.mainDepthView = tg.depth;
    const begin = (first, keep, label) => enc.beginRenderPass({ label, ...(first && wq ? { occlusionQuerySet: this.wqSet } : {}),
      colorAttachments: [{ ...(S > 1 ? { view: tg.color, resolveTarget: this.resolvedView, storeOp: keep ? 'store' : 'discard' } : { view: this.resolvedView, storeOp: 'store' }), loadOp: first ? 'clear' : 'load', clearValue: clear }],
      depthStencilAttachment: { view: tg.depth, depthClearValue: 0, depthLoadOp: first && !sc.sharedDepth ? 'clear' : 'load', depthStoreOp: keep || this.keepDepth ? 'store' : 'discard' },
      timestampWrites: this.tsw(first ? 'main' : 'transparent') });
    let main = begin(true, refract, 'main');
    main.setBindGroup(0, this.frameBindGroups.main);
    const shade = dbg === 'lod' ? (mesh) => 'lod' + (mesh.lodLevel || 0) : dbg === 'wireframe' ? () => 'wirefill' : dbg.startsWith('wire') ? () => '' : () => dbg;
    if (sc.sharedDepth) {
      this.drawList(main, opaque.concat(cut), (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, 'equal', S, false, m, mesh.layout), stats, 'main');
      this.drawMeshlets(main, 'equal', S, stats);
    } else if (this.alphaPrepass && !dbg) {
      this.drawList(main, opaque, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, false, S, false, m, mesh.layout), stats, 'main');
      this.drawMeshlets(main, 'main', S, stats);
      if (cut.length) {
        this.drawList(main, cut, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, 'depth', S, false, m, mesh.layout), stats, 'main', true);
        this.drawList(main, cut, (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, 'equal', S, false, m, mesh.layout), stats, 'main');
      }
    } else { this.drawList(main, raw || dbg ? this.visible.main : opaque.concat(cut), (m, mesh) => this.meshPipeline(m.kind, m.doubleSided, m.alpha, S, false, m, mesh.layout, shade(mesh)), stats, 'main'); this.drawMeshlets(main, 'main', S, stats); }
    this.drawGrass(main, sc.sharedDepth ? 'equal' : 'main', S, stats);
    if (dbg.startsWith('wire')) this.drawWire(main, this.visible.main, S, dbg);
    if (!raw) {
      if (f.waterOn && !this.skip.has('water')) this.drawWater(main, f.water, S, f.reflOn || f.rtWater, stats, wq, f.rtWater ? this.rtWaterView : null);
      if (!env.background && !this.skip.has('sky')) { main.setPipeline(this.skyPipeline(S)); main.setBindGroup(0, this.frameBindGroups.main); main.setBindGroup(1, this.skyBG); main.draw(3); }
      if (this.gi.debug) this.drawGIProbes(main, S);
      if (tItems.length) {
        let copies = 0;
        const done = [];
        const restart = () => { main.end(); this.copySceneColor(enc); copies++; this.refractionCopiesUsed = copies; main = begin(false, true, 'transparent'); main.setBindGroup(0, this.frameBindGroups.main); };
        if (refract) restart();
        for (const t of tItems) {
          if (t.refract && copies < 1 + this.q.refractionCopies && done.some((r) => overlaps(r, t.rect))) { restart(); done.length = 0; }
          this.drawTransparent(main, [t], S, false, stats, 'main');
          if (t.refract) done.push(t.rect);
        }
      }
      if (!this.skip.has('particles')) this.drawParticles(main, world, S, stats);
    }
    main.end();
    if (wq) {
      enc.resolveQuerySet(this.wqSet, 0, 1, this.wqResolve, 0); enc.copyBufferToBuffer(this.wqResolve, 0, this.wqRead, 0, 8);
      this.wqBusy = true; const frame = this.frameNo, pos = f.camPos.slice(), fwd = f.camera.forward();
      (this.afterSubmit || (this.afterSubmit = [])).push(() => this.wqRead.mapAsync(GPUMapMode.READ).then(() => {
        this.waterQuery = { samples: Number(new BigUint64Array(this.wqRead.getMappedRange())[0]), frame, pos, fwd, origin: this.origin.slice() }; this.wqRead.unmap();
      }).catch(() => {}).finally(() => { this.wqBusy = false; }));
    }
    if (sc.ssr && !refract) this.copySceneColor(enc);
  },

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
        if (r === 0) continue;
        out.push({ material: m, mesh: it.mesh, group: it.group, skin: it.skin, first: slot, count: 1, dist: v3.dist(p, eye), refract: (m.spec.transmission || 0) > 0, rect: vp ? screenRect(vp, p, r) : null });
      }
    }
    return out.sort((a, b) => b.dist - a.dist);
  },
  drawTransparent(pass, items, samples, mirrored, stats, passName) {
    if (items.length) pass.setVertexBuffer(1, this.ensureSlotBuffer(this.instanceCapacity || 64));
    for (const t of items) {
      const m = t.material, mesh = t.mesh, layout = t.skin ? mesh.layout + '+skin' : mesh.layout;
      for (const mode of m.doubleSided ? ['blendBack', 'blend'] : ['blend']) {
        const pipe = this.meshPipeline(m.kind, m.doubleSided, mode, samples, mirrored, m, layout);
        if (!pipe) continue;
        pass.setPipeline(pipe); pass.setBindGroup(1, m.bindGroup); pass.setVertexBuffer(0, mesh.vb); pass.setIndexBuffer(mesh.ib, 'uint32');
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
  debugRaw() { return ['normals', 'uv', 'lod', 'overdraw', 'wireframe', 'albedo', 'roughness', 'metallic', 'occlusion', 'height', 'mip', 'texel', 'tiling', 'layers'].includes(this.debug); },
  debugScreen() { return ['ao', 'velocity', 'atlas', 'gbuffer', 'scenecolor', 'sunshadow'].includes(this.debug); },

  drawWire(pass, list, samples, mode = 'wire') {
    let lastPipe = null, lastMat = null, lastMesh = null;
    pass.setVertexBuffer(1, this.ensureSlotBuffer(this.instanceCapacity || 64));
    for (const it of list) {
      const m = it.material, mesh = it.mesh, w = this.wireOf(mesh);
      if (!w) continue;
      const pipe = this.meshPipeline(m.kind, m.doubleSided, m.alpha, samples, false, m, it.skin ? skinKey(mesh).layout : mesh.layout, mode === 'wirelod' ? 'wirelod' + Math.min(8, mesh.lodLevel || 0) : mode);
      if (!pipe) continue;
      if (pipe !== lastPipe) { pass.setPipeline(pipe); lastPipe = pipe; }
      if (m !== lastMat) { pass.setBindGroup(1, m.bindGroup); lastMat = m; }
      if (mesh !== lastMesh) { pass.setVertexBuffer(0, mesh.vb); pass.setIndexBuffer(w.ib, 'uint32'); lastMesh = mesh; }
      pass.drawIndexed(w.count, it.count, 0, 0, it.first);
    }
  },
  wireOf(mesh) {
    if (mesh.wire !== undefined) return mesh.wire;
    mesh.wire = null; this.wirePending = (this.wirePending || 0) + 1;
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
    }).catch(() => {}).finally(() => { this.wirePending--; });
    return null;
  },

  drawList(pass, list, pipelineFor, stats, passName, prepass = false) {
    let lastPipe = null, lastMat = null, lastMesh = null, slots = null;
    const ids = this.ensureSlotBuffer(this.instanceCapacity || 64), pend = this.pendDraw || (this.pendDraw = { on: false });
    pend.on = false;
    const flush = () => {
      if (!pend.on) return;
      if (slots !== ids) { pass.setVertexBuffer(1, ids); slots = ids; }
      pass.drawIndexed(pend.mesh.indexCount, pend.count, 0, 0, pend.first);
      stats.draws++;
      if (!prepass) { stats.triangles += pend.mesh.triangles * pend.count; stats.instances += pend.count; }
      pend.on = false;
    };
    for (const it of list) {
      const m = it.material, mesh = it.mesh;
      const pipe = pipelineFor(m, it.skin ? skinKey(mesh) : mesh);
      if (!pipe) { this.drawSkips = (this.drawSkips || 0) + 1; continue; }
      if (pend.on && !it.indirect && pend.pipe === pipe && pend.mat === m && pend.mesh === mesh && pend.first + pend.count === it.first) { pend.count += it.count; }
      else {
        flush();
        if (pipe !== lastPipe) { pass.setPipeline(pipe); lastPipe = pipe; }
        if (m !== lastMat) { pass.setBindGroup(1, m.bindGroup); lastMat = m; }
        if (mesh !== lastMesh) { pass.setVertexBuffer(0, mesh.vb); pass.setIndexBuffer(mesh.ib, 'uint32'); lastMesh = mesh; }
        if (it.indirect) {
          const ind = it.indirect;
          pass.setVertexBuffer(1, ind.view.vis, ind.offset); slots = null;
          pass.drawIndexedIndirect(ind.view.args, ind.args);
          stats.draws++;
          if (!prepass) { stats.triangles += mesh.triangles * it.count; stats.instances += it.count; }
        } else { pend.on = true; pend.pipe = pipe; pend.mat = m; pend.mesh = mesh; pend.first = it.first; pend.count = it.count; }
      }
      if (stats.byMaterial && !prepass) {
        const key = passName + ':' + (m.spec.name || 'material#' + m.id);
        const e = stats.byMaterial[key] || (stats.byMaterial[key] = { pass: passName, material: m.spec.name || 'material#' + m.id, draws: 0, triangles: 0, instances: 0, alpha: m.alpha });
        e.draws++; e.triangles += (it.indirect ? mesh : it.group.mesh).triangles * it.count; e.instances += it.count;
      }
    }
    flush();
  },

  waterHidden() {
    const r = this.waterQuery, c = this.lastFrame?.camera;
    if (!r || r.samples !== 0 || r.frame < this.frameNo - 20 || this.skip.has('waterQuery') || !c || r.origin.some((v, k) => v !== this.origin[k])) return false;
    const p = c.position, fw = c.forward();
    return Math.hypot(p[0] - r.pos[0], p[1] - r.pos[1], p[2] - r.pos[2]) < 1 && fw[0] * r.fwd[0] + fw[1] * r.fwd[1] + fw[2] * r.fwd[2] > 0.9986;
  },
  drawWater(pass, water, samples, reflOn, stats, query = false, rtRefl = null) {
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
    const reflKey = rtRefl || this.reflView;
    if (!wg.bg || wg.bgRefl !== reflKey || wg.bgSize !== this.size.join()) {
      wg.bg = this.device.createBindGroup({ layout: this.waterLayout, entries: [
        { binding: 0, resource: { buffer: wg.buf } }, { binding: 1, resource: (wg.waveTex || this.defaults.normal).createView() },
        { binding: 2, resource: wg.height.createView() }, { binding: 3, resource: reflKey }, { binding: 4, resource: this.samplerRepeatClampless() }] });
      wg.bgRefl = reflKey; wg.bgSize = this.size.join();
    }
    pass.setBindGroup(1, wg.bg);
    pass.setVertexBuffer(0, wg.mesh.vb); pass.setIndexBuffer(wg.mesh.ib, 'uint32');
    if (query) { pass.setPipeline(this.waterProxyPipeline(samples)); pass.beginOcclusionQuery(0); pass.drawIndexed(wg.mesh.indexCount); pass.endOcclusionQuery(); }
    pass.setPipeline(this.waterPipeline(samples));
    pass.drawIndexed(wg.mesh.indexCount);
    stats.draws++; stats.triangles += wg.mesh.triangles;
  },
  samplerRepeatClampless() { return this.gpu.sampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 4 }); },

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
      if (!pipe) continue;
      if (pipe !== bound) { pass.setPipeline(pipe); if (!bound) pass.setBindGroup(0, this.frameBindGroups.main); bound = pipe; }
      pass.setBindGroup(1, pe._gpu.bg);
      pass.draw(6, count);
      stats.draws++; stats.triangles += count * 2;
    }
  },

  obliqueClip(proj, view, plane, fov, aspect) {
    const O = this.origin, n = plane, d = n[3] + n[0] * O[0] + n[1] * O[1] + n[2] * O[2], inv = m4.invert(view);
    const c = [0, 1, 2, 3].map((j) => n[0] * inv[j * 4] + n[1] * inv[j * 4 + 1] + n[2] * inv[j * 4 + 2] + d * inv[j * 4 + 3]);
    if (c[3] >= 0) return;
    const ty = Math.tan(fov / 2), tx = ty * aspect;
    let k = Infinity;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) { const a = c[0] * sx * tx + c[1] * sy * ty - c[2]; if (a > 1e-9) k = Math.min(k, 1 / a); }
    if (!Number.isFinite(k)) k = 1 / Math.max(1e-6, Math.hypot(c[0], c[1], c[2]));
    proj[2] = -k * c[0]; proj[6] = -k * c[1]; proj[10] = -1 - k * c[2]; proj[14] = -k * c[3];
  },
  windVec(env) {
    const w = env.wind || {}, a = (w.direction ?? 60) * DEG, s = w.strength ?? 0.25;
    const gust = Math.sin(this.time * 0.37) * Math.sin(this.time * 0.11) * (w.gust ?? 0.4);
    return [Math.cos(a), Math.sin(a), s, gust];
  },

  shadowReceivers(water) {
    if (this.shadowCullEnabled === false || this.skip.has('shadowCulling') || this.debug === 'cascades') return null;
    if ((this.views || []).some((v) => v.shadows === 'main') || (this.probes || []).some((p) => !p.baked)) return null;
    return { mirror: water ? water.level - this.origin[1] : null };
  },

  computeCascades(camera, fwd, fov, aspect, near, sunDir, rc = null) {
    const sf = this.shadowFilter(), n = this.q.cascades, O3 = this.ortho, far = (O3 ? near : 0) + (sf.distance || this.q.shadowDistance), size = this.q.shadowSize, lambda = O3 ? 0 : sf.split;
    const splits = [];
    const nr = O3 ? near : Math.max(near, 0.5);
    for (let i = 1; i <= n; i++) { const t = i / n; splits.push(lambda * nr * Math.pow(far / nr, t) + (1 - lambda) * (nr + (far - nr) * t)); }
    const up = Math.abs(sunDir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const lightView = m4.lookAt(sunDir, [0, 0, 0], up);
    const O = this.origin, RO = [lightView[0] * O[0] + lightView[4] * O[1] + lightView[8] * O[2], lightView[1] * O[0] + lightView[5] * O[1] + lightView[9] * O[2]];
    const right = v3.norm(v3.cross(fwd, [0, 1, 0])), camUp = v3.cross(right, fwd);
    const th = Math.tan(fov / 2);
    const list = [];
    let prev = near;
    for (let i = 0; i < n; i++) {
      const dn = prev, df = splits[i];
      const corners = [];
      for (const dd of [dn, df]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        const ex = O3 ? O3.hw : th * aspect * dd, ey = O3 ? O3.hh : th * dd;
        corners.push(v3.add(camera.position, v3.add(v3.scale(fwd, dd), v3.add(v3.scale(right, sx * ex), v3.scale(camUp, sy * ey)))));
      }
      const center = corners.reduce((a, c) => v3.add(a, c), [0, 0, 0]).map((x) => x / 8);
      let r = 0; for (const c of corners) r = Math.max(r, v3.dist(c, center));
      r = Math.ceil(r * 16) / 16;
      const slack = (this.q.shadowInterval?.[i] || 1) > 1 ? r * CASCADE_SLACK : 0, need = r;
      r += slack;
      const lc = m4.point(lightView, center);
      const texel = (2 * r) / size;
      const ox = RO[0] % texel, oy = RO[1] % texel;
      const sx = Math.floor((lc[0] + ox) / texel) * texel - ox, sy = Math.floor((lc[1] + oy) / texel) * texel - oy;
      const proj = m4.ortho(sx - r, sx + r, sy - r, sy + r, -lc[2] - r - CASCADE_REACH, -lc[2] + r);
      let recv = null, hull = null;
      if (rc) {
        const rn = i ? dn - BLEND * (dn - (i > 1 ? splits[i - 2] : 0)) : dn, pts = [];
        let dmax = -Infinity;
        const add = (w) => { const l = m4.point(lightView, w); pts.push([l[0], l[1], -l[2]]); if (-l[2] > dmax) dmax = -l[2]; };
        for (const dd of [rn, df]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          const ex = O3 ? O3.hw : th * aspect * dd, ey = O3 ? O3.hh : th * dd;
          const w = v3.add(camera.position, v3.add(v3.scale(fwd, dd), v3.add(v3.scale(right, sx * ex), v3.scale(camUp, sy * ey))));
          add(w);
          if (rc.mirror !== null) add([w[0], 2 * rc.mirror - w[1], w[2]]);
        }
        recv = pts;
        hull = receiverHull(lightView, pts, dmax, RECEIVER_TEXELS * texel + 2 * slack, 2 * slack + 1e-4);
      }
      list.push({ viewProj: m4.mul(proj, lightView), split: df, texel, r: need, cx: lc[0], cy: lc[1], cz: lc[2], slack, recv, hull });
      prev = df;
    }
    return { list, splits };
  },

  cloudsFor(env, sunDir) {
    const c = { ...CLOUD_DEFAULTS, ...(env.cloud || {}) }, color = typeof c.color === 'string' ? linearColor(c.color) : c.color;
    const key = [env.clouds ?? 0.45, c.thickness, c.opacity, sunDir[1].toFixed(3)].join('|'), memo = this.cloudMemo;
    const st = memo && memo.key === key ? memo.st : (this.cloudMemo = { key, st: cloudStats(env, sunDir) }).st;
    return { ...st, color, height: c.height, scale: c.scale, pattern: Math.max(0, Math.min(1, c.pattern)) };
  },

  frameData(env, viewProj, view, camPos, sunDir, sunCol, cascades, clip, opts = {}) {
    const pool = this.frameDataPool || (this.frameDataPool = { i: 0, list: [] });
    const f = pool.list[pool.i & 3] || (pool.list[pool.i & 3] = new Float32Array(FRAME_FLOATS));
    pool.i++; f.fill(0);
    f.set(viewProj, 0); f.set(view, 16); f.set(m4.invert(viewProj), 32);
    cascades.list.forEach((c, i) => f.set(c.viewProj, 48 + i * 16));
    f.set([...camPos, this.time], 112);
    f.set([...sunDir, env.groundAlbedo ?? 0.22], 116);
    f.set([...sunCol, 0], 120);
    const fog = env.fog || {};
    f.set([fog.density ?? 0.0025, fog.heightFalloff ?? 0.05, (fog.height ?? 0) - this.origin[1], fog.max ?? 0.92], 124);
    const sp = [0, 0, 0, 0]; cascades.list.forEach((c, i) => (sp[i] = c.split));
    f.set(sp, 128);
    f.set([1 / this.q.shadowSize, 1, 0.75, this.q.cascades], 132);
    f.set(clip || [0, 0, 0, 0], 136);
    f.set([this.w, this.h, 1 / this.w, 1 / this.h], 140);
    f.set(this.windVec(env), 144);
    const sky = env.sky || {};
    f.set([env.clouds ?? 0.45, env.cloudSpeed ?? 4, (sky.ambient ?? 1.5) / this.sky.scale, sky.reflections ?? 1], 148);
    const ct = [0, 0, 0, 0]; cascades.list.forEach((c, i) => (ct[i] = c.texel));
    f.set(ct, 152);
    f.set([this.lightCount || 0, this.volumeCount || 0, opts.probes === false ? 0 : this.probeCount || 0, CASCADE_REACH], 156);
    const sc = this.screen || {};
    f.set(opts.main && sc.prevViewProj ? sc.prevViewProj : viewProj, 160);
    f.set(opts.main && sc.viewProjNJ ? sc.viewProjNJ : viewProj, 176);
    const P = opts.proj || viewProj;
    f.set([P[0], P[5], sc.jitter?.[0] || 0, sc.jitter?.[1] || 0], 192);
    f.set([opts.main && (sc.ao || sc.rtAO) ? 1 : 0, opts.main && sc.ssr ? 1 : 0, opts.main && this.clustersOn() ? 1 : 0, this.frameNo || 0], 196);
    f.set([sc.prevTime ?? this.time, this.staticCount || 0, ...(opts.main && sc.contact ? sc.contactParams : [0, 0])], 200);
    const cp = this.clusterParams();
    f.set(cp.grid, 204); f.set(cp.z, 208);
    f.set(sc.ssrParams || [0, 0, 0, 0], 212);
    f.set(opts.main && sc.aoParams ? sc.aoParams : [0, 0, 0, 0], 216);
    f.set([1 / (this.atlasSize || 1), sc.colorMips || 1, 0, opts.main ? Math.log2(this.zoom || 1) + (sc.upscale ? Math.log2(this.resScale) : 0) : 0], 220);
    f.set([...this.origin, opts.main && this.ortho ? 1 : 0], 224);
    const gt = this.grassTintField;
    if (gt && this.frameExt) {
      const o = gt.opts, R = o.radius * this.grassQuality().radius;
      f.set([...gt.tintArea, o.tint.strength], 228); f.set([R * o.tint.start, R, 1, o.tint.rootShade], 232);
    }
    f.set([this.decalCount || 0, this.decalsPerCluster?.() || 24, opts.main && this.decalsOn?.() ? 1 : 0, 0], 236);
    if (opts.dirs !== false && this.dirFrame) f.set(this.dirFrame, 240);
    else f.set([0, 0.99995, 0.99998, 0], 240);
    if (fog.color) f.set([...(typeof fog.color === 'string' ? linearColor(fog.color) : fog.color), 1], 420);
    const sf = this.shadowFilter();
    f.set(this.skip.has('shadowFilter') ? [1, 0, 0, 0] : [sf.samples, sf.blockers, 2 * Math.tan(sf.softness * Math.PI / 360), sf.minRadius], 424);
    const pe = this.preExposure || 1;
    f.set([pe, 1 / pe, 1 / this.sky.scale, 0], 428);
    const cl = this.cloudsFor(env, sunDir);
    f.set([cl.height, cl.scale, cl.tau, cl.pattern], 432);
    f.set([cl.sun, cl.opacity, cl.on ? 1 : 0, opts.main && sc.giGather ? 1 : 0], 436);
    const lf = this.localShadowFilter();
    f.set(this.skip.has('localShadowFilter') ? [1, 0, 0, 0.5] : [lf.samples, lf.blockers, lf.minRadius, lf.maxRadius], 440);
    f.set([lf.search, opts.main && sc.localContact ? 1 : 0, opts.main && sc.rtGI ? 1 : 0, 0], 444);
    { const pk = opts.main && sc.rtLocal && this.rtLocalView ? this.rtLocalUsed || [] : []; let w = 0; for (let j = 0; j < 4; j++) w |= (pk[j] ?? 255) << (8 * j); new Uint32Array(f.buffer, f.byteOffset, f.length)[447] = w >>> 0; }
    return f;
  },
};
