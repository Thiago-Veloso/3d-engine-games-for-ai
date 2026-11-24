// Playtest: GPU grass, decals, foliage shading and impostors (vegetation-test.js). Run: node cli/motor.mjs play --game
// sandbox --script games/sandbox/playtests/vegetation.js. Pixels are compared with a feature on and off (renderer.skip) at
// cameras aimed at what is checked.
const VEG = '/games/sandbox/vegetation-test.js';
const view = (name, extra = '') => `const m = await import('${VEG}'); window.engine.setCamera(${extra ? `{ ...m.${name}, ${extra} }` : `m.${name}`}); step(0.2); await window.engine.idle(2);`;
export default [
  { do: 'run', js: `await window.engine.idle(4);
    ctx.r = engine.renderer;
    // pixels of the current picture: an n x n grid around (u, v) (fractions of the screen), as [r, g, b] 0..255
    ctx.grid = async (n = 5, span = 0.1, u0 = 0.5, v0 = 0.5) => { const im = new Image(); im.src = window.engine.screenshot(); await im.decode();
      const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0); const out = [];
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const u = u0 + (i / (n - 1) - 0.5) * span, v = v0 + (j / (n - 1) - 0.5) * span;
        out.push([...g.getImageData(Math.floor(u * im.width), Math.floor(v * im.height), 1, 1).data].slice(0, 3)); } return out; };
    ctx.diff = (a, b) => a.reduce((s, p, i) => s + Math.abs(p[0] - b[i][0]) + Math.abs(p[1] - b[i][1]) + Math.abs(p[2] - b[i][2]), 0) / (a.length * 3);
    // blades generated this frame, read straight from the draw arguments (the engine's own counts are read back now and then)
    ctx.counts = async () => { const d = ctx.r.device, g = ctx.r.grassFields[0].gpu, b = d.createBuffer({ size: 32, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const enc = d.createCommandEncoder(); enc.copyBufferToBuffer(g.args, 0, b, 0, 32); d.queue.submit([enc.finish()]); await b.mapAsync(GPUMapMode.READ);
      const a = new Uint32Array(b.getMappedRange().slice(0)); b.destroy(); return { near: a[1], far: a[5] }; };
    ctx.without = async (feature, ...args) => { ctx.r.skip.add(feature); step(0.1); const g = await ctx.grid(...args); ctx.r.skip.delete(feature); step(0.1); return g; };` },
  // grass
  { do: 'run', js: view('MEADOW_VIEW') },
  { do: 'wait', seconds: 0.3 },
  { do: 'assert', label: 'grass: the meadow generates blades near and far', js: `(g => g.near > 2000 && g.far > 1000 ? true : g)(await ctx.counts())` },
  { do: 'assert', label: 'grass: blades are visible (the lower half of the view changes without them)', js: `(async () => { const on = await ctx.grid(6, 0.5, 0.75, 0.75), off = await ctx.without('grass', 6, 0.5, 0.75, 0.75); const d = ctx.diff(on, off); return d > 6 ? true : d; })()` },
  { do: 'assert', label: 'grass: the player and the rolling ball bend it (two benders, the ball where it is)', js: `(b => b.length === 2 && Math.abs(b[1][0] - world.get([...world.query('transform')].find(([id]) => world.get(id, 'name') === 'meadow ball')[0], 'transform').position[0]) < 0.01 ? true : b)(ctx.r.grassFields[0].benders())` },
  { do: 'run', js: `window.engine.setCamera({ position: [0, 3, 6], target: [0, 1, -10] });` },
  { do: 'wait', seconds: 0.3 },
  { do: 'assert', label: 'grass: nothing is generated far from the meadow (no ground to grow on)', js: `(g => g.near + g.far < 50 ? true : g)(await ctx.counts())` },
  // decals
  { do: 'run', js: `const m = await import('${VEG}'); const C = m.MEADOW; const x = 3, z = C[2] + 7 * Math.sin(x / 11) + 0.1;
    window.engine.setCamera({ position: [C[0] + x + 0.01, 3.2, z + 0.6], target: [C[0] + x, 0.9, z] }); step(0.3); await window.engine.idle(2);` },
  { do: 'assert', label: 'decals: the puddle changes the ground under it', js: `(async () => { const on = await ctx.grid(3, 0.06), off = await ctx.without('decals', 3, 0.06); const d = ctx.diff(on, off); return d > 10 ? true : d; })()` },
  { do: 'assert', label: 'decals: sixteen placed, uploaded and sorted, seven texture layers', js: `(d => d.decals === 16 && d.uploaded === 16 && d.layers === 7 && d.active ? true : d)(window.engine.rendering().decals)` },
  { do: 'run', js: `window.engine.setCamera({ position: [122.3, 1.6, -11.6], target: [122.3, 1.0, -8.2] }); step(0.3); await window.engine.idle(2);` },
  { do: 'assert', label: 'decals: the stain lies on the wall mesh', js: `(async () => { const on = await ctx.grid(3, 0.08), off = await ctx.without('decals', 3, 0.08); const d = ctx.diff(on, off); return d > 4 ? true : d; })()` },
  { do: 'shot', name: 'wall-stain' },
  // foliage shading: the backlit crown glows green-yellow, never white
  { do: 'run', js: `const m = await import('${VEG}'); const t = [...world.query('transform')].find(([id]) => world.get(id, 'name') === 'meadow tree')[1].position;
    window.engine.setCamera({ position: m.BACKLIT_VIEW.position, target: [t[0], t[1] + 5.2, t[2]] }); step(0.3); await window.engine.idle(2); ctx.crown = await ctx.grid(5, 0.08);` },
  // leaf pixels (green clearly above blue; the rest is bright sky between the leaves) glow but never go white
  { do: 'assert', label: 'foliage: backlit leaves glow green-yellow, never white', js: `(l => l.length >= 8 && l.every((p) => Math.max(...p) < 235 && p[1] > p[2] + 8) ? true : ctx.crown)(ctx.crown.filter((p) => p[1] > p[2] + 8))` },
  { do: 'shot', name: 'backlit-crown' },
  // impostors
  { do: 'until', js: `window.engine.rendering().impostors?.assets === 1`, timeout: 30 },
  { do: 'run', js: view('IMPOSTOR_VIEW') + ` ctx.r.skip.add('grass'); step(0.3); ctx.impOn = await ctx.grid(9, 0.6, 0.5, 0.45); ctx.leafCopies = () => ctx.r.visible.main.filter((it) => it.material.spec.name === 'meadow leaves').reduce((n, it) => n + it.count, 0); ctx.triOn = ctx.leafCopies();
    ctx.tree = [...world.query('instances')].find(([id]) => world.get(id, 'name') === 'impostor row')[1].asset; ctx.imp = ctx.tree.impostor;
    ctx.tree.impostor = null; ctx.r.rebuildPending = true; step(0.3); await window.engine.idle(2); ctx.impOff = await ctx.grid(9, 0.6, 0.5, 0.45); ctx.triOff = ctx.leafCopies();
    ctx.tree.impostor = ctx.imp; ctx.r.rebuildPending = true; ctx.r.skip.delete('grass'); step(0.3);` },
  { do: 'assert', label: 'impostors: far trees look like the real ones (mean difference under 6 of 255)', js: `(d => d < 6 ? true : d)(ctx.diff(ctx.impOn, ctx.impOff))` },
  { do: 'assert', label: 'impostors: the main view draws the leaf meshes of the near copies only', js: `ctx.triOn <= 10 && ctx.triOff >= 20 ? true : [ctx.triOn, ctx.triOff]` },
  { do: 'shot', name: 'impostor-row' },
];
