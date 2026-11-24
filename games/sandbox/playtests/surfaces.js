// Playtest: realistic surfaces (surface-test.js): terrain layers per pixel, anti-tiling, detail maps, parallax occlusion
// and baking. Run: node cli/motor.mjs play --game sandbox --script games/sandbox/playtests/surfaces.js. Pixels are read
// from debug views (albedo, normals, layers) or the lit picture at cameras aimed straight at what is checked.
const cam = (position, target, view = '') => `window.engine.setCamera({ position: ${JSON.stringify(position)}, target: ${JSON.stringify(target)} }); window.engine.debugView('${view}'); await window.engine.idle(2);`;
export default [
  { do: 'run', js: `await window.engine.idle(6);
    // luminance (0..255) of an n x n grid over the central fraction \`span\` of the picture
    ctx.lum = async (n, span) => { const im = new Image(); im.src = window.engine.screenshot(); await im.decode();
      const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, im.width, im.height).data, out = [];
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = Math.floor((0.5 + (i / (n - 1) - 0.5) * span) * im.width), y = Math.floor((0.5 + (j / (n - 1) - 0.5) * span) * im.height), k = (y * im.width + x) * 4;
        out.push(0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]); } return out; };
    // the strongest repetition: the highest normalized autocorrelation of the grid over shifts of at least \`min\` samples
    ctx.repeat = (v, n, min) => { const m = v.reduce((a, b) => a + b) / v.length, z = v.map((x) => x - m), var0 = z.reduce((a, b) => a + b * b, 0) / v.length; let best = 0;
      for (let dy = 0; dy < n / 2; dy++) for (let dx = -n / 2 + 1; dx < n / 2; dx++) { if (Math.hypot(dx, dy) < min) continue; let s = 0, c = 0;
        for (let j = 0; j + dy < n; j++) for (let i = Math.max(0, -dx); i < n && i + dx < n; i++) { s += z[j * n + i] * z[(j + dy) * n + i + dx]; c++; }
        best = Math.max(best, s / c / var0); } return +best.toFixed(3); };
    // high-frequency energy: the mean difference between neighbouring samples
    ctx.energy = (v, n) => { let s = 0, c = 0; for (let j = 0; j < n; j++) for (let i = 0; i + 1 < n; i++) { s += Math.abs(v[j * n + i] - v[j * n + i + 1]); c++; } return +(s / c).toFixed(2); };
    ctx.diff = (a, b) => +(a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0) / a.length).toFixed(2);` },
  // terrain: one layered material, eight layers blended per pixel
  { do: 'run', js: cam([63, 7.5, 50], [73, 1.2, 30], 'layers') + `
    const im = new Image(); im.src = window.engine.screenshot(); await im.decode(); const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, im.width, im.height).data, hues = new Set();
    for (let y = Math.floor(im.height * 0.35); y < im.height; y += 6) for (let x = 0; x < im.width; x += 6) { const k = (y * im.width + x) * 4, r = d[k], gg = d[k + 1], b = d[k + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
      if (mx - mn < 60) continue; let h = mx === r ? (gg - b) / (mx - mn) : mx === gg ? 2 + (b - r) / (mx - mn) : 4 + (r - gg) / (mx - mn); hues.add(Math.floor(((h * 60 + 360) % 360) / 30)); }
    ctx.hues = hues.size;` },
  { do: 'assert', label: 'terrain: at least five layers show in the layers view (distinct hues)', js: `ctx.hues >= 5 || ctx.hues` },
  { do: 'run', js: `window.engine.debugView(''); await window.engine.idle(2);` },
  { do: 'shot', name: 'surfaces-terrain' },
  // anti-tiling: the same cobbles seen from above, plain and hex-tiled
  { do: 'run', js: cam([61.5, 5.5, 0.4], [61.5, 0, 0], 'albedo') + ` ctx.plain = await ctx.lum(72, 0.7);` + cam([72.5, 5.5, 0.4], [72.5, 0, 0], 'albedo') + ` ctx.hex = await ctx.lum(72, 0.7);
    ctx.rPlain = ctx.repeat(ctx.plain, 72, 6); ctx.rHex = ctx.repeat(ctx.hex, 72, 6);` },
  { do: 'assert', label: 'anti-tiling: the plain floor repeats (autocorrelation peak over 0.45), the hex-tiled one much less (0.2 lower or more)', js: `ctx.rPlain > 0.45 && ctx.rPlain - ctx.rHex > 0.2 || [ctx.rPlain, ctx.rHex]` },
  { do: 'run', js: cam([67, 9, 13], [67, 0, 0]) },
  { do: 'shot', name: 'surfaces-tiling' },
  // detail maps: planks up close
  { do: 'run', js: cam([58.5, 0.55, -9.05], [58.5, 0.55, -10], 'albedo') + ` ctx.dPlain = ctx.energy(await ctx.lum(96, 0.4), 96);` + cam([59.7, 0.55, -9.05], [59.7, 0.55, -10], 'albedo') + ` ctx.dOn = ctx.energy(await ctx.lum(96, 0.4), 96);
    ` + cam([58.5, 0.55, -9.05], [58.5, 0.55, -10], 'normals') + ` ctx.nPlain = ctx.energy(await ctx.lum(96, 0.4), 96);` + cam([59.7, 0.55, -9.05], [59.7, 0.55, -10], 'normals') + ` ctx.nOn = ctx.energy(await ctx.lum(96, 0.4), 96);` },
  { do: 'assert', label: 'detail map: up close the detailed planks have more fine variation in albedo (x1.2 or more) and normals (x1.5)', js: `ctx.dOn > ctx.dPlain * 1.2 && ctx.nOn > ctx.nPlain * 1.5 || [ctx.dPlain, ctx.dOn, ctx.nPlain, ctx.nOn]` },
  { do: 'run', js: cam([59.1, 0.9, -8.2], [59.1, 0.55, -10]) },
  { do: 'shot', name: 'surfaces-detail' },
  // parallax occlusion: the same view with depth and with depth 0 (a uniform: changed at runtime, no recompile)
  { do: 'run', js: cam([86.3, 0.6, 3.2], [86.3, 0.0, -1.5]) + ` ctx.pomOn = await ctx.lum(48, 0.6);
    const ent = [...world.query('model')].find(([id]) => world.get(id, 'name') === 'pom on'); ctx.pm = ent[1].asset.parts[0].material;
    ctx.depth0 = ctx.pm.spec.parallax.depth; ctx.pm.spec.parallax.depth = 0; engine.renderer.writeMaterial(ctx.pm); await window.engine.idle(2); ctx.pomOff = await ctx.lum(48, 0.6);
    ctx.pm.spec.parallax.depth = ctx.depth0; engine.renderer.writeMaterial(ctx.pm); ctx.pomDiff = ctx.diff(ctx.pomOn, ctx.pomOff);` },
  { do: 'assert', label: 'parallax: the relief moves the cobbles seen at a grazing angle (mean difference over 6 of 255 against depth 0)', js: `ctx.pomDiff > 6 || ctx.pomDiff` },
  { do: 'run', js: cam([84.5, 0.75, 3.6], [84.5, 0.0, -1.2]) },
  { do: 'shot', name: 'surfaces-parallax' },
  // baking: the dense rock onto the light one
  { do: 'assert', label: 'bake: the light rock is a few hundred triangles, the dense one tens of thousands', js: `(s => s.low < 700 && s.high > 20000 || s)(engine.surfaceTest)` },
  { do: 'assert', label: 'bake: the cage found the dense surface for almost every texel (over 95%) and covered a third of the atlas', js: `(b => b && b.hits / b.texels > 0.95 && b.coverage > 0.3 || b)(engine.surfaceTest.bake)` },
  { do: 'run', js: cam([71, 0.5, -8.9], [71, 0.45, -10], 'normals') + ` ctx.bDense = ctx.energy(await ctx.lum(24, 0.3), 24);` + cam([72.5, 0.5, -8.9], [72.5, 0.45, -10], 'normals') + ` ctx.bLow = ctx.energy(await ctx.lum(24, 0.3), 24);`
    + cam([74, 0.5, -8.9], [74, 0.45, -10], 'normals') + ` ctx.bBaked = ctx.energy(await ctx.lum(24, 0.3), 24);` },
  { do: 'assert', label: 'bake: the baked light rock shades with the dense rock\'s relief (normal detail at least 1.5x the raw light rock, near the dense one)', js: `ctx.bBaked > ctx.bLow * 1.5 && ctx.bBaked > ctx.bDense * 0.5 || [ctx.bDense, ctx.bLow, ctx.bBaked]` },
  { do: 'run', js: cam([72.5, 1.4, -6.4], [72.5, 0.5, -10]) },
  { do: 'shot', name: 'surfaces-bake' },
  { do: 'assert', label: 'no engine errors', js: `window.engine.info().errors.length === 0 || window.engine.info().errors` },
];
