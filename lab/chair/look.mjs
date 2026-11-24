import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../cli/lib/server.mjs';
import { launch } from '../../cli/lib/chrome.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const [out = 'out/lab/chair/sheet.png', set = 'main', paramsJson = '{}', debug = ''] = process.argv.slice(2);

const S = {
  main: [
    { label: 'front (long lens)', position: [0, 0.55, 4.2], target: [0, 0.5, 0], fov: 16 },
    { label: 'side (long lens)', position: [4.2, 0.55, 0], target: [0, 0.5, 0], fov: 16 },
    { label: 'back', position: [0.0, 0.7, -4.2], target: [0, 0.5, 0], fov: 16 },
    { label: 'three-quarter front', position: [1.35, 1.25, 1.55], target: [0, 0.45, 0], fov: 32 },
    { label: 'three-quarter back, high', position: [-1.3, 1.6, -1.25], target: [0, 0.5, 0], fov: 32 },
    { label: 'underside', position: [0.35, -0.6, 0.55], target: [0, 0.3, 0], fov: 50 },
    { label: 'joint: front leg, rail, peg, tenon', position: [0.62, 0.34, 0.62], target: [0.215, 0.28, 0.2], fov: 22 },
    { label: 'joint: crest rail, leg top, back pegs', position: [-0.5, 1.15, -0.7], target: [-0.16, 0.9, -0.26], fov: 22 },
    { label: 'next to a 1.8 m body', position: [2.6, 1.1, 2.6], target: [0.35, 0.8, 0], fov: 34, fig: { pose: 'stand', at: [0.75, 0, 0.1] } },
    { label: 'seated 1.8 m body (side)', position: [3.4, 0.75, 0.3], target: [0, 0.65, 0.1], fov: 26, fig: { pose: 'sit', at: [0, 0, 0] } },
  ],
};
const views = S[set];

const q = new URLSearchParams({ game: 'sandbox', asset: '../../../lab/chair/chair', params: paramsJson, q: 'high' });
const { server, url } = await startServer(ROOT);
const page = await launch({ width: 1280, height: 860 });
try {
  await page.navigate(url + '/view.html?' + q);
  for (let i = 0; i < 1200; i++) {
    const s = await page.evaluate('({ ready: !!window.engine?.ready, error: window.engine?.error || window.viewerError || null })');
    if (s.error) throw new Error(s.error);
    if (s.ready) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const png = await page.evaluate(`(async () => {
    await window.viewer.loaded; const E = window.engine, e = E.engine, scene = e.scene;
    await E.idle(4);
    const views = ${JSON.stringify(views)}, dbg = ${JSON.stringify(debug)};
    const figs = {};
    for (const v of views) if (v.fig && !figs[v.fig.pose]) figs[v.fig.pose] = await scene.asset('../../../lab/chair/figure', { pose: v.fig.pose });
    const list = views.map((v) => ({ ...v, before: async () => {
      e.camera.fov = (v.fov || 65) * Math.PI / 180; e.camera.near = 0.02;
      if (v.fig) { v.id = scene.add(figs[v.fig.pose], { position: v.fig.at }); }
      if (dbg) E.debugView(dbg);
      await E.idle(3);
    }, after: () => { if (v.id !== undefined) e.world.destroy(v.id); if (dbg) E.debugView(''); } }));
    const info = E.assets ? E.assets() : null;
    const img = await E.contactSheet(list, { cols: ${set === 'main' ? 2 : 2}, width: 760, height: 520, title: 'chair ' + JSON.stringify(info?.[0]?.triangles ?? '') + ' tris' });
    return { img, issues: E.issues(), assets: info };
  })()`, { timeout: 300000 });
  fs.writeFileSync(path.resolve(ROOT, out), Buffer.from(png.img.split(',')[1], 'base64'));
  console.log(JSON.stringify({ out, assets: png.assets, errors: png.issues?.errors, warnings: png.issues?.warnings?.slice(0, 5) }, null, 1));
  const errs = page.logs.filter((l) => /^\[(error|exception)\]/i.test(l));
  if (errs.length) console.log(errs.slice(0, 10).join('\n'));
} finally {
  await page.close();
  server.close();
  setTimeout(() => process.exit(0), 50);
}
