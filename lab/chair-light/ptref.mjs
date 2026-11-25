import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../cli/lib/chrome.mjs';
import { startServer } from '../../cli/lib/server.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.join(HERE, '../..')));
const OUT = path.resolve(arg('dir', path.join(HERE, '../../out/lab/chair-light/pt')));
const tag = arg('tag', 'after');
const samples = arg('samples', '256,1024').split(',').map(Number);
const VARIANTS = { raw: { denoise: false }, denoised: { denoise: true }, ...JSON.parse(arg('variants', '{}')) };
const modes = arg('modes', 'raw,denoised').split(',');
const [cw, ch] = arg('cell', '640x400').split('x').map(Number);
const glow = Number(arg('glow', '0.02'));
const CELLS = {
  'room-sky': { plan: 'room', page: 'sky', view: 'wide', lit: 'sky' },
  'room-sun': { plan: 'room', page: 'sun', view: 'chair', lit: 'sun' },
  'room-lamp': { plan: 'room', page: 'lamp', view: 'wide', lit: 'lamp' },
  'patio-lantern': { plan: 'patio', page: 'night', view: 'wide', lit: 'night', params: { glow } },
  'patio-late': { plan: 'patio', page: 'day', view: 'wide', lit: 'late' },
  'patio-overcast': { plan: 'patio', page: 'day', view: 'feet', lit: 'overcast' },
};
const cells = arg('cells', Object.keys(CELLS).join(',')).split(',');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

async function ready(page) {
  for (let i = 0; i < 1800; i++) {
    const s = await page.evaluate('({ ready: !!window.engine?.ready, error: window.engine?.error || window.viewerError || null })');
    if (s.error) throw new Error('page error: ' + s.error + '\n' + page.logs.slice(-15).join('\n'));
    if (s.ready) return;
    await sleep(100);
  }
  throw new Error('page never became ready');
}

if (arg('compose')) {
  const cols = arg('compose').split(',').map((c) => { const [t, m, n] = c.split(':'); return { tag: t, mode: m, samples: Number(n) }; });
  const logs = Object.fromEntries([...new Set(cols.map((c) => c.tag))].map((t) => [t, JSON.parse(fs.readFileSync(path.join(OUT, t + '.json'), 'utf8'))]));
  const rows = cells.map((name) => cols.map((c) => {
    const rec = logs[c.tag].find((x) => x.cell === name && x.mode === c.mode && x.samples === c.samples);
    if (!rec) return null;
    const head = `${c.tag === 'before' ? 'before' : c.mode === 'raw' ? 'after, raw' : 'after, denoised'} ${c.samples} spp`;
    const sub = rec.noise ? `${(rec.ms / 1000).toFixed(0)} s, ${rec.msPerSample} ms/spp, noise ${rec.noise.median}% median ${rec.noise.p95}% p95${rec.denoiseMs ? `, denoise ${rec.denoiseMs} ms` : ''}` : `${rec.wallS.toFixed(0)} s wall`;
    return { src: 'data:image/png;base64,' + fs.readFileSync(path.join(OUT, rec.file)).toString('base64'), head, sub };
  }));
  const page = await launch({ width: 1280, height: 860 });
  try {
    const img = await page.evaluate(`(async () => {
      const rows = ${JSON.stringify(rows)}, W = ${cw}, H = ${ch}, pad = 28, top = 34;
      const load = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = src; });
      const c = document.createElement('canvas'); c.width = rows[0].length * W; c.height = top + rows.length * H;
      const g = c.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
      g.font = 'bold 15px system-ui'; g.fillStyle = '#eee'; g.fillText(${JSON.stringify(arg('title', 'path-traced reference, before and after'))}, 10, 22);
      for (let r = 0; r < rows.length; r++) for (let k = 0; k < rows[r].length; k++) {
        const cell = rows[r][k]; if (!cell) continue;
        const im = await load(cell.src), x = k * W, y = top + r * H;
        g.drawImage(im, 0, pad, W, H, x, y, W, H);
        g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(x, y + H - 40, W, 40);
        g.fillStyle = '#fff'; g.font = 'bold 14px system-ui'; g.fillText(cell.head, x + 8, y + H - 23);
        g.font = '12px system-ui'; g.fillStyle = '#ddd'; g.fillText(cell.sub, x + 8, y + H - 7);
        g.fillStyle = '#111'; g.fillRect(x + W - 1, y, 1, H);
      }
      return c.toDataURL('image/png');
    })()`, { timeout: 300000 });
    const file = path.join(OUT, arg('out', 'pt-before-after.png'));
    fs.writeFileSync(file, Buffer.from(img.split(',')[1], 'base64'));
    console.log(JSON.stringify({ image: file }));
  } finally { await page.close(); }
  process.exit(0);
}
const { server, url: base } = await startServer(ROOT);
const page = await launch({ width: 1280, height: 860 });
const logFile = path.join(OUT, `${tag}.json`);
const log = fs.existsSync(logFile) ? JSON.parse(fs.readFileSync(logFile, 'utf8')) : [];
try {
  for (const name of cells) {
    const C = CELLS[name], plan = JSON.parse(fs.readFileSync(path.join(ROOT, 'lab/chair-light', C.plan + '.json'), 'utf8'));
    const pageDef = plan.pages[C.page], view = plan.views.find((v) => v.id === C.view);
    const q = new URLSearchParams({ game: 'sandbox', asset: '/lab/chair-light/set.js', params: JSON.stringify({ ...pageDef.params, ...(C.params || {}) }), q: 'high', hud: '0', ptsamples: String(samples[0]) });
    await page.navigate(base + '/view.html?' + q);
    await ready(page);
    await page.evaluate('window.viewer.loaded');
    const pageEnv = pageDef.lit ? JSON.stringify(plan.lighting[pageDef.lit].env) : null;
    const applyEnv = pageEnv ? `E.setEnv(Object.assign(structuredClone(window.__baseEnv ||= structuredClone(E.engine.env)), ${pageEnv}), { replace: true });` : '';
    await page.evaluate(`(async () => { const E = window.engine, engine = E.engine, scene = engine.scene; ${applyEnv} ${pageDef.setup || ''}; E.setQuality('high'); E.setRendering({ antialias: 'taa', ao: false, rayTracing: false }); await E.idle(10); })()`, { timeout: 300000 });
    for (const s of samples) for (const mode of modes) {
      const t0 = Date.now();
      await page.evaluate(`(() => { const r = window.engine.engine.renderer; r.ptSamples = ${s}; r.ptOptions = ${JSON.stringify(VARIANTS[mode])}; })()`);
      const { id, lit, ...v } = view;
      const r = await page.evaluate(`window.viewer.sheet(${JSON.stringify({ views: [{ ...v, lighting: C.lit, debug: 'pathtrace' }], lighting: plan.lighting, cols: 1, width: cw, height: ch, light: false })})`, { timeout: 3600000 });
      const file = path.join(OUT, `${tag}-${name}-${s}-${mode}.png`);
      fs.writeFileSync(file, Buffer.from(r.image.split(',')[1], 'base64'));
      const pt = r.info.pathTrace?.[0] || null;
      const rec = { tag, cell: name, samples: s, mode, wallS: +((Date.now() - t0) / 1000).toFixed(1), file: path.basename(file), ...(pt ? { ms: pt.ms, msPerSample: pt.msPerSample, noise: pt.noise, denoiseMs: pt.denoiseMs, image: pt.image, sampling: pt.sampling } : {}) };
      const at = log.findIndex((x) => x.cell === rec.cell && x.samples === rec.samples && x.mode === rec.mode);
      if (at >= 0) log[at] = rec; else log.push(rec);
      fs.writeFileSync(logFile, JSON.stringify(log, null, 1));
      console.error(JSON.stringify(rec));
    }
  }
  const issues = await page.evaluate('window.engine.info()').catch(() => null);
  if (issues?.errors?.length) console.error('errors', JSON.stringify(issues.errors).slice(0, 2000));
} finally {
  await page.close();
  server.closeAllConnections?.(); server.close();
}
console.log(JSON.stringify({ log: logFile }));
process.exit(0);
