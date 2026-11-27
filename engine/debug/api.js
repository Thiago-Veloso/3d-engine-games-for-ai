import { DEG } from '../core/math.js';
import { issues, checkKeys, ENV_SCHEMA } from '../core/validate.js';
import { readTexture, textureStats, diffOutputs, textureSheet } from './textures.js';
import { textureMemory } from '../render/texmemory.js';
import { applyEnv } from '../scene/environment.js';
import { m4 } from '../core/math.js';

export function installDebugApi(e) {
  const api = {
    get ready() { return !!e.ready; },
    get error() { return e.error || null; },
    get engine() { return e; },

    info() {
      const s = e.renderer?.stats || {};
      return {
        game: e.gameName, quality: e.renderer?.qualityName, fps: Math.round(e.fps || 0), frames: e.frames,
        gpuMs: +(s.gpuMs || 0).toFixed(2), gpuTiming: !!s.gpuTiming, cpuMs: +(s.cpuMs || 0).toFixed(2), draws: s.draws, triangles: s.triangles, instances: s.instances, staticRebuilds: s.rebuilds || 0, visible: visibleCounts(e.renderer), meshlets: e.renderer?.mlBatches?.length ? { active: e.renderer.meshletsActive(), ...(e.renderer.meshletStats || {}) } : null, gpuCulling: e.renderer?.gc?.list.length ? { active: e.renderer.gpuCullActive(), occlusion: !!e.renderer.gcRes?.views[0]?.hz, ...(e.renderer.gpuCullStats || {}) } : null,
        resolution: [s.width, s.height], texturesPending: e.textures?.pending, imagesPending: e.renderer?.images?.pending || 0, camera: api.getCamera(), env: e.env, error: e.error || null,
        errors: issues.errors.slice(-20), warnings: issues.warnings.slice(-20), debugView: e.renderer?.rtView || (e.renderer?.ptView ? 'pathtrace' : '') || e.renderer?.debug || null, skeletal: e.skeletal ? { ...e.skeletal.stats, paletteEntries: e.renderer.paletteUsed } : null,
        physics: e.physics ? physicsStats(e.physics) : null, navmesh: e.navmeshes?.length ? e.navmeshes.map((n) => n.summary()) : null, rendering: api.rendering(), memory: api.memory(), rayTracing: e.renderer?.rt ? e.renderer.rt.info() : null, pathTrace: e.renderer?.rt?.pathInfo?.() || null,
        origin: e.renderer?.origin?.slice(), streaming: e.streams?.length ? e.streams.map((s) => s.summary()) : null, views: e.renderer?.views?.length ? e.renderer.viewsInfo() : null,
      };
    },
    views() { return e.renderer?.viewsInfo?.() || []; },
    performance() { return e.perf ? { ...e.perf.stats(), result: e.perf.result || null } : null; },
    settings() { return e.scene?.settings.list() || null; },
    async perfCalibrate() { const m = await import('../scene/perf-model.js'); return m.calibrate(e, api); },
    async hardwareScores() { const m = await import('../scene/perf-model.js'); return m.hardwareScores(e); },
    time() { return e.clock?.info() || null; },
    levels() { return e.levels ? { levels: e.levels.info(), counts: e.levels.counts() } : null; },
    async replayCheck({ ticks = 300, rate = 60 } = {}) {
      const C = e.clock, wasRate = C.rate, wasRunning = e.running;
      e.running = false;
      if (!C.rate) C.fixed(rate);
      const run = () => { const hashes = []; let ms = 0; for (let i = 0; i < ticks; i++) { const t0 = performance.now(); C.step(); ms += performance.now() - t0; hashes.push(e.physics.hashState()); } return { hashes, ms }; };
      const t0 = performance.now(), snap = e.state.snapshot(), snapMs = performance.now() - t0;
      const json = e.state.serialize(snap);
      const a = run();
      const t1 = performance.now(); e.state.restore(snap); const restoreMs = performance.now() - t1;
      const b = run();
      const back = e.state.deserialize(json); e.state.restore(back);
      const c = run();
      let firstDiff = -1, firstDiffJson = -1;
      for (let i = 0; i < ticks; i++) { if (firstDiff < 0 && a.hashes[i] !== b.hashes[i]) firstDiff = i; if (firstDiffJson < 0 && a.hashes[i] !== c.hashes[i]) firstDiffJson = i; }
      C.fixed(wasRate || false); e.running = wasRunning;
      return { ticks, bodies: e.physics.bodies.size, entities: snap.entities.ids.length, identical: firstDiff < 0, firstDiff, identicalFromJson: firstDiffJson < 0, firstDiffJson, final: [a.hashes[ticks - 1], b.hashes[ticks - 1], c.hashes[ticks - 1]],
        snapshotMs: +snapMs.toFixed(2), restoreMs: +restoreMs.toFixed(2), jsonKB: +(json.length / 1024).toFixed(1), tickMs: +(a.ms / ticks).toFixed(3), skipped: JSON.parse(json).skipped };
    },
    rendering() {
      const r = e.renderer; if (!r) return null;
      const s = r.screen || {};
      return { views: r.views?.filter((v) => v.enabled).length || 0, features: r.features, samples: r.mainSamples(), active: { taa: !!s.taa, ao: !!s.ao, ssr: !!s.ssr, contactShadows: !!s.contact, localContact: !!s.localContact, rtShadows: !!s.rtShadows, rtAO: !!s.rtAO, rtReflections: !!s.rtRefl, rtGI: !!s.rtGI, rtLocalShadows: !!s.rtLocal, rtRefraction: !!r.rtGlassOn, rtColoredShadows: !!s.rtTint, rtTranslucency: !!s.rtThin, pathTrace: !!r.ptTopOn, sunShadowMaps: !r.sunMapsSkipped, fogCulling: r.fogCullDist ? +r.fogCullDist.toFixed(1) : false, prepass: !!s.prepass, sharedDepth: !!s.sharedDepth },
        device: { shaderF16: r.device.features.has('shader-f16'), transientAttachments: !!r.transientTargets, keptTargets: !!r.keptTargets },
        lights: { ...r.lightStats }, gi: r.giStats?.() || null, transparent: { drawn: r.transparentDrawn || 0, sceneCopies: r.refractionCopiesUsed || 0 }, probes: r.probeStats?.() || null,
        grass: (r.grassFields || []).map((f) => ({ id: f.id, enabled: f.enabled, ...f.stats })),
        decals: { ...r.decalStats, active: !!r.decalsOn?.(), supported: !!r.frameExt }, impostors: r.impostorStats?.() || null,
        pipelines: r.compiles ? { async: r.compiles.async, sync: r.compiles.sync, syncAfterReady: r.compiles.syncAfterReady, pending: r.compiles.pending.size, asyncMs: Math.round(r.compiles.asyncMs), loadCompileMs: Math.round(r.compileMs || 0), lastSync: r.compiles.lastSync.slice() } : null,
        resolution: { render: [r.w, r.h], pixels: r.w * r.h, output: [r.ow, r.oh], display: r.display, scale: r.resScale, upscale: r.upscaleMode, dynamic: r.dynScale || null, setting: r.features.resolution || { mode: 'quality', pixelDensity: Number.isFinite(r.q.pixelDensity) ? r.q.pixelDensity : 'display' } } };
    },
    memory() {
      const r = e.renderer, mb = (b) => +(b / 1048576).toFixed(2), heap = performance.memory?.usedJSHeapSize;
      if (!r) return null;
      const holes = (r.freeRanges || []).reduce((n, f) => n + f[1], 0);
      return { meshes: r.memory?.meshes || 0, meshMB: mb(r.memory?.meshBytes || 0), materials: r.memory?.materials || 0, textures: r.memory?.textures || 0,
        textureMB: mb(r.memory?.textureBytes || 0), sharedSets: r.texgen?.sharedSets().sets || 0, pipelines: r.pipelines?.size || 0, instanceMB: mb((r.instanceCapacity || 0) * 64), staticSlots: r.staticCount || 0, staticHoles: holes,
        regions: Math.max(0, (r.blocks?.size || 0) - (r.blocks?.has(null) ? 1 : 0)), heapMB: heap ? mb(heap) : null };
    },
    streaming() { return (e.streams || []).map((s) => s.summary()); },
    clearCaches() { return e.textures?.clearCaches(); },
    setRendering(opts) { return e.renderer.setFeatures(opts); },
    issues() { return { errors: issues.errors.slice(), warnings: issues.warnings.slice() }; },
    async idle(frames = 4, timeoutMs = 120000) {
      const t0 = performance.now();
      const settle = async () => {
        const streaming = () => e.streams?.some((s) => s.enabled && !s.settled) || e.world?.renderDirty?.size > 0;
        if (e.renderer?.debug?.startsWith('wire') && e.ready && !e.failed) e.render();
        while ((!e.ready || e.textures.busy || e.renderer?.pipelinesPending?.() || e.renderer?.pendingQuality || e.renderer?.pendingFeatures || e.renderer?.images?.busy || e.renderer?.impostorQueue?.length || e.renderer?.impostorBaking || e.assets?.loading > 0 || e.renderer?.wirePending > 0 || streaming()) && !e.failed && performance.now() - t0 < timeoutMs) { if ((streaming() || e.renderer?.impostorQueue?.length) && !e.running) e.render(); await sleep(e.running ? 100 : 16); }
        if (!e.failed) await e.assets.ready();
      };
      for (let round = 0; round < 3; round++) {
        await settle();
        for (let i = 0; i < frames; i++) { await new Promise((r) => requestAnimationFrame(r)); if (!e.running && e.ready && !e.failed) e.render(); }
        if (!e.textures.busy && !(e.assets?.loading > 0)) break;
      }
      if (e.renderer?.features?.rayTracing && e.ready && !e.failed) {
        const rt = await e.renderer.rayTracer();
        for (let i = 0; i < 4 && !rt.warm(); i++) { e.render(); await rt.idle(); }
        if (!e.running) await e.renderer.renderPaced(() => e.render(), e.renderer.settleFrames());
      }
      if (e.renderer?.giActive?.() && e.ready && !e.failed) {
        const r = e.renderer, rt = await r.rayTracer();
        for (let i = 0; i < 8 && !rt.warm(); i++) { e.render(); await rt.idle(); }
        r.giBoost = true;
        try { for (let i = 0; i < 3000 && !r.giSettled() && performance.now() - t0 < timeoutMs; i++) { e.render(); if ((i + 1) % (r.features?.rayTracing ? 2 : 8) === 0) await r.device.queue.onSubmittedWorkDone(); } }
        finally { r.giBoost = false; }
        for (let i = 0; i < (r.probes?.length || 0) + 2; i++) e.render();
      }
      if (!e.running && e.ready && !e.failed) await e.renderer.settleExposure(() => e.render());
      return api.info();
    },
    getCamera() {
      const c = e.camera; if (!c) return null;
      return { position: c.position.map((v) => +v.toFixed(3)), yaw: +(c.yaw / DEG).toFixed(2), pitch: +(c.pitch / DEG).toFixed(2), zoom: c.zoom || 1, mode: e.player?.mode };
    },
    setCamera({ position, target, yaw, pitch, zoom, mode = 'fly' }) {
      const c = e.camera;
      if (zoom !== undefined) c.zoom = Math.max(1, zoom || 1);
      if (position) c.position = position.slice();
      if (target) c.lookAt(target);
      if (yaw !== undefined) c.yaw = yaw * DEG;
      if (pitch !== undefined) c.pitch = pitch * DEG;
      e.player.mode = mode;
      return api.getCamera();
    },
    timing(on = true) { e.renderer.timing = !!on; return !!e.renderer.tsQuery; },
    async frameTimes(frames = 30) {
      const ts = []; let last = performance.now();
      await new Promise((res) => { let k = 0; const f = () => { const t = performance.now(); ts.push(t - last); last = t; if (++k < frames) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
      ts.shift(); ts.sort((a, b) => a - b);
      return { median: +ts[ts.length >> 1].toFixed(2), p95: +ts[Math.min(ts.length - 1, Math.floor(ts.length * 0.95))].toFixed(2), p99: +ts[Math.min(ts.length - 1, Math.floor(ts.length * 0.99))].toFixed(2), max: +ts[ts.length - 1].toFixed(2) };
    },
    setEnv(partial, opts) { checkKeys(partial, ENV_SCHEMA, 'setEnv'); return applyEnv(e.env, partial, opts); },
    setQuality(name) { e.renderer.setQuality(name); return name; },
    debugView(name) { return e.renderer.setDebugView(name || ''); },
    async rayTracing({ wait = true } = {}) {
      const rt = await e.renderer.rayTracer();
      rt.keep = true;
      if (wait) { for (let i = 0; i < 3; i++) { e.render(); await rt.idle(); } e.render(); }
      return rt.info();
    },
    async pathTrace({ samples = 256, bounces = 8, timeoutMs = 600000, split = 0, clean = false, clamp = 0, denoise = true, emissive = true, sky = true } = {}) {
      const r = e.renderer, rt = await r.rayTracer(), was = e.running;
      r.setDebugView('pathtrace'); rt.keep = true;
      const pt = rt.ptState();
      Object.assign(pt, { bounces, clamp: Math.max(0, Number(clamp) || 0), denoise: denoise === false || denoise === 0 ? false : typeof denoise === 'number' ? denoise : true, emissive: emissive !== false, sky: sky !== false, target: samples });
      rt.split = split;
      e.running = false;
      const t0 = performance.now();
      const frame = async () => { const f0 = performance.now(); e.render(); await r.device.queue.onSubmittedWorkDone(); return performance.now() - f0; };
      try {
        pt.busy = true;
        for (let i = 0; i < 4; i++) { e.render(); await rt.idle(); }
        if (rt.pt.capFor !== rt.pt.key || !rt.pt.key) { rt.capturePrimary(() => e.render()); e.render(); }
        while ((rt.pt.samples < samples || (clean && !rt.pt.clean)) && performance.now() - t0 < timeoutMs) {
          const dt = await frame(), p = rt.pt;
          if (dt < 50 && p.perFrame < 64) p.perFrame *= 2; else if (dt > 120 && p.perFrame > 1) p.perFrame /= 2;
          if (clean && p.samples >= samples * 16) break;
          if (clean && !p.clean && p.samples >= p.target && p.row === 0) p.target *= 2;
        }
        await r.device.queue.onSubmittedWorkDone();
        if (pt.reading) { e.render(); await pt.checking; }
        if (pt.checked !== pt.samples && pt.samples > 1) { pt.checked = pt.samples; const c = rt.ptCheck(pt.samples); e.render(); await c; }
        const base = await frame();
        pt.busy = false; pt.denAt = -1;
        const withDen = await frame();
        pt.denoiseMs = pt.denoise ? Math.max(0, Math.round(withDen - base)) : null;
        return rt.pathInfo();
      } finally { pt.busy = false; e.running = was; }
    },
    async rayBench(opts = {}) {
      const rt = await e.renderer.rayTracer(), was = e.running;
      e.running = false; rt.keep = true;
      try { e.render(); await rt.idle(); e.render(); await rt.idle(); return await rt.bench(opts); } finally { e.running = was; }
    },
    forceLod(level = null) { e.renderer.lodForce = level === null || level === undefined || level === false ? null : Math.max(0, level | 0); return e.renderer.lodForce; },
    lodDrawn() {
      const seen = new Map();
      for (const it of e.renderer?.visible?.main || []) {
        const base = it.group.mesh, key = base.id + ':' + it.mesh.id;
        if (seen.has(key)) continue;
        seen.set(key, { asset: base.label, material: it.material.spec?.name || null, level: it.mesh.lodLevel || 0, levels: (base.lods?.length || 0) + 1, triangles: it.mesh.triangles });
      }
      return [...seen.values()];
    },
    pause(p = true) { e.running = !p; return e.running; },
    exposure() { return e.renderer.exposureInfo(); },
    screenshot({ type = 'image/png', quality } = {}) {
      for (let i = 0, n = Math.min(e.renderer.settleFrames(), e.renderer.features?.rayTracing ? 8 : Infinity); i < n; i++) e.render();
      if (!e.physicsDebug?.on) return e.canvas.toDataURL(type, quality);
      const c = document.createElement('canvas'); c.width = e.canvas.width; c.height = e.canvas.height;
      const g = c.getContext('2d'); g.drawImage(e.canvas, 0, 0); e.physicsDebug.drawAll(g, 0, 0, c.width, c.height);
      return c.toDataURL(type, quality);
    },
    async capture({ type = 'image/png', quality, light = true } = {}) {
      const { grabDisplay, analyze } = await import('./light.js'), th = light === true || !light ? {} : light;
      await e.renderer.renderPaced(() => e.render(), e.renderer.settleFrames() - 1);
      const pending = light ? e.renderer.armLightStats() : null;
      e.render();
      const t0 = performance.now(), display = light ? grabDisplay(e, th) : null, t1 = performance.now();
      let image;
      if (!e.physicsDebug?.on) image = e.canvas.toDataURL(type, quality);
      else { const c = document.createElement('canvas'); c.width = e.canvas.width; c.height = e.canvas.height; const g = c.getContext('2d'); g.drawImage(e.canvas, 0, 0); e.physicsDebug.drawAll(g, 0, 0, c.width, c.height); image = c.toDataURL(type, quality); }
      if (!light) return { image, light: null };
      const t2 = performance.now(), [raw, disp] = await Promise.all([pending, display]), stats = analyze(raw, disp, th);
      stats.ms = +(performance.now() - t2 + t1 - t0).toFixed(1); stats.readMs = +(t1 - t0).toFixed(1);
      return { image, light: stats };
    },
    async lightStats(opts = {}) { const { measure } = await import('./light.js'); return measure(e, opts); },
    async contactSheet(views, { cols = 2, width = 640, height = 400, title = '', annotate = null, light = null } = {}) {
      const rows = Math.ceil(views.length / cols), pad = 28;
      const sheet = document.createElement('canvas');
      sheet.width = cols * width; sheet.height = rows * height + pad;
      const g = sheet.getContext('2d');
      g.fillStyle = '#111'; g.fillRect(0, 0, sheet.width, sheet.height);
      g.font = '14px system-ui'; g.fillStyle = '#ddd'; g.fillText(title, 10, 19);
      const prevSize = e.renderer.fixedSize, prevCam = api.getCamera(), L = light ? await import('./light.js') : null, stats = [], ptRuns = [];
      e.renderer.fixedSize = [width, height];
      for (let i = 0; i < views.length; i++) {
        if (views[i].before) await views[i].before();
        api.setCamera(views[i]);
        await e.renderer.settleExposure(() => e.render());
        await e.renderer.renderPaced(() => e.render(), Math.max(3, e.renderer.settleFrames()) - 1);
        if (e.renderer.ptView) { const pi = await api.pathTrace({ samples: e.renderer.ptSamples || 64, bounces: e.renderer.ptBounces || 8, ...(e.renderer.ptOptions || {}) }), lb = typeof views[i].label === 'function' ? views[i].label() : views[i].label; ptRuns.push({ view: lb || `view ${i + 1}`, samples: pi.samples, ms: pi.elapsedMs, msPerSample: pi.msPerSample, noise: pi.noise, image: pi.image, denoiseMs: pi.denoiseMs, sampling: pi.sampling }); }
        const pending = L ? e.renderer.armLightStats() : null;
        e.render();
        const th = light === true ? {} : light || {}, display = L ? L.grabDisplay(e, th) : null;
        g.drawImage(e.canvas, (i % cols) * width, pad + Math.floor(i / cols) * height, width, height);
        if (L) { const lb = typeof views[i].label === 'function' ? views[i].label() : views[i].label, [raw, disp] = await Promise.all([pending, display]); stats.push({ view: lb || `view ${i + 1}`, ...L.analyze(raw, disp, th) }); }
        if (annotate) { g.save(); annotate(g, (i % cols) * width, pad + Math.floor(i / cols) * height, width, height); g.restore(); }
        if (e.physicsDebug?.on) e.physicsDebug.drawAll(g, (i % cols) * width, pad + Math.floor(i / cols) * height, width, height);
        const label = typeof views[i].label === 'function' ? views[i].label() : views[i].label;
        if (label) { g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect((i % cols) * width, pad + Math.floor(i / cols) * height, Math.max(200, g.measureText(label).width + 16), 22); g.fillStyle = '#fff'; g.fillText(label, (i % cols) * width + 8, pad + Math.floor(i / cols) * height + 16); }
        if (views[i].after) await views[i].after();
      }
      e.renderer.fixedSize = prevSize;
      api.setCamera(prevCam);
      e.renderer.ptSheet = ptRuns.length ? ptRuns : null;
      return L ? { image: sheet.toDataURL('image/png'), light: stats } : sheet.toDataURL('image/png');
    },
    async pickPixel(x, y, opts = {}) { const { pickPixel } = await import('./pick.js'); return pickPixel(e, x, y, opts); },
    async pickRay(origin, dir, opts = {}) { const { pickRay } = await import('./pick.js'); return pickRay(e, origin, dir, opts); },
    async labels(opts = {}) { const { labels } = await import('./pick.js'); return labels(e, api.project, opts); },
    async labeledScreenshot(opts = {}) {
      const { labels, drawLabels } = await import('./pick.js');
      const shot = opts.light ? await api.capture({ light: opts.light }) : { image: api.screenshot() }, url = shot.image, list = await labels(e, api.project, opts);
      const img = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = url; });
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0); drawLabels(g, list, 0, 0, c.width);
      return { image: c.toDataURL('image/png'), labels: list, ...(shot.light ? { light: shot.light } : {}) };
    },
    async viewpoints(opts = {}) { const { viewpoints } = await import('./sweep.js'); return viewpoints(e, opts); },
    async sweep(opts = {}) { const { sweep } = await import('./sweep.js'); return sweep(e, api, opts); },
    async profilePath(opts = {}) { const { profilePath } = await import('./pathprofile.js'); return profilePath(e, api, opts); },
    async audit(opts = {}) { const { audit } = await import('./audit.js'); return audit(e, api, opts); },
    project(p, { width, height } = {}) {
      const c = e.camera, w = width || e.canvas.width, h = height || e.canvas.height, [vx, vy, vw, vh] = c.rect(w, h), q = c.project(p, vw / vh);
      return q ? [+(vx + (q[0] * 0.5 + 0.5) * vw).toFixed(1), +(vy + (0.5 - q[1] * 0.5) * vh).toFixed(1), +q[2].toFixed(3)] : null;
    },
    list() {
      const out = [];
      for (const id of e.world.alive) {
        const t = e.world.get(id, 'transform'), m = e.world.get(id, 'model'), inst = e.world.get(id, 'instances');
        out.push({ id, name: e.world.get(id, 'name'), asset: m?.asset?.name || inst?.asset?.name, position: t?.position, count: inst?.list.length });
      }
      return out;
    },
    skeletons() {
      return [...(e.skeletal?.list.values() || [])].map((a) => ({ id: a.entity, name: e.world.get(a.entity, 'name'), joints: a.skeleton.count, palette: [a.base, a.skeleton.paletteCount],
        rate: a.rate, updates: a.updates, playing: a.playing(), goals: Object.fromEntries(Object.entries(a.goals).map(([k, g]) => [k, { type: g.type, weight: g.weight }])), rootMotion: a.rootMotion,
        bounds: { center: a.bounds.center.map((v) => +v.toFixed(3)), radius: +a.bounds.radius.toFixed(3) } }));
    },
    gpuAnimations() { return (e.gpuAnimations || []).map((g) => g.info()); },
    pieces({ match = null, max = 24, minSize = 0 } = {}) {
      const seen = new Map(), re = match ? new RegExp(match, 'i') : null;
      const note = (asset, n, id) => {
        if (!asset || asset.released || !asset.parts?.length) return;
        const inline = typeof asset.name !== 'string' || asset.name === 'inline', key = inline ? asset : asset.name + '|' + JSON.stringify(asset.params || {});
        let p = seen.get(key);
        if (!p) {
          const b = asset.bounds, size = b ? b.max.map((v, k) => +(v - b.min[k]).toFixed(3)) : [0, 0, 0];
          p = { name: inline ? null : asset.name, params: asset.params || {}, label: e.world.get(id, 'name') || asset.name, count: 0, size, triangles: asset.triangles, skinned: !!asset.skeleton, inline };
          seen.set(key, p);
        }
        p.count += n;
      };
      for (const [id, , m] of e.world.query('transform', 'model')) note(m.asset, 1, id);
      for (const [id, inst] of e.world.query('instances')) note(inst.asset, inst.list.filter((t) => !t.removed).length, id);
      let list = [...seen.values()].filter((p) => Math.max(...p.size) >= minSize && (!re || re.test(p.name || '') || re.test(p.label || '')));
      list.sort((a, b) => b.size[1] - a.size[1] || String(a.name).localeCompare(String(b.name)));
      const skipped = list.filter((p) => p.inline).map((p) => p.label);
      list = list.filter((p) => !p.inline);
      return { pieces: list.slice(0, max), more: Math.max(0, list.length - max), inline: skipped };
    },
    joint(id, name) { return e.scene.skeleton(id).jointPosition(name).map((v) => +v.toFixed(4)); },
    async animReview(opts = {}) { const { animReview } = await import('./anim.js'); return animReview(e, api, opts); },
    async animCheck(opts = {}) { const { animCheck } = await import('./animcheck.js'); return animCheck(e, api, opts); },
    async filmstrip({ frames = 6, step = 0.2, cols = 3, width = 480, height = 300, title = '' } = {}) {
      const rows = Math.ceil(frames / cols), pad = 28, wasRunning = e.running;
      e.running = false;
      const sheet = document.createElement('canvas'); sheet.width = cols * width; sheet.height = rows * height + pad;
      const g = sheet.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, sheet.width, sheet.height);
      g.font = '14px system-ui'; g.fillStyle = '#ddd'; g.fillText(title, 10, 19);
      const prevSize = e.renderer.fixedSize; e.renderer.fixedSize = [width, height];
      let t = 0;
      for (let i = 0; i < frames; i++) {
        if (i > 0) { const n = Math.max(1, Math.round(step * 60)); for (let k = 0; k < n; k++) e.frame(step / n); t += step; }
        e.render(); e.render();
        const x = (i % cols) * width, y = pad + Math.floor(i / cols) * height;
        g.drawImage(e.canvas, x, y, width, height);
        if (e.physicsDebug?.on) e.physicsDebug.drawAll(g, x, y, width, height);
        g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(x, y, 90, 22); g.fillStyle = '#fff'; g.fillText('t ' + t.toFixed(2) + ' s', x + 8, y + 16);
      }
      e.renderer.fixedSize = prevSize; e.running = wasRunning;
      return sheet.toDataURL('image/png');
    },
    assets() { return e.assets.info.map((i) => ({ ...i, textureMB: i.asset && !i.asset.released ? textureMemory(i.asset.parts.map((p) => p.material)).MB : null })); },
    assetTextures(asset) {
      const a = typeof asset === 'object' ? asset : typeof asset === 'number' ? (e.world.get(asset, 'model') || e.world.get(asset, 'instances'))?.asset : [...e.assets.info].reverse().find((i) => i.name === asset || String(i.name).includes(asset))?.asset;
      if (!a) return null;
      return textureMemory([...new Set(a.parts.map((p) => p.material))]);
    },
    images() { return (e.renderer?.images?.list || []).map((m) => ({ ...m })); },
    textures() {
      const g = e.renderer.texgen, p = e.textures;
      return { gpu: { jobs: g.gpuJobs, ms: +g.gpuMs.toFixed(1) }, cpu: { jobs: g.list.filter((x) => x.kind === 'cpu').length, cacheHits: p.cacheHits }, pending: p.pending, list: g.list.map((x) => ({ ...x })) };
    },
    async texture(ref, { size = 512, sheet = false } = {}) {
      const g = e.renderer.texgen, d = e.renderer.device, kind = (await g.resolve(ref)).kind, t0 = performance.now();
      const t = await g.build([ref], size, { label: 'inspect ' + ref.recipe });
      const ms = performance.now() - t0;
      const out = { albedo: await readTexture(d, t.albedo, size), normal: await readTexture(d, t.normal, size), orm: await readTexture(d, t.orm, size) };
      const r = { recipe: ref.recipe, module: ref.module || 'engine', kind, size, ms: +ms.toFixed(1), stats: textureStats(out) };
      if (sheet) {
        out.mips = [];
        for (let m = 1; size >> m >= 1 && m < 9; m++) out.mips.push(await readTexture(d, t.albedo, size, { mip: m }));
        const st = r.stats, f = (o) => `${o.min}..${o.max} (mean ${o.mean})`;
        const note = [`albedo luminance ${st.albedo.luminance}`, `roughness ${f(st.orm.rough)}`, `metallic ${f(st.orm.metal)}`, `ao ${f(st.orm.ao)}`,
          `height ${f(st.orm.height)}`, `alpha ${f(st.albedo.alpha)}`, `seam ${st.albedo.seam} (about 1 or less: tiles)`, `repetition ${st.repetition} (0 none, 1 grid)`].join('\n');
        r.sheet = await textureSheet(out, `${ref.recipe} ${JSON.stringify(ref.params || {})} seed ${ref.seed ?? 1}  ${kind.toUpperCase()} ${size}px ${ms.toFixed(0)} ms`, { note });
      }
      for (const x of [t.albedo, t.normal, t.orm]) x.destroy();
      return r;
    },
    async textureDiff(a, b, { size = 512 } = {}) {
      const g = e.renderer.texgen, d = e.renderer.device;
      const read = async (ref) => { const t = await g.build([ref], size, { label: 'diff' }); const o = { albedo: await readTexture(d, t.albedo, size), normal: await readTexture(d, t.normal, size), orm: await readTexture(d, t.orm, size) }; for (const x of [t.albedo, t.normal, t.orm]) x.destroy(); return o; };
      return { size, kinds: [(await g.resolve(a)).kind, (await g.resolve(b)).kind], diff: diffOutputs(await read(a), await read(b)) };
    },
    async models() { return Promise.all([...(e.assets?.models?.values() || [])].map((p) => p.then((m) => m.summary(), (err) => ({ error: String(err.message || err) })))); },
    heightAt(x, z) { return e.heightAt ? e.heightAt(x, z) : null; },
    floorAt(x, z, maxY = Infinity) { return +e.player.groundAt(x, z, maxY).toFixed(4); },

    player() {
      const p = e.player, c = e.camera;
      return { mode: p.mode, position: c.position.map((v) => +v.toFixed(3)), feet: +p.feet.toFixed(3), grounded: p.grounded,
        on: p.grounded ? (p.ground ? p.ground.name || p.ground.type : 'terrain') : null, vel: p.vel.map((v) => +v.toFixed(3)), yaw: +(c.yaw / DEG).toFixed(2), pitch: +(c.pitch / DEG).toFixed(2) };
    },
    placePlayer(x, z, { yaw, pitch = 0, maxY = Infinity } = {}) {
      const p = e.player, c = e.camera;
      p.mode = 'walk'; p.vel = [0, 0, 0]; p.smoothY = 0;
      const floor = p.floorAt(x, z, maxY);
      c.position = [x, floor.y + p.eye, z];
      p.ground = floor.collider;
      if (yaw !== undefined) c.yaw = yaw * DEG;
      c.pitch = pitch * DEG;
      p.grounded = true;
      return api.player();
    },
    simulate({ seconds = 1, keys = [], yaw, pitch, dt = 1 / 60, every = 0 } = {}) {
      const input = e.input, held = [...keys].filter((k) => !input.keys.has(k));
      for (const k of held) input.inject.key(k, true);
      const mouse = input.consumeMouse();
      if (yaw !== undefined) e.camera.yaw = yaw * DEG;
      if (pitch !== undefined) e.camera.pitch = pitch * DEG;
      const trace = [], n = Math.round(seconds / dt);
      let nextSample = 0;
      try {
        for (let i = 0; i <= n; i++) {
          const t = i * dt;
          if (every && t >= nextSample - 1e-9) { const s = api.player(); trace.push({ t: +t.toFixed(2), x: s.position[0], z: s.position[2], feet: s.feet, on: s.on }); nextSample += every; }
          if (i === n) break;
          input.update(dt);
          e.world.update(dt, e.renderer.time);
          e.player.update(dt, input);
          e.audio?.update(dt);
        }
      } finally { for (const k of held) input.inject.key(k, false); input.update(0); void mouse; }
      return { ...api.player(), ...(every ? { trace } : {}) };
    },
    input() { return e.input.summary(); },
    audio() { return e.audio ? e.audio.info() : null; },
    audioUnlock() { return e.audio.unlock(); },
    audioInspect(name, params, step) { return e.audio.inspect(name, params, step); },
    audioAnalyze(name, params, opts) { return e.audio.analyze(name, params, opts); },
    audioMeter(bus) { return e.audio.meter(bus); },
    audioMeasure(opts) { return e.audio.measure(opts); },
    physics() { return e.physics.summary(); },
    navmesh(name) { const list = e.navmeshes.map((n) => n.summary()); return name === undefined ? list : list.find((n) => n.name === name) || null; },
    navDebug(on = true, opts) { return e.navDebug(on, opts); },
    crowds() { return e.crowds.map((c) => ({ navmesh: c.nav.name, ...c.summary() })); },
    navPath(start, end, opts = {}) {
      const n = opts.navmesh ? e.navmeshes.find((x) => x.name === opts.navmesh) : e.navmeshes[0];
      if (!n) return null;
      const r = n.findPath(start, end, opts);
      if (opts.draw !== false) { n.drawn = opts.keep ? [...(n.drawn || []), r] : [r]; }
      return { status: r.status, points: r.points.map((p) => p.map((v) => +v.toFixed(3))), links: r.links.map((l) => ({ index: l.index, kind: l.link.kind })), length: +r.length.toFixed(2), nodes: r.nodes };
    },
    bodies() {
      const r = (a, n = 3) => a.map((v) => +v.toFixed(n));
      return [...e.physics.bodies].map((b, i) => ({ index: i, name: b.name ?? (b.entity != null ? e.world.get(b.entity, 'name') : undefined), entity: b.entity, type: b.type, awake: b.awake,
        position: r(b.p), rotation: r(b.q, 4), velocity: r(b.v), angularVelocity: r(b.w), mass: +b.mass.toFixed(3), colliders: b.colliders.map((c) => c.type) }));
    },
    raycast(origin, dir, maxDist = 1000) {
      const h = e.physics.raycast(origin, dir, maxDist);
      return h ? { name: h.name ?? null, type: h.collider.type, point: h.point.map((v) => +v.toFixed(4)), normal: h.normal.map((v) => +v.toFixed(4)), distance: +h.distance.toFixed(4), entity: h.entity, body: !!h.body, terrain: !!h.collider.terrain } : null;
    },
    physicsDebug(on = true) { return e.physicsDebug.set(on); },
    colliders() { return e.colliders.map((c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(3) : v]))); },
  };
  import('./video.js').then((m) => m.installLiveRecorder(e)).catch(() => {});
  return api;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function physicsStats(p) { const s = p.stats; return { bodies: p.bodies.size, awake: s.awake || 0, contacts: s.contacts || 0, points: s.points || 0, stepMs: +(s.ms || 0).toFixed(3), broadMs: +(s.broadMs || 0).toFixed(3), narrowMs: +(s.narrowMs || 0).toFixed(3), solveMs: +(s.solveMs || 0).toFixed(3), islandsMs: +(s.islandsMs || 0).toFixed(3), colliders: p.colliders.size }; }
function visibleCounts(r) {
  const v = r?.visible; if (!v) return null;
  return { main: v.main?.length || 0, reflection: v.reflection?.length || 0, shadows: (v.shadows || []).reduce((n, l) => n + (l?.length || 0), 0) };
}
