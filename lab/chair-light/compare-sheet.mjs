import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../cli/lib/chrome.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'out/lab/chair-light');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const tiers = arg('tiers', 'medium,high,rt,pt').split(',');
const LABEL = { medium: 'raster medium', high: 'raster high (GTAO)', rt: 'ray traced shadows + AO', pt: 'path traced reference' };
const rows = arg('rows', 'before:patio-day:0,after:patio-day:0,before:patio-day:1,after:patio-day:1,before:room-sky:0,after:room-sky:0').split(',').map((r) => { const [dir, strip, cell] = r.split(':'); return { dir, strip, cell: Number(cell) }; });
const base = arg('base', 'sky-ao'), [W, H] = arg('cell', '560x350').split('x').map(Number);
const median = (dir, strip, t, cell) => { const f = path.join(OUT, base, dir, `${strip}-${t}.light.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8'))[cell]?.ev?.p50 : null; };
const cells = rows.map((r) => tiers.map((t) => {
  const f = path.join(OUT, base, r.dir, `${r.strip}-${t}.png`);
  if (!fs.existsSync(f)) return null;
  const m = median(r.dir, r.strip, t, r.cell), ref = median(r.dir, r.strip, 'pt', r.cell);
  const vs = t !== 'pt' && m !== null && ref !== null ? `, ${Math.round((2 ** (m - ref) - 1) * 100)}% vs path traced` : '';
  return { src: 'data:image/png;base64,' + fs.readFileSync(f).toString('base64'), cell: r.cell, head: `${r.dir}: ${LABEL[t] || t}`, sub: m !== null ? `scene median ${m > 0 ? '+' : ''}${m} EV${vs}` : '' };
}));
const page = await launch({ width: 1280, height: 860 });
try {
  const img = await page.evaluate(`(async () => {
    const rows = ${JSON.stringify(cells)}, W = ${W}, H = ${H}, pad = 28, top = 34;
    const load = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = src; });
    const c = document.createElement('canvas'); c.width = rows[0].length * W; c.height = top + rows.length * H;
    const g = c.getContext('2d'); g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
    g.font = 'bold 15px system-ui'; g.fillStyle = '#eee'; g.fillText(${JSON.stringify(arg('title', 'sky light under clouds and GTAO, before and after'))}, 10, 22);
    for (let r = 0; r < rows.length; r++) for (let k = 0; k < rows[r].length; k++) {
      const cell = rows[r][k]; if (!cell) continue;
      const im = await load(cell.src), x = k * W, y = top + r * H;
      g.drawImage(im, 0, pad + cell.cell * H, W, H, x, y, W, H);
      g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(x, y + H - 40, W, 40);
      g.fillStyle = '#fff'; g.font = 'bold 14px system-ui'; g.fillText(cell.head, x + 8, y + H - 23);
      g.font = '12px system-ui'; g.fillStyle = '#ddd'; g.fillText(cell.sub, x + 8, y + H - 7);
      g.fillStyle = '#111'; g.fillRect(x + W - 1, y, 1, H);
    }
    return c.toDataURL('image/png');
  })()`, { timeout: 300000 });
  const file = path.join(OUT, base, arg('out', 'sky-ao-sheet.png'));
  fs.writeFileSync(file, Buffer.from(img.split(',')[1], 'base64'));
  console.log(JSON.stringify({ image: path.relative(ROOT, file) }));
} finally { await page.close(); }
process.exit(0);
