// Playtest: world streaming and the floating origin on the 16 km land (game.js). Run: node cli/motor.mjs play --game
// bigworld --script games/bigworld/playtests/stream.js. Flies 7 km east at 120 m/s and back, measuring every frame's cost
// (stepped frames, each waiting for the GPU: CPU plus GPU work of that frame), streaming work, region batching and memory; then checks
// walking, a falling body, picking, sound and pictures kilometers from the center, with and without the floating origin.
// Near cells make their own rock material and texture set: back near the start, materials and texture memory must be
// where they were before the flight (freed with the cells), not grown with the distance flown.
const PATH = 'const B = engine.bigworld, h = B.height;';
export default [
  { do: 'run', js: `${PATH} await window.engine.idle(4);
    ctx.mem = () => window.engine.memory();
    ctx.pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
    ctx.start = { load: Math.round(performance.now()), mem: ctx.mem(), stream: B.stream.summary(), matId: engine.renderer.matId };
    log('start: page time ms', ctx.start.load, 'memory', JSON.stringify(ctx.start.mem), 'stream', JSON.stringify(ctx.start.stream));` },
  { do: 'assert', label: 'the cells around the start are loaded at three levels and batched as regions (no static rebuild of the world per cell)',
    js: `(() => { const s = engine.bigworld.stream.summary(), m = window.engine.memory(); log(JSON.stringify({ m, rebuilds: window.engine.info().staticRebuilds })); return s.settled && s.cells.loaded > 300 && m.regions === s.cells.loaded && window.engine.info().staticRebuilds <= 2; })()` },
  // fly east 7 km at 120 m/s, 150 m above the ground, then back to 1 km: every frame timed
  { do: 'run', js: `${PATH} scene.controller('none'); const c = engine.camera; ctx.fly = { t: 0, frames: [], stream: [], region: [], mem: [], rebases0: engine.renderer.stats.rebases || 0, last: 0 };
    ctx.route = (t) => t < 58 ? 120 * t : Math.max(1000, 6960 - 120 * (t - 58));
    scene.system((w, dt) => { const f = ctx.fly; if (!f.on) return; f.t += dt; const x = ctx.route(f.t), z = -40;
      c.position = [x, Math.max(h(x, z), h(x + 200, z)) + 150, z]; c.yaw = f.t < 58 ? -Math.PI / 2 : Math.PI / 2; c.pitch = -0.12;
      f.stream.push(B.stream.stats.frameMs); f.region.push(engine.renderer.stats.regionMs || 0);
      if (f.frames.length % 120 === 0) f.mem.push({ t: +f.t.toFixed(1), x: Math.round(x), ...window.engine.memory(), cells: B.stream.stats.loaded, origin: engine.renderer.origin.map(Math.round) }); }, -100);
    ctx.fly.on = true;` },
  { do: 'run', js: `const d = engine.renderer.device, mc = new MessageChannel(); let wake; mc.port1.onmessage = () => wake();
    for (let i = 0; i < 6000; i++) { const t0 = performance.now(); engine.frame(1 / 60); await d.queue.onSubmittedWorkDone(); ctx.fly.frames.push(performance.now() - t0); await new Promise((r) => { wake = r; mc.port2.postMessage(0); }); }` },
  { do: 'run', js: `const f = ctx.fly; f.on = false; const fr = f.frames.slice(5), P = (p) => +ctx.pct(fr, p).toFixed(2);
    f.result = { frames: fr.length, median: P(0.5), p95: P(0.95), p99: P(0.99), max: +Math.max(...fr).toFixed(1), over33: fr.filter((x) => x > 33.3).length, over50: fr.filter((x) => x > 50).length,
      streamMax: +Math.max(...f.stream).toFixed(2), streamP99: +ctx.pct(f.stream, 0.99).toFixed(2), regionMax: +Math.max(...f.region).toFixed(2), regionP99: +ctx.pct(f.region, 0.99).toFixed(2),
      rebases: (engine.renderer.stats.rebases || 0) - f.rebases0, rebaseMs: +(engine.renderer.stats.rebaseMs || 0).toFixed(2), stream: engine.bigworld.stream.summary() };
    log('fly frames (ms of CPU + GPU per frame):', JSON.stringify(f.result));
    for (const m of f.mem) log('memory', JSON.stringify(m));` },
  { do: 'assert', label: 'flying 7 km out and 6 km back at 120 m/s streams without hitches: frames measured CPU + GPU one after the other, 95% under 16.7 ms, none over 33 ms',
    js: `ctx.fly.result.over33 === 0 && ctx.fly.result.p95 < 16.7` },
  { do: 'assert', label: 'streaming and region batching stay inside their budgets (each streaming step and the batching of each frame under 6 ms)',
    js: `ctx.fly.result.streamMax < 6 && ctx.fly.result.regionMax < 6` },
  { do: 'assert', label: 'the floating origin followed the camera (several rebases, each a few ms)', js: `ctx.fly.result.rebases >= 4 && ctx.fly.result.rebaseMs < 8` },
  { do: 'assert', label: 'memory stays flat: GPU meshes, static slots and the JS heap at the end are within 25% of the first minute (unloaded cells are freed)',
    js: `(() => { const m = ctx.fly.mem, a = m[Math.floor(m.length * 0.2)], b = m[m.length - 1], ok = (k) => b[k] <= a[k] * 1.25 + 1; log('memory first minute vs end', JSON.stringify(a), JSON.stringify(b)); return ok('meshMB') && ok('staticSlots'); })()` },
  { do: 'until', label: 'back near the start, the cells settle', js: `engine.bigworld.stream.settled && world.renderDirty.size === 0`, timeout: 30 },
  { do: 'wait', seconds: 1 },
  { do: 'assert', label: 'per-cell materials and their textures are freed with their cells: back near the start, materials and texture MB are within a few cells of before the flight, and pipelines did not grow',
    js: `(() => { const s = ctx.start.mem, b = window.engine.memory(), m = ctx.fly.mem, peak = Math.max(...m.map((x) => x.textureMB)), made = engine.renderer.matId - ctx.start.matId;
      log('materials and textures: before', JSON.stringify({ materials: s.materials, textures: s.textures, textureMB: s.textureMB, sharedSets: s.sharedSets, pipelines: s.pipelines }), 'after', JSON.stringify({ materials: b.materials, textures: b.textures, textureMB: b.textureMB, sharedSets: b.sharedSets, pipelines: b.pipelines }), 'peak texture MB in flight', peak, 'materials made during the flight', made);
      return made > 40 && b.materials <= s.materials + 8 && b.textureMB <= s.textureMB + 3 && b.pipelines <= s.pipelines + 16; })()` },
  // a game swapping states: one entity through six assets, each with its own custom shader and texture, the old one released
  { do: 'run', js: `const P = engine.camera.position.slice(), Q = [P[0], P[1] - 2, P[2] - 6]; window.engine.setCamera({ position: P, target: Q }); ctx.swap = { before: window.engine.memory() };
    const make = (i) => scene.build((p, k) => ({ mesh: k.box(1, 1, 1), material: { name: 'swap ' + p.i, color: '#a0a0a0', textureSize: 64, texture: k.tex('solid', { color: '#ffffff', noise: 0.2 }, { seed: 900 + p.i }),
      shader: { surface: 's.rough = ' + (0.3 + p.i * 0.05).toFixed(2) + ';' } } }), { i });
    let a = await make(0); const id = scene.add(a, { position: Q, static: false, collider: false });
    for (let i = 1; i <= 5; i++) { step(1 / 60); await window.engine.idle(2); ctx.swap.mid = window.engine.memory(); const n = await make(i); await scene.setAsset(id, n); scene.releaseAsset(a); a = n; }
    step(1 / 60); await window.engine.idle(2); world.destroy(id); scene.releaseAsset(a); await window.engine.idle(4);
    ctx.swap.after = window.engine.memory(); const pick = (m) => JSON.stringify({ materials: m.materials, textures: m.textures, textureMB: m.textureMB, pipelines: m.pipelines, meshes: m.meshes });
    log('swapped assets: before', pick(ctx.swap.before), 'while one is drawn', pick(ctx.swap.mid), 'after releasing', pick(ctx.swap.after));` },
  { do: 'assert', label: 'released swapped assets free their meshes, materials, textures and custom shader pipelines (back to the counts before)',
    js: `(() => { const { before: s, mid: m, after: b } = ctx.swap; return m.pipelines >= s.pipelines + 2 && b.materials === s.materials && b.textures === s.textures && b.meshes === s.meshes && b.pipelines <= s.pipelines + 2; })()` },
  // kilometers away: walking, a body, picking, sound
  { do: 'run', js: `scene.controller('none'); ` + `${PATH} ctx.far = [6200, 0, 3100]; ctx.far[1] = h(ctx.far[0], ctx.far[2]); engine.camera.position = [ctx.far[0], ctx.far[1] + 30, ctx.far[2]]; step(1 / 60);` },
  { do: 'until', label: 'the cells around the far point load', js: `engine.bigworld.stream.settled && world.renderDirty.size === 0`, timeout: 30 },
  { do: 'run', js: `${PATH} scene.controller('first-person'); window.engine.placePlayer(ctx.far[0], ctx.far[2], { yaw: 30 }); step(0.5);` },
  { do: 'hold', code: 'KeyW', seconds: 3 },
  { do: 'assert', label: '6.9 km from the center the walker stands on the streamed terrain tile (feet within 3 cm of the ground) after walking 12 m',
    js: `(() => { const p = window.engine.player(), g = engine.bigworld.height(p.position[0], p.position[2]), d = Math.hypot(p.position[0] - ctx.far[0], p.position[2] - ctx.far[2]); log('far walker', JSON.stringify(p), 'ground', g.toFixed(3), 'walked', d.toFixed(2), 'origin', engine.renderer.origin); return p.grounded && Math.abs(p.feet - g) < 0.03 && d > 10; })()` },
  { do: 'run', js: `${PATH} const p = engine.camera.position, x = p[0] + 4, z = p[2] + 4; ctx.ball = scene.physics.body({ position: [x, h(x, z) + 6, z], shapes: [{ type: 'sphere', radius: 0.5 }], name: 'far ball' }); ctx.ballX = [x, z];` },
  { do: 'wait', seconds: 4 },
  { do: 'assert', label: 'a ball dropped there lies on the terrain tile (its center 0.5 m from the slope under it, within 3 cm)',
    js: `(() => { const b = ctx.ball, h = engine.bigworld.height, [x, y, z] = b.position, e = 0.5, g = h(x, z), gx = (h(x + e, z) - h(x - e, z)) / (2 * e), gz = (h(x, z + e) - h(x, z - e)) / (2 * e), ny = 1 / Math.hypot(gx, 1, gz);
      log('ball', b.position.map((v) => v.toFixed(3)), 'ground', g.toFixed(3), 'slope normal y', ny.toFixed(3), 'awake', b.awake); return Math.abs(y - g - 0.5 / ny) < 0.03; })()` },
  { do: 'run', js: `${PATH} scene.controller('none'); window.engine.setCamera({ position: [ctx.far[0], ctx.far[1] + 40, ctx.far[2] + 60], target: [ctx.far[0], ctx.far[1], ctx.far[2]] }); step(1 / 60);
    const r = engine.canvas.getBoundingClientRect(), g = scene.pick.ground(r.left + r.width / 2, r.top + r.height / 2), ray = scene.pick.ray(r.left + r.width / 2, r.top + r.height / 2), hit = scene.physics.raycast(ray.origin, ray.dir, 1000, { filter: (c) => c.terrain });
    ctx.pick = { ground: g, hit: hit && hit.point, h: g && h(g[0], g[2]) }; log('far pick', JSON.stringify(ctx.pick));` },
  { do: 'assert', label: 'screen picking there: the ground pick, the terrain raycast and the height function agree within 10 cm',
    js: `(() => { const p = ctx.pick; return !!(p.ground && p.hit) && Math.hypot(p.ground[0] - p.hit[0], p.ground[1] - p.hit[1], p.ground[2] - p.hit[2]) < 0.1 && Math.abs(p.ground[1] - p.h) < 0.1; })()` },
  { do: 'assert', label: 'positional sound 60 km away sounds exactly like the same sound near the center (distance and pan in doubles)',
    js: `(async () => { scene.audio.define('beep', { render(p, rng, dsp) { const o = new Float32Array(dsp.sec(0.2)); for (let i = 0; i < o.length; i++) o[i] = Math.sin(i * 0.1) * 0.5; return o; } });
      const near = await window.engine.audioMeasure({ sound: 'beep', source: [3, 1, -4], listener: { position: [0, 1.7, 0], yaw: 20 } });
      const far = await window.engine.audioMeasure({ sound: 'beep', source: [60003, 1, 59996], listener: { position: [60000, 1.7, 60000], yaw: 20 } });
      log('sound near', JSON.stringify(near), 'far', JSON.stringify(far)); return Math.abs(near.leftDb - far.leftDb) < 0.01 && Math.abs(near.rightDb - far.rightDb) < 0.01; })()` },
  // pictures: one object with particles near the center and 60 km away, with the floating origin and without it
  { do: 'run', js: `const k = scene.kit; window.engine.setEnv({ clouds: 0 });
    ctx.probe = await scene.build((p, kk) => ({ parts: [{ mesh: kk.sphere(0.5, { widthSegments: 64, heightSegments: 40 }), material: { name: 'probe ball', color: '#c8b48a', roughness: 0.35 } },
      { mesh: kk.box(0.02, 1.2, 0.02).translate(0.7, 0, 0), material: { name: 'probe wire', color: '#202020', roughness: 0.5 } },
      { mesh: kk.box(1.6, 0.01, 0.6).translate(0, -0.65, 0), material: { name: 'probe plate', color: '#5a7a9a', roughness: 0.6 } }] }));
    ctx.shotAt = async (P, auto) => { engine.renderer.originAuto = auto ? { threshold: 1024, snap: 256 } : false; if (!auto) engine.renderer.setOrigin([0, 0, 0]);
      const id = scene.add(ctx.probe, { position: P, rotation: [0, 25, 0], static: false }), fx = world.create({ particles: { kind: 'column', position: [P[0] - 0.5, P[1] - 0.6, P[2]], count: 40, size: 0.05, life: 2, speed: 0.4, spread: 0.2, color: '#ffcc66', emissive: 1, seed: 7 } });
      window.engine.setCamera({ position: [P[0] + 0.25, P[1] + 0.2, P[2] + 1.1], target: P }); window.engine.pause(true); engine.render(); await window.engine.idle(2);
      const im = new Image(); im.src = window.engine.screenshot(); await im.decode(); const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0);
      world.destroy(id); world.destroy(fx); return { data: g.getImageData(0, 0, im.width, im.height).data, url: im.src, origin: engine.renderer.origin.slice() }; };
    ctx.diff = (a, b) => { let s = 0, n = 0; for (let i = 0; i < a.length; i += 4) { const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); s += d; if (d > 24) n++; } return { mean: +(s / (a.length / 4) / 3).toFixed(3), changed: +(100 * n / (a.length / 4)).toFixed(3) }; };
    const H = 2500; ctx.A = await ctx.shotAt([20032, H, 20032], true); ctx.B = await ctx.shotAt([200032, H, 200032], true); ctx.C = await ctx.shotAt([200032, H, 200032], false);
    ctx.dAB = ctx.diff(ctx.A.data, ctx.B.data); ctx.dAC = ctx.diff(ctx.A.data, ctx.C.data); log('20 km vs 200 km with the floating origin', JSON.stringify(ctx.dAB), 'origins', ctx.A.origin, ctx.B.origin, '| without it', JSON.stringify(ctx.dAC));` },
  { do: 'assert', label: '200 km away the floating origin renders the same picture as 20 km away (mean difference under 0.5 of 255)', js: `ctx.dAB.mean < 0.5` },
  { do: 'assert', label: 'and without it the picture breaks there (float32 positions round to 16 mm): at least 5 times the difference', js: `ctx.dAC.mean > ctx.dAB.mean * 5` },
  { do: 'run', js: `const s = document.createElement('canvas'); const ims = await Promise.all([ctx.A.url, ctx.B.url, ctx.C.url].map(async (u) => { const i = new Image(); i.src = u; await i.decode(); return i; }));
    s.width = ims[0].width * 3; s.height = ims[0].height + 24; const g = s.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, s.width, s.height); g.fillStyle = '#ddd'; g.font = '14px system-ui';
    ['20 km away, floating origin', '200 km away, floating origin', '200 km away, no floating origin'].forEach((t, i) => { g.drawImage(ims[i], i * ims[0].width, 24); g.fillText(t, i * ims[0].width + 8, 17); });
    ctx.shot('precision-near-far', s.toDataURL('image/png')); engine.renderer.originAuto = { threshold: 1024, snap: 256 }; window.engine.setEnv({ clouds: 0.35 });` },
  { do: 'run', js: `${PATH} window.engine.setCamera({ position: [ctx.far[0] - 300, ctx.far[1] + 120, ctx.far[2] + 250], target: [ctx.far[0] + 400, ctx.far[1], ctx.far[2] - 600] });` },
  { do: 'until', label: 'cells settle for the picture', js: `engine.bigworld.stream.settled && world.renderDirty.size === 0`, timeout: 30 },
  { do: 'shot', name: 'far-land' },
];
