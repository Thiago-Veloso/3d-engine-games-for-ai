// Playtest: GPU texture recipes and layered materials (material-test.js). Run: node cli/motor.mjs play --game sandbox
// --script games/sandbox/playtests/materials.js. Pixels are read from debug views (layers: each layer's weight as a color,
// red for the first layer; roughness and albedo as gray) at cameras aimed straight at what is checked.
const GPU = '/games/sandbox/textures/surfaces.js', CPU = '/games/sandbox/textures/surfaces-cpu.js';
const at = (position, target, view) => `window.engine.setCamera({ position: ${JSON.stringify(position)}, target: ${JSON.stringify(target)} }); window.engine.debugView('${view}'); await window.engine.idle(2);`;
export default [
  { do: 'run', js: `await window.engine.idle(4);
    // pixels of the current picture: the n x n grid around the center (fractions of the screen), as [r, g, b] 0..255
    ctx.grid = async (n = 1, span = 0.04) => { const im = new Image(); im.src = window.engine.screenshot(); await im.decode();
      const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0); const out = [];
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const u = 0.5 + (n > 1 ? (i / (n - 1) - 0.5) * span : 0), v = 0.5 + (n > 1 ? (j / (n - 1) - 0.5) * span : 0);
        out.push([...g.getImageData(Math.floor(u * im.width), Math.floor(v * im.height), 1, 1).data].slice(0, 3)); } return out; };
    ctx.red = (p) => p[0] > 140 && p[0] > p[1] * 1.8 && p[0] > p[2] * 1.8;
    ctx.gray = (p) => Math.max(...p) - Math.min(...p) < 12;` },
  // GPU recipes and the JS fallback
  { do: 'assert', label: 'GPU recipes made the sandbox textures (more than 15 layers on the GPU, none failed)', js: `(t => t.gpu.jobs > 15 && t.list.some((x) => x.recipe === 'cobbles' && x.kind === 'gpu') ? true : t.gpu)(window.engine.textures())` },
  ...['rock', 'planks', 'leaves', 'bark', 'metal'].map((r) => ({ do: 'assert', label: `GPU ${r} gives the same bytes as its JS original (one 8-bit step at most)`,
    js: `(d => Object.values(d.diff).every((o) => o.max <= 1) ? true : d)(await window.engine.textureDiff({ recipe: '${r}', module: '${GPU}' }, { recipe: '${r}', module: '${CPU}' }, { size: 256 }))` })),
  { do: 'assert', label: 'the JS originals were made in the worker pool (the fallback path)', js: `window.engine.textures().list.filter((x) => x.kind === 'cpu' && /surfaces-cpu/.test(x.module)).length >= 5` },
  { do: 'assert', label: 'same seed, same texture; another seed, another texture', js: `(async () => { const a = await window.engine.texture({ recipe: 'rock', module: '${GPU}', seed: 3 }, { size: 256 }), b = await window.engine.texture({ recipe: 'rock', module: '${GPU}', seed: 3 }, { size: 256 }), c = await window.engine.texture({ recipe: 'rock', module: '${GPU}', seed: 4 }, { size: 256 });
    return JSON.stringify(a.stats) === JSON.stringify(b.stats) && JSON.stringify(a.stats) !== JSON.stringify(c.stats) ? true : [a.stats.albedo, c.stats.albedo]; })()` },
  { do: 'assert', label: 'texture stats: rock tiles (seam under 1.5) and has no grid-like repetition (under 0.5)', js: `(s => s.albedo.seam < 1.5 && s.normal.seam < 1.5 && s.repetition < 0.5 ? true : s)((await window.engine.texture({ recipe: 'rock', module: '${GPU}' }, { size: 512 })).stats)` },
  // layered materials
  { do: 'run', js: at([-23.8, 4.2, 30.42], [-23.8, 0, 30.4], 'layers') + ' ctx.snowTop = (await ctx.grid(3, 0.02));' },
  { do: 'assert', label: 'snowy boulder: its top is covered by the snow layer (layers view red)', js: `ctx.snowTop.every(ctx.red) || ctx.snowTop` },
  { do: 'run', js: at([-23.8, 0.55, 33.4], [-23.8, 0.55, 30.4], 'layers') + ' ctx.snowSide = (await ctx.grid(1))[0];' },
  { do: 'assert', label: 'snowy boulder: its side (facing sideways) shows no snow (gray)', js: `ctx.gray(ctx.snowSide) || ctx.snowSide` },
  { do: 'run', js: `const ent = [...world.query('model')].find(([id]) => world.get(id, 'name') === 'snowy boulder'); ctx.sm = ent[1].asset.parts[0].material;
    ctx.sm.spec.layers[0].amount = 0; engine.renderer.writeMaterial(ctx.sm);` + at([-23.8, 4.2, 30.42], [-23.8, 0, 30.4], 'layers') + ' ctx.snowOff = (await ctx.grid(1))[0]; ctx.sm.spec.layers[0].amount = 1; engine.renderer.writeMaterial(ctx.sm);' },
  { do: 'assert', label: 'runtime: the layer amount set to 0 (writeMaterial, no recompile) removes the snow', js: `ctx.gray(ctx.snowOff) || ctx.snowOff` },
  { do: 'run', js: at([-23.8, 4.2, 30.42], [-23.8, 0, 30.4], 'albedo') + ' ctx.snowAlb = (await ctx.grid(1))[0];' + at([-23.8, 0.55, 33.4], [-23.8, 0.55, 30.4], 'albedo') + ' ctx.rockAlb = (await ctx.grid(1))[0];' },
  { do: 'assert', label: 'albedo view: snow on top is bright (over 200), the rock side darker (under 160)', js: `ctx.snowAlb[0] > 200 && ctx.rockAlb[0] < 160 || [ctx.snowAlb, ctx.rockAlb]` },
  { do: 'run', js: at([-32.2, 4.2, 30.62], [-32.2, 0, 30.6], 'layers') + ' ctx.mossTop = await ctx.grid(5, 0.1);' + at([-32.2, 0.35, 33.4], [-32.2, 0.35, 30.6], 'layers') + ' ctx.mossLow = (await ctx.grid(1))[0];' },
  // the mask's noise (range 0.3..0.5) leaves bare patches on the painted top, so the check counts moss over a 5 x 5 grid across it
  { do: 'assert', label: 'mossy boulder: moss where the vertex color paints it (top, in patches), none on the unpainted bottom', js: `ctx.mossTop.filter(ctx.red).length >= 5 && ctx.gray(ctx.mossLow) ? true : [ctx.mossTop.filter(ctx.red).length, ctx.mossLow]` },
  { do: 'run', js: at([-30.6, 3.0, 32.22], [-30.6, 0, 32.2], 'roughness') + ' ctx.pud = await ctx.grid(5, 0.08);' },
  { do: 'assert', label: 'puddles: the hollow of the ground holds a smooth layer (roughness under 0.1 somewhere)', js: `Math.min(...ctx.pud.map((p) => p[0])) < 26 || ctx.pud.map((p) => p[0])` },
  { do: 'run', js: at([-30.6, 3.0, 32.22], [-30.6, 0, 32.2], 'layers') + ' ctx.pudL = await ctx.grid(5, 0.08);' },
  { do: 'assert', label: 'ground patch: the hollow holds the puddle layer (cyan in the layers view)', js: `ctx.pudL.some((p) => p[2] > 150 && p[1] > 150 && p[0] < 120) || ctx.pudL` },
  { do: 'run', js: `window.engine.debugView(''); window.engine.setCamera({ position: [-27, 3.4, 40.2], target: [-28, 0.5, 29.5] }); await window.engine.idle(2);` },
  { do: 'shot', name: 'materials-showcase' },
  { do: 'run', js: `window.engine.setCamera({ position: [-28, 1.25, 41.4], target: [-28, 0.35, 37.8] }); await window.engine.idle(2);` },
  { do: 'shot', name: 'materials-swatches' },
  { do: 'assert', label: 'no engine errors', js: `window.engine.info().errors.length === 0 || window.engine.info().errors` },
];
