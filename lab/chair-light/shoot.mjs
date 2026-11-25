import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../cli/lib/chrome.mjs';
import { startServer } from '../../cli/lib/server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HERE = path.join(ROOT, 'lab/chair-light');
const arg0 = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = path.join(ROOT, 'out/lab/chair-light', arg0('dir', ''));
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TIERS = {
  medium: { label: 'raster medium: shadow maps, no AO', quality: 'medium', rendering: { antialias: 'taa', ao: false, rayTracing: false } },
  high: { label: 'raster high: PCSS + GTAO + contact', quality: 'high', rendering: { antialias: 'taa', ao: { intensity: 1, radius: 0.8 }, rayTracing: false } },
  rt: { label: 'ray traced sun shadows + AO', quality: 'high', rendering: { antialias: 'taa', ao: { intensity: 1, radius: 0.8 }, rayTracing: { shadows: true, ao: { radius: 0.8 } } } },
  'rt-medium': { label: 'ray traced shadows + AO + reflections, medium', quality: 'medium', rendering: { antialias: 'taa', ao: false, rayTracing: { shadows: true, ao: true, reflections: true } } },
  'rtgi': { label: 'ray traced shadows + AO + reflections + GI, medium', quality: 'medium', rendering: { antialias: 'taa', ao: false, rayTracing: { shadows: true, ao: true, reflections: true, gi: true } } },
  'ao-high': { label: 'GTAO buffer (raster high)', quality: 'high', rendering: { antialias: 'taa', ao: { intensity: 1, radius: 0.8 }, rayTracing: false }, debug: 'ao' },
  'ao-rt': { label: 'ray-traced AO buffer', quality: 'high', rendering: { antialias: 'taa', ao: { intensity: 1, radius: 0.8 }, rayTracing: { shadows: true, ao: { radius: 0.8 } } }, debug: 'ao' },
  pt: { label: 'path traced reference', quality: 'high', rendering: { antialias: 'taa', ao: false, rayTracing: false }, pathtrace: true },
};

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const plan = JSON.parse(fs.readFileSync(path.join(HERE, arg('plan', 'patio') + '.json'), 'utf8'));
const tiers = (arg('tiers', plan.tiers?.join(',') || 'medium,high,rt,pt')).split(',');
const only = arg('lit', null)?.split(','), onlyViews = arg('views', null)?.split(',');
const samples = Number(arg('samples', plan.samples || 192));
const [cw, ch] = (arg('cell', plan.cell || '560x350')).split('x').map(Number);
const outFile = path.join(OUT, arg('out', plan.out || arg('plan', 'patio') + '.png'));

async function ready(page) {
  for (let i = 0; i < 1800; i++) {
    const s = await page.evaluate('({ ready: !!window.engine?.ready, error: window.engine?.error || window.viewerError || null })');
    if (s.error) throw new Error('page error: ' + s.error + '\n' + page.logs.slice(-15).join('\n'));
    if (s.ready) return;
    await sleep(100);
  }
  throw new Error('page never became ready');
}

function cellsFor(page) {
  const lightings = Object.entries(plan.lighting).filter(([n, l]) => (l.page || 'day') === page && (!only || only.includes(n)));
  const views = plan.views.filter((v) => !onlyViews || onlyViews.includes(v.id));
  const cells = [];
  for (const [n, l] of lightings) for (const v of views) if (!v.lit || v.lit.includes(n)) cells.push({ ...v, lighting: n, label: `${v.label} / ${l.label}` });
  return cells;
}

const { server, url: base } = await startServer(ROOT);
const page = await launch({ width: 1280, height: 860 });
const strips = [];
try {
  for (const [pname, pageDef] of Object.entries(plan.pages)) {
    const cells = cellsFor(pname);
    if (!cells.length) continue;
    const q = new URLSearchParams({ game: 'sandbox', asset: '/lab/chair-light/set.js', params: JSON.stringify(pageDef.params), q: 'high', hud: '0', ptsamples: String(samples) });
    await page.navigate(base + '/view.html?' + q);
    await ready(page);
    await page.evaluate('window.viewer.loaded');
    const pageEnv = pageDef.lit ? JSON.stringify(plan.lighting[pageDef.lit].env) : null;
    const applyEnv = pageEnv ? `E.setEnv(Object.assign(structuredClone(window.__baseEnv ||= structuredClone(E.engine.env)), ${pageEnv}), { replace: true });` : '';
    if (pageDef.setup) await page.evaluate(`(async () => { const E = window.engine, engine = E.engine, scene = engine.scene; ${applyEnv} ${pageDef.setup}; await E.idle(8); })()`, { timeout: 300000 });
    for (const t of tiers) {
      const T = TIERS[t], t0 = Date.now();
      const views = cells.map(({ id, lit, ...v }) => ({ ...v, ...(T.pathtrace ? { debug: 'pathtrace' } : T.debug ? { debug: T.debug } : {}) }));
      await page.evaluate(`(async () => { const E = window.engine; ${applyEnv} E.setQuality(${JSON.stringify(T.quality)}); E.setRendering(${JSON.stringify(T.rendering)}); await E.idle(10); })()`, { timeout: 300000 });
      const r = await page.evaluate(`window.viewer.sheet(${JSON.stringify({ views, lighting: plan.lighting, cols: 1, width: cw, height: ch })})`, { timeout: 3600000 });
      const file = path.join(OUT, `${arg('plan', 'patio')}-${pname}-${t}.png`);
      fs.writeFileSync(file, Buffer.from(r.image.split(',')[1], 'base64'));
      if (r.info.light) fs.writeFileSync(file.replace(/\.png$/, '.light.json'), JSON.stringify(r.info.light.map((x, i) => ({ cell: i, label: cells[i]?.label, line: x.line, regions: x.scene?.regions, ev: x.scene?.ev, display: x.display?.regions })), null, 1));
      strips.push({ page: pname, tier: t, label: T.label, file, n: views.length });
      console.error(`${pname} ${t}: ${views.length} cells in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    }
  }
  const issues = await page.evaluate('window.engine.issues ? window.engine.issues() : null').catch(() => null);
  if (issues && (issues.errors?.length || issues.warnings?.length)) console.error(JSON.stringify(issues, null, 1).slice(0, 3000));
  const sheet = await page.evaluate(`(async () => {
    const strips = ${JSON.stringify(strips.map((s) => ({ ...s, src: 'data:image/png;base64,' + fs.readFileSync(s.file).toString('base64') })))};
    const load = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = src; });
    const ims = await Promise.all(strips.map((s) => load(s.src)));
    const pages = [...new Set(strips.map((s) => s.page))], tiers = [...new Set(strips.map((s) => s.tier))];
    const W = ${cw}, head = 30, pad = 28;
    const heights = pages.map((p) => { const i = strips.findIndex((s) => s.page === p); return ims[i].height - pad; });
    const c = document.createElement('canvas'); c.width = tiers.length * W; c.height = head + heights.reduce((a, b) => a + b, 0);
    const g = c.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height); g.font = 'bold 15px system-ui'; g.fillStyle = '#eee';
    tiers.forEach((t, k) => g.fillText(strips.find((s) => s.tier === t).label, k * W + 10, 20));
    let y = head;
    pages.forEach((p, pi) => { tiers.forEach((t, k) => { const i = strips.findIndex((s) => s.page === p && s.tier === t); if (i >= 0) g.drawImage(ims[i], 0, pad, W, heights[pi], k * W, y, W, heights[pi]); }); y += heights[pi]; });
    return c.toDataURL('image/png');
  })()`, { timeout: 120000 });
  fs.writeFileSync(outFile, Buffer.from(sheet.split(',')[1], 'base64'));
  console.log(JSON.stringify({ image: path.relative(ROOT, outFile), strips: strips.map((s) => path.relative(ROOT, s.file)) }));
} finally {
  await page.close();
  server.closeAllConnections?.(); server.close();
}
process.exit(0);
